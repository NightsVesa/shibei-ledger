CREATE TABLE "game_duels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_slug" text NOT NULL,
	"mode" text DEFAULT 'duel-seed' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"seed" integer NOT NULL,
	"challenger_member_id" uuid NOT NULL,
	"opponent_member_id" uuid NOT NULL,
	"challenger_score" integer,
	"opponent_score" integer,
	"winner_member_id" uuid,
	"is_draw" boolean DEFAULT false NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_duels_slug_valid" CHECK ("game_duels"."game_slug" in ('fruit-merge', 'sheep-stack', 'neon-air-hockey')),
	CONSTRAINT "game_duels_mode_valid" CHECK ("game_duels"."mode" in ('duel-local', 'duel-seed')),
	CONSTRAINT "game_duels_status_valid" CHECK ("game_duels"."status" in ('pending', 'accepted', 'declined', 'cancelled', 'completed', 'expired')),
	CONSTRAINT "game_duels_distinct_members" CHECK ("game_duels"."challenger_member_id" <> "game_duels"."opponent_member_id"),
	CONSTRAINT "game_duels_seed_positive" CHECK ("game_duels"."seed" > 0)
);
--> statement-breakpoint
ALTER TABLE "game_duels" ADD CONSTRAINT "game_duels_challenger_member_id_members_id_fk" FOREIGN KEY ("challenger_member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_duels" ADD CONSTRAINT "game_duels_opponent_member_id_members_id_fk" FOREIGN KEY ("opponent_member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_duels" ADD CONSTRAINT "game_duels_winner_member_id_members_id_fk" FOREIGN KEY ("winner_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_duels_opponent_status_idx" ON "game_duels" USING btree ("opponent_member_id","status","created_at");--> statement-breakpoint
CREATE INDEX "game_duels_created_idx" ON "game_duels" USING btree ("created_at" DESC NULLS LAST);
