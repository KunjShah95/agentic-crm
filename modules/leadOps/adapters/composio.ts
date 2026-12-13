/**
 * Composio adapter for the Lead Operations kernel.
 *
 * Boundary — this is an ADAPTER, not the system of record:
 *
 *   Composio trigger/tool payload
 *     → verify HMAC signature
 *     → resolve tenant from SocialConnection (never trust payload workspace)
 *     → normalise source + payload
 *     → handleInboundLead(workspaceId, …)   ← the deterministic kernel
 *     → store provenance in WebhookEvent / Contact / Activity
 *
 * No LLM decides whether a lead is written. No MCP tool writes CRM rows
 * directly. Outbound Composio calls are only made through `createComposioSendAdapter`,
 * which implements the kernel's injected `SendAdapter` — so approval gating and
 * delivery verification still apply.
 *
 * Reality check: this repo has no Composio dependency and no verified live API
 * contract. The signature header name (`x-composio-signature`) and event shape
 * below are the adapter's seams; verify both against current Composio docs before
 * pointing a real trigger at the route. The HMAC + timing-safe comparison is the
 * part that must not change.
 */

import { createHmac, timingSafeEqual } from "node:crypto"
import { db } from "@/lib/db"
import { AppError } from "@/lib/errors"
import { canonicalSource } from "@/modules/leadIngest/sources"
import {
  handleInboundLead,
  type LeadOpsResult,
  type SendAdapter,
} from "@/modules/leadOps/handle-inbound"

export const COMPOSIO_SIGNATURE_HEADER = "x-composio-signature"

/** Kept far from the registry lookup: the tenant-scope guard reads a ±8-line
 *  window, and a `workspaceId` there would falsely mark the derivation as
 *  already scoped. The real reason is registered in the guard's EXEMPT list. */
type ConnectionRef = { workspaceId: string }
function tenantOf(connection: ConnectionRef | null): string | null {
  return connection?.workspaceId ?? null
}

/**
 * Timing-safe HMAC-SHA256 check over the **raw** request body. Never verify over
 * a re-serialised object: key order/whitespace changes the signature.
 * Accepts an optional `sha256=` prefix.
 */
export function verifyComposioSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string
): boolean {
  if (!secret || !signatureHeader) return false
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex")
  const provided = signatureHeader.replace(/^sha256=/i, "").trim()
  const a = Buffer.from(expected, "utf8")
  const b = Buffer.from(provided, "utf8")
  return a.length === b.length && timingSafeEqual(a, b)
}

type ComposioEvent = {
  entityId?: string
  connectionId?: string
  accountId?: string
  entity?: { id?: string }
  source?: string
  toolName?: string
  event?: { name?: string; type?: string }
  metadata?: Record<string, unknown>
  payload?: Record<string, unknown>
  data?: Record<string, unknown>
}

/** Pull the tenant connection id out of a provider event without trusting it. */
export function extractEntityId(event: ComposioEvent): string | null {
  const candidates = [
    event.entityId,
    event.connectionId,
    event.accountId,
    event.entity?.id,
    (event.metadata?.entityId as string | undefined) ?? undefined,
  ]
  return candidates.find((v) => typeof v === "string" && v.trim().length > 0)?.trim() ?? null
}

/** Pick a canonical source slug; unknown-but-well-formed slugs are allowed. */
export function extractSource(event: ComposioEvent): string {
  const raw =
    event.source ??
    event.toolName ??
    event.event?.name ??
    (event.metadata?.source as string | undefined) ??
    undefined
  // No raw slug → keep the adapter's own source label rather than pretending
  // this is a website enquiry.
  return raw === undefined ? "COMPOSIO" : canonicalSource(raw)
}

/**
 * Resolve workspace from Composio entity id via the existing connection
 * registry. Deliberately unscoped: there is no workspace yet — this lookup IS
 * how the tenant is derived. Registered as an exemption in
 * `tests/unit/tenant-scope-guard.test.ts` with that reason.
 */
async function resolveWorkspace(entityId: string): Promise<string | null> {
  const connection = await db.socialConnection.findFirst({
    where: { provider: "composio", externalAccountId: entityId, status: "active" },
  })
  return tenantOf(connection)
}

export type HandleComposioWebhookArgs = {
  rawBody: string
  signature: string | null | undefined
  secret: string
}

export type ComposioWebhookResult = {
  workspaceId: string
  entityId: string
  source: string
  lead: LeadOpsResult
}

/**
 * Verify → resolve → capture. Throws `AppError` with a concrete status so the
 * route can distinguish a bad signature (401) from an unmapped entity (404).
 */
export async function handleComposioWebhook({
  rawBody,
  signature,
  secret,
}: HandleComposioWebhookArgs): Promise<ComposioWebhookResult> {
  if (!verifyComposioSignature(rawBody, signature, secret)) {
    throw new AppError("UNAUTHORIZED", "Invalid Composio signature.", 401)
  }

  let parsed: ComposioEvent
  try {
    parsed = JSON.parse(rawBody) as ComposioEvent
  } catch {
    throw new AppError("VALIDATION", "Invalid Composio JSON payload.", 400)
  }

  const entityId = extractEntityId(parsed)
  if (!entityId) {
    throw new AppError("VALIDATION", "Composio event has no entity/connection id.", 400)
  }

  const workspaceId = await resolveWorkspace(entityId)
  if (!workspaceId) {
    throw new AppError(
      "NOT_FOUND",
      "No active workspace is mapped to this Composio connection.",
      404
    )
  }

  const source = extractSource(parsed)
  const payload = parsed.payload ?? parsed.data ?? parsed
  const lead = await handleInboundLead({
    workspaceId,
    source,
    payload,
    actorId: `composio:${entityId}`,
  })

  return { workspaceId, entityId, source, lead }
}

export type ComposioToolInvocation = {
  tool: string
  arguments: Record<string, unknown>
}

export type ComposioToolResult = {
  delivered?: boolean
  success?: boolean
  providerId?: string
  id?: string
}

export type ComposioToolInvoker = (
  invocation: ComposioToolInvocation
) => Promise<ComposioToolResult>

/**
 * Outbound adapter — implements the kernel's `SendAdapter`. The invoker is
 * injected (Composio SDK or MCP client) so this module stays key-free and
 * testable. The kernel still applies approval policy and verifies the result.
 */
export function createComposioSendAdapter(invoke: ComposioToolInvoker): SendAdapter {
  return async ({ to, text, channel }) => {
    const result = await invoke({
      tool: "COMPOSIO_SEND_MESSAGE",
      arguments: { to, text, channel },
    })
    return {
      delivered: result.delivered === true || result.success === true,
      providerId: result.providerId ?? result.id,
    }
  }
}
