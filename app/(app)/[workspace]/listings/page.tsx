import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { ExternalLink, Search } from "lucide-react"

import { db } from "@/lib/db"
import { listWorkspaceMembers } from "@/modules/contacts/queries"
import { listListings, listingStats, type ListingFilters } from "@/modules/listings/queries"
import {
  LISTING_STATUSES,
  PROPERTY_TYPES,
  PROPERTY_TYPE_LABEL,
  STATUS_LABEL,
  TRANSACTIONS,
  TRANSACTION_LABEL,
  type ListingStatusValue,
  type PropertyTypeValue,
  type Transaction,
} from "@/modules/listings/constants"
import { Masthead, type MastheadFigure } from "@/components/ds/masthead"
import { Panel, PanelHeader } from "@/components/ds/panel"
import { ButtonLink } from "@/components/ds/button"
import { EmptyState } from "@/components/ds/empty"
import { ListingCard } from "@/components/listings/listing-card"
import { ListingFormDialog } from "@/components/listings/listing-form-dialog"
import { NativeSelect } from "@/components/listings/native-select"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

export const metadata: Metadata = { title: "Properties" }

function pickEnum<T extends string>(all: readonly T[], v: string | undefined): T | undefined {
  return v && (all as readonly string[]).includes(v) ? (v as T) : undefined
}

export default async function ListingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspace: string }>
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const { workspace: slug } = await params
  const sp = await searchParams
  const ws = await db.workspace.findUnique({ where: { slug }, select: { id: true, slug: true } })
  if (!ws) notFound()

  const filters: ListingFilters = {
    q: sp.q?.trim() || undefined,
    transaction: pickEnum<Transaction>(TRANSACTIONS, sp.tx),
    propertyType: pickEnum<PropertyTypeValue>(PROPERTY_TYPES, sp.type),
    status: sp.status === "ALL" ? undefined : (pickEnum<ListingStatusValue>(LISTING_STATUSES, sp.status) ?? "OPEN"),
    bhk: sp.bhk ? Number(sp.bhk) || undefined : undefined,
  }

  const [listings, stats, members] = await Promise.all([
    listListings(ws.id, filters),
    listingStats(ws.id),
    listWorkspaceMembers(ws.id),
  ])
  const memberOpts = members.map((m) => ({ id: m.user.id, name: m.user.name }))
  const hasFilters = Boolean(filters.q || filters.transaction || filters.propertyType || filters.bhk || (sp.status && sp.status !== "OPEN"))

  const figures: MastheadFigure[] = [
    { label: "Live listings", value: stats.active, sub: "active + under offer" },
    { label: "For sale", value: stats.forSale, href: `/${slug}/listings?tx=SALE` },
    { label: "For rent / lease", value: stats.forRent, href: `/${slug}/listings?tx=RENT` },
    { label: "Enquiries", value: stats.enquiries, sub: "deals tied to a listing" },
    { label: "Closed", value: stats.closed, sub: "sold or rented", href: `/${slug}/listings?status=ALL` },
  ]

  const txTabs: { key: string; label: string }[] = [
    { key: "", label: "All" },
    ...TRANSACTIONS.map((t) => ({ key: t, label: TRANSACTION_LABEL[t] })),
  ]
  const tabHref = (tx: string) => {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(sp)) if (v && k !== "tx") q.set(k, v)
    if (tx) q.set("tx", tx)
    const s = q.toString()
    return `/${slug}/listings${s ? `?${s}` : ""}`
  }

  return (
    <div className="space-y-4">
      <Masthead
        tone="paper"
        eyebrow={
          <>
            <span className="size-[5px] rounded-full bg-foreground" />
            Stock
          </>
        }
        title="Properties"
        description="Every resale, rental and owner mandate you are working — matched automatically against the buyers and tenants in your pipeline."
        actions={
          <div className="flex flex-wrap gap-2">
            <ButtonLink size="sm" variant="outline" href={`/p/${slug}`} target="_blank">
              <ExternalLink className="size-3.5" />
              Public page
            </ButtonLink>
            <ListingFormDialog workspaceId={ws.id} members={memberOpts} />
          </div>
        }
        figures={figures}
      />

      <Panel>
        <div className="flex flex-col gap-3 border-b border-hairline px-4 py-3 lg:flex-row lg:items-center">
          <nav aria-label="Listing type" className="flex gap-1 overflow-x-auto">
            {txTabs.map((t) => {
              const active = (filters.transaction ?? "") === t.key
              return (
                <Link
                  key={t.key || "all"}
                  href={tabHref(t.key)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "rounded-sm px-2.5 py-1 text-[12.5px] font-semibold whitespace-nowrap transition-colors",
                    active ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  )}
                >
                  {t.label}
                </Link>
              )
            })}
          </nav>

          {/* Plain GET form: filters live in the URL, so a filtered view is shareable and survives reload. */}
          <form className="flex flex-1 flex-wrap items-center gap-2 lg:justify-end" action={`/${slug}/listings`}>
            {filters.transaction ? <input type="hidden" name="tx" value={filters.transaction} /> : null}
            <div className="relative min-w-[180px] flex-1 lg:max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input name="q" defaultValue={filters.q} placeholder="Locality, title, owner…" className="pl-8" />
            </div>
            <div className="w-36">
              <NativeSelect name="type" defaultValue={filters.propertyType ?? ""} aria-label="Property type">
                <option value="">Any type</option>
                {PROPERTY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {PROPERTY_TYPE_LABEL[t]}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="w-24">
              <NativeSelect name="bhk" defaultValue={sp.bhk ?? ""} aria-label="BHK">
                <option value="">BHK</option>
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n === 4 ? "4+" : n} BHK
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="w-32">
              <NativeSelect name="status" defaultValue={sp.status ?? "OPEN"} aria-label="Status">
                <option value="OPEN">Live</option>
                <option value="ALL">All statuses</option>
                {LISTING_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABEL[s]}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <button
              type="submit"
              className="h-8 rounded-sm border border-border px-3 text-[12.5px] font-bold hover:border-foreground hover:bg-muted"
            >
              Apply
            </button>
          </form>
        </div>

        <PanelHeader label={`${listings.length} ${listings.length === 1 ? "property" : "properties"}`} className="border-b-0" />

        <div className="px-4 pb-4">
          {listings.length === 0 ? (
            hasFilters ? (
              <EmptyState
                compact
                title={filters.q ? `No properties match “${filters.q}”` : "No properties match these filters"}
                description="Loosen a filter, or clear them to see all live stock."
                actionHref={{ label: "Clear filters", href: `/${slug}/listings` }}
              />
            ) : (
              <EmptyState
                title="Add your first property"
                description="Resale flats, rentals, plots, shops — add it once, share the link on WhatsApp, and every enquiry lands in your pipeline with the property attached."
                actionNode={<ListingFormDialog workspaceId={ws.id} members={memberOpts} />}
              />
            )
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {listings.map((l) => (
                <ListingCard
                  key={l.id}
                  href={`/${slug}/listings/${l.id}`}
                  listing={{ ...l, enquiries: l._count.deals }}
                />
              ))}
            </div>
          )}
        </div>
      </Panel>
    </div>
  )
}
