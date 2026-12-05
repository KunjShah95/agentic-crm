import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft, Mail, MapPin, MessageCircle, Phone, Sparkles } from "lucide-react"

import { auth } from "@/lib/auth"
import { db } from "@/lib/db"
import { canManageData, resolveViewerScope } from "@/lib/permissions"
import { formatDate, relativeTime } from "@/lib/format"
import { listWorkspaceMembers } from "@/modules/contacts/queries"
import { getListing, matchingBuyers } from "@/modules/listings/queries"
import {
  FURNISHING_LABEL,
  PROPERTY_TYPE_LABEL,
  STATUS_LABEL,
  TRANSACTION_LABEL,
  formatListingPrice,
  listingHeadline,
} from "@/modules/listings/constants"
import { sourceLabel } from "@/modules/leadIngest/hub"
import { SITE_URL } from "@/components/landing/site-config"
import { Panel, PanelHeader, RowList } from "@/components/ds/panel"
import { EmptyState } from "@/components/ds/empty"
import { ListingPhoto } from "@/components/listings/listing-card"
import { ListingFormDialog } from "@/components/listings/listing-form-dialog"
import { AddBuyerButton, ListingToolbar, waLink } from "@/components/listings/listing-actions"
import { QuickCaptureDialog } from "@/components/leads/quick-capture-dialog"
import { Button } from "@/components/ui/button"

export const metadata: Metadata = { title: "Property" }

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  if (value == null || value === "") return null
  return (
    <div className="space-y-0.5">
      <dt className="text-[11px] font-semibold tracking-[0.06em] text-muted-foreground uppercase">{label}</dt>
      <dd className="text-[13.5px] font-semibold tabular-nums">{value}</dd>
    </div>
  )
}

