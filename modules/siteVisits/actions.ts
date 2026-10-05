"use server"

import { db } from "@/lib/db"
import { requireWorkspaceMember } from "@/lib/permissions"
import { auth } from "@/lib/auth"
import { revalidatePath } from "next/cache"
import { siteVisitSchema, checkInSchema } from "@/lib/validators/re"
import { withinRadius, type LatLng } from "./gps"

async function authed(workspaceId: string) {
  const s = await auth()
  if (!s?.user?.id) throw new Error("Unauthorized")
  await requireWorkspaceMember(workspaceId, s.user.id)
  return s.user.id
}

/**
 * Schedule a site visit for a lead.
 *
 * All three foreign ids are verified before the write. `authed` proves the caller
 * is a member of `input.workspaceId`; it says nothing about whether `leadId`,
 * `unitId` or `dealId` live there, and `siteVisitSchema` types all three as bare
 * `z.string()`, so nothing else checked either.
 *
 * `listSiteVisits` resolves `lead` through the relation with no tenant predicate
 * of its own — `lead: { select: { firstName, lastName, phone } }` — and Prisma
 * resolves a relation select by foreign key, not by the parent's tenant. So a row
 * genuinely belonging to A rendered a contact belonging to B: name and phone
 * number, the phone serialised into A's RSC payload whether or not the page
 * printed it.
 *
 * Worse under broker scoping. The BROKER branch of the read is
 * `OR: [{ dealId: null }, { deal: … }]`, so an attack that simply omits `dealId`
 * plants a visit **every** role can see — including brokers, whose book is
 * supposed to be narrowed. The scoping added by the read-path review is undone by
 * an unvalidated write, which is why the guard belongs here.
 */
export async function scheduleVisit(input: { workspaceId: string; data: unknown }) {
  await authed(input.workspaceId)
  const p = siteVisitSchema.parse(input.data)

  const lead = await db.contact.findFirst({
    where: { id: p.leadId, workspaceId: input.workspaceId },
    select: { id: true },
  })
  if (!lead) throw new Error("Lead not found in this workspace")

  if (p.unitId) {
    const unit = await db.unit.findFirst({
      where: { id: p.unitId, workspaceId: input.workspaceId },
      select: { id: true },
    })
    if (!unit) throw new Error("Unit not found in this workspace")
  }

  if (p.dealId) {
    const deal = await db.deal.findFirst({
      where: { id: p.dealId, workspaceId: input.workspaceId },
      select: { id: true },
    })
    if (!deal) throw new Error("Deal not found in this workspace")
  }

  return db.siteVisit.create({
    data: {
      workspaceId: input.workspaceId,
      leadId: lead.id,
      unitId: p.unitId || null,
      dealId: p.dealId || null,
      scheduledAt: p.scheduledAt,
      notes: p.notes || null,
    },
  })
}

/**
 * GPS check-in for a scheduled visit. Records the coordinates + checkedInAt and
 * flags whether the check-in is within a 200m geofence of the site (if the
 * visit carries a site location in gps.site). Logs a SITE_VISIT activity.
 */
export async function checkIn(input: { workspaceId: string; data: unknown }) {
  const userId = await authed(input.workspaceId)
  const p = checkInSchema.parse(input.data)
  const visit = await db.siteVisit.findFirst({ where: { id: p.siteVisitId, workspaceId: input.workspaceId } })
  if (!visit) throw new Error("Site visit not found")

  const point: LatLng = { lat: p.lat, lng: p.lng }
  const site = (visit.gps as { site?: LatLng } | null)?.site
  const verified = site ? withinRadius(site, point, 200) : true

  const updated = await db.siteVisit.update({
    where: { id: visit.id },
    data: {
      checkedInAt: new Date(),
      gps: { ...(visit.gps as object | null), checkIn: point, verified },
      outcome: p.outcome || visit.outcome,
    },
  })

  await db.activity.create({
    data: {
      workspaceId: input.workspaceId,
      type: "NOTE",
      contactId: visit.leadId,
      dealId: visit.dealId,
      body: `Site visit check-in${verified ? "" : " (outside geofence)"} at ${p.lat.toFixed(5)},${p.lng.toFixed(5)}`,
      source: "system",
      channel: "SITE_VISIT",
      createdBy: userId,
    },
  })

  revalidatePath(`/${input.workspaceId}/site-visits`)
  return { siteVisitId: updated.id, verified }
}
