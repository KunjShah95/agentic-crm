import { db } from "@/lib/db"
import { Prisma } from "@/lib/generated/prisma/client"
import { brokerContactScope, brokerScopeFilter, type ViewerScope } from "@/lib/permissions"
import type { ListingStatusValue, PropertyTypeValue, Transaction } from "./constants"
import { asRequirement, scoreMatch, describeRequirement, type MatchableListing } from "./matching"

export type ListingFilters = {
  q?: string
  transaction?: Transaction
  status?: ListingStatusValue | "OPEN"
  propertyType?: PropertyTypeValue
  bhk?: number
}

export async function listListings(workspaceId: string, f: ListingFilters = {}) {
  const where: Prisma.ListingWhereInput = { workspaceId }
  if (f.transaction) where.transaction = f.transaction
  if (f.propertyType) where.propertyType = f.propertyType
  if (f.bhk) where.bhk = f.bhk >= 4 ? { gte: 4 } : f.bhk
  if (f.status === "OPEN") where.status = { in: ["ACTIVE", "UNDER_OFFER"] }
  else if (f.status) where.status = f.status
  if (f.q) {
    where.OR = [
      { title: { contains: f.q, mode: "insensitive" } },
      { locality: { contains: f.q, mode: "insensitive" } },
      { city: { contains: f.q, mode: "insensitive" } },
      { ownerName: { contains: f.q, mode: "insensitive" } },
      { ownerPhone: { contains: f.q } },
    ]
  }
  return db.listing.findMany({
    where,
    orderBy: [{ featured: "desc" }, { updatedAt: "desc" }],
    take: 300,
    include: {
      assignedTo: { select: { id: true, name: true } },
      _count: { select: { deals: true } },
    },
  })
}

export async function listingStats(workspaceId: string) {
  const grouped = await db.listing.groupBy({
    by: ["status", "transaction"],
    where: { workspaceId },
    _count: { _all: true },
  })
  let active = 0
  let forSale = 0
  let forRent = 0
  let closed = 0
  for (const g of grouped) {
    const n = g._count._all
    if (g.status === "ACTIVE" || g.status === "UNDER_OFFER") {
      active += n
      if (g.transaction === "SALE") forSale += n
      else forRent += n
    }
    if (g.status === "SOLD" || g.status === "RENTED") closed += n
  }
  const enquiries = await db.deal.count({ where: { workspaceId, listingId: { not: null } } })
  return { active, forSale, forRent, closed, enquiries }
}

export async function getListing(scope: ViewerScope, id: string) {
  return db.listing.findFirst({
    where: { id, workspaceId: scope.workspaceId },
    include: {
      assignedTo: { select: { id: true, name: true } },
      deals: {
        // A broker must not see other brokers' deals through a shared listing.
        where: brokerScopeFilter(scope.role, scope.brokerId),
        orderBy: { createdAt: "desc" },
        take: 50,
        include: {
          contact: { select: { id: true, firstName: true, lastName: true, phone: true, leadSource: true } },
          stage: { select: { name: true, color: true, kind: true } },
        },
      },
    },
  })
}

/**
 * Leads whose recorded requirement fits this listing, best first.
 *
 * Scans the newest 1,000 contacts with a requirement and scores in memory:
 * requirement JSON is free-form (portals send whatever they send), so a SQL
 * predicate would either miss most matches or need a schema the data does
 * not have. 1,000 rows of small JSON is well inside one page render.
 */
export async function matchingBuyers(scope: ViewerScope, listing: MatchableListing, limit = 12) {
  const contacts = await db.contact.findMany({
    where: {
      workspaceId: scope.workspaceId,
      ...brokerContactScope(scope.role, scope.brokerId),
      optedOut: false,
      NOT: { requirementsJson: { equals: Prisma.AnyNull } },
    },
    orderBy: { createdAt: "desc" },
    take: 1000,
    select: {
      id: true,
      firstName: true,
      lastName: true,
      phone: true,
      leadSource: true,
      leadScore: true,
      requirementsJson: true,
      createdAt: true,
    },
  })
  return contacts
    .map((c) => {
      const req = asRequirement(c.requirementsJson)
      const m = req ? scoreMatch(listing, req) : null
      return m && m.score >= 45 ? { contact: c, ...m, summary: describeRequirement(req) } : null
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.score - a.score || (b.contact.leadScore ?? 0) - (a.contact.leadScore ?? 0))
    .slice(0, limit)
}

/** Open listings that fit one contact's requirement, best first. */
export async function matchingListingsForContact(workspaceId: string, requirementsJson: unknown, limit = 6) {
  const req = asRequirement(requirementsJson)
  if (!req) return []
  const listings = await db.listing.findMany({
    where: { workspaceId, status: { in: ["ACTIVE", "UNDER_OFFER"] } },
    orderBy: { updatedAt: "desc" },
    take: 500,
    select: {
      id: true,
      title: true,
      transaction: true,
      propertyType: true,
      bhk: true,
      price: true,
      locality: true,
      city: true,
      photos: true,
      areaSqft: true,
    },
  })
  return listings
    .map((l) => {
      const m = scoreMatch(l, req)
      return m && m.score >= 45 ? { listing: l, ...m } : null
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}

// ── Public storefront ──────────────────────────────────────────────────────
// Owner name/phone/email and commission are never selected on these paths.

const PUBLIC_SELECT = {
  id: true,
  title: true,
  transaction: true,
  propertyType: true,
  status: true,
  bhk: true,
  bathrooms: true,
  areaSqft: true,
  price: true,
  deposit: true,
  maintenance: true,
  negotiable: true,
  furnishing: true,
  floorNo: true,
  totalFloors: true,
  facing: true,
  ageYears: true,
  locality: true,
  city: true,
  description: true,
  amenities: true,
  photos: true,
  videoUrl: true,
  featured: true,
  updatedAt: true,
} satisfies Prisma.ListingSelect

export async function getPublicStorefront(workspaceSlug: string, f: { transaction?: Transaction; q?: string } = {}) {
  const ws = await db.workspace.findUnique({ where: { slug: workspaceSlug }, select: { id: true, name: true, slug: true } })
  if (!ws) return null
  const where: Prisma.ListingWhereInput = {
    workspaceId: ws.id,
    published: true,
    status: { in: ["ACTIVE", "UNDER_OFFER"] },
  }
  if (f.transaction) where.transaction = f.transaction
  if (f.q) {
    where.OR = [
      { title: { contains: f.q, mode: "insensitive" } },
      { locality: { contains: f.q, mode: "insensitive" } },
      { city: { contains: f.q, mode: "insensitive" } },
    ]
  }
  const listings = await db.listing.findMany({
    where,
    orderBy: [{ featured: "desc" }, { updatedAt: "desc" }],
    take: 120,
    select: PUBLIC_SELECT,
  })
  return { workspace: ws, listings }
}

export async function getPublicListing(workspaceSlug: string, listingId: string) {
  const ws = await db.workspace.findUnique({ where: { slug: workspaceSlug }, select: { id: true, name: true, slug: true } })
  if (!ws) return null
  const listing = await db.listing.findFirst({
    where: { id: listingId, workspaceId: ws.id, published: true, status: { not: "DRAFT" } },
    select: PUBLIC_SELECT,
  })
  if (!listing) return null
  return { workspace: ws, listing }
}

/** Fire-and-forget view counter for the public page. */
export async function bumpListingViews(id: string) {
  await db.listing.update({ where: { id }, data: { views: { increment: 1 } } }).catch(() => {})
}
