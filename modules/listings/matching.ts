/**
 * Buyer ↔ property matching.
 *
 * Every captured lead carries `Contact.requirementsJson` — written by the lead
 * worker from portal/ad/form payloads, or by hand from the quick-capture form:
 *
 *   { config: "BHK2" | "VILLA" | ..., locality, intent, budgetMin, budgetMax,
 *     transaction?: "SALE" | "RENT" | "LEASE", propertyType?: PropertyType }
 *
 * This module scores one listing against one requirement, 0–100, and says why.
 * Pure and synchronous so it is unit-tested without a database and reused on
 * both sides: "who should I call about this flat?" and "what should I show
 * this buyer?".
 *
 * Scoring is additive with hard gates. A rental shown to a buyer, or a 1 BHK
 * shown to someone who asked for a villa, is worse than no suggestion, so those
 * gate the match out entirely instead of merely costing points.
 */

import type { PropertyTypeValue, Transaction } from "./constants"

export type Requirement = {
  config?: string | null
  locality?: string | null
  intent?: string | null
  budgetMin?: number | null
  budgetMax?: number | null
  transaction?: string | null
  propertyType?: string | null
}

export type MatchableListing = {
  transaction: Transaction
  propertyType: PropertyTypeValue
  bhk: number | null
  price: number | null
  locality: string | null
  city: string
}

export type MatchResult = { score: number; reasons: string[] }

const CONFIG_TO_BHK: Record<string, number> = { BHK1: 1, BHK2: 2, BHK3: 3, BHK4: 4 }

const CONFIG_TO_TYPES: Record<string, PropertyTypeValue[]> = {
  VILLA: ["VILLA", "BUNGALOW", "INDEPENDENT_HOUSE"],
  PLOT: ["PLOT", "AGRICULTURAL_LAND"],
  SHOP: ["SHOP"],
  OFFICE: ["OFFICE"],
}

const RENT_WORDS = /\b(rent|rental|tenant|lease|leasing|pg)\b/i
const BUY_WORDS = /\b(buy|buyer|purchase|invest|investment|resale|sale)\b/i

/** What the lead wants to do, from an explicit field or free-text intent. */
export function requirementTransaction(req: Requirement): Transaction | null {
  const t = String(req.transaction ?? "").toUpperCase()
  if (t === "SALE" || t === "RENT" || t === "LEASE") return t
  const intent = String(req.intent ?? "")
  if (RENT_WORDS.test(intent)) return /lease/i.test(intent) ? "LEASE" : "RENT"
  if (BUY_WORDS.test(intent)) return "SALE"
  return null
}

function norm(s: string | null | undefined): string {
  return String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
}

/** Locality overlap: exact, containment, or a shared significant word. */
function localityMatches(wanted: string, have: string): "exact" | "near" | null {
  const a = norm(wanted)
  const b = norm(have)
  if (!a || !b) return null
  if (a === b) return "exact"
  if (a.includes(b) || b.includes(a)) return "exact"
  const words = new Set(a.split(" ").filter((w) => w.length > 3))
  return b.split(" ").some((w) => words.has(w)) ? "near" : null
}

export function scoreMatch(listing: MatchableListing, req: Requirement): MatchResult | null {
  const reasons: string[] = []
  let score = 0

  // Gate 1: transaction. Rent vs buy is never a near-miss.
  const wantTx = requirementTransaction(req)
  if (wantTx) {
    const ok = wantTx === listing.transaction || (wantTx !== "SALE" && listing.transaction !== "SALE")
    if (!ok) return null
    score += 20
    reasons.push(wantTx === "SALE" ? "Wants to buy" : "Wants to rent")
  } else {
    score += 8
  }

  // Gate 2: configuration / property type.
  const config = String(req.config ?? "").toUpperCase()
  const wantedBhk = CONFIG_TO_BHK[config]
  const wantedTypes = CONFIG_TO_TYPES[config] ?? (req.propertyType ? [req.propertyType as PropertyTypeValue] : null)
  if (wantedTypes) {
    if (!wantedTypes.includes(listing.propertyType)) return null
    score += 25
    reasons.push("Property type fits")
  } else if (wantedBhk) {
    if (listing.bhk == null) {
      score += 5
    } else {
      const diff = Math.abs(listing.bhk - wantedBhk)
      if (diff > 1) return null
      score += diff === 0 ? 25 : 10
      reasons.push(diff === 0 ? `${wantedBhk} BHK as asked` : `${listing.bhk} BHK (asked ${wantedBhk})`)
    }
  } else {
    score += 8
  }

  // Budget: inside the range is full marks; up to 15% over still shows,
  // because a "₹80 L" budget routinely stretches for the right flat.
  const min = req.budgetMin ?? null
  const max = req.budgetMax ?? null
  if (listing.price != null && (min != null || max != null)) {
    const ceiling = max ?? min!
    const floor = min != null && max != null ? min * 0.7 : 0
    if (listing.price > ceiling * 1.15) return null
    if (listing.price <= ceiling && listing.price >= floor) {
      score += 30
      reasons.push("Within budget")
    } else if (listing.price > ceiling) {
      score += 12
      reasons.push("Slightly over budget")
    } else {
      score += 15
      reasons.push("Below budget")
    }
  } else {
    score += 10
  }

  // Locality: a strong signal, but not a gate — leads write "near SG Highway"
  // and portals send city names where a locality belongs.
  if (req.locality) {
    const m =
      localityMatches(req.locality, listing.locality ?? "") ??
      (localityMatches(req.locality, listing.city) ? "near" : null)
    if (m === "exact") {
      score += 25
      reasons.push(`In ${listing.locality ?? listing.city}`)
    } else if (m === "near") {
      score += 12
      reasons.push("Nearby area")
    }
  } else {
    score += 8
  }

  return { score: Math.min(100, score), reasons }
}

/** Requirement → short human summary for cards: "Rent · 2 BHK · ≤ ₹30 K · Bopal". */
export function describeRequirement(req: Requirement | null | undefined): string {
  if (!req) return ""
  const parts: string[] = []
  const tx = requirementTransaction(req)
  if (tx) parts.push(tx === "SALE" ? "Buy" : tx === "RENT" ? "Rent" : "Lease")
  const config = String(req.config ?? "").toUpperCase()
  if (CONFIG_TO_BHK[config]) parts.push(`${CONFIG_TO_BHK[config]} BHK`)
  else if (config) parts.push(config.charAt(0) + config.slice(1).toLowerCase())
  const max = req.budgetMax ?? req.budgetMin
  if (max) {
    parts.push(
      max >= 1e7 ? `≤ ₹${+(max / 1e7).toFixed(2)} Cr` : max >= 1e5 ? `≤ ₹${+(max / 1e5).toFixed(1)} L` : `≤ ₹${Math.round(max / 1000)} K`
    )
  }
  if (req.locality) parts.push(String(req.locality))
  return parts.join(" · ")
}

export function asRequirement(json: unknown): Requirement | null {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null
  return json as Requirement
}
