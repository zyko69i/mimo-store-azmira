// Render adapter: serves the Vite build and the existing Vercel-style
// handlers in api/ (Web Request / Response). Additive only — api/ is unchanged.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GET as aiGet, POST as aiPost } from './api/ai.js';
import { GET as shopGet, POST as shopPost, DELETE as shopDelete } from './api/shop.js';
import { handleAuth, getSession } from './api/auth.js';
import { POST_ITEMS as importPost, DELETE_ITEMS as importDelete, GET_ITEMS as importGet, GET_MAP as importMapGet, GET_PHOTO as importPhotoGet, POST_ACK as importAckPost } from './api/bordyImport.js';
import { POST_PART as backupPartPost, POST_COMMIT as backupCommitPost, GET_STATE as backupStateGet, GET_LIST as backupListGet, GET_DOWNLOAD as backupDownloadGet, DELETE_BACKUP as backupDelete } from './api/bordyBackup.js';
import { POST as salesPost, GET as salesGet, DELETE as salesDelete, POST_ACK as salesAckPost } from './api/bordySales.js';
import { POST as bordyPost, POST_PHOTO as bordyPhotoPost, POST_ACK as bordyAckPost, GET_MEDIA as bordyMediaGet, GET_SENT as bordySentGet, GET_STATUS as bordyStatusGet, POST_STATUS as bordyStatusPost, DELETE_STATUS as bordyStatusDelete } from './api/bordy.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(__dirname, 'dist');
const PORT = Number(process.env.PORT) || 10000;
const HOST = '0.0.0.0';
const MAX_BODY = 5_000_000;
const MAX_BODY_IMPORT = 20_000_000; // import Bordy : photos base64 possibles

const API = {
  '/api/ai': { GET: aiGet, POST: aiPost },
  '/api/shop': { GET: shopGet, POST: shopPost, DELETE: shopDelete },
  '/api/bordy': { POST: bordyPost },
  '/api/bordy/photo': { POST: bordyPhotoPost },
  '/api/bordy/media': { GET: bordyMediaGet },
  '/api/bordy/sent': { GET: bordySentGet },
  '/api/bordy/status/ack': { POST: bordyAckPost },
  '/api/bordy/status': { GET: bordyStatusGet, POST: bordyStatusPost, DELETE: bordyStatusDelete },
  '/api/bordy/items': { GET: importGet, POST: importPost, DELETE: importDelete },
  '/api/bordy/items/ack': { POST: importAckPost },
  '/api/bordy/items/photo': { GET: importPhotoGet },
  '/api/bordy/items/map': { GET: importMapGet },
  '/api/bordy/sales': { GET: salesGet, POST: salesPost, DELETE: salesDelete },
  '/api/bordy/sales/ack': { POST: salesAckPost },
  '/api/bordy/backup': { GET: backupListGet, DELETE: backupDelete },
  '/api/bordy/backup/download': { GET: backupDownloadGet },
  '/api/bordy/backup/part': { POST: backupPartPost },
  '/api/bordy/backup/commit': { POST: backupCommitPost },
  '/api/bordy/backup/state': { GET: backupStateGet },
};

// Routes réservées à l'admin connecté (l'import arrive sur l'appareil de l'admin).
const ADMIN_ONLY = new Set(['POST /api/bordy/sales/ack', 'GET /api/bordy/items', 'POST /api/bordy/items/ack', 'GET /api/bordy/items/photo', 'POST /api/bordy/backup/part', 'POST /api/bordy/backup/commit', 'GET /api/bordy/backup/state']);
// Routes appelées par Bordy avec le jeton Bearer (vérifié dans le handler).
const BEARER_ROUTES = new Set(['GET /api/bordy/sales', 'GET /api/bordy/sent', 'POST /api/bordy/sales', 'DELETE /api/bordy/sales', 'POST /api/bordy/status', 'DELETE /api/bordy/status', 'POST /api/bordy/items', 'DELETE /api/bordy/items', 'GET /api/bordy/items/map', 'GET /api/bordy/backup', 'GET /api/bordy/backup/download', 'DELETE /api/bordy/backup']);

const MIME = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

// En-têtes de sécurité de base, sur toutes les réponses.
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
};

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function collectBody(req, max = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > max) {
        const err = new Error('Requête trop volumineuse.');
        err.status = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function toWebRequest(req, origin, max = MAX_BODY) {
  const method = (req.method || 'GET').toUpperCase();
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value == null || key === 'connection' || key === 'keep-alive' || key === 'transfer-encoding') continue;
    headers.set(key, Array.isArray(value) ? value.join(', ') : String(value));
  }
  const url = origin + (req.url || '/');
  const hasBody = method !== 'GET' && method !== 'HEAD';
  if (!hasBody) return new Request(url, { method, headers });
  const body = await collectBody(req, max);
  return new Request(url, { method, headers, body, duplex: 'half' });
}

async function sendWebResponse(webRes, res) {
  res.statusCode = webRes.status;
  const hopByHop = new Set(['connection', 'keep-alive', 'transfer-encoding', 'content-encoding']);
  webRes.headers.forEach((value, key) => {
    if (!hopByHop.has(key.toLowerCase())) res.setHeader(key, value);
  });
  const buf = Buffer.from(await webRes.arrayBuffer());
  res.setHeader('Content-Length', buf.length);
  res.end(buf);
}

