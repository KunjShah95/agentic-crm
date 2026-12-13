import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { getBuyerPortal } from "@/modules/buyerPortal/actions"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Building2, FileText } from "lucide-react"

// Magic-link pages must never be indexed.
export const metadata: Metadata = { robots: { index: false, follow: false } }

export default async function BuyerPortalPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const data = await getBuyerPortal(token)
  if (!data) notFound()
  const { access, deals, docs, updates } = data
  const contact = access.contact
  return (
    <div className="app-scope mx-auto max-w-4xl space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-display font-semibold">Buyer Portal — {contact.firstName} {contact.lastName}</h1>
        <p className="text-sm text-muted-foreground">Magic link · expires <span className="tabular-nums">{access.expiresAt.toLocaleDateString("en-IN")}</span> · {access.workspace.name}</p>
      </div>
      <div className="grid md:grid-cols-2 gap-4">
        {deals.map((d) => (
          <Card key={d.id}>
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2"><Building2 className="size-4 text-brand" /> {d.title}</CardTitle>
              <CardDescription>{d.bookingStage ?? "INQUIRY"} · {d.unit?.unitNo ?? "no unit"} · <span className="font-mono tabular-nums" data-mono="money">₹{d.value?.toLocaleString("en-IN") ?? "—"}</span></CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="text-xs text-muted-foreground">Unit {d.unit?.unitNo ?? "—"} · Project {d.unit?.projectId ?? "—"}</div>
              {d.costSheet ? (
                <div className="space-y-1 rounded-md border px-3 py-2 text-xs">
                  <div className="flex justify-between"><span className="text-muted-foreground">Base price</span><span className="tabular-nums">₹{d.costSheet.basePrice.toLocaleString("en-IN")}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">GST</span><span className="tabular-nums">₹{d.costSheet.gst.toLocaleString("en-IN")}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Stamp duty</span><span className="tabular-nums">₹{d.costSheet.stampDuty.toLocaleString("en-IN")}</span></div>
                  <div className="flex justify-between border-t pt-1 font-medium"><span>Total</span><span className="tabular-nums">₹{d.costSheet.total.toLocaleString("en-IN")}</span></div>
                </div>
              ) : null}
              <div className="space-y-1">
                <div className="text-xs font-medium text-muted-foreground">Payment schedule</div>
                {d.payments.map((p) => (
                  <div key={p.id} className="flex items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-xs">
                    <span className={p.status === "PAID" ? "text-status-positive-fg" : p.status === "OVERDUE" ? "text-status-critical-fg" : "text-muted-foreground"}>{p.status}</span>
                    <span className="tabular-nums">₹{p.amount.toLocaleString("en-IN")}</span>
                    <span className="text-muted-foreground tabular-nums">{p.dueDate ? new Date(p.dueDate).toLocaleDateString("en-IN") : "—"}</span>
                  </div>
                ))}
                {d.payments.length === 0 ? <p className="text-xs text-muted-foreground">No payments yet.</p> : null}
              </div>
            </CardContent>
          </Card>
        ))}
        {deals.length===0 ? <Card><CardContent className="p-6 text-sm text-muted-foreground">No bookings yet.</CardContent></Card> : null}
      </div>
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2"><FileText className="size-4 text-brand" /> Documents</CardTitle>
          <CardDescription>Demand letters, allotment, receipts — RERA-aligned</CardDescription>
        </CardHeader>
        <CardContent>
          {docs.length===0 ? <p className="text-sm text-muted-foreground">No documents yet.</p> : docs.map((doc) => (
            <div key={doc.id} className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
              <span>{doc.template?.name ?? "Document"}</span>
              <span className="flex items-center gap-3">
                <span className="text-xs text-muted-foreground tabular-nums">{new Date(doc.createdAt).toLocaleDateString("en-IN")}</span>
                <a className="text-xs underline underline-offset-2" href={`/buyer/${token}/documents/${doc.id}/pdf`}>PDF</a>
              </span>
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2"><Building2 className="size-4 text-brand" /> Construction updates</CardTitle>
          <CardDescription>Progress published for your project</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {updates.length === 0 ? <p className="text-sm text-muted-foreground">No updates published yet.</p> : updates.map((u) => (
            <div key={u.id} className="rounded-md border px-3 py-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{u.title}</span>
                <span className="text-xs text-muted-foreground tabular-nums">{u.occurredAt.toLocaleDateString("en-IN")}</span>
              </div>
              <div className="text-xs text-muted-foreground">
                {u.stage ? `${u.stage} · ` : ""}{u.pct != null ? `${u.pct}% · ` : ""}{u.description ?? ""}
              </div>
              {u.evidenceUrl ? <a className="text-xs underline underline-offset-2" href={u.evidenceUrl} target="_blank" rel="noreferrer">Evidence</a> : null}
            </div>
          ))}
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">Share this link with the buyer — it expires and logs lastSeenAt for DPDP audit.</p>
    </div>
  )
}
