CREATE TABLE IF NOT EXISTS devices (
  device_id TEXT PRIMARY KEY,
  device_type TEXT,
  model TEXT,
  camera TEXT,
  firmware TEXT,
  status TEXT NOT NULL DEFAULT 'UNKNOWN',
  last_seen_at TEXT,
  info_updated_at TEXT
);

CREATE TABLE IF NOT EXISTS captures (
  capture_id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  captured_at TEXT,
  received_at TEXT NOT NULL,
  image_format TEXT NOT NULL,
  transport TEXT NOT NULL,
  image_key TEXT,
  status TEXT NOT NULL,
  error TEXT,
  FOREIGN KEY (device_id) REFERENCES devices(device_id)
);

CREATE INDEX IF NOT EXISTS idx_captures_pending
ON captures(device_id, status, received_at DESC);

ALTER TABLE fall_events ADD COLUMN capture_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_fall_events_capture_id
ON fall_events(capture_id) WHERE capture_id IS NOT NULL;
