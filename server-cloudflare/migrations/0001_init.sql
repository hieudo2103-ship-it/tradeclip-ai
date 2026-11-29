-- TradeClip licence + customer schema (D1 / SQLite).
-- Same schema as ../server/src/db.js (Node + SQLite version).
-- Applied with: wrangler d1 migrations apply tradeclip-licence --local
--             wrangler d1 migrations apply tradeclip-licence --remote
-- Scope: key + customer management ONLY. No videos, uploads, or BYOK keys.
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, phone TEXT, zalo TEXT, facebook TEXT,
  email TEXT, notes TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE, customer_id INTEGER NOT NULL REFERENCES customers(id),
  package TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'unactivated',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT, videos_used INTEGER NOT NULL DEFAULT 0,
  videos_limit INTEGER NOT NULL, transfers_used INTEGER NOT NULL DEFAULT 0,
  replaced_by INTEGER REFERENCES keys(id), notes TEXT
);
CREATE TABLE IF NOT EXISTS machines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key_id INTEGER NOT NULL REFERENCES keys(id),
  hardware_id TEXT NOT NULL, label TEXT,
  activated_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_check_at TEXT, deactivated_at TEXT,
  UNIQUE(key_id, hardware_id)
);
CREATE TABLE IF NOT EXISTS activations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key_id INTEGER NOT NULL REFERENCES keys(id),
  hardware_id TEXT, event TEXT NOT NULL, detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS renewals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key_id INTEGER NOT NULL REFERENCES keys(id),
  amount_vnd INTEGER, months_added INTEGER, videos_added INTEGER,
  note TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS usage_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key_id INTEGER NOT NULL REFERENCES keys(id),
  hardware_id TEXT, videos INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_keys_customer ON keys(customer_id);
CREATE INDEX IF NOT EXISTS idx_keys_status ON keys(status);
CREATE INDEX IF NOT EXISTS idx_machines_key ON machines(key_id);
