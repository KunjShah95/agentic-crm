import { NextResponse } from "next/server"

import { auth } from "@/lib/auth"

export const dynamic = "force-dynamic"

/** Session endpoint for the client shim (`lib/auth-client.tsx`). */
export async function GET() {
  const session = await auth()
  return NextResponse.json(session, {
    headers: { "Cache-Control": "no-store" },
  })
}
