import { describe, it, expect, vi, beforeEach } from "vitest"

const db = vi.hoisted(() => ({
  contact: { findFirst: vi.fn(), findMany: vi.fn() },
  activity: { findMany: vi.fn() },
  siteVisit: { findMany: vi.fn() },
}))

vi.mock("@/lib/db", () => ({ db }))

import { getBrokerDailyQueue } from "@/modules/brokerOps/daily-queue"
import { getProofDossier } from "@/modules/brokerOps/proof"
import type { ViewerScope } from "@/lib/permissions"

const WS = "ws_1"
const broker: ViewerScope = { workspaceId: WS, role: "BROKER", brokerId: "cp_1" }
const owner: ViewerScope = { workspaceId: WS, role: "OWNER" }
const NOW = new Date("2026-12-05T12:00:00.000Z")

beforeEach(() => {
  vi.clearAllMocks()
  db.contact.findFirst.mockResolvedValue(null)
  db.contact.findMany.mockResolvedValue([])
  db.activity.findMany.mockResolvedValue([])
  db.siteVisit.findMany.mockResolvedValue([])
})

describe("getBrokerDailyQueue", () => {
  it("scopes every read to the workspace and the broker's book", async () => {
    await getBrokerDailyQueue(broker, NOW)
    const brokerPredicate = expect.objectContaining({ deals: { some: { brokerId: "cp_1" } } })
    for (const call of [db.activity.findMany, db.siteVisit.findMany, db.contact.findMany]) {
      expect(call).toHaveBeenCalled()
    }
    expect(db.activity.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ workspaceId: WS, contact: brokerPredicate }) })
    )
    expect(db.siteVisit.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ workspaceId: WS, lead: brokerPredicate }) })
    )
    expect(db.contact.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ workspaceId: WS, deals: { some: { brokerId: "cp_1" } } }) })
    )
  })

  it("puts overdue follow-ups first and surfaces the blocked approval", async () => {
    db.activity.findMany.mockResolvedValue([
      {
        id: "a1",
        body: "Approve first response to Asha (score 80)",
        scheduledAt: new Date("2026-12-03T10:00:00Z"),
        contactId: "c1",
        dealId: "d1",
        contact: { firstName: "Asha", lastName: "Rao" },
      },
    ])
    const q = await getBrokerDailyQueue(owner, NOW)
    expect(q.items[0].kind).toBe("overdue_followup")
    expect(q.items.some((i) => i.kind === "pending_approval")).toBe(true)
    expect(q.counts.overdue_followup).toBe(1)
    expect(q.counts.pending_approval).toBe(1)
    expect(q.items[0].priority).toBeGreaterThan(100)
  })

  it("includes today's visit, hot uncontacted leads and stale leads", async () => {
    db.siteVisit.findMany.mockResolvedValue([
      {
        id: "v1",
        scheduledAt: new Date("2026-12-05T11:00:00Z"),
        checkedInAt: null,
        leadId: "c1",
        dealId: "d1",
        lead: { firstName: "Asha", lastName: "Rao" },
      },
    ])
    db.contact.findMany
      .mockResolvedValueOnce([{ id: "c2", firstName: "Hot", lastName: "Lead", leadScore: 85, phone: "+91" }])
      .mockResolvedValueOnce([{ id: "c3", firstName: "Cold", lastName: "Lead", leadScore: 20 }])
    const q = await getBrokerDailyQueue(owner, NOW)
    expect(q.items.map((i) => i.kind)).toEqual(
      expect.arrayContaining(["visit_today", "hot_uncontacted", "stale_lead"])
    )
    expect(q.counts.visit_today).toBe(1)
    expect(q.items.find((i) => i.kind === "visit_today")?.detail).toContain("Not checked in")
  })
})

describe("getProofDossier", () => {
  it("returns null when the contact is not visible to this broker", async () => {
    expect(await getProofDossier(broker, "c1")).toBeNull()
  })

  it("builds a timestamped first-contact chain with GPS proof", async () => {
    db.contact.findFirst.mockResolvedValue({
      id: "c1",
      firstName: "Asha",
      lastName: "Rao",
      createdAt: new Date("2026-01-14T11:23:00Z"),
      leadSource: "META",
    })
    db.activity.findMany.mockResolvedValue([
      {
        type: "CALL",
        body: "Outbound call 4m12s",
        createdAt: new Date("2026-01-14T11:23:12Z"),
        source: "manual",
        channel: null,
      },
      {
        type: "NOTE",
        body: "Discussed payment plan",
        createdAt: new Date("2026-01-22T10:15:00Z"),
        source: "agent",
        channel: "WHATSAPP",
      },
    ])
    db.siteVisit.findMany.mockResolvedValue([
      {
        scheduledAt: new Date("2026-01-20T11:00:00Z"),
        checkedInAt: new Date("2026-01-20T11:02:00Z"),
        gps: { verified: true },
        outcome: "Liked Tower B",
        notes: "8th floor, east facing",
      },
    ])
    const d = await getProofDossier(broker, "c1")
    expect(d).not.toBeNull()
    expect(d!.firstContactAt).toBe("2026-01-14T11:23:00.000Z")
    expect(d!.events.map((e) => e.kind)).toEqual(["enquiry", "activity", "site_visit", "activity"])
    expect(d!.gpsVerifiedVisits).toBe(1)
    expect(d!.summary).toContain("Proof of first contact")
    expect(d!.summary).toContain("GPS verified")
    expect(db.activity.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workspaceId: WS, contactId: "c1" } })
    )
  })
})
