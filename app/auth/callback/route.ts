import { NextResponse, type NextRequest } from "next/server"
import { cookies } from "next/headers"

import { createClient } from "@/utils/supabase/server"

/**
 * OAuth / PKCE landing point. Supabase redirects here with a `code` that is
 * exchanged for a session cookie (Google sign-in, password-recovery links).
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url)
  const code = searchParams.get("code")
  const next = searchParams.get("next") ?? "/"

  if (code) {
    const supabase = createClient(await cookies())
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error) {
      return NextResponse.redirect(`${origin}${next.startsWith("/") ? next : "/"}`)
    }
  }

  return NextResponse.redirect(`${origin}/login?error=auth`)
}
