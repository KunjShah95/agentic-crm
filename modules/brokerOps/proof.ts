/**
 * Proof of first contact — the commission-dispute dossier.
 *
 * Public broker research (agent-reach, read-only) describes CPs losing
 * ₹10–15 lakh/year when a developer claims a buyer was a "direct walk-in".
 * The defence is not an argument; it is a timestamped chain the developer can
 * read: first enquiry, every call/message logged, GPS-checked site visit, and
 * the outcome. Estate360 already stores all of it — this only assembles it.
 *
 * Read-only, tenant-scoped, broker-scoped. No new table, no deletes, no edits.
 * The returned `summary` is plain text so an agent can paste it into a message
 * or a PDF later without inventing facts.
 */

import { db } from "@/lib/db"
import { brokerContactScope, type ViewerScope } from "@/lib/permissions"

export type ProofEvent = {
  at: string
  kind: "enquiry" | "activity" | "site_visit"
  label: string
  detail: string
  gpsVerified?: boolean
}

export type ProofDossier = {
  contactId: string
  name: string
  firstContactAt: string | null
  lastTouchAt: string | null
  visitCount: number
  gpsVerifiedVisits: number
  events: ProofEvent[]
  summary: string
}

export async function getProofDossier(
  scope: ViewerScope,
  contactId: string
): Promise<ProofDossier | null> {
  const contact = await db.contact.findFirst({
    where: { id: contactId, workspaceId: scope.workspaceId, ...brokerContactScope(scope.role, scope.brokerId) },
    select: { id: true, firstName: true, lastName: true, createdAt: true, leadSource: true },
  })
  if (!contact) return null

  const [activities, visits] = await Promise.all([
    db.activity.findMany({
      where: { workspaceId: scope.workspaceId, contactId },
      select: { type: true, body: true, createdAt: true, source: true, channel: true },
      orderBy: { createdAt: "asc" },
      take: 200,
    }),
    db.siteVisit.findMany({
      where: { workspaceId: scope.workspaceId, leadId: contactId },
      select: { scheduledAt: true, checkedInAt: true, gps: true, outcome: true, notes: true },
      orderBy: { scheduledAt: "asc" },
      take: 50,
    }),
  ])

  const events: ProofEvent[] = [
    {
      at: contact.createdAt.toISOString(),
      kind: "enquiry" as const,
      label: "First enquiry",
      detail: `Source: ${contact.leadSource ?? "unrecorded"}`,
    },
    ...activities.map((a) => ({
      at: a.createdAt.toISOString(),
      kind: "activity" as const,
      label: `${a.type}${a.source === "agent" ? " (agent)" : ""}`,
      detail: a.body ?? (a.channel ? `Channel: ${a.channel}` : "Logged interaction"),
    })),
    ...visits.map((v) => {
      const gps = v.gps as { verified?: boolean } | null
      return {
        at: new Date(v.checkedInAt ?? v.scheduledAt).toISOString(),
        kind: "site_visit" as const,
        label: v.checkedInAt ? "Site visit — checked in" : "Site visit — scheduled",
        detail: [v.outcome, v.notes].filter(Boolean).join(" · ") || "No outcome recorded",
        gpsVerified: gps?.verified === true,
      }
    }),
  ].sort((a, b) => a.at.localeCompare(b.at))

  const gpsVerifiedVisits = events.filter((e) => e.kind === "site_visit" && e.gpsVerified).length
  const name = `${contact.firstName} ${contact.lastName}`.trim() || "lead"
  const firstContactAt = events[0]?.at ?? null
  const lastTouchAt = events[events.length - 1]?.at ?? null
  const summary = [
    `Proof of first contact — ${name}`,
    `First recorded touch: ${firstContactAt ?? "unavailable"}; last touch: ${lastTouchAt ?? "unavailable"}.`,
    `${events.length} recorded events, ${visits.length} site visits (${gpsVerifiedVisits} GPS-verified).`,
    ...events.map((e) => `${e.at} · ${e.label} · ${e.detail}${e.gpsVerified ? " · GPS verified" : ""}`),
  ].join("\n")

  return {
    contactId,
    name,
    firstContactAt,
    lastTouchAt,
    visitCount: visits.length,
    gpsVerifiedVisits,
    events,
    summary,
  }
}
