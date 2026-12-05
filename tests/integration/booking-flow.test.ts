import { describe, it, expect, vi, beforeEach } from "vitest"
import type { Mock } from "vitest"

const db = vi.hoisted(() => ({
  $transaction: vi.fn(),
  deal: { findFirst: vi.fn(), update: vi.fn() },
  unit: { findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  paymentMilestone: { findMany: vi.fn() },
  payment: { create: vi.fn(), count: vi.fn(), findMany: vi.fn(), update: vi.fn() },
  documentTemplate: { findFirst: vi.fn() },
  generatedDocument: { create: vi.fn() },
  workspace: { findUnique: vi.fn() },
  activity: { create: vi.fn() },
  auditLog: { create: vi.fn() },
  contact: { findFirst: vi.fn(), update: vi.fn() },
  commissionRule: { create: vi.fn() },
}))
vi.mock("@/lib/db", () => ({ db }))
vi.mock("@/lib/auth", () => ({ auth: vi.fn().mockResolvedValue({ user: { id: "u1" } }) }))
vi.mock("@/lib/permissions", () => ({ requireWorkspaceMember: vi.fn().mockResolvedValue({ role: "ADMIN" }) }))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))

import { confirmBooking, advanceBookingStage } from "@/modules/booking/actions"
import { assignCommission } from "@/modules/brokers/actions"

const dealRow = {
  id: "d1",
  workspaceId: "w1",
  bookingStage: "HOLD",
  contactId: "c1",
  unitId: "unit1",
  paymentPlanId: null,
  value: null,
  costSheet: { basePrice: 5_000_000, gst: 250_000, stampDuty: 300_000, total: 5_550_000 },
  unit: { id: "unit1", unitNo: "A-1201", carpetArea: 850, builtUp: 1100, price: 5_550_000, project: { name: "Sun Residency", reraNo: "RERA-GJ-1" } },
  contact: { firstName: "Ravi", lastName: "Patel" },
}

/**
 * Reset every mock in the hoisted `db` double.
 *
 * The cast is to vitest's own `Mock` interface rather than `any`. `db` is a
 * `vi.hoisted` literal of plain `vi.fn()`s, so TypeScript infers each one as
 * `Mock<Procedure>` — the reset exists on that interface, and reaching for it
 * through `any` threw away the only type information the double has. `Mock`
 * without a type argument is the un-parameterised form, which is exactly what a
 * mock with no enforced signature should be.
 */
const resetMocks = () => {
  for (const value of Object.values(db)) {
    // `$transaction` is itself a mock function; every other entry is a model
    // object whose methods are mocks.
    if (typeof value === "function") {
      ;(value as Mock).mockReset()
      continue
    }
    Object.values(value).forEach((fn) => (fn as Mock).mockReset())
  }
}

beforeEach(() => {
  resetMocks()
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db))
  db.deal.findFirst.mockResolvedValue(dealRow)
  db.deal.update.mockResolvedValue({})
  db.unit.update.mockResolvedValue({})
  db.unit.updateMany.mockResolvedValue({ count: 1 })
  db.paymentMilestone.findMany.mockResolvedValue([])
  db.payment.count.mockResolvedValue(0)
  db.payment.create.mockResolvedValue({ id: "pay" })
  db.documentTemplate.findFirst.mockResolvedValue({ id: "tpl1", bodyHtml: "Demand {{buyer_name}} unit {{unit_no}} amount ₹{{demand_amount}} total ₹{{total}}" })
  db.workspace.findUnique.mockResolvedValue({ name: "Acme Realty", settingsJson: { rera: "RERA-GJ-1" } })
  db.generatedDocument.create.mockResolvedValue({ id: "gdoc1" })
  db.activity.create.mockResolvedValue({ id: "a1" })
})

