-- LeadTouch: append-only record of every source touch for a contact.
-- Contact.leadSource remains the first-touch label; these rows are the history
-- (repeat enquiries, inbound WhatsApp, public form) that attribution and
-- channel-partner disputes actually need.

CREATE TABLE "LeadTouch" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "medium" TEXT,
    "campaign" TEXT,
    "meta" JSONB,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeadTouch_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "LeadTouch_workspaceId_contactId_occurredAt_idx" ON "LeadTouch"("workspaceId", "contactId", "occurredAt");
CREATE INDEX "LeadTouch_workspaceId_source_idx" ON "LeadTouch"("workspaceId", "source");

ALTER TABLE "LeadTouch" ADD CONSTRAINT "LeadTouch_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeadTouch" ADD CONSTRAINT "LeadTouch_contactId_fkey"
    FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE CASCADE ON UPDATE CASCADE;
