"use server"

import { db } from "@/lib/db"
import { requireWorkspaceMember } from "@/lib/permissions"
import { auth } from "@/lib/auth"
import { materializeCLP } from "./materialize"

async function authed(workspaceId: string) {
  const s = await auth()
  if (!s?.user?.id) throw new Error("Unauthorized")
  await requireWorkspaceMember(workspaceId, s.user.id)
  return s.user.id
}

/**
 * Attach a payment plan to a deal and generate its Payment schedule.
 */
export async function attachPaymentPlan(input: { workspaceId: string; dealId: string; paymentPlanId: string }) {
  await authed(input.workspaceId)
  const deal = await db.deal.findFirst({
    where: { id: input.dealId, workspaceId: input.workspaceId },
    include: { costSheet: true, unit: true },
  })
  if (!deal) throw new Error("Deal not found")
  const total = deal.costSheet?.total ?? deal.unit?.price ?? deal.value ?? 0
  await db.deal.update({ where: { id: deal.id }, data: { paymentPlanId: input.paymentPlanId } })
  return materializeCLP({ workspaceId: input.workspaceId, dealId: deal.id, total, paymentPlanId: input.paymentPlanId })
}
