import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * Guards on the write paths that reached another tenant.
 *
 * ## Why each of these is here
 *
 * All three defects were invisible to the existing suites, for the same structural
 * reason: `tests/unit/tenant-scope-guard.test.ts` asserts that the *string*
 * `workspaceId` appears within 16 lines of a `db.<tenantModel>` call, and skips
 * any model without a `workspaceId` column. So it cannot see an unvalidated
 * foreign key, and it is blind to `PaymentPlan` and `PaymentMilestone`, whose
 * tenant is derived through a relation. The broker suites scan the `queries.ts`
 * files under `modules/` only — no action module is in their scope.
 *
 * `materializeCLP` is the sharpest of the three. It had no authentication at all,
 * which read as deliberate because both of its callers authenticate; but the file
 * carries `"use server"`, so the export is reachable over HTTP by an anonymous
 * caller with both tenant-bearing columns under their control.
 */

const db = vi.hoisted(() => ({
  deal: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn() },
  contact: { findFirst: vi.fn() },
  unit: { findFirst: vi.fn() },
  siteVisit: { create: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
  payment: { create: vi.fn(), findMany: vi.fn() },
  paymentPlan: { findFirst: vi.fn() },
  paymentMilestone: { findMany: vi.fn() },
  activity: { create: vi.fn() },
}))
const auth = vi.hoisted(() => vi.fn())
const requireWorkspaceMember = vi.hoisted(() => vi.fn())

vi.mock("@/lib/db", () => ({ db }))
vi.mock("@/lib/auth", () => ({ auth }))
vi.mock("@/lib/permissions", async (orig) => ({
  ...(await orig<typeof import("@/lib/permissions")>()),
  requireWorkspaceMember,
}))

const { materializeCLP, attachPaymentPlan } = await import("@/modules/payments/actions")
const { scheduleVisit } = await import("@/modules/siteVisits/actions")

beforeEach(() => {
  auth.mockReset().mockResolvedValue({ user: { id: "u1" } })
  requireWorkspaceMember.mockReset().mockResolvedValue({
    role: "MEMBER",
    workspaceId: "w1",
    workspace: { slug: "acme", name: "Acme" },
  })
  db.deal.findFirst.mockReset().mockResolvedValue({ id: "d1" })
  db.deal.findMany.mockReset().mockResolvedValue([])
  db.deal.update.mockReset().mockResolvedValue({ id: "d1" })
  db.contact.findFirst.mockReset().mockResolvedValue({ id: "c1" })
  db.unit.findFirst.mockReset().mockResolvedValue({ id: "un1" })
  db.siteVisit.create.mockReset().mockResolvedValue({ id: "sv1" })
  db.payment.create.mockReset().mockResolvedValue({ id: "p1" })
  db.paymentMilestone.findMany.mockReset().mockResolvedValue([])
  db.paymentPlan.findFirst.mockReset().mockResolvedValue({ id: "plan1" })
})

const clp = (over: Partial<Parameters<typeof materializeCLP>[0]> = {}) =>
  materializeCLP({ workspaceId: "w1", dealId: "d1", total: 100000, ...over })

describe("materializeCLP", () => {
  /**
   * The core of the finding. There was no `auth()` and no `requireWorkspaceMember`
   * in this function at all, so an anonymous caller could write Payment rows.
   */
  it("refuses an unauthenticated caller", async () => {
    auth.mockResolvedValue(null)
    await expect(clp()).rejects.toThrow(/unauthorized/i)
    expect(db.payment.create).not.toHaveBeenCalled()
  })

  it("refuses a caller who is not a member of the workspace", async () => {
    requireWorkspaceMember.mockRejectedValue(new Error("not a member"))
    await expect(clp()).rejects.toThrow()
    expect(db.payment.create).not.toHaveBeenCalled()
  })

  /**
   * `authed` proves membership of `workspaceId`, which is an argument. Without the
   * deal check a member of A writes Payments carrying `workspaceId: A` against B's
   * deal, and every collections query traversing `payment.deal` inherits it.
   */
  it("refuses a deal from another workspace", async () => {
    db.deal.findFirst.mockResolvedValue(null)
    await expect(clp()).rejects.toThrow(/deal not found/i)
    expect(db.payment.create).not.toHaveBeenCalled()
  })

  it("proves the deal belongs to the caller's workspace before writing", async () => {
    await clp()
    expect(db.deal.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "d1", workspaceId: "w1" } })
    )
  })

  /** PaymentPlan has no workspaceId column — the tenant is derived via Project. */
  it("refuses a payment plan from another workspace", async () => {
    db.paymentPlan.findFirst.mockResolvedValue(null)
    await expect(clp({ paymentPlanId: "planX" })).rejects.toThrow(/payment plan not found/i)
    expect(db.payment.create).not.toHaveBeenCalled()
    expect(db.paymentMilestone.findMany).not.toHaveBeenCalled()
  })

  it("reads milestones only through a plan proven to be in the workspace", async () => {
    await clp({ paymentPlanId: "plan1" })
    expect(db.paymentPlan.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "plan1", project: { workspaceId: "w1" } },
      })
    )
  })

  it("writes Payments against the verified deal id", async () => {
    await clp({ dealId: "d1" })
    expect(db.payment.create).toHaveBeenCalled()
    const first = db.payment.create.mock.calls[0][0].data
    expect(first.dealId).toBe("d1")
    expect(first.workspaceId).toBe("w1")
  })
})

