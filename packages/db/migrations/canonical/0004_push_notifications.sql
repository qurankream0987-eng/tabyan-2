CREATE TABLE "push_devices" (
	"token" varchar(512) PRIMARY KEY NOT NULL,
	"user_id" varchar(36) NOT NULL,
	"platform" varchar(10) NOT NULL,
	"session_hash" varchar(64),
	"last_error" varchar(120),
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "admin_notifications_sent" ADD COLUMN "audience_user_ids" jsonb;--> statement-breakpoint
ALTER TABLE "admin_notifications_sent" ADD COLUMN "dispatched_at" timestamp;--> statement-breakpoint
ALTER TABLE "admin_notifications_sent" ADD COLUMN "recipients_count" integer;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "push_state" varchar(12);--> statement-breakpoint
ALTER TABLE "push_devices" ADD CONSTRAINT "push_devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_push_devices_user" ON "push_devices" USING btree ("user_id");--> statement-breakpoint
UPDATE "notifications" SET "push_state" = 'skipped' WHERE "push_state" IS NULL;--> statement-breakpoint
UPDATE "admin_notifications_sent" SET "dispatched_at" = COALESCE("sent_at", now()) WHERE "dispatched_at" IS NULL;
