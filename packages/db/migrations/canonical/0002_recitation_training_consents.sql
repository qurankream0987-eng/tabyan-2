CREATE TABLE "recitation_training_consents" (
	"student_id" varchar(36) PRIMARY KEY NOT NULL,
	"consented" boolean NOT NULL,
	"policy_version" integer DEFAULT 1 NOT NULL,
	"decided_at" timestamp DEFAULT now() NOT NULL,
	"purged_at" timestamp
);
