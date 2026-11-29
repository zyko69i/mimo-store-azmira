import { createHmac, timingSafeEqual } from 'node:crypto';
import { json, readJson, clean, rateLimited } from './_lib/http.js';

const COOKIE = 'mimo_session';
const SESSION_SECONDS = 8 * 60 * 60;

function equalSecret(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length === right.length && timingSafeEqual(left, right);
}
function sign(value) {
  return createHmac('sha256', process.env.MIMO_AUTH_SECRET).update(value).digest('base64url');
}
function makeToken(role) {
  const payload = Buffer.from(JSON.stringify({ role, exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS })).toString('base64url');
  return payload + '.' + sign(payload);
}
function readToken(request) {
  const raw = request.headers.get('cookie') || '';
  const token = raw.split(';').map((x) => x.trim()).find((x) => x.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
  if (!token || !process.env.MIMO_AUTH_SECRET) return null;
  const [payload, signature] = token.split('.');
  if (!payload || !signature || !equalSecret(signature, sign(payload))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!['admin', 'guest'].includes(data.role) || !Number.isFinite(data.exp) || data.exp <= Date.now() / 1000) return null;
    return { role: data.role };
  } catch { return null; }
}
export function sessionFor(request) { return readToken(request); }
export function requireAdmin(request) { return readToken(request)?.role === 'admin'; }

export function requireAdmin(request) { return readToken(request)?.role === 'admin'; }
