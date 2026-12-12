// Contrat d'accusé AZMIRI et d'envoi de fiche (sans réseau, sans secret dans les logs).
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { POST, POST_STATUS, POST_ACK, GET_STATUS } from './bordy.js';
import { useMemoryStore, isReceptionStatus } from './_lib/syncStatus.js';

const TOKEN = 'test-callback-token';
const SECRET = 'test-webhook-secret-do-not-log';

function req(url, { body, token, ip = '203.0.113.8' } = {}) {
  const headers = { 'content-type': 'application/json', 'x-forwarded-for': ip };
  if (token) headers.authorization = `Bearer ${token}`;
  return new Request(url, { method: 'POST', headers, body: JSON.stringify(body ?? {}) });
}

async function jsonOf(res) {
  return { status: res.status, body: await res.json() };
}

const logs = [];
const origLog = console.log;
const origWarn = console.warn;
function spyLogs() {
  logs.length = 0;
  console.log = (...a) => { logs.push(a.map(String).join(' ')); };
  console.warn = (...a) => { logs.push(a.map(String).join(' ')); };
}
function restoreLogs() {
  console.log = origLog;
  console.warn = origWarn;
}

afterEach(() => {
  restoreLogs();
  delete process.env.AZMIRI_WEBHOOK_URL;
  delete process.env.AZMIRI_WEBHOOK_SECRET;
  delete process.env.BORDY_WEBHOOK_URL;
  delete process.env.BORDY_WEBHOOK_SECRET;
  delete process.env.MIMO_WEBHOOK_URL_OVERRIDE;
  delete process.env.BORDY_CALLBACK_TOKEN;
});

describe('isReceptionStatus', () => {
  it('accepte recu, reçu et received', () => {
    assert.equal(isReceptionStatus('recu'), true);
    assert.equal(isReceptionStatus('Reçu'), true);
    assert.equal(isReceptionStatus('RECEIVED'), true);
    assert.equal(isReceptionStatus('online'), false);
  });
});

describe('POST /api/bordy', () => {
  it('n’annonce pas un succès quand aucune plateforme n’est cochée', async () => {
    spyLogs();
    const { status, body } = await jsonOf(await POST(req('http://localhost/api/bordy', {
      ip: '203.0.113.1',
      body: { event: 'fiche.updated', id: 'abc', title: 'Robe', platforms: [] },
    })));
    assert.equal(status, 422);
    assert.equal(body.forwarded, false);
    assert.equal(body.received, false);
    assert.equal(body.skipped, 'aucune-plateforme');
    assert.match(body.error, /Coche au moins une plateforme/);
    assert.ok(logs.some((l) => l.includes('résultat=ignoré') && l.includes('aucune-plateforme')));
  });

  it('transmet à la routine de Bordy (secret BORDY_*, jamais détourné par AZMIRI_*) et ne journalise pas le secret', async () => {
    process.env.BORDY_WEBHOOK_URL = 'https://bordy.example/hook';
    process.env.AZMIRI_WEBHOOK_URL = 'https://azmiri.example/hook';
    process.env.MIMO_WEBHOOK_URL_OVERRIDE = 'https://routine.example/hook';
    process.env.BORDY_WEBHOOK_SECRET = SECRET;
    process.env.AZMIRI_WEBHOOK_SECRET = 'autre-secret';
    let seen;
    const prev = global.fetch;
    global.fetch = async (url, init) => {
      seen = { url, init };
      return new Response(JSON.stringify({ runUuid: 'run-9' }), { status: 200 });
    };
    spyLogs();
    try {
      const { status, body } = await jsonOf(await POST(req('http://localhost/api/bordy', {
        ip: '203.0.113.2',
        body: { event: 'fiche.created', id: 'abc', title: 'Robe', platforms: ['Vinted'], photos: [] },
      })));
      assert.equal(status, 200);
      assert.equal(body.forwarded, true);
      assert.equal(body.webhookStatus, 200);
      assert.equal(body.runId, 'run-9');
      assert.equal(seen.url, 'https://routine.example/hook');
      assert.match(logs.join('\n'), /secret=BORDY/);
      assert.match(seen.init.headers['X-Mimo-Signature'], /^t=\d+,v1=[a-f0-9]+$/);
      assert.equal(seen.init.headers['X-Azmira-Signature'], seen.init.headers['X-Mimo-Signature']);
      const joined = logs.join('\n');
      assert.match(joined, /résultat=transmis/);
      assert.equal(joined.includes(SECRET), false);
      assert.equal(joined.includes('autre-secret'), false);
    } finally {
      global.fetch = prev;
    }
  });
});

