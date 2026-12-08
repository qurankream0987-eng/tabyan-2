-- Additive identity link for Sign in with Apple. Existing rows stay valid:
-- the column is nullable and the unique constraint allows many NULLs.
ALTER TABLE users ADD COLUMN IF NOT EXISTS apple_id varchar(255);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_apple_id_unique') THEN
    ALTER TABLE users ADD CONSTRAINT users_apple_id_unique UNIQUE (apple_id);
  END IF;
END $$;
