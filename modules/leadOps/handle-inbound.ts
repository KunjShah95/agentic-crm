/**
 * Lead Operations — the first "Lead Capturing OS" kernel.
 *
 * Converts an inbound enquiry into a verified, auditable next step:
 *
 *   Trigger → Understand → Execute → Verify → Recover → Report
 *
 * The full loop:
 *
 *   1. normalize   one canonical shape via `modules/leadIngest/normalize`
 *   2. dedupe      `WebhookEvent.dedupeKey` (unique) -> replays are no-ops
 *   3. capture     tenant-scoped Contact (+ Deal when a stage/owner exists)
 *   4. decide      `runAgent("qualifier")` + `decideApproval("send_message")`
 *   5. execute     human approval TASK by default, or an injected `send` adapter
 *   6. verify      `verifyActivityIds` re-reads the rows we claim to have written
 *   7. recover     failed verification escalates to a TASK — never silent
 *   8. report      append-only `Activity source="agent"` audit trail
 *
 * Design constraints, all deliberate:
 *
 *  - **No new table.** Uses Contact, Deal, Activity, WebhookEvent. No migration.
 *  - **Tenant isolation.** Every Prisma call carries `workspaceId`. This reads
 *    through a `BYPASSRLS` connection, so the `where`/`data` clause is the only
 *    boundary; `tests/unit/tenant-scope-guard.test.ts` enforces it.
 *  - **No autonomous consequential action.** Sending a message is consequential
 *    (`to estate360_app` / humans); without `preApproved` policy the agent only
 *    drafts and creates an approval TASK. No booking/payment/legal automation.
 *  - **No actual provider calls.** Delivery is injected via `deps.send`, so this
 *    module is testable and key-free. WhatsApp/Instagram adapters plug in there.
 *
 * Source adapters (web form today; WhatsApp/Instagram/Composio later) only need
 * to call `normalizeLead`'s raw payload shape — they do not change this kernel.
 */

import { Prisma } from "@/lib/generated/prisma/client"
import { db } from "@/lib/db"
import { normalizeLead, type NormalizedLead } from "@/modules/leadIngest/normalize"
import { calcLeadScore } from "@/modules/leadIngest/scoring"
import {
  runAgent,
  logAgentActivity,
  verifyActivityIds,
  decideApproval,
  type ApprovalPolicy,
  type Verification,
} from "@/modules/agents"
import { draftMessage } from "@/modules/ai/drafting"

export type LeadCaptureInput = {
  /** Workspace the lead belongs to. Never inferred from the payload. */
  workspaceId: string
  /** Canonical or source-specific slug; `normalizeLead` canonicalises it. */
  source: string
  /** Raw form/webhook payload (aliases handled by `normalizeLead`). */
  payload: unknown
  /** Human who triggered the capture; used as `createdBy` on audit rows. */
  actorId?: string
  /** Approval policy; by default sending requires a human. */
  policy?: ApprovalPolicy
  /** Project name for the acknowledgement draft. */
  projectName?: string
}

export type SendAdapter = (draft: {
  to: string | null
  name: string
  text: string
  channel: "WHATSAPP" | "EMAIL"
}) => Promise<{ delivered: boolean; providerId?: string }>

export type LeadOpsDeps = {
  send?: SendAdapter
  now?: () => Date
}

export type LeadOpsStatus =
  | "duplicate"
  | "awaiting_approval"
  | "verified"
  | "unverified"
  | "error"

export type LeadOpsResult = {
  status: LeadOpsStatus
  contactId?: string
  dealId?: string
  score?: number
  recommendation?: string
  approval?: "auto" | "requires_approval"
  draft?: string
  verification?: Verification
  auditIds: string[]
  note?: string
}

function requirements(n: NormalizedLead) {
  return {
    config: n.config ?? null,
    locality: n.locality ?? null,
    intent: n.intent ?? null,
    budgetMin: n.budgetMin ?? null,
    budgetMax: n.budgetMax ?? null,
  }
}

/**
 * Tenant-scoped lead lookup for dedupe against an existing contact.
 * `findFirst`, never `findUnique({ id })` — an id from the payload is untrusted.
 */
async function findExistingContact(
  workspaceId: string,
  n: NormalizedLead
): Promise<{ id: string } | null> {
  if (n.email) {
    return db.contact.findFirst({
      where: { workspaceId, email: n.email },
      select: { id: true },
    })
  }
  if (n.phone) {
    return db.contact.findFirst({
      where: { workspaceId, phone: n.phone },
      select: { id: true },
    })
  }
  return null
}

