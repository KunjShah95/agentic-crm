import { db } from "@/lib/db"
import { generateCLP, DEFAULT_CLP, type MilestoneTemplate } from "./clp"

/**
 * A Prisma client or transaction client. Materialization must be able to run
 * inside the booking transaction (unit claim + deal update + payments + demand
 * letter are one atomic unit) and standalone from `attachPaymentPlan`.
 */
export type DbClient = typeof db | Parameters<Parameters<typeof db.$transaction>[0]>[0]

/**
 * Milestones whose due date can be known at booking time. Construction-linked
 * milestones (foundation, plinth, slabs, …) stay undated until the stage
 * actually happens; inventing a date for them would make "overdue" meaningless.
 */
const TIME_BASED_TRIGGERS = new Set(["BOOKING", "AGREEMENT"])

/**
 * Date the milestones whose trigger event just happened (e.g. the possession
 * milestone when the deal reaches POSSESSION). Only milestones that are still
 * undated are touched, so a re-run can never move a due date that a demand
 * letter already quoted.
 */
export async function applyMilestoneTrigger(
  input: { workspaceId: string; dealId: string; trigger: string },
  client: DbClient = db,
  at: Date = new Date()
): Promise<number> {
  const payments = await client.payment.findMany({
    where: { workspaceId: input.workspaceId, dealId: input.dealId, status: "DUE", dueDate: null, milestoneId: { not: null } },
    select: { id: true, milestoneId: true },
  })
  const milestoneIds = payments.map((p) => p.milestoneId).filter((id): id is string => Boolean(id))
  if (!milestoneIds.length) return 0

  const milestones = await client.paymentMilestone.findMany({
    where: { id: { in: milestoneIds }, dueTrigger: input.trigger },
    select: { id: true, daysAfter: true },
  })
  const daysByMilestone = new Map(milestones.map((m) => [m.id, m.daysAfter ?? 0]))

  let updated = 0
  for (const p of payments) {
    if (!p.milestoneId || !daysByMilestone.has(p.milestoneId)) continue
    const dueDate = new Date(at.getTime() + (daysByMilestone.get(p.milestoneId) ?? 0) * 86_400_000)
    await client.payment.update({ where: { id: p.id, workspaceId: input.workspaceId }, data: { dueDate } })
    updated++
  }
  return updated
}

/**
 * Materialize a CLP into Payment rows for a deal. Uses the plan's milestones
 * when a paymentPlanId is given, else the standard 8-stage DEFAULT_CLP.
 * Splits `total` so the Payment amounts sum exactly to the total.
 *
 * Idempotent by design: a deal that already has payment rows is left alone, so
 * a retried booking (double click, webhook replay, re-run of confirmBooking)
 * can never duplicate a demand schedule. Callers should pass their transaction
 * client so the check and the inserts share one snapshot.
 */
export async function materializeCLP(
  input: {
    workspaceId: string
    dealId: string
    total: number
    paymentPlanId?: string
  },
  client: DbClient = db
): Promise<{ count: number; alreadyMaterialized: boolean }> {
  const existing = await client.payment.count({
    where: { workspaceId: input.workspaceId, dealId: input.dealId },
  })
  if (existing > 0) return { count: 0, alreadyMaterialized: true }

  let templates: MilestoneTemplate[] = DEFAULT_CLP
  let milestoneIdByOrder: (string | undefined)[] = []

  if (input.paymentPlanId) {
    const milestones = await client.paymentMilestone.findMany({
      where: { planId: input.paymentPlanId },
      orderBy: { order: "asc" },
    })
    if (milestones.length) {
      templates = milestones.map((m) => ({ label: m.label, pct: m.pct, dueTrigger: m.dueTrigger ?? undefined, daysAfter: m.daysAfter ?? undefined }))
      milestoneIdByOrder = milestones.map((m) => m.id)
    }
  }

  const rows = generateCLP(input.total, templates)
  const bookedAt = new Date()
  for (const r of rows) {
    // Only time-based triggers get a due date at booking. `daysAfter` is
    // relative to the trigger event, and for BOOKING/AGREEMENT that event is
    // now; construction milestones are dated when the stage is recorded.
    const dueDate =
      r.dueTrigger && TIME_BASED_TRIGGERS.has(r.dueTrigger)
        ? new Date(bookedAt.getTime() + (r.daysAfter ?? 0) * 86_400_000)
        : null
    await client.payment.create({
      data: {
        workspaceId: input.workspaceId,
        dealId: input.dealId,
        milestoneId: milestoneIdByOrder[r.order] ?? null,
        amount: r.amount,
        dueDate,
        status: "DUE",
      },
    })
  }
  return { count: rows.length, alreadyMaterialized: false }
}
