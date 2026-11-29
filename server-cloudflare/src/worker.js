// TradeClip licence + customer server — Cloudflare Workers + D1.
// Same API, DB schema, packages and rules as ../server/src/server.js
// (Node + SQLite version). Ported 1:1, only the runtime changed:
//   node:http  ->  Workers fetch handler
//   node:sqlite (sync) -> D1 binding (async, env.DB)
//   node:crypto -> Web Crypto (src/auth.js)
//
// Scope: ONLY key + customer management. No TTS, rendering, video,
// news, or BYOK API handling.
//
// PRIVACY: this server stores ONLY licence/customer data (name, contact,
// key, package, expiry, machines, usage counts, renewals). It NEVER
// receives or stores customer videos, uploads, or BYOK API keys.
// Any request body containing a BYOK/API key field is rejected (400).
//
// Env (wrangler.toml [vars] + secrets):
//   DB (D1 binding), ADMIN_USER, ADMIN_PASSWORD_HASH (secret),
//   ADMIN_TOKEN_SECRET (secret), SEED_DEMO ("false" in production)
import {
  PACKAGES, MACHINE_QUOTA, MAX_TRANSFERS_PER_YEAR, ONLINE_CHECK_DAYS,
  OFFLINE_GRACE_DAYS, generateKey, publicKeyRow, logEvent,
  sweepExpired, transfersInLastYear, expiryFor, addMonths,
  first, all, run,
} from './db.js';
import { adminUser, adminConfigured, checkPassword, issueToken, verifyToken } from './auth.js';

const FORBIDDEN_BODY_FIELDS = ['api_key', 'apikey', 'gemini_key', 'openai_key', 'claude_key', 'byok', 'apiKey'];

function json(status, obj) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
async function readJson(request) {
  const raw = await request.text();
  if (raw.length > 65536) return { __error: json(413, { error: 'body_too_large' }) };
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return { __error: json(400, { error: 'invalid_json' }) };
  }
}
function hasForbiddenFields(body) {
  if (!body || typeof body !== 'object') return false;
  return Object.keys(body).some((k) => FORBIDDEN_BODY_FIELDS.includes(k.toLowerCase()));
}

// Rate limit: in-memory per isolate (best-effort on Workers — each
// isolate keeps its own counter; Cloudflare's own edge rate limiting
// can be added in the dashboard for strict enforcement).
// 60 req/min per IP on public endpoints, 10/min on login.
const hits = new Map();
function rateLimit(request, max) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const now = Date.now();
  const key = `${ip}:${Math.floor(now / 60000)}`;
  const n = (hits.get(key) || 0) + 1;
  hits.set(key, n);
  if (hits.size > 10000) hits.clear();
  return n <= max;
}

