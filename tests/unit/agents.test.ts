import { describe, it, expect, vi, beforeEach } from "vitest"

const db = vi.hoisted(() => ({
  contact: { findFirst: vi.fn(), count: vi.fn() },
  deal: { findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn() },
  activity: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn() },
  auditLog: { create: vi.fn() },
}))

vi.mock("@/lib/db", () => ({ db }))

import { runAgent, logAgentActivity, type AgentType } from "@/modules/agents"

const WS = "ws_1"
const OTHER_WS = "ws_other"

const contact = {
  id: "c_1",
  firstName: "Asha",
  lastName: "Rao",
  email: "asha@example.com",
  phone: "+919999999999",
  leadScore: 80,
  leadSource: "WEBSITE",
  createdAt: new Date("2026-09-01T00:00:00Z"),
  requirementsJson: { bhk: "BHK2" },
}

beforeEach(() => {
  vi.clearAllMocks()
  // Default: contact exists in this workspace, no deal/activity rows.
  db.contact.findFirst.mockResolvedValue(contact)
  db.deal.findFirst.mockResolvedValue(null)
  db.activity.findFirst.mockResolvedValue(null)
  db.activity.findMany.mockResolvedValue([])
  db.deal.findMany.mockResolvedValue([])
  db.deal.count.mockResolvedValue(0)
  db.contact.count.mockResolvedValue(0)
  db.activity.create.mockResolvedValue({})
})

describe("runAgent contract", () => {
  it("returns completed with the same signature as the Phase-1 stub", async () => {
    const r = await runAgent("summarizer", WS, {})
    expect(r.status).toBe("completed")
    expect(r.type).toBe("summarizer")
    expect(r.workspaceId).toBe(WS)
    expect(r).toHaveProperty("output")
  })

  it("unknown type is noop, not a throw", async () => {
    const r = await runAgent("nope" as AgentType, WS, {})
    expect(r.status).toBe("noop")
  })

  it("every known type runs", async () => {
    const types: AgentType[] = ["outreach", "research", "scheduler", "qualifier", "summarizer"]
    for (const t of types) {
      const r = await runAgent(t, WS, { contactId: "c_1" })
      expect(r.status).toBe("completed")
      expect(r.type).toBe(t)
    }
  })
})

describe("tenant isolation", () => {
  it("scopes the contact lookup to the workspace (findFirst, not findUnique)", async () => {
    await runAgent("qualifier", WS, { contactId: "c_1" })
    expect(db.contact.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "c_1", workspaceId: WS } })
    )
  })

  it("scopes deal and activity reads to the workspace", async () => {
    await runAgent("research", WS, { contactId: "c_1" })
    expect(db.deal.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { contactId: "c_1", workspaceId: WS } })
    )
    expect(db.activity.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workspaceId: WS, contactId: "c_1" } })
    )
  })

  it("a contact in another workspace is not found", async () => {
    db.contact.findFirst.mockResolvedValue(null) // scoped query returns nothing
    const r = await runAgent("qualifier", OTHER_WS, { contactId: "c_1" })
    const out = r.output as { error?: string }
    expect(out.error).toBe("contact not found")
    expect(db.contact.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "c_1", workspaceId: OTHER_WS } })
    )
  })
})

describe("qualifier", () => {
  it("uses stored leadScore and returns ranked recommendations", async () => {
    db.deal.findFirst.mockResolvedValue({ bookingStage: "INQUIRY" })
    const r = await runAgent("qualifier", WS, { contactId: "c_1" })
    const out = r.output as { score: number; band: string; recommendations: unknown[] }
    expect(out.score).toBe(80)
    expect(out.band).toBe("hot")
    expect(out.recommendations.length).toBeGreaterThan(0)
  })

  it("requires contactId", async () => {
    const r = await runAgent("qualifier", WS, {})
    expect((r.output as { error?: string }).error).toBe("contactId required")
    expect(db.contact.findFirst).not.toHaveBeenCalled()
  })
})

describe("scheduler", () => {
  it("returns 3 follow-up activities without persisting", async () => {
    const r = await runAgent("scheduler", WS, { contactId: "c_1" })
    const out = r.output as { activities: unknown[] }
    expect(out.activities).toHaveLength(3)
    expect(db.activity.create).not.toHaveBeenCalled() // pure; caller persists
  })
})

describe("outreach", () => {
  it("drafts a message via deterministic template with no LLM key", async () => {
    const r = await runAgent("outreach", WS, { contactId: "c_1", intent: "nudge" })
    const out = r.output as { message: string; channel: string }
    expect(out.message).toContain("Asha")
    expect(out.channel).toBe("WHATSAPP")
  })
})

describe("summarizer", () => {
  it("summarizes a contact", async () => {
    const r = await runAgent("summarizer", WS, { contactId: "c_1" })
    expect((r.output as { summary: string }).summary).toContain("Asha")
  })
  it("summarizes the workspace when no contactId", async () => {
    db.contact.count.mockResolvedValue(5)
    db.deal.count.mockResolvedValueOnce(3).mockResolvedValueOnce(2)
    const r = await runAgent("summarizer", WS, {})
    const out = r.output as { scope: string; counts: { contacts: number } }
    expect(out.scope).toBe("workspace")
    expect(out.counts.contacts).toBe(5)
    expect(db.contact.count).toHaveBeenCalledWith({ where: { workspaceId: WS } })
  })
})

describe("logAgentActivity", () => {
  it("writes a tenant-scoped source=agent NOTE, createdBy actor or 'agent'", async () => {
    await logAgentActivity({ workspaceId: WS, body: "did a thing", contactId: "c_1", actorId: "u_1" })
    expect(db.activity.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          workspaceId: WS,
          source: "agent",
          createdBy: "u_1",
          contactId: "c_1",
          type: "NOTE",
          body: "did a thing",
        }),
      }),
    )
  })
  it("defaults createdBy to 'agent'", async () => {
    await logAgentActivity({ workspaceId: WS, body: "x" })
    expect(db.activity.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ createdBy: "agent", workspaceId: WS, source: "agent" }),
      }),
    )
  })
})
