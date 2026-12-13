/**
 * Agents module — Phase 2.
 *
 * Phase 1 shipped a stub `runAgent`. This is the real implementation behind the
 * unchanged call signature:
 *
 *   runAgent(type, workspaceId, payload) -> { status, type, workspaceId, output }
 *
 * Five agent types (`outreach` | `research` | `scheduler` | `qualifier` |
 * `summarizer`), each a thin composition over the existing tenant-scoped AI
 * modules and Prisma reads. Two invariants hold for every type:
 *
 *  1. **Tenant isolation.** Every `db.*` read carries `workspaceId`, and every
 *     lookup of a single row is `findFirst({ where: { id, workspaceId } })` —
 *     never `findUnique({ where: { id } })`. This module reads inside a
 *     `BYPASSRLS` connection (see lib/db.ts); the `where` clause is the whole
 *     boundary, so a forgotten `workspaceId` here is a cross-tenant leak.
 *  2. **Deterministic core, optional LLM edge.** Output is computed from CRM
 *     data with pure functions. Where an LLM helper already exists and degrades
 *     to a deterministic fallback (`draftMessageLLM`), it is used; no agent type
 *     *requires* a model API key to return `status: "completed"`.
 *
 * Agents are read-only on CRM data. The one write an agent performs is an
 * append-only `Activity` row with `source: "agent"`, exposed separately as
 * `logAgentActivity` so `runAgent` itself stays side-effect free and trivially
 * testable; `scheduler` returns activity payloads (pure, caller persists —
 * matching `modules/ai/scheduler`).
 *
 * The activity logging interface (`lib/actions/activities`, `source: "agent"`)
 * already accepts agent-written rows; `logAgentActivity` writes the same shape
 * without requiring a user session, stamping `createdBy` with the actor.
 */

import { db } from "@/lib/db"
import { suggestActions, type SuggestedAction } from "@/modules/ai/suggest"
import { scheduleFollowUps, type ScheduledActivity } from "@/modules/ai/scheduler"
import { draftMessageLLM, type DraftIntent } from "@/modules/ai/drafting"
import { calcLeadScore } from "@/modules/leadIngest/scoring"

export { verifyByRecheck, verifyActivityIds, verificationOf, type Verification, type VerificationStatus } from "./verify"
export { decideApproval, requiresApproval, APPROVAL_REQUIRED_ACTIONS, NEVER_AUTONOMOUS, NON_CONSEQUENTIAL, type ApprovalPolicy, type ApprovalDecision, type ConsequentialAction } from "./approval"

export type AgentType =
  | "outreach"
  | "research"
  | "scheduler"
  | "qualifier"
  | "summarizer"

export type AgentPayload = Record<string, unknown>

export type AgentResult = {
  status: "noop" | "completed"
  type: AgentType
  workspaceId: string
  output: unknown
}

// ── payload helpers ──────────────────────────────────────────────────────────

function str(payload: AgentPayload, key: string): string | undefined {
  const v = payload[key]
  return typeof v === "string" && v.trim() ? v.trim() : undefined
}

function num(payload: AgentPayload, key: string): number | undefined {
  const v = payload[key]
  return typeof v === "number" && Number.isFinite(v) ? v : undefined
}

// ── tenant-scoped reads ──────────────────────────────────────────────────────

type ContactRow = {
  id: string
  firstName: string | null
  lastName: string | null
  email: string | null
  phone: string | null
  leadScore: number | null
  leadSource: string | null
  createdAt: Date
  requirementsJson: unknown
}

/** Load a contact, scoped to the workspace. Never trusts a bare id. */
async function loadContact(workspaceId: string, contactId: string): Promise<ContactRow | null> {
  const contact = await db.contact.findFirst({
    where: { id: contactId, workspaceId },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      phone: true,
      leadScore: true,
      leadSource: true,
      createdAt: true,
      requirementsJson: true,
    },
  })
  return contact as ContactRow | null
}

function contactName(c: ContactRow | null): string {
  const name = [c?.firstName, c?.lastName].filter(Boolean).join(" ").trim()
  return name || "there"
}

