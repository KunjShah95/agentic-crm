import { describe, it, expect, beforeEach, vi } from "vitest"
import { UnipileProvider, unipileBaseUrl } from "@/modules/social/providers/unipile"

const ORIGINAL = { ...process.env }

beforeEach(() => {
  process.env = { ...ORIGINAL }
  delete process.env.UNIPILE_API_KEY
  delete process.env.UNIPILE_DSN
  delete process.env.UNIPILE_WEBHOOK_SECRET
})

function configured() {
  process.env.UNIPILE_API_KEY = "key"
  process.env.UNIPILE_DSN = "api8.unipile.com:13443"
}

describe("unipileBaseUrl", () => {
  it("adds https to a bare host and leaves a full URL alone", () => {
    expect(unipileBaseUrl("api8.unipile.com:13443")).toBe("https://api8.unipile.com:13443")
    expect(unipileBaseUrl("https://x.example/")).toBe("https://x.example")
  })
})

describe("UnipileProvider config", () => {
  it("is unconfigured without credentials and names what is missing", () => {
    const p = new UnipileProvider()
    expect(p.isConfigured()).toBe(false)
    expect(p.configStatus().missing).toEqual(["UNIPILE_API_KEY", "UNIPILE_DSN"])
  })

  it("is configured with an API key and DSN", () => {
    configured()
    expect(new UnipileProvider().isConfigured()).toBe(true)
  })
})

describe("UnipileProvider webhook verification", () => {
  it("fails closed in production without a secret", () => {
    configured()
    vi.stubEnv("NODE_ENV", "production")
    expect(new UnipileProvider().verifyWebhook({ headers: {} })).toBe(false)
    vi.unstubAllEnvs()
  })

  it("accepts the shared secret header and rejects a wrong one", () => {
    configured()
    process.env.UNIPILE_WEBHOOK_SECRET = "s3cret"
    const p = new UnipileProvider()
    expect(p.verifyWebhook({ headers: { "x-unipile-webhook-secret": "s3cret" } })).toBe(true)
    expect(p.verifyWebhook({ headers: { "x-unipile-webhook-secret": "nope" } })).toBe(false)
    expect(p.verifyWebhook({ headers: { authorization: "Bearer s3cret" } })).toBe(true)
    expect(p.verifyWebhook({ headers: {} })).toBe(false)
  })
})

describe("UnipileProvider parseEvents", () => {
  it("parses an inbound WhatsApp message", () => {
    const events = new UnipileProvider().parseEvents({
      event: "message_received",
      account_id: "acc1",
      message: {
        id: "msg1",
        chat_id: "chat1",
        sender_id: "919812345678",
        sender_name: "Ravi",
        text: "Interested in 3BHK",
        timestamp: "2026-12-05T10:00:00Z",
      },
    })
    expect(events).toEqual([
      {
        kind: "message",
        externalId: "msg1",
        from: { number: "919812345678", handle: "919812345678", name: "Ravi" },
        body: "Interested in 3BHK",
        mediaType: undefined,
        timestamp: "2026-12-05T10:00:00.000Z",
        threadId: "chat1",
      },
    ])
  })

  it("parses a nested delivery receipt", () => {
    const events = new UnipileProvider().parseEvents({
      event: "message_read",
      data: { message: { id: "wamid.OUT", timestamp: 1764921600 } },
    })
    expect(events).toEqual([
      { kind: "status", externalId: "wamid.OUT", status: "read", error: undefined, timestamp: "2025-12-05T08:00:00.000Z" },
    ])
  })

  it("describes media without inventing text", () => {
    const [event] = new UnipileProvider().parseEvents({
      event: "message_received",
      message: { id: "m2", sender_id: "9198", attachments: [{ type: "image/png" }] },
    })
    expect(event.kind).toBe("message")
    if (event.kind === "message") {
      expect(event.mediaType).toBe("image")
      expect(event.body).toBe("[image]")
    }
  })

  it("ignores payloads with no message id", () => {
    expect(new UnipileProvider().parseEvents({ event: "message_received" })).toEqual([])
  })
})
