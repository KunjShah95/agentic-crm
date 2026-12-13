"use client"

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react"

import { ACTIVE_WORKSPACE_COOKIE, type AppSession } from "@/lib/auth-types"
import { createClient } from "@/utils/supabase/client"

type SessionUpdate = { activeWorkspaceId?: string | null }

type SessionContextValue = {
  data: AppSession | null
  status: "loading" | "authenticated" | "unauthenticated"
  update: (patch?: SessionUpdate) => Promise<void>
}

const SessionContext = createContext<SessionContextValue | null>(null)

/**
 * Client-side half of the auth shim. It mirrors the small slice of the
 * `next-auth/react` API the app uses (`useSession`, `update`, `signOut`) but
 * reads the session from `/api/auth/session`, which is backed by Supabase Auth.
 */
export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<AppSession | null>(null)
  const [status, setStatus] = useState<SessionContextValue["status"]>("loading")

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/auth/session", { cache: "no-store" })
      const session = (await response.json()) as AppSession | null
      setData(session)
      setStatus(session?.user ? "authenticated" : "unauthenticated")
    } catch {
      setData(null)
      setStatus("unauthenticated")
    }
  }, [])

  // The session fetch is an external-system subscription, so the state writes
  // happen in its promise callbacks rather than synchronously in the effect.
  useEffect(() => {
    let cancelled = false
    void fetch("/api/auth/session", { cache: "no-store" })
      .then((response) => response.json() as Promise<AppSession | null>)
      .then((session) => {
        if (cancelled) return
        setData(session)
        setStatus(session?.user ? "authenticated" : "unauthenticated")
      })
      .catch(() => {
        if (cancelled) return
        setData(null)
        setStatus("unauthenticated")
      })
    return () => {
      cancelled = true
    }
  }, [])

  const update = useCallback(
    async (patch?: SessionUpdate) => {
      if (patch?.activeWorkspaceId) {
        // A UI preference, not a credential: the server only reads it to decide
        // which workspace the session reports as active.
        document.cookie = `${ACTIVE_WORKSPACE_COOKIE}=${patch.activeWorkspaceId}; path=/; max-age=31536000; samesite=lax`
        setData((current) =>
          current ? { ...current, activeWorkspaceId: patch.activeWorkspaceId ?? null } : current
        )
      }
      await refresh()
    },
    [refresh]
  )

  const value = useMemo(() => ({ data, status, update }), [data, status, update])

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext)
  if (!context) throw new Error("useSession must be used within SessionProvider")
  return context
}

export async function signOut(options?: { callbackUrl?: string }) {
  const supabase = createClient()
  await supabase.auth.signOut()
  window.location.href = options?.callbackUrl ?? "/login"
}