describe('POST /api/bordy/status', () => {
  it('refuse sans jeton et journalise l’échec sans le jeton', async () => {
    process.env.BORDY_CALLBACK_TOKEN = TOKEN;
    useMemoryStore();
    spyLogs();
    const { status, body } = await jsonOf(await POST_STATUS(req('http://localhost/api/bordy/status', {
      ip: '203.0.113.3',
      token: 'pas-le-bon-' + TOKEN,
      body: { id: 'abc', status: 'recu' },
    })));
    assert.equal(status, 401);
    assert.match(body.error, /Jeton/);
    const joined = logs.join('\n');
    assert.match(joined, /status=401/);
    assert.match(joined, /jeton invalide/);
    assert.equal(joined.includes(TOKEN), false);
    assert.equal(joined.includes('pas-le-bon'), false);
  });

  it('enregistre l’accusé recu/received et le retire quand l’app confirme', async () => {
    process.env.BORDY_CALLBACK_TOKEN = TOKEN;
    useMemoryStore();
    const posted = await jsonOf(await POST_STATUS(req('http://localhost/api/bordy/status', {
      ip: '203.0.113.4',
      token: TOKEN,
      body: { id: 'fiche1', status: 'reçu' },
    })));
    assert.equal(posted.status, 200);
    assert.equal(posted.body.status, 'recu');
    assert.ok(posted.body.updatedAt);

    const listed = await jsonOf(await GET_STATUS(new Request('http://localhost/api/bordy/status')));
    assert.equal(listed.status, 200);
    assert.equal(listed.body.acks.fiche1.status, 'recu');
    assert.equal(listed.body.acks.fiche1.updatedAt, posted.body.updatedAt);
    assert.deepEqual(listed.body.items.fiche1, {});

    const received = await jsonOf(await POST_STATUS(req('http://localhost/api/bordy/status', {
      ip: '203.0.113.5',
      token: TOKEN,
      body: { id: 'fiche1', status: 'received' },
    })));
    assert.equal(received.status, 200);
    assert.equal(received.body.status, 'recu');

    const again = await jsonOf(await GET_STATUS(new Request('http://localhost/api/bordy/status')));
    const ack = again.body.acks.fiche1;
    const cleared = await jsonOf(await POST_ACK(req('http://localhost/api/bordy/status/ack', {
      ip: '203.0.113.6',
      body: { entries: [{ id: 'fiche1', reception: true, updatedAt: ack.updatedAt }] },
    })));
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.removed, 1);
    const after = await jsonOf(await GET_STATUS(new Request('http://localhost/api/bordy/status')));
    assert.equal(after.body.acks.fiche1, undefined);
  });

  it('garde la publication Leboncoin/Vinted (statut + url) à côté de l’accusé', async () => {
    process.env.BORDY_CALLBACK_TOKEN = TOKEN;
    useMemoryStore();
    const pub = await jsonOf(await POST_STATUS(req('http://localhost/api/bordy/status', {
      ip: '203.0.113.7',
      token: TOKEN,
      body: { id: 'fiche2', platform: 'leboncoin', status: 'online', url: 'https://www.leboncoin.fr/ad/123', message: 'publié' },
    })));
    assert.equal(pub.status, 200);
    assert.equal(pub.body.status.status, 'online');
    assert.equal(pub.body.status.url, 'https://www.leboncoin.fr/ad/123');

    const bad = await jsonOf(await POST_STATUS(req('http://localhost/api/bordy/status', {
      ip: '203.0.113.7',
      token: TOKEN,
      body: { id: 'fiche2', platform: 'vinted', status: 'recu' },
    })));
    assert.equal(bad.status, 400);

    await POST_STATUS(req('http://localhost/api/bordy/status', {
      ip: '203.0.113.9',
      token: TOKEN,
      body: { id: 'fiche2', status: 'received' },
    }));
    const listed = await jsonOf(await GET_STATUS(new Request('http://localhost/api/bordy/status')));
    assert.equal(listed.body.items.fiche2.leboncoin.status, 'online');
    assert.equal(listed.body.items.fiche2.leboncoin.url, 'https://www.leboncoin.fr/ad/123');
    assert.equal(listed.body.acks.fiche2.status, 'recu');
    assert.equal(listed.body.items.fiche2.vinted, undefined);
  });
});
