import { describe, it, expect, vi, beforeEach } from "vitest"

const db = vi.hoisted(() => ({
  constructionUpdate: { findMany: vi.fn() },
}))
vi.mock("@/lib/db", () => ({ db }))

import { listBuyerVisibleUpdates } from "@/modules/property/queries"

beforeEach(() => {
  db.constructionUpdate.findMany.mockReset()
  db.constructionUpdate.findMany.mockResolvedValue([])
})

describe("listBuyerVisibleUpdates", () => {
  it("returns nothing (and queries nothing) when the buyer owns no unit", async () => {
    expect(await listBuyerVisibleUpdates("w1", [])).toEqual([])
    expect(db.constructionUpdate.findMany).not.toHaveBeenCalled()
  })

  it("only reads published updates for the buyer's projects", async () => {
    await listBuyerVisibleUpdates("w1", ["p1", "p2"])
    expect(db.constructionUpdate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: "w1", projectId: { in: ["p1", "p2"] }, publishedToBuyers: true },
      }),
    )
  })
})
