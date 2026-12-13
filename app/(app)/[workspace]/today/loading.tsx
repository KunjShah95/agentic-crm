export default function Loading() {
  return (
    <div className="space-y-4 p-6" aria-busy="true" aria-label="Loading today's list">
      <div className="h-8 w-40 animate-pulse rounded-md bg-muted" />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="h-16 animate-pulse rounded-md border border-hairline bg-card" />
        ))}
      </div>
      <div className="h-40 animate-pulse rounded-md border border-hairline bg-card" />
    </div>
  )
}
