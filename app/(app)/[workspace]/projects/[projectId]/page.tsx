import Link from "next/link"
import { notFound } from "next/navigation"
import { db } from "@/lib/db"
import { listConstructionUpdates, listUnits } from "@/modules/property/queries"
import { InventoryWithDrawer } from "@/components/property/InventoryWithDrawer"
import { ConstructionUpdateDialog } from "@/components/property/construction-update-dialog"
import { PageHeader, Stat } from "@/components/shell/page-header"
import { Building2, Layers, ArrowLeft } from "lucide-react"

export default async function ProjectDetailPage({
  params,
}: {
  params: Promise<{ workspace: string; projectId: string }>
}) {
  const { workspace: slug, projectId } = await params

  const ws = await db.workspace.findUnique({ where: { slug } })
  if (!ws) notFound()

  const project = await db.project.findFirst({
    where: { id: projectId, workspaceId: ws.id },
  })
  if (!project) notFound()

  const units = await listUnits(ws.id, { projectId: project.id })
  const updates = await listConstructionUpdates(ws.id, project.id)
  const avail = units.filter((u) => u.status === "AVAILABLE").length
  const hold = units.filter((u) => u.status === "HOLD").length

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            <Link href={`/${slug}/projects`} className="inline-flex size-7 items-center justify-center rounded-full border bg-card hover:bg-muted">
              <ArrowLeft className="size-3.5" />
            </Link>
            {project.name}
          </span>
        }
        description={`${project.reraNo ?? "RERA TBD"} · ${project.city} · ${units.length} units`}
        stats={
          <>
            <Stat label="Units" value={units.length} sub={`${avail} available · ${hold} hold`} icon={<Layers className="size-3" />} />
            <Stat label="Project" value={<span className="block truncate">{project.name.slice(0, 18)}</span>} sub={project.city} icon={<Building2 className="size-3" />} />
          </>
        }
      />
      {units.length === 0 ? (
        <div className="rounded-md border border-dashed bg-card py-10 text-center text-sm text-muted-foreground">No units yet — import CSV or create manually.</div>
      ) : (
        <InventoryWithDrawer units={units as unknown as never[]} />
      )}

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold">Construction updates</h2>
            <p className="text-xs text-muted-foreground">Progress records; published ones appear in the buyer portal.</p>
          </div>
          <ConstructionUpdateDialog workspaceId={ws.id} projectId={project.id} />
        </div>
        {updates.length === 0 ? (
          <div className="rounded-md border border-dashed bg-card py-8 text-center text-sm text-muted-foreground">No updates recorded yet.</div>
        ) : (
          <div className="space-y-2">
            {updates.map((u) => (
              <div key={u.id} className="rounded-md border bg-card px-3 py-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{u.title}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">{u.occurredAt.toLocaleDateString("en-IN")}</span>
                </div>
                <div className="text-xs text-muted-foreground">
                  {u.stage ? `${u.stage} · ` : ""}{u.pct != null ? `${u.pct}% · ` : ""}
                  {u.publishedToBuyers ? "published to buyers" : "internal only"}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