export default async function ListingDetailPage({
  params,
}: {
  params: Promise<{ workspace: string; id: string }>
}) {
  const { workspace: slug, id } = await params
  const session = await auth()
  const ws = await db.workspace.findUnique({ where: { slug }, select: { id: true, slug: true, name: true } })
  if (!ws || !session?.user?.id) notFound()
  const membership = await resolveViewerScope(ws.id, session.user.id)
  if (!membership) notFound()

  const listing = await getListing(membership, id)
  if (!listing) notFound()

  const [matches, members] = await Promise.all([matchingBuyers(membership, listing), listWorkspaceMembers(ws.id)])
  const memberOpts = members.map((m) => ({ id: m.user.id, name: m.user.name }))
  const inPipeline = new Set(listing.deals.map((d) => d.contactId).filter(Boolean))

  const isSale = listing.transaction === "SALE"
  const headline = listingHeadline(listing)
  const price = formatListingPrice(listing.price, listing.transaction)
  const publicUrl = `${SITE_URL}/p/${slug}/${listing.id}`
  const shareText = `${headline} ${TRANSACTION_LABEL[listing.transaction].toLowerCase()} in ${listing.locality ?? listing.city} — ${price}`
  const canDelete = canManageData(membership.role) || listing.createdBy === session.user.id

  return (
    <div className="space-y-4">
      <Link
        href={`/${slug}/listings`}
        className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> All properties
      </Link>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-4">
          <Panel>
            {/* Gallery: one hero photo plus a strip, scrollable on phones. */}
            <div className="grid gap-1 p-1 sm:grid-cols-[2fr_1fr]">
              <ListingPhoto src={listing.photos[0]} alt={listing.title} className="aspect-[4/3] w-full rounded-sm sm:row-span-2" />
              {listing.photos.slice(1, 3).map((p, i) => (
                <ListingPhoto key={p} src={p} alt={`${listing.title} photo ${i + 2}`} className="hidden aspect-[4/3] w-full rounded-sm sm:block" />
              ))}
            </div>
            {listing.photos.length > 3 ? (
              <div className="flex gap-1 overflow-x-auto px-1 pb-1">
                {listing.photos.slice(3).map((p, i) => (
                  <a key={p} href={p} target="_blank" rel="noopener noreferrer" className="shrink-0">
                    <ListingPhoto src={p} alt={`${listing.title} photo ${i + 4}`} className="h-20 w-28 rounded-sm" />
                  </a>
                ))}
              </div>
            ) : null}

            <div className="space-y-4 border-t border-hairline p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <p className="text-[11px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
                    {TRANSACTION_LABEL[listing.transaction]} · {STATUS_LABEL[listing.status]}
                    {!listing.published ? " · Hidden" : ""}
                  </p>
                  <h1 className="text-[24px] leading-tight font-bold tracking-[-0.03em] text-balance">{listing.title}</h1>
                  <p className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground">
                    <MapPin className="size-3.5" />
                    {[listing.address, listing.locality, listing.city].filter(Boolean).join(", ")}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-[26px] font-bold tracking-[-0.03em] tabular-nums">{price}</p>
                  {listing.negotiable && listing.price ? <p className="text-[12px] text-muted-foreground">Negotiable</p> : null}
                </div>
              </div>

              <ListingToolbar
                workspaceId={ws.id}
                workspaceSlug={slug}
                listingId={listing.id}
                status={listing.status}
                published={listing.published}
                publicUrl={publicUrl}
                shareText={shareText}
                canDelete={canDelete}
              />

              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-hairline pt-4 sm:grid-cols-4">
                <Fact label="Type" value={headline} />
                <Fact label="Area" value={listing.areaSqft ? `${Math.round(listing.areaSqft).toLocaleString("en-IN")} sq ft` : null} />
                <Fact
                  label="Rate"
                  value={isSale && listing.price && listing.areaSqft ? `₹${Math.round(listing.price / listing.areaSqft).toLocaleString("en-IN")}/sq ft` : null}
                />
                <Fact label="Bathrooms" value={listing.bathrooms} />
                <Fact label="Furnishing" value={listing.furnishing ? FURNISHING_LABEL[listing.furnishing] : null} />
                <Fact label="Floor" value={listing.floorNo != null ? `${listing.floorNo}${listing.totalFloors ? ` of ${listing.totalFloors}` : ""}` : null} />
                <Fact label="Facing" value={listing.facing} />
                <Fact label="Age" value={listing.ageYears != null ? `${listing.ageYears} yrs` : null} />
                <Fact label="Deposit" value={!isSale && listing.deposit ? formatListingPrice(listing.deposit, "SALE") : null} />
                <Fact label="Maintenance" value={listing.maintenance ? `${formatListingPrice(listing.maintenance, "SALE")}/mo` : null} />
                <Fact label="Page views" value={listing.views} />
                <Fact label="Listed" value={formatDate(listing.createdAt)} />
              </dl>

              {listing.description ? (
                <p className="border-t border-hairline pt-4 text-[13.5px] leading-relaxed whitespace-pre-line text-pretty">{listing.description}</p>
              ) : null}

              {listing.amenities.length ? (
                <div className="flex flex-wrap gap-1.5 border-t border-hairline pt-4">
                  {listing.amenities.map((a) => (
                    <span key={a} className="rounded-full border border-hairline px-2.5 py-0.5 text-[12px]">
                      {a}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          </Panel>

          <Panel>
            <PanelHeader
              label={
                <span className="inline-flex items-center gap-1.5">
                  <Sparkles className="size-3" /> Matching buyers
                </span>
              }
              hint={matches.length ? `${matches.length} from your pipeline fit this property` : undefined}
            />
            {matches.length === 0 ? (
              <EmptyState
                compact
                title="No matching leads yet"
                description="Leads whose budget, BHK, locality and buy/rent intent fit this property show up here, best fit first."
              />
            ) : (
              <RowList>
                {matches.map((m) => {
                  const name = `${m.contact.firstName} ${m.contact.lastName}`.trim()
                  const msg = `Hi ${m.contact.firstName}, a ${headline.toLowerCase()} ${TRANSACTION_LABEL[listing.transaction].toLowerCase()} in ${listing.locality ?? listing.city} at ${price} — fits what you were looking for. Details: ${publicUrl}`
                  return (
                    <div key={m.contact.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3">
                      <span
                        className="flex size-9 shrink-0 items-center justify-center rounded-full border border-hairline text-[12px] font-bold tabular-nums"
                        title="Match score"
                      >
                        {m.score}
                      </span>
                      <div className="min-w-0 flex-1">
                        <Link href={`/${slug}/contacts/${m.contact.id}`} className="text-[13.5px] font-semibold hover:underline">
                          {name || "Unnamed lead"}
                        </Link>
                        <p className="truncate text-[12px] text-muted-foreground">
                          {m.summary || "No requirement details"} · {sourceLabel(m.contact.leadSource)}
                        </p>
                        <p className="truncate text-[11.5px] text-muted-foreground/80">{m.reasons.join(" · ")}</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {m.contact.phone ? (
                          <>
                            <Button size="icon-xs" variant="ghost" aria-label={`Call ${name}`} render={<a href={`tel:${m.contact.phone}`} />}>
                              <Phone />
                            </Button>
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              aria-label={`Send on WhatsApp to ${name}`}
                              render={<a href={waLink(m.contact.phone, msg)} target="_blank" rel="noopener noreferrer" />}
                            >
                              <MessageCircle />
                            </Button>
                          </>
                        ) : null}
                        <AddBuyerButton
                          workspaceId={ws.id}
                          listingId={listing.id}
                          contactId={m.contact.id}
                          alreadyInPipeline={inPipeline.has(m.contact.id)}
                        />
                      </div>
                    </div>
                  )
                })}
              </RowList>
            )}
          </Panel>
        </div>

        <div className="space-y-4">
          <Panel>
            <PanelHeader
              label="Owner"
              hint="private"
              actions={
                <ListingFormDialog
                  workspaceId={ws.id}
                  members={memberOpts}
                  listing={listing}
                  trigger={
                    <Button size="xs" variant="outline">
                      Edit property
                    </Button>
                  }
                />
              }
            />
            <div className="space-y-2 p-4 text-[13px]">
              {listing.ownerName || listing.ownerPhone || listing.ownerEmail ? (
                <>
                  <p className="font-semibold">{listing.ownerName ?? "Unnamed owner"}</p>
                  {listing.ownerPhone ? (
                    <div className="flex items-center gap-2">
                      <a href={`tel:${listing.ownerPhone}`} className="inline-flex items-center gap-1.5 hover:underline">
                        <Phone className="size-3.5" /> {listing.ownerPhone}
                      </a>
                      <a
                        href={waLink(listing.ownerPhone, `Hi ${listing.ownerName ?? ""}, regarding your property ${listing.title}`)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-muted-foreground hover:text-foreground"
                        aria-label="WhatsApp the owner"
                      >
                        <MessageCircle className="size-3.5" />
                      </a>
                    </div>
                  ) : null}
                  {listing.ownerEmail ? (
                    <a href={`mailto:${listing.ownerEmail}`} className="inline-flex items-center gap-1.5 hover:underline">
                      <Mail className="size-3.5" /> {listing.ownerEmail}
                    </a>
                  ) : null}
                </>
              ) : (
                <p className="text-muted-foreground">No owner details yet.</p>
              )}
              <dl className="grid grid-cols-2 gap-3 border-t border-hairline pt-3">
                <Fact label="Brokerage" value={listing.commissionPct != null ? `${listing.commissionPct}%` : "—"} />
                <Fact label="Handled by" value={listing.assignedTo?.name ?? "—"} />
                <Fact label="Category" value={PROPERTY_TYPE_LABEL[listing.propertyType]} />
                <Fact label="Updated" value={relativeTime(listing.updatedAt)} />
              </dl>
            </div>
          </Panel>

          <Panel>
            <PanelHeader
              label="Enquiries"
              hint={listing.deals.length ? `${listing.deals.length}` : undefined}
              actions={
                <QuickCaptureDialog
                  workspaceId={ws.id}
                  listings={[{ id: listing.id, title: listing.title }]}
                  defaultListingId={listing.id}
                  defaultIntent={isSale ? "buy" : "rent"}
                  defaultLocality={listing.locality ?? ""}
                  trigger={
                    <Button size="xs" variant="outline">
                      Log enquiry
                    </Button>
                  }
                />
              }
            />
            {listing.deals.length === 0 ? (
              <EmptyState
                compact
                title="No enquiries yet"
                description="Enquiries from the public property page and leads you log here are tied to this property."
              />
            ) : (
              <RowList>
                {listing.deals.map((d) => (
                  <Link key={d.id} href={`/${slug}/deals/${d.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/50">
                    <span className="size-2 shrink-0 rounded-full" style={{ background: d.stage.color }} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-semibold">
                        {d.contact ? `${d.contact.firstName} ${d.contact.lastName}`.trim() : d.title}
                      </p>
                      <p className="truncate text-[11.5px] text-muted-foreground">
                        {d.stage.name} · {sourceLabel(d.contact?.leadSource)} · {relativeTime(d.createdAt)}
                      </p>
                    </div>
                  </Link>
                ))}
              </RowList>
            )}
          </Panel>
        </div>
      </div>
    </div>
  )
}
