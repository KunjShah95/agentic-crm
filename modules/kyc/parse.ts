/**
 * Turn an uploaded KYC document into text. Kept separate from extraction so
 * the deterministic part (identifiers) can be tested without file I/O.
 *
 * Text, PDF and DOCX are parsed locally with the dependencies the repo already
 * ships. Images have no local OCR: they are rejected with an explicit message
 * rather than silently returning garbage, because a mis-read PAN is worse than
 * no read at all.
 */

export const MAX_KYC_FILE_BYTES = 5 * 1024 * 1024

export type KycFileInput = { name: string; type?: string; bytes: Buffer }

export function isSupportedKycFile(file: { name: string; type?: string }): boolean {
  const name = file.name.toLowerCase()
  const mime = (file.type ?? "").toLowerCase()
  return (
    mime.startsWith("text/") ||
    mime === "application/pdf" ||
    /\.(txt|md|csv|json|pdf|docx)$/.test(name)
  )
}

export async function extractTextFromFile(file: KycFileInput): Promise<string> {
  if (file.bytes.length > MAX_KYC_FILE_BYTES) {
    throw new Error(`File is too large (max ${MAX_KYC_FILE_BYTES / 1024 / 1024} MB).`)
  }
  if (!isSupportedKycFile(file)) {
    throw new Error("Unsupported file type. Upload a text file, PDF or DOCX (images need OCR, which is not configured).")
  }

  const name = file.name.toLowerCase()
  const mime = (file.type ?? "").toLowerCase()

  if (mime === "application/pdf" || name.endsWith(".pdf")) {
    const pdfParse = (await import("pdf-parse")).default
    return (await pdfParse(file.bytes)).text
  }
  if (name.endsWith(".docx") || mime.includes("officedocument.wordprocessing")) {
    const mammoth = await import("mammoth")
    return (await mammoth.extractRawText({ buffer: file.bytes })).value
  }
  return file.bytes.toString("utf8")
}
