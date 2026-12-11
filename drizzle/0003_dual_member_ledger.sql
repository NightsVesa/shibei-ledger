CREATE TABLE IF NOT EXISTS "members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"seed_key" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "members_name_not_blank" CHECK (btrim("members"."name") <> '')
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "members_active_idx" ON "members" USING btree ("archived_at","sort_order");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "members_seed_key_unique" ON "members" USING btree ("seed_key") WHERE "members"."seed_key" is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "members_active_name_unique" ON "members" USING btree ("name") WHERE "members"."archived_at" is null;
--> statement-breakpoint
INSERT INTO "members" ("seed_key", "name", "sort_order")
VALUES ('member.primary', '我', 10), ('member.partner', 'TA', 20)
ON CONFLICT ("seed_key") WHERE "seed_key" IS NOT NULL DO NOTHING;
--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "owner_kind" text DEFAULT 'unassigned' NOT NULL
  CONSTRAINT "accounts_owner_kind_valid" CHECK ("owner_kind" IN ('unassigned', 'member', 'shared'));
--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "member_id" uuid
  CONSTRAINT "accounts_member_id_members_id_fk" REFERENCES "members" ("id") ON DELETE SET NULL
  CONSTRAINT "accounts_owner_member_match" CHECK (("owner_kind" = 'member') = ("member_id" IS NOT NULL));
--> statement-breakpoint
ALTER TABLE "categories" ADD COLUMN IF NOT EXISTS "default_shared" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
-- 仅在首次加列时回填。此后 NULL 表示共同，重跑不能改写。
DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'recurring_rules'::regclass AND attname = 'member_id' AND NOT attisdropped
  ) THEN
    ALTER TABLE "recurring_rules" ADD COLUMN "member_id" uuid
      CONSTRAINT "recurring_rules_member_id_members_id_fk" REFERENCES "members" ("id") ON DELETE RESTRICT;
    UPDATE "recurring_rules"
    SET "member_id" = (SELECT id FROM members WHERE seed_key = 'member.primary' LIMIT 1)
    WHERE "member_id" IS NULL;
  END IF;
END;
$migration$;
--> statement-breakpoint
-- 仅在首次加列时回填。此后 NULL 表示共同，重跑不能改写。
DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'transactions'::regclass AND attname = 'member_id' AND NOT attisdropped
  ) THEN
    ALTER TABLE "transactions" ADD COLUMN "member_id" uuid
      CONSTRAINT "transactions_member_id_members_id_fk" REFERENCES "members" ("id") ON DELETE RESTRICT;
    UPDATE "transactions"
    SET "member_id" = (SELECT id FROM members WHERE seed_key = 'member.primary' LIMIT 1)
    WHERE "member_id" IS NULL;
  END IF;
END;
$migration$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "txn_member_occurred_idx" ON "transactions" USING btree ("member_id","occurred_on");
