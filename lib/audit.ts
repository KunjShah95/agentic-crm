import { db } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"

/**
 * Append-only audit trail.
 *
 * Consequential actions (sharing or revoking a buyer link, assigning a
 * commission, changing membership, flipping inventory status) get a row here so
 * "who did this and when" is answerable after the fact. The table has no update
 * or delete path in the application by design.
 */
export type AuditEntry = {
  workspaceId: string
  actorId?: string | null
  /** Dotted verb, e.g. `buyer_access.revoked`. */
  action: string
  /** Model or domain object the action touched. */
  entity: string
  entityId?: string | null
  meta?: Record<string, unknown>
}

type DbClient = typeof db | Parameters<Parameters<typeof db.$transaction>[0]>[0]

export async function writeAudit(entry: AuditEntry, client: DbClient = db): Promise<void> {
  await client.auditLog.create({
    data: {
      workspaceId: entry.workspaceId,
      actorId: entry.actorId ?? null,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      meta: (entry.meta ?? undefined) as Prisma.InputJsonValue | undefined,
    },
  })
}
