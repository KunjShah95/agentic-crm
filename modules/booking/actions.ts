"use server"

import { db } from "@/lib/db"
import { requireWorkspaceMember } from "@/lib/permissions"
import { auth } from "@/lib/auth"
import { revalidatePath } from "next/cache"
import { canTransition, isBookingStage } from "./stages"
import { materializeCLP, applyMilestoneTrigger } from "@/modules/payments/materialize"
import { buildDocContext, renderDocument } from "@/modules/documents/render"
import { readPipelineSettings } from "@/modules/workspace/pipeline-settings"

async function authed(workspaceId: string) {
  const s = await auth()
  if (!s?.user?.id) throw new Error("Unauthorized")
  await requireWorkspaceMember(workspaceId, s.user.id)
  return s.user.id
}

/** Advance a deal's bookingStage, enforcing the forward-only machine. */
async function advanceStage(workspaceId: string, dealId: string, to: string) {
  if (!isBookingStage(to)) throw new Error(`Invalid stage: ${to}`)
  const deal = await db.deal.findFirst({ where: { id: dealId, workspaceId } })
  if (!deal) throw new Error("Deal not found")
  const from = deal.bookingStage ?? "INQUIRY"
  if (from !== to && !canTransition(from, to)) {
    throw new Error(`Cannot move booking from ${from} to ${to}`)
  }
  return deal
}

/**
 * Place a soft hold on a unit and move the deal to HOLD.
 *
 * The unit claim is a single conditional `updateMany` inside a transaction, so
 * two salespeople holding the same unit concurrently cannot both succeed: only
 * the transaction that observes it AVAILABLE (or with an expired hold) gets
 * `count === 1`. A read-then-write would leave a window between the check and
 * the update where both callers see AVAILABLE.
 */
export async function holdUnit(input: { workspaceId: string; dealId: string; unitId: string; hours?: number }) {
  const userId = await authed(input.workspaceId)
  await advanceStage(input.workspaceId, input.dealId, "HOLD")
  // An explicit `hours` wins; otherwise the workspace's configured hold window.
  const hours =
    input.hours ??
    readPipelineSettings(
      (await db.workspace.findUnique({ where: { id: input.workspaceId }, select: { settingsJson: true } }))
        ?.settingsJson
    ).holdDays * 24
  const holdUntil = new Date(Date.now() + hours * 3600_000)
  const now = new Date()

  await db.$transaction(async (tx) => {
    const claimed = await tx.unit.updateMany({
      where: {
        id: input.unitId,
        workspaceId: input.workspaceId,
        OR: [{ status: "AVAILABLE" }, { status: "HOLD", holdUntil: { lt: now } }],
      },
      data: { status: "HOLD", holdUntil },
    })
    if (claimed.count !== 1) {
      throw new Error("This unit is no longer available to hold.")
    }
    await tx.deal.update({
      where: { id: input.dealId, workspaceId: input.workspaceId },
      data: { unitId: input.unitId, bookingStage: "HOLD" },
    })
    await tx.activity.create({
      data: {
        workspaceId: input.workspaceId,
        type: "NOTE",
        dealId: input.dealId,
        body: `Unit held until ${holdUntil.toISOString()}`,
        source: "system",
        channel: "SITE_VISIT",
        createdBy: userId,
      },
    })
  })

  revalidatePath(`/${input.workspaceId}/bookings`)
  return { holdUntil }
}

/** Record KYC/bank details captured in the booking wizard onto the contact. */
export async function recordKyc(input: { workspaceId: string; contactId: string; kyc: Record<string, unknown> }) {
  await authed(input.workspaceId)
  const contact = await db.contact.findFirst({ where: { id: input.contactId, workspaceId: input.workspaceId } })
  if (!contact) throw new Error("Contact not found")
  await db.contact.update({ where: { id: contact.id }, data: { kycJson: input.kyc as object } })
  return { ok: true }
}

/**
 * Confirm a booking — the M3 acceptance chain:
 * unit → BOOKED, deal → BOOKING, CLP milestones materialized as Payment rows,
 * demand letter #1 generated from the DEMAND_LETTER template. Workspace-scoped.
 *
 * Everything that changes state runs in one transaction, and the unit claim is
 * conditional: a unit that another deal booked first cannot be booked twice.
 */
