import { describe, it, expect, vi, beforeEach } from "vitest"

const db = vi.hoisted(() => ({
  payment: { count: vi.fn(), create: vi.fn() },
  paymentMilestone: { findMany: vi.fn() },
}))
vi.mock("@/lib/db", () => ({ db }))

import { materializeCLP } from "@/modules/payments/materialize"

beforeEach(() => {
  db.payment.count.mockReset()
  db.payment.create.mockReset()
  db.paymentMilestone.findMany.mockReset()
  db.payment.count.mockResolvedValue(0)
  db.payment.create.mockResolvedValue({ id: "p" })
  db.paymentMilestone.findMany.mockResolvedValue([])
})

describe("materializeCLP", () => {
  it("is idempotent: a deal that already has payment rows gets none", async () => {
    db.payment.count.mockResolvedValue(3)
    const r = await materializeCLP({ workspaceId: "w1", dealId: "d1", total: 1_000_000 })
    expect(r).toEqual({ count: 0, alreadyMaterialized: true })
    expect(db.payment.create).not.toHaveBeenCalled()
  })

  it("dates only time-based milestones and leaves construction ones undated", async () => {
    await materializeCLP({ workspaceId: "w1", dealId: "d1", total: 1_000_000 })
    const rows = db.payment.create.mock.calls.map((c) => c[0].data as { dueDate: Date | null })
    expect(rows).toHaveLength(8)
    // On Booking (0 days) and On Agreement (+15 days) are knowable now.
    expect(rows[0].dueDate).toBeInstanceOf(Date)
    expect(rows[1].dueDate).toBeInstanceOf(Date)
    const days = (rows[1].dueDate!.getTime() - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(14)
    expect(days).toBeLessThan(16)
    // Foundation, plinth, slabs… are dated when the stage actually happens.
    for (const row of rows.slice(2)) expect(row.dueDate).toBeNull()
  })

  it("uses plan milestones, links their ids and honours their triggers", async () => {
    db.paymentMilestone.findMany.mockResolvedValue([
      { id: "m1", label: "Foundation", pct: 50, order: 0, dueTrigger: "FOUNDATION", daysAfter: 0 },
      { id: "m2", label: "Agreement", pct: 50, order: 1, dueTrigger: "AGREEMENT", daysAfter: 10 },
    ])
    const r = await materializeCLP({ workspaceId: "w1", dealId: "d1", total: 2_000_000, paymentPlanId: "plan1" })
    expect(r.count).toBe(2)
    const rows = db.payment.create.mock.calls.map((c) => c[0].data as { milestoneId: string; dueDate: Date | null; amount: number })
    expect(rows.map((x) => x.milestoneId)).toEqual(["m1", "m2"])
    expect(rows[0].dueDate).toBeNull()
    expect(rows[1].dueDate).toBeInstanceOf(Date)
    expect(rows[0].amount + rows[1].amount).toBe(2_000_000)
  })
})
