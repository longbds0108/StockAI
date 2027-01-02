-- Invitations to a store. A person is asked before they belong to one: until now typing an email address was enough.
-- Only adds. People who are members already stay members.
CREATE TABLE "store_invitations" (
  "id" UUID NOT NULL,
  "store_id" UUID NOT NULL,
  "email" TEXT NOT NULL,
  "role" "Role" NOT NULL,
  "invited_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "accepted_at" TIMESTAMPTZ(6),
  "declined_at" TIMESTAMPTZ(6),
  "revoked_at" TIMESTAMPTZ(6),
  CONSTRAINT "store_invitations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "store_invitations_email_lower" CHECK ("email" = lower("email")),
  CONSTRAINT "store_invitations_never_owner" CHECK ("role" <> 'OWNER'),
  CONSTRAINT "store_invitations_one_end" CHECK (num_nonnulls("accepted_at", "declined_at", "revoked_at") <= 1)
);
CREATE INDEX "store_invitations_email_idx" ON "store_invitations"("email");
CREATE INDEX "store_invitations_store_id_created_at_idx" ON "store_invitations"("store_id", "created_at");
-- one open invitation per store and address: inviting again changes that one
CREATE UNIQUE INDEX "store_invitations_one_open" ON "store_invitations"("store_id", "email") WHERE "accepted_at" IS NULL AND "declined_at" IS NULL AND "revoked_at" IS NULL;
ALTER TABLE "store_invitations"
  ADD CONSTRAINT "store_invitations_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;
