/**
 * Client-safe vocabulary for broker listings: labels, option lists and small
 * formatters. No Prisma client import, so both server pages and client forms
 * can use it. The string unions mirror the Prisma enums one-for-one.
 */

export const TRANSACTIONS = ["SALE", "RENT", "LEASE"] as const
export type Transaction = (typeof TRANSACTIONS)[number]

export const LISTING_STATUSES = ["DRAFT", "ACTIVE", "UNDER_OFFER", "SOLD", "RENTED", "ARCHIVED"] as const
export type ListingStatusValue = (typeof LISTING_STATUSES)[number]

export const PROPERTY_TYPES = [
  "APARTMENT",
  "INDEPENDENT_HOUSE",
  "VILLA",
  "BUNGALOW",
  "PLOT",
  "SHOP",
  "OFFICE",
  "WAREHOUSE",
  "AGRICULTURAL_LAND",
  "PG_HOSTEL",
] as const
export type PropertyTypeValue = (typeof PROPERTY_TYPES)[number]

export const FURNISHINGS = ["UNFURNISHED", "SEMI_FURNISHED", "FULLY_FURNISHED"] as const
export type FurnishingValue = (typeof FURNISHINGS)[number]

export const TRANSACTION_LABEL: Record<Transaction, string> = {
  SALE: "For sale",
  RENT: "For rent",
  LEASE: "For lease",
}

export const STATUS_LABEL: Record<ListingStatusValue, string> = {
  DRAFT: "Draft",
  ACTIVE: "Active",
  UNDER_OFFER: "Under offer",
  SOLD: "Sold",
  RENTED: "Rented",
  ARCHIVED: "Archived",
}

export const PROPERTY_TYPE_LABEL: Record<PropertyTypeValue, string> = {
  APARTMENT: "Apartment",
  INDEPENDENT_HOUSE: "Independent house",
  VILLA: "Villa",
  BUNGALOW: "Bungalow",
  PLOT: "Plot / land",
  SHOP: "Shop / showroom",
  OFFICE: "Office space",
  WAREHOUSE: "Warehouse / godown",
  AGRICULTURAL_LAND: "Agricultural land",
  PG_HOSTEL: "PG / hostel",
}

export const FURNISHING_LABEL: Record<FurnishingValue, string> = {
  UNFURNISHED: "Unfurnished",
  SEMI_FURNISHED: "Semi-furnished",
  FULLY_FURNISHED: "Fully furnished",
}

/** Types where a bedroom count is meaningless; forms hide the BHK field. */
export const NON_RESIDENTIAL: ReadonlySet<PropertyTypeValue> = new Set([
  "PLOT",
  "SHOP",
  "OFFICE",
  "WAREHOUSE",
  "AGRICULTURAL_LAND",
])

export const COMMON_AMENITIES = [
  "Parking",
  "Lift",
  "Power backup",
  "Security",
  "CCTV",
  "Gym",
  "Swimming pool",
  "Clubhouse",
  "Garden",
  "Children's play area",
  "Gas pipeline",
  "Water 24x7",
  "Gated society",
  "Vastu compliant",
  "Corner property",
  "Pet friendly",
] as const

/** Statuses that still count as stock a broker can show. */
export const OPEN_STATUSES: ReadonlySet<ListingStatusValue> = new Set(["ACTIVE", "UNDER_OFFER"])

/** "₹85 L", "₹1.2 Cr", or "₹25,000/mo" for rentals. */
export function formatListingPrice(price: number | null | undefined, transaction: Transaction): string {
  if (price == null) return "Price on request"
  const short =
    price >= 1_00_00_000
      ? `₹${(price / 1_00_00_000).toFixed(2).replace(/\.?0+$/, "")} Cr`
      : price >= 1_00_000
        ? `₹${(price / 1_00_000).toFixed(2).replace(/\.?0+$/, "")} L`
        : `₹${Math.round(price).toLocaleString("en-IN")}`
  return transaction === "SALE" ? short : `${short}/mo`
}

/** "3 BHK Apartment" / "Plot / land" — the noun phrase a buyer scans for. */
export function listingHeadline(l: { bhk: number | null; propertyType: PropertyTypeValue }): string {
  const type = PROPERTY_TYPE_LABEL[l.propertyType]
  return l.bhk && !NON_RESIDENTIAL.has(l.propertyType) ? `${l.bhk} BHK ${type}` : type
}
