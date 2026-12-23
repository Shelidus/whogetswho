CREATE TYPE "public"."invite_delivery_status" AS ENUM('sent', 'failed');--> statement-breakpoint
CREATE TABLE "invite_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"participant_id" uuid NOT NULL,
	"status" "invite_delivery_status" NOT NULL,
	"provider" text NOT NULL,
	"provider_message_id" text,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "invite_deliveries" ADD CONSTRAINT "invite_deliveries_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invite_deliveries" ADD CONSTRAINT "invite_deliveries_participant_same_group_fk" FOREIGN KEY ("group_id","participant_id") REFERENCES "public"."participants"("group_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invite_deliveries_group_participant_created_idx" ON "invite_deliveries" USING btree ("group_id","participant_id","created_at");