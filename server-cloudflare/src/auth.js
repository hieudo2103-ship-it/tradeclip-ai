// Admin auth — Hiếu only. Web Crypto (no Node imports; works in Workers).
// No password is hardcoded. Configure via environment:
//   ADMIN_USER            (default: hieu, set in wrangler.toml [vars])
//   ADMIN_PASSWORD_HASH   SHA-256 hex of the admin password (REQUIRED, secret)
//   ADMIN_TOKEN_SECRET    secret for signing session tokens (secret)
// Set secrets with:  wrangler secret put ADMIN_PASSWORD_HASH
//                    wrangler secret put ADMIN_TOKEN_SECRET
// Local dev: copy .dev.vars.example to .dev.vars and fill in.
// Rotate by changing the secret and re-deploying. Tokens expire after 12h.

const enc = new TextEncoder();
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

export function adminUser(env) {
  return env.ADMIN_USER || 'hieu';
}
export function adminConfigured(env) {
  return Boolean(env.ADMIN_PASSWORD_HASH);
}
async function sha256Hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export async function checkPassword(env, password) {
  const expected = env.ADMIN_PASSWORD_HASH;
  if (!expected || typeof password !== 'string') return false;
  const got = await sha256Hex(password);
  if (got.length !== expected.length) return false;
  // Constant-time-ish compare (byte loop, no early exit on value).
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ expected.toLowerCase().charCodeAt(i);
  return diff === 0;
}
function b64url(bytes) {
  const bin = String.fromCharCode(...bytes);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64url(s) {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
async function hmacKey(env) {
  return crypto.subtle.importKey(
    'raw',
    enc.encode(env.ADMIN_TOKEN_SECRET || 'ephemeral-dev-only-secret'),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}
export async function issueToken(env) {
  const payload = JSON.stringify({ u: adminUser(env), exp: Date.now() + TOKEN_TTL_MS });
  const b64 = b64url(enc.encode(payload));
  const key = await hmacKey(env);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(b64));
  return `${b64}.${b64url(new Uint8Array(sig))}`;
}
export async function verifyToken(env, token) {
  if (typeof token !== 'string') return false;
  const [b64, sig] = token.split('.');
  if (!b64 || !sig) return false;
  try {
    const key = await hmacKey(env);
    const ok = await crypto.subtle.verify('HMAC', key, unb64url(sig), enc.encode(b64));
    if (!ok) return false;
    const payload = JSON.parse(new TextDecoder().decode(unb64url(b64)));
    return payload.u === adminUser(env) && payload.exp > Date.now();
  } catch {
    return false;
  }
}
