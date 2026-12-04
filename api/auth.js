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

export async function GET(request) {
  const session = readToken(request);
  return json(200, { authenticated: !!session, role: session?.role || null });
}
export async function POST(request) {
  if (rateLimited(request, 10)) return json(429, { error: 'Trop de tentatives. Réessaie dans une minute.' });
  if (!process.env.MIMO_AUTH_SECRET || !process.env.MIMO_ADMIN_PASSWORD || !process.env.MIMO_GUEST_PASSWORD) {
    return json(503, { error: 'Authentification non configurée sur le serveur.' });
  }
  try {
    const body = await readJson(request, 4000);
    const username = clean(body.username, 30).toLowerCase();
    const password = String(body.password || '');
    const role = username === 'admin' && equalSecret(password, process.env.MIMO_ADMIN_PASSWORD) ? 'admin'
      : username === 'invite' && equalSecret(password, process.env.MIMO_GUEST_PASSWORD) ? 'guest' : null;
    if (!role) return json(401, { error: 'Identifiant ou mot de passe incorrect.' });
    const token = makeToken(role);
    return json(200, { authenticated: true, role }, {
      'Set-Cookie': COOKIE + '=' + token + '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=' + SESSION_SECONDS,
    });
  } catch (e) {
    return json(e.status || 400, { error: e.message || 'Connexion impossible.' });
  }
}
export async function DELETE() {
  return json(200, { authenticated: false }, {
    'Set-Cookie': COOKIE + '=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0',
  });
}
