import { NextResponse } from "next/server"
import crypto from "crypto"
import { db } from "@/lib/db"
import { Prisma } from "@/lib/generated/prisma/client"
import { UnipileProvider } from "@/modules/social/providers/unipile"
import { resolveInboundWorkspaceByAccount, ingestWhatsAppEvents } from "@/modules/social/ingest"

export const dynamic = "force-dynamic"

/**
 * Inbound webhook for Unipile-hosted WhatsApp accounts (personal numbers).
 *
 * Same durability contract as the Meta rail: the raw batch is recorded first
 * with a dedupe key, so a provider retry is a no-op and a failed ingest stays
 * recoverable. Tenant resolution is by Unipile account id via the connection
 * row; an unrouted batch is parked (processedAt stays null), never dropped into
 * another tenant.
 */
export async function POST(req: Request) {
  const rawBody = await req.text()
  const provider = new UnipileProvider()

  if (!provider.verifyWebhook({ headers: headersToRecord(req), rawBody })) {
    return NextResponse.json({ error: "invalid signature" }, { status: 401 })
  }

  let body: unknown = {}
  try {
    body = rawBody ? JSON.parse(rawBody) : {}
  } catch {
    return NextResponse.json({ received: true, note: "unparseable body" }, { status: 200 })
  }

  const events = provider.parseEvents(body)
  if (events.length === 0) {
    return NextResponse.json({ received: true, ignored: "no messages or statuses" }, { status: 200 })
  }

  const root = body as { account_id?: string; account?: { id?: string } }
  const accountId = root.account_id ?? root.account?.id ?? null

  // Identical provider retries carry an identical body.
  const dedupeKey = `unipile:${crypto.createHash("sha256").update(rawBody).digest("hex").slice(0, 32)}`
  let webhookEventId: string | undefined
  try {
    const created = await db.webhookEvent.create({
      data: { source: "unipile", payload: body as Prisma.InputJsonValue, dedupeKey },
      select: { id: true },
    })
    webhookEventId = created.id
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return NextResponse.json({ received: true, deduped: true }, { status: 200 })
    }
    return NextResponse.json({ received: true, note: "batch not recorded" }, { status: 200 })
  }

  try {
    const route = await resolveInboundWorkspaceByAccount("unipile", accountId)
    if (route.status !== "resolved") {
      return NextResponse.json({ received: true, routed: false, reason: route.status }, { status: 200 })
    }
    const result = await ingestWhatsAppEvents({ workspaceId: route.workspaceId, events, raw: body })
    if (webhookEventId) {
      await db.webhookEvent.update({
        where: { id: webhookEventId },
        data: { processedAt: new Date(), workspaceId: route.workspaceId },
      })
    }
    return NextResponse.json({ received: true, ...result })
  } catch (err) {
    console.error("[unipile:webhook] process error", err)
    return NextResponse.json({ received: true, note: "recorded for replay" }, { status: 200 })
  }
}

function headersToRecord(req: Request): Record<string, string> {
  const out: Record<string, string> = {}
  req.headers.forEach((v, k) => {
    out[k] = v
  })
  return out
}
