import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { cronAuthorized } from "@/lib/cron-auth"

export const dynamic = "force-dynamic"

/**
 * Release expired soft holds.
 *
 * `holdUnit` stamps `Unit.holdUntil`, but nothing used to act on it: a unit
 * stayed HOLD forever after the window passed, silently removing it from
 * availability. This job flips expired holds back to AVAILABLE.
 *
 * Scheduled from the deployment's cron (Vercel Cron or any scheduler hitting
 * this URL with `Authorization: Bearer $CRON_SECRET`).
 */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  }

  const now = new Date()
  const released = await db.unit.updateMany({
    where: { status: "HOLD", holdUntil: { not: null, lt: now } },
    data: { status: "AVAILABLE", holdUntil: null },
  })

  return NextResponse.json({ released: released.count })
}
