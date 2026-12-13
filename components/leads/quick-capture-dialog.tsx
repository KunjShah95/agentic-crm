"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { LoaderCircle, Zap } from "lucide-react"

import { captureLeadAction } from "@/modules/leadIngest/capture-actions"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { NativeSelect } from "@/components/listings/native-select"
import { cn } from "@/lib/utils"

/** Offline + online channels a broker logs by hand. Values are source slugs. */
export const CAPTURE_SOURCES: { value: string; label: string }[] = [
  { value: "walk_in", label: "Walk-in / office visit" },
  { value: "phone_call", label: "Phone call" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "referral", label: "Referral" },
  { value: "99acres", label: "99acres" },
  { value: "magicbricks", label: "MagicBricks" },
  { value: "housing", label: "Housing.com" },
  { value: "nobroker", label: "NoBroker" },
  { value: "olx", label: "OLX" },
  { value: "squareyards", label: "Square Yards" },
  { value: "facebook", label: "Facebook / Instagram" },
  { value: "google", label: "Google Ads" },
  { value: "justdial", label: "JustDial" },
  { value: "website", label: "Website" },
  { value: "hoarding", label: "Hoarding / signboard" },
  { value: "newspaper", label: "Newspaper ad" },
]

const INTENTS = [
  { value: "buy", label: "Buy" },
  { value: "rent", label: "Rent" },
  { value: "sell", label: "Sell" },
  { value: "let_out", label: "Let out" },
  { value: "invest", label: "Invest" },
] as const

const CONFIGS = [
  { value: "", label: "Any" },
  { value: "1bhk", label: "1 BHK" },
  { value: "2bhk", label: "2 BHK" },
  { value: "3bhk", label: "3 BHK" },
  { value: "4bhk", label: "4+ BHK" },
  { value: "villa", label: "Villa / house" },
  { value: "plot", label: "Plot / land" },
  { value: "shop", label: "Shop" },
  { value: "office", label: "Office" },
]

export function QuickCaptureDialog({
  workspaceId,
  listings = [],
  defaultListingId = "",
  defaultIntent = "buy",
  defaultLocality = "",
  trigger,
}: {
  workspaceId: string
  listings?: { id: string; title: string }[]
  defaultListingId?: string
  defaultIntent?: string
  defaultLocality?: string
  trigger?: React.ReactElement
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [pending, start] = useTransition()
  const [intent, setIntent] = useState(defaultIntent)
  const [keepOpen, setKeepOpen] = useState(false)

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const values = { ...Object.fromEntries(new FormData(form).entries()), intent }
    start(async () => {
      const res = await captureLeadAction(workspaceId, values)
      if (res.error) {
        toast.error(res.error.message)
        return
      }
      toast.success(res.data.deduped ? "Already captured — no duplicate created" : "Lead captured · follow-ups scheduled")
      router.refresh()
      if (keepOpen) {
        form.reset()
        ;(form.elements.namedItem("name") as HTMLInputElement | null)?.focus()
      } else {
        setOpen(false)
      }
    })
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          trigger ?? (
            <Button size="sm">
              <Zap data-icon="inline-start" />
              Capture lead
            </Button>
          )
        }
      />
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Capture a lead</DialogTitle>
          <DialogDescription>
            Walk-in, call or referral — it gets scored, assigned to you, and a follow-up plan, same as a portal lead.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div role="radiogroup" aria-label="Looking to" className="flex flex-wrap gap-1">
            {INTENTS.map((i) => (
              <button
                key={i.value}
                type="button"
                role="radio"
                aria-checked={intent === i.value}
                onClick={() => setIntent(i.value)}
                className={cn(
                  "h-7 rounded-full border px-3 text-[12.5px] font-semibold transition-colors",
                  intent === i.value
                    ? "border-foreground bg-foreground text-background"
                    : "border-hairline text-muted-foreground hover:border-foreground hover:text-foreground"
                )}
              >
                {i.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field className="col-span-2">
              <FieldLabel htmlFor="qc-name">Name</FieldLabel>
              <Input id="qc-name" name="name" required autoFocus autoComplete="off" placeholder="Rahul Mehta" />
            </Field>
            <Field>
              <FieldLabel htmlFor="qc-phone">Phone</FieldLabel>
              <Input id="qc-phone" name="phone" type="tel" inputMode="tel" autoComplete="off" placeholder="98250 12345" />
            </Field>
            <Field>
              <FieldLabel htmlFor="qc-source">Source</FieldLabel>
              <NativeSelect id="qc-source" name="source" defaultValue="walk_in">
                {CAPTURE_SOURCES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field className="col-span-2">
              <FieldLabel htmlFor="qc-email">Email (optional)</FieldLabel>
              <Input id="qc-email" name="email" type="email" autoComplete="off" />
            </Field>
            <Field>
              <FieldLabel htmlFor="qc-config">Configuration</FieldLabel>
              <NativeSelect id="qc-config" name="config" defaultValue="">
                {CONFIGS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="qc-budget">Budget</FieldLabel>
              <Input id="qc-budget" name="budget" placeholder={intent === "rent" ? "25000" : "80-90 lakh"} />
            </Field>
            <Field className="col-span-2">
              <FieldLabel htmlFor="qc-locality">Preferred area</FieldLabel>
              <Input id="qc-locality" name="locality" defaultValue={defaultLocality} placeholder="Bopal, South Bopal, Shela" />
            </Field>
            {listings.length ? (
              <Field className="col-span-2">
                <FieldLabel htmlFor="qc-listing">About property</FieldLabel>
                <NativeSelect id="qc-listing" name="listingId" defaultValue={defaultListingId}>
                  <option value="">General enquiry</option>
                  {listings.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.title}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            ) : null}
            <Field className="col-span-2">
              <FieldLabel htmlFor="qc-notes">Notes</FieldLabel>
              <Textarea id="qc-notes" name="notes" rows={2} placeholder="Wants ready possession, near school…" />
            </Field>
          </div>

          <DialogFooter className="items-center sm:justify-between">
            <label className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
              <input type="checkbox" checked={keepOpen} onChange={(e) => setKeepOpen(e.target.checked)} className="size-4 accent-foreground" />
              Add another after this
            </label>
            <Button type="submit" disabled={pending}>
              {pending ? <LoaderCircle data-icon="inline-start" className="animate-spin" /> : null}
              Save lead
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
