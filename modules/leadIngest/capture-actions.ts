"use server"

/**
 * Quick capture: the 15-second path for a lead that arrived offline — a
 * walk-in, a call off a signboard, a referral on WhatsApp. Runs through the
 * same `processLead` pipeline as portal webhooks so the lead is deduped,
 * scored, given a deal and a follow-up cadence exactly like an online one.
 *
 * `trusted: false` on purpose: a human typed this number in, the person did
 * not submit it, so it must never trigger the WhatsApp auto-ack.
 */

import { revalidatePath } from "next/cache"
import { z } from "zod"

import { auth } from "@/lib/auth"
import { db } from "@/lib/db"
import { handleAction, type Result } from "@/lib/actions"
import { AppError, PermissionError } from "@/lib/errors"
import { requireWorkspaceMember } from "@/lib/permissions"
import { processLead } from "./worker"
import { isAcceptedSourceSlug } from "./sources"

const captureSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  phone: z.string().trim().max(30).optional().default(""),
  email: z.string().trim().max(200).optional().default(""),
  source: z.string().trim().toLowerCase().refine(isAcceptedSourceSlug, "Pick a source"),
  intent: z.enum(["buy", "rent", "sell", "let_out", "invest", ""]).optional().default(""),
  config: z.string().trim().max(20).optional().default(""),
  locality: z.string().trim().max(120).optional().default(""),
  budget: z.string().trim().max(60).optional().default(""),
  notes: z.string().trim().max(2000).optional().default(""),
  listingId: z.string().trim().max(40).optional().default(""),
})

export async function captureLeadAction(
  workspaceId: string,
  input: unknown
): Promise<Result<{ contactId?: string; dealId?: string; deduped: boolean }>> {
  return handleAction(async () => {
    const session = await auth()
    if (!session?.user?.id) throw new AppError("UNAUTHENTICATED", "Log in first.", 401)
    const m = await requireWorkspaceMember(workspaceId, session.user.id)
    if (m.role === "VIEWER") throw new PermissionError("Viewers can't add leads.")

    const parsed = captureSchema.safeParse(input)
    if (!parsed.success) throw new AppError("VALIDATION", parsed.error.issues[0]?.message ?? "Check the form.")
    const d = parsed.data
    if (!d.phone && !d.email) throw new AppError("VALIDATION", "Add a phone number or email so you can follow up.")
    if (d.email && !z.string().email().safeParse(d.email).success) throw new AppError("VALIDATION", "That email looks wrong.")

    let listingId: string | undefined
    let listingTitle: string | undefined
    if (d.listingId) {
      const listing = await db.listing.findFirst({
        where: { id: d.listingId, workspaceId },
        select: { id: true, title: true, locality: true },
      })
      if (!listing) throw new AppError("VALIDATION", "That listing is not in this workspace.")
      listingId = listing.id
      listingTitle = listing.title
    }

    const res = await processLead({
      workspaceId,
      source: d.source,
      payload: {
        name: d.name,
        phone: d.phone,
        email: d.email,
        bhk: d.config,
        locality: d.locality,
        budget: d.budget,
        intent: d.intent,
        project: listingTitle,
        captured_by: session.user.id,
      },
      trusted: false,
      ownerId: session.user.id,
      listingId,
    })

    if (d.notes && res.contactId) {
      await db.activity.create({
        data: {
          workspaceId,
          type: "NOTE",
          contactId: res.contactId,
          dealId: res.dealId ?? null,
          body: d.notes,
          createdBy: session.user.id,
          source: "manual",
        },
      })
    }

    revalidatePath(`/${m.workspace.slug}/leads`)
    revalidatePath(`/${m.workspace.slug}/contacts`)
    return { contactId: res.contactId, dealId: res.dealId, deduped: res.deduped }
  })
}
