import { describe, it, expect, vi, beforeEach } from "vitest"

const db = vi.hoisted(() => ({
  buyerPortalAccess: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  contact: { findFirst: vi.fn() },
  deal: { findMany: vi.fn() },
  generatedDocument: { findMany: vi.fn(), findFirst: vi.fn() },
  constructionUpdate: { findMany: vi.fn() },
  auditLog: { create: vi.fn() },
}))
vi.mock("@/lib/db", () => ({ db }))
vi.mock("@/lib/auth", () => ({ auth: vi.fn().mockResolvedValue({ user: { id: "u1" } }) }))
vi.mock("@/lib/permissions", () => ({ requireWorkspaceMember: vi.fn().mockResolvedValue({ role: "ADMIN" }) }))

import { createBuyerAccess, getBuyerDocument, getBuyerPortal, revokeBuyerAccess } from "@/modules/buyerPortal/actions"

const grant = { id: "bpa1", workspaceId: "w1", contactId: "c1", token: "tok", expiresAt: new Date(Date.now() + 86_400_000), contact: { id: "c1" }, workspace: { id: "w1", name: "Acme" } }

beforeEach(() => {
  Object.values(db).forEach((model) => Object.values(model).forEach((fn) => fn.mockReset()))
  db.buyerPortalAccess.findUnique.mockResolvedValue(grant)
  db.buyerPortalAccess.findFirst.mockResolvedValue({ id: "bpa1" })
  db.buyerPortalAccess.create.mockResolvedValue({ id: "bpa-new", token: "tok2" })
  db.buyerPortalAccess.update.mockResolvedValue({})
  db.buyerPortalAccess.delete.mockResolvedValue({})
  db.contact.findFirst.mockResolvedValue({ id: "c1" })
  db.deal.findMany.mockResolvedValue([{ id: "d1" }])
  db.generatedDocument.findMany.mockResolvedValue([])
  db.constructionUpdate.findMany.mockResolvedValue([])
  db.auditLog.create.mockResolvedValue({})
})

describe("buyer portal access", () => {
  it("refuses an expired token without touching lastSeenAt", async () => {
    db.buyerPortalAccess.findUnique.mockResolvedValue({ ...grant, expiresAt: new Date(Date.now() - 1000) })
    expect(await getBuyerPortal("tok")).toBeNull()
    expect(db.buyerPortalAccess.update).not.toHaveBeenCalled()
  })

  it("resolves documents through the contact's deals, not a contactId column", async () => {
    await getBuyerPortal("tok")
    expect(db.generatedDocument.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ workspaceId: "w1", dealId: { in: ["d1"] } }) }),
    )
  })

  it("refuses a document outside the buyer's deals", async () => {
    db.deal.findMany.mockResolvedValue([])
    expect(await getBuyerDocument("tok", "doc-x")).toBeNull()
    expect(db.generatedDocument.findFirst).not.toHaveBeenCalled()
  })

  it("resolves a document scoped to the buyer's deals", async () => {
    db.generatedDocument.findFirst.mockResolvedValue({ id: "doc1", renderedHtml: "<p/>", template: { name: "Receipt", kind: "RECEIPT" } })
    const doc = await getBuyerDocument("tok", "doc1")
    expect(doc?.id).toBe("doc1")
    expect(db.generatedDocument.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ id: "doc1", workspaceId: "w1", dealId: { in: ["d1"] } }) }),
    )
  })

  it("cannot revoke another workspace's grant", async () => {
    db.buyerPortalAccess.findFirst.mockResolvedValue(null)
    await expect(revokeBuyerAccess("w1", "foreign")).rejects.toThrow()
    expect(db.buyerPortalAccess.delete).not.toHaveBeenCalled()
  })

  it("revokes and audits", async () => {
    await revokeBuyerAccess("w1", "bpa1")
    expect(db.buyerPortalAccess.delete).toHaveBeenCalledWith({ where: { id: "bpa1" } })
    expect(db.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ action: "buyer_access.revoked", entityId: "bpa1" }) }),
    )
  })

  it("audits a minted share link", async () => {
    await createBuyerAccess("w1", "c1", 30)
    expect(db.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ action: "buyer_access.created", entityId: "bpa-new" }) }),
    )
  })
})
