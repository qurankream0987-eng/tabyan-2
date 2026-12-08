CREATE TABLE "notification_occasions" (
	"key" varchar(40) PRIMARY KEY NOT NULL,
	"title" varchar(200) NOT NULL,
	"body" text NOT NULL,
	"send_hour" integer NOT NULL,
	"is_active" boolean NOT NULL,
	"override_date" varchar(10),
	"last_sent_on" varchar(10),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "notification_series" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"title" varchar(120) NOT NULL,
	"notification_type" varchar(30) NOT NULL,
	"frequency" varchar(16) DEFAULT 'daily' NOT NULL,
	"send_hour" integer DEFAULT 8 NOT NULL,
	"weekday" integer,
	"audience_type" varchar(20) DEFAULT 'all_users' NOT NULL,
	"on_finish" varchar(10) DEFAULT 'repeat' NOT NULL,
	"is_active" boolean DEFAULT false NOT NULL,
	"next_index" integer DEFAULT 0 NOT NULL,
	"last_sent_at" timestamp,
	"sent_count" integer DEFAULT 0 NOT NULL,
	"created_by" varchar(36),
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "notification_series_items" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"series_id" varchar(36) NOT NULL,
	"position" integer NOT NULL,
	"text" text NOT NULL,
	"source" varchar(200),
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "notification_settings" ADD COLUMN "adhkar_reminders" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "notification_settings" ADD COLUMN "hadith_of_day" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "notification_settings" ADD COLUMN "occasions" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "apple_id" varchar(255);--> statement-breakpoint
ALTER TABLE "notification_series" ADD CONSTRAINT "notification_series_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_series_items" ADD CONSTRAINT "notification_series_items_series_id_notification_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."notification_series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_series_items_series" ON "notification_series_items" USING btree ("series_id","position");--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_apple_id_unique') THEN ALTER TABLE "users" ADD CONSTRAINT "users_apple_id_unique" UNIQUE("apple_id"); END IF; END $$;