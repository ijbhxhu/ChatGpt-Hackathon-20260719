CREATE TABLE IF NOT EXISTS fall_events (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  image_key TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  is_fall INTEGER NOT NULL,
  confidence REAL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL,
  detected_at TEXT NOT NULL,
  elder_responded_at TEXT,
  family_notified_at TEXT,
  error TEXT
);

CREATE INDEX IF NOT EXISTS idx_fall_events_detected_at
ON fall_events(detected_at DESC);
