import Link from "next/link"
import { notFound } from "next/navigation"
import { db } from "@/lib/db"
import { auth } from "@/lib/auth"
import { resolveViewerScope } from "@/lib/permissions"
import { PageHeader } from "@/components/shell/page-header"
import { getProofDossier } from "@/modules/brokerOps/proof"

export const dynamic = "force-dynamic"

export default async function ProofPage({
  params,
}: {
  params: Promise<{ workspace: string; contactId: string }>
}) {
  const { workspace: slug, contactId } = await params
  const ws = await db.workspace.findUnique({ where: { slug }, select: { id: true } })
  if (!ws) notFound()
  const session = await auth()
  const scope = session?.user?.id ? await resolveViewerScope(ws.id, session.user.id) : null
  if (!scope) notFound()

  const dossier = await getProofDossier(scope, contactId)
  if (!dossier) notFound()

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={`Proof of first contact — ${dossier.name}`}
        description="A timestamped record you can show a developer when a commission is disputed."
        actions={
          <Link className="rounded-md border px-3 py-1.5 text-[13px] hover:bg-muted" href="../../today">
            Back to today
          </Link>
        }
      />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-md border bg-card p-3">
          <div className="text-[12px] text-muted-foreground">First contact</div>
          <div className="text-[13px]">{dossier.firstContactAt ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(dossier.firstContactAt)) : "—"}</div>
        </div>
        <div className="rounded-md border bg-card p-3">
          <div className="text-[12px] text-muted-foreground">Last touch</div>
          <div className="text-[13px]">{dossier.lastTouchAt ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(dossier.lastTouchAt)) : "—"}</div>
        </div>
        <div className="rounded-md border bg-card p-3">
          <div className="text-[12px] text-muted-foreground">Site visits</div>
          <div className="text-[22px] tabular-nums">{dossier.visitCount}</div>
        </div>
        <div className="rounded-md border bg-card p-3">
          <div className="text-[12px] text-muted-foreground">GPS verified</div>
          <div className="text-[22px] tabular-nums">{dossier.gpsVerifiedVisits}</div>
        </div>
      </div>
      <div className="rounded-md border bg-card p-4">
        <h2 className="mb-3 text-[13px] font-medium">Timeline</h2>
        <ol className="flex flex-col gap-2">
          {dossier.events.map((event, i) => (
            <li key={`${event.at}-${i}`} className="flex flex-wrap gap-x-3 gap-y-1 border-b border-hairline pb-2 last:border-b-0">
              <span className="text-[12px] text-muted-foreground">
                {new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(event.at))}
              </span>
              <span className="text-[12px] font-medium">{event.label}</span>
              <span className="text-[12px] text-muted-foreground">{event.detail}</span>
              {event.gpsVerified && <span className="text-[12px] text-brand">GPS verified</span>}
            </li>
          ))}
        </ol>
      </div>
      <div className="rounded-md border bg-card p-4">
        <h2 className="mb-2 text-[13px] font-medium">Copy-ready summary</h2>
        <pre className="whitespace-pre-wrap text-[12px] leading-relaxed">{dossier.summary}</pre>
      </div>
    </div>
  )
}