function leadScoreOf(c: ContactRow): number {
  if (typeof c.leadScore === "number") return c.leadScore
  const req = (c.requirementsJson ?? {}) as Record<string, unknown>
  return calcLeadScore({
    source: c.leadSource ?? undefined,
    config: typeof req.bhk === "string" ? req.bhk : undefined,
  })
}

function band(score: number): "hot" | "warm" | "cold" {
  if (score >= 70) return "hot"
  if (score >= 40) return "warm"
  return "cold"
}

// ── agent implementations ────────────────────────────────────────────────────

/**
 * `qualifier` — score a lead and rank next-best actions.
 * Requires payload.contactId. Output mirrors `suggestActions`, plus score/band.
 */
async function qualifier(workspaceId: string, payload: AgentPayload): Promise<unknown> {
  const contactId = str(payload, "contactId")
  if (!contactId) return { error: "contactId required", recommendations: [] as SuggestedAction[] }

  const contact = await loadContact(workspaceId, contactId)
  if (!contact) return { error: "contact not found", contactId, recommendations: [] as SuggestedAction[] }

  const score = num(payload, "leadScore") ?? leadScoreOf(contact)

  const deal = await db.deal.findFirst({
    where: { contactId, workspaceId },
    select: { bookingStage: true },
  })
  const last = await db.activity.findFirst({
    where: { workspaceId, contactId },
    orderBy: { createdAt: "desc" },
    select: { type: true, createdAt: true },
  })
  const daysIdle = last
    ? Math.floor((Date.now() - new Date(last.createdAt).getTime()) / 86_400_000)
    : 999

  const recommendations = suggestActions({
    leadScore: score,
    bookingStage: deal?.bookingStage ?? "INQUIRY",
    daysSinceLastActivity: daysIdle,
    lastActivityType: last?.type ?? null,
    hasPhone: !!contact.phone,
    hasEmail: !!contact.email,
  })

  return {
    contactId,
    score,
    band: band(score),
    bookingStage: deal?.bookingStage ?? "INQUIRY",
    daysSinceLastActivity: daysIdle,
    recommendations,
  }
}

/**
 * `scheduler` — propose a follow-up cadence for a contact.
 * Requires payload.contactId. Pure: returns activity payloads, caller persists.
 */
async function scheduler(workspaceId: string, payload: AgentPayload): Promise<unknown> {
  const contactId = str(payload, "contactId")
  if (!contactId) return { error: "contactId required", activities: [] as ScheduledActivity[] }

  const contact = await loadContact(workspaceId, contactId)
  if (!contact) return { error: "contact not found", contactId, activities: [] as ScheduledActivity[] }

  const score = num(payload, "leadScore") ?? leadScoreOf(contact)
  const activities = scheduleFollowUps({
    leadScore: score,
    createdAt: contact.createdAt,
    now: new Date(),
  })

  return { contactId, score, band: band(score), activities }
}

/**
 * `research` — assemble a structured, workspace-scoped dossier on a contact.
 * Requires payload.contactId. Read-only; no LLM required.
 */
async function research(workspaceId: string, payload: AgentPayload): Promise<unknown> {
  const contactId = str(payload, "contactId")
  if (!contactId) return { error: "contactId required" }

  const contact = await loadContact(workspaceId, contactId)
  if (!contact) return { error: "contact not found", contactId }

  const [deals, recentActivities] = await Promise.all([
    db.deal.findMany({
      where: { contactId, workspaceId },
      select: { id: true, title: true, bookingStage: true, value: true, updatedAt: true },
      orderBy: { updatedAt: "desc" },
      take: 10,
    }),
    db.activity.findMany({
      where: { workspaceId, contactId },
      orderBy: { createdAt: "desc" },
      select: { type: true, body: true, createdAt: true, source: true },
      take: 10,
    }),
  ])

  return {
    contactId,
    name: contactName(contact),
    email: contact.email,
    phone: contact.phone,
    score: leadScoreOf(contact),
    leadSource: contact.leadSource,
    deals,
    recentActivities,
    counts: { deals: deals.length, recentActivities: recentActivities.length },
  }
}

/**
 * `summarizer` — produce a short human-readable summary.
 * payload.contactId → summarize one contact; otherwise summarize the workspace.
 */
