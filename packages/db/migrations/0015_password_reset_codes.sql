-- Additive: one-time email codes for a forgotten password. No existing table changes.
CREATE TABLE IF NOT EXISTS "password_reset_codes" (
  "id" varchar(36) PRIMARY KEY NOT NULL,
  "user_id" varchar(36) NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "code_hash" varchar(64) NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "expires_at" timestamp NOT NULL,
  "used_at" timestamp,
  "created_at" timestamp DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_password_reset_codes_user"
  ON "password_reset_codes" ("user_id", "created_at");
