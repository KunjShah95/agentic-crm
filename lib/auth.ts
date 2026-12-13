import { cache } from "react"
import { cookies } from "next/headers"

import { db } from "@/lib/db"
import { ACTIVE_WORKSPACE_COOKIE, type AppSession } from "@/lib/auth-types"
import { createClient } from "@/utils/supabase/server"

export type { AppSession, WorkspaceLite } from "@/lib/auth-types"
export { ACTIVE_WORKSPACE_COOKIE } from "@/lib/auth-types"

/** The subset of a Supabase auth user this module needs. */
export type SupabaseAuthUser = {
  id: string
  email?: string | null
  user_metadata?: Record<string, unknown>
}

/**
 * Map a Supabase Auth identity to the app's own `User` row.
 *
 * The app's FK graph (memberships, owned contacts, billing) points at
 * `public.User.id`, so that row stays the identity everything else references.
 * `authUserId` is the bridge. Accounts created before the migration are claimed
 * by email on their first Supabase sign-in; an email already claimed by a
 * different auth identity is refused rather than silently re-pointed.
 */
export async function resolveAppUser(authUser: SupabaseAuthUser) {
  const linked = await db.user.findUnique({ where: { authUserId: authUser.id } })
  if (linked) return linked

  if (!authUser.email) return null

  const metadataName = authUser.user_metadata?.name
  const name = typeof metadataName === "string" && metadataName ? metadataName : undefined

  const byEmail = await db.user.findUnique({ where: { email: authUser.email } })
  if (!byEmail) {
    // A Supabase identity with no app profile yet (e.g. first OAuth sign-in).
    // Create the profile so the session is usable; workspace membership is
    // still required before any tenant data is reachable.
    return db.user.create({
      data: {
        email: authUser.email,
        name: name ?? authUser.email.split("@")[0],
        authUserId: authUser.id,
      },
    })
  }
  if (byEmail.authUserId && byEmail.authUserId !== authUser.id) return null

  return db.user.update({
    where: { id: byEmail.id },
    data: { authUserId: authUser.id, ...(name ? { name } : {}) },
  })
}

/**
 * Drop-in replacement for the NextAuth `auth()` helper.
 *
 * Returns null when there is no valid Supabase session. Wrapped in React
 * `cache` so the auth round-trip and membership queries run once per request
 * even though layouts, pages, and actions all call it.
 */
export const auth = cache(async (): Promise<AppSession | null> => {
  const cookieStore = await cookies()
  const supabase = createClient(cookieStore)

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser()
  if (error || !user) return null

  const appUser = await resolveAppUser(user)
  if (!appUser) return null

  const memberships = await db.workspaceMember.findMany({
    where: { userId: appUser.id },
    orderBy: { createdAt: "asc" },
    include: {
      workspace: { select: { id: true, slug: true, name: true } },
    },
  })

  const workspaces = memberships.map((m) => ({
    id: m.workspaceId,
    slug: m.workspace.slug,
    name: m.workspace.name,
    role: m.role,
  }))

  const requested = cookieStore.get(ACTIVE_WORKSPACE_COOKIE)?.value
  const activeWorkspaceId =
    workspaces.find((w) => w.id === requested)?.id ?? workspaces[0]?.id ?? null

  return {
    user: {
      id: appUser.id,
      name: appUser.name,
      email: appUser.email,
      image: appUser.avatarUrl,
    },
    activeWorkspaceId,
    workspaces,
  }
})
