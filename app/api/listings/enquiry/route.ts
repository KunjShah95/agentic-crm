import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { processLead } from "@/modules/leadIngest/worker"
import { hitRateLimit, getClientIp } from "@/modules/web-contact/rate-limit"

/**
 * Public enquiry endpoint for the broker storefront and property pages, and
 * for the embeddable form a broker pastes onto their own website.
 *
 * Same protection model as `/api/sites/enquiry`: a browser form cannot carry a
 * secret, so it is gated by a honeypot plus per-IP and per-workspace rate
 * limits. Redirects only ever go to our own storefront paths (built from the
 * validated workspace slug), never to a caller-supplied URL.
 */
export async function POST(req: Request) {
  const ct = req.headers.get("content-type") ?? ""
  const isForm = ct.includes("form")
  let data: Record<string, string> = {}
  if (isForm) {
    const fd = await req.formData()
    for (const [k, v] of fd.entries()) data[k] = String(v).slice(0, 2000)
  } else {
    try {
      const body = (await req.json()) as Record<string, unknown>
      for (const [k, v] of Object.entries(body ?? {})) data[k] = String(v ?? "").slice(0, 2000)
    } catch {
      data = {}
    }
  }

  const slug = (data.workspaceSlug ?? data.workspace ?? "").trim()
  const listingId = (data.listingId ?? "").trim()
  if (!/^[a-z0-9-]{1,80}$/i.test(slug)) {
    return NextResponse.json({ error: "Missing workspace" }, { status: 400 })
  }

  const base = listingId ? `/p/${slug}/${encodeURIComponent(listingId)}` : `/p/${slug}`
  const redirectTo = (q: string) => NextResponse.redirect(new URL(`${base}?${q}#enquire`, req.url), 303)

  // Honeypot — answered as a success so bots learn nothing.
  if ((data.company ?? "").trim()) {
    return isForm ? redirectTo("ok=1") : NextResponse.json({ received: true })
  }

  const phone = (data.phone ?? "").trim()
  const email = (data.email ?? "").trim()
  if (!phone && !email) {
    return isForm ? redirectTo("err=contact") : NextResponse.json({ error: "Phone or email required" }, { status: 400 })
  }

  const ipLimit = await hitRateLimit(`listing-enquiry:ip:${getClientIp(req.headers)}`, { max: 6, windowMs: 10 * 60_000 })
  if (!ipLimit.ok) {
    return isForm
      ? redirectTo("err=rate")
      : NextResponse.json({ error: "Too many enquiries. Try later." }, { status: 429, headers: { "retry-after": String(ipLimit.retryAfterSec) } })
  }

  const ws = await db.workspace.findUnique({ where: { slug }, select: { id: true } })
  if (!ws) return NextResponse.json({ error: "Workspace not found" }, { status: 404 })

  const wsLimit = await hitRateLimit(`listing-enquiry:ws:${ws.id}`, { max: 300, windowMs: 24 * 60 * 60_000 })
  if (!wsLimit.ok) {
    return isForm ? redirectTo("err=rate") : NextResponse.json({ error: "Enquiry capacity reached" }, { status: 429 })
  }

  let listing: { id: string; title: string; locality: string | null; city: string; transaction: string; bhk: number | null } | null = null
  if (listingId) {
    listing = await db.listing.findFirst({
      where: { id: listingId, workspaceId: ws.id, published: true },
      select: { id: true, title: true, locality: true, city: true, transaction: true, bhk: true },
    })
    if (!listing) return NextResponse.json({ error: "Listing not found" }, { status: 404 })
  }

  try {
    // Source is fixed server-side. Letting the form name it would let a
    // stranger claim e.g. "meta" and inherit that source's trust settings.
    const res = await processLead({
      workspaceId: ws.id,
      source: listing ? "listing_page" : "website",
      payload: {
        name: data.name || "Website enquiry",
        phone,
        email,
        bhk: data.bhk ?? (listing?.bhk ? `${listing.bhk}bhk` : ""),
        locality: data.locality || listing?.locality || listing?.city || "",
        budget: data.budget ?? "",
        intent: data.intent || (listing ? (listing.transaction === "SALE" ? "buy" : "rent") : ""),
        project: listing?.title ?? "",
        message: data.message ?? "",
      },
      trusted: true,
      listingId: listing?.id,
    })
    const message = (data.message ?? "").trim()
    if (message && res.contactId) {
      await db.activity.create({
        data: {
          workspaceId: ws.id,
          type: "NOTE",
          contactId: res.contactId,
          dealId: res.dealId ?? null,
          body: `Enquiry message: ${message}`,
          source: "system",
          channel: "LEAD",
          direction: "IN",
          createdBy: "system",
        },
      })
    }
  } catch (e) {
    console.error("[listings/enquiry] error", e)
    return isForm ? redirectTo("err=1") : NextResponse.json({ received: true, queued: false })
  }

  return isForm ? redirectTo("ok=1") : NextResponse.json({ received: true })
}
