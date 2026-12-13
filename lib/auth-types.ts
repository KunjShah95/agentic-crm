/**
 * Session shapes shared by the server (`lib/auth.ts`) and the client
 * (`lib/auth-client.tsx`). This module deliberately has no server-only imports
 * so client components can import the types and the cookie name.
 */

export type WorkspaceLite = {
  id: string
  slug: string
  name: string
  role: string
}

/**
 * The session shape the app has always consumed (`session.user.id`,
 * `session.workspaces`, `session.activeWorkspaceId`). It is now resolved from a
 * Supabase Auth identity instead of a NextAuth JWT, so call sites stay put.
 */
export type AppSession = {
  user: {
    id: string
    name: string | null
    email: string | null
    image?: string | null
  }
  activeWorkspaceId: string | null
  workspaces: WorkspaceLite[]
}

/** UI preference for the last selected workspace, kept in a plain cookie. */
export const ACTIVE_WORKSPACE_COOKIE = "active_workspace_id"
