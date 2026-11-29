// Database layer — Node built-in SQLite (node:sqlite, Node >= 22).
// Zero external dependencies. File DB at <server>/data/licence.db
// (override with LICENCE_DB_PATH). Never stores videos, uploads, or
// customers' BYOK API keys — licence/customer data only.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const __dirname = join(dirname(fileURLToPath(import.meta.url)), '..');
export const PACKAGES = {
  trial_7d:  { label: 'Dùng thử 7 ngày', days: 7,   months: 0,  machines: 1, videos: 20,   priceVnd: 0 },
  pro_1m:   { label: 'Pro 1 tháng',      days: 0,   months: 1,  machines: 1, videos: 100,  priceVnd: 299000 },
  pro_1y:   { label: 'Pro 1 năm',        days: 0,   months: 12, machines: 1, videos: 1000, priceVnd: 1990000 },
  team:     { label: 'Team 3 máy',       days: 0,   months: 12, machines: 3, videos: 300,  priceVnd: 4990000 },
};
export const MACHINE_QUOTA = { trial_7d: 1, pro_1m: 1, pro_1y: 1, team: 3 };
export const MAX_TRANSFERS_PER_YEAR = 2;
export const ONLINE_CHECK_DAYS = 7;   // app must check online every 7 days
export const OFFLINE_GRACE_DAYS = 30; // app locks after 30 days without a check

export function openDb(dbPath) {
  const path = dbPath || process.env.LICENCE_DB_PATH || join(__dirname, 'data', 'licence.db');
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  db.exec(`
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
  `);
  return db;
}

export function addMonths(iso, months) {
  const d = new Date(iso); d.setMonth(d.getMonth() + months); return d.toISOString();
}
export function addDays(iso, days) {
  return new Date(new Date(iso).getTime() + days * 86400000).toISOString();
}
export function expiryFor(pkg, from = new Date()) {
  const p = PACKAGES[pkg];
  if (!p) throw new Error(`unknown package: ${pkg}`);
  return p.days ? addDays(from.toISOString(), p.days) : addMonths(from.toISOString(), p.months);
}
export function generateKey() {
  // AVT-XXXX-XXXX-XXXX, unambiguous alphabet (no 0/O, 1/I)
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const chunk = () => Array.from(randomBytes(4), (b) => alphabet[b % alphabet.length]).join('');
  return `AVT-${chunk()}-${chunk()}-${chunk()}`;
}
export function maskKey(key) {
  return key ? `${key.slice(0, 4)}...${key.slice(-4)}` : null;
}
export function publicKeyRow(db, row) {
  if (!row) return null;
  const activeMachines = db.prepare(
    'SELECT COUNT(*) c FROM machines WHERE key_id = ? AND deactivated_at IS NULL'
  ).get(row.id).c;
  return {
    id: row.id, key_masked: maskKey(row.key), customer_id: row.customer_id,
    package: row.package, package_label: PACKAGES[row.package]?.label || row.package,
    status: row.status, created_at: row.created_at, expires_at: row.expires_at,
    days_left: row.expires_at ? Math.max(0, Math.ceil((new Date(row.expires_at) - Date.now()) / 86400000)) : null,
    videos_used: row.videos_used, videos_limit: row.videos_limit,
    videos_left: Math.max(0, row.videos_limit - row.videos_used),
    machines_active: activeMachines, machines_quota: MACHINE_QUOTA[row.package] ?? 1,
    transfers_used: row.transfers_used, max_transfers_per_year: MAX_TRANSFERS_PER_YEAR,
  };
}
export function logEvent(db, keyId, hardwareId, event, detail = null) {
  db.prepare('INSERT INTO activations (key_id, hardware_id, event, detail) VALUES (?,?,?,?)')
    .run(keyId, hardwareId, event, detail);
}
/** Mark keys whose expiry passed as expired. Returns count changed. */
export function sweepExpired(db) {
  return db.prepare(
    `UPDATE keys SET status='expired' WHERE status IN ('active','unactivated')
     AND expires_at IS NOT NULL AND expires_at <= datetime('now')`
  ).run().changes;
}
export function transfersInLastYear(db, keyId) {
  return db.prepare(
    `SELECT COUNT(*) c FROM activations WHERE key_id = ? AND event='deactivate'
     AND created_at >= datetime('now','-365 days')`
  ).get(keyId).c;
}

/** Seed ONLY clearly-marked demo rows, only when the DB is empty.
 *  Never seed real customer data. Disable with SEED_DEMO=false. */
export function seedDemo(db) {
  if (process.env.SEED_DEMO === 'false') return [];
  const count = db.prepare('SELECT COUNT(*) c FROM customers').get().c;
  if (count > 0) return [];
  const now = new Date();
  const insC = db.prepare('INSERT INTO customers (name, phone, zalo, notes) VALUES (?,?,?,?)');
  const c1 = insC.run('Khách Demo 1 (DEMO — không phải khách thật)', '0900000001', '0900000001', 'Seed demo. Xóa trước khi dùng thật.').lastInsertRowid;
  const c2 = insC.run('Khách Demo 2 (DEMO — không phải khách thật)', '0900000002', null, 'Seed demo. Key đã hết hạn để test.').lastInsertRowid;
  const insK = db.prepare(
    'INSERT INTO keys (key, customer_id, package, status, expires_at, videos_limit, videos_used) VALUES (?,?,?,?,?,?,?)');
  const k1 = generateKey();
  insK.run(k1, c1, 'pro_1m', 'unactivated', expiryFor('pro_1m', now), PACKAGES.pro_1m.videos, 0);
  const k2 = generateKey();
  insK.run(k2, c2, 'trial_7d', 'expired', new Date(now.getTime() - 86400000).toISOString(), PACKAGES.trial_7d.videos, 5);
  return [{ customer_id: c1, key: k1, note: 'DEMO Pro 1 tháng, chưa kích hoạt' },
          { customer_id: c2, key: k2, note: 'DEMO Trial đã hết hạn' }];
}
