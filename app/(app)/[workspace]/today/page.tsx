import Link from "next/link"
import { notFound } from "next/navigation"
import { db } from "@/lib/db"
import { auth } from "@/lib/auth"
import { resolveViewerScope } from "@/lib/permissions"
import { PageHeader } from "@/components/shell/page-header"
import { getBrokerDailyQueue, type QueueItem } from "@/modules/brokerOps/daily-queue"
import { approveFirstResponseFormAction } from "@/modules/leadOps/approve"

export const dynamic = "force-dynamic"

const TITLE: Record<QueueItem["kind"], string> = {
  overdue_followup: "Call today — late",
  pending_approval: "Waiting for your approval",
  visit_today: "Site visits today",
  hot_uncontacted: "Hot leads — no one has called",
  stale_lead: "Gone quiet — worth a nudge",
}

const TONE: Record<QueueItem["kind"], string> = {
  overdue_followup: "border-l-status-critical-fg",
  pending_approval: "border-l-status-caution-fg",
  visit_today: "border-l-status-positive-fg",
  hot_uncontacted: "border-l-status-info-fg",
  stale_lead: "border-l-status-neutral-fg",
}

export default async function TodayPage({
  params,
}: {
  params: Promise<{ workspace: string }>
}) {
  const { workspace: slug } = await params
  const ws = await db.workspace.findUnique({ where: { slug }, select: { id: true } })
  if (!ws) notFound()
  const session = await auth()
  const scope = session?.user?.id ? await resolveViewerScope(ws.id, session.user.id) : null
  if (!scope) notFound()

  const queue = await getBrokerDailyQueue(scope)
  const groups = Object.keys(TITLE) as QueueItem["kind"][]

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Today"
        description="Who to call, what needs approval, and which visits are happening. Nothing else."
        actions={
          <Link className="rounded-md border px-3 py-1.5 text-[13px] hover:bg-muted" href="../calendar">
            Open calendar →
          </Link>
        }
      />

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {groups.map((kind) => (
          <div key={kind} className="rounded-md border bg-card p-3">
            <div className="text-[22px] font-medium tabular-nums">{queue.counts[kind]}</div>
            <div className="text-[12px] text-muted-foreground">{TITLE[kind]}</div>
          </div>
        ))}
      </div>

      {queue.items.length === 0 ? (
        <div className="rounded-md border bg-card p-6 text-center text-[13px] text-muted-foreground">
          Nothing needs you right now. Check the calendar later.
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {groups.map((kind) => {
            const items = queue.items.filter((i) => i.kind === kind)
            if (!items.length) return null
            return (
              <section key={kind} className="flex flex-col gap-2">
                <h2 className="text-[13px] font-medium text-muted-foreground">{TITLE[kind]}</h2>
                <div className="flex flex-col gap-1.5">
                  {items.map((item) => (
                    <div
                      key={item.id}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-md border border-l-2 bg-card px-3 py-2.5 ${TONE[kind]}`}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium">{item.title}</div>
                        <div className="truncate text-[12px] text-muted-foreground">{item.detail}</div>
                      </div>
                      <div className="flex items-center gap-3 text-[12px] text-muted-foreground">
                        {item.dueAt && (
                          <span>{new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit" }).format(new Date(item.dueAt))}</span>
                        )}
                        {kind === "pending_approval" && (
                          <form action={approveFirstResponseFormAction.bind(null, ws.id, slug, item.id)}>
                            <button
                              type="submit"
                              className="rounded-md bg-brand px-2 py-1 text-brand-foreground hover:opacity-90"
                            >
                              Approve &amp; send
                            </button>
                          </form>
                        )}
                        {item.contactId && (
                          <Link className="rounded-md border px-2 py-1 hover:bg-muted" href={`../proof/${item.contactId}`}>
                            Proof
                          </Link>
                        )}
                        <Link className="rounded-md border px-2 py-1 hover:bg-muted" href="../calendar">
                          Calendar
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}
