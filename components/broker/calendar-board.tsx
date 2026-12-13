import Link from "next/link"
import { CalendarCell, CalendarEvent, CalendarView } from "@/modules/brokerOps/calendar"

const VIEWS: CalendarView[] = ["day", "week", "month", "year"]

const TONE: Record<CalendarEvent["kind"], string> = {
  approval: "border-l-status-caution-fg",
  followup: "border-l-status-info-fg",
  visit: "border-l-status-positive-fg",
  payment: "border-l-status-critical-fg",
}

function localKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

function hrefFor(view: CalendarView, date: Date): string {
  return `?view=${view}&date=${localKey(date)}`
}

/**
 * Deliberately plain: one grid, one event chip per line, no drag-and-drop.
 * A non-technical broker should be able to read "who, when, what" in a glance.
 * View changes are ordinary links, so browser history and deep links work and
 * the cross-document view transition in globals.css handles the movement.
 */
export function CalendarBoard({
  view,
  anchor,
  cells,
}: {
  view: CalendarView
  anchor: Date
  cells: CalendarCell[]
}) {
  const prev = new Date(anchor)
  const next = new Date(anchor)
  if (view === "day") {
    prev.setDate(prev.getDate() - 1)
    next.setDate(next.getDate() + 1)
  } else if (view === "week") {
    prev.setDate(prev.getDate() - 7)
    next.setDate(next.getDate() + 7)
  } else if (view === "month") {
    prev.setMonth(prev.getMonth() - 1)
    next.setMonth(next.getMonth() + 1)
  } else {
    prev.setFullYear(prev.getFullYear() - 1)
    next.setFullYear(next.getFullYear() + 1)
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-card p-3">
        <div className="flex items-center gap-2">
          <Link className="rounded-md border px-3 py-1.5 text-[13px] hover:bg-muted" href={hrefFor(view, prev)} aria-label="Previous period">
            ←
          </Link>
          <Link className="rounded-md border px-3 py-1.5 text-[13px] hover:bg-muted" href={hrefFor(view, new Date())}>
            Today
          </Link>
          <Link className="rounded-md border px-3 py-1.5 text-[13px] hover:bg-muted" href={hrefFor(view, next)} aria-label="Next period">
            →
          </Link>
          <span className="ml-2 text-[13px] text-muted-foreground">
            {new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" }).format(anchor)}
          </span>
        </div>
        <nav className="flex flex-wrap gap-1" aria-label="Calendar view">
          {VIEWS.map((v) => (
            <Link
              key={v}
              href={hrefFor(v, anchor)}
              aria-current={v === view ? "page" : undefined}
              className={`rounded-md px-3 py-1.5 text-[13px] capitalize ${
                v === view ? "bg-brand text-brand-foreground" : "border hover:bg-muted"
              }`}
            >
              {v}
            </Link>
          ))}
        </nav>
      </div>

      <div
        className={`grid gap-2 ${
          view === "day"
            ? "grid-cols-1"
            : view === "week"
              ? "grid-cols-1 sm:grid-cols-7"
              : view === "month"
                ? "grid-cols-7"
                : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4"
        }`}
      >
        {cells.map((cell) => (
          <section
            key={cell.key}
            className={`flex min-h-24 flex-col gap-2 rounded-md border bg-card p-2 ${
              cell.isToday ? "border-brand" : ""
            }`}
            aria-label={`${cell.label} — ${cell.events.length} item(s)`}
          >
            <div className="flex items-baseline justify-between">
              <span className="text-[13px] font-medium">{cell.label}</span>
              <span className="text-[11px] text-muted-foreground">{cell.events.length || ""}</span>
            </div>
            <div className="flex flex-col gap-1">
              {cell.events.slice(0, view === "day" ? 30 : 4).map((event) => (
                <Link
                  key={event.id}
                  href={event.href ?? "#"}
                  className={`rounded-md border-l-2 bg-muted/40 px-2 py-1 text-[12px] hover:bg-muted ${TONE[event.kind]}`}
                >
                  <span className="block truncate font-medium">
                    {new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit" }).format(new Date(event.at))} {event.title}
                  </span>
                  <span className="block truncate text-muted-foreground">{event.detail}</span>
                </Link>
              ))}
              {cell.events.length > (view === "day" ? 30 : 4) && (
                <span className="text-[11px] text-muted-foreground">
                  +{cell.events.length - (view === "day" ? 30 : 4)} more
                </span>
              )}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}