export async function handleInboundLead(
  input: LeadCaptureInput,
  deps: LeadOpsDeps = {}
): Promise<LeadOpsResult> {
  const { workspaceId } = input
  const actorId = input.actorId ?? "agent"
  const now = deps.now ?? (() => new Date())
  const auditIds: string[] = []
  let note: string | undefined
  /** Outcome is not "verified" merely because the API call returned. */
  let deliveryOk: boolean | null = null

  // 1. Understand: one canonical shape for every source.
  const lead = normalizeLead(input.source, input.payload)
  const score = calcLeadScore({
    source: lead.source,
    intent: lead.intent,
    config: lead.config,
    budgetMax: lead.budgetMax,
    locality: lead.locality,
  })

  // 2. Idempotency: a replay is a no-op, not a second lead.
  try {
    await db.webhookEvent.create({
      data: {
        workspaceId,
        source: lead.source,
        payload: { ...lead.raw, dedupeKey: lead.dedupeKey, score },
        dedupeKey: lead.dedupeKey,
      },
      select: { id: true },
    })
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { status: "duplicate", auditIds, note: "already ingested (dedupeKey)" }
    }
    throw err
  }

  // 3. Capture: contact + a pipeline deal when the workspace has an open stage
  //    and an OWNER to assign it to.
  const existing = await findExistingContact(workspaceId, lead)
  const contact = existing
    ? existing
    : await db.contact.create({
        data: {
          workspaceId,
          firstName: lead.firstName || "Lead",
          lastName: lead.lastName || "",
          email: lead.email ?? null,
          phone: lead.phone ?? null,
          leadSource: lead.source,
          leadScore: score,
          requirementsJson: requirements(lead),
          createdBy: actorId,
        },
        select: { id: true },
      })

  const [stage, owner] = await Promise.all([
    db.pipelineStage.findFirst({
      where: { workspaceId, kind: "OPEN" },
      orderBy: { order: "asc" },
      select: { id: true },
    }),
    db.workspaceMember.findFirst({
      where: { workspaceId, role: "OWNER" },
      select: { userId: true },
    }),
  ])

  let dealId: string | undefined
  if (!stage || !owner) note = "no open stage/owner — deal skipped"
  if (stage && owner) {
    const deal = await db.deal.create({
      data: {
        workspaceId,
        contactId: contact.id,
        title: `${lead.source} enquiry${lead.project ? ` — ${lead.project}` : ""}`,
        stageId: stage.id,
        ownerId: owner.userId,
        bookingStage: "INQUIRY",
        value: lead.budgetMax ?? null,
      },
      select: { id: true },
    })
    dealId = deal.id
  }

  // 8 (report): audit is appended as we go, so each step is inspectable.
  const audit = await logAgentActivity({
    workspaceId,
    contactId: contact.id,
    dealId,
    actorId,
    body: `Lead captured from ${lead.source} (score ${score})${dealId ? "; deal created" : `; ${note}`}.`,
  })
  auditIds.push(audit.id)

  // 4. Decide: reuse the Phase-2 qualifier agent.
  const qualified = await runAgent("qualifier", workspaceId, {
    contactId: contact.id,
    leadScore: score,
  })
  const q = qualified.output as { error?: string; recommendations?: Array<{ action: string; reason: string }> }
  if (q.error) {
    auditIds.push(
      (
        await logAgentActivity({
          workspaceId,
          contactId: contact.id,
          dealId,
          actorId,
          body: `Qualification failed: ${q.error} — escalated.`,
          activityType: "TASK",
        })
      ).id
    )
    return { status: "error", contactId: contact.id, dealId, score, auditIds, note: q.error }
  }

  const recommendation = q.recommendations?.[0]
  const approval = decideApproval("send_message", input.policy)

  // 5. Execute: approval is the default boundary; only an injected adapter sends.
  const draft = draftMessage({
    intent: "lead_ack",
    contactName: [lead.firstName, lead.lastName].filter(Boolean).join(" ").trim() || "there",
    projectName: input.projectName ?? lead.project,
    channel: "WHATSAPP",
  })

  if (approval.kind === "requires_approval") {
    const task = await db.activity.create({
      data: {
        workspaceId,
        contactId: contact.id,
        dealId: dealId ?? null,
        type: "TASK",
        body: `Approve first response to ${lead.firstName} ${lead.lastName} (score ${score}). Suggested: ${recommendation?.action ?? "CALL"} — ${recommendation?.reason ?? ""}`,
        scheduledAt: now(),
        assigneeId: owner?.userId ?? null,
        source: "agent",
        createdBy: actorId,
      },
      select: { id: true },
    })
    auditIds.push(task.id)
  } else if (deps.send) {
    const sent = await deps.send({
      to: lead.phone ?? lead.email ?? null,
      name: `${lead.firstName} ${lead.lastName}`.trim(),
      text: draft,
      channel: "WHATSAPP",
    })
    deliveryOk = sent.delivered
    auditIds.push(
      (
        await logAgentActivity({
          workspaceId,
          contactId: contact.id,
          dealId,
          actorId,
          body: `First response ${sent.delivered ? "sent" : "NOT delivered"}${sent.providerId ? ` (${sent.providerId})` : ""}.`,
        })
      ).id
    )
    if (!sent.delivered) {
      const escalation = await db.activity.create({
        data: {
          workspaceId,
          contactId: contact.id,
          dealId: dealId ?? null,
          type: "TASK",
          body: "Delivery not confirmed — retry or escalate manually.",
          source: "agent",
          createdBy: actorId,
        },
        select: { id: true },
      })
      auditIds.push(escalation.id)
    }
  }

  // 6. Verify: re-read every row we claimed to write. A throwing check is
  //    `error`, never `verified`; a short read escalates below.
  const verification = await verifyActivityIds(workspaceId, auditIds, "lead-op audit rows persisted")
  let status: LeadOpsStatus
  if (verification.status === "verified") {
    // A persisted audit row is not proof the *business outcome* happened.
    status =
      approval.kind === "requires_approval"
        ? "awaiting_approval"
        : deliveryOk === true
          ? "verified"
          : "unverified"
  } else {
    status = verification.status === "error" ? "error" : "unverified"
    // 7. Recover: never lose the lead silently.
    const escalation = await db.activity.create({
      data: {
        workspaceId,
        contactId: contact.id,
        dealId: dealId ?? null,
        type: "TASK",
        body: `Lead-op verification ${verification.status} — inspect and recover manually.`,
        source: "agent",
        createdBy: actorId,
      },
      select: { id: true },
    })
    auditIds.push(escalation.id)
  }

  return {
    status,
    contactId: contact.id,
    dealId,
    score,
    recommendation: recommendation?.action,
    approval: approval.kind,
    draft,
    verification,
    auditIds,
    ...(note ? { note } : {}),
  }
}
