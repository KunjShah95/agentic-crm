"use server"

import { db } from "@/lib/db"
import { requireWorkspaceMember } from "@/lib/permissions"
import { auth } from "@/lib/auth"
import { generateCLP, DEFAULT_CLP, type MilestoneTemplate } from "./clp"

async function authed(workspaceId: string) {
  const s = await auth()
  if (!s?.user?.id) throw new Error("Unauthorized")
  await requireWorkspaceMember(workspaceId, s.user.id)
  return s.user.id
}

/**
 * Materialize a CLP into Payment rows for a deal. Uses the plan's milestones
 * when a paymentPlanId is given, else the standard 8-stage DEFAULT_CLP.
 * Splits `total` so the Payment amounts sum exactly to the total.
 * Returns the created payment count. Idempotent-guarded by the caller.
 *
 * ## Why this authenticates even though both callers already do
 *
 * This had no gate at all. `authed` is defined in this file and was called only
 * by `attachPaymentPlan`, which made the omission read as deliberate — the
 * function is always reached through an action that authenticated, so it looks
 * like defence in depth rather than a hole.
 *
 * It is not. The file carries `"use server"`, so every export is registered in
 * the server-action manifest and reachable over HTTP by an unauthenticated
 * caller. Both tenant-bearing columns were caller-supplied and unverified, which
 * made this an unauthenticated write of arbitrary `Payment` rows — attacker-chosen
 * amounts, `dealId` pointing at any deal in the database — into any tenant's books
 * and collections reporting.
 *
 * "My callers authenticate" is not a property of an exported function. The gate
 * belongs at the boundary that is actually reachable.
 */
export async function materializeCLP(input: {
  workspaceId: string
  dealId: string
  total: number
  paymentPlanId?: string
}): Promise<{ count: number }> {
  await authed(input.workspaceId)

  /* `authed` proves membership of `workspaceId`, which is an *argument*. It says
     nothing about whether `dealId` belongs to that workspace — so without this
     check an authenticated member of A could write Payments carrying
     `workspaceId: A` against B's deal, and every collections query that traverses
     `payment.deal` would inherit it. Same shape as the documented foreign-`dealId`
     finding on `createDealAction`. */
  const deal = await db.deal.findFirst({
    where: { id: input.dealId, workspaceId: input.workspaceId },
    select: { id: true },
  })
  if (!deal) throw new Error("Deal not found in this workspace")

  let templates: MilestoneTemplate[] = DEFAULT_CLP
  let milestoneIdByOrder: (string | undefined)[] = []

  if (input.paymentPlanId) {
    /* `PaymentPlan` has no `workspaceId` column — it belongs to a Project — so the
       tenant predicate has to be derived through the relation. Without it this
       reads another tenant's milestone split (`pct`, `dueTrigger`, `daysAfter`)
       and stamps their milestone ids onto rows in this workspace, which is how a
       price plan becomes a cross-tenant reference that later queries assume is
       sound. `confirmBooking` validates `dealId` and `unitId` and then waves this
       id through untouched. */
    const plan = await db.paymentPlan.findFirst({
      where: { id: input.paymentPlanId, project: { workspaceId: input.workspaceId } },
      select: { id: true },
    })
    if (!plan) throw new Error("Payment plan not found in this workspace")

    const milestones = await db.paymentMilestone.findMany({
      where: { planId: plan.id },
      orderBy: { order: "asc" },
    })
    if (milestones.length) {
      templates = milestones.map((m) => ({ label: m.label, pct: m.pct, dueTrigger: m.dueTrigger ?? undefined, daysAfter: m.daysAfter ?? undefined }))
      milestoneIdByOrder = milestones.map((m) => m.id)
    }
  }

  const rows = generateCLP(input.total, templates)
  for (const r of rows) {
    await db.payment.create({
      data: {
        workspaceId: input.workspaceId,
        dealId: deal.id,
        milestoneId: milestoneIdByOrder[r.order] ?? null,
        amount: r.amount,
        status: "DUE",
      },
    })
  }
  return { count: rows.length }
}

/**
 * Attach a payment plan to a deal and generate its Payment schedule.
 *
 * The plan is verified here, before the deal is updated, rather than being left to
 * `materializeCLP`. Relying on the callee was not good enough even with the gate
 * added there: this writes `paymentPlanId` onto the deal at line 1 and calls
 * `materializeCLP` after. A plan belonging to another tenant therefore got
 * persisted as a cross-tenant reference on this workspace's deal, and the throw
 * from the inner check came back with nothing to roll back — the caller saw an
 * error and the bad row stayed.
 *
 * `PaymentPlan` has no `workspaceId`, so the tenant is derived through Project.
 */
export async function attachPaymentPlan(input: { workspaceId: string; dealId: string; paymentPlanId: string }) {
  await authed(input.workspaceId)
  const deal = await db.deal.findFirst({
    where: { id: input.dealId, workspaceId: input.workspaceId },
    include: { costSheet: true, unit: true },
  })
  if (!deal) throw new Error("Deal not found")

  const plan = await db.paymentPlan.findFirst({
    where: { id: input.paymentPlanId, project: { workspaceId: input.workspaceId } },
    select: { id: true },
  })
  if (!plan) throw new Error("Payment plan not found in this workspace")

  const total = deal.costSheet?.total ?? deal.unit?.price ?? deal.value ?? 0
  await db.deal.update({ where: { id: deal.id }, data: { paymentPlanId: plan.id } })
  return materializeCLP({ workspaceId: input.workspaceId, dealId: deal.id, total, paymentPlanId: plan.id })
}
