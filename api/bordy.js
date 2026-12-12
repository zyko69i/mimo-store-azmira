// Envoi d'une copie de fiche à Bordy (webhook signé). Photos : déposées dans le Blob PRIVÉ et
// servies à Bordy par un lien signé et temporaire (7 jours), puis effacées.
import { createHmac, randomBytes } from 'node:crypto';
import { put, get, list, del, blobConfigured } from './_lib/blob.js';
import { createHash, timingSafeEqual } from 'node:crypto';
import { json, readJson, clean, rateLimited } from './_lib/http.js';
import { getAllStatuses, setPlatformStatus, setReception, deleteStatus, ackStatuses, isMarketplace, isStatus, isReceptionStatus, normalizePlatforms } from './_lib/syncStatus.js';

const DEFAULT_WEBHOOK = 'https://api2.cursor.sh/automations/webhook/e6b83812-0d55-5b46-ae7a-10f902d71082';
// Connexion AZMIRI dédiée si les variables sont posées, sinon la config Render déjà en place (BORDY_*).
// La routine de publication de Bordy (adresse ci-dessus) est la seule cible des fiches, signée avec BORDY_WEBHOOK_SECRET
// (comme avant le 09/12 : les variables AZMIRI_* ne détournent plus l'envoi vers une autre adresse ou un autre secret).
const webhookUrl = () => (process.env.MIMO_WEBHOOK_URL_OVERRIDE || DEFAULT_WEBHOOK).trim(); // l'override ne sert qu'aux tests
const secretSource = () => (process.env.BORDY_WEBHOOK_SECRET || '').trim() ? 'BORDY' : (process.env.AZMIRI_WEBHOOK_SECRET || '').trim() ? 'AZMIRI' : 'aucun';
const secret = () => (process.env.BORDY_WEBHOOK_SECRET || process.env.AZMIRI_WEBHOOK_SECRET || '').trim();
const configuredBlob = () => blobConfigured();

function asJpegBuffer(data) {
  const s = String(data || '');
  const m = s.match(/^data:image\/(?:jpeg|jpg|png|webp);base64,(.+)$/i);
  if (m) return Buffer.from(m[1], 'base64');
  if (/^https:\/\//i.test(s)) return null;
  throw Object.assign(new Error('Photo invalide.'), { status: 400 });
}

const MEDIA_TTL = 7 * 24 * 60 * 60; // secondes
const mediaSig = (pathname, exp) => createHmac('sha256', 'mimo-media-v1:' + secret()).update(`${pathname}.${exp}`).digest('hex').slice(0, 40);

function publicOrigin(request) {
  const env = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
  if (env) return env;
  try { return new URL(request.url).origin; } catch { return 'https://mimo-store.onrender.com'; }
}

async function publicPhotoUrl(request, itemId, index, data) {
  const raw = String(data || '');
  if (/^https:\/\//i.test(raw)) return raw.slice(0, 2000);
  if (!configuredBlob()) throw Object.assign(new Error('Stockage indisponible pour envoyer les photos à AZMIRI.'), { status: 503 });
  if (!secret()) throw Object.assign(new Error('Le secret du webhook AZMIRI n’est pas configuré.'), { status: 503 });
  const buf = asJpegBuffer(raw);
  if (!buf || buf.length > 1_800_000) throw Object.assign(new Error('Photo trop lourde.'), { status: 413 });
  const safeId = String(itemId || 'fiche').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'fiche';
  const name = `mimo-bordy/${safeId}/${Date.now()}-${index}-${randomBytes(6).toString('hex')}.jpg`;
  // Le store Vercel Blob est privé : un dépôt « public » échouait (cause de « Bordy ne reçoit rien »).
  const stored = await put(name, buf, {
    access: 'private',
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: 'image/jpeg',
  });
  const pathname = stored?.pathname || name;
  const exp = Math.floor(Date.now() / 1000) + MEDIA_TTL;
  return `${publicOrigin(request)}/api/bordy/media?p=${encodeURIComponent(pathname)}&e=${exp}&s=${mediaSig(pathname, exp)}`;
}

// Lien signé pour que Bordy télécharge la photo (aucune session requise, expire au bout de 7 jours).
export async function GET_MEDIA(request) {
  try {
    const url = new URL(request.url);
    const p = url.searchParams.get('p') || '';
    const e = +(url.searchParams.get('e') || 0);
    const sig = url.searchParams.get('s') || '';
    if (!secret() || !/^mimo-bordy\/[a-zA-Z0-9_\-/.]+\.jpg$/.test(p) || p.includes('..')) return json(400, { error: 'Lien invalide.' });
    if (!e || e < Date.now() / 1000) return json(410, { error: 'Lien expiré.' });
    if (!safeEqual(sig, mediaSig(p, e))) return json(403, { error: 'Signature invalide.' });
    const r = await get(p, { access: 'private' });
    if (!r || r.statusCode !== 200) return json(404, { error: 'Photo introuvable.' });
    return new Response(r.stream, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600' } });
  } catch (err) {
    return json(500, { error: 'Lecture de la photo impossible.' });
  }
}

async function postOnce(rawBody, key) {
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac('sha256', key).update(`${t}.${rawBody}`).digest('hex');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20_000);
  try {
    return await fetch(webhookUrl(), {
      method: 'POST',
      // Même signature (t=<secondes>,v1=<HMAC-SHA256 de "t.corps">) sous les deux noms d'en-tête :
      // X-Azmira-Signature est celui que vérifie la routine de publication.
      headers: { 'Content-Type': 'application/json', 'X-Mimo-Signature': `t=${t},v1=${v1}`, 'X-Azmira-Signature': `t=${t},v1=${v1}` },
      body: rawBody,
      signal: ctl.signal,
    });
  } finally { clearTimeout(timer); }
}

// Envoi signé au webhook de Bordy, avec 2 nouveaux essais si le réseau ou le webhook flanche.
async function signAndPost(payload) {
  const key = secret();
  if (!key) throw Object.assign(new Error('Le secret du webhook AZMIRI n’est pas configuré.'), { status: 503 });
  const rawBody = JSON.stringify(payload);
  let last = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await postOnce(rawBody, key);
      const text = await r.text().catch(() => '');
      if (r.status >= 200 && r.status < 300) {
        let runId = '';
        try { runId = String(JSON.parse(text)?.runUuid || ''); } catch { /* corps non JSON */ }
        return { status: r.status, runId, attempt };
      }
      last = Object.assign(new Error(`AZMIRI n’a pas accepté le message (${r.status}). Réessaie dans un moment.`), { status: 502, webhookStatus: r.status, detail: text.slice(0, 180) });
      if (r.status < 500 && r.status !== 429) break;
    } catch (e) {
      last = Object.assign(new Error(e?.name === 'AbortError' ? 'AZMIRI ne répond pas (délai dépassé). Réessaie dans un moment.' : 'AZMIRI est injoignable. Réessaie dans un moment.'), { status: 502, webhookStatus: 0 });
    }
    if (attempt < 3) await new Promise((res) => setTimeout(res, 1500 * attempt));
  }
  throw last;
}

