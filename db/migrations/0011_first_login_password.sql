-- 0011: first-login password change flow.
-- Admin invites a user; the invite email carries a one-time random password.
-- The user logs in with it (must_change_password = true), then sets their own.
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false;
