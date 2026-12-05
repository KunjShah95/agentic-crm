import { NextResponse } from "next/server"
import { AppError } from "@/lib/errors"
import { getClientIp, hitRateLimit } from "@/modules/web-contact/rate-limit"
import {
  COMPOSIO_SIGNATURE_HEADER,
  handleComposioWebhook,
} from "@/modules/leadOps/adapters/composio"

export const dynamic = "force-dynamic"

/**
 * Composio trigger ingress.
 *
 * Composio is an ADAPTER here: a signed event becomes a tenant-scoped lead via
 * `handleInboundLead`, which owns the CRM writes, approval gate, verification,
 * recovery and audit trail. No MCP tool result is trusted with a workspace id.
 *
 * Needs `COMPOSIO_WEBHOOK_SECRET` in .env. Verify the signature header name and
 * event shape against current Composio docs before connecting a live trigger.
 */
export async function POST(req: Request) {
  const limited = await hitRateLimit(`composio:ip:${getClientIp(req.headers)}`, {
    max: 120,
    windowMs: 60_000,
  })
  if (!limited.ok) {
    return NextResponse.json(
      { error: "Too many Composio requests" },
      { status: 429, headers: { "retry-after": String(limited.retryAfterSec) } }
    )
  }

  const secret = process.env.COMPOSIO_WEBHOOK_SECRET
  if (!secret) {
    console.error("[webhook:composio] COMPOSIO_WEBHOOK_SECRET is not set")
    return NextResponse.json({ error: "Webhook not configured" }, { status: 503 })
  }

  const raw = await req.text()
  try {
    const result = await handleComposioWebhook({
      rawBody: raw,
      signature: req.headers.get(COMPOSIO_SIGNATURE_HEADER),
      secret,
    })
    return NextResponse.json(
      {
        received: true,
        workspaceId: result.workspaceId,
        source: result.source,
        status: result.lead.status,
        duplicate: result.lead.status === "duplicate",
      },
      { status: 202 }
    )
  } catch (err) {
    if (err instanceof AppError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    console.error("[webhook:composio] handler error", err)
    // Signature was valid: avoid a provider retry storm, but record the failure.
    return NextResponse.json({ received: true, note: "processing failed" }, { status: 200 })
  }
}
