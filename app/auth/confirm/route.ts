import { NextResponse, type NextRequest } from "next/server"
import { cookies } from "next/headers"

import { createClient } from "@/utils/supabase/server"

/**
 * Email-link landing point (signup confirmation, magic link, recovery).
 * Supabase sends `token_hash` + `type`; verifying the OTP establishes the
 * session cookie.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url)
  const tokenHash = searchParams.get("token_hash")
  const type = searchParams.get("type")
  const next = searchParams.get("next") ?? "/"

  if (tokenHash && type) {
    const supabase = createClient(await cookies())
    const { error } = await supabase.auth.verifyOtp({
      type: type as "email" | "signup" | "invite" | "magiclink" | "recovery" | "email_change",
      token_hash: tokenHash,
    })
    if (!error) {
      return NextResponse.redirect(`${origin}${next.startsWith("/") ? next : "/"}`)
    }
  }

  return NextResponse.redirect(`${origin}/login?error=auth`)
}