function safeFile(urlPath) {
  const rel = decodeURIComponent(urlPath).replace(/^\/+/, '');
  if (!rel) return path.join(DIST, 'index.html');
  const abs = path.resolve(DIST, rel);
  const root = DIST.endsWith(path.sep) ? DIST : DIST + path.sep;
  if (abs !== DIST && !abs.startsWith(root)) return null;
  return abs;
}

function cacheControl(urlPath) {
  if (urlPath === '/' || urlPath === '/index.html' || urlPath === '/sw.js') return 'no-store';
  if (urlPath.startsWith('/assets/')) return 'public, max-age=31536000, immutable';
  return 'public, max-age=300';
}

function serveStatic(urlPath, res) {
  const file = safeFile(urlPath);
  if (!file) {
    json(res, 400, { error: 'Chemin invalide.' });
    return;
  }
  const send = (target, asIndex) => {
    const ext = path.extname(target).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const stream = fs.createReadStream(target);
    stream.on('error', () => {
      if (!res.headersSent) json(res, 500, { error: 'Lecture impossible.' });
      else res.destroy();
    });
    stream.on('open', () => {
      res.writeHead(200, {
        'Content-Type': type,
        'Cache-Control': cacheControl(asIndex ? '/index.html' : urlPath),
      });
    });
    stream.pipe(res);
  };

  fs.stat(file, (err, stat) => {
    if (!err && stat.isFile()) {
      send(file, false);
      return;
    }
    const index = path.join(DIST, 'index.html');
    fs.stat(index, (indexErr, indexStat) => {
      if (indexErr || !indexStat.isFile()) {
        json(res, 404, { error: 'Fichier introuvable.' });
        return;
      }
      send(index, true);
    });
  });
}

const server = http.createServer(async (req, res) => {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  const host = req.headers.host || `localhost:${PORT}`;
  const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  let pathname = '/';
  try {
    pathname = new URL(req.url || '/', `http://${host}`).pathname;
  } catch {
    json(res, 400, { error: 'URL invalide.' });
    return;
  }
  if (pathname.length > 1 && pathname.endsWith('/')) pathname = pathname.slice(0, -1);

  // Contrôle de santé Render (sans session, sans stockage).
  if (pathname === '/api/health') {
    json(res, 200, { ok: true });
    return;
  }

  if (pathname.startsWith('/api')) {
    const method = (req.method || 'GET').toUpperCase();
    try {
      const webReq = await toWebRequest(req, `${proto}://${host}`, pathname === '/api/bordy/items' ? MAX_BODY_IMPORT : MAX_BODY);
      if (pathname === '/api/auth' || pathname.startsWith('/api/auth/')) {
        await sendWebResponse(await handleAuth(webReq), res);
        return;
      }
      const routeKey = `${method} ${pathname}`;
      const callbackWrite = BEARER_ROUTES.has(routeKey);
      const adminOnly = ADMIN_ONLY.has(routeKey);
      const needAuth = !callbackWrite && (adminOnly || pathname === '/api/ai' || pathname === '/api/bordy' || pathname === '/api/bordy/photo' || pathname === '/api/bordy/status' || pathname === '/api/bordy/status/ack' || pathname.startsWith('/api/bordy/items') || pathname.startsWith('/api/bordy/backup') || (pathname === '/api/shop' && method !== 'GET' && method !== 'HEAD'));
      if (needAuth) {
        const session = await getSession(webReq);
        if (!session) {
          if (pathname === '/api/bordy' || pathname === '/api/bordy/photo') {
            console.warn(`[azmiri] envoi ${method} ${pathname} résultat=échec status=401 raison=session absente ou expirée`);
          }
          json(res, 401, { error: 'Connexion requise.' });
          return;
        }
        if (adminOnly && session.role !== 'admin') {
          json(res, 403, { error: 'Réservé à l’administrateur.' });
          return;
        }
      }
      const handlers = API[pathname];
      if (!handlers) {
        json(res, 404, { error: 'Route API inconnue.' });
        return;
      }
      const handler = handlers[method];
      if (!handler) {
        res.setHeader('Allow', Object.keys(handlers).join(', '));
        json(res, 405, { error: 'Méthode non autorisée.' });
        return;
      }
      const t0 = Date.now();
      const webRes = await handler(webReq);
      if (!(method === 'GET' && (pathname === '/api/bordy/status' || pathname === '/api/bordy/items' || pathname === '/api/bordy/items/photo'))) console.log(`[api] ${method} ${pathname} ${webRes.status} ${Date.now() - t0}ms`);
      await sendWebResponse(webRes, res);
    } catch (err) {
      const status = err?.status || 500;
      if (pathname === '/api/bordy' || pathname === '/api/bordy/photo') {
        console.warn(`[azmiri] envoi ${method} ${pathname} résultat=échec status=${status} ${err?.message || 'erreur'}`);
      }
      if (!res.headersSent) json(res, status, { error: err?.message || 'Erreur serveur.' });
      else res.destroy();
    }
    return;
  }

  if ((req.method || 'GET').toUpperCase() !== 'GET' && (req.method || 'GET').toUpperCase() !== 'HEAD') {
    json(res, 405, { error: 'Méthode non autorisée.' });
    return;
  }
  serveStatic(pathname, res);
});

server.keepAliveTimeout = 120_000;

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 8_000).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error('dist/index.html est introuvable. Lancez npm run build avant npm start.');
  process.exit(1);
}

server.listen(PORT, HOST, () => {
  console.log(`MiMo Store écoute sur http://${HOST}:${PORT}`);
});
