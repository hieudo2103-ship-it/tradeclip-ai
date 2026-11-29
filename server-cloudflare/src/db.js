// Database layer — Cloudflare D1 (SQLite).
// Same schema, packages and rules as ../server/src/db.js (Node version).
// D1 is async: every query returns a Promise. `db` here is the D1 binding
// (env.DB). Scope: licence/customer data ONLY — never videos, uploads,
// or customers' BYOK API keys.

export const PACKAGES = {
  trial_7d: { label: 'Dùng thử 7 ngày', days: 7, months: 0, machines: 1, videos: 20, priceVnd: 0 },
  pro_1m: { label: 'Pro 1 tháng', days: 0, months: 1, machines: 1, videos: 100, priceVnd: 299000 },
  pro_1y: { label: 'Pro 1 năm', days: 0, months: 12, machines: 1, videos: 1000, priceVnd: 1990000 },
  team: { label: 'Team 3 máy', days: 0, months: 12, machines: 3, videos: 300, priceVnd: 4990000 },
};
export const MACHINE_QUOTA = { trial_7d: 1, pro_1m: 1, pro_1y: 1, team: 3 };
export const MAX_TRANSFERS_PER_YEAR = 2;
export const ONLINE_CHECK_DAYS = 7; // app must check online every 7 days
export const OFFLINE_GRACE_DAYS = 30; // app locks after 30 days without a check

// --- tiny D1 helpers -------------------------------------------------------
export async function first(db, sql, ...params) {
  return db.prepare(sql).bind(...params).first();
}
export async function all(db, sql, ...params) {
  const r = await db.prepare(sql).bind(...params).all();
  return r.results || [];
}
export async function run(db, sql, ...params) {
  const r = await db.prepare(sql).bind(...params).run();
  return { changes: r.meta?.changes ?? 0, lastRowId: r.meta?.last_row_id ?? null };
}
async function count(db, sql, ...params) {
  const row = await first(db, sql, ...params);
  return row?.c ?? 0;
}

// --- dates / keys ----------------------------------------------------------
export function addMonths(iso, months) {
  const d = new Date(iso);
  d.setMonth(d.getMonth() + months);
  return d.toISOString();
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
  // AVT-XXXX-XXXX-XXXX, unambiguous alphabet (no 0/O, 1/I).
  // Workers: crypto.getRandomValues (Web Crypto, no Node import needed).
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const chunk = (off) => Array.from(bytes.slice(off, off + 4), (b) => alphabet[b % alphabet.length]).join('');
  return `AVT-${chunk(0)}-${chunk(4)}-${chunk(8)}`;
}
export function maskKey(key) {
  return key ? `${key.slice(0, 4)}...${key.slice(-4)}` : null;
}

export async function publicKeyRow(db, row) {
  if (!row) return null;
  const activeMachines = await count(
    db,
    'SELECT COUNT(*) c FROM machines WHERE key_id = ? AND deactivated_at IS NULL',
    row.id,
  );
  return {
    id: row.id,
    key_masked: maskKey(row.key),
    customer_id: row.customer_id,
    package: row.package,
    package_label: PACKAGES[row.package]?.label || row.package,
    status: row.status,
    created_at: row.created_at,
    expires_at: row.expires_at,
    days_left: row.expires_at
      ? Math.max(0, Math.ceil((new Date(row.expires_at) - Date.now()) / 86400000))
      : null,
    videos_used: row.videos_used,
    videos_limit: row.videos_limit,
    videos_left: Math.max(0, row.videos_limit - row.videos_used),
    machines_active: activeMachines,
    machines_quota: MACHINE_QUOTA[row.package] ?? 1,
    transfers_used: row.transfers_used,
    max_transfers_per_year: MAX_TRANSFERS_PER_YEAR,
  };
}

export async function logEvent(db, keyId, hardwareId, event, detail = null) {
  await run(
    db,
    'INSERT INTO activations (key_id, hardware_id, event, detail) VALUES (?,?,?,?)',
    keyId,
    hardwareId,
    event,
    detail,
  );
}

/** Mark keys whose expiry passed as expired. Returns count changed. */
export async function sweepExpired(db) {
  const r = await run(
    db,
    `UPDATE keys SET status='expired' WHERE status IN ('active','unactivated')
     AND expires_at IS NOT NULL AND expires_at <= datetime('now')`,
  );
  return r.changes;
}

export async function transfersInLastYear(db, keyId) {
  return count(
    db,
    `SELECT COUNT(*) c FROM activations WHERE key_id = ? AND event='deactivate'
     AND created_at >= datetime('now','-365 days')`,
    keyId,
  );
}
