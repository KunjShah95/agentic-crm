/**
 * Unipile provider — WhatsApp through a hosted account.
 *
 * This is what makes personal-number WhatsApp capture possible: Unipile hosts
 * the WhatsApp account (personal or business) and mirrors its conversations,
 * so inbound messages arrive by webhook and outbound messages leave through
 * their API. The Meta Cloud provider only speaks for a WhatsApp Business
 * number, which a salesperson's own number is not.
 *
 * Configuration (all optional until the provider is used):
 *   UNIPILE_API_KEY         API key from the Unipile dashboard (required)
 *   UNIPILE_DSN             host[:port] or a full https URL (required)
 *   UNIPILE_WEBHOOK_SECRET  shared secret sent back on webhook calls
 *   UNIPILE_HOSTED_AUTH_URL optional hosted onboarding link for getAuthUrl
 *   UNIPILE_SEND_PATH       send endpoint path, default /messages
 *
 * The API is versioned by the deployment, so endpoint paths that have moved
 * between versions are configuration rather than code: a wrong path fails with
 * the provider's status instead of being silently guessed.
 */

import crypto from "crypto"
import type { MessagingProvider, NormalizedEvent, SendResult, Tokens } from "../types"

type UnipileAccount = { id: string; name?: string; type?: string }

function config() {
  return {
    apiKey: process.env.UNIPILE_API_KEY ?? "",
    dsn: process.env.UNIPILE_DSN ?? "",
    webhookSecret: process.env.UNIPILE_WEBHOOK_SECRET ?? "",
    hostedAuthUrl: process.env.UNIPILE_HOSTED_AUTH_URL ?? "",
    sendPath: process.env.UNIPILE_SEND_PATH || "/messages",
  }
}

export function unipileBaseUrl(dsn: string): string {
  const trimmed = dsn.replace(/\/+$/, "")
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  return `https://${trimmed}`
}

function apiUrl(path: string): string {
  const { dsn } = config()
  return `${unipileBaseUrl(dsn)}/api/v1${path}`
}

function headers(): Record<string, string> {
  return { "X-API-KEY": config().apiKey, "Content-Type": "application/json" }
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a)
  const bb = Buffer.from(b)
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb)
}

type AnyRecord = Record<string, unknown>
const rec = (v: unknown): AnyRecord => (v && typeof v === "object" ? (v as AnyRecord) : {})
const firstStr = (...vals: unknown[]): string | undefined => {
  for (const v of vals) if (typeof v === "string" && v.trim()) return v.trim()
  for (const v of vals) if (typeof v === "number") return String(v)
  return undefined
}

function iso(v: unknown): string {
  if (typeof v === "number") return new Date(v > 1e12 ? v : v * 1000).toISOString()
  if (typeof v === "string" && v) {
    const d = new Date(v)
    if (!Number.isNaN(d.getTime())) return d.toISOString()
  }
  return new Date().toISOString()
}

export class UnipileProvider implements MessagingProvider {
  readonly name = "unipile"

  isConfigured(): boolean {
    const c = config()
    return Boolean(c.apiKey && c.dsn)
  }

  configStatus() {
    const c = config()
    const present: string[] = []
    const missing: string[] = []
    for (const [key, name] of [
      [c.apiKey, "UNIPILE_API_KEY"],
      [c.dsn, "UNIPILE_DSN"],
    ] as const) {
      if (key) present.push(name)
      else missing.push(name)
    }
    if (c.webhookSecret) present.push("UNIPILE_WEBHOOK_SECRET")
    return { ok: missing.length === 0, missing, present }
  }

  getAuthUrl(state: string): string {
    const c = config()
    if (!c.hostedAuthUrl) {
      throw new Error(
        "Unipile accounts are linked from the Unipile dashboard. Set UNIPILE_HOSTED_AUTH_URL to use a hosted onboarding link.",
      )
    }
    const url = new URL(c.hostedAuthUrl)
    url.searchParams.set("state", state)
    return url.toString()
  }

  /**
   * Unipile has no OAuth code exchange: the account already exists in the
   * dashboard, and `code` is either its id or ignored. This discovers the
   * WhatsApp account and returns the connection tokens for it.
   */
  async handleCallback(params: { code: string }): Promise<Tokens> {
    const c = config()
    if (!c.apiKey || !c.dsn) throw new Error("Unipile is not configured: set UNIPILE_API_KEY and UNIPILE_DSN.")
    const res = await fetch(apiUrl("/accounts"), { headers: headers() })
    if (!res.ok) throw new Error(`Unipile account lookup failed: ${res.status}`)
    const data = (await res.json().catch(() => ({}))) as { items?: UnipileAccount[] }
    const accounts = data.items ?? []
    const account =
      accounts.find((a) => a.id === params.code) ??
      accounts.find((a) => (a.type ?? "").toUpperCase() === "WHATSAPP")
    if (!account) throw new Error("No WhatsApp account found on this Unipile workspace.")

    return {
      accessToken: c.apiKey,
      externalAccountId: account.id,
      displayName: account.name,
      metadata: { accountId: account.id, provider: "unipile" },
    }
  }

