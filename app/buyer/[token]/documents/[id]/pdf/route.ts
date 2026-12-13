import { NextResponse } from "next/server"
import { htmlToPdf } from "@/lib/pdf"
import { documentPageHtml } from "@/modules/documents/render"
import { getBuyerDocument } from "@/modules/buyerPortal/actions"

/**
 * Buyer-scoped document download. The token is the credential and
 * `getBuyerDocument` proves the document belongs to one of that contact's
 * deals, so this route can never be used to fetch an arbitrary document id.
 */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ token: string; id: string }> },
) {
  const { token, id } = await ctx.params

  const doc = await getBuyerDocument(token, id)
  if (!doc) return NextResponse.json({ error: "Not found" }, { status: 404 })

  const title = doc.template?.name ?? "Document"
  const pdf = await htmlToPdf(documentPageHtml(doc.renderedHtml, title))
  const filename = `${(doc.template?.kind ?? "document").toLowerCase()}-${doc.id}.pdf`

  return new Response(new Uint8Array(pdf), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${filename}"`,
      "content-length": String(pdf.length),
    },
  })
}
