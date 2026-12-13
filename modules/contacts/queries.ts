import { db } from "@/lib/db"
import { brokerContactScope, brokerScopeFilter, type ViewerScope } from "@/lib/permissions"
import { Prisma } from "@/lib/generated/prisma/client"

export type ContactFilters = {
  q?: string
  tagId?: string
  organizationId?: string
  ownerId?: string
  sort?: "newest" | "oldest" | "name" | "updated"
  page?: number
  pageSize?: number
  ids?: string[]
}

const SORTS = {
  newest: { createdAt: "desc" as const },
  oldest: { createdAt: "asc" as const },
  name: { firstName: "asc" as const },
  updated: { updatedAt: "desc" as const },
}

export async function listContacts(scope: ViewerScope, filters: ContactFilters = {}) {
  const page = Math.max(1, filters.page ?? 1)
  const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 25))

  const where: Prisma.ContactWhereInput = {
    workspaceId: scope.workspaceId,
    ...brokerContactScope(scope.role, scope.brokerId),
  }

  if (filters.q) {
    const q = filters.q.trim()
    where.OR = [
      { firstName: { contains: q, mode: "insensitive" } },
      { lastName: { contains: q, mode: "insensitive" } },
      { email: { contains: q, mode: "insensitive" } },
      { jobTitle: { contains: q, mode: "insensitive" } },
    ]
  }
  if (filters.tagId) where.tags = { some: { tagId: filters.tagId } }
  if (filters.organizationId) where.organizationId = filters.organizationId
  if (filters.ownerId) where.ownerId = filters.ownerId
  if (filters.ids?.length) where.id = { in: filters.ids }

  const orderBy = SORTS[filters.sort ?? "newest"]

  const [items, total] = await Promise.all([
    db.contact.findMany({
      where,
      include: {
        organization: { select: { id: true, name: true, domain: true } },
        owner: { select: { id: true, name: true } },
        tags: { include: { tag: { select: { id: true, name: true, color: true } } } },
      },
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.contact.count({ where }),
  ])

  return { items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) }
}

export async function getContactDetail(scope: ViewerScope, contactId: string) {
  const contact = await db.contact.findFirst({
    where: {
      id: contactId,
      workspaceId: scope.workspaceId,
      ...brokerContactScope(scope.role, scope.brokerId),
    },
    include: {
      organization: { select: { id: true, name: true, domain: true, industry: true } },
      owner: { select: { id: true, name: true } },
      tags: { include: { tag: { select: { id: true, name: true, color: true } } } },
      deals: {
        // A contact a broker can legitimately open may still carry deals
        // belonging to other brokers. Scoping the *relation* as well as the
        // parent row matters: without this, `/contacts/<id>` becomes a way to
        // read the title, stage and value of every deal on a shared contact,
        // which is the leak the parent-row filter was added to close.
        where: { ...brokerScopeFilter(scope.role, scope.brokerId) },
        include: { stage: { select: { id: true, name: true, color: true } } },
        orderBy: { updatedAt: "desc" },
      },
      activities: {
        include: {
          deal: { select: { id: true, title: true } },
          socialEvent: { select: { provider: true, type: true } },
        },
        orderBy: { createdAt: "desc" },
      },
    },
  })
  return contact
}

export async function listWorkspaceMembers(workspaceId: string) {
  return db.workspaceMember.findMany({
    where: { workspaceId },
    include: {
      user: { select: { id: true, name: true, email: true } },
    },
    orderBy: { role: "asc" },
  })
}

// ── Social identity helpers (handles JSON) ──────────────────────────────────

/**
 * Find contact by social handle stored in Contact.handles JSON.
 * Shape: { [provider]: handle } e.g. { x: "@ada", whatsapp: "+1555..." }
 * Uses Prisma JSON path query with fallback to JS filtering for test/mock compat.
 */
export async function findContactByHandle(
  workspaceId: string,
  provider: string,
  handle: string
) {
  const normalizedProvider = provider.toLowerCase().trim()
  const normalizedHandle = handle.trim()
  if (!normalizedHandle) return null

  // Primary: JSON path query (Postgres JSONB)
  try {
    const found = await db.contact.findFirst({
      where: {
        workspaceId,
        handles: { path: [normalizedProvider], equals: normalizedHandle },
      } as unknown as Prisma.ContactWhereInput,
      select: { id: true, handles: true, firstName: true, lastName: true },
    })
    if (found) return found
  } catch {
    // fall through
  }

  // Fallback: scan workspace contacts and match in JS (for mocks / unsupported adapters)
  const candidates = await db.contact.findMany({
    where: { workspaceId },
    select: { id: true, handles: true, firstName: true, lastName: true, phone: true },
  })
  for (const c of candidates) {
    const h = c.handles as Record<string, unknown> | null
    if (h && typeof h === "object" && h[normalizedProvider] === normalizedHandle) return c
    if (h && typeof h === "object" && Object.values(h).includes(normalizedHandle)) return c
    // WhatsApp phone fallback
    if (normalizedProvider === "whatsapp" && (c as unknown as { phone?: string }).phone === normalizedHandle) {
      return c
    }
  }
  return null
}

/**
 * Get contacts linkable via handles — thin wrapper used by social-ingest identity resolve.
 */
export async function getContactsByHandle(
  workspaceId: string,
  handles: Record<string, string>
) {
  const results: Awaited<ReturnType<typeof findContactByHandle>>[] = []
  for (const [provider, handle] of Object.entries(handles)) {
    const c = await findContactByHandle(workspaceId, provider, handle)
    if (c) results.push(c)
  }
  return results
}

/**
 * First/last touch plus the full ordered source history for one contact.
 *
 * Visibility follows the same rule as the contact itself: a broker reaches a
 * contact through their deals, so the history is gated by the contact lookup
 * before any touch is read.
 */
export async function getLeadSourceHistory(scope: ViewerScope, contactId: string) {
  const contact = await db.contact.findFirst({
    where: {
      id: contactId,
      workspaceId: scope.workspaceId,
      ...brokerContactScope(scope.role, scope.brokerId),
    },
    select: { id: true, firstName: true, lastName: true, leadSource: true, createdAt: true },
  })
  if (!contact) return null

  const touches = await db.leadTouch.findMany({
    where: { workspaceId: scope.workspaceId, contactId },
    orderBy: { occurredAt: "asc" },
  })

  return {
    contact,
    firstTouch: touches[0] ?? null,
    lastTouch: touches[touches.length - 1] ?? null,
    touches,
  }
}
