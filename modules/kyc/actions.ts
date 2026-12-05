"use server"

import { db } from "@/lib/db"
import { auth } from "@/lib/auth"
import { PermissionError } from "@/lib/errors"
import { writeAudit } from "@/lib/audit"
import { extractKyc, missingRequiredKyc } from "./extract"
import { extractTextFromFile } from "./parse"

export type KycIngestResult = {
  contactId: string
  extracted: string[]
  conflicts: string[]
  missing: string[]
}

/**
 * Extract KYC identifiers from a document and merge them into the contact.
 *
 * `text` is used when given; otherwise `file` ({name, type, base64}) is parsed
 * (text / PDF / DOCX). Merge rules: a field is filled when empty; when the
 * document disagrees with what is stored, the stored value is kept and the
 * disagreement is reported, so a bad OCR read can never silently overwrite a
 * salesperson's verified entry. Every extraction is audited and logged.
 */
export async function ingestKycDocument(input: {
  workspaceId: string
  contactId: string
  text?: string
  file?: { name: string; type?: string; base64: string }
  fileName?: string
}): Promise<KycIngestResult> {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) throw new PermissionError("You must be signed in.")
  const { requireWorkspaceMember } = await import("@/lib/permissions")
  await requireWorkspaceMember(input.workspaceId, userId)

  const contact = await db.contact.findFirst({
    where: { id: input.contactId, workspaceId: input.workspaceId },
    select: { id: true, kycJson: true },
  })
  if (!contact) throw new PermissionError("That contact is not in this workspace.")

  const text = input.text?.trim()
    ? input.text.trim()
    : input.file
      ? await extractTextFromFile({ name: input.file.name, type: input.file.type, bytes: Buffer.from(input.file.base64, "base64") })
      : ""
  if (!text.trim()) throw new Error("Upload a document or paste its text first.")

  const fileName = input.file?.name ?? input.fileName

  const extracted = extractKyc(text)
  const current = (contact.kycJson as Record<string, unknown> | null) ?? {}
  const next: Record<string, unknown> = { ...current }
  const filled: string[] = []
  const conflicts: string[] = []

  for (const [key, field] of Object.entries(extracted)) {
    if (!field) continue
    const existing = next[key]
    if (existing == null || existing === "") {
      next[key] = field.value
      filled.push(key)
    } else if (String(existing) !== field.value) {
      conflicts.push(key)
    }
  }

  next.extractedAt = new Date().toISOString()
  next.extractedFrom = fileName ?? "pasted-text"

  await db.contact.update({ where: { id: contact.id }, data: { kycJson: next as object } })

  await db.activity.create({
    data: {
      workspaceId: input.workspaceId,
      type: "NOTE",
      contactId: contact.id,
      body:
        `KYC extracted from ${fileName ?? "pasted text"}: ` +
        `${filled.length ? filled.join(", ") : "nothing new"}` +
        `${conflicts.length ? `; conflicts kept as stored: ${conflicts.join(", ")}` : ""}`,
      source: "system",
      createdBy: userId,
    },
  })

  await writeAudit({
    workspaceId: input.workspaceId,
    actorId: userId,
    action: "kyc.extracted",
    entity: "Contact",
    entityId: contact.id,
    meta: { filled, conflicts, source: fileName ?? "pasted-text" },
  })

  return { contactId: contact.id, extracted: filled, conflicts, missing: missingRequiredKyc(next) }
}
