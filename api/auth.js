// Auth autonome pour le déploiement Render (mots de passe hashés dans Vercel Blob,
// cookie de session httpOnly signé). Utilisé uniquement via server.js.
import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { put, get, blobConfigured } from './_lib/blob.js';
import { json, readJson, clean, rateLimited } from './_lib/http.js';

const scryptAsync = promisify(scrypt);
const ROOT = 'mimo-auth/';
const FILE = 'store.json';
const COOKIE = 'mimo_sid';
const SESSION_DAYS = 7;
const INVITE_DAYS = 14;
const ACCESS = 'private';

const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const normEmail = (e) => String(e || '').trim().toLowerCase();
const configured = () => blobConfigured();
const sessionSecret = () => (process.env.MIMO_SESSION_SECRET || '').trim();
const setupToken = () => (process.env.MIMO_SETUP_TOKEN || '').trim();
const adminEmail = () => normEmail((process.env.ADMIN_EMAIL || '').trim());

function safeEqual(a, b) {
  const ha = createHash('sha256').update(String(a || '')).digest();
  const hb = createHash('sha256').update(String(b || '')).digest();
  return timingSafeEqual(ha, hb);
}

function cookieExtras(request) {
  const url = new URL(request.url);
  const proto = (request.headers.get('x-forwarded-proto') || url.protocol.replace(':', '')).split(',')[0].trim();
  const secure = proto === 'https';
  return `Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

function setCookie(token, request, maxAgeSec) {
  return `${COOKIE}=${token}; ${cookieExtras(request)}; Max-Age=${maxAgeSec}`;
}

function clearCookie(request) {
  return `${COOKIE}=; ${cookieExtras(request)}; Max-Age=0`;
}

function readCookie(request) {
  const raw = request.headers.get('cookie') || '';
  const m = raw.split(';').map((s) => s.trim()).find((s) => s.startsWith(COOKIE + '='));
  return m ? decodeURIComponent(m.slice(COOKIE.length + 1)) : '';
}

async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 64);
  return salt.toString('hex') + ':' + Buffer.from(hash).toString('hex');
}

async function checkPassword(password, stored) {
  const [saltHex, hashHex] = String(stored || '').split(':');
  if (!saltHex || !hashHex) return false;
  const hash = await scryptAsync(password, Buffer.from(saltHex, 'hex'), 64);
  const a = Buffer.from(hash);
  const b = Buffer.from(hashHex, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

function signSession(user) {
  const exp = Date.now() + SESSION_DAYS * 86400 * 1000;
  const payload = Buffer.from(JSON.stringify({ sub: user.id, exp }), 'utf8').toString('base64url');
  const sig = createHmac('sha256', sessionSecret()).update(payload).digest('base64url');
  return payload + '.' + sig;
}

function parseSessionToken(token) {
  if (!token || !sessionSecret()) return null;
  const [payload, sig] = String(token).split('.');
  if (!payload || !sig) return null;
  const expected = createHmac('sha256', sessionSecret()).update(payload).digest('base64url');
  if (!safeEqual(sig, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data?.sub || !data.exp || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

let cache = { at: 0, store: null };
let writeQueue = Promise.resolve();

const emptyStore = () => ({ users: [], invites: [] });

async function readStore() {
  if (cache.store && Date.now() - cache.at < 2000) return cache.store;
  if (!configured()) throw Object.assign(new Error('Stockage d’authentification indisponible (Vercel Blob).'), { status: 503 });
  try {
    const r = await get(ROOT + FILE, { access: ACCESS, useCache: false });
    if (!r || r.statusCode !== 200) {
      cache = { at: Date.now(), store: emptyStore() };
      return cache.store;
    }
    const raw = await new Response(r.stream).text();
    const data = raw ? JSON.parse(raw) : emptyStore();
    cache = { at: Date.now(), store: { users: data.users || [], invites: data.invites || [] } };
    return cache.store;
  } catch (e) {
    if (e.status) throw e;
    cache = { at: Date.now(), store: emptyStore() };
    return cache.store;
  }
}

async function writeStore(store) {
  if (!configured()) throw Object.assign(new Error('Stockage d’authentification indisponible (Vercel Blob).'), { status: 503 });
  await put(ROOT + FILE, JSON.stringify(store), {
    access: ACCESS, addRandomSuffix: false, allowOverwrite: true,
    contentType: 'application/json', cacheControlMaxAge: 0,
  });
  cache = { at: Date.now(), store };
}

function locked(fn) {
  const run = writeQueue.then(fn, fn);
  writeQueue = run.then(() => undefined, () => undefined);
  return run;
}

function publicUser(u) {
  return { id: u.id, email: u.email, role: u.role, createdAt: u.createdAt };
}

function hasAdmin(store) {
  return store.users.some((u) => u.role === 'admin' && !u.disabledAt);
}

export async function getSession(request) {
  if (!sessionSecret()) return null;
  const parsed = parseSessionToken(readCookie(request));
  if (!parsed) return null;
  const store = await readStore();
  // Accès « cet appareil » : valable uniquement tant qu'aucun administrateur n'existe
  // (ex. stockage d'authentification suspendu). Dès qu'un admin est créé, il est refusé.
  if (parsed.sub === DEVICE_SUB) return hasAdmin(store) ? null : { ...DEVICE_USER };
  const user = store.users.find((u) => u.id === parsed.sub && !u.disabledAt);
  return user ? publicUser(user) : null;
}

const DEVICE_SUB = 'device-local';
const DEVICE_USER = { id: DEVICE_SUB, email: 'cet appareil', role: 'admin', device: true };

function sessionResponse(status, body, request, user) {
  const headers = {};
  if (user) headers['Set-Cookie'] = setCookie(signSession(user), request, SESSION_DAYS * 86400);
  return json(status, body, headers);
}

export async function handleAuth(request) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();
  const action = path.slice('/api/auth'.length).replace(/^\//, '') || 'status';

  if (method === 'GET' && (action === 'status' || action === 'setup-status')) {
    try {
      const store = await readStore();
      return json(200, { needsSetup: !hasAdmin(store), emailLocked: !!adminEmail() });
    } catch (e) {
      return json(e.status || 500, { error: e.message || 'Statut indisponible.', needsSetup: true });
    }
  }

  // POST /api/auth/device : ouvre la boutique sans mot de passe tant qu'aucun admin n'existe.
  if (method === 'POST' && action === 'device') {
    if (rateLimited(request, 20)) return json(429, { error: 'Trop de tentatives, patientez une minute.' });
    if (!sessionSecret()) return json(503, { error: 'La session n’est pas configurée (MIMO_SESSION_SECRET).' });
    try {
      const store = await readStore();
      if (hasAdmin(store)) return json(409, { error: 'Un administrateur existe déjà. Connectez-vous.' });
      return sessionResponse(200, { user: { ...DEVICE_USER } }, request, { id: DEVICE_SUB });
    } catch (e) {
      return json(e.status || 500, { error: e.message || 'Accès impossible.' });
    }
  }

  if (method === 'GET' && action === 'invite-info') {
    const token = url.searchParams.get('token') || '';
    if (!token) return json(400, { error: 'Jeton manquant.' });
    try {
      const store = await readStore();
      const inv = store.invites.find((i) => i.token && safeEqual(i.token, token));
      if (!inv || inv.revokedAt) return json(404, { error: 'Invitation introuvable ou révoquée.' });
      if (inv.acceptedAt) return json(409, { error: 'Cette invitation a déjà été utilisée.' });
      if (inv.expiresAt && new Date(inv.expiresAt).getTime() < Date.now()) return json(410, { error: 'Cette invitation a expiré.' });
      return json(200, { email: inv.email, expiresAt: inv.expiresAt });
    } catch (e) {
      return json(e.status || 500, { error: e.message || 'Invitation illisible.' });
    }
  }

  if (method === 'GET' && action === 'me') {
    const user = await getSession(request);
    if (!user) return json(401, { error: 'Connexion requise.' });
    return json(200, { user });
  }

  if (method === 'POST' && action === 'logout') {
    return json(200, { ok: true }, { 'Set-Cookie': clearCookie(request) });
  }

  if (method === 'POST' && action === 'login') {
    if (rateLimited(request, 12)) return json(429, { error: 'Trop de tentatives, patientez une minute.' });
    if (!sessionSecret()) return json(503, { error: 'La session n’est pas configurée (MIMO_SESSION_SECRET).' });
    const body = await readJson(request);
    const email = normEmail(body.email);
    const password = String(body.password || '');
    if (!emailOk(email) || password.length < 8) return json(400, { error: 'E-mail ou mot de passe invalide.' });
    const store = await readStore();
    const user = store.users.find((u) => u.email === email && !u.disabledAt);
    const ok = user && await checkPassword(password, user.password);
    if (!ok) return json(401, { error: 'E-mail ou mot de passe incorrect.' });
    return sessionResponse(200, { user: publicUser(user) }, request, user);
  }

  if (method === 'POST' && action === 'setup') {
    if (rateLimited(request, 8)) return json(429, { error: 'Trop de tentatives, patientez une minute.' });
    if (!sessionSecret() || !setupToken()) return json(503, { error: 'L’installation n’est pas configurée.' });
    const body = await readJson(request);
    const token = String(body.token || '');
    const email = normEmail(body.email);
    const password = String(body.password || '');
    if (!safeEqual(token, setupToken())) return json(403, { error: 'Jeton d’installation invalide.' });
    if (!emailOk(email)) return json(400, { error: 'E-mail invalide.' });
    if (password.length < 8) return json(400, { error: 'Le mot de passe doit faire au moins 8 caractères.' });
    const lockedEmail = adminEmail();
    if (lockedEmail && !safeEqual(email, lockedEmail)) {
      return json(403, { error: 'Cet e-mail ne correspond pas à l’adresse administrateur prévue.' });
    }
    try {
      const user = await locked(async () => {
        const store = await readStore();
        if (hasAdmin(store)) throw Object.assign(new Error('Un administrateur existe déjà. Connectez-vous.'), { status: 409 });
        if (store.users.some((u) => u.email === email)) throw Object.assign(new Error('Cet e-mail est déjà utilisé.'), { status: 409 });
        const row = {
          id: randomBytes(16).toString('hex'), email, password: await hashPassword(password),
          role: 'admin', createdAt: new Date().toISOString(),
        };
        store.users.push(row);
        await writeStore(store);
        return row;
      });
      return sessionResponse(200, { user: publicUser(user) }, request, user);
    } catch (e) {
      return json(e.status || 500, { error: e.message || 'Installation impossible.' });
    }
  }

  if (method === 'POST' && action === 'accept') {
    if (rateLimited(request, 10)) return json(429, { error: 'Trop de tentatives, patientez une minute.' });
    if (!sessionSecret()) return json(503, { error: 'La session n’est pas configurée.' });
    const body = await readJson(request);
    const token = String(body.token || '');
    const password = String(body.password || '');
    if (!token || password.length < 8) return json(400, { error: 'Jeton ou mot de passe invalide (8 caractères minimum).' });
    try {
      const user = await locked(async () => {
        const store = await readStore();
        const inv = store.invites.find((i) => i.token && safeEqual(i.token, token));
        if (!inv || inv.revokedAt) throw Object.assign(new Error('Invitation introuvable ou révoquée.'), { status: 404 });
        if (inv.acceptedAt) throw Object.assign(new Error('Cette invitation a déjà été utilisée.'), { status: 409 });
        if (inv.expiresAt && new Date(inv.expiresAt).getTime() < Date.now()) throw Object.assign(new Error('Cette invitation a expiré.'), { status: 410 });
        if (store.users.some((u) => u.email === inv.email && !u.disabledAt)) {
          throw Object.assign(new Error('Un compte existe déjà pour cet e-mail.'), { status: 409 });
        }
        const row = {
          id: randomBytes(16).toString('hex'), email: inv.email, password: await hashPassword(password),
          role: inv.role || 'member', createdAt: new Date().toISOString(), invitedBy: inv.createdBy || '',
        };
        inv.acceptedAt = new Date().toISOString();
        store.users.push(row);
        await writeStore(store);
        return row;
      });
      return sessionResponse(200, { user: publicUser(user) }, request, user);
    } catch (e) {
      return json(e.status || 500, { error: e.message || 'Invitation impossible à accepter.' });
    }
  }

  const me = await getSession(request);
  if (!me) return json(401, { error: 'Connexion requise.' });

  if (method === 'GET' && action === 'team') {
    if (me.role !== 'admin') return json(403, { error: 'Réservé à l’administrateur.' });
    const store = await readStore();
    const origin = url.origin;
    return json(200, {
      members: store.users.filter((u) => !u.disabledAt).map(publicUser),
      invites: store.invites.filter((i) => !i.acceptedAt && !i.revokedAt).map((i) => ({
        id: i.id, email: i.email, createdAt: i.createdAt, expiresAt: i.expiresAt,
        url: `${origin}/#/invitation?token=${encodeURIComponent(i.token)}`,
      })),
    });
  }

  if (method === 'POST' && action === 'invite') {
    if (me.role !== 'admin') return json(403, { error: 'Réservé à l’administrateur.' });
    if (rateLimited(request, 20)) return json(429, { error: 'Trop d’invitations, patientez une minute.' });
    const body = await readJson(request);
    const email = normEmail(body.email);
    if (!emailOk(email)) return json(400, { error: 'E-mail invalide.' });
    try {
      const invite = await locked(async () => {
        const store = await readStore();
        if (store.users.some((u) => u.email === email && !u.disabledAt)) {
          throw Object.assign(new Error('Cette personne a déjà un compte.'), { status: 409 });
        }
        store.invites = store.invites.filter((i) => !(i.email === email && !i.acceptedAt && !i.revokedAt && !(i.expiresAt && new Date(i.expiresAt).getTime() < Date.now())));
        const token = randomBytes(24).toString('hex');
        const row = {
          id: randomBytes(12).toString('hex'), email, token, role: 'member',
          createdAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + INVITE_DAYS * 86400 * 1000).toISOString(),
          createdBy: me.id,
        };
        store.invites.push(row);
        await writeStore(store);
        return row;
      });
      const inviteUrl = `${url.origin}/#/invitation?token=${encodeURIComponent(invite.token)}`;
      return json(200, { ok: true, id: invite.id, email: invite.email, expiresAt: invite.expiresAt, url: inviteUrl });
    } catch (e) {
      return json(e.status || 500, { error: e.message || 'Invitation impossible.' });
    }
  }

  if (method === 'POST' && action === 'revoke-invite') {
    if (me.role !== 'admin') return json(403, { error: 'Réservé à l’administrateur.' });
    const body = await readJson(request);
    const id = clean(body.id, 80);
    await locked(async () => {
      const store = await readStore();
      const inv = store.invites.find((i) => i.id === id);
      if (inv && !inv.acceptedAt) inv.revokedAt = new Date().toISOString();
      await writeStore(store);
    });
    return json(200, { ok: true });
  }

  if (method === 'POST' && action === 'revoke-member') {
    if (me.role !== 'admin') return json(403, { error: 'Réservé à l’administrateur.' });
    const body = await readJson(request);
    const id = clean(body.id, 80);
    if (id === me.id) return json(400, { error: 'Vous ne pouvez pas retirer votre propre compte.' });
    try {
      await locked(async () => {
        const store = await readStore();
        const user = store.users.find((u) => u.id === id && !u.disabledAt);
        if (!user) throw Object.assign(new Error('Membre introuvable.'), { status: 404 });
        if (user.role === 'admin' && store.users.filter((u) => u.role === 'admin' && !u.disabledAt).length < 2) {
          throw Object.assign(new Error('Impossible de retirer le dernier administrateur.'), { status: 400 });
        }
        user.disabledAt = new Date().toISOString();
        await writeStore(store);
      });
      return json(200, { ok: true });
    } catch (e) {
      return json(e.status || 500, { error: e.message || 'Retrait impossible.' });
    }
  }

  return json(404, { error: 'Route d’authentification inconnue.' });
}

