-- Supabase migration: tenant RLS for the broker-listings additions.
--
-- These models (Listing, LeadSourceConfig) were added after the Prisma RLS
-- migration, so they were never covered by the 31 policies in
-- 20261205000400_rls_policies.sql. Their Prisma migration directory was removed
-- from the working tree; this file restores the DB-level policy for them using
-- the same helper and predicate as the original policy set.
--
-- Inert for the app today: DATABASE_URL connects as `postgres`, which has
-- BYPASSRLS and owns the tables. This is preparation for the gated cutover in
-- scripts/enable-rls.ts, not enforcement.

-- RLS is enabled by scripts/enable-rls.ts at cutover (Supabase projects also
-- ship with RLS on by default). This file only supplies the policies.
DROP POLICY IF EXISTS "Listing_tenant_isolation" ON "Listing";
CREATE POLICY "Listing_tenant_isolation" ON "Listing"
  FOR ALL TO estate360_app
  USING (
    (SELECT private.current_tenant_id()) IS NOT NULL
    AND "workspaceId" = (SELECT private.current_tenant_id())
  )
  WITH CHECK (
    (SELECT private.current_tenant_id()) IS NOT NULL
    AND "workspaceId" = (SELECT private.current_tenant_id())
  );

DROP POLICY IF EXISTS "LeadSourceConfig_tenant_isolation" ON "LeadSourceConfig";
CREATE POLICY "LeadSourceConfig_tenant_isolation" ON "LeadSourceConfig"
  FOR ALL TO estate360_app
  USING (
    (SELECT private.current_tenant_id()) IS NOT NULL
    AND "workspaceId" = (SELECT private.current_tenant_id())
  )
  WITH CHECK (
    (SELECT private.current_tenant_id()) IS NOT NULL
    AND "workspaceId" = (SELECT private.current_tenant_id())
  );

CREATE INDEX IF NOT EXISTS "Listing_workspaceId_rls_idx" ON "Listing"("workspaceId");
CREATE INDEX IF NOT EXISTS "LeadSourceConfig_workspaceId_rls_idx" ON "LeadSourceConfig"("workspaceId");