describe("booking acceptance chain", () => {
  it("confirmBooking books unit → 8 CLP milestones → demand letter #1", async () => {
    const r = await confirmBooking({ workspaceId: "w1", dealId: "d1", unitId: "unit1" })

    // unit → BOOKED (conditional claim)
    expect(db.unit.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "BOOKED" }) }))
    // deal → BOOKING
    expect(db.deal.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ bookingStage: "BOOKING" }) }))
    // 8 payment rows summing to total
    expect(db.payment.create).toHaveBeenCalledTimes(8)
    const sum = db.payment.create.mock.calls.reduce((a, c) => a + c[0].data.amount, 0)
    expect(sum).toBe(5_550_000)
    // demand letter generated, no leftover placeholders
    expect(db.generatedDocument.create).toHaveBeenCalledOnce()
    const rendered = db.generatedDocument.create.mock.calls[0][0].data.renderedHtml
    expect(rendered).not.toContain("{{")
    expect(rendered).toContain("Ravi Patel")
    expect(r).toMatchObject({ milestones: 8, demandDocId: "gdoc1", total: 5_550_000 })
  })

  it("refuses to book a unit another deal already claimed", async () => {
    db.unit.updateMany.mockResolvedValue({ count: 0 })
    await expect(confirmBooking({ workspaceId: "w1", dealId: "d1", unitId: "unit1" })).rejects.toThrow(/no longer available/)
    // No side effects may follow a failed claim: the transaction callback threw
    // before the deal update, the payment schedule and the demand letter.
    expect(db.deal.update).not.toHaveBeenCalled()
    expect(db.payment.create).not.toHaveBeenCalled()
    expect(db.generatedDocument.create).not.toHaveBeenCalled()
  })

  it("does not duplicate the payment schedule on a retried booking", async () => {
    db.payment.count.mockResolvedValue(8)
    const r = await confirmBooking({ workspaceId: "w1", dealId: "d1", unitId: "unit1" })
    expect(db.payment.create).not.toHaveBeenCalled()
    expect(r.milestones).toBe(0)
  })

  it("blocks a backward booking transition", async () => {
    db.deal.findFirst.mockResolvedValue({ ...dealRow, bookingStage: "POSSESSION" })
    await expect(confirmBooking({ workspaceId: "w1", dealId: "d1", unitId: "unit1" })).rejects.toThrow(/Cannot move booking/)
  })

  it("possession marks the unit SOLD, issues the letter and dates triggered milestones", async () => {
    db.deal.findFirst.mockResolvedValue({ ...dealRow, bookingStage: "REGISTRATION" })
    db.documentTemplate.findFirst.mockResolvedValue({ id: "tpl-pos", bodyHtml: "Possession of {{unit_no}} to {{buyer_name}}" })
    db.generatedDocument.create.mockResolvedValue({ id: "gdoc-pos" })
    db.payment.findMany.mockResolvedValue([{ id: "p1", milestoneId: "m1" }])
    db.paymentMilestone.findMany.mockResolvedValue([{ id: "m1", daysAfter: 0 }])
    db.payment.update.mockResolvedValue({})

    const r = await advanceBookingStage({ workspaceId: "w1", dealId: "d1", to: "POSSESSION" })

    expect(db.unit.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { status: "SOLD" } }))
    expect(r).toMatchObject({ stage: "POSSESSION", possessionDocId: "gdoc-pos", dated: 1 })
    expect(db.payment.update).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: "p1", workspaceId: "w1" }) }))
  })

  it("assignCommission derives amount from deal value and links CP to deal", async () => {
    db.deal.findFirst.mockResolvedValue(dealRow)
    db.deal.update.mockResolvedValue({})
    db.commissionRule.create.mockResolvedValue({ id: "cr1", amount: 111_000 })
    await assignCommission({ workspaceId: "w1", data: { dealId: "d1", brokerId: "cp1", pct: 2 } })
    expect(db.deal.update).toHaveBeenCalledWith(expect.objectContaining({ data: { brokerId: "cp1" } }))
    expect(db.commissionRule.create.mock.calls[0][0].data.amount).toBe(111_000) // 2% of 5,550,000
  })
})
