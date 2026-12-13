/**
 * Broker daily operations — "who do I call today?", not another chart.
 *
 * Grounded in public broker research (agent-reach, read-only, 2025–2026):
 *  - the dominant failure is a missed/late follow-up, not lead generation;
 *  - a broker works several developers at once and needs a per-project,
 *    per-broker view;
 *  - deals happen after hours on WhatsApp, so the queue must be generated from
 *    recorded rows, not from office-hours assumptions;
 *  - overdue work must be surfaced without the manager opening five reports.
 *
 * Every read takes a `ViewerScope`, so a BROKER sees only their allocated book
 * (`brokerScopeFilter` / `brokerContactScope`) and every query still carries
 * `workspaceId`. No new table: this reads Activity, Contact and SiteVisit.
 */

import { db } from "@/lib/db"
import { brokerContactScope, type ViewerScope } from "@/lib/permissions"

export type QueueKind =
  | "overdue_followup"
  | "pending_approval"
  | "visit_today"
  | "hot_uncontacted"
  | "stale_lead"

export type QueueItem = {
  kind: QueueKind
  id: string
  contactId?: string
  dealId?: string
  title: string
  detail: string
  dueAt?: string
  priority: number
}

export type DailyQueue = {
  items: QueueItem[]
  counts: Record<QueueKind, number>
  generatedAt: string
}

const DAY = 86_400_000

function iso(d: Date | null | undefined): string | undefined {
  return d ? new Date(d).toISOString() : undefined
}

/**
 * Deterministic ranking: overdue commitments first, then approvals (a blocked
 * customer), then today's visit, then hot leads nobody has touched, then cold
 * leads that need a re-engagement. Priority is explicit so the UI cannot
 * accidentally reshuffle by render order.
 */
export async function getBrokerDailyQueue(
  scope: ViewerScope,
  now: Date = new Date()
): Promise<DailyQueue> {
  const { workspaceId } = scope
  const contactScope = brokerContactScope(scope.role, scope.brokerId)

  const dayStart = new Date(now)
  dayStart.setHours(0, 0, 0, 0)
  const dayEnd = new Date(dayStart.getTime() + DAY)
  const staleBefore = new Date(now.getTime() - 14 * DAY)

  const [overdue, visits, hot, stale] = await Promise.all([
    db.activity.findMany({
      where: {
        workspaceId,
        type: "TASK",
        completedAt: null,
        scheduledAt: { lt: now },
        contact: contactScope,
      },
      select: {
        id: true,
        body: true,
        scheduledAt: true,
        contactId: true,
        dealId: true,
        contact: { select: { firstName: true, lastName: true } },
      },
      orderBy: { scheduledAt: "asc" },
      take: 20,
    }),
    db.siteVisit.findMany({
      where: {
        workspaceId,
        scheduledAt: { gte: dayStart, lt: dayEnd },
        lead: contactScope,
      },
      select: {
        id: true,
        scheduledAt: true,
        checkedInAt: true,
        leadId: true,
        dealId: true,
        lead: { select: { firstName: true, lastName: true } },
      },
      orderBy: { scheduledAt: "asc" },
      take: 20,
    }),
    db.contact.findMany({
      where: {
        workspaceId,
        ...contactScope,
        leadScore: { gte: 70 },
        activities: { none: {} },
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        leadScore: true,
        phone: true,
      },
      orderBy: { leadScore: "desc" },
      take: 20,
    }),
    db.contact.findMany({
      where: {
        workspaceId,
        ...contactScope,
        activities: { none: { createdAt: { gte: staleBefore } } },
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        leadScore: true,
      },
      orderBy: { updatedAt: "desc" },
      take: 20,
    }),
  ])

  const items: QueueItem[] = []

  for (const a of overdue) {
    const days = a.scheduledAt ? Math.max(0, Math.floor((now.getTime() - new Date(a.scheduledAt).getTime()) / DAY)) : 0
    const name = `${a.contact?.firstName ?? ""} ${a.contact?.lastName ?? ""}`.trim() || "a lead"
    items.push({
      kind: "overdue_followup",
      id: a.id,
      contactId: a.contactId ?? undefined,
      dealId: a.dealId ?? undefined,
      title: `Follow up: ${name}`,
      detail: a.body ?? "Overdue task",
      dueAt: iso(a.scheduledAt),
      priority: 100 + days,
    })
    if (/approve first response/i.test(a.body ?? "")) {
      items.push({
        kind: "pending_approval",
        id: a.id, // the real Activity id — the Approve action writes back to it
        contactId: a.contactId ?? undefined,
        dealId: a.dealId ?? undefined,
        title: `Approval needed: ${name}`,
        detail: "First response is drafted but waiting for a human — a lead is waiting.",
        dueAt: iso(a.scheduledAt),
        priority: 90,
      })
    }
  }

  for (const v of visits) {
    const name = `${v.lead?.firstName ?? ""} ${v.lead?.lastName ?? ""}`.trim() || "a lead"
    items.push({
      kind: "visit_today",
      id: v.id,
      contactId: v.leadId,
      dealId: v.dealId ?? undefined,
      title: `Site visit: ${name}`,
      detail: v.checkedInAt ? "Checked in" : "Not checked in — confirm before the slot",
      dueAt: iso(v.scheduledAt),
      priority: 80,
    })
  }

  for (const c of hot) {
    items.push({
      kind: "hot_uncontacted",
      id: c.id,
      contactId: c.id,
      title: `Hot lead, never contacted: ${c.firstName} ${c.lastName}`,
      detail: `Score ${c.leadScore}${c.phone ? " — phone available" : " — no phone recorded"}`,
      priority: 70 + (c.leadScore ?? 0) / 10,
    })
  }

  for (const c of stale) {
    items.push({
      kind: "stale_lead",
      id: c.id,
      contactId: c.id,
      title: `Cold for 14+ days: ${c.firstName} ${c.lastName}`,
      detail: `Last known score ${c.leadScore ?? "n/a"} — re-engage or close out.`,
      priority: 30,
    })
  }

  items.sort((a, b) => b.priority - a.priority || (a.dueAt ?? "").localeCompare(b.dueAt ?? ""))
  const counts = {
    overdue_followup: 0,
    pending_approval: 0,
    visit_today: 0,
    hot_uncontacted: 0,
    stale_lead: 0,
  } as Record<QueueKind, number>
  for (const i of items) counts[i.kind] += 1

  return { items: items.slice(0, 40), counts, generatedAt: now.toISOString() }
}
