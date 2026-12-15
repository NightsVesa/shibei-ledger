ALTER TABLE "members" ADD COLUMN IF NOT EXISTS "theme" text DEFAULT 'classic' NOT NULL
  CONSTRAINT "members_theme_valid" CHECK ("theme" IN ('classic', 'charcoal', 'linen', 'sage', 'slate', 'blush', 'snow', 'spring', 'sakura', 'starry'));
--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN IF NOT EXISTS "font" text DEFAULT 'pixel' NOT NULL
  CONSTRAINT "members_font_valid" CHECK ("font" IN ('pixel', 'sans', 'serif', 'kaiti', 'mono'));
--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN IF NOT EXISTS "background_image" text
  CONSTRAINT "members_background_image_valid" CHECK ("background_image" IS NULL OR (char_length("background_image") <= 600000 AND "background_image" ~ '^data:image/(webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$'));
--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN IF NOT EXISTS "background_image_updated_at" timestamp with time zone;
