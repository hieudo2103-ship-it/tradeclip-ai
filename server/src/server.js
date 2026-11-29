// TradeClip licence + customer server (v1).
// Node built-ins only: node:http + node:sqlite. No npm install needed.
// Run:  node src/server.js        (listens on PORT, default 3001)
// Env:  LICENCE_DB_PATH, PORT, ADMIN_USER, ADMIN_PASSWORD_HASH, ADMIN_TOKEN_SECRET, SEED_DEMO
//
// PRIVACY: this server stores ONLY licence/customer data (name, contact,
// key, package, expiry, machines, usage counts, renewals). It NEVER
// receives or stores customer videos, uploads, or BYOK API keys.
// Any request body containing a BYOK/API key field is rejected (400).
import { createServer } from 'node:http';
import { openDb, PACKAGES, MACHINE_QUOTA, MAX_TRANSFERS_PER_YEAR, ONLINE_CHECK_DAYS,
  OFFLINE_GRACE_DAYS, generateKey, maskKey, publicKeyRow, logEvent,
  sweepExpired, transfersInLastYear, expiryFor, addMonths, seedDemo } from './db.js';
import { ADMIN_USER, adminConfigured, checkPassword, issueToken, verifyToken } from './auth.js';

const PORT = Number(process.env.PORT || 3001);
const db = openDb();
const seeded = seedDemo(db);
if (seeded.length) console.log(`[db] Seeded ${seeded.length} DEMO rows (SEED_DEMO=false to disable).`);

// ---- helpers -------------------------------------------------------------
const FORBIDDEN_BODY_FIELDS = ['api_key', 'apikey', 'gemini_key', 'openai_key', 'claude_key', 'byok', 'apiKey'];
function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}
async function readJson(req, res) {
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 65536) { send(res, 413, { error: 'body_too_large' }); return null; } }
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { send(res, 400, { error: 'invalid_json' }); return null; }
}
function hasForbiddenFields(body) {
  if (!body || typeof body !== 'object') return false;
  return Object.keys(body).some((k) => FORBIDDEN_BODY_FIELDS.includes(k.toLowerCase()));
}
function requireAdmin(req, res) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!verifyToken(token)) { send(res, 401, { error: 'admin_auth_required' }); return false; }
  return true;
}
// Simple in-memory rate limit: 60 req/min per IP on public endpoints, 10/min on login.
const hits = new Map();
function rateLimit(req, res, max) {
  const ip = req.socket.remoteAddress || 'unknown';
  const now = Date.now(), key = `${ip}:${Math.floor(now / 60000)}`;
  const n = (hits.get(key) || 0) + 1; hits.set(key, n);
  if (n > max) { send(res, 429, { error: 'rate_limited', retry_after_seconds: 60 }); return false; }
  return true;
}
function getKeyRow(key) {
  return db.prepare('SELECT * FROM keys WHERE key = ?').get(key);
}
function validateKeyForApp(row, hardwareId) {
  // Returns {ok} or {error, status, message}. Does NOT mutate.
  if (!row) return { error: 'invalid_key', status: 404, message: 'Key không đúng.' };
  if (row.status === 'locked') return { error: 'locked', status: 403, message: 'Key đã bị khóa. Liên hệ Hiếu.' };
  if (row.status === 'revoked') return { error: 'revoked', status: 403, message: 'Key đã bị thu hồi.' };
  if (row.status === 'expired' || (row.expires_at && new Date(row.expires_at) <= new Date()))
    return { error: 'expired', status: 403, message: 'Key đã hết hạn. Gia hạn để dùng tiếp.' };
  if (row.videos_used >= row.videos_limit)
    return { error: 'video_limit', status: 403, message: 'Đã dùng hết số video của gói.' };
  return { ok: true };
}
function keyPayload(row, hardwareId) {
  const machine = db.prepare('SELECT * FROM machines WHERE key_id = ? AND hardware_id = ? AND deactivated_at IS NULL')
    .get(row.id, hardwareId);
  return {
    ok: true, package: row.package, package_label: PACKAGES[row.package]?.label,
    status: row.status, expires_at: row.expires_at,
    videos_used: row.videos_used, videos_limit: row.videos_limit,
    videos_left: Math.max(0, row.videos_limit - row.videos_used),
    machines_quota: MACHINE_QUOTA[row.package] ?? 1,
    machine_registered: Boolean(machine),
    online_check_every_days: ONLINE_CHECK_DAYS, offline_grace_days: OFFLINE_GRACE_DAYS,
  };
}

