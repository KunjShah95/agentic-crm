import { NextResponse } from "next/server"
import { cronAuthorized } from "@/lib/cron-auth"
import { escalateOverdueFollowUps } from "@/modules/ai/sla"

export const dynamic = "force-dynamic"

/**
 * Escalate overdue follow-up tasks to the workspace owner.
 * Scheduled from the deployment's cron with `Authorization: Bearer $CRON_SECRET`.
 */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  }
  const result = await escalateOverdueFollowUps()
  return NextResponse.json(result)
}
