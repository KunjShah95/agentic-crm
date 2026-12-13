import { notFound } from "next/navigation"
import { db } from "@/lib/db"
import { auth } from "@/lib/auth"
import { resolveViewerScope } from "@/lib/permissions"
import { PageHeader } from "@/components/shell/page-header"
import { CalendarBoard } from "@/components/broker/calendar-board"
import {
  buildCalendarCells,
  getCalendarEvents,
  isCalendarView,
  type CalendarView,
} from "@/modules/brokerOps/calendar"

export const dynamic = "force-dynamic"

function parseDate(raw: unknown): Date {
  const match = typeof raw === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw) : null
  if (!match) return new Date()
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return Number.isNaN(d.getTime()) ? new Date() : d
}

export default async function CalendarPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspace: string }>
  searchParams: Promise<{ view?: string; date?: string }>
}) {
  const { workspace: slug } = await params
  const { view: rawView, date: rawDate } = await searchParams
  const ws = await db.workspace.findUnique({ where: { slug }, select: { id: true } })
  if (!ws) notFound()
  const session = await auth()
  const scope = session?.user?.id ? await resolveViewerScope(ws.id, session.user.id) : null
  if (!scope) notFound()

  const view: CalendarView = isCalendarView(rawView) ? rawView : "week"
  const anchor = parseDate(rawDate)
  const events = await getCalendarEvents(scope, view, anchor)
  const cells = buildCalendarCells(view, anchor, events)

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Calendar"
        description="Everything you need to do — follow-ups, approvals and site visits — in one place. Change the view without losing your place."
      />
      <CalendarBoard view={view} anchor={anchor} cells={cells} />
    </div>
  )
}
