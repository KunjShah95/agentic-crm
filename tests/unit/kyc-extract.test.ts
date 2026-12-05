import { describe, it, expect } from "vitest"
import { extractKyc, kycChecklist, missingRequiredKyc } from "@/modules/kyc/extract"
import { MAX_KYC_FILE_BYTES, extractTextFromFile, isSupportedKycFile } from "@/modules/kyc/parse"

describe("extractKyc", () => {
  it("pulls PAN, Aadhaar last-4, IFSC, account last-4, bank, email and phone", () => {
    const text = `
      Permanent Account Number: ABCDE1234F
      Aadhaar: 1234 5678 9012
      Bank: HDFC Bank
      Account No: 001234567890
      IFSC: HDFC0001234
      Email: Ravi.Patel@Example.com
      Mobile: +91 98123 45678
    `
    const k = extractKyc(text)
    expect(k.pan?.value).toBe("ABCDE1234F")
    expect(k.aadhaarLast4?.value).toBe("9012")
    expect(k.ifsc?.value).toBe("HDFC0001234")
    expect(k.bankAccountLast4?.value).toBe("7890")
    expect(k.bankName?.value).toBe("HDFC Bank")
    expect(k.email?.value).toBe("ravi.patel@example.com")
    expect(k.phone?.value).toBe("9812345678")
  })

  it("never stores a full Aadhaar or account number", () => {
    const k = extractKyc("Aadhaar 1234 5678 9012 account no 001234567890")
    expect(JSON.stringify(k)).not.toContain("123456789012")
    expect(k.aadhaarLast4?.value).toBe("9012")
    expect(k.bankAccountLast4?.value).toBe("7890")
  })

  it("returns nothing for text with no identifiers", () => {
    expect(extractKyc("Just a site visit note, no documents.")).toEqual({})
  })

  it("ignores bare digit runs that are not labelled as an account", () => {
    const k = extractKyc("Booking 123456789012 confirmed")
    expect(k.bankAccountLast4).toBeUndefined()
  })

  it("reports the agreed value when a number is printed twice", () => {
    const k = extractKyc("PAN: ABCDE1234F appears here again ABCDE1234F")
    expect(k.pan).toEqual({ value: "ABCDE1234F", sightings: 2 })
  })
})

describe("kycChecklist", () => {
  it("flags required fields that are missing", () => {
    expect(missingRequiredKyc({ pan: "ABCDE1234F" })).toEqual(["aadhaarLast4", "bankAccountLast4"])
    const rows = kycChecklist({ pan: "ABCDE1234F", aadhaarLast4: "9012", bankAccountLast4: "7890" })
    expect(rows.filter((r) => r.required && !r.present)).toEqual([])
  })

  it("treats blank strings as missing", () => {
    expect(missingRequiredKyc({ pan: "  ", aadhaarLast4: "9012", bankAccountLast4: "7890" })).toEqual(["pan"])
  })
})

describe("KYC file parsing", () => {
  it("accepts text, PDF and DOCX and rejects images", () => {
    expect(isSupportedKycFile({ name: "pan.pdf" })).toBe(true)
    expect(isSupportedKycFile({ name: "bank.docx" })).toBe(true)
    expect(isSupportedKycFile({ name: "notes.txt", type: "text/plain" })).toBe(true)
    expect(isSupportedKycFile({ name: "aadhaar.jpg", type: "image/jpeg" })).toBe(false)
  })

  it("rejects oversized files before parsing", async () => {
    const bytes = Buffer.alloc(MAX_KYC_FILE_BYTES + 1, "a")
    await expect(extractTextFromFile({ name: "big.txt", type: "text/plain", bytes })).rejects.toThrow(/too large/)
  })

  it("reads plain text files", async () => {
    const text = await extractTextFromFile({ name: "kyc.txt", type: "text/plain", bytes: Buffer.from("PAN ABCDE1234F") })
    expect(text).toContain("ABCDE1234F")
  })
})
