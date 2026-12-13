import { createHmac } from "node:crypto"
import { describe, it, expect, vi, beforeEach } from "vitest"

const { db, kernel } = vi.hoisted(() => ({
  db: { socialConnection: { findFirst: vi.fn() } },
  kernel: { handleInboundLead: vi.fn() },
}))

vi.mock("@/lib/db", () => ({ db }))
vi.mock("@/modules/leadOps/handle-inbound", () => ({
  handleInboundLead: kernel.handleInboundLead,
}))

import {
  verifyComposioSignature,
  extractEntityId,
  extractSource,
  handleComposioWebhook,
  createComposioSendAdapter,
  COMPOSIO_SIGNATURE_HEADER,
} from "@/modules/leadOps/adapters/composio"
import { AppError } from "@/lib/errors"

const SECRET = "whsec_test"
const sign = (body: string) => createHmac("sha256", SECRET).update(body).digest("hex")

const eventBody = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    entityId: "ent_1",
    source: "instagram",
    payload: { name: "Asha Rao", email: "asha@example.com", phone: "+919999999999" },
    ...over,
  })

beforeEach(() => {
  vi.clearAllMocks()
  db.socialConnection.findFirst.mockResolvedValue({ workspaceId: "ws_1" })
  kernel.handleInboundLead.mockResolvedValue({ status: "awaiting_approval", auditIds: ["a1"] })
})

describe("verifyComposioSignature", () => {
  it("accepts a valid HMAC over the raw body", () => {
    const body = eventBody()
    expect(verifyComposioSignature(body, sign(body), SECRET)).toBe(true)
    expect(verifyComposioSignature(body, `sha256=${sign(body)}`, SECRET)).toBe(true)
  })
  it("rejects tampering, wrong secret, missing header/secret, and length mismatches", () => {
    const body = eventBody()
    expect(verifyComposioSignature(`${body} `, sign(body), SECRET)).toBe(false)
    expect(verifyComposioSignature(body, sign(body), "wrong")).toBe(false)
    expect(verifyComposioSignature(body, null, SECRET)).toBe(false)
    expect(verifyComposioSignature(body, sign(body), "")).toBe(false)
    expect(verifyComposioSignature(body, "deadbeef", SECRET)).toBe(false)
  })
  it("uses the expected header name", () => {
    expect(COMPOSIO_SIGNATURE_HEADER).toBe("x-composio-signature")
  })
})

describe("event extraction", () => {
  it("finds the entity across common shapes", () => {
    expect(extractEntityId({ entityId: "a" })).toBe("a")
    expect(extractEntityId({ connectionId: "b" })).toBe("b")
    expect(extractEntityId({ entity: { id: "c" } })).toBe("c")
    expect(extractEntityId({ metadata: { entityId: " d " } })).toBe("d")
    expect(extractEntityId({})).toBeNull()
  })
  it("canonicalises the source slug and falls back", () => {
    expect(extractSource({ source: "instagram" })).toBe("META")
    expect(extractSource({ toolName: "acme-crm" })).toBe("ACME_CRM")
    expect(extractSource({})).toBe("COMPOSIO")
  })
})

describe("handleComposioWebhook", () => {
  it("resolves the tenant from the connection registry and calls the kernel", async () => {
    const body = eventBody()
    const r = await handleComposioWebhook({ rawBody: body, signature: sign(body), secret: SECRET })
    expect(r).toEqual(
      expect.objectContaining({ workspaceId: "ws_1", entityId: "ent_1", source: "META" })
    )
    expect(db.socialConnection.findFirst).toHaveBeenCalledWith({
      where: { provider: "composio", externalAccountId: "ent_1", status: "active" },
    })
    expect(kernel.handleInboundLead).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws_1",
        source: "META",
        actorId: "composio:ent_1",
        payload: expect.objectContaining({ email: "asha@example.com" }),
      })
    )
  })

  it("rejects a bad signature before any DB lookup", async () => {
    const body = eventBody()
    await expect(
      handleComposioWebhook({ rawBody: body, signature: "bad", secret: SECRET })
    ).rejects.toMatchObject({ code: "UNAUTHORIZED", status: 401 } as Partial<AppError>)
    expect(db.socialConnection.findFirst).not.toHaveBeenCalled()
    expect(kernel.handleInboundLead).not.toHaveBeenCalled()
  })

  it("404s when the entity is not mapped to an active workspace", async () => {
    db.socialConnection.findFirst.mockResolvedValue(null)
    const body = eventBody()
    await expect(
      handleComposioWebhook({ rawBody: body, signature: sign(body), secret: SECRET })
    ).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 } as Partial<AppError>)
    expect(kernel.handleInboundLead).not.toHaveBeenCalled()
  })

  it("400s on invalid JSON or missing entity id", async () => {
    await expect(
      handleComposioWebhook({ rawBody: "not json", signature: sign("not json"), secret: SECRET })
    ).rejects.toMatchObject({ code: "VALIDATION", status: 400 } as Partial<AppError>)
    const body = eventBody({ entityId: undefined, connectionId: undefined, entity: undefined })
    await expect(
      handleComposioWebhook({ rawBody: body, signature: sign(body), secret: SECRET })
    ).rejects.toMatchObject({ code: "VALIDATION", status: 400 } as Partial<AppError>)
  })
})

describe("createComposioSendAdapter", () => {
  it("invokes the injected tool and maps delivery result", async () => {
    const invoke = vi.fn().mockResolvedValue({ delivered: true, id: "msg_1" })
    const adapter = createComposioSendAdapter(invoke)
    const out = await adapter({ to: "+919999999999", name: "Asha", text: "Hi", channel: "WHATSAPP" })
    expect(out).toEqual({ delivered: true, providerId: "msg_1" })
    expect(invoke).toHaveBeenCalledWith({
      tool: "COMPOSIO_SEND_MESSAGE",
      arguments: { to: "+919999999999", text: "Hi", channel: "WHATSAPP" },
    })
  })

  it("maps success:true and reports undelivered", async () => {
    const adapter = createComposioSendAdapter(vi.fn().mockResolvedValue({ success: true, providerId: "p" }))
    expect(await adapter({ to: "a@b.com", name: "A", text: "x", channel: "EMAIL" })).toEqual({
      delivered: true,
      providerId: "p",
    })
    const bad = createComposioSendAdapter(vi.fn().mockResolvedValue({ delivered: false }))
    expect((await bad({ to: "a@b.com", name: "A", text: "x", channel: "EMAIL" })).delivered).toBe(false)
  })
})
