CREATE TABLE IF NOT EXISTS line_account_bindings (
  role TEXT PRIMARY KEY CHECK (role IN ('elder', 'family')),
  line_user_id TEXT NOT NULL UNIQUE,
  display_name TEXT,
  bound_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS line_binding_codes (
  code TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('elder', 'family')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  used_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_line_binding_codes_expiry
ON line_binding_codes(expires_at, used_at);
