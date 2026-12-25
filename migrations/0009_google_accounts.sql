-- Accounts sign in with Google. google_sub is Google's permanent user ID; email can change, so it is not the key.
-- Accounts from the old password form stay unlinked (NULL) until their owner signs in with the same Google email.
-- password_hash is no longer read. It stays because it is NOT NULL and an older Worker still selects it.
ALTER TABLE users ADD COLUMN google_sub TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users (google_sub);
-- 1 if Google itself runs the mailbox (Gmail or Workspace), as of the last sign-in. Needed for team access.
ALTER TABLE users ADD COLUMN email_trusted INTEGER NOT NULL DEFAULT 0;
-- The Google ID that opened the session. Password sessions have none, so they can never match an account.
ALTER TABLE sessions ADD COLUMN google_sub TEXT;
