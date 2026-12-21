-- The funnel event log records when each event happened and the visit it belongs to.
ALTER TABLE shipsite_events ADD COLUMN occurred_at INTEGER;
ALTER TABLE shipsite_events ADD COLUMN sid TEXT;