// Photos envoyées à Bordy : transitoires, effacées au bout de 7 jours.
let lastCleanup = 0;
async function cleanupOldPhotos() {
  if (!configuredBlob() || Date.now() - lastCleanup < 60 * 60 * 1000) return;
  lastCleanup = Date.now();
  try {
    const limit = Date.now() - 7 * 24 * 60 * 60 * 1000;
    let cursor;
    do {
      const page = await list({ prefix: 'mimo-bordy/', cursor, limit: 1000 });
      const old = page.blobs.filter((b) => new Date(b.uploadedAt).getTime() < limit).map((b) => b.url);
      if (old.length) await del(old);
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
  } catch (e) { console.warn('[bordy] nettoyage des photos impossible:', e?.message || e); }
}

// Une photo à la fois (petites requêtes, fiables sur mobile) → URL publique pour Bordy.
export async function POST_PHOTO(request) {
  if (rateLimited(request, 80)) return json(429, { error: 'Trop d’envois, patiente une minute.' });
  try {
    const body = await readJson(request, 2_600_000);
    const id = clean(body.id, 40) || 'fiche';
    const index = Math.max(0, Math.min(9, Math.floor(+body.index || 0)));
    const url = await publicPhotoUrl(request, id, index, body.data);
    return json(200, { ok: true, url });
  } catch (e) {
    console.warn('[bordy] photo refusée:', e.status || 500, e.message);
    return json(e.status || 500, { error: e.message || 'Photo non envoyée.' });
  }
}

export async function POST(request) {
  if (rateLimited(request, 40)) {
    console.warn('[azmiri] envoi résultat=refusé status=429 raison=trop d’envois');
    return json(429, { error: 'Trop d’envois, patiente une minute.' });
  }
  const started = Date.now();
  let logEvent = '?', logId = '';
  try {
    const body = await readJson(request, 4_000_000);
    const event = clean(body.event, 40);
    logEvent = event;
    if (!['fiche.created', 'fiche.updated', 'test'].includes(event)) {
      console.warn(`[azmiri] envoi événement=${event || '-'} résultat=rejeté status=400 raison=événement inconnu`);
      return json(400, { error: 'Événement inconnu.' });
    }
    const id = clean(body.id, 40);
    logId = id;
    const title = clean(body.title, 120);
    if (event !== 'test' && (!id || !title)) {
      console.warn(`[azmiri] envoi ${event} id=${id || '-'} résultat=rejeté status=400 raison=fiche incomplète`);
      return json(400, { error: 'Fiche incomplète (id et titre requis).' });
    }

    // Aucune plateforme cochée : on ne réveille pas AZMIRI, et on ne répond pas « reçu ».
    if (event !== 'test' && normalizePlatforms(body.platforms).length === 0) {
      console.log(`[azmiri] envoi ${event} id=${id} résultat=ignoré raison=aucune-plateforme`);
      return json(422, { ok: false, received: false, forwarded: false, skipped: 'aucune-plateforme', error: 'Coche au moins une plateforme (Vinted, Leboncoin ou eBay).' });
    }

    const incoming = Array.isArray(body.photos) ? body.photos.slice(0, 6) : [];
    const photos = [];
    for (let i = 0; i < incoming.length; i++) {
      const raw = typeof incoming[i] === 'string' ? incoming[i] : (incoming[i]?.url || incoming[i]?.data || '');
      if (!raw) continue;
      photos.push(await publicPhotoUrl(request, id || 'test', i, raw));
    }

    const payload = {
      event,
      id: id || 'test',
      title: title || 'TEST MiMo Store – ne pas publier',
      description: clean(body.description, 1500),
      price: Math.max(0, Math.round((+body.price || 0) * 100) / 100),
      brand: clean(body.brand, 60),
      category: clean(body.category, 60),
      size: clean(body.size, 30),
      color: clean(body.color, 40),
      material: clean(body.material, 80),
      condition: clean(body.condition, 60),
      sku: clean(body.sku, 40),
      ref: clean(body.ref, 20),
      details: clean(body.details, 800),
      floorPrice: Math.max(0, Math.round((+body.floorPrice || 0) * 100) / 100),
      weight: clean(body.weight, 30),
      location: clean(body.location, 60),
      status: clean(body.status, 20),
      updatedAt: clean(body.updatedAt, 40),
      photos,
      createdAt: clean(body.createdAt, 40) || new Date().toISOString(),
      platforms: normalizePlatforms(body.platforms),
      externalKey: clean(body.externalKey, 160),
      source: clean(body.source, 40),
    };
    // Copie privée de la dernière fiche envoyée (lecture par Bordy : GET /api/bordy/sent?id=…), pour ne jamais perdre une fiche.
    if (event !== 'test' && configuredBlob()) {
      try { await put('mimo-sent/' + String(payload.id).replace(/[^a-zA-Z0-9_-]/g, '') + '.json', Buffer.from(JSON.stringify(payload)), { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json' }); }
      catch (e) { console.warn('[azmiri] copie de la fiche impossible:', e?.message || e); }
    }
    console.log('[azmiri] cible=…' + webhookUrl().slice(-6) + ' secret=' + secretSource() + ' en-tête=X-Azmira-Signature');
    const sent = await signAndPost(payload);
    console.log(`[azmiri] envoi ${event} id=${payload.id} résultat=transmis webhook=${sent.status} essai=${sent.attempt} photos=${photos.length} plateformes=${payload.platforms.join(',') || '-'} run=${sent.runId || '-'} ${Date.now() - started}ms`);
    void cleanupOldPhotos();
    return json(200, { ok: true, received: true, forwarded: true, photos, runId: sent.runId, webhookStatus: sent.status });
  } catch (e) {
    console.warn(`[azmiri] envoi ${logEvent} id=${logId || '-'} résultat=échec status=${e.status || 500} webhook=${e.webhookStatus ?? '-'} ${e.message}${e.detail ? ' | ' + String(e.detail).slice(0, 180) : ''} ${Date.now() - started}ms`);
    return json(e.status || 500, { error: e.message || 'Envoi à AZMIRI impossible. Réessaie dans un moment.' });
  }
}

const callbackToken = () => (process.env.BORDY_CALLBACK_TOKEN || '').trim();

function safeEqual(a, b) {
  const ha = createHash('sha256').update(String(a || '')).digest();
  const hb = createHash('sha256').update(String(b || '')).digest();
  return timingSafeEqual(ha, hb);
}

function bearerCheck(request) {
  const token = callbackToken();
  if (!token) return { ok: false, reason: 'jeton non configuré' };
  const h = request.headers.get('authorization') || '';
  const m = h.match(/^Bearer\s+(\S+)$/i);
  if (!m) return { ok: false, reason: 'jeton absent' };
  if (!safeEqual(m[1], token)) return { ok: false, reason: 'jeton invalide' };
  return { ok: true, reason: '' };
}

export async function GET_STATUS(request) {
  try {
    return json(200, await getAllStatuses());
  } catch (e) {
    return json(e.status || 500, { error: e.message || 'Statuts indisponibles.' });
  }
}

// L'app a bien enregistré ces statuts sur l'appareil : on les efface du serveur.
export async function POST_ACK(request) {
  try {
    const body = await readJson(request, 200_000);
    const entries = (Array.isArray(body.entries) ? body.entries : []).slice(0, 500).map((e) => ({
      id: clean(e?.id, 40),
      platform: clean(e?.platform, 20).toLowerCase(),
      updatedAt: clean(e?.updatedAt, 40),
      reception: e?.reception === true,
    })).filter((e) => e.id && e.updatedAt && (e.reception || isMarketplace(e.platform)));
    const removed = entries.length ? await ackStatuses(entries) : 0;
    return json(200, { ok: true, removed });
  } catch (e) {
    return json(e.status || 500, { error: e.message || 'Confirmation impossible.' });
  }
}

// Dernière fiche envoyée (copie privée) : réservé à Bordy (jeton Bearer).
export async function GET_SENT(request) {
  const auth = bearerCheck(request);
  if (!auth.ok) return json(401, { error: 'Jeton invalide.' });
  try {
    const id = clean(new URL(request.url).searchParams.get('id'), 40).replace(/[^a-zA-Z0-9_-]/g, '');
    if (!id) return json(400, { error: 'id requis.' });
    const r = await get('mimo-sent/' + id + '.json', { access: 'private' });
    if (!r || r.statusCode !== 200) return json(404, { error: 'Fiche introuvable.' });
    const text = await new Response(r.stream).text();
    return json(200, JSON.parse(text));
  } catch (e) { return json(500, { error: 'Lecture impossible.' }); }
}

export async function POST_STATUS(request) {
  const auth = bearerCheck(request);
  if (!auth.ok) {
    console.warn(`[azmiri] statut résultat=refusé status=401 raison=${auth.reason}`);
    return json(401, { error: 'Jeton invalide.' });
  }
  if (rateLimited(request, 60)) return json(429, { error: 'Trop de mises à jour, patiente une minute.' });
  try {
    const body = await readJson(request);
    const id = clean(body.id, 40);
    const platform = clean(body.platform, 20).toLowerCase();
    const status = clean(body.status, 40).toLowerCase();
    if (!id) return json(400, { error: 'Identifiant de fiche requis.' });
    // Accusé de réception de la fiche (sans plateforme). Les statuts de publication restent inchangés.
    if (!platform && isReceptionStatus(status)) {
      const row = await setReception(id);
      console.log(`[azmiri] accusé id=${id} résultat=recu`);
      return json(200, { ok: true, id, status: 'recu', updatedAt: row.updatedAt });
    }
    if (!isMarketplace(platform)) return json(400, { error: 'Plateforme inconnue.' });
    if (!isStatus(status) && !(status === '' && (Number.isFinite(Number(body.views)) || Number.isFinite(Number(body.likes))) && body.views !== undefined || status === '' && body.likes !== undefined)) return json(400, { error: 'Statut inconnu. Pour accuser réception : { id, status: "recu" } sans plateforme.' });
    let url = clean(body.url, 500);
    if (url && !/^https:\/\//i.test(url)) return json(400, { error: 'Le lien doit commencer par https://.' });
    const message = clean(body.message, 400);
    const num = (v) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) || Number(v) < 0 ? undefined : Math.round(Number(v)));
    const views = num(body.views); const likes = num(body.likes);
    const row = await setPlatformStatus(id, platform, { status, url, message, ...(views !== undefined ? { views } : {}), ...(likes !== undefined ? { likes } : {}) });
    return json(200, { ok: true, id, platform, status: row[platform] });
  } catch (e) {
    return json(e.status || 500, { error: e.message || 'Mise à jour du statut impossible.' });
  }
}

export async function DELETE_STATUS(request) {
  const auth = bearerCheck(request);
  if (!auth.ok) {
    console.warn(`[azmiri] statut suppression résultat=refusé status=401 raison=${auth.reason}`);
    return json(401, { error: 'Jeton invalide.' });
  }
  try {
    const url = new URL(request.url);
    let id = clean(url.searchParams.get('id'), 40);
    let platform = clean(url.searchParams.get('platform'), 20).toLowerCase();
    if (!id) {
      const body = await readJson(request);
      id = clean(body.id, 40);
      platform = clean(body.platform, 20).toLowerCase();
    }
    if (!id) return json(400, { error: 'Identifiant de fiche requis.' });
    if (platform && !isMarketplace(platform)) return json(400, { error: 'Plateforme inconnue.' });
    await deleteStatus(id, platform || '');
    return json(200, { ok: true });
  } catch (e) {
    return json(e.status || 500, { error: e.message || 'Suppression impossible.' });
  }
}
