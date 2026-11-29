// End-to-end test for the Cloudflare Worker (local wrangler dev + local D1).
// Run: npm test   (from server-cloudflare/)
// Spawns `wrangler dev --local` on a temp port, runs the same flow as
// ../server/test/test-server.js (public + admin APIs), then kills it.
// Requires wrangler (npx downloads it once; no Cloudflare account needed
// for --local). Uses ONLY clearly-marked test data. No real customer data.
// Note: this test wipes .wrangler/ first, so every run starts from a
// fresh local D1. It also applies migrations explicitly before starting
// dev — `wrangler dev --local` does NOT reliably apply them on its own
// (a fresh local D1 has no tables until `migrations apply` runs).
import { spawn, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 34568;
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'test-admin-password-do-not-use-in-prod';
const HASH = createHash('sha256').update(PASSWORD).digest('hex');

let passed = 0;
let failed = 0;
function check(name, cond, extra = '') {
  if (cond) {
    passed++;
    console.log(`  PASS ${name}`);
  } else {
    failed++;
    console.log(`  FAIL ${name} ${extra}`);
  }
}
async function req(path, opts = {}) {
  const r = await fetch(BASE + path, {
    ...opts,
    headers: { 'content-type': 'application/json', ...(opts.headers || {}) },
  });
  let body = {};
  try {
    body = await r.json();
  } catch {}
  return { status: r.status, body };
}
async function waitHealth(proc) {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(BASE + '/health');
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('wrangler dev did not start');
}
function d1Local(sql) {
  execSync(
    `npx --yes wrangler d1 execute tradeclip-licence --local --command ${JSON.stringify(sql)}`,
    { cwd: dir, stdio: 'pipe' },
  );
}

// Fresh local D1 + no stale dev server on the test port. A previous
// `wrangler dev` can survive proc.kill() (workerd child), so free the
// port first; otherwise waitHealth would hit the old server.
try {
  execSync(`fuser -k ${PORT}/tcp`, { stdio: 'ignore' });
} catch {}
rmSync(join(dir, '.wrangler'), { recursive: true, force: true });
execSync('npx --yes wrangler d1 migrations apply tradeclip-licence --local', {
  cwd: dir,
  stdio: 'pipe',
});

// .dev.vars with test-only credentials (deleted after the run).
const devVarsPath = join(dir, '.dev.vars');
const hadDevVars = existsSync(devVarsPath);
writeFileSync(
  devVarsPath,
  `ADMIN_USER=hieu\nADMIN_PASSWORD_HASH=${HASH}\nADMIN_TOKEN_SECRET=test-secret-only\nSEED_DEMO=false\n`,
);

const proc = spawn(
  'npx',
  ['--yes', 'wrangler', 'dev', '--local', '--port', String(PORT), '--ip', '127.0.0.1'],
  { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], detached: true },
);
let stderr = '';
proc.stderr.on('data', (d) => {
  stderr += d;
});
proc.stdout.on('data', () => {});
try {
  await waitHealth(proc);
  console.log('== public: health ==');
  const health = await req('/health');
  check('health ok', health.status === 200 && health.body.scope === 'key+customer only', JSON.stringify(health.body));

  console.log('== admin login ==');
  const badLogin = await req('/api/v1/admin/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'hieu', password: 'wrong' }),
  });
  check('wrong admin password rejected', badLogin.status === 401);
  const login = await req('/api/v1/admin/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'hieu', password: PASSWORD }),
  });
  check('admin login ok', login.status === 200 && Boolean(login.body.token), JSON.stringify(login.body));
  const token = login.body.token;
  const noAuth = await req('/api/v1/admin/stats');
  check('admin stats without token rejected', noAuth.status === 401);
  const H = { Authorization: `Bearer ${token}` };

  console.log('== admin: create customer + key ==');
  const cust = await req('/api/v1/admin/customers', {
    method: 'POST',
    headers: H,
    body: JSON.stringify({ name: 'Khách Test', phone: '0901111222', zalo: '0901111222' }),
  });
  check('create customer', cust.status === 201 && cust.body.id, JSON.stringify(cust.body));
  const created = await req('/api/v1/admin/keys', {
    method: 'POST',
    headers: H,
    body: JSON.stringify({ customer_id: cust.body.id, package: 'pro_1m' }),
  });
  check('create Pro 1m key', created.status === 201 && created.body.key_full?.startsWith('AVT-'), JSON.stringify(created.body));
  const key = created.body.key_full;
  const keyId = created.body.id;
  check('key starts unactivated', created.body.status === 'unactivated');

  console.log('== app: activate / check / usage ==');
  const wrong = await req('/api/v1/activate', {
    method: 'POST',
    body: JSON.stringify({ key: 'AVT-XXXX-XXXX-XXXX', hardware_id: 'HW-1' }),
  });
  check('wrong key rejected (404)', wrong.status === 404 && wrong.body.error === 'invalid_key');
  const act1 = await req('/api/v1/activate', {
    method: 'POST',
    body: JSON.stringify({ key, hardware_id: 'HW-1', machine_label: 'PC-Test' }),
  });
  check(
    'activate on machine 1',
    act1.status === 200 && act1.body.package === 'pro_1m' && act1.body.videos_left === 100,
    JSON.stringify(act1.body),
  );
  const act2 = await req('/api/v1/activate', {
    method: 'POST',
    body: JSON.stringify({ key, hardware_id: 'HW-2' }),
  });
  check('2nd machine rejected — 1 key = 1 machine', act2.status === 403 && act2.body.error === 'machine_limit', JSON.stringify(act2.body));
  const chk = await req('/api/v1/check', {
    method: 'POST',
    body: JSON.stringify({ key, hardware_id: 'HW-1' }),
  });
  check('check ok on registered machine', chk.status === 200 && chk.body.machine_registered === true);
  const use = await req('/api/v1/usage', {
    method: 'POST',
    body: JSON.stringify({ key, hardware_id: 'HW-1', videos: 2 }),
  });
  check('usage 2 videos counted', use.status === 200 && use.body.videos_used === 2 && use.body.videos_left === 98, JSON.stringify(use.body));
  const byok = await req('/api/v1/check', {
    method: 'POST',
    body: JSON.stringify({ key, hardware_id: 'HW-1', api_key: 'sk-secret' }),
  });
  check('BYOK API key in body rejected', byok.status === 400 && byok.body.error === 'forbidden_field');

  console.log('== admin: lock / unlock / renew / transfer ==');
  const lock = await req(`/api/v1/admin/keys/${keyId}/lock`, { method: 'POST', headers: H });
  check('lock key', lock.status === 200 && lock.body.status === 'locked');
  const lockedAct = await req('/api/v1/activate', {
    method: 'POST',
    body: JSON.stringify({ key, hardware_id: 'HW-1' }),
  });
  check('locked key cannot activate', lockedAct.status === 403 && lockedAct.body.error === 'locked');
  const unlock = await req(`/api/v1/admin/keys/${keyId}/unlock`, { method: 'POST', headers: H });
  check('unlock key', unlock.status === 200 && unlock.body.status === 'active');
  const deact = await req('/api/v1/deactivate', {
    method: 'POST',
    body: JSON.stringify({ key, hardware_id: 'HW-1' }),
  });
  check('deactivate machine (transfer slot)', deact.status === 200);
  const actNew = await req('/api/v1/activate', {
    method: 'POST',
    body: JSON.stringify({ key, hardware_id: 'HW-2' }),
  });
  check('activate on new machine after transfer', actNew.status === 200, JSON.stringify(actNew.body));
  const renew = await req(`/api/v1/admin/keys/${keyId}/renew`, {
    method: 'POST',
    headers: H,
    body: JSON.stringify({ months: 1, videos: 50, amount_vnd: 299000 }),
  });
  check('renew +1 month +50 videos', renew.status === 200 && renew.body.videos_limit === 150, JSON.stringify(renew.body));
  const detail = await req(`/api/v1/admin/keys/${keyId}`, { headers: H });
  check(
    'key detail has machines + history + renewals',
    detail.status === 200 && detail.body.machines.length >= 1 && detail.body.history.length >= 3 && detail.body.renewals.length === 1,
    JSON.stringify(detail.body).slice(0, 300),
  );
  const stats = await req('/api/v1/admin/stats', { headers: H });
  check('stats: 1 customer, 1 active key', stats.status === 200 && stats.body.total_customers === 1 && stats.body.active_keys === 1, JSON.stringify(stats.body));
  const list = await req('/api/v1/admin/keys?q=AVT', { headers: H });
  check('list/search keys (masked)', list.status === 200 && list.body.keys.length === 1 && !list.body.keys[0].key, JSON.stringify(list.body).slice(0, 200));

  console.log('== admin: expired key ==');
  const cust2 = await req('/api/v1/admin/customers', {
    method: 'POST',
    headers: H,
    body: JSON.stringify({ name: 'Khách Test 2' }),
  });
  const k2 = await req('/api/v1/admin/keys', {
    method: 'POST',
    headers: H,
    body: JSON.stringify({ customer_id: cust2.body.id, package: 'trial_7d' }),
  });
  // Force-expire k2 via local D1, then check activation is blocked.
  d1Local(`UPDATE keys SET expires_at = datetime('now','-1 day') WHERE id=${k2.body.id}`);
  const expiredAct = await req('/api/v1/activate', {
    method: 'POST',
    body: JSON.stringify({ key: k2.body.key_full, hardware_id: 'HW-8' }),
  });
  check('expired key cannot activate', expiredAct.status === 403 && expiredAct.body.error === 'expired', JSON.stringify(expiredAct.body));
  const revoke = await req(`/api/v1/admin/keys/${k2.body.id}/revoke`, { method: 'POST', headers: H });
  check('revoke key', revoke.status === 200 && revoke.body.status === 'revoked');
  const revokedAct = await req('/api/v1/activate', {
    method: 'POST',
    body: JSON.stringify({ key: k2.body.key_full, hardware_id: 'HW-9' }),
  });
  check('revoked key cannot activate', revokedAct.status === 403 && revokedAct.body.error === 'revoked');
} finally {
  // Kill the whole process group (wrangler + workerd children).
  try {
    process.kill(-proc.pid, 'SIGKILL');
  } catch {
    proc.kill();
  }
  await new Promise((r) => setTimeout(r, 500));
  if (!hadDevVars) rmSync(devVarsPath, { force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
if (failed || stderr.includes('Error')) {
  console.log('STDERR:', stderr.slice(0, 2000));
  process.exit(1);
}
