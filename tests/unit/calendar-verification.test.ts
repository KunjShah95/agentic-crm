import { describe, it, expect, vi, beforeEach } from "vitest"

const db = vi.hoisted(() => ({
  siteVisit: { findFirst: vi.fn() },
  activity: { create: vi.fn() },
}))

vi.mock("@/lib/db", () => ({ db }))

import { verifySiteVisitOutcome } from "@/modules/brokerOps/calendar-verification"
import type { ViewerScope } from "@/lib/permissions"

const WS = "ws_1"
const broker: ViewerScope = { workspaceId: WS, role: "BROKER", brokerId: "cp_1" }
const VISIT = {
  id: "v1",
  scheduledAt: new Date("2026-12-05T11:00:00Z"),
  lead: { firstName: "Asha", lastName: "Rao", email: "asha@example.com" },
}

beforeEach(() => {
  vi.clearAllMocks()
  db.siteVisit.findFirst.mockResolvedValue(VISIT)
  db.activity.create.mockResolvedValue({ id: "a1" })
})

const found = vi.fn().mockResolvedValue({ eventId: "ev_1", startsAt: "2026-12-05T11:00:00Z" })

describe("verifySiteVisitOutcome", () => {
  it("is tenant- and broker-scoped on the visit lookup", async () => {
    await verifySiteVisitOutcome(broker, "v1", found)
    expect(db.siteVisit.findFirst).toHaveBeenCalledWith({
      where: {
        id: "v1",
        workspaceId: WS,
        lead: { deals: { some: { brokerId: "cp_1" } } },
      },
      select: expect.any(Object),
    })
  })

  it("404s for a visit outside the broker's book", async () => {
    db.siteVisit.findFirst.mockResolvedValue(null)
    await expect(verifySiteVisitOutcome(broker, "v1", found)).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404,
    })
  })

  it("verified when the calendar event exists — no escalation", async () => {
    const lookup = vi.fn().mockResolvedValue({ eventId: "ev_1", startsAt: "2026-12-05T11:00:00Z" })
    const r = await verifySiteVisitOutcome(broker, "v1", lookup)
    expect(r.verification.status).toBe("verified")
    expect(r.escalated).toBe(false)
    expect(db.activity.create).not.toHaveBeenCalled()
    expect(lookup).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: WS, title: "Site visit: Asha Rao", windowMs: 20 * 60_000 })
    )
  })

  it("unverified + recovery TASK when no event is found", async () => {
    const r = await verifySiteVisitOutcome(broker, "v1", vi.fn().mockResolvedValue(null))
    expect(r.verification.status).toBe("unverified")
    expect(r.escalated).toBe(true)
    expect(db.activity.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ workspaceId: WS, type: "TASK", source: "agent" }),
      })
    )
  })

  it("a throwing provider is error, never verified, and escalates", async () => {
    const r = await verifySiteVisitOutcome(
      broker,
      "v1",
      vi.fn().mockRejectedValue(new Error("Google 503"))
    )
    expect(r.verification.status).toBe("error")
    expect(r.verification.detail).toBe("Google 503")
    expect(r.escalated).toBe(true)
    expect(db.activity.create).toHaveBeenCalledTimes(1)
  })
})
