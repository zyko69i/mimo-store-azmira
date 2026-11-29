// Envoi d'une copie de fiche à Bordy (webhook signé) + photos publiques sur Vercel Blob.
import { createHmac, randomBytes } from 'node:crypto';
import { put } from '@vercel/blob';
import { json, readJson, clean, rateLimited } from './_lib/http.js';

const WEBHOOK = (process.env.BORDY_WEBHOOK_URL || 'https://api2.cursor.sh/automations/webhook/15940a91-263a-5299-89ff-1d3188353bc1').trim();
const secret = () => (process.env.BORDY_WEBHOOK_SECRET || '').trim();
const configuredBlob = () => !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);

function asJpegBuffer(data) {
  const s = String(data || '');
  const m = s.match(/^data:image\/(?:jpeg|jpg|png|webp);base64,(.+)$/i);
  if (m) return Buffer.from(m[1], 'base64');
  if (/^https:\/\//i.test(s)) return null;
  throw Object.assign(new Error('Photo invalide.'), { status: 400 });
}

async function publicPhotoUrl(itemId, index, data) {
  const raw = String(data || '');
  if (/^https:\/\//i.test(raw)) return raw.slice(0, 2000);
  if (!configuredBlob()) throw Object.assign(new Error('Stockage Blob indisponible pour envoyer les photos à Bordy.'), { status: 503 });
  const buf = asJpegBuffer(raw);
  if (!buf || buf.length > 1_800_000) throw Object.assign(new Error('Photo trop lourde.'), { status: 413 });
  const safeId = String(itemId || 'fiche').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'fiche';
  const name = `mimo-bordy/${safeId}/${Date.now()}-${index}-${randomBytes(3).toString('hex')}.jpg`;
  const stored = await put(name, buf, {
    access: 'public',
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: 'image/jpeg',
    cacheControlMaxAge: 60 * 60 * 24 * 30,
  });
  if (!stored?.url) throw Object.assign(new Error('Publication de la photo impossible.'), { status: 502 });
  return stored.url;
}

function signAndPost(payload) {
  const key = secret();
  if (!key) throw Object.assign(new Error('BORDY_WEBHOOK_SECRET n’est pas configuré.'), { status: 503 });
  const rawBody = JSON.stringify(payload);
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac('sha256', key).update(`${t}.${rawBody}`).digest('hex');
  return fetch(WEBHOOK, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Mimo-Signature': `t=${t},v1=${v1}`,
    },
    body: rawBody,
  }).then(async (r) => {
    if (r.status < 200 || r.status >= 300) {
      const errText = await r.text().catch(() => '');
      throw Object.assign(new Error(`Bordy n’a pas confirmé la réception (${r.status}).`), { status: 502, detail: errText.slice(0, 200) });
    }
    return r;
  });
}

export async function POST(request) {
  if (rateLimited(request, 20)) return json(429, { error: 'Trop d’envois, patiente une minute.' });
  try {
    const body = await readJson(request, 4_000_000);
    const event = clean(body.event, 40);
    if (!['fiche.created', 'fiche.updated', 'test'].includes(event)) {
      return json(400, { error: 'Événement inconnu.' });
    }
    const id = clean(body.id, 40);
    const title = clean(body.title, 120);
    if (event !== 'test' && (!id || !title)) return json(400, { error: 'Fiche incomplète (id et titre requis).' });

    const incoming = Array.isArray(body.photos) ? body.photos.slice(0, 6) : [];
    const photos = [];
    for (let i = 0; i < incoming.length; i++) {
      const raw = typeof incoming[i] === 'string' ? incoming[i] : (incoming[i]?.url || incoming[i]?.data || '');
      if (!raw) continue;
      photos.push(await publicPhotoUrl(id || 'test', i, raw));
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
      photos,
      createdAt: clean(body.createdAt, 40) || new Date().toISOString(),
    };
    await signAndPost(payload);
    return json(200, { ok: true, received: true, photos });
  } catch (e) {
    return json(e.status || 500, { error: e.message || 'Envoi à Bordy impossible.' });
  }
}
