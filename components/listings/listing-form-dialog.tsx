"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Check, LoaderCircle, Pencil, Plus } from "lucide-react"

import { createListingAction, updateListingAction } from "@/modules/listings/actions"
import {
  COMMON_AMENITIES,
  FURNISHINGS,
  FURNISHING_LABEL,
  LISTING_STATUSES,
  NON_RESIDENTIAL,
  PROPERTY_TYPES,
  PROPERTY_TYPE_LABEL,
  STATUS_LABEL,
  TRANSACTIONS,
  TRANSACTION_LABEL,
  type PropertyTypeValue,
  type Transaction,
} from "@/modules/listings/constants"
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
import { NativeSelect } from "./native-select"
import { cn } from "@/lib/utils"

export type ListingFormValues = {
  id: string
  title: string
  transaction: Transaction
  propertyType: PropertyTypeValue
  status: string
  bhk: number | null
  bathrooms: number | null
  areaSqft: number | null
  price: number | null
  deposit: number | null
  maintenance: number | null
  negotiable: boolean
  furnishing: string | null
  floorNo: number | null
  totalFloors: number | null
  facing: string | null
  ageYears: number | null
  locality: string | null
  city: string
  address: string | null
  description: string | null
  amenities: string[]
  photos: string[]
  videoUrl: string | null
  ownerName: string | null
  ownerPhone: string | null
  ownerEmail: string | null
  commissionPct: number | null
  published: boolean
  featured: boolean
  assignedToId: string | null
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-3 border-t border-hairline pt-4 first:border-t-0 first:pt-0">
      <legend className="sr-only">{title}</legend>
      <div className="flex items-baseline gap-2">
        <p className="label-caps text-foreground">{title}</p>
        {hint ? <p className="text-[12px] text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </fieldset>
  )
}

const v = (n: number | null | undefined) => (n == null ? "" : String(n))

