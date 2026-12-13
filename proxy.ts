import type { NextRequest } from "next/server"

import { createClient } from "@/utils/supabase/middleware"

/**
 * Refreshes the Supabase session cookie before a request is rendered, so server
 * components never see an expired token. Next 16 renamed `middleware.ts` to
 * `proxy.ts`.
 */
export function proxy(request: NextRequest) {
  return createClient(request)
}

export const config = {
  matcher: [
    // Everything except static assets and image optimisation.
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|map|txt|xml|woff|woff2|ttf|otf)$).*)",
  ],
}
