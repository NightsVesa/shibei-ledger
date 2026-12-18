CREATE TABLE IF NOT EXISTS "subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"icon" text DEFAULT 'Repeat' NOT NULL,
	"member_id" uuid,
	"amount_cents" bigint NOT NULL,
	"billing_cycle" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"started_on" date NOT NULL,
	"trial_ends_on" date,
	"cancelled_on" date,
	"remind_days_before" smallint DEFAULT 3,
	"category_id" uuid,
	"account_id" uuid,
	"auto_record" boolean DEFAULT false NOT NULL,
	"recurring_rule_id" uuid,
	"url" text,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscriptions_name_not_blank" CHECK (btrim("subscriptions"."name") <> ''),
	CONSTRAINT "subscriptions_amount_positive" CHECK ("subscriptions"."amount_cents" > 0),
	CONSTRAINT "subscriptions_cycle_valid" CHECK ("subscriptions"."billing_cycle" in ('weekly', 'monthly', 'quarterly', 'semiannual', 'yearly')),
	CONSTRAINT "subscriptions_status_valid" CHECK ("subscriptions"."status" in ('active', 'trial', 'paused', 'cancelled')),
	CONSTRAINT "subscriptions_trial_ends_required" CHECK ("subscriptions"."status" <> 'trial' or "subscriptions"."trial_ends_on" is not null),
	CONSTRAINT "subscriptions_remind_days_range" CHECK ("subscriptions"."remind_days_before" is null or "subscriptions"."remind_days_before" between 0 and 30)
);
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_recurring_rule_id_recurring_rules_id_fk" FOREIGN KEY ("recurring_rule_id") REFERENCES "public"."recurring_rules"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "subscriptions_status_idx" ON "subscriptions" USING btree ("status","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "subscriptions_member_idx" ON "subscriptions" USING btree ("member_id","status");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "subscriptions_recurring_rule_unique" ON "subscriptions" USING btree ("recurring_rule_id") WHERE "subscriptions"."recurring_rule_id" is not null;
