import Link from "next/link"
import { Building, MapPin, Maximize2, MessageSquareText, Star } from "lucide-react"

import {
  STATUS_LABEL,
  TRANSACTION_LABEL,
  formatListingPrice,
  listingHeadline,
  type ListingStatusValue,
  type PropertyTypeValue,
  type Transaction,
} from "@/modules/listings/constants"
import { cn } from "@/lib/utils"

export type ListingCardData = {
  id: string
  title: string
  transaction: Transaction
  propertyType: PropertyTypeValue
  status: ListingStatusValue
  bhk: number | null
  areaSqft: number | null
  price: number | null
  locality: string | null
  city: string
  photos: string[]
  featured: boolean
  enquiries?: number
}

const STATUS_TONE: Record<ListingStatusValue, string> = {
  ACTIVE: "bg-status-positive-bg",
  UNDER_OFFER: "bg-status-caution-bg",
  DRAFT: "bg-muted-foreground/50",
  SOLD: "bg-foreground",
  RENTED: "bg-foreground",
  ARCHIVED: "bg-muted-foreground/30",
}

/** Photo or a quiet placeholder; never a broken-image icon. */
export function ListingPhoto({ src, alt, className }: { src?: string; alt: string; className?: string }) {
  if (!src) {
    return (
      <div className={cn("flex items-center justify-center bg-surface-sunken", className)}>
        <Building className="size-8 text-muted-foreground/40" strokeWidth={1.4} />
      </div>
    )
  }
  return (
    // Arbitrary broker-supplied hosts, so next/image's allow-list does not fit.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" className={cn("object-cover", className)} />
  )
}

export function ListingCard({ listing, href }: { listing: ListingCardData; href: string }) {
  const closed = listing.status === "SOLD" || listing.status === "RENTED" || listing.status === "ARCHIVED"
  return (
    <Link
      href={href}
      className={cn(
        "group flex flex-col overflow-hidden rounded-md border border-hairline bg-card transition-[border-color,transform] duration-150",
        "hover:border-foreground/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        closed && "opacity-70"
      )}
    >
      <div className="relative aspect-[4/3] overflow-hidden">
        <ListingPhoto
          src={listing.photos[0]}
          alt={listing.title}
          className="size-full transition-transform duration-300 group-hover:scale-[1.03]"
        />
        <div className="absolute top-2 left-2 flex gap-1.5">
          <span className="rounded-sm bg-background/90 px-1.5 py-0.5 text-[10.5px] font-bold tracking-[0.06em] uppercase backdrop-blur">
            {TRANSACTION_LABEL[listing.transaction]}
          </span>
          {listing.featured ? (
            <span className="inline-flex items-center gap-1 rounded-sm bg-foreground px-1.5 py-0.5 text-[10.5px] font-bold text-background">
              <Star className="size-2.5 fill-current" /> Featured
            </span>
          ) : null}
        </div>
        {listing.photos.length > 1 ? (
          <span className="absolute right-2 bottom-2 rounded-sm bg-black/60 px-1.5 py-0.5 text-[10.5px] font-semibold text-white">
            {listing.photos.length} photos
          </span>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col gap-1.5 p-3.5">
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-[17px] font-bold tracking-[-0.02em] tabular-nums">
            {formatListingPrice(listing.price, listing.transaction)}
          </p>
          <span className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
            <span className={cn("size-1.5 rounded-full", STATUS_TONE[listing.status])} />
            {STATUS_LABEL[listing.status]}
          </span>
        </div>
        <p className="line-clamp-1 text-[13.5px] font-semibold tracking-[-0.01em]">{listing.title}</p>
        <p className="text-[12.5px] text-muted-foreground">{listingHeadline(listing)}</p>
        <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-1.5 text-[12px] text-muted-foreground">
          <span className="inline-flex min-w-0 items-center gap-1">
            <MapPin className="size-3 shrink-0" />
            <span className="truncate">{[listing.locality, listing.city].filter(Boolean).join(", ")}</span>
          </span>
          {listing.areaSqft ? (
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Maximize2 className="size-3" />
              {Math.round(listing.areaSqft).toLocaleString("en-IN")} sq ft
            </span>
          ) : null}
          {listing.enquiries ? (
            <span className="inline-flex items-center gap-1 tabular-nums">
              <MessageSquareText className="size-3" />
              {listing.enquiries}
            </span>
          ) : null}
        </div>
      </div>
    </Link>
  )
}
