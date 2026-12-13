/**
 * Read model for the Lead capture hub: where leads are coming from, how many,
 * and the most recent arrivals. Kept separate from the dashboard queries so
 * the hub can be rendered without the pipeline/revenue aggregates.
 */

import { db } from "@/lib/db"

export type SourceRow = { source: string; total: number; last30: number; last7: number }

export async function leadHubStats(workspaceId: string) {
  const now = Date.now()
  const d30 = new Date(now - 30 * 864e5)
  const d7 = new Date(now - 7 * 864e5)
  const dayStart = new Date()
  dayStart.setHours(0, 0, 0, 0)

  const [all, last30, last7, today, recent] = await Promise.all([
    db.contact.groupBy({ by: ["leadSource"], where: { workspaceId }, _count: { _all: true } }),
    db.contact.groupBy({ by: ["leadSource"], where: { workspaceId, createdAt: { gte: d30 } }, _count: { _all: true } }),
    db.contact.groupBy({ by: ["leadSource"], where: { workspaceId, createdAt: { gte: d7 } }, _count: { _all: true } }),
    db.contact.count({ where: { workspaceId, createdAt: { gte: dayStart } } }),
    db.contact.findMany({
      where: { workspaceId },
      orderBy: { createdAt: "desc" },
      take: 12,
      select: {
        id: true,
        firstName: true,
        lastName: true,
        phone: true,
        leadSource: true,
        leadScore: true,
        requirementsJson: true,
        createdAt: true,
        owner: { select: { name: true } },
      },
    }),
  ])

  const key = (s: string | null) => s ?? "MANUAL"
  const map = new Map<string, SourceRow>()
  for (const g of all) map.set(key(g.leadSource), { source: key(g.leadSource), total: g._count._all, last30: 0, last7: 0 })
  for (const g of last30) {
    const r = map.get(key(g.leadSource))
    if (r) r.last30 = g._count._all
  }
  for (const g of last7) {
    const r = map.get(key(g.leadSource))
    if (r) r.last7 = g._count._all
  }
  const sources = [...map.values()].sort((a, b) => b.last30 - a.last30 || b.total - a.total)

  return {
    sources,
    today,
    week: sources.reduce((s, r) => s + r.last7, 0),
    month: sources.reduce((s, r) => s + r.last30, 0),
    total: sources.reduce((s, r) => s + r.total, 0),
    recent,
  }
}

/** Human label for a canonical source name: NINETY_NINE_ACRES → "99acres". */
export function sourceLabel(source: string | null | undefined): string {
  const s = String(source ?? "MANUAL").toUpperCase()
  const known: Record<string, string> = {
    NINETY_NINE_ACRES: "99acres",
    MAGIC_BRICKS: "MagicBricks",
    HOUSING: "Housing.com",
    NOBROKER: "NoBroker",
    META: "Facebook / Instagram",
    GOOGLE: "Google Ads",
    WEBSITE: "Website form",
    WALK_IN: "Walk-in",
    PABBLY: "Pabbly",
    ZAPIER: "Zapier",
    INDIAMART: "IndiaMART",
    JUSTDIAL: "JustDial",
    OLX: "OLX",
    SQUARE_YARDS: "Square Yards",
    COMMONFLOOR: "CommonFloor",
    MAKAAN: "Makaan",
    PROPTIGER: "PropTiger",
    WHATSAPP: "WhatsApp",
    REFERRAL: "Referral",
    PHONE_CALL: "Phone call",
    NEWSPAPER: "Newspaper ad",
    HOARDING: "Hoarding / signboard",
    LISTING_PAGE: "Property page",
    MANUAL: "Added manually",
  }
  return known[s] ?? s.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
}
