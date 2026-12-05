/**
 * KYC extraction from document text. Pure and deterministic.
 *
 * The booking wizard stores whatever the salesperson typed into
 * `Contact.kycJson`; nothing ever checked a document against it. These helpers
 * pull the identifiers Indian real-estate KYC actually needs out of OCR'd or
 * pasted text, so the stored record can be sourced from the document itself.
 *
 * No field is ever guessed: a value is returned only when its pattern is
 * present, and Aadhaar/account numbers are deliberately reduced to their last
 * four digits so the database never holds the full identifier.
 */

export type KycField = {
  value: string
  /** How many distinct matches agreed on this value. 1 means a single sighting. */
  sightings: number
}

export type KycExtraction = {
  pan?: KycField
  aadhaarLast4?: KycField
  ifsc?: KycField
  bankAccountLast4?: KycField
  bankName?: KycField
  email?: KycField
  phone?: KycField
}

/** Canonical field order and labels used by the checklist and the UI. */
export const KYC_FIELDS = [
  { key: "pan", label: "PAN", required: true },
  { key: "aadhaarLast4", label: "Aadhaar (last 4)", required: true },
  { key: "bankAccountLast4", label: "Bank account (last 4)", required: true },
  { key: "ifsc", label: "IFSC", required: false },
  { key: "bankName", label: "Bank name", required: false },
] as const

export type KycFieldKey = (typeof KYC_FIELDS)[number]["key"]

const PAN_RE = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g
const AADHAAR_RE = /\b(\d{4})\s?(\d{4})\s?(\d{4})\b/g
const IFSC_RE = /\b[A-Z]{4}0[A-Z0-9]{6}\b/g
// Account numbers are only matched next to a label; a bare 9-18 digit run is
// more often a phone number, a booking id or an amount.
const ACCOUNT_RE = /(?:a\/c|account)\s*(?:no\.?|number)?\s*[:\-]?\s*(\d{9,18})/gi
const BANK_RE = /\b((?:[A-Z][A-Za-z&.]+\s+){1,4}Bank)\b/g
const EMAIL_RE = /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g
const PHONE_RE = /(?:\+91[\s-]?)?\b([6-9]\d{4}[\s-]?\d{5})\b/g

/** Most frequent value wins; ties go to the first seen. */
function tally<K extends string>(values: K[]): KycField | undefined {
  if (!values.length) return undefined
  const counts = new Map<K, number>()
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1)
  let best: K | undefined
  let bestCount = 0
  for (const [v, n] of counts) {
    if (n > bestCount) {
      best = v
      bestCount = n
    }
  }
  return best === undefined ? undefined : { value: best, sightings: bestCount }
}

function all(re: RegExp, text: string): string[] {
  return [...text.matchAll(re)].map((m) => m[0])
}

export function extractKyc(text: string): KycExtraction {
  const out: KycExtraction = {}

  const pan = tally(all(PAN_RE, text))
  if (pan) out.pan = pan

  // Grouped 12-digit numbers are Aadhaar-shaped; keep only the last four.
  const aadhaar = tally(
    [...text.matchAll(AADHAAR_RE)].map((m) => m[3]),
  )
  if (aadhaar) out.aadhaarLast4 = aadhaar

  const ifsc = tally(all(IFSC_RE, text))
  if (ifsc) out.ifsc = ifsc

  const account = tally(
    [...text.matchAll(ACCOUNT_RE)].map((m) => m[1].slice(-4)),
  )
  if (account) out.bankAccountLast4 = account

  const bank = tally(all(BANK_RE, text).map((b) => b.trim()))
  if (bank) out.bankName = bank

  const email = tally(all(EMAIL_RE, text).map((e) => e.toLowerCase()))
  if (email) out.email = email

  const phone = tally([...text.matchAll(PHONE_RE)].map((m) => m[1].replace(/\D/g, "")))
  if (phone) out.phone = phone

  return out
}

export type KycChecklistRow = { key: KycFieldKey; label: string; required: boolean; present: boolean }

/** What the stored record has and what is still missing. */
export function kycChecklist(kyc: Record<string, unknown> | null | undefined): KycChecklistRow[] {
  const record = kyc ?? {}
  return KYC_FIELDS.map((f) => ({
    key: f.key,
    label: f.label,
    required: f.required,
    present: typeof record[f.key] === "string" ? Boolean((record[f.key] as string).trim()) : record[f.key] != null,
  }))
}

export function missingRequiredKyc(kyc: Record<string, unknown> | null | undefined): KycFieldKey[] {
  return kycChecklist(kyc)
    .filter((r) => r.required && !r.present)
    .map((r) => r.key)
}
