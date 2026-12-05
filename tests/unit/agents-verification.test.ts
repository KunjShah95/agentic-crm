import { describe, it, expect, vi, beforeEach } from "vitest"

const db = vi.hoisted(() => ({
  activity: { findMany: vi.fn() },
}))

vi.mock("@/lib/db", () => ({ db }))

import { verificationOf, verifyByRecheck, verifyActivityIds } from "@/modules/agents/verify"
import { decideApproval, requiresApproval, APPROVAL_REQUIRED_ACTIONS } from "@/modules/agents/approval"

beforeEach(() => vi.clearAllMocks())

describe("Verification Engine", () => {
  describe("verificationOf (pure)", () => {
    it("verified only when matched >= expected and expected > 0", () => {
      expect(verificationOf("x", 3, 3).status).toBe("verified")
      expect(verificationOf("x", 4, 3).status).toBe("verified")
      expect(verificationOf("x", 2, 3).status).toBe("unverified")
      expect(verificationOf("x", 0, 0).status).toBe("unverified") // nothing to verify != verified
      expect(verificationOf("x", 0, 3).status).toBe("unverified")
    })
  })

  describe("verifyByRecheck", () => {
    it("verified when recheck returns >= expected", async () => {
      const v = await verifyByRecheck("rows", 2, async () => 2)
      expect(v.status).toBe("verified")
      expect(v.matched).toBe(2)
    })
    it("unverified when recheck returns short", async () => {
      const v = await verifyByRecheck("rows", 2, async () => 1)
      expect(v.status).toBe("unverified")
    })
    it("a throwing recheck is error, never verified", async () => {
      const v = await verifyByRecheck("rows", 1, async () => { throw new Error("db down") })
      expect(v.status).toBe("error")
      expect(v.detail).toBe("db down")
    })
  })

  describe("verifyActivityIds (tenant-scoped re-query)", () => {
    it("re-reads source of truth by id AND workspaceId", async () => {
      db.activity.findMany.mockResolvedValue([{ id: "a" }, { id: "b" }])
      const v = await verifyActivityIds("ws_1", ["a", "b"])
      expect(v.status).toBe("verified")
      expect(db.activity.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { workspaceId: "ws_1", id: { in: ["a", "b"] } } })
      )
    })
    it("unverified when not all ids come back", async () => {
      db.activity.findMany.mockResolvedValue([{ id: "a" }])
      const v = await verifyActivityIds("ws_1", ["a", "b"])
      expect(v.status).toBe("unverified")
      expect(v.matched).toBe(1)
      expect(v.expected).toBe(2)
    })
    it("empty id list is not 'verified'", async () => {
      const v = await verifyActivityIds("ws_1", [])
      expect(v.status).toBe("unverified")
      expect(db.activity.findMany).not.toHaveBeenCalled()
    })
    it("a DB error is error, not verified", async () => {
      db.activity.findMany.mockRejectedValue(new Error("boom"))
      const v = await verifyActivityIds("ws_1", ["a"])
      expect(v.status).toBe("error")
    })
  })
})

describe("Approval boundary", () => {
  it("drafting/recommending is never gated; only execution is", () => {
    expect(requiresApproval("draft_message")).toBe(false)
    expect(requiresApproval("research")).toBe(false)
    expect(requiresApproval("score_lead")).toBe(false)
  })
  it("consequential real-estate actions require human approval", () => {
    for (const a of ["send_message", "schedule_meeting", "approve_booking", "alter_payment", "mark_payment_paid", "send_demand_letter", "change_commission", "delete", "create_booking", "close_deal"]) {
      expect(requiresApproval(a), a).toBe(true)
    }
  })
  it("financial / legal / destructive are in the hard list", () => {
    for (const a of ["approve_booking", "alter_payment", "send_demand_letter", "apply_refund", "delete", "change_commission"]) {
      expect((APPROVAL_REQUIRED_ACTIONS as readonly string[]).includes(a), a).toBe(true)
    }
  })
  it("alwaysAllow overrides; explicit requireApproval forces; preApproved relaxes default", () => {
    expect(decideApproval("send_message", { alwaysAllow: ["send_message"] }).kind).toBe("auto")
    expect(decideApproval("anything", { requireApproval: ["anything"] }).kind).toBe("requires_approval")
    expect(decideApproval("send_message", { preApproved: ["send_message"] }).kind).toBe("auto")
  })
  it("hard boundary: bookings/payments/legal/destructive can never be agent-autonomous, even if pre-approved or allow-listed", () => {
    for (const a of ["approve_booking", "alter_payment", "mark_payment_paid", "send_demand_letter", "apply_refund", "close_deal", "change_commission", "delete"]) {
      expect(requiresApproval(a), a).toBe(true)
      expect(requiresApproval(a, { preApproved: [a] }), `${a} preApproved`).toBe(true)
      expect(requiresApproval(a, { alwaysAllow: [a] }), `${a} alwaysAllow`).toBe(true)
    }
  })
  it("non-hard consequential (e.g. send_message) CAN be pre-approved", () => {
    expect(requiresApproval("send_message")).toBe(true)
    expect(requiresApproval("send_message", { preApproved: ["send_message"] })).toBe(false)
  })
})
