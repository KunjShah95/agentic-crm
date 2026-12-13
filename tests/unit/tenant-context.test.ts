import { describe, it, expect, beforeEach } from "vitest"
import { currentTenant, currentTenantId, enterTenant, isRlsEnforced, runWithTenant } from "@/lib/tenant-context"

const ORIGINAL = { ...process.env }

beforeEach(() => {
  process.env = { ...ORIGINAL }
  delete process.env.RLS_ENFORCE
})

describe("tenant context", () => {
  it("is empty outside a tenant run", () => {
    expect(currentTenant()).toBeNull()
    expect(currentTenantId()).toBeNull()
  })

  it("scopes a run and restores the previous context afterwards", async () => {
    const seen: Array<string | null> = []
    await runWithTenant("w1", async () => {
      seen.push(currentTenantId())
      await runWithTenant("w2", async () => {
        seen.push(currentTenantId())
      })
      // The nested run must not leak outward.
      seen.push(currentTenantId())
    })
    expect(seen).toEqual(["w1", "w2", "w1"])
    expect(currentTenantId()).toBeNull()
  })

  it("is isolated between concurrent runs", async () => {
    const results = await Promise.all([
      runWithTenant("a", async () => {
        await new Promise((r) => setTimeout(r, 10))
        return currentTenantId()
      }),
      runWithTenant("b", async () => currentTenantId()),
    ])
    expect(results).toEqual(["a", "b"])
  })

  it("carries the in-transaction marker", () => {
    runWithTenant({ workspaceId: "w1", inTransaction: true }, () => {
      expect(currentTenant()).toEqual({ workspaceId: "w1", inTransaction: true })
    })
  })

  it("enterTenant applies for the remainder of the execution", () => {
    enterTenant("w9")
    expect(currentTenantId()).toBe("w9")
  })
})

describe("isRlsEnforced", () => {
  it.each([
    ["true", true],
    ["1", true],
    ["yes", true],
    ["false", false],
    ["", false],
  ])("RLS_ENFORCE=%s → %s", (value, expected) => {
    process.env.RLS_ENFORCE = value
    expect(isRlsEnforced()).toBe(expected)
  })
})