async function getKeyRow(db, key) {
  return first(db, 'SELECT * FROM keys WHERE key = ?', key);
}
function validateKeyForApp(row) {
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
async function keyPayload(db, row, hardwareId) {
  const machine = await first(
    db,
    'SELECT * FROM machines WHERE key_id = ? AND hardware_id = ? AND deactivated_at IS NULL',
    row.id,
    hardwareId,
  );
  return {
    ok: true,
    package: row.package,
    package_label: PACKAGES[row.package]?.label,
    status: row.status,
    expires_at: row.expires_at,
    videos_used: row.videos_used,
    videos_limit: row.videos_limit,
    videos_left: Math.max(0, row.videos_limit - row.videos_used),
    machines_quota: MACHINE_QUOTA[row.package] ?? 1,
    machine_registered: Boolean(machine),
    online_check_every_days: ONLINE_CHECK_DAYS,
    offline_grace_days: OFFLINE_GRACE_DAYS,
  };
}

// ---- public (app) endpoints ----------------------------------------------
async function handleActivate(db, body) {
  const { key, hardware_id, machine_label } = body || {};
  if (!key || !hardware_id) return json(400, { error: 'missing_fields', message: 'key và hardware_id là bắt buộc.' });
  await sweepExpired(db);
  const row = await getKeyRow(db, key);
  const v = validateKeyForApp(row);
  if (!v.ok) {
    if (row) await logEvent(db, row.id, hardware_id, 'activate_denied', v.error);
    return json(v.status, { error: v.error, message: v.message });
  }
  const existing = await first(db, 'SELECT * FROM machines WHERE key_id = ? AND hardware_id = ?', row.id, hardware_id);
  const activeRow = await first(db, 'SELECT COUNT(*) c FROM machines WHERE key_id = ? AND deactivated_at IS NULL', row.id);
  const activeCount = activeRow?.c ?? 0;
  const quota = MACHINE_QUOTA[row.package] ?? 1;
  if (!existing && activeCount >= quota) {
    await logEvent(db, row.id, hardware_id, 'activate_denied', 'machine_limit');
    return json(403, {
      error: 'machine_limit',
      message: `1 key chỉ dùng cho ${quota} máy. Muốn dùng máy khác, hủy kích hoạt máy cũ trước (tối đa ${MAX_TRANSFERS_PER_YEAR} lần/năm) hoặc mua key mới.`,
    });
  }
  if (existing && existing.deactivated_at) {
    // Re-activating after a transfer: counts against the transfer budget.
    if ((await transfersInLastYear(db, row.id)) >= MAX_TRANSFERS_PER_YEAR) {
      return json(403, { error: 'transfer_limit', message: `Đã hết ${MAX_TRANSFERS_PER_YEAR} lần chuyển máy trong năm.` });
    }
    await run(db, "UPDATE machines SET deactivated_at=NULL, last_check_at=datetime('now') WHERE id=?", existing.id);
  } else if (!existing) {
    await run(db, 'INSERT INTO machines (key_id, hardware_id, label) VALUES (?,?,?)', row.id, hardware_id, machine_label || null);
  } else {
    await run(db, "UPDATE machines SET last_check_at=datetime('now') WHERE id=?", existing.id);
  }
  if (row.status === 'unactivated') await run(db, "UPDATE keys SET status='active' WHERE id=?", row.id);
  await logEvent(db, row.id, hardware_id, 'activate', existing ? 'existing_machine' : 'new_machine');
  return json(200, await keyPayload(db, await getKeyRow(db, key), hardware_id));
}

async function handleCheck(db, body) {
  const { key, hardware_id } = body || {};
  if (!key || !hardware_id) return json(400, { error: 'missing_fields' });
  await sweepExpired(db);
  const row = await getKeyRow(db, key);
  const v = validateKeyForApp(row);
  if (!v.ok) return json(v.status, { error: v.error, message: v.message });
  const machine = await first(
    db,
    'SELECT * FROM machines WHERE key_id = ? AND hardware_id = ? AND deactivated_at IS NULL',
    row.id,
    hardware_id,
  );
  if (!machine) return json(403, { error: 'machine_not_registered', message: 'Máy này chưa kích hoạt key. Kích hoạt trước.' });
  await run(db, "UPDATE machines SET last_check_at=datetime('now') WHERE id=?", machine.id);
  await logEvent(db, row.id, hardware_id, 'check');
  return json(200, await keyPayload(db, row, hardware_id));
}

async function handleUsage(db, body) {
  const { key, hardware_id, videos = 1 } = body || {};
  if (!key || !hardware_id) return json(400, { error: 'missing_fields' });
  if (!Number.isInteger(videos) || videos < 1 || videos > 10) return json(400, { error: 'invalid_videos' });
  await sweepExpired(db);
  const row = await getKeyRow(db, key);
  const v = validateKeyForApp(row);
  if (!v.ok) return json(v.status, { error: v.error, message: v.message });
  const machine = await first(
    db,
    'SELECT * FROM machines WHERE key_id = ? AND hardware_id = ? AND deactivated_at IS NULL',
    row.id,
    hardware_id,
  );
  if (!machine) return json(403, { error: 'machine_not_registered' });
  if (row.videos_used + videos > row.videos_limit) return json(403, { error: 'video_limit', message: 'Đã dùng hết số video của gói.' });
  await run(db, 'UPDATE keys SET videos_used = videos_used + ? WHERE id=?', videos, row.id);
  await run(db, 'INSERT INTO usage_events (key_id, hardware_id, videos) VALUES (?,?,?)', row.id, hardware_id, videos);
  return json(200, await keyPayload(db, await getKeyRow(db, key), hardware_id));
}

async function handleDeactivate(db, body) {
  const { key, hardware_id } = body || {};
  if (!key || !hardware_id) return json(400, { error: 'missing_fields' });
  const row = await getKeyRow(db, key);
  if (!row) return json(404, { error: 'invalid_key' });
  const r = await run(
    db,
    "UPDATE machines SET deactivated_at=datetime('now') WHERE key_id=? AND hardware_id=? AND deactivated_at IS NULL",
    row.id,
    hardware_id,
  );
  if (r.changes === 0) return json(404, { error: 'machine_not_found' });
  await run(db, 'UPDATE keys SET transfers_used = transfers_used + 1 WHERE id=?', row.id);
  await logEvent(db, row.id, hardware_id, 'deactivate', 'transfer_slot_used');
  return json(200, { ok: true, message: 'Đã hủy kích hoạt máy này. Key có thể kích hoạt trên máy khác (tối đa 2 lần chuyển/năm).' });
}

// ---- admin endpoints -------------------------------------------------------
async function adminStats(db) {
  await sweepExpired(db);
  const q = async (sql) => (await first(db, sql))?.c ?? 0;
  const renewals = (await first(db, 'SELECT COALESCE(SUM(amount_vnd),0) s FROM renewals'))?.s ?? 0;
  const keySales = (await first(
    db,
    `SELECT COALESCE(SUM(CASE package WHEN 'pro_1m' THEN 299000 WHEN 'pro_1y' THEN 1990000 WHEN 'team' THEN 4990000 ELSE 0 END),0) s FROM keys`,
  ))?.s ?? 0;
  return {
    total_customers: await q('SELECT COUNT(*) c FROM customers'),
    total_keys: await q('SELECT COUNT(*) c FROM keys'),
    active_keys: await q("SELECT COUNT(*) c FROM keys WHERE status='active'"),
    expiring_soon: await q("SELECT COUNT(*) c FROM keys WHERE status='active' AND expires_at <= datetime('now','+7 days')"),
    locked_keys: await q("SELECT COUNT(*) c FROM keys WHERE status='locked'"),
    videos_used_total: await q('SELECT COALESCE(SUM(videos_used),0) c FROM keys'),
    estimated_revenue_vnd: renewals + keySales,
  };
}

async function adminKeyDetail(db, id) {
  const row = await first(db, 'SELECT * FROM keys WHERE id=?', id);
  if (!row) return null;
  const customer = await first(db, 'SELECT * FROM customers WHERE id=?', row.customer_id);
  const machines = await all(
    db,
    'SELECT id, hardware_id, label, activated_at, last_check_at, deactivated_at FROM machines WHERE key_id=? ORDER BY activated_at DESC',
    id,
  );
  const history = await all(
    db,
    'SELECT event, hardware_id, detail, created_at FROM activations WHERE key_id=? ORDER BY created_at DESC LIMIT 50',
    id,
  );
  const renewals = await all(db, 'SELECT * FROM renewals WHERE key_id=? ORDER BY created_at DESC', id);
  return { ...(await publicKeyRow(db, row)), key_full: null, customer, machines, history, renewals };
}

// ---- router ----------------------------------------------------------------
export default {
  async fetch(request, env, ctx) {
    try {
      const db = env.DB;
      if (!db) return json(500, { error: 'd1_not_configured', message: 'Chưa gắn D1 database (binding DB). Xem README.md.' });
      const url = new URL(request.url);
      const path = url.pathname;
      const method = request.method;

      if (method === 'GET' && path === '/health') {
        return json(200, { ok: true, service: 'tradeclip-licence', version: '1.0.0-cloudflare', scope: 'key+customer only' });
      }
      if (!path.startsWith('/api/v1/')) return json(404, { error: 'not_found' });

      // --- admin ---
      if (path.startsWith('/api/v1/admin/')) {
        if (method === 'POST' && path === '/api/v1/admin/login') {
          if (!rateLimit(request, 10)) return json(429, { error: 'rate_limited', retry_after_seconds: 60 });
          const body = await readJson(request);
          if (body.__error) return body.__error;
          if (!adminConfigured(env)) return json(503, { error: 'admin_not_configured', message: 'Chưa đặt ADMIN_PASSWORD_HASH trên server.' });
          if (body.username !== adminUser(env) || !(await checkPassword(env, body.password))) {
            return json(401, { error: 'bad_credentials' });
          }
          return json(200, { ok: true, token: await issueToken(env), expires_in_hours: 12 });
        }
        const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
        if (!(await verifyToken(env, token))) return json(401, { error: 'admin_auth_required' });

        if (method === 'GET' && path === '/api/v1/admin/stats') return json(200, await adminStats(db));

        if (method === 'GET' && path === '/api/v1/admin/customers') {
          const q = url.searchParams.get('q') || '';
          const rows = q
            ? await all(db, 'SELECT * FROM customers WHERE name LIKE ? OR phone LIKE ? OR email LIKE ? ORDER BY id DESC', `%${q}%`, `%${q}%`, `%${q}%`)
            : await all(db, 'SELECT * FROM customers ORDER BY id DESC');
          return json(200, { customers: rows });
        }
        if (method === 'POST' && path === '/api/v1/admin/customers') {
          const body = await readJson(request);
          if (body.__error) return body.__error;
          if (hasForbiddenFields(body)) return json(400, { error: 'forbidden_field', message: 'Server không nhận API key của khách.' });
          if (!body.name) return json(400, { error: 'missing_fields', message: 'name là bắt buộc.' });
          const r = await run(
            db,
            'INSERT INTO customers (name, phone, zalo, facebook, email, notes) VALUES (?,?,?,?,?,?)',
            body.name, body.phone || null, body.zalo || null, body.facebook || null, body.email || null, body.notes || null,
          );
          return json(201, await first(db, 'SELECT * FROM customers WHERE id=?', r.lastRowId));
        }
        const custMatch = path.match(/^\/api\/v1\/admin\/customers\/(\d+)$/);
        if (method === 'GET' && custMatch) {
          const c = await first(db, 'SELECT * FROM customers WHERE id=?', Number(custMatch[1]));
          if (!c) return json(404, { error: 'not_found' });
          const keys = await all(db, 'SELECT * FROM keys WHERE customer_id=? ORDER BY id DESC', c.id);
          const pub = [];
          for (const k of keys) pub.push(await publicKeyRow(db, k));
          return json(200, { ...c, keys: pub });
        }
        if (method === 'GET' && path === '/api/v1/admin/keys') {
          const q = url.searchParams.get('q') || '';
          const pkg = url.searchParams.get('package') || '';
          const st = url.searchParams.get('status') || '';
          let rows = await all(db, 'SELECT * FROM keys ORDER BY id DESC');
          if (q) rows = rows.filter((r) => r.key.includes(q) || String(r.customer_id) === q);
          if (pkg) rows = rows.filter((r) => r.package === pkg);
          if (st) rows = rows.filter((r) => r.status === st);
          const withCustomer = [];
          for (const r of rows) {
            withCustomer.push({
              ...(await publicKeyRow(db, r)),
              customer: await first(db, 'SELECT id, name, phone FROM customers WHERE id=?', r.customer_id),
            });
          }
          return json(200, { keys: withCustomer });
        }
        if (method === 'POST' && path === '/api/v1/admin/keys') {
          const body = await readJson(request);
          if (body.__error) return body.__error;
          if (hasForbiddenFields(body)) return json(400, { error: 'forbidden_field' });
          if (!body.customer_id || !PACKAGES[body.package]) return json(400, { error: 'missing_fields', message: 'customer_id và package hợp lệ là bắt buộc.' });
          const cust = await first(db, 'SELECT * FROM customers WHERE id=?', body.customer_id);
          if (!cust) return json(404, { error: 'customer_not_found' });
          const key = generateKey();
          const r = await run(
            db,
            'INSERT INTO keys (key, customer_id, package, status, expires_at, videos_limit) VALUES (?,?,?,?,?,?)',
            key, body.customer_id, body.package, 'unactivated', expiryFor(body.package), PACKAGES[body.package].videos,
          );
          await logEvent(db, r.lastRowId, null, 'created', body.package);
          // Full key is returned ONLY once, at creation, so Hiếu can copy it to the customer.
          return json(201, {
            ...(await publicKeyRow(db, await first(db, 'SELECT * FROM keys WHERE id=?', r.lastRowId))),
            key_full: key,
          });
        }
        const keyIdMatch = path.match(/^\/api\/v1\/admin\/keys\/(\d+)(?:\/(lock|unlock|renew|revoke|change-key))?$/);
        if (keyIdMatch) {
          const id = Number(keyIdMatch[1]);
          const action = keyIdMatch[2];
          const row = await first(db, 'SELECT * FROM keys WHERE id=?', id);
          if (!row) return json(404, { error: 'not_found' });
          if (method === 'GET' && !action) {
            const detail = await adminKeyDetail(db, id);
            return json(200, detail);
          }
          if (method === 'POST' && action === 'lock') {
            await run(db, "UPDATE keys SET status='locked' WHERE id=?", id);
            await logEvent(db, id, null, 'lock');
            return json(200, await publicKeyRow(db, await first(db, 'SELECT * FROM keys WHERE id=?', id)));
          }
          if (method === 'POST' && action === 'unlock') {
            await sweepExpired(db);
            const cur = await first(db, 'SELECT * FROM keys WHERE id=?', id);
            if (cur.status === 'expired') return json(400, { error: 'expired', message: 'Key đã hết hạn — gia hạn thay vì mở khóa.' });
            await run(db, "UPDATE keys SET status='active' WHERE id=?", id);
            await logEvent(db, id, null, 'unlock');
            return json(200, await publicKeyRow(db, await first(db, 'SELECT * FROM keys WHERE id=?', id)));
          }
          if (method === 'POST' && action === 'renew') {
            const body = await readJson(request);
            if (body.__error) return body.__error;
            const months = Number(body.months) || 0;
            const videos = Number(body.videos) || 0;
            const base = row.expires_at && new Date(row.expires_at) > new Date() ? row.expires_at : new Date().toISOString();
            const newExp = months ? addMonths(base, months) : row.expires_at;
            await run(db, "UPDATE keys SET expires_at=?, videos_limit=videos_limit+?, status='active' WHERE id=?", newExp, videos, id);
            await run(
              db,
              'INSERT INTO renewals (key_id, amount_vnd, months_added, videos_added, note) VALUES (?,?,?,?,?)',
              id, body.amount_vnd || null, months, videos, body.note || null,
            );
            await logEvent(db, id, null, 'renew', `+${months} tháng, +${videos} video`);
            return json(200, await publicKeyRow(db, await first(db, 'SELECT * FROM keys WHERE id=?', id)));
          }
          if (method === 'POST' && action === 'revoke') {
            await run(db, "UPDATE keys SET status='revoked' WHERE id=?", id);
            await logEvent(db, id, null, 'revoke');
            return json(200, await publicKeyRow(db, await first(db, 'SELECT * FROM keys WHERE id=?', id)));
          }
          if (method === 'POST' && action === 'change-key') {
            const newKey = generateKey();
            await run(db, 'UPDATE keys SET key=? WHERE id=?', newKey, id);
            await logEvent(db, id, null, 'change-key', 'old key invalidated');
            return json(200, {
              ...(await publicKeyRow(db, await first(db, 'SELECT * FROM keys WHERE id=?', id))),
              key_full: newKey,
            });
          }
        }
        const machMatch = path.match(/^\/api\/v1\/admin\/keys\/(\d+)\/machines\/(\d+)\/revoke$/);
        if (method === 'POST' && machMatch) {
          const r = await run(
            db,
            "UPDATE machines SET deactivated_at=datetime('now') WHERE id=? AND key_id=? AND deactivated_at IS NULL",
            Number(machMatch[2]),
            Number(machMatch[1]),
          );
          if (r.changes === 0) return json(404, { error: 'machine_not_found' });
          await logEvent(db, Number(machMatch[1]), null, 'deactivate', 'revoked by admin');
          return json(200, { ok: true });
        }
        return json(404, { error: 'not_found' });
      }

      // Public app endpoints (rate-limited, BYOK fields rejected)
      if (!rateLimit(request, 60)) return json(429, { error: 'rate_limited', retry_after_seconds: 60 });
      const body = method === 'POST' ? await readJson(request) : {};
      if (body.__error) return body.__error;
      if (hasForbiddenFields(body)) {
        return json(400, { error: 'forbidden_field', message: 'Server licence không nhận API key của khách. API key chỉ lưu trên máy khách.' });
      }
      if (method === 'POST' && path === '/api/v1/activate') return handleActivate(db, body);
      if (method === 'POST' && path === '/api/v1/check') return handleCheck(db, body);
      if (method === 'POST' && path === '/api/v1/usage') return handleUsage(db, body);
      if (method === 'POST' && path === '/api/v1/deactivate') return handleDeactivate(db, body);
      return json(404, { error: 'not_found' });
    } catch (err) {
      console.error('[worker] error', err);
      return json(500, { error: 'internal_error' });
    }
  },
};
