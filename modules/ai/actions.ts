"use server"

import { db } from "@/lib/db"
import { requireWorkspaceMember } from "@/lib/permissions"
import { auth } from "@/lib/auth"
import { runAgent, logAgentActivity, verifyActivityIds, type AgentResult } from "@/modules/agents"
import type { SuggestedAction } from "./suggest"

/**
 * Resolve the acting user from the session and prove workspace membership.
 *
 * These two exports used to take `userId` as a parameter and pass it to
 * `requireWorkspaceMember`. That verifies *that user* is a member, not that the
 * *caller* is that user — and in a `"use server"` file the argument is
 * client-supplied JSON. An anonymous caller could therefore pass a real
 * member's id, clear the gate, and have TASK activities written onto that
 * member's workspace timeline with `createdBy` set to them. The identity is now
 * taken from the session, matching every other action module here.
 */
async function authed(workspaceId: string) {
  const session = await auth()
  if (!session?.user?.id) throw new Error("Unauthorized")
  await requireWorkspaceMember(workspaceId, session.user.id)
  return session.user.id
}

export async function createFollowUps(workspaceId: string, contactId: string) {
  const userId = await authed(workspaceId)

  // Delegate the cadence computation to the Phase-2 `scheduler` agent. The agent
  // is read-only; persistence stays here, on the same activity rows as before.
  const result: AgentResult = await runAgent("scheduler", workspaceId, { contactId })
  const output = result.output as { error?: string; activities?: Array<{ type: string; body: string; scheduledAt: Date; channel?: string }> }

  if (output.error === "contact not found") throw new Error("Contact not found")

  const rows = output.activities ?? []
  const created = []
  for (const r of rows) {
    const act = await db.activity.create({
      data: {
        workspaceId,
        contactId,
        type: r.type as never,
        body: r.body,
        scheduledAt: r.scheduledAt,
        channel: r.channel,
        source: "agent",
        createdBy: userId,
      },
    })
    created.push(act)
  }

  // Verification Engine: a non-throwing write is not proof the work exists.
  // Re-query the source of truth for the ids we just created, then report.
  const verification = await verifyActivityIds(workspaceId, created.map((a) => a.id))
  // Append-only audit of what the agent did + whether it verified.
  await logAgentActivity({
    workspaceId,
    contactId,
    actorId: userId,
    body:
      `Agent created ${created.length} follow-up(s); verification=${verification.status} ` +
      `(${verification.matched}/${verification.expected}).`,
  })

  return created
}

export async function getNextBestActions(workspaceId: string, contactId: string) {
  await authed(workspaceId)

  // Delegate to the Phase-2 `qualifier` agent; it performs the same tenant-scoped
  // reads and reuses `suggestActions`. Surface "contact not found" as before.
  const result: AgentResult = await runAgent("qualifier", workspaceId, { contactId })
  const output = result.output as { error?: string; recommendations?: SuggestedAction[] }

  if (output.error === "contact not found") throw new Error("Contact not found")
  return output.recommendations ?? []
}
