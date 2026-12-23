ALTER TABLE "groups" ADD COLUMN "draw_round" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_draw_round_positive" CHECK ("groups"."draw_round" >= 1);