async function summarizer(workspaceId: string, payload: AgentPayload): Promise<unknown> {
  const contactId = str(payload, "contactId")

  if (contactId) {
    const contact = await loadContact(workspaceId, contactId)
    if (!contact) return { error: "contact not found", contactId, summary: "" }
    const recent = await db.activity.findMany({
      where: { workspaceId, contactId },
      orderBy: { createdAt: "desc" },
      select: { type: true, body: true, createdAt: true },
      take: 5,
    })
    const score = leadScoreOf(contact)
    const last = recent[0]
    const lastLine = last
      ? `Last activity ${new Date(last.createdAt).toISOString().slice(0, 10)} (${last.type})${last.body ? `: ${last.body}` : ""}.`
      : "No activity yet."
    return {
      scope: "contact",
      contactId,
      summary: `${contactName(contact)} — ${band(score)} lead (score ${score}). ${lastLine}`,
      recent,
    }
  }

  const [contactCount, dealCount, openDeals] = await Promise.all([
    db.contact.count({ where: { workspaceId } }),
    db.deal.count({ where: { workspaceId } }),
    db.deal.count({ where: { workspaceId, bookingStage: { notIn: ["CLOSED", "POSSESSION"] } } }),
  ])

  return {
    scope: "workspace",
    summary: `${contactCount} contacts, ${dealCount} deals (${openDeals} open).`,
    counts: { contacts: contactCount, deals: dealCount, openDeals },
  }
}

/**
 * `outreach` — draft a message for a contact.
 * payload.contactId + payload.intent (default `nudge`) + optional project/unit/amount.
 * Uses `draftMessageLLM`, which falls back to a deterministic template with no key.
 */
async function outreach(workspaceId: string, payload: AgentPayload): Promise<unknown> {
  const contactId = str(payload, "contactId")
  const intent = (str(payload, "intent") ?? "nudge") as DraftIntent

  let contact: ContactRow | null = null
  if (contactId) {
    contact = await loadContact(workspaceId, contactId)
    if (!contact) return { error: "contact not found", contactId, message: "" }
  }

  const message = await draftMessageLLM({
    intent,
    contactName: contactName(contact),
    projectName: str(payload, "projectName"),
    unitNo: str(payload, "unitNo"),
    amount: num(payload, "amount"),
    channel: (str(payload, "channel") as "WHATSAPP" | "EMAIL" | undefined) ?? "WHATSAPP",
  })

  return { contactId: contactId ?? null, intent, channel: str(payload, "channel") ?? "WHATSAPP", message }
}

// ── dispatch ─────────────────────────────────────────────────────────────────

const HANDLERS: Record<AgentType, (workspaceId: string, payload: AgentPayload) => Promise<unknown>> = {
  outreach,
  research,
  scheduler,
  qualifier,
  summarizer,
}

/**
 * Run an agent. Unknown types are a `noop`, not a throw, preserving the
 * Phase-1 contract; a known type that cannot find its subject returns
 * `completed` with an `error` field in `output`.
 */
export async function runAgent(
  type: AgentType,
  workspaceId: string,
  payload: AgentPayload = {}
): Promise<AgentResult> {
  const handler = HANDLERS[type]
  if (!handler) {
    return { status: "noop", type, workspaceId, output: { note: `Unknown agent type "${type}".` } }
  }
  const output = await handler(workspaceId, payload)
  return { status: "completed", type, workspaceId, output }
}

// ── agent activity logging ───────────────────────────────────────────────────

export type AgentActivityInput = {
  workspaceId: string
  body: string
  contactId?: string
  dealId?: string
  /** `ActivityType`; defaults to `NOTE`. */
  activityType?: string
  /** Member id of the human who triggered the agent; defaults to `"agent"`. */
  actorId?: string
}

/**
 * Append-only `Activity` row marking agent work, `source: "agent"`. Tenant-scoped
 * like every other write. No session required — the caller proves membership.
 */
export async function logAgentActivity(input: AgentActivityInput): Promise<{ id: string }> {
  const row = await db.activity.create({
    data: {
      workspaceId: input.workspaceId,
      type: (input.activityType ?? "NOTE") as never,
      contactId: input.contactId ?? null,
      dealId: input.dealId ?? null,
      body: input.body,
      source: "agent",
      createdBy: input.actorId ?? "agent",
    },
    select: { id: true },
  })
  return { id: row.id }
}
