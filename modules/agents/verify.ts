/**
 * Verification Engine.
 *
 * The core distinction from the plan, made concrete:
 *
 *   traditional automation: Trigger -> Action -> Finished
 *   this product:           Trigger -> Understand -> Execute -> **Verify**
 *                             -> Recover -> Report
 *
 * A successful API call is not a successful business outcome. `execute` returning
 * 2xx (or a Prisma write not throwing) only means *we issued* the action; it does
 * not mean the intended state actually exists. This module re-checks the real
 * source of truth afterwards and reports a `Verification`, so callers can
 * `Recover` (retry / escalate) instead of silently assuming success.
 *
 * Deliberately **no new table**: verification re-queries existing tenant-scoped
 * data. Keeping it table-free means it works without a migration and cannot
 * itself widen the tenant surface — every recheck carries `workspaceId`.
 */

import { db } from "@/lib/db"

export type VerificationStatus =
  /** Re-queried the source of truth; expected state is present. */
  | "verified"
  /** Re-query ran but expected state is absent/partial — caller should recover. */
  | "unverified"
  /** The recheck itself failed (e.g. DB error); outcome unknown, treat as not verified. */
  | "error"

export type Verification = {
  status: VerificationStatus
  /** Human-readable claim being checked. */
  checked: string
  /** How many of the expected items were confirmed present. */
  matched: number
  /** How many were expected. */
  expected: number
  /** ISO timestamp of when verification ran. */
  at: string
  detail?: string
}

/**
 * Pure assembler — no DB. `matched`/`expected` → status. `matched >= expected`
 * (and `expected > 0`) is `verified`; anything short is `unverified`.
 */
export function verificationOf(checked: string, matched: number, expected: number, detail?: string): Verification {
  const status: VerificationStatus = expected > 0 && matched >= expected ? "verified" : "unverified"
  return { status, checked, matched, expected, at: new Date().toISOString(), ...(detail ? { detail } : {}) }
}

/**
 * Generic verify-by-recheck. Runs `recheck` (must hit the real source of truth,
 * not the value you just wrote) and wraps the result. A throwing recheck is
 * `status: "error"`, never `verified`.
 */
export async function verifyByRecheck(
  checked: string,
  expected: number,
  recheck: () => Promise<number>,
  detail?: string
): Promise<Verification> {
  try {
    const matched = await recheck()
    return verificationOf(checked, matched, expected, detail)
  } catch (err) {
    return {
      status: "error",
      checked,
      matched: 0,
      expected,
      at: new Date().toISOString(),
      detail: err instanceof Error ? err.message : "recheck failed",
    }
  }
}

/**
 * Concrete, tenant-scoped verification: confirm rows actually persisted.
 * Re-reads `db.activity` by id **and** `workspaceId`. Never trusts the ids
 * returned by the write; queries the source of truth.
 */
export async function verifyActivityIds(workspaceId: string, ids: string[], checked = "activity rows persisted"): Promise<Verification> {
  const wanted = ids.filter(Boolean)
  return verifyByRecheck(checked, wanted.length, async () => {
    if (wanted.length === 0) return 0
    const rows = await db.activity.findMany({
      where: { workspaceId, id: { in: wanted } },
      select: { id: true },
    })
    return rows.length
  })
}
