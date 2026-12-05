/**
 * Policy / Permission Engine — the approval boundary.
 *
 * From the architecture: every consequential action has explicit permissions,
 * sensitive actions require human approval, agents never independently approve
 * bookings, alter financial records, or make legally consequential decisions.
 *
 * This is a pure decision function. It does not perform the action; it answers
 * "may an agent run this autonomously, or must a human approve first?" Callers
 * route `requires_approval` to a human (and record it); `auto` may execute.
 *
 * Real-estate-specific consequential actions are listed explicitly because a
 * miss here is a legal/financial risk, not just a UX issue.
 */

/** Consequential action kinds that always need a human in the loop. */
export const APPROVAL_REQUIRED_ACTIONS = [
  // messaging / outreach to customers
  "send_message",
  "send_whatsapp",
  "send_email",
  "send_document",
  // scheduling commitments
  "schedule_meeting",
  "confirm_site_visit",
  // CRM mutations with downstream effect
  "update_crm",
  "create_booking",
  // financial / legal — hard boundary
  "approve_booking",
  "alter_payment",
  "mark_payment_paid",
  "send_demand_letter",
  "issue_receipt",
  "apply_refund",
  "close_deal",
  "change_commission",
  // destructive
  "delete",
] as const

export type ConsequentialAction = (typeof APPROVAL_REQUIRED_ACTIONS)[number] | (string & {})

/**
 * Hard boundary — an agent may NEVER run these autonomously, and no policy flag
 * (`preApproved` / `alwaysAllow`) can relax it. Financial, legally consequential,
 * or destructive actions always require a fresh human decision. (A human may
 * still choose to perform the action themselves; this gates *agent* execution.)
 */
export const NEVER_AUTONOMOUS = [
  "approve_booking",
  "alter_payment",
  "mark_payment_paid",
  "send_demand_letter",
  "issue_receipt",
  "apply_refund",
  "close_deal",
  "change_commission",
  "delete",
] as const

export type ApprovalPolicy = {
  /** Actions explicitly pre-approved by a workspace admin for autonomous execution. */
  preApproved?: string[]
  /** Actions to force-gate even if not in the default list. */
  requireApproval?: string[]
  /** Known-safe read-only/draft actions; never gated. */
  alwaysAllow?: string[]
}

export type ApprovalDecision =
  | { kind: "auto"; action: string; reason: string }
  | { kind: "requires_approval"; action: string; reason: string }

/**
 * `requires_approval` wins. Order:
 *   0. in NEVER_AUTONOMOUS → requires_approval (not bypassable by any policy flag)
 *   1. alwaysAllow → auto
 *   2. requireApproval (explicit) → requires_approval
 *   3. in APPROVAL_REQUIRED_ACTIONS and not preApproved → requires_approval
 *   4. otherwise → auto
 */
export function decideApproval(action: string, policy: ApprovalPolicy = {}): ApprovalDecision {
  const pre = policy.preApproved ?? []
  const force = policy.requireApproval ?? []
  const allow = policy.alwaysAllow ?? []

  // Hard boundary first: cannot be pre-approved or allow-listed for agent autonomy.
  if ((NEVER_AUTONOMOUS as readonly string[]).includes(action)) {
    return { kind: "requires_approval", action, reason: "hard boundary — agent may never run this autonomously" }
  }
  if (allow.includes(action)) return { kind: "auto", action, reason: "explicitly allowed" }
  if (force.includes(action)) return { kind: "requires_approval", action, reason: "policy requires approval" }
  const consequential = (APPROVAL_REQUIRED_ACTIONS as readonly string[]).includes(action)
  if (consequential && !pre.includes(action)) {
    return { kind: "requires_approval", action, reason: "consequential action — human approval required" }
  }
  return { kind: "auto", action, reason: consequential ? "pre-approved" : "not consequential" }
}

export function requiresApproval(action: string, policy: ApprovalPolicy = {}): boolean {
  return decideApproval(action, policy).kind === "requires_approval"
}

/** Drafting/reading/recommending is never gated; only execution is. */
export const NON_CONSEQUENTIAL = ["draft_message", "recommend", "summarize", "research", "score_lead"] as const
