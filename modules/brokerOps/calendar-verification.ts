/**
 * Outcome verification for site visits / meetings.
 *
 * The rule from the thesis: a successful API call is not a successful business
 * outcome. Writing an Activity saying "meeting scheduled" proves nothing; the
 * question is whether a calendar event actually exists at that slot.
 *
 * This module is provider-agnostic. `CalendarEventLookup` is injected (Google
 * Calendar, Outlook, or an already-connected Composio tool), so it is testable
 * without keys and never makes a live call on import. On a failed check it
 * appends a recovery TASK — a failed outcome is never silently "done".
 *
 * No new table: reads SiteVisit, appends Activity source="agent".
 */

import { db } from "@/lib/db"
import { AppError } from "@/lib/errors"
import { brokerContactScope, type ViewerScope } from "@/lib/permissions"
import {
  verificationOf,
  type Verification,
} from "@/modules/agents/verify"

export type CalendarEventLookupInput = {
  workspaceId: string
  title: string
  startsAt: Date
  /** ±20 minutes: calendar invites are rarely stamped to the exact second. */
  windowMs: number
  attendeeEmail?: string | null
}

export type CalendarEventFound = {
  eventId: string
  startsAt: string
}

export type CalendarEventLookup = (
  input: CalendarEventLookupInput
) => Promise<CalendarEventFound | null>

export type VisitOutcomeVerification = {
  siteVisitId: string
  verification: Verification
  escalated: boolean
}

const WINDOW_MS = 20 * 60_000

/**
 * Re-check the real source of truth for a scheduled visit. Throwing is caught
 * into `status:"error"` — never `verified` — by `verifyByRecheck`'s pure twin
 * below, so a provider outage cannot mark a meeting as happened.
 */
export async function verifySiteVisitOutcome(
  scope: ViewerScope,
  siteVisitId: string,
  lookup: CalendarEventLookup
): Promise<VisitOutcomeVerification> {
  const visit = await db.siteVisit.findFirst({
    where: {
      id: siteVisitId,
      workspaceId: scope.workspaceId,
      lead: brokerContactScope(scope.role, scope.brokerId),
    },
    select: {
      id: true,
      scheduledAt: true,
      lead: { select: { firstName: true, lastName: true, email: true } },
    },
  })
  if (!visit) {
    throw new AppError("NOT_FOUND", "Site visit not found.", 404)
  }

  const title = `Site visit: ${`${visit.lead?.firstName ?? ""} ${visit.lead?.lastName ?? ""}`.trim() || "lead"}`
  let matched = 0
  let detail: string | undefined
  try {
    const found = await lookup({
      workspaceId: scope.workspaceId,
      title,
      startsAt: visit.scheduledAt,
      windowMs: WINDOW_MS,
      attendeeEmail: visit.lead?.email ?? null,
    })
    matched = found ? 1 : 0
    if (!found) detail = "No calendar event within the slot window."
  } catch (err) {
    detail = err instanceof Error ? err.message : "Calendar lookup failed"
    const verification: Verification = {
      status: "error",
      checked: title,
      matched: 0,
      expected: 1,
      at: new Date().toISOString(),
      detail,
    }
    await escalate(scope, visit.id, verification)
    return { siteVisitId: visit.id, verification, escalated: true }
  }

  const verification = verificationOf(title, matched, 1, detail)
  const escalated = verification.status !== "verified"
  if (escalated) await escalate(scope, visit.id, verification)

  return { siteVisitId: visit.id, verification, escalated }
}

async function escalate(
  scope: ViewerScope,
  siteVisitId: string,
  verification: Verification
): Promise<void> {
  await db.activity.create({
    data: {
      workspaceId: scope.workspaceId,
      type: "TASK",
      body: `Calendar verification ${verification.status} for a site visit — confirm the meeting actually happened (${verification.detail ?? "no event found"}).`,
      source: "agent",
      createdBy: "agent",
    },
    select: { id: true },
  })
}
