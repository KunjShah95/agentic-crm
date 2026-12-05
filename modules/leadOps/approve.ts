"use server"

// Next 16 form actions must return void; the Result-returning action above is
// the testable core. This wrapper is the form entry point.
import { revalidatePath } from "next/cache"
import { auth } from "@/lib/auth"
import { db } from "@/lib/db"
import { handleAction, type Result } from "@/lib/actions"
import { AppError } from "@/lib/errors"
import { requireWorkspaceMember } from "@/lib/permissions"
import { logAgentActivity, verifyActivityIds } from "@/modules/agents"
import { draftMessage } from "@/modules/ai/drafting"
import { sendWhatsApp } from "@/modules/whatsapp/adapter"

/**
 * The human half of the lead OS loop: an approval TASK produced by
 * `handleInboundLead` becomes an actual first response, then the result is
 * verified and the TASK is closed.
 *
 * Safety boundaries:
 *  - session identity + workspace membership are re-proved here;
 *  - only an open `source:"agent"` TASK whose body is an approval request can
 *    be actioned — a client cannot point this at arbitrary Activity rows;
 *  - the send goes through the existing WhatsApp adapter, with its own config
 *    and delivery id; nothing is marked delivered unless the adapter returned
 *    a provider id (or a dev-only mock id);
 *  - verification re-reads the audit row; a failed check creates an escalation.
 */
export async function approveFirstResponseAction(
  workspaceId: string,
  activityId: string
): Promise<Result<{ ok: true; status: string; providerId?: string }>> {
  return handleAction(async () => {
    const session = await auth()
    if (!session?.user?.id) throw new AppError("UNAUTHENTICATED", "Log in first.", 401)
    await requireWorkspaceMember(workspaceId, session.user.id)

    const task = await db.activity.findFirst({
      where: {
        id: activityId,
        workspaceId,
        type: "TASK",
        source: "agent",
        completedAt: null,
      },
      select: {
        id: true,
        contactId: true,
        body: true,
        contact: { select: { firstName: true, lastName: true, phone: true } },
      },
    })
    if (!task) throw new AppError("NOT_FOUND", "Approval task not found.", 404)
    if (!/approve first response/i.test(task.body ?? "")) {
      throw new AppError("VALIDATION", "This task is not an approval request.", 400)
    }
    if (!task.contactId || !task.contact) {
      throw new AppError("NOT_FOUND", "The lead for this task no longer exists.", 404)
    }
    if (!task.contact.phone) {
      throw new AppError("VALIDATION", "No phone number on this lead — add one before sending.", 400)
    }

    const text = draftMessage({
      intent: "lead_ack",
      contactName: `${task.contact.firstName} ${task.contact.lastName}`.trim() || "there",
      channel: "WHATSAPP",
    })
    const sent = await sendWhatsApp({ to: task.contact.phone, body: text })

    const audit = await logAgentActivity({
      workspaceId,
      contactId: task.contactId,
      actorId: session.user.id,
      body: `Approved first response — sent via ${sent.mock ? "mock" : "WhatsApp"} (${sent.id}).`,
    })
    await db.activity.update({
      where: { id: task.id, workspaceId },
      data: { completedAt: new Date() },
    })

    const verification = await verifyActivityIds(
      workspaceId,
      [audit.id],
      "approved-response audit row persisted"
    )
    if (verification.status !== "verified") {
      await logAgentActivity({
        workspaceId,
        contactId: task.contactId,
        actorId: session.user.id,
        activityType: "TASK",
        body: `Approved response verification ${verification.status} — check whether the message was actually sent.`,
      })
    }

    return { ok: true, status: verification.status, providerId: sent.id }
  })
}

/**
 * `<form action={...}>` entry point. Returns void as React requires; the
 * underlying action keeps its Result shape so it stays unit-testable.
 */
export async function approveFirstResponseFormAction(
  workspaceId: string,
  workspaceSlug: string,
  activityId: string
): Promise<void> {
  const result = await approveFirstResponseAction(workspaceId, activityId)
  if (result.error) {
    console.error("[approve-first-response]", result.error.code, result.error.message)
    return
  }
  revalidatePath(`/${workspaceSlug}/today`)
}