describe("attachPaymentPlan", () => {
  /**
   * It validated `dealId` but not `paymentPlanId`, then wrote the id onto the deal
   * *before* delegating. So the inner gate alone was not enough: the cross-tenant
   * reference was already persisted by the time `materializeCLP` threw, and nothing
   * rolled it back — the caller saw an error and the bad row stayed. The assertion
   * that no update happens is the part that pins the ordering.
   */
  it("refuses a payment plan from another workspace", async () => {
    db.paymentPlan.findFirst.mockResolvedValue(null)
    await expect(
      attachPaymentPlan({ workspaceId: "w1", dealId: "d1", paymentPlanId: "planX" })
    ).rejects.toThrow(/payment plan not found/i)
  })

  it("does not write the plan onto the deal when the plan is foreign", async () => {
    db.paymentPlan.findFirst.mockResolvedValue(null)
    await expect(
      attachPaymentPlan({ workspaceId: "w1", dealId: "d1", paymentPlanId: "planX" })
    ).rejects.toThrow()

    expect(db.deal.update).not.toHaveBeenCalled()
    expect(db.payment.create).not.toHaveBeenCalled()
  })

  it("writes the verified plan id, not the submitted one", async () => {
    db.paymentPlan.findFirst.mockResolvedValue({ id: "verified" })
    await attachPaymentPlan({ workspaceId: "w1", dealId: "d1", paymentPlanId: "claimed" })

    expect(db.deal.update.mock.calls[0][0].data.paymentPlanId).toBe("verified")
  })
})

describe("scheduleVisit", () => {
  const visit = (over: Record<string, unknown> = {}) => ({
    workspaceId: "w1",
    data: { leadId: "c1", scheduledAt: new Date("2026-01-01T10:00:00Z"), ...over },
  })

  /**
   * `listSiteVisits` resolves `lead` with no tenant predicate of its own, and
   * Prisma resolves a relation select by foreign key rather than by the parent's
   * tenant. So a row owned by A rendered a contact owned by B: name and phone.
   */
  it("refuses a lead from another workspace", async () => {
    db.contact.findFirst.mockResolvedValue(null)
    await expect(scheduleVisit(visit())).rejects.toThrow(/lead not found/i)
    expect(db.siteVisit.create).not.toHaveBeenCalled()
  })

  it("refuses a unit from another workspace", async () => {
    db.unit.findFirst.mockResolvedValue(null)
    await expect(scheduleVisit(visit({ unitId: "unX" }))).rejects.toThrow(/unit not found/i)
    expect(db.siteVisit.create).not.toHaveBeenCalled()
  })

  it("refuses a deal from another workspace", async () => {
    db.deal.findFirst.mockResolvedValue(null)
    await expect(scheduleVisit(visit({ dealId: "dX" }))).rejects.toThrow(/deal not found/i)
    expect(db.siteVisit.create).not.toHaveBeenCalled()
  })

  /**
   * The broker bypass. The BROKER branch of the read is
   * `OR: [{ dealId: null }, { deal: ... }]`, so omitting `dealId` plants a visit
   * every role can see. Scoping the write is what stops that.
   */
  it("checks every foreign id even when the visit carries no deal", async () => {
    await scheduleVisit(visit())
    expect(db.contact.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "c1", workspaceId: "w1" } })
    )
    expect(db.siteVisit.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ dealId: null }) })
    )
  })

  it("writes the verified lead id rather than the submitted one", async () => {
    db.contact.findFirst.mockResolvedValue({ id: "verified" })
    await scheduleVisit(visit({ leadId: "claimed" }))

    expect(db.siteVisit.create.mock.calls[0][0].data.leadId).toBe("verified")
  })

  it("refuses an unauthenticated caller", async () => {
    auth.mockResolvedValue(null)
    await expect(scheduleVisit(visit())).rejects.toThrow(/unauthorized/i)
    expect(db.siteVisit.create).not.toHaveBeenCalled()
  })
})
