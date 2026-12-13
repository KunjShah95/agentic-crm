"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Eye, EyeOff, Link2, LoaderCircle, MessageCircle, Trash2, UserPlus } from "lucide-react"

import {
  addBuyerToListingAction,
  deleteListingAction,
  setListingStatusAction,
  togglePublishedAction,
} from "@/modules/listings/actions"
import { LISTING_STATUSES, STATUS_LABEL, type ListingStatusValue } from "@/modules/listings/constants"
import { Button } from "@/components/ui/button"
import { NativeSelect } from "./native-select"

/** wa.me wants digits only; Indian 10-digit numbers get the 91 prefix. */
export function waLink(phone: string | null | undefined, text: string) {
  let digits = String(phone ?? "").replace(/\D/g, "")
  if (digits.length === 10) digits = `91${digits}`
  const base = digits ? `https://wa.me/${digits}` : "https://wa.me/"
  return `${base}?text=${encodeURIComponent(text)}`
}

export function ListingToolbar({
  workspaceId,
  workspaceSlug,
  listingId,
  status,
  published,
  publicUrl,
  shareText,
  canDelete,
}: {
  workspaceId: string
  workspaceSlug: string
  listingId: string
  status: ListingStatusValue
  published: boolean
  publicUrl: string
  shareText: string
  canDelete: boolean
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [current, setCurrent] = useState(status)

  function changeStatus(next: ListingStatusValue) {
    setCurrent(next)
    start(async () => {
      const res = await setListingStatusAction(workspaceId, listingId, next)
      if (res.error) {
        toast.error(res.error.message)
        setCurrent(status)
        return
      }
      toast.success(`Marked ${STATUS_LABEL[next].toLowerCase()}`)
      router.refresh()
    })
  }

  function togglePublish() {
    start(async () => {
      const res = await togglePublishedAction(workspaceId, listingId)
      if (res.error) {
        toast.error(res.error.message)
        return
      }
      toast.success(res.data.published ? "Now visible on your public page" : "Hidden from your public page")
      router.refresh()
    })
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(publicUrl)
      toast.success("Property link copied")
    } catch {
      toast.error("Couldn't copy — long-press the link instead")
    }
  }

  function remove() {
    if (!window.confirm("Delete this property? Enquiries stay in your pipeline, unlinked.")) return
    start(async () => {
      const res = await deleteListingAction(workspaceId, listingId)
      if (res.error) {
        toast.error(res.error.message)
        return
      }
      toast.success("Property deleted")
      router.push(`/${workspaceSlug}/listings`)
    })
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="w-40">
        <NativeSelect
          aria-label="Status"
          value={current}
          disabled={pending}
          onChange={(e) => changeStatus(e.target.value as ListingStatusValue)}
        >
          {LISTING_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </NativeSelect>
      </div>
      <Button size="sm" variant="outline" onClick={togglePublish} disabled={pending}>
        {published ? <EyeOff data-icon="inline-start" /> : <Eye data-icon="inline-start" />}
        {published ? "Unpublish" : "Publish"}
      </Button>
      {published ? (
        <>
          <Button size="sm" variant="outline" onClick={copyLink}>
            <Link2 data-icon="inline-start" />
            Copy link
          </Button>
          <Button
            size="sm"
            variant="outline"
            render={<a href={waLink(null, `${shareText}\n${publicUrl}`)} target="_blank" rel="noopener noreferrer" />}
          >
            <MessageCircle data-icon="inline-start" />
            Share on WhatsApp
          </Button>
        </>
      ) : null}
      {canDelete ? (
        <Button size="sm" variant="ghost" onClick={remove} disabled={pending} aria-label="Delete property">
          {pending ? <LoaderCircle className="animate-spin" /> : <Trash2 />}
        </Button>
      ) : null}
    </div>
  )
}

export function AddBuyerButton({
  workspaceId,
  listingId,
  contactId,
  alreadyInPipeline,
}: {
  workspaceId: string
  listingId: string
  contactId: string
  alreadyInPipeline: boolean
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [done, setDone] = useState(alreadyInPipeline)

  if (done) return <span className="text-[12px] text-muted-foreground">In pipeline</span>

  return (
    <Button
      size="xs"
      variant="outline"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const res = await addBuyerToListingAction(workspaceId, listingId, contactId)
          if (res.error) {
            toast.error(res.error.message)
            return
          }
          setDone(true)
          toast.success(res.data.created ? "Added to pipeline" : "Already in pipeline")
          router.refresh()
        })
      }
    >
      {pending ? <LoaderCircle data-icon="inline-start" className="animate-spin" /> : <UserPlus data-icon="inline-start" />}
      Pipeline
    </Button>
  )
}
