// Admin auth — Hiếu only.
// No password is hardcoded here. Configure via environment:
//   ADMIN_USER            (default: hieu)
//   ADMIN_PASSWORD_HASH   SHA-256 hex of the admin password (REQUIRED for login)
//   ADMIN_TOKEN_SECRET    secret for signing session tokens (random per start if unset)
// Set the hash with:  printf '%s' 'your-password' | sha256sum
// Rotate by changing the env var and restarting. Tokens expire after 12h.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const ADMIN_USER = process.env.ADMIN_USER || 'hieu';
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const secret = process.env.ADMIN_TOKEN_SECRET || randomBytes(32).toString('hex');
if (!process.env.ADMIN_TOKEN_SECRET) {
  console.warn('[auth] ADMIN_TOKEN_SECRET not set — using an ephemeral secret; admin tokens will not survive a restart.');
}

export function adminConfigured() {
  return Boolean(process.env.ADMIN_PASSWORD_HASH);
}
function sha256Hex(s) {
  return createHash('sha256').update(s, 'utf8').digest('hex');
}
export function checkPassword(password) {
  const expected = process.env.ADMIN_PASSWORD_HASH;
  if (!expected || typeof password !== 'string') return false;
  const got = sha256Hex(password);
  if (got.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(expected.toLowerCase()));
}
export function issueToken() {
  const payload = JSON.stringify({ u: ADMIN_USER, exp: Date.now() + TOKEN_TTL_MS });
  const b64 = Buffer.from(payload).toString('base64url');
  const sig = createHmac('sha256', secret).update(b64).digest('base64url');
  return `${b64}.${sig}`;
}
export function verifyToken(token) {
  if (typeof token !== 'string') return false;
  const [b64, sig] = token.split('.');
  if (!b64 || !sig) return false;
  const expected = createHmac('sha256', secret).update(b64).digest('base64url');
  if (sig.length !== expected.length) return false;
  if (!timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
  try {
    const payload = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    return payload.u === ADMIN_USER && payload.exp > Date.now();
  } catch { return false; }
}