export async function confirmBooking(input: {
  workspaceId: string
  dealId: string
  unitId: string
  paymentPlanId?: string
}) {
  const userId = await authed(input.workspaceId)
  await advanceStage(input.workspaceId, input.dealId, "BOOKING")

  const deal = await db.deal.findFirst({
    where: { id: input.dealId, workspaceId: input.workspaceId },
    include: { costSheet: true, unit: { include: { project: true } }, contact: true },
  })
  if (!deal) throw new Error("Deal not found")

  const unit = deal.unit ?? (await db.unit.findFirst({ where: { id: input.unitId, workspaceId: input.workspaceId }, include: { project: true } }))
  if (!unit) throw new Error("Unit not found")
  const total = deal.costSheet?.total ?? unit.price ?? deal.value ?? 0
  const paymentPlanId = input.paymentPlanId ?? deal.paymentPlanId ?? undefined

  const result = await db.$transaction(async (tx) => {
    // 1. Unit → BOOKED, only from a state that can actually be booked.
    const claimed = await tx.unit.updateMany({
      where: { id: unit.id, workspaceId: input.workspaceId, status: { in: ["AVAILABLE", "HOLD"] } },
      data: { status: "BOOKED", holdUntil: null },
    })
    if (claimed.count !== 1) {
      throw new Error("This unit is no longer available to book.")
    }

    // 2. Deal → BOOKING (+ link unit/plan)
    await tx.deal.update({
      where: { id: deal.id, workspaceId: input.workspaceId },
      data: { bookingStage: "BOOKING", unitId: unit.id, paymentPlanId: paymentPlanId ?? null },
    })

    // 3. CLP → Payment rows (idempotent: a retried booking creates none twice)
    const clp = await materializeCLP(
      { workspaceId: input.workspaceId, dealId: deal.id, total, paymentPlanId },
      tx
    )

    // 4. Demand letter #1 from the workspace DEMAND_LETTER template (if any)
    let demandDocId: string | undefined
    const template = await tx.documentTemplate.findFirst({ where: { workspaceId: input.workspaceId, kind: "DEMAND_LETTER" } })
    if (template) {
      const workspace = await tx.workspace.findUnique({ where: { id: input.workspaceId } })
      const firstMilestoneAmount = Math.round(total * 0.1) // first CLP milestone (On Booking) = 10%
      const ctx = buildDocContext({
        workspace: workspace ? { name: workspace.name, settingsJson: (workspace.settingsJson as { rera?: string } | null) ?? undefined } : undefined,
        project: unit.project ? { name: unit.project.name, reraNo: unit.project.reraNo } : undefined,
        unit: { unitNo: unit.unitNo, carpetArea: unit.carpetArea, builtUp: unit.builtUp },
        costSheet: deal.costSheet ? { basePrice: deal.costSheet.basePrice, gst: deal.costSheet.gst, stampDuty: deal.costSheet.stampDuty, total: deal.costSheet.total } : { total },
        contact: deal.contact ? { firstName: deal.contact.firstName, lastName: deal.contact.lastName } : undefined,
        extra: { milestone: "On Booking", demand_amount: firstMilestoneAmount.toLocaleString("en-IN") },
      })
      const rendered = renderDocument(template.bodyHtml, ctx)
      const doc = await tx.generatedDocument.create({
        data: { workspaceId: input.workspaceId, dealId: deal.id, unitId: unit.id, templateId: template.id, renderedHtml: rendered },
      })
      demandDocId = doc.id
    }

    // 5. Timeline
    await tx.activity.create({
      data: {
        workspaceId: input.workspaceId,
        type: "NOTE",
        dealId: deal.id,
        contactId: deal.contactId ?? null,
        body: `Booking confirmed for unit ${unit.unitNo}. ${clp.count} payment milestones scheduled.`,
        source: "system",
        channel: "SITE_VISIT",
        createdBy: userId,
      },
    })

    return { milestones: clp.count, demandDocId }
  })

  revalidatePath(`/${input.workspaceId}/bookings`)
  return { dealId: deal.id, unitId: unit.id, milestones: result.milestones, demandDocId: result.demandDocId, total }
}

