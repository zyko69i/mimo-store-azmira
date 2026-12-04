// Couche de stockage compatible Vercel Blob.
// Backend « supabase » (Postgres Supabase gratuit, schéma privé mimo_store, fonctions RPC protégées par
// le jeton Bordy) dès que MIMO_STORAGE=supabase, ou automatiquement si Vercel Blob répond « suspended ».
// Backend « vercel » sinon. Rien n'est supprimé côté Vercel Blob.
import * as vercel from '@vercel/blob';

const SUPABASE_URL = () => (process.env.SUPABASE_URL || 'https://kgaablwwxiasfysxqwjf.supabase.co').trim().replace(/\/+$/, '');
const SUPABASE_KEY = () => (process.env.SUPABASE_ANON_KEY || 'sb_publishable_28ld-ZlqiTHrhH3YbYfBJg_bvrcf8fy').trim();
const SECRET = () => (process.env.MIMO_STORAGE_SECRET || process.env.BORDY_CALLBACK_TOKEN || '').trim();
const SB_PREFIX = 'https://supabase.local/';

let mode = (process.env.MIMO_STORAGE || '').trim().toLowerCase() === 'supabase' ? 'supabase' : 'vercel';
let switchedAt = 0;

export function storageMode() { return mode; }

export function blobConfigured() {
  if (mode === 'supabase') return !!SECRET();
  return !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID) || !!SECRET();
}

function isSuspended(e) {
  const m = String(e?.message || e || '');
  return /suspend/i.test(m) || e?.name === 'BlobStoreSuspendedError';
}

function switchToSupabase(e) {
  if (mode !== 'supabase' && SECRET()) {
    mode = 'supabase';
    switchedAt = Date.now();
    console.warn('[stockage] Vercel Blob suspendu → bascule sur Supabase :', String(e?.message || e).slice(0, 120));
  }
}

async function rpc(fn, args) {
  const key = SUPABASE_KEY();
  const r = await fetch(`${SUPABASE_URL()}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...args, p_secret: SECRET() }),
  });
  const text = await r.text();
  if (!r.ok) throw Object.assign(new Error(`Stockage Supabase : ${r.status} ${text.slice(0, 200)}`), { status: 503 });
  return text ? JSON.parse(text) : null;
}

async function toBuffer(body) {
  if (body == null) return Buffer.alloc(0);
  if (Buffer.isBuffer(body)) return body;
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (body instanceof Uint8Array) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (typeof Blob !== 'undefined' && body instanceof Blob) return Buffer.from(await body.arrayBuffer());
  if (typeof body.getReader === 'function') return Buffer.from(await new Response(body).arrayBuffer());
  if (typeof body[Symbol.asyncIterator] === 'function') {
    const chunks = [];
    for await (const c of body) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    return Buffer.concat(chunks);
  }
  return Buffer.from(String(body), 'utf8');
}

const normPath = (p) => {
  let s = String(p || '');
  if (s.startsWith(SB_PREFIX)) s = s.slice(SB_PREFIX.length);
  else if (/^https?:\/\//i.test(s)) { try { s = decodeURIComponent(new URL(s).pathname.replace(/^\/+/, '')); } catch { /* garde tel quel */ } }
  return s;
};

async function sbPut(pathname, body, options = {}) {
  const buf = await toBuffer(body);
  const res = await rpc('mimo_blob_put', { p_path: normPath(pathname), p_b64: buf.toString('base64'), p_type: options.contentType || '' });
  const p = res?.pathname || normPath(pathname);
  return { url: SB_PREFIX + p, downloadUrl: SB_PREFIX + p, pathname: p, contentType: options.contentType || 'application/octet-stream' };
}

async function sbGet(pathname) {
  const res = await rpc('mimo_blob_get', { p_path: normPath(pathname) });
  if (!res) return null;
  const buf = Buffer.from(res.b64 || '', 'base64');
  return {
    statusCode: 200,
    stream: new Response(buf).body,
    headers: new Headers({ 'content-type': res.content_type || 'application/octet-stream' }),
    blob: { url: SB_PREFIX + res.pathname, downloadUrl: SB_PREFIX + res.pathname, pathname: res.pathname, contentType: res.content_type || 'application/octet-stream', size: res.size ?? buf.length, uploadedAt: new Date(res.uploaded_at) },
  };
}

async function sbDel(urlOrPathname) {
  const arr = (Array.isArray(urlOrPathname) ? urlOrPathname : [urlOrPathname]).map(normPath).filter(Boolean);
  if (!arr.length) return;
  await rpc('mimo_blob_del', { p_paths: arr });
}

async function sbList(options = {}) {
  const res = await rpc('mimo_blob_list', { p_prefix: options.prefix || '' });
  const blobs = (Array.isArray(res) ? res : []).map((b) => ({ url: b.url, downloadUrl: b.url, pathname: b.pathname, size: b.size, uploadedAt: new Date(b.uploaded_at) }));
  return { blobs, folders: [], hasMore: false, cursor: undefined };
}

async function viaBackend(vercelFn, sbFn) {
  if (mode === 'supabase') return sbFn();
  try {
    return await vercelFn();
  } catch (e) {
    if (isSuspended(e) && SECRET()) {
      switchToSupabase(e);
      return sbFn();
    }
    throw e;
  }
}

export const put = (pathname, body, options) => viaBackend(() => vercel.put(pathname, body, options), () => sbPut(pathname, body, options));
export const get = (pathname, options) => viaBackend(() => vercel.get(pathname, options), () => sbGet(pathname));
export const del = (urlOrPathname, options) => viaBackend(() => vercel.del(urlOrPathname, options), () => sbDel(urlOrPathname));
export const list = (options) => viaBackend(() => vercel.list(options), () => sbList(options));
