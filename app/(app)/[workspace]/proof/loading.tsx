export default function Loading() {
  return (
    <div className="space-y-4 p-6" aria-busy="true" aria-label="Loading dossier">
      <div className="h-8 w-72 animate-pulse rounded-md bg-muted" />
      <div className="h-48 animate-pulse rounded-md border border-hairline bg-card" />
    </div>
  )
}
