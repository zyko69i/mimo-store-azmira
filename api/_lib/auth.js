import { createHmac, timingSafeEqual } from 'node:crypto';

const COOKIE = 'mimo_session';
function equalSecret(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length === right.length && timingSafeEqual(left, right);
}
function readToken(request) {
  const raw = request.headers.get('cookie') || '';
  const token = raw.split(';').map((x) => x.trim()).find((x) => x.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
  if (!token || !process.env.MIMO_AUTH_SECRET) return null;
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;
  const expected = createHmac('sha256', process.env.MIMO_AUTH_SECRET).update(payload).digest('base64url');
  if (!equalSecret(signature, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!['admin', 'guest'].includes(data.role) || !Number.isFinite(data.exp) || data.exp <= Date.now() / 1000) return null;
    return { role: data.role };
  } catch { return null; }
}
export function sessionFor(request) { return readToken(request); }
export function requireAdmin(request) { return readToken(request)?.role === 'admin'; }
