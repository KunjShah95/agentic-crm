import { describe, it, expect, vi, beforeEach } from "vitest"

const db = vi.hoisted(() => ({
  activity: { findMany: vi.fn() },
  siteVisit: { findMany: vi.fn() },
}))

vi.mock("@/lib/db", () => ({ db }))

import {
  calendarRange,
  calendarCells,
  shiftView,
  buildCalendarCells,
  getCalendarEvents,
} from "@/modules/brokerOps/calendar"
import type { ViewerScope } from "@/lib/permissions"

const WS = "ws_1"
const broker: ViewerScope = { workspaceId: WS, role: "BROKER", brokerId: "cp_1" }
const ANCHOR = new Date(2026, 11, 5, 12, 0, 0) // 5 Dec 2026, Saturday, local

beforeEach(() => {
  vi.clearAllMocks()
  db.activity.findMany.mockResolvedValue([])
  db.siteVisit.findMany.mockResolvedValue([])
})

describe("calendar primitives", () => {
  it("day/week/month/year ranges", () => {
    const day = calendarRange("day", ANCHOR)
    expect(day.end.getTime() - day.start.getTime()).toBe(86_400_000)
    const week = calendarRange("week", ANCHOR)
    expect(week.start.getDay()).toBe(1) // Monday-first
    expect(week.end.getTime() - week.start.getTime()).toBe(7 * 86_400_000)
    expect(calendarRange("month", ANCHOR).start.getMonth()).toBe(11)
    expect(calendarRange("year", ANCHOR).start.getMonth()).toBe(0)
  })
  it("cell counts per view", () => {
    expect(calendarCells("day", ANCHOR)).toHaveLength(1)
    expect(calendarCells("week", ANCHOR)).toHaveLength(7)
    expect(calendarCells("month", ANCHOR)).toHaveLength(42)
    expect(calendarCells("year", ANCHOR)).toHaveLength(12)
  })
  it("shifts by the right unit", () => {
    expect(shiftView("day", ANCHOR, 1).getDate()).toBe(6)
    expect(shiftView("week", ANCHOR, 1).getDate()).toBe(12)
    expect(shiftView("month", ANCHOR, 1).getMonth()).toBe(0)
    expect(shiftView("year", ANCHOR, 1).getFullYear()).toBe(2027)
  })
})

describe("getCalendarEvents", () => {
  it("is tenant- and broker-scoped", async () => {
    await getCalendarEvents(broker, "week", ANCHOR)
    const brokerPredicate = expect.objectContaining({ deals: { some: { brokerId: "cp_1" } } })
    expect(db.activity.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ workspaceId: WS, contact: brokerPredicate }) })
    )
    expect(db.siteVisit.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ workspaceId: WS, lead: brokerPredicate }) })
    )
  })

  it("folds tasks and visits into one event shape, marking approvals", async () => {
    db.activity.findMany.mockResolvedValue([
      {
        id: "a1",
        body: "Approve first response to Asha",
        scheduledAt: new Date(2026, 11, 5, 14, 0),
        contactId: "c1",
        contact: { firstName: "Asha", lastName: "Rao" },
      },
    ])
    db.siteVisit.findMany.mockResolvedValue([
      {
        id: "v1",
        scheduledAt: new Date(2026, 11, 5, 11, 0),
        checkedInAt: null,
        leadId: "c1",
        lead: { firstName: "Asha", lastName: "Rao" },
      },
    ])
    const events = await getCalendarEvents(broker, "day", ANCHOR)
    expect(events.map((e) => e.kind)).toEqual(["visit", "approval"])
    expect(events[0].title).toContain("Site visit")
    expect(events[1].href).toContain("proof/c1")
  })
})

describe("buildCalendarCells", () => {
  it("groups by LOCAL calendar day, not the UTC date", () => {
    const cells = buildCalendarCells("day", ANCHOR, [
      { id: "e1", at: new Date(2026, 11, 5, 1, 30).toISOString(), title: "Early", detail: "", kind: "followup" },
    ])
    // 01:30 IST is 20:00 UTC on the previous day; it must still land on 5 Dec.
    expect(cells[0].events).toHaveLength(1)
    expect(cells[0].key).toBe("2026-12-05")
  })
  it("year cells group events by month", () => {
    const cells = buildCalendarCells("year", ANCHOR, [
      { id: "e1", at: new Date(2026, 0, 9, 10, 0).toISOString(), title: "Jan", detail: "", kind: "visit" },
    ])
    expect(cells[0].events).toHaveLength(1)
    expect(cells[11].events).toHaveLength(0)
  })
})
