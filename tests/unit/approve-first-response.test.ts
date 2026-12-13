import { describe, it, expect, vi, beforeEach } from "vitest"

const { db, mocks } = vi.hoisted(() => ({
  db: {
    activity: { findFirst: vi.fn(), update: vi.fn() },
  },
  mocks: {
    auth: vi.fn(),
    requireWorkspaceMember: vi.fn(),
    sendWhatsApp: vi.fn(),
    logAgentActivity: vi.fn(),
    verifyActivityIds: vi.fn(),
  },
}))

vi.mock("@/lib/db", () => ({ db }))
vi.mock("@/lib/auth", () => ({ auth: mocks.auth }))
vi.mock("@/lib/permissions", () => ({ requireWorkspaceMember: mocks.requireWorkspaceMember }))
vi.mock("@/modules/whatsapp/adapter", () => ({ sendWhatsApp: mocks.sendWhatsApp }))
vi.mock("@/modules/agents", () => ({
  logAgentActivity: mocks.logAgentActivity,
  verifyActivityIds: mocks.verifyActivityIds,
}))

import { approveFirstResponseAction } from "@/modules/leadOps/approve"

const TASK = {
  id: "a1",
  contactId: "c1",
  body: "Approve first response to Asha Rao (score 80),",
  contact: { firstName: "Asha", lastName: "Rao", phone: "+919999999999" },
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.auth.mockResolvedValue({ user: { id: "u1" } })
  mocks.requireWorkspaceMember.mockResolvedValue(undefined)
  db.activity.findFirst.mockResolvedValue(TASK)
  db.activity.update.mockResolvedValue({ id: "a1" })
  mocks.sendWhatsApp.mockResolvedValue({ id: "wa_1", mock: false, to: "+919999999999" })
  mocks.logAgentActivity.mockResolvedValue({ id: "audit_1" })
  mocks.verifyActivityIds.mockResolvedValue({ status: "verified", matched: 1, expected: 1 })
})

describe("approveFirstResponseAction", () => {
  it("sends the approved first response, closes the task and verifies the audit row", async () => {
    const r = await approveFirstResponseAction("ws1", "a1")
    expect(r.data).toMatchObject({ ok: true, status: "verified", providerId: "wa_1" })
    expect(mocks.sendWhatsApp).toHaveBeenCalledWith(
      expect.objectContaining({ to: "+919999999999", body: expect.stringContaining("Asha") })
    )
    expect(db.activity.update).toHaveBeenCalledWith({
      where: { id: "a1", workspaceId: "ws1" },
      data: { completedAt: expect.any(Date) },
    })
    expect(mocks.verifyActivityIds).toHaveBeenCalledWith(
      "ws1",
      ["audit_1"],
      expect.any(String)
    )
  })

  it("only accepts an open agent approval task in the workspace", async () => {
    db.activity.findFirst.mockResolvedValue(null)
    const r = await approveFirstResponseAction("ws1", "a1")
    expect(r.error).toMatchObject({ code: "NOT_FOUND" })
    expect(mocks.sendWhatsApp).not.toHaveBeenCalled()
    expect(db.activity.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ workspaceId: "ws1", source: "agent", type: "TASK" }) })
    )
  })

  it("rejects a task that is not an approval request", async () => {
    db.activity.findFirst.mockResolvedValue({ ...TASK, body: "Follow-up call" })
    const r = await approveFirstResponseAction("ws1", "a1")
    expect(r.error).toMatchObject({ code: "VALIDATION" })
    expect(mocks.sendWhatsApp).not.toHaveBeenCalled()
  })

  it("rejects a lead without a phone number", async () => {
    db.activity.findFirst.mockResolvedValue({ ...TASK, contact: { ...TASK.contact, phone: null } })
    const r = await approveFirstResponseAction("ws1", "a1")
    expect(r.error).toMatchObject({ code: "VALIDATION" })
    expect(mocks.sendWhatsApp).not.toHaveBeenCalled()
  })

  it("escalates when the audit verification fails", async () => {
    mocks.verifyActivityIds.mockResolvedValue({ status: "unverified", matched: 0, expected: 1 })
    const r = await approveFirstResponseAction("ws1", "a1")
    expect(r.data).toMatchObject({ status: "unverified" })
    expect(mocks.logAgentActivity).toHaveBeenCalledWith(
      expect.objectContaining({ activityType: "TASK" })
    )
  })
})
