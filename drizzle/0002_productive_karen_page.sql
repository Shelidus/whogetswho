CREATE TYPE "public"."otp_delivery_status" AS ENUM('pending', 'sent', 'failed');--> statement-breakpoint
ALTER TABLE "assignments" DROP CONSTRAINT "assignments_giver_id_participants_id_fk";
--> statement-breakpoint
ALTER TABLE "assignments" DROP CONSTRAINT "assignments_receiver_id_participants_id_fk";
--> statement-breakpoint
ALTER TABLE "exclusions" DROP CONSTRAINT "exclusions_giver_id_participants_id_fk";
--> statement-breakpoint
ALTER TABLE "exclusions" DROP CONSTRAINT "exclusions_excluded_receiver_id_participants_id_fk";
--> statement-breakpoint
ALTER TABLE "otp_challenges" ADD COLUMN "delivery_status" "otp_delivery_status" DEFAULT 'sent' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "participants_group_id_id_unique" ON "participants" USING btree ("group_id","id");--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_giver_same_group_fk" FOREIGN KEY ("group_id","giver_id") REFERENCES "public"."participants"("group_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_receiver_same_group_fk" FOREIGN KEY ("group_id","receiver_id") REFERENCES "public"."participants"("group_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exclusions" ADD CONSTRAINT "exclusions_giver_same_group_fk" FOREIGN KEY ("group_id","giver_id") REFERENCES "public"."participants"("group_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exclusions" ADD CONSTRAINT "exclusions_receiver_same_group_fk" FOREIGN KEY ("group_id","excluded_receiver_id") REFERENCES "public"."participants"("group_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint