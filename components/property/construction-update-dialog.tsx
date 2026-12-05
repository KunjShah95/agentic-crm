"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { createConstructionUpdate } from "@/modules/property/actions"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog"

export function ConstructionUpdateDialog({ workspaceId, projectId }: { workspaceId: string; projectId: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [pending, start] = useTransition()

  function submit(form: FormData) {
    start(async () => {
      try {
        await createConstructionUpdate({
          workspaceId,
          data: {
            projectId,
            title: String(form.get("title") ?? ""),
            stage: String(form.get("stage") ?? ""),
            pct: form.get("pct") ? Number(form.get("pct")) : undefined,
            description: String(form.get("description") ?? ""),
            evidenceUrl: String(form.get("evidenceUrl") ?? ""),
            publishToBuyers: form.get("publishToBuyers") === "on",
          },
        })
        toast.success("Construction update recorded")
        setOpen(false)
        router.refresh()
      } catch (e) {
        toast.error((e as Error).message)
      }
    })
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" variant="outline">Add update</Button>} />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Construction update</DialogTitle>
        </DialogHeader>
        <form action={submit} className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="cu-title">Title</Label>
            <Input id="cu-title" name="title" required placeholder="Slab casting complete — Tower A" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor="cu-stage">Stage</Label>
              <Input id="cu-stage" name="stage" placeholder="SLABS" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cu-pct">Completion %</Label>
              <Input id="cu-pct" name="pct" type="number" min={0} max={100} />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="cu-desc">Description</Label>
            <Textarea id="cu-desc" name="description" placeholder="What changed, and what buyers should expect next" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="cu-evidence">Evidence URL</Label>
            <Input id="cu-evidence" name="evidenceUrl" type="url" placeholder="https://… photo, RERA filing, inspection report" />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="publishToBuyers" className="size-4" />
            Publish to buyers
          </label>
          <DialogFooter>
            <Button type="submit" disabled={pending}>Save update</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
