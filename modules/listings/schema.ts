import { z } from "zod"
import { FURNISHINGS, LISTING_STATUSES, PROPERTY_TYPES, TRANSACTIONS } from "./constants"

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : null))

/** Empty string → null, otherwise a finite non-negative number. */
const optNum = (opts: { int?: boolean; max?: number } = {}) =>
  z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? null : typeof v === "string" ? Number(v.replace(/,/g, "")) : v),
    (opts.int ? z.number().int() : z.number()).min(0).max(opts.max ?? 1e12).nullable()
  )

const bool = z.preprocess((v) => v === true || v === "true" || v === "on" || v === "1", z.boolean())

/** One URL per line, or a JS array. Only http(s) so nothing like `javascript:` lands in an <img>. */
const urlList = (max: number) =>
  z.preprocess(
    (v) =>
      (Array.isArray(v) ? v : String(v ?? "").split(/\r?\n|,(?=\s*https?:)/))
        .map((s) => String(s).trim())
        .filter(Boolean),
    z.array(z.string().url().max(1000).refine((u) => /^https?:\/\//i.test(u), "Must be an http(s) URL")).max(max)
  )

export const listingSchema = z.object({
  title: z.string().trim().min(3, "Give the property a title").max(160),
  transaction: z.enum(TRANSACTIONS).default("SALE"),
  propertyType: z.enum(PROPERTY_TYPES).default("APARTMENT"),
  status: z.enum(LISTING_STATUSES).default("ACTIVE"),
  bhk: optNum({ int: true, max: 20 }),
  bathrooms: optNum({ int: true, max: 20 }),
  areaSqft: optNum({ max: 10_000_000 }),
  price: optNum(),
  deposit: optNum(),
  maintenance: optNum(),
  negotiable: bool.default(true),
  furnishing: z.preprocess((v) => (v === "" || v == null ? null : v), z.enum(FURNISHINGS).nullable()),
  floorNo: optNum({ int: true, max: 200 }),
  totalFloors: optNum({ int: true, max: 200 }),
  facing: optText(40),
  ageYears: optNum({ int: true, max: 200 }),
  locality: optText(120),
  city: z.string().trim().min(1).max(80).default("Ahmedabad"),
  address: optText(500),
  description: optText(5000),
  amenities: z.preprocess(
    (v) => (Array.isArray(v) ? v : String(v ?? "").split(",")).map((s) => String(s).trim()).filter(Boolean),
    z.array(z.string().max(60)).max(40)
  ),
  photos: urlList(20),
  videoUrl: z.preprocess(
    (v) => (v === "" || v == null ? null : v),
    z.string().url().max(1000).refine((u) => /^https?:\/\//i.test(u)).nullable()
  ),
  ownerName: optText(120),
  ownerPhone: optText(30),
  ownerEmail: z.preprocess((v) => (v === "" || v == null ? null : v), z.string().email().max(200).nullable()),
  commissionPct: optNum({ max: 100 }),
  published: bool.default(true),
  featured: bool.default(false),
  assignedToId: z.preprocess((v) => (v === "" || v == null ? null : v), z.string().nullable()),
})

export type ListingInput = z.infer<typeof listingSchema>
