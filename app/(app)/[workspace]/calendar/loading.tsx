export default function Loading() {
  return (
    <div className="space-y-4 p-6" aria-busy="true" aria-label="Loading calendar">
      <div className="h-8 w-40 animate-pulse rounded-md bg-muted" />
      <div className="grid grid-cols-7 gap-2">
        {Array.from({ length: 14 }, (_, i) => (
          <div key={i} className="h-24 animate-pulse rounded-md border border-hairline bg-card" />
        ))}
      </div>
    </div>
  )
}