export function ListingFormDialog({
  workspaceId,
  members,
  listing,
  defaultCity = "Ahmedabad",
  trigger,
}: {
  workspaceId: string
  members: { id: string; name: string }[]
  listing?: ListingFormValues
  defaultCity?: string
  trigger?: React.ReactElement
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [pending, start] = useTransition()
  const [transaction, setTransaction] = useState<Transaction>(listing?.transaction ?? "SALE")
  const [propertyType, setPropertyType] = useState<PropertyTypeValue>(listing?.propertyType ?? "APARTMENT")
  const [amenities, setAmenities] = useState<string[]>(listing?.amenities ?? [])

  const residential = !NON_RESIDENTIAL.has(propertyType)
  const isSale = transaction === "SALE"

  function toggleAmenity(a: string) {
    setAmenities((cur) => (cur.includes(a) ? cur.filter((x) => x !== a) : [...cur, a]))
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    const values: Record<string, unknown> = Object.fromEntries(fd.entries())
    values.amenities = amenities
    values.negotiable = fd.get("negotiable") === "on"
    values.published = fd.get("published") === "on"
    values.featured = fd.get("featured") === "on"
    if (!residential) values.bhk = ""
    if (isSale) {
      values.deposit = ""
    }
    start(async () => {
      const res = listing
        ? await updateListingAction(workspaceId, listing.id, values)
        : await createListingAction(workspaceId, values)
      if (res.error) {
        toast.error(res.error.message)
        return
      }
      toast.success(listing ? "Listing updated" : "Listing added")
      setOpen(false)
      if (!listing) setAmenities([])
      router.refresh()
    })
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          trigger ?? (
            <Button size="sm">
              {listing ? <Pencil data-icon="inline-start" /> : <Plus data-icon="inline-start" />}
              {listing ? "Edit" : "Add property"}
            </Button>
          )
        }
      />
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{listing ? "Edit property" : "Add a property"}</DialogTitle>
          <DialogDescription>
            Only the title is required. Owner details stay private — they never appear on your public page.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={onSubmit} className="flex flex-col gap-5">
          <Section title="Basics">
            {/* Segmented sale/rent switch: the first decision, and it reshapes the price fields. */}
            <div role="radiogroup" aria-label="Listing for" className="grid grid-cols-3 gap-1 rounded-md border border-hairline p-1">
              {TRANSACTIONS.map((t) => (
                <label
                  key={t}
                  className={cn(
                    "cursor-pointer rounded-md py-1.5 text-center text-[13px] font-semibold transition-colors",
                    transaction === t ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted"
                  )}
                >
                  <input
                    type="radio"
                    name="transaction"
                    value={t}
                    checked={transaction === t}
                    onChange={() => setTransaction(t)}
                    className="sr-only"
                  />
                  {TRANSACTION_LABEL[t]}
                </label>
              ))}
            </div>

            <Field>
              <FieldLabel htmlFor="title">Title</FieldLabel>
              <Input
                id="title"
                name="title"
                required
                minLength={3}
                defaultValue={listing?.title}
                placeholder="Spacious 3 BHK near Sindhu Bhavan Road"
              />
            </Field>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Field className="col-span-2">
                <FieldLabel htmlFor="propertyType">Property type</FieldLabel>
                <NativeSelect
                  id="propertyType"
                  name="propertyType"
                  value={propertyType}
                  onChange={(e) => setPropertyType(e.target.value as PropertyTypeValue)}
                >
                  {PROPERTY_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {PROPERTY_TYPE_LABEL[t]}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              {residential ? (
                <>
                  <Field>
                    <FieldLabel htmlFor="bhk">BHK</FieldLabel>
                    <Input id="bhk" name="bhk" type="number" min={0} max={20} inputMode="numeric" defaultValue={v(listing?.bhk)} placeholder="3" />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="bathrooms">Baths</FieldLabel>
                    <Input id="bathrooms" name="bathrooms" type="number" min={0} max={20} inputMode="numeric" defaultValue={v(listing?.bathrooms)} placeholder="2" />
                  </Field>
                </>
              ) : null}
              <Field className={residential ? "col-span-2" : "col-span-2"}>
                <FieldLabel htmlFor="areaSqft">Area (sq ft)</FieldLabel>
                <Input id="areaSqft" name="areaSqft" type="number" min={0} step="any" inputMode="decimal" defaultValue={v(listing?.areaSqft)} placeholder="1650" />
              </Field>
              <Field className="col-span-2">
                <FieldLabel htmlFor="status">Status</FieldLabel>
                <NativeSelect id="status" name="status" defaultValue={listing?.status ?? "ACTIVE"}>
                  {LISTING_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABEL[s]}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            </div>
          </Section>

          <Section title="Price" hint="in ₹ — type the full number, e.g. 8500000">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Field>
                <FieldLabel htmlFor="price">{isSale ? "Expected price" : "Monthly rent"}</FieldLabel>
                <Input id="price" name="price" type="number" min={0} step="any" inputMode="numeric" defaultValue={v(listing?.price)} placeholder={isSale ? "8500000" : "25000"} />
              </Field>
              {!isSale ? (
                <Field>
                  <FieldLabel htmlFor="deposit">Security deposit</FieldLabel>
                  <Input id="deposit" name="deposit" type="number" min={0} step="any" inputMode="numeric" defaultValue={v(listing?.deposit)} placeholder="75000" />
                </Field>
              ) : null}
              <Field>
                <FieldLabel htmlFor="maintenance">Maintenance / mo</FieldLabel>
                <Input id="maintenance" name="maintenance" type="number" min={0} step="any" inputMode="numeric" defaultValue={v(listing?.maintenance)} placeholder="3000" />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-[13px]">
              <input type="checkbox" name="negotiable" defaultChecked={listing?.negotiable ?? true} className="size-4 accent-foreground" />
              Price negotiable
            </label>
          </Section>

          <Section title="Location">
            <div className="grid grid-cols-2 gap-3">
              <Field>
                <FieldLabel htmlFor="locality">Locality</FieldLabel>
                <Input id="locality" name="locality" defaultValue={listing?.locality ?? ""} placeholder="Bopal" />
              </Field>
              <Field>
                <FieldLabel htmlFor="city">City</FieldLabel>
                <Input id="city" name="city" required defaultValue={listing?.city ?? defaultCity} />
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor="address">Address</FieldLabel>
              <Input id="address" name="address" defaultValue={listing?.address ?? ""} placeholder="Society, landmark — internal only" />
            </Field>
          </Section>

          <Section title="Details">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {residential ? (
                <Field className="col-span-2">
                  <FieldLabel htmlFor="furnishing">Furnishing</FieldLabel>
                  <NativeSelect id="furnishing" name="furnishing" defaultValue={listing?.furnishing ?? ""}>
                    <option value="">Not specified</option>
                    {FURNISHINGS.map((f) => (
                      <option key={f} value={f}>
                        {FURNISHING_LABEL[f]}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
              ) : null}
              <Field>
                <FieldLabel htmlFor="floorNo">Floor</FieldLabel>
                <Input id="floorNo" name="floorNo" type="number" min={0} max={200} inputMode="numeric" defaultValue={v(listing?.floorNo)} />
              </Field>
              <Field>
                <FieldLabel htmlFor="totalFloors">of floors</FieldLabel>
                <Input id="totalFloors" name="totalFloors" type="number" min={0} max={200} inputMode="numeric" defaultValue={v(listing?.totalFloors)} />
              </Field>
              <Field>
                <FieldLabel htmlFor="facing">Facing</FieldLabel>
                <Input id="facing" name="facing" defaultValue={listing?.facing ?? ""} placeholder="East" />
              </Field>
              <Field>
                <FieldLabel htmlFor="ageYears">Age (yrs)</FieldLabel>
                <Input id="ageYears" name="ageYears" type="number" min={0} max={200} inputMode="numeric" defaultValue={v(listing?.ageYears)} />
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor="description">Description</FieldLabel>
              <Textarea
                id="description"
                name="description"
                rows={4}
                defaultValue={listing?.description ?? ""}
                placeholder="What makes it worth a visit — view, light, society, connectivity."
              />
            </Field>
            <div>
              <p className="mb-2 text-[13px] font-medium">Amenities</p>
              <div className="flex flex-wrap gap-1.5">
                {COMMON_AMENITIES.map((a) => {
                  const on = amenities.includes(a)
                  return (
                    <button
                      key={a}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggleAmenity(a)}
                      className={cn(
                        "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[12px] transition-colors",
                        on ? "border-foreground bg-foreground text-background" : "border-hairline text-muted-foreground hover:border-foreground hover:text-foreground"
                      )}
                    >
                      {on ? <Check className="size-3" /> : null}
                      {a}
                    </button>
                  )
                })}
              </div>
            </div>
          </Section>

          <Section title="Photos & video" hint="paste image links, one per line">
            <Textarea
              name="photos"
              rows={3}
              defaultValue={listing?.photos.join("\n") ?? ""}
              placeholder={"https://…/living-room.jpg\nhttps://…/kitchen.jpg"}
              className="font-mono text-[12px]" data-mono="url"
            />
            <Field>
              <FieldLabel htmlFor="videoUrl">Video / walkthrough link</FieldLabel>
              <Input id="videoUrl" name="videoUrl" type="url" defaultValue={listing?.videoUrl ?? ""} placeholder="https://youtube.com/…" />
            </Field>
          </Section>

          <Section title="Owner" hint="private to your team">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Field className="col-span-2">
                <FieldLabel htmlFor="ownerName">{isSale ? "Seller" : "Landlord"} name</FieldLabel>
                <Input id="ownerName" name="ownerName" defaultValue={listing?.ownerName ?? ""} />
              </Field>
              <Field className="col-span-2">
                <FieldLabel htmlFor="ownerPhone">Phone</FieldLabel>
                <Input id="ownerPhone" name="ownerPhone" type="tel" inputMode="tel" defaultValue={listing?.ownerPhone ?? ""} />
              </Field>
              <Field className="col-span-2">
                <FieldLabel htmlFor="ownerEmail">Email</FieldLabel>
                <Input id="ownerEmail" name="ownerEmail" type="email" defaultValue={listing?.ownerEmail ?? ""} />
              </Field>
              <Field className="col-span-2">
                <FieldLabel htmlFor="commissionPct">Brokerage %</FieldLabel>
                <Input id="commissionPct" name="commissionPct" type="number" min={0} max={100} step="0.01" inputMode="decimal" defaultValue={v(listing?.commissionPct)} placeholder={isSale ? "1" : "100 = one month"} />
              </Field>
            </div>
          </Section>

          <Section title="Visibility">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="assignedToId">Handled by</FieldLabel>
                <NativeSelect id="assignedToId" name="assignedToId" defaultValue={listing?.assignedToId ?? ""}>
                  <option value="">Me</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <div className="flex flex-col justify-end gap-2 text-[13px]">
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="published" defaultChecked={listing?.published ?? true} className="size-4 accent-foreground" />
                  Show on my public property page
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="featured" defaultChecked={listing?.featured ?? false} className="size-4 accent-foreground" />
                  Feature at the top
                </label>
              </div>
            </div>
          </Section>

          <DialogFooter className="sticky bottom-0">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <LoaderCircle data-icon="inline-start" className="animate-spin" /> : null}
              {listing ? "Save changes" : "Add property"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
