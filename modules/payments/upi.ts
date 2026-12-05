/**
 * UPI collection — closes letter → link → receipt loop.
 *
 * Reconciliation rules:
 *   - a replay of the same provider event is a no-op (WebhookEvent.dedupeKey),
 *   - a captured amount that does not match the milestone is rejected, never
 *     silently marked paid,
 *   - an already-PAID milestone is never rewritten (paidAt stays authoritative),
 *   - a successful capture generates the RECEIPT document when a template exists.
 */

import { db } from "@/lib/db"
import { Prisma } from "@/lib/generated/prisma/client"
import { buildDocContext, renderDocument } from "@/modules/documents/render"

export type UpiPayload = {
  paymentId: string
  status: string
  razorpayPaymentId?: string
  /** Captured amount in paise, when the provider sends it. */
  amountMinor?: number
  /** Provider event id, for idempotency. Falls back to the payment id. */
  eventId?: string
}

export type UpiResult =
  | { ok: true; updated: boolean; deduped?: boolean; receiptDocId?: string }
  | { ok: false; code: "PAYMENT_NOT_FOUND" | "AMOUNT_MISMATCH"; message: string }

export async function createUpiLink(args: { workspaceId: string; dealId: string; paymentId: string; amount: number; userId: string }) {
  const key = process.env.RAZORPAY_KEY_ID
  const deal = await db.deal.findFirst({ where: { id: args.dealId, workspaceId: args.workspaceId } })
  if (!deal) throw new Error("Deal not found")
  const payment = await db.payment.findFirst({ where: { id: args.paymentId, dealId: args.dealId } })
  if (!payment) throw new Error("Payment not found")
  if (!key) {
    const link = `https://upi.mock/razorpay/${payment.id}?amt=${args.amount}`
    await db.activity.create({ data: { workspaceId: args.workspaceId, dealId: args.dealId, type: "NOTE", body: `UPI link (mock) created: ${link}`, createdBy: args.userId, channel: "WHATSAPP", source: "system" } })
    return { link, mocked: true }
  }
  // Real Razorpay payment-link creation: the payment id must travel in the
  // link notes so the webhook can map the provider event back to this row.
  const res = await fetch("https://api.razorpay.com/v1/payment_links", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${Buffer.from(`${key}:${process.env.RAZORPAY_KEY_SECRET ?? ""}`).toString("base64")}`,
    },
    body: JSON.stringify({
      amount: Math.round(args.amount * 100),
      currency: "INR",
      notes: { paymentId: payment.id, dealId: args.dealId, workspaceId: args.workspaceId },
    }),
  })
  if (!res.ok) throw new Error(`Razorpay payment link failed: ${res.status}`)
  const data = (await res.json()) as { short_url?: string }
  const link = data.short_url ?? `https://rzp.io/l/${payment.id}`
  await db.activity.create({ data: { workspaceId: args.workspaceId, dealId: args.dealId, type: "NOTE", body: `UPI payment link created: ${link}`, createdBy: args.userId, channel: "WHATSAPP", source: "system" } })
  return { link, mocked: false }
}

export async function handleUpiWebhook(payload: UpiPayload): Promise<UpiResult> {
  const payment = await db.payment.findUnique({ where: { id: payload.paymentId } })
  if (!payment) {
    return { ok: false, code: "PAYMENT_NOT_FOUND", message: "Payment not found" }
  }

  const captured = payload.status === "PAID" || payload.status === "captured"
  if (!captured) return { ok: true, updated: false }

  if (payload.amountMinor != null && Math.round(payment.amount * 100) !== payload.amountMinor) {
    return {
      ok: false,
      code: "AMOUNT_MISMATCH",
      message: `Captured ${payload.amountMinor} paise does not match milestone ${Math.round(payment.amount * 100)} paise`,
    }
  }

  // Provider retries are guaranteed; the unique dedupeKey is what makes a
  // replay a no-op instead of a second "PAID" side effect (and receipt).
  const dedupeKey = `upi:${payload.eventId ?? payload.razorpayPaymentId ?? payment.id}`
  let webhookEventId: string
  try {
    const event = await db.webhookEvent.create({
      data: {
        workspaceId: payment.workspaceId,
        source: "upi",
        payload: { paymentId: payload.paymentId, status: payload.status, razorpayPaymentId: payload.razorpayPaymentId ?? null, amountMinor: payload.amountMinor ?? null },
        dedupeKey,
      },
      select: { id: true },
    })
    webhookEventId = event.id
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return { ok: true, updated: false, deduped: true }
    }
    throw e
  }

  const receiptNo = payload.razorpayPaymentId ?? payment.receiptNo ?? `RZP-${Date.now()}`
  const newlyPaid = payment.status !== "PAID"
  if (newlyPaid) {
    await db.payment.update({
      where: { id: payment.id, workspaceId: payment.workspaceId },
      data: { status: "PAID", paidAt: new Date(), receiptNo },
    })
  }

  await db.activity.create({
    data: {
      workspaceId: payment.workspaceId,
      dealId: payment.dealId,
      type: "NOTE",
      body: `Payment ${payment.id} marked PAID via UPI (receipt ${receiptNo})`,
      createdBy: "system",
      channel: "WHATSAPP",
      source: "system",
    },
  })

  // Best-effort receipt, only for the transition into PAID. A missing template
  // or a rendering error must never roll back the payment itself; the money is
  // the source of truth.
  let receiptDocId: string | undefined
  try {
    const template = newlyPaid
      ? await db.documentTemplate.findFirst({ where: { workspaceId: payment.workspaceId, kind: "RECEIPT" } })
      : null
    if (template) {
      const deal = await db.deal.findFirst({
        where: { id: payment.dealId, workspaceId: payment.workspaceId },
        include: { contact: true, unit: { include: { project: true } }, costSheet: true },
      })
      const workspace = await db.workspace.findUnique({ where: { id: payment.workspaceId } })
      const ctx = buildDocContext({
        workspace: workspace ? { name: workspace.name, settingsJson: (workspace.settingsJson as { rera?: string } | null) ?? undefined } : undefined,
        project: deal?.unit?.project ? { name: deal.unit.project.name, reraNo: deal.unit.project.reraNo } : undefined,
        unit: deal?.unit ? { unitNo: deal.unit.unitNo, carpetArea: deal.unit.carpetArea, builtUp: deal.unit.builtUp } : undefined,
        costSheet: deal?.costSheet ? { basePrice: deal.costSheet.basePrice, gst: deal.costSheet.gst, stampDuty: deal.costSheet.stampDuty, total: deal.costSheet.total } : { total: payment.amount },
        contact: deal?.contact ? { firstName: deal.contact.firstName, lastName: deal.contact.lastName } : undefined,
        extra: {
          receipt_no: receiptNo,
          milestone: "UPI collection",
          demand_amount: payment.amount.toLocaleString("en-IN"),
          booking_date: (payment.paidAt ?? new Date()).toLocaleDateString("en-IN"),
        },
      })
      const doc = await db.generatedDocument.create({
        data: {
          workspaceId: payment.workspaceId,
          dealId: payment.dealId,
          unitId: deal?.unitId ?? null,
          templateId: template.id,
          renderedHtml: renderDocument(template.bodyHtml, ctx),
        },
        select: { id: true },
      })
      receiptDocId = doc.id
    }
  } catch (e) {
    console.warn("[upi] receipt generation skipped:", e instanceof Error ? e.message : e)
  }

  await db.webhookEvent.update({ where: { id: webhookEventId }, data: { processedAt: new Date() } })
  return { ok: true, updated: true, receiptDocId }
}
