-- Per-user Slow Signal Mode, separate from the platform-wide market settings.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS slow_signal_active boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS slow_signal_applied_at timestamptz,
  ADD COLUMN IF NOT EXISTS slow_signal_admin_id integer;
