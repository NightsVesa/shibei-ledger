CREATE TABLE "transaction_refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"transaction_id" uuid NOT NULL,
	"amount_cents" bigint NOT NULL,
	"occurred_on" date NOT NULL,
	"account_id" uuid,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transaction_refunds_amount_positive" CHECK ("transaction_refunds"."amount_cents" > 0)
);
--> statement-breakpoint
ALTER TABLE "transaction_refunds" ADD CONSTRAINT "transaction_refunds_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_refunds" ADD CONSTRAINT "transaction_refunds_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "transaction_refunds_txn_idx" ON "transaction_refunds" USING btree ("transaction_id","occurred_on","created_at");--> statement-breakpoint
CREATE INDEX "transaction_refunds_occurred_idx" ON "transaction_refunds" USING btree ("occurred_on" DESC NULLS LAST,"created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "transaction_refunds_account_idx" ON "transaction_refunds" USING btree ("account_id","occurred_on");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "check_transaction_refund_integrity"() RETURNS trigger AS $$
DECLARE
  parent_kind text;
  parent_amount bigint;
  total_refunded bigint;
BEGIN
  SELECT kind, amount_cents INTO parent_kind, parent_amount
  FROM transactions
  WHERE id = NEW.transaction_id
  FOR UPDATE;

  IF parent_kind IS NULL OR parent_kind <> 'expense' THEN
    RAISE EXCEPTION 'Only expense transactions can be refunded' USING ERRCODE = '23514';
  END IF;

  SELECT coalesce(sum(amount_cents), 0) INTO total_refunded
  FROM transaction_refunds
  WHERE transaction_id = NEW.transaction_id;

  IF total_refunded > parent_amount THEN
    RAISE EXCEPTION 'Total refund amount exceeds transaction amount' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "trg_transaction_refunds_integrity" ON "transaction_refunds";
--> statement-breakpoint
CREATE TRIGGER "trg_transaction_refunds_integrity"
AFTER INSERT OR UPDATE OF "transaction_id", "amount_cents" ON "transaction_refunds"
FOR EACH ROW EXECUTE FUNCTION "check_transaction_refund_integrity"();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "check_transaction_update_with_refunds"() RETURNS trigger AS $$
DECLARE
  total_refunded bigint;
BEGIN
  SELECT coalesce(sum(amount_cents), 0) INTO total_refunded
  FROM transaction_refunds
  WHERE transaction_id = NEW.id;

  IF total_refunded > 0 THEN
    IF NEW.kind <> 'expense' THEN
      RAISE EXCEPTION 'Cannot change kind of a transaction with refunds' USING ERRCODE = '23514';
    END IF;
    IF NEW.amount_cents < total_refunded THEN
      RAISE EXCEPTION 'Transaction amount cannot be less than refunded total' USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "trg_transactions_refund_guard" ON "transactions";
--> statement-breakpoint
CREATE TRIGGER "trg_transactions_refund_guard"
BEFORE UPDATE OF "kind", "amount_cents" ON "transactions"
FOR EACH ROW EXECUTE FUNCTION "check_transaction_update_with_refunds"();
