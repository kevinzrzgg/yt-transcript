-- Paid transcription jobs (videos without captions, Deepgram Nova-3): one row
-- per POST /api/transcribe, polled at GET /api/transcribe/:job_id. Only the
-- video id, title, metered started minutes and the resulting cues are stored;
-- the audio stream passes through the Worker to api.deepgram.com and is never
-- kept. The monthly meter is the sum of started minutes over this table for
-- the account's own window, so a polled job is never counted twice.
CREATE TABLE IF NOT EXISTS transcribe_jobs (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  video_id TEXT NOT NULL,
  title TEXT,
  language TEXT,
  minutes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'queued',
  cues TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_transcribe_jobs_account ON transcribe_jobs (account_id, created_at);
