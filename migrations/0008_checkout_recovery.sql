-- Checkout recovery (owner request): the funnel showed buy clicks without
-- orders, so each checkout row now carries its own expiry, the buyer's
-- explicit reminder consent and the one-reminder state. Abandonment is read
-- from the record itself, never guessed from aggregate counters.
ALTER TABLE shipsite_pay_orders ADD COLUMN expires_at INTEGER;
ALTER TABLE shipsite_pay_orders ADD COLUMN reminder_consent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shipsite_pay_orders ADD COLUMN reminder_email TEXT;
ALTER TABLE shipsite_pay_orders ADD COLUMN abandoned_at INTEGER;
ALTER TABLE shipsite_pay_orders ADD COLUMN reminder_sent_at INTEGER;
CREATE INDEX IF NOT EXISTS idx_pay_orders_pending_expiry
  ON shipsite_pay_orders (status, expires_at);
CREATE INDEX IF NOT EXISTS idx_pay_orders_reminder
  ON shipsite_pay_orders (reminder_consent, reminder_sent_at);
