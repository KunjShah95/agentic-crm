"use server"

import { revalidatePath } from "next/cache"

import { auth } from "@/lib/auth"
import { db } from "@/lib/db"
import { handleAction, type Result } from "@/lib/actions"
import { AppError, NotFoundError, PermissionError } from "@/lib/errors"
import { canManageData, requireWorkspaceMember } from "@/lib/permissions"
import { LISTING_STATUSES, type ListingStatusValue } from "./constants"
import { listingSchema } from "./schema"

async function writer(workspaceId: string) {
  const session = await auth()
  if (!session?.user?.id) throw new AppError("UNAUTHENTICATED", "Log in first.", 401)
  const m = await requireWorkspaceMember(workspaceId, session.user.id)
  if (m.role === "VIEWER") throw new PermissionError("Viewers can't change listings.")
  return { userId: session.user.id, role: m.role, slug: m.workspace.slug }
}

function parse(input: unknown) {
  const parsed = listingSchema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const field = issue?.path?.join(".")
    throw new AppError("VALIDATION", issue ? `${field ? `${field}: ` : ""}${issue.message}` : "Check the form.")
  }
  return parsed.data
}

async function assertAssignee(workspaceId: string, userId: string | null) {
  if (!userId) return
  const member = await db.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    select: { userId: true },
  })
  if (!member) throw new AppError("VALIDATION", "Assignee is not a member of this workspace.")
}

export async function createListingAction(workspaceId: string, input: unknown): Promise<Result<{ id: string }>> {
  return handleAction(async () => {
    const { userId, slug } = await writer(workspaceId)
    const data = parse(input)
    await assertAssignee(workspaceId, data.assignedToId)
    const listing = await db.listing.create({
      data: { ...data, assignedToId: data.assignedToId ?? userId, workspaceId, createdBy: userId },
    })
    await db.activity.create({
      data: {
        workspaceId,
        type: "NOTE",
        body: `Listing added: ${listing.title}`,
        createdBy: userId,
        source: "system",
      },
    })
    revalidatePath(`/${slug}/listings`)
    return { id: listing.id }
  })
}

export async function updateListingAction(
  workspaceId: string,
  id: string,
  input: unknown
): Promise<Result<{ id: string }>> {
  return handleAction(async () => {
    const { slug } = await writer(workspaceId)
    const existing = await db.listing.findFirst({ where: { id, workspaceId }, select: { id: true } })
    if (!existing) throw new NotFoundError("Listing not found.")
    const data = parse(input)
    await assertAssignee(workspaceId, data.assignedToId)
    await db.listing.update({ where: { id }, data })
    revalidatePath(`/${slug}/listings`)
    revalidatePath(`/${slug}/listings/${id}`)
    return { id }
  })
}

export async function setListingStatusAction(
  workspaceId: string,
  id: string,
  status: ListingStatusValue
): Promise<Result<{ id: string }>> {
  return handleAction(async () => {
    const { userId, slug } = await writer(workspaceId)
    if (!LISTING_STATUSES.includes(status)) throw new AppError("VALIDATION", "Unknown status.")
    const existing = await db.listing.findFirst({ where: { id, workspaceId }, select: { status: true, title: true } })
    if (!existing) throw new NotFoundError("Listing not found.")
    await db.listing.update({ where: { id }, data: { status } })
    if (existing.status !== status) {
      await db.activity.create({
        data: {
          workspaceId,
          type: "NOTE",
          body: `Listing ${existing.title}: ${existing.status} → ${status}`,
          createdBy: userId,
          source: "system",
        },
      })
    }
    revalidatePath(`/${slug}/listings`)
    revalidatePath(`/${slug}/listings/${id}`)
    return { id }
  })
}

export async function togglePublishedAction(workspaceId: string, id: string): Promise<Result<{ published: boolean }>> {
  return handleAction(async () => {
    const { slug } = await writer(workspaceId)
    const existing = await db.listing.findFirst({ where: { id, workspaceId }, select: { published: true } })
    if (!existing) throw new NotFoundError("Listing not found.")
    const updated = await db.listing.update({ where: { id }, data: { published: !existing.published } })
    revalidatePath(`/${slug}/listings/${id}`)
    return { published: updated.published }
  })
}

export async function deleteListingAction(workspaceId: string, id: string): Promise<Result<{ id: string }>> {
  return handleAction(async () => {
    const { userId, role, slug } = await writer(workspaceId)
    const existing = await db.listing.findFirst({ where: { id, workspaceId }, select: { createdBy: true } })
    if (!existing) throw new NotFoundError("Listing not found.")
    if (!canManageData(role) && existing.createdBy !== userId) {
      throw new PermissionError("Only an admin or the person who added it can delete a listing.")
    }
    await db.listing.delete({ where: { id } })
    revalidatePath(`/${slug}/listings`)
    return { id }
  })
}

/**
 * Put a matched buyer into the pipeline against this listing: one open deal
 * per contact+listing, in the first stage, owned by the caller. Idempotent —
 * a second click returns the existing deal instead of duplicating it.
 */
export async function addBuyerToListingAction(
  workspaceId: string,
  listingId: string,
  contactId: string
): Promise<Result<{ dealId: string; created: boolean }>> {
  return handleAction(async () => {
    const { userId, slug } = await writer(workspaceId)
    const [listing, contact, stage] = await Promise.all([
      db.listing.findFirst({ where: { id: listingId, workspaceId }, select: { id: true, title: true, price: true, transaction: true } }),
      db.contact.findFirst({ where: { id: contactId, workspaceId }, select: { id: true, firstName: true, lastName: true } }),
      db.pipelineStage.findFirst({ where: { workspaceId, kind: "OPEN" }, orderBy: { order: "asc" } }),
    ])
    if (!listing) throw new NotFoundError("Listing not found.")
    if (!contact) throw new NotFoundError("Contact not found.")
    if (!stage) throw new AppError("NO_PIPELINE", "Set up a pipeline stage first (Deals → Stages).")

    const existing = await db.deal.findFirst({ where: { workspaceId, listingId, contactId }, select: { id: true } })
    if (existing) return { dealId: existing.id, created: false }

    const name = `${contact.firstName} ${contact.lastName}`.trim()
    const deal = await db.deal.create({
      data: {
        workspaceId,
        title: `${name} · ${listing.title}`.slice(0, 200),
        contactId,
        listingId,
        stageId: stage.id,
        ownerId: userId,
        value: listing.transaction === "SALE" ? listing.price : null,
        bookingStage: "INQUIRY",
      },
    })
    await db.activity.create({
      data: {
        workspaceId,
        type: "NOTE",
        contactId,
        dealId: deal.id,
        body: `Matched to listing: ${listing.title}`,
        createdBy: userId,
        source: "system",
      },
    })
    revalidatePath(`/${slug}/listings/${listingId}`)
    return { dealId: deal.id, created: true }
  })
}
