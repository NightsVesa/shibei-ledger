ALTER TABLE "members" DROP CONSTRAINT IF EXISTS "members_theme_valid";
--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_theme_valid" CHECK ("theme" ~ '^[a-z0-9][a-z0-9-]{0,47}$');