  /** The API key does not expire; refreshing just re-states the account. */
  async refresh(accountId: string): Promise<Tokens> {
    return {
      accessToken: config().apiKey,
      externalAccountId: accountId,
      metadata: { accountId, provider: "unipile" },
    }
  }

  /**
   * Webhook authenticity. When a secret is configured it must be echoed in
   * `x-unipile-webhook-secret` (configure that header on the webhook in the
   * Unipile dashboard) or as a bearer token. Without one, production rejects
   * and development accepts, matching the other providers.
   */
  verifyWebhook(request: {
    headers?: Record<string, string>
    rawBody?: string
  }): boolean {
    const { webhookSecret } = config()
    const lower: Record<string, string> = {}
    for (const [k, v] of Object.entries(request.headers ?? {})) lower[k.toLowerCase()] = v

    if (!webhookSecret) return process.env.NODE_ENV !== "production"

    const header = lower["x-unipile-webhook-secret"] ?? ""
    if (header && safeEqual(header, webhookSecret)) return true
    const bearer = (lower["authorization"] ?? "").replace(/^Bearer\s+/i, "")
    return Boolean(bearer) && safeEqual(bearer, webhookSecret)
  }

  /**
   * Tolerant webhook parser. Unipile nests the message under `message`,
   * `data.message` or the root depending on the event version, so each field is
   * probed in the same order rather than assuming one shape.
   */
  parseEvents(payload: unknown): NormalizedEvent[] {
    const root = rec(payload)
    // Some deliveries carry an array of events.
    if (Array.isArray(root.events)) {
      return root.events.flatMap((e) => this.parseEvents(e))
    }

    const event = String(root.event ?? root.type ?? "").toLowerCase()
    const data = rec(root.data)
    const message = rec(root.message ?? data.message ?? data ?? root)
    const externalId = firstStr(message.id, message.message_id, root.message_id, message.object_id)
    if (!externalId) return []

    const timestamp = iso(message.timestamp ?? message.created_at ?? root.timestamp)

    if (/delivered|read|failed/.test(event)) {
      const status = event.includes("failed") ? "failed" : event.includes("read") ? "read" : "delivered"
      return [
        {
          kind: "status",
          externalId,
          status,
          error: firstStr(message.error, message.error_message),
          timestamp,
        },
      ]
    }

    if (/sent/.test(event) && !/received/.test(event)) {
      return [{ kind: "status", externalId, status: "sent", timestamp }]
    }

    // Inbound message (message_received, or an unknown event carrying text).
    const sender = firstStr(message.sender_id, message.from, message.attendee_id, message.sender_attendee_id)
    const body = firstStr(message.text, message.body, rec(message.message).text) ?? ""
    const attachments = Array.isArray(message.attachments) ? message.attachments : []
    const mediaType =
      attachments.length > 0
        ? (() => {
            const t = String(rec(attachments[0]).type ?? "").toLowerCase()
            return t.includes("image") ? "image" : t.includes("audio") ? "audio" : t.includes("video") ? "video" : "document"
          })()
        : undefined

    return [
      {
        kind: "message",
        externalId,
        from: { number: sender && /^\+?\d+$/.test(sender) ? sender : undefined, handle: sender, name: firstStr(message.sender_name) },
        body: body || (mediaType ? `[${mediaType}]` : ""),
        mediaType,
        timestamp,
        threadId: firstStr(message.chat_id, message.thread_id),
      },
    ]
  }

  async send(ctx: { accessToken: string; metadata: Record<string, unknown>; to: string; body: string }): Promise<SendResult> {
    const c = config()
    const accountId = ctx.metadata.accountId ? String(ctx.metadata.accountId) : undefined
    if (!accountId) throw new Error("Unipile send needs the account id on the connection metadata.")

    const res = await fetch(apiUrl(c.sendPath), {
      method: "POST",
      headers: { ...headers(), "X-API-KEY": ctx.accessToken || c.apiKey },
      body: JSON.stringify({ account_id: accountId, attendees_ids: [ctx.to], text: ctx.body }),
    })
    if (!res.ok) throw new Error(`Unipile send failed: ${res.status}`)
    const data = rec(await res.json().catch(() => ({})))
    return { externalId: firstStr(data.id, data.message_id, data.object_id) ?? "", mock: false }
  }

  async fetchAccountInfo(ctx: { accessToken: string; metadata: Record<string, unknown> }) {
    const accountId = ctx.metadata.accountId ? String(ctx.metadata.accountId) : ""
    if (!accountId) return {}
    const res = await fetch(apiUrl(`/accounts/${encodeURIComponent(accountId)}`), {
      headers: { ...headers(), "X-API-KEY": ctx.accessToken || config().apiKey },
    })
    if (!res.ok) return { error: `Unipile account read failed: ${res.status}` }
    return (await res.json()) as Record<string, unknown>
  }
}
