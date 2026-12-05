import { db } from "@/lib/db"

/**
 * Follow-up SLA.
 *
 * The scheduler creates dated follow-up tasks, but nothing ever happened when
 * they went overdue: the task sat on the assignee's list until someone noticed.
 * This module classifies overdue follow-ups and writes one escalation task per
 * overdue original, assigned to the workspace owner, so lateness becomes
 * visible work rather than silent decay.
 *
 * The escalation itself is a TASK with `scheduledAt = now`, so it would be
 * picked up by the next sweep. Every escalation body starts with
 * `escalation:<original id>`, which is both the dedupe marker and the filter
 * that keeps escalations out of the sweep.
 */

export type FollowUp = {
  id: string
  scheduledAt: Date | string
  completedAt?: Date | null
}

export const DEFAULT_SLA_GRACE_HOURS = 4
export const ESCALATION_PREFIX = "escalation:"

/** Follow-ups past their due time (plus a grace window) and still open. */
export function overdueFollowUps<T extends FollowUp>(
  items: T[],
  now: Date = new Date(),
  graceHours: number = DEFAULT_SLA_GRACE_HOURS
): T[] {
  const cutoff = now.getTime() - graceHours * 3_600_000
  return items.filter((i) => !i.completedAt && new Date(i.scheduledAt).getTime() < cutoff)
}

export function escalationMarker(taskId: string): string {
  return `${ESCALATION_PREFIX}${taskId}`
}

type DbClient = typeof db | Parameters<Parameters<typeof db.$transaction>[0]>[0]

export type EscalationResult = { scanned: number; escalated: number; skipped: number }

/**
 * One sweep across every workspace. Global by design (it is a maintenance job,
 * not a tenant request), which is why it runs behind `cronAuthorized`.
 */
export async function escalateOverdueFollowUps(
  client: DbClient = db,
  now: Date = new Date(),
  graceHours: number = DEFAULT_SLA_GRACE_HOURS,
  limit = 50
): Promise<EscalationResult> {
  const cutoff = new Date(now.getTime() - graceHours * 3_600_000)
  const tasks = await client.activity.findMany({
    where: {
      type: "TASK",
      completedAt: null,
      scheduledAt: { lt: cutoff },
      // Never escalate an escalation.
      NOT: { body: { startsWith: ESCALATION_PREFIX } },
    },
    select: { id: true, workspaceId: true, contactId: true, dealId: true, assigneeId: true, scheduledAt: true, body: true },
    orderBy: { scheduledAt: "asc" },
    take: limit,
  })

  let escalated = 0
  let skipped = 0
  for (const task of tasks) {
    if (!task.scheduledAt) continue
    const marker = escalationMarker(task.id)
    const existing = await client.activity.findFirst({
      where: { workspaceId: task.workspaceId, body: { contains: marker } },
      select: { id: true },
    })
    if (existing) {
      skipped++
      continue
    }

    const owner = await client.workspaceMember.findFirst({
      where: { workspaceId: task.workspaceId, role: "OWNER" },
      select: { userId: true },
    })

    const due = new Date(task.scheduledAt).toISOString().slice(0, 10)
    await client.activity.create({
      data: {
        workspaceId: task.workspaceId,
        type: "TASK",
        contactId: task.contactId,
        dealId: task.dealId,
        assigneeId: owner?.userId ?? task.assigneeId ?? null,
        scheduledAt: now,
        body: `${marker} Follow-up was due ${due} and is still open. Original task: ${task.body ?? "follow-up"}`,
        source: "system",
        createdBy: "system:sla",
      },
    })
    escalated++
  }

  return { scanned: tasks.length, escalated, skipped }
}
