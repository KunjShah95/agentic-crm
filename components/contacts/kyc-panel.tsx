"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { ingestKycDocument } from "@/modules/kyc/actions"
import { kycChecklist } from "@/modules/kyc/extract"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "")
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the file"))
    reader.readAsDataURL(file)
  })
}

export function KycPanel({
  workspaceId,
  contactId,
  kyc,
}: {
  workspaceId: string
  contactId: string
  kyc: Record<string, unknown> | null
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [text, setText] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const rows = kycChecklist(kyc)

  function submit() {
    start(async () => {
      try {
        const payload = file
          ? { file: { name: file.name, type: file.type, base64: await readBase64(file) } }
          : { text }
        const r = await ingestKycDocument({ workspaceId, contactId, ...payload })
        toast.success(
          `KYC updated: ${r.extracted.length} field(s)${r.conflicts.length ? `, ${r.conflicts.length} conflict(s) kept as stored` : ""}`,
        )
        setText("")
        setFile(null)
        router.refresh()
      } catch (e) {
        toast.error((e as Error).message)
      }
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">KYC</CardTitle>
        <CardDescription>Extract PAN, Aadhaar and bank details from a document</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {rows.map((r) => (
            <span
              key={r.key}
              className={
                "rounded-md border px-2 py-0.5 text-xs " +
                (r.present
                  ? "border-status-positive-fg/40 text-status-positive-fg"
                  : r.required
                    ? "border-status-critical-fg/40 text-status-critical-fg"
                    : "text-muted-foreground")
              }
            >
              {r.label}: {r.present ? "on file" : r.required ? "missing" : "optional"}
            </span>
          ))}
        </div>
        <div className="space-y-1">
          <Label htmlFor="kyc-file">Document (PDF, DOCX or text)</Label>
          <Input
            id="kyc-file"
            type="file"
            accept=".pdf,.docx,.txt,.md,.csv,.json,application/pdf,text/plain"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="kyc-text">Or paste the document text</Label>
          <Textarea
            id="kyc-text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Paste the text of the PAN / Aadhaar / bank document"
          />
        </div>
        <Button size="sm" disabled={pending || (!file && !text.trim())} onClick={submit}>
          Extract KYC
        </Button>
      </CardContent>
    </Card>
  )
}
