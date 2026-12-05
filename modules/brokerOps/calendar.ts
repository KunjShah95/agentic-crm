/**
 * Calendar aggregation for the broker day/week/month/year planner.
 *
 * All rows are instants (a task due at 4 PM, a visit scheduled at 11 AM), so
 * `Date` is the correct type here — a timezone-free `PlainDateTime` would lie
 * about when the thing actually happens. Rendering uses `Intl.DateTimeFormat`
 * in the viewer's zone; no hand-built ISO strings and no date-string math.
 *
 * Reads are tenant-scoped and broker-scoped. One event shape feeds all four
 * views, so switching views never changes what the broker is looking at.
 */

import { db } from "@/lib/db"
import { brokerContactScope, type ViewerScope } from "@/lib/permissions"

export type CalendarView = "day" | "week" | "month" | "year"

export type CalendarEvent = {
  id: string
  at: string
  title: string
  detail: string
  kind: "followup" | "approval" | "visit" | "payment"
  href?: string
}

export type CalendarCell = {
  key: string
  date: string
  label: string
  isToday: boolean
  events: CalendarEvent[]
}

const DAY = 86_400_000

export function isCalendarView(v: unknown): v is CalendarView {
  return v === "day" || v === "week" || v === "month" || v === "year"
}

function startOfDay(d: Date): Date {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}

function addDays(d: Date, n: number): Date {
  return new Date(d.getTime() + n * DAY)
}

/** Local calendar key — never UTC `toISOString().slice(0,10)`, which shifts
 *  an IST morning into the previous day. */
function localKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

function addMonths(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth() + n, 1)
}

/** Inclusive-exclusive range for a view anchored on `date`. */
export function calendarRange(view: CalendarView, date: Date): { start: Date; end: Date } {
  const anchor = startOfDay(date)
  if (view === "day") return { start: anchor, end: addDays(anchor, 1) }
  if (view === "week") {
    // Monday-first week, familiar to Indian sales teams.
    const back = (anchor.getDay() + 6) % 7
    const start = addDays(anchor, -back)
    return { start, end: addDays(start, 7) }
  }
  if (view === "month") {
    const start = new Date(anchor.getFullYear(), anchor.getMonth(), 1)
    return { start, end: new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1) }
  }
  return {
    start: new Date(anchor.getFullYear(), 0, 1),
    end: new Date(anchor.getFullYear() + 1, 0, 1),
  }
}

export function shiftView(view: CalendarView, date: Date, delta: number): Date {
  if (view === "day") return addDays(date, delta)
  if (view === "week") return addDays(date, delta * 7)
  if (view === "month") return addMonths(date, delta)
  return new Date(date.getFullYear() + delta, date.getMonth(), 1)
}

/** Cell skeleton for each view; events are attached by `buildCalendarCells`. */
export function calendarCells(view: CalendarView, date: Date): Date[] {
  const { start } = calendarRange(view, date)
  if (view === "day") return [start]
  if (view === "week") return Array.from({ length: 7 }, (_, i) => addDays(start, i))
  if (view === "month") {
    const back = (start.getDay() + 6) % 7
    const gridStart = addDays(start, -back)
    return Array.from({ length: 42 }, (_, i) => addDays(gridStart, i))
  }
  return Array.from({ length: 12 }, (_, i) => new Date(date.getFullYear(), i, 1))
}

/** All events in the range. A single query set for all four views. */
export async function getCalendarEvents(
  scope: ViewerScope,
  view: CalendarView,
  date: Date
): Promise<CalendarEvent[]> {
  const { workspaceId } = scope
  const contactScope = brokerContactScope(scope.role, scope.brokerId)
  const { start, end } = calendarRange(view, date)

  const [tasks, visits] = await Promise.all([
    db.activity.findMany({
      where: {
        workspaceId,
        type: "TASK",
        completedAt: null,
        scheduledAt: { gte: start, lt: end },
        contact: contactScope,
      },
      select: {
        id: true,
        body: true,
        scheduledAt: true,
        contactId: true,
        contact: { select: { firstName: true, lastName: true } },
      },
      orderBy: { scheduledAt: "asc" },
      take: 400,
    }),
    db.siteVisit.findMany({
      where: {
        workspaceId,
        scheduledAt: { gte: start, lt: end },
        lead: contactScope,
      },
      select: {
        id: true,
        scheduledAt: true,
        leadId: true,
        checkedInAt: true,
        lead: { select: { firstName: true, lastName: true } },
      },
      orderBy: { scheduledAt: "asc" },
      take: 400,
    }),
  ])

  const events: CalendarEvent[] = [
    ...tasks.map((t) => ({
      id: t.id,
      at: (t.scheduledAt ?? start).toISOString(),
      title: `${t.contact?.firstName ?? ""} ${t.contact?.lastName ?? ""}`.trim() || "Follow-up",
      detail: t.body ?? "Follow-up",
      kind: (/approve first response/i.test(t.body ?? "") ? "approval" : "followup") as CalendarEvent["kind"],
      href: t.contactId ? `../proof/${t.contactId}` : undefined,
    })),
    ...visits.map((v) => ({
      id: v.id,
      at: v.scheduledAt.toISOString(),
      title: `Site visit: ${`${v.lead?.firstName ?? ""} ${v.lead?.lastName ?? ""}`.trim() || "lead"}`,
      detail: v.checkedInAt ? "Checked in" : "Confirm before the slot",
      kind: "visit" as const,
      href: `../proof/${v.leadId}`,
    })),
  ]
  return events.sort((a, b) => a.at.localeCompare(b.at))
}

export function buildCalendarCells(
  view: CalendarView,
  date: Date,
  events: CalendarEvent[],
  locale = "en-IN"
): CalendarCell[] {
  const today = localKey(new Date())
  return calendarCells(view, date).map((d) => {
    const key = localKey(d)
    const monthKey = localKey(d).slice(0, 7)
    const cellEvents =
      view === "year"
        ? events.filter((e) => localKey(new Date(e.at)).slice(0, 7) === monthKey)
        : events.filter((e) => localKey(new Date(e.at)) === key)
    return {
      key,
      date: d.toISOString(),
      label:
        view === "year"
          ? new Intl.DateTimeFormat(locale, { month: "short" }).format(d)
          : new Intl.DateTimeFormat(locale, { day: "numeric" }).format(d),
      isToday: view === "year" ? key.slice(0, 7) === today.slice(0, 7) : key === today,
      events: cellEvents,
    }
  })
}
