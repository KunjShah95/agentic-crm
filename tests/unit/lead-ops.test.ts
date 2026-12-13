import { describe, it, expect, vi, beforeEach } from "vitest"

const { db, agents, KnownError } = vi.hoisted(() => ({
  db: {
    webhookEvent: { create: vi.fn() },
    contact: { findFirst: vi.fn(), create: vi.fn() },
    pipelineStage: { findFirst: vi.fn() },
    workspaceMember: { findFirst: vi.fn() },
    deal: { create: vi.fn() },
    activity: { create: vi.fn() },
  },
  agents: {
    runAgent: vi.fn(),
    logAgentActivity: vi.fn(),
    verifyActivityIds: vi.fn(),
    decideApproval: vi.fn(),
  },
  KnownError: class PrismaKnownError extends Error {
    code = "P2002"
  },
}))

vi.mock("@/lib/db", () => ({ db }))
vi.mock("@/modules/agents", () => agents)
vi.mock("@/lib/generated/prisma/client", () => ({
  Prisma: { PrismaClientKnownRequestError: KnownError },
}))

import { handleInboundLead } from "@/modules/leadOps/handle-inbound"

const WS = "ws_capturing_os"

const payload = {
  name: "Asha Rao",
  email: "asha@example.com",
  phone: "+919999999999",
  message: "Interested in 3BHK, budget 70 lakh, in Shilp",
  project: "Shilp",
  config: "3BHK",
  locality: "Prahlad Nagar",
  budget: "55-70 lakh",
  intent: "BUY",
}

let auditSeq = 0
let activitySeq = 0

beforeEach(() => {
  vi.clearAllMocks()
  auditSeq = 0
  activitySeq = 0
  db.webhookEvent.create.mockResolvedValue({ id: "we_1" })
  db.contact.findFirst.mockResolvedValue(null)
  db.contact.create.mockResolvedValue({ id: "c_1" })
  db.pipelineStage.findFirst.mockResolvedValue({ id: "s_open" })
  db.workspaceMember.findFirst.mockResolvedValue({ userId: "u_owner" })
  db.deal.create.mockResolvedValue({ id: "d_1" })
  db.activity.create.mockImplementation(async () => ({ id: `act_${++activitySeq}` }))
  agents.runAgent.mockResolvedValue({
    status: "completed",
    output: { recommendations: [{ action: "CALL", reason: "hot lead" }] },
  })
  agents.logAgentActivity.mockImplementation(async () => ({ id: `audit_${++auditSeq}` }))
  agents.verifyActivityIds.mockResolvedValue({ status: "verified", matched: 2, expected: 2 })
  agents.decideApproval.mockReturnValue({ kind: "requires_approval", reason: "consequential" })
})

const input = (over: Record<string, unknown> = {}) => ({ workspaceId: WS, source: "WEBSITE", payload, ...over })

describe("handleInboundLead — happy path", () => {
  it("captures a lead and waits for human approval by default", async () => {
    const r = await handleInboundLead(input())
    expect(r.status).toBe("awaiting_approval")
    expect(r.contactId).toBe("c_1")
    expect(r.dealId).toBe("d_1")
    expect(r.approval).toBe("requires_approval")
    expect(r.recommendation).toBe("CALL")
    expect(r.draft).toContain("Asha")
    expect(r.verification?.status).toBe("verified")
    expect(r.auditIds.length).toBeGreaterThan(0)
  })

  it("creates an approval TASK, not a sent message, when no send adapter is given", async () => {
    await handleInboundLead(input())
    expect(db.activity.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          workspaceId: WS,
          type: "TASK",
          source: "agent",
          assigneeId: "u_owner",
          body: expect.stringContaining("Approve first response"),
        }),
        select: { id: true },
      })
    )
  })

  it("reuses an existing contact (matched by email, tenant-scoped)", async () => {
    db.contact.findFirst.mockResolvedValue({ id: "c_existing" })
    const r = await handleInboundLead(input())
    expect(r.contactId).toBe("c_existing")
    expect(db.contact.create).not.toHaveBeenCalled()
    expect(db.contact.findFirst).toHaveBeenCalledWith({
      where: { workspaceId: WS, email: "asha@example.com" },
      select: { id: true },
    })
  })
})

describe("idempotency", () => {
  it("a duplicate dedupeKey is a no-op — no contact or deal created", async () => {
    db.webhookEvent.create.mockRejectedValue(new KnownError("dup"))
    const r = await handleInboundLead(input())
    expect(r.status).toBe("duplicate")
    expect(r.note).toContain("already ingested")
    expect(db.contact.create).not.toHaveBeenCalled()
    expect(db.deal.create).not.toHaveBeenCalled()
  })
})

describe("tenant isolation", () => {
  it("every write carries workspaceId", async () => {
    await handleInboundLead(input())
    expect(db.webhookEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ workspaceId: WS }) })
    )
    expect(db.contact.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ workspaceId: WS }) })
    )
    expect(db.deal.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ workspaceId: WS }) })
    )
    expect(db.activity.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ workspaceId: WS }) })
    )
  })

  it("skips the deal when the workspace has no open stage/owner", async () => {
    db.pipelineStage.findFirst.mockResolvedValue(null)
    db.workspaceMember.findFirst.mockResolvedValue(null)
    const r = await handleInboundLead(input())
    expect(r.dealId).toBeUndefined()
    expect(r.note).toContain("deal skipped")
    expect(db.deal.create).not.toHaveBeenCalled()
  })
})

describe("execution + verification + recovery", () => {
  const send = vi.fn().mockResolvedValue({ delivered: true, providerId: "wa_1" })

  it("pre-approved + delivered send produces a verified outcome", async () => {
    agents.decideApproval.mockReturnValue({ kind: "auto", reason: "pre-approved" })
    const r = await handleInboundLead(input(), { send })
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining("Asha") }))
    expect(r.status).toBe("verified")
  })

  it("delivery failure is NOT a verified outcome and escalates instead of silently finishing", async () => {
    agents.decideApproval.mockReturnValue({ kind: "auto", reason: "pre-approved" })
    send.mockResolvedValueOnce({ delivered: false })
    const r = await handleInboundLead(input(), { send })
    // Audit rows persisted, but the business outcome did not: never call this verified.
    expect(r.status).toBe("unverified")
    expect(db.activity.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          workspaceId: WS,
          type: "TASK",
          body: expect.stringContaining("Delivery not confirmed"),
        }),
      })
    )
  })

  it("unverified audit write escalates to a recovery TASK", async () => {
    agents.verifyActivityIds.mockResolvedValue({ status: "unverified", matched: 1, expected: 2 })
    const r = await handleInboundLead(input())
    expect(r.status).toBe("unverified")
    expect(db.activity.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ body: expect.stringContaining("verification unverified") }) })
    )
  })

  it("a throwing verification is error, never verified", async () => {
    agents.verifyActivityIds.mockResolvedValue({ status: "error", detail: "db down" })
    const r = await handleInboundLead(input())
    expect(r.status).toBe("error")
  })
})
