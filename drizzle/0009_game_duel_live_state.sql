ALTER TABLE "game_duels" ADD COLUMN IF NOT EXISTS "live_state" jsonb;
--> statement-breakpoint
ALTER TABLE "game_duels" DROP CONSTRAINT IF EXISTS "game_duels_mode_valid";
--> statement-breakpoint
ALTER TABLE "game_duels" ADD CONSTRAINT "game_duels_mode_valid" CHECK ("game_duels"."mode" in ('duel-local', 'duel-seed', 'duel-online'));
