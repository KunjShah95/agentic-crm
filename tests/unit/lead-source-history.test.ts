import { describe, it, expect, vi, beforeEach } from "vitest"

const db = vi.hoisted(() => ({
  contact: { findFirst: vi.fn() },
  leadTouch: { findMany: vi.fn() },
}))
vi.mock("@/lib/db", () => ({ db }))

import { getLeadSourceHistory } from "@/modules/contacts/queries"

const scope = { workspaceId: "w1", role: "ADMIN" as const, brokerId: null }

beforeEach(() => {
  db.contact.findFirst.mockReset()
  db.leadTouch.findMany.mockReset()
  db.contact.findFirst.mockResolvedValue({ id: "c1", firstName: "Ravi", lastName: "Patel", leadSource: "META", createdAt: new Date("2026-12-01") })
  db.leadTouch.findMany.mockResolvedValue([
    { id: "t1", source: "META", occurredAt: new Date("2026-12-01") },
    { id: "t2", source: "WHATSAPP_INBOUND", occurredAt: new Date("2026-12-03") },
  ])
})

describe("getLeadSourceHistory", () => {
  it("returns first, last and the ordered history", async () => {
    const h = await getLeadSourceHistory(scope, "c1")
    expect(h?.firstTouch?.source).toBe("META")
    expect(h?.lastTouch?.source).toBe("WHATSAPP_INBOUND")
    expect(db.leadTouch.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workspaceId: "w1", contactId: "c1" }, orderBy: { occurredAt: "asc" } }),
    )
  })

  it("returns null and reads no touches when the contact is not visible", async () => {
    db.contact.findFirst.mockResolvedValue(null)
    expect(await getLeadSourceHistory(scope, "foreign")).toBeNull()
    expect(db.leadTouch.findMany).not.toHaveBeenCalled()
  })

  it("applies broker scoping to the contact lookup", async () => {
    await getLeadSourceHistory({ workspaceId: "w1", role: "BROKER", brokerId: "b1" }, "c1")
    expect(db.contact.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ deals: { some: { brokerId: "b1" } } }) }),
    )
  })
})