/**
 * Which milestone trigger fires when the deal reaches a stage. Only stages
 * that correspond to a real, dated event are mapped; everything else just
 * advances the pipeline.
 */
const TRIGGER_BY_STAGE: Record<string, string> = {
  REGISTRATION: "AGREEMENT",
  POSSESSION: "POSSESSION",
}

/**
 * Advance a booked deal through registration → possession → closed.
 *
 * This is the post-booking half of the lifecycle that previously had no entry
 * point at all: `REGISTRATION`, `POSSESSION` and `CLOSED` existed in the stage
 * machine but nothing could move a deal into them. Possession additionally
 * marks the unit SOLD, issues the possession letter when a template exists,
 * and dates any milestones tied to the trigger, so collections follow reality
 * instead of a decorative `dueTrigger` string.
 */
export async function advanceBookingStage(input: { workspaceId: string; dealId: string; to: string }) {
  const userId = await authed(input.workspaceId)
  if (!isBookingStage(input.to)) throw new Error(`Invalid stage: ${input.to}`)

  const deal = await db.deal.findFirst({
    where: { id: input.dealId, workspaceId: input.workspaceId },
    include: { unit: { include: { project: true } }, contact: true, costSheet: true },
  })
  if (!deal) throw new Error("Deal not found")
  const from = deal.bookingStage ?? "INQUIRY"
  if (from !== input.to && !canTransition(from, input.to)) {
    throw new Error(`Cannot move booking from ${from} to ${input.to}`)
  }

  const result = await db.$transaction(async (tx) => {
    await tx.deal.update({ where: { id: deal.id, workspaceId: input.workspaceId }, data: { bookingStage: input.to } })

    let possessionDocId: string | undefined
    if (input.to === "POSSESSION" && deal.unitId) {
      // BOOKED → SOLD is the only legal way into SOLD, and it is conditional so
      // a repeated possession step cannot resurrect a unit that was resold.
      await tx.unit.updateMany({
        where: { id: deal.unitId, workspaceId: input.workspaceId, status: "BOOKED" },
        data: { status: "SOLD" },
      })
      const template = await tx.documentTemplate.findFirst({ where: { workspaceId: input.workspaceId, kind: "POSSESSION" } })
      if (template) {
        const workspace = await tx.workspace.findUnique({ where: { id: input.workspaceId } })
        const ctx = buildDocContext({
          workspace: workspace ? { name: workspace.name, settingsJson: (workspace.settingsJson as { rera?: string } | null) ?? undefined } : undefined,
          project: deal.unit?.project ? { name: deal.unit.project.name, reraNo: deal.unit.project.reraNo } : undefined,
          unit: deal.unit ? { unitNo: deal.unit.unitNo, carpetArea: deal.unit.carpetArea, builtUp: deal.unit.builtUp } : undefined,
          costSheet: deal.costSheet ? { basePrice: deal.costSheet.basePrice, gst: deal.costSheet.gst, stampDuty: deal.costSheet.stampDuty, total: deal.costSheet.total } : undefined,
          contact: deal.contact ? { firstName: deal.contact.firstName, lastName: deal.contact.lastName } : undefined,
          extra: { booking_date: new Date().toLocaleDateString("en-IN") },
        })
        const doc = await tx.generatedDocument.create({
          data: {
            workspaceId: input.workspaceId,
            dealId: deal.id,
            unitId: deal.unitId,
            templateId: template.id,
            renderedHtml: renderDocument(template.bodyHtml, ctx),
          },
          select: { id: true },
        })
        possessionDocId = doc.id
      }
    }

    const trigger = TRIGGER_BY_STAGE[input.to]
    const dated = trigger ? await applyMilestoneTrigger({ workspaceId: input.workspaceId, dealId: deal.id, trigger }, tx) : 0

    await tx.activity.create({
      data: {
        workspaceId: input.workspaceId,
        type: "NOTE",
        dealId: deal.id,
        contactId: deal.contactId ?? null,
        body: `Booking stage ${from} → ${input.to}${dated ? `. ${dated} milestone(s) dated` : ""}`,
        source: "system",
        createdBy: userId,
      },
    })

    return { possessionDocId, dated }
  })

  revalidatePath(`/${input.workspaceId}/bookings`)
  return { dealId: deal.id, stage: input.to, ...result }
}
