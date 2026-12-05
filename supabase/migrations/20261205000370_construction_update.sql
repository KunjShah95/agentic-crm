-- ConstructionUpdate: dated project-progress records with optional evidence.
-- Buyers see only rows explicitly published to them; staff see all.

CREATE TABLE "ConstructionUpdate" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "stage" TEXT,
    "pct" INTEGER,
    "description" TEXT,
    "evidenceUrl" TEXT,
    "publishedToBuyers" BOOLEAN NOT NULL DEFAULT false,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConstructionUpdate_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ConstructionUpdate_workspaceId_projectId_occurredAt_idx" ON "ConstructionUpdate"("workspaceId", "projectId", "occurredAt");
CREATE INDEX "ConstructionUpdate_workspaceId_publishedToBuyers_idx" ON "ConstructionUpdate"("workspaceId", "publishedToBuyers");

ALTER TABLE "ConstructionUpdate" ADD CONSTRAINT "ConstructionUpdate_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ConstructionUpdate" ADD CONSTRAINT "ConstructionUpdate_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
