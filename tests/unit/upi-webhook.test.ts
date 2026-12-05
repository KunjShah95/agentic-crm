import { describe, it, expect, vi, beforeEach } from "vitest"
import { Prisma } from "@/lib/generated/prisma/client"

const db = vi.hoisted(() => ({
  payment: { findUnique: vi.fn(), update: vi.fn() },
  webhookEvent: { create: vi.fn(), update: vi.fn() },
  activity: { create: vi.fn() },
  documentTemplate: { findFirst: vi.fn() },
  deal: { findFirst: vi.fn() },
  workspace: { findUnique: vi.fn() },
  generatedDocument: { create: vi.fn() },
}))
vi.mock("@/lib/db", () => ({ db }))

import { handleUpiWebhook } from "@/modules/payments/upi"

const payment = { id: "pay1", workspaceId: "w1", dealId: "d1", amount: 100_000, status: "DUE", receiptNo: null }

beforeEach(() => {
  Object.values(db).forEach((model) => Object.values(model).forEach((fn) => fn.mockReset()))
  db.payment.findUnique.mockResolvedValue(payment)
  db.payment.update.mockResolvedValue({})
  db.webhookEvent.create.mockResolvedValue({ id: "ev1" })
  db.webhookEvent.update.mockResolvedValue({})
  db.activity.create.mockResolvedValue({})
  db.documentTemplate.findFirst.mockResolvedValue(null)
})

describe("handleUpiWebhook", () => {
  it("rejects an amount that does not match the milestone", async () => {
    const r = await handleUpiWebhook({ paymentId: "pay1", status: "captured", amountMinor: 99_999 })
    expect(r).toMatchObject({ ok: false, code: "AMOUNT_MISMATCH" })
    expect(db.payment.update).not.toHaveBeenCalled()
    expect(db.webhookEvent.create).not.toHaveBeenCalled()
  })

  it("treats a replayed provider event as a no-op", async () => {
    db.webhookEvent.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "test" })
    )
    const r = await handleUpiWebhook({ paymentId: "pay1", status: "captured", eventId: "evt-1" })
    expect(r).toEqual({ ok: true, updated: false, deduped: true })
    expect(db.payment.update).not.toHaveBeenCalled()
  })

  it("marks the milestone PAID on a matching capture", async () => {
    const r = await handleUpiWebhook({ paymentId: "pay1", status: "captured", razorpayPaymentId: "rzp_1", amountMinor: 10_000_000, eventId: "evt-1" })
    expect(r).toMatchObject({ ok: true, updated: true })
    expect(db.payment.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ id: "pay1" }), data: expect.objectContaining({ status: "PAID" }) })
    )
    expect(db.webhookEvent.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "ev1" } }))
  })

  it("does not rewrite an already-PAID milestone or mint a second receipt", async () => {
    db.payment.findUnique.mockResolvedValue({ ...payment, status: "PAID" })
    db.documentTemplate.findFirst.mockResolvedValue({ id: "tpl", bodyHtml: "Receipt {{receipt_no}}" })
    const r = await handleUpiWebhook({ paymentId: "pay1", status: "captured", razorpayPaymentId: "rzp_1", eventId: "evt-2" })
    expect(r).toMatchObject({ ok: true, updated: true })
    expect(db.payment.update).not.toHaveBeenCalled()
    expect(db.generatedDocument.create).not.toHaveBeenCalled()
  })

  it("returns PAYMENT_NOT_FOUND instead of throwing", async () => {
    db.payment.findUnique.mockResolvedValue(null)
    const r = await handleUpiWebhook({ paymentId: "nope", status: "captured" })
    expect(r).toMatchObject({ ok: false, code: "PAYMENT_NOT_FOUND" })
  })
})