// ---- public (app) endpoints ----------------------------------------------
function handleActivate(body, res) {
  const { key, hardware_id, machine_label } = body || {};
  if (!key || !hardware_id) return send(res, 400, { error: 'missing_fields', message: 'key và hardware_id là bắt buộc.' });
  sweepExpired(db);
  const row = getKeyRow(key);
  const v = validateKeyForApp(row, hardware_id);
  if (!v.ok) { if (row) logEvent(db, row.id, hardware_id, 'activate_denied', v.error); return send(res, v.status, { error: v.error, message: v.message }); }
  const existing = db.prepare('SELECT * FROM machines WHERE key_id = ? AND hardware_id = ?').get(row.id, hardware_id);
  const activeCount = db.prepare('SELECT COUNT(*) c FROM machines WHERE key_id = ? AND deactivated_at IS NULL').get(row.id).c;
  const quota = MACHINE_QUOTA[row.package] ?? 1;
  if (!existing && activeCount >= quota) {
    logEvent(db, row.id, hardware_id, 'activate_denied', 'machine_limit');
    return send(res, 403, { error: 'machine_limit', message: `1 key chỉ dùng cho ${quota} máy. Muốn dùng máy khác, hủy kích hoạt máy cũ trước (tối đa ${MAX_TRANSFERS_PER_YEAR} lần/năm) hoặc mua key mới.` });
  }
  if (existing && existing.deactivated_at) {
    // Re-activating after a transfer: counts against the transfer budget.
    if (transfersInLastYear(db, row.id) >= MAX_TRANSFERS_PER_YEAR) {
      return send(res, 403, { error: 'transfer_limit', message: `Đã hết ${MAX_TRANSFERS_PER_YEAR} lần chuyển máy trong năm.` });
    }
    db.prepare('UPDATE machines SET deactivated_at=NULL, last_check_at=datetime(\'now\') WHERE id=?').run(existing.id);
  } else if (!existing) {
    db.prepare('INSERT INTO machines (key_id, hardware_id, label) VALUES (?,?,?)').run(row.id, hardware_id, machine_label || null);
  } else {
    db.prepare('UPDATE machines SET last_check_at=datetime(\'now\') WHERE id=?').run(existing.id);
  }
  if (row.status === 'unactivated') db.prepare("UPDATE keys SET status='active' WHERE id=?").run(row.id);
  logEvent(db, row.id, hardware_id, 'activate', existing ? 'existing_machine' : 'new_machine');
  return send(res, 200, keyPayload(getKeyRow(key), hardware_id));
}
function handleCheck(body, res) {
  const { key, hardware_id } = body || {};
  if (!key || !hardware_id) return send(res, 400, { error: 'missing_fields' });
  sweepExpired(db);
  const row = getKeyRow(key);
  const v = validateKeyForApp(row, hardware_id);
  if (!v.ok) return send(res, v.status, { error: v.error, message: v.message });
  const machine = db.prepare('SELECT * FROM machines WHERE key_id = ? AND hardware_id = ? AND deactivated_at IS NULL').get(row.id, hardware_id);
  if (!machine) return send(res, 403, { error: 'machine_not_registered', message: 'Máy này chưa kích hoạt key. Kích hoạt trước.' });
  db.prepare("UPDATE machines SET last_check_at=datetime('now') WHERE id=?").run(machine.id);
  logEvent(db, row.id, hardware_id, 'check');
  return send(res, 200, keyPayload(row, hardware_id));
}
function handleUsage(body, res) {
  const { key, hardware_id, videos = 1 } = body || {};
  if (!key || !hardware_id) return send(res, 400, { error: 'missing_fields' });
  if (!Number.isInteger(videos) || videos < 1 || videos > 10) return send(res, 400, { error: 'invalid_videos' });
  sweepExpired(db);
  const row = getKeyRow(key);
  const v = validateKeyForApp(row, hardware_id);
  if (!v.ok) return send(res, v.status, { error: v.error, message: v.message });
  const machine = db.prepare('SELECT * FROM machines WHERE key_id = ? AND hardware_id = ? AND deactivated_at IS NULL').get(row.id, hardware_id);
  if (!machine) return send(res, 403, { error: 'machine_not_registered' });
  if (row.videos_used + videos > row.videos_limit) return send(res, 403, { error: 'video_limit', message: 'Đã dùng hết số video của gói.' });
  db.prepare('UPDATE keys SET videos_used = videos_used + ? WHERE id=?').run(videos, row.id);
  db.prepare('INSERT INTO usage_events (key_id, hardware_id, videos) VALUES (?,?,?)').run(row.id, hardware_id, videos);
  return send(res, 200, keyPayload(getKeyRow(key), hardware_id));
}
function handleDeactivate(body, res) {
  const { key, hardware_id } = body || {};
  if (!key || !hardware_id) return send(res, 400, { error: 'missing_fields' });
  const row = getKeyRow(key);
  if (!row) return send(res, 404, { error: 'invalid_key' });
  const m = db.prepare('UPDATE machines SET deactivated_at=datetime(\'now\') WHERE key_id=? AND hardware_id=? AND deactivated_at IS NULL').run(row.id, hardware_id);
  if (m.changes === 0) return send(res, 404, { error: 'machine_not_found' });
  db.prepare('UPDATE keys SET transfers_used = transfers_used + 1 WHERE id=?').run(row.id);
  logEvent(db, row.id, hardware_id, 'deactivate', 'transfer_slot_used');
  return send(res, 200, { ok: true, message: 'Đã hủy kích hoạt máy này. Key có thể kích hoạt trên máy khác (tối đa 2 lần chuyển/năm).' });
}

