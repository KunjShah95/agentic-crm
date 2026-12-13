import { describe, it, expect, vi, beforeEach } from "vitest"

const db = vi.hoisted(() => ({
  activity: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
  workspaceMember: { findFirst: vi.fn() },
}))
vi.mock("@/lib/db", () => ({ db }))

import { escalateOverdueFollowUps, overdueFollowUps } from "@/modules/ai/sla"

const now = new Date("2026-12-05T12:00:00Z")

beforeEach(() => {
  Object.values(db).forEach((model) => Object.values(model).forEach((fn) => fn.mockReset()))
  db.activity.findMany.mockResolvedValue([])
  db.activity.findFirst.mockResolvedValue(null)
  db.activity.create.mockResolvedValue({})
  db.workspaceMember.findFirst.mockResolvedValue({ userId: "owner1" })
})

describe("overdueFollowUps", () => {
  it("keeps open tasks past due + grace and drops completed or fresh ones", () => {
    const items = [
      { id: "late", scheduledAt: new Date("2026-12-05T06:00:00Z") },
      { id: "fresh", scheduledAt: new Date("2026-12-05T10:00:00Z") },
      { id: "done", scheduledAt: new Date("2026-12-05T06:00:00Z"), completedAt: new Date("2026-12-05T07:00:00Z") },
    ]
    expect(overdueFollowUps(items, now, 4).map((i) => i.id)).toEqual(["late"])
  })
})

describe("escalateOverdueFollowUps", () => {
  it("never sweeps an escalation task", async () => {
    await escalateOverdueFollowUps(db as never, now)
    const where = db.activity.findMany.mock.calls[0][0].where
    expect(where.NOT).toEqual({ body: { startsWith: "escalation:" } })
  })

  it("creates one owner-assigned escalation per overdue task", async () => {
    db.activity.findMany.mockResolvedValue([
      { id: "t1", workspaceId: "w1", contactId: "c1", dealId: "d1", assigneeId: "sales1", scheduledAt: new Date("2026-12-01T00:00:00Z"), body: "Call lead" },
    ])
    const r = await escalateOverdueFollowUps(db as never, now)
    expect(r).toEqual({ scanned: 1, escalated: 1, skipped: 0 })
    const created = db.activity.create.mock.calls[0][0].data
    expect(created).toMatchObject({ workspaceId: "w1", type: "TASK", assigneeId: "owner1", contactId: "c1", dealId: "d1" })
    expect(created.body.startsWith("escalation:t1")).toBe(true)
  })

  it("is idempotent: an existing escalation is skipped", async () => {
    db.activity.findMany.mockResolvedValue([
      { id: "t1", workspaceId: "w1", contactId: null, dealId: null, assigneeId: null, scheduledAt: new Date("2026-12-01T00:00:00Z"), body: "Call lead" },
    ])
    db.activity.findFirst.mockResolvedValue({ id: "existing" })
    const r = await escalateOverdueFollowUps(db as never, now)
    expect(r).toEqual({ scanned: 1, escalated: 0, skipped: 1 })
    expect(db.activity.create).not.toHaveBeenCalled()
  })
})
