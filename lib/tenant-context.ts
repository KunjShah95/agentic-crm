import { AsyncLocalStorage } from "node:async_hooks"

/**
 * Per-request tenant context for the RLS backstop.
 *
 * Postgres row-level security policies read `app.current_tenant_id`, and that
 * GUC must be set on the *same transaction* that runs the query (a session-level
 * SET would survive the connection being handed to another tenant by the
 * pooler). This module carries the tenant through the async call chain so
 * `lib/db.ts` can set the GUC when it opens that transaction, without every
 * query having to pass a workspace id explicitly.
 *
 * It is inert unless `RLS_ENFORCE` is on: nothing reads the store otherwise.
 */

export type TenantContext = {
  workspaceId: string
  /** True inside `withTenantTransaction`, where the GUC is already set. */
  inTransaction: boolean
}

export const TENANT_GUC = "app.current_tenant_id"

const storage = new AsyncLocalStorage<TenantContext>()

export function currentTenant(): TenantContext | null {
  return storage.getStore() ?? null
}

export function currentTenantId(): string | null {
  return storage.getStore()?.workspaceId ?? null
}

/** Run `fn` with a tenant in scope; the store is restored afterwards. */
export function runWithTenant<T>(ctx: TenantContext | string, fn: () => T): T {
  const store = typeof ctx === "string" ? { workspaceId: ctx, inTransaction: false } : ctx
  return storage.run(store, fn)
}

/**
 * Set the tenant for the remainder of the current async execution.
 *
 * Used at the two universal gates (`requireWorkspaceMember`,
 * `resolveViewerScope`) once membership has been proven, so every query after
 * the gate runs with a tenant in scope.
 */
export function enterTenant(workspaceId: string): void {
  storage.enterWith({ workspaceId, inTransaction: false })
}

/** `RLS_ENFORCE=true` turns on the GUC-setting extension in `lib/db.ts`. */
export function isRlsEnforced(): boolean {
  const v = (process.env.RLS_ENFORCE ?? "").trim().toLowerCase()
  return v === "1" || v === "true" || v === "yes"
}