// ---- admin endpoints -------------------------------------------------------
function adminStats() {
  sweepExpired(db);
  const q = (sql) => db.prepare(sql).get().c;
  const revenue = db.prepare(
    `SELECT COALESCE(SUM(amount_vnd),0) s FROM renewals`).get().s
    + db.prepare(`SELECT COALESCE(SUM(CASE package WHEN 'pro_1m' THEN 299000 WHEN 'pro_1y' THEN 1990000 WHEN 'team' THEN 4990000 ELSE 0 END),0) s FROM keys`).get().s;
  return {
    total_customers: q('SELECT COUNT(*) c FROM customers'),
    total_keys: q('SELECT COUNT(*) c FROM keys'),
    active_keys: q("SELECT COUNT(*) c FROM keys WHERE status='active'"),
    expiring_soon: q("SELECT COUNT(*) c FROM keys WHERE status='active' AND expires_at <= datetime('now','+7 days')"),
    locked_keys: q("SELECT COUNT(*) c FROM keys WHERE status='locked'"),
    videos_used_total: q('SELECT COALESCE(SUM(videos_used),0) c FROM keys'),
    estimated_revenue_vnd: revenue,
  };
}
function adminKeyDetail(id) {
  const row = db.prepare('SELECT * FROM keys WHERE id=?').get(id);
  if (!row) return null;
  const customer = db.prepare('SELECT * FROM customers WHERE id=?').get(row.customer_id);
  const machines = db.prepare('SELECT id, hardware_id, label, activated_at, last_check_at, deactivated_at FROM machines WHERE key_id=? ORDER BY activated_at DESC').all(id);
  const history = db.prepare("SELECT event, hardware_id, detail, created_at FROM activations WHERE key_id=? ORDER BY created_at DESC LIMIT 50").all(id);
  const renewals = db.prepare('SELECT * FROM renewals WHERE key_id=? ORDER BY created_at DESC').all(id);
  return { ...publicKeyRow(db, row), key_full: null, customer, machines, history, renewals };
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    const method = req.method;
    if (method === 'GET' && path === '/health') return send(res, 200, { ok: true, service: 'tradeclip-licence', version: '1.0.0' });
    if (!path.startsWith('/api/v1/')) return send(res, 404, { error: 'not_found' });

    // Public app endpoints
    if (path.startsWith('/api/v1/admin/')) {
      // --- admin ---
      if (method === 'POST' && path === '/api/v1/admin/login') {
        if (!rateLimit(req, res, 10)) return;
        const body = await readJson(req, res); if (body === null) return;
        if (!adminConfigured()) return send(res, 503, { error: 'admin_not_configured', message: 'Chưa đặt ADMIN_PASSWORD_HASH trên server.' });
        if (body.username !== ADMIN_USER || !checkPassword(body.password)) return send(res, 401, { error: 'bad_credentials' });
        return send(res, 200, { ok: true, token: issueToken(), expires_in_hours: 12 });
      }
      if (!requireAdmin(req, res)) return;
      if (method === 'GET' && path === '/api/v1/admin/stats') return send(res, 200, adminStats());
      if (method === 'GET' && path === '/api/v1/admin/customers') {
        const q = url.searchParams.get('q') || '';
        const rows = q
          ? db.prepare("SELECT * FROM customers WHERE name LIKE ? OR phone LIKE ? OR email LIKE ? ORDER BY id DESC").all(`%${q}%`, `%${q}%`, `%${q}%`)
          : db.prepare('SELECT * FROM customers ORDER BY id DESC').all();
        return send(res, 200, { customers: rows });
      }
      if (method === 'POST' && path === '/api/v1/admin/customers') {
        const body = await readJson(req, res); if (body === null) return;
        if (hasForbiddenFields(body)) return send(res, 400, { error: 'forbidden_field', message: 'Server không nhận API key của khách.' });
        if (!body.name) return send(res, 400, { error: 'missing_fields', message: 'name là bắt buộc.' });
        const r = db.prepare('INSERT INTO customers (name, phone, zalo, facebook, email, notes) VALUES (?,?,?,?,?,?)')
          .run(body.name, body.phone || null, body.zalo || null, body.facebook || null, body.email || null, body.notes || null);
        return send(res, 201, db.prepare('SELECT * FROM customers WHERE id=?').get(r.lastInsertRowid));
      }
      const custMatch = path.match(/^\/api\/v1\/admin\/customers\/(\d+)$/);
      if (method === 'GET' && custMatch) {
        const c = db.prepare('SELECT * FROM customers WHERE id=?').get(custMatch[1]);
        if (!c) return send(res, 404, { error: 'not_found' });
        const keys = db.prepare('SELECT * FROM keys WHERE customer_id=? ORDER BY id DESC').all(c.id).map((k) => publicKeyRow(db, k));
        return send(res, 200, { ...c, keys });
      }
      if (method === 'GET' && path === '/api/v1/admin/keys') {
        const q = url.searchParams.get('q') || '', pkg = url.searchParams.get('package') || '', st = url.searchParams.get('status') || '';
        let rows = db.prepare('SELECT * FROM keys ORDER BY id DESC').all();
        if (q) rows = rows.filter((r) => r.key.includes(q) || String(r.customer_id) === q);
        if (pkg) rows = rows.filter((r) => r.package === pkg);
        if (st) rows = rows.filter((r) => r.status === st);
        const withCustomer = rows.map((r) => ({ ...publicKeyRow(db, r), customer: db.prepare('SELECT id, name, phone FROM customers WHERE id=?').get(r.customer_id) }));
        return send(res, 200, { keys: withCustomer });
      }
      if (method === 'POST' && path === '/api/v1/admin/keys') {
        const body = await readJson(req, res); if (body === null) return;
        if (hasForbiddenFields(body)) return send(res, 400, { error: 'forbidden_field' });
        if (!body.customer_id || !PACKAGES[body.package]) return send(res, 400, { error: 'missing_fields', message: 'customer_id và package hợp lệ là bắt buộc.' });
        const cust = db.prepare('SELECT * FROM customers WHERE id=?').get(body.customer_id);
        if (!cust) return send(res, 404, { error: 'customer_not_found' });
        const key = generateKey();
        const r = db.prepare('INSERT INTO keys (key, customer_id, package, status, expires_at, videos_limit) VALUES (?,?,?,?,?,?)')
          .run(key, body.customer_id, body.package, 'unactivated', expiryFor(body.package), PACKAGES[body.package].videos);
        logEvent(db, r.lastInsertRowid, null, 'created', body.package);
        // Full key is returned ONLY once, at creation, so Hiếu can copy it to the customer.
        return send(res, 201, { ...publicKeyRow(db, db.prepare('SELECT * FROM keys WHERE id=?').get(r.lastInsertRowid)), key_full: key });
      }
      const keyIdMatch = path.match(/^\/api\/v1\/admin\/keys\/(\d+)(?:\/(lock|unlock|renew|revoke|change-key))?$/);
      if (keyIdMatch) {
        const id = Number(keyIdMatch[1]), action = keyIdMatch[2];
        const row = db.prepare('SELECT * FROM keys WHERE id=?').get(id);
        if (!row) return send(res, 404, { error: 'not_found' });
        if (method === 'GET' && !action) return send(res, 200, adminKeyDetail(id));
        if (method === 'POST' && action === 'lock') {
          db.prepare("UPDATE keys SET status='locked' WHERE id=?").run(id); logEvent(db, id, null, 'lock');
          return send(res, 200, publicKeyRow(db, db.prepare('SELECT * FROM keys WHERE id=?').get(id)));
        }
        if (method === 'POST' && action === 'unlock') {
          sweepExpired(db);
          const cur = db.prepare('SELECT * FROM keys WHERE id=?').get(id);
          if (cur.status === 'expired') return send(res, 400, { error: 'expired', message: 'Key đã hết hạn — gia hạn thay vì mở khóa.' });
          db.prepare("UPDATE keys SET status='active' WHERE id=?").run(id); logEvent(db, id, null, 'unlock');
          return send(res, 200, publicKeyRow(db, db.prepare('SELECT * FROM keys WHERE id=?').get(id)));
        }
        if (method === 'POST' && action === 'renew') {
          const body = await readJson(req, res); if (body === null) return;
          const months = Number(body.months) || 0, videos = Number(body.videos) || 0;
          const base = row.expires_at && new Date(row.expires_at) > new Date() ? row.expires_at : new Date().toISOString();
          const newExp = months ? addMonths(base, months) : row.expires_at;
          db.prepare("UPDATE keys SET expires_at=?, videos_limit=videos_limit+?, status='active' WHERE id=?").run(newExp, videos, id);
          db.prepare('INSERT INTO renewals (key_id, amount_vnd, months_added, videos_added, note) VALUES (?,?,?,?,?)')
            .run(id, body.amount_vnd || null, months, videos, body.note || null);
          logEvent(db, id, null, 'renew', `+${months} tháng, +${videos} video`);
          return send(res, 200, publicKeyRow(db, db.prepare('SELECT * FROM keys WHERE id=?').get(id)));
        }
        if (method === 'POST' && action === 'revoke') {
          db.prepare("UPDATE keys SET status='revoked' WHERE id=?").run(id); logEvent(db, id, null, 'revoke');
          return send(res, 200, publicKeyRow(db, db.prepare('SELECT * FROM keys WHERE id=?').get(id)));
        }
        if (method === 'POST' && action === 'change-key') {
          const newKey = generateKey();
          db.prepare('UPDATE keys SET key=? WHERE id=?').run(newKey, id); logEvent(db, id, null, 'change-key', 'old key invalidated');
          return send(res, 200, { ...publicKeyRow(db, db.prepare('SELECT * FROM keys WHERE id=?').get(id)), key_full: newKey });
        }
      }
      const machMatch = path.match(/^\/api\/v1\/admin\/keys\/(\d+)\/machines\/(\d+)\/revoke$/);
      if (method === 'POST' && machMatch) {
        const r = db.prepare('UPDATE machines SET deactivated_at=datetime(\'now\') WHERE id=? AND key_id=? AND deactivated_at IS NULL').run(machMatch[2], machMatch[1]);
        if (r.changes === 0) return send(res, 404, { error: 'machine_not_found' });
        logEvent(db, Number(machMatch[1]), null, 'deactivate', 'revoked by admin');
        return send(res, 200, { ok: true });
      }
      return send(res, 404, { error: 'not_found' });
    }

    // Public app endpoints (rate-limited, BYOK fields rejected)
    if (!rateLimit(req, res, 60)) return;
    const body = method === 'POST' ? await readJson(req, res) : {};
    if (body === null) return;
    if (hasForbiddenFields(body)) return send(res, 400, { error: 'forbidden_field', message: 'Server licence không nhận API key của khách. API key chỉ lưu trên máy khách.' });
    if (method === 'POST' && path === '/api/v1/activate') return handleActivate(body, res);
    if (method === 'POST' && path === '/api/v1/check') return handleCheck(body, res);
    if (method === 'POST' && path === '/api/v1/usage') return handleUsage(body, res);
    if (method === 'POST' && path === '/api/v1/deactivate') return handleDeactivate(body, res);
    return send(res, 404, { error: 'not_found' });
  } catch (err) {
    console.error('[server] error', err);
    if (!res.headersSent) send(res, 500, { error: 'internal_error' });
  }
});

if (import.meta.url === `file://${process.argv[1]}`) {
  server.listen(PORT, () => {
    console.log(`[licence] listening on http://127.0.0.1:${PORT}  (health: /health)`);
    console.log(`[licence] admin login ${adminConfigured() ? 'configured (ADMIN_PASSWORD_HASH set)' : 'NOT configured — set ADMIN_PASSWORD_HASH to enable admin login'}`);
  });
}
export { server, db };
