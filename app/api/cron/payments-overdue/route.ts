import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { cronAuthorized } from "@/lib/cron-auth"

export const dynamic = "force-dynamic"

/**
 * Persist OVERDUE status for unpaid milestones past their due date.
 *
 * Reports used to derive OVERDUE at read time while nothing wrote it back, so
 * every consumer had to re-implement the same rule and `Payment.status` never
 * reflected reality. This job is the single writer; read paths can now trust
 * the stored status (and still promote DUE rows defensively).
 */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  }

  const now = new Date()
  const marked = await db.payment.updateMany({
    where: { status: "DUE", dueDate: { not: null, lt: now } },
    data: { status: "OVERDUE" },
  })

  return NextResponse.json({ markedOverdue: marked.count })
}
