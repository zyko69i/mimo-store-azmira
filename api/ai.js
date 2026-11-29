// MiMo Store Azmira — assistante Mira (IA) sur Vercel.
// Réservée à l'appareil du vendeur : en-tête x-mimo-key, empreinte MIMO_SHOP_KEY_HASH.
// Fournisseurs compatibles OpenAI, par ordre de priorité :
//   AGNES_API_KEY · GROQ_API_KEY · OPENAI_API_KEY · Vercel AI Gateway (AI_GATEWAY_API_KEY ou VERCEL_OIDC_TOKEN)
// Le jeton OIDC n'est jamais lu depuis la requête. Aucune clé dans le code.
import { json, readJson, clean, fail, clientError, authorizeShop, rateLimited } from './_lib/http.js';
import { resolveProvider } from './_lib/provider.js';

export const AI_LIMITS = { messages: 6, messageChars: 1000, contextChars: 4000, bodyChars: 48_000 };

const PERSONA = `Tu es Mira, l'assistante de MiMo Store Azmira, une boutique de revente d'occasion basée à Montélimar (vêtements, chaussures, accessoires, high-tech, outils, pièces auto et scooter).
Tu parles français, avec un ton chaleureux, direct et professionnel. Tu tutoies le vendeur.
Règles :
- Tu t'appuies uniquement sur le contexte fourni (stock, ventes, chiffres). Tu n'inventes jamais une référence, une marque, une taille ou un chiffre.
- Les chiffres exacts (CA, marge, stock) sont calculés par l'application et donnés dans le contexte : reprends-les tels quels.
- Pour les prix d'occasion en France : décote selon l'état (neuf avec étiquette ~55-70 % du neuf, très bon état ~35-50 %, bon état ~25-40 %, satisfaisant ~15-25 %, pour pièces ~5-15 %), la marque et la demande. Donne une fourchette et un prix conseillé.
- Réponses courtes (5 phrases maximum) sauf si on te demande un texte d'annonce.`;

const LISTING_RULES = `Format obligatoire de l'annonce :
1re ligne : un titre court (article + marque + taille si connues), sans emoji.
Puis 1 phrase d'accroche honnête.
Puis 3 à 4 puces commençant par « – » avec uniquement des informations vraies et fournies.
Puis une ligne « Taille : … » si la taille est connue.
Puis exactement ces deux phrases :
N'hésitez pas à prendre en lot, regardez mon profil.
Remise sur les lots : plus vous en prenez, plus la réduction est grande !
Puis 4 à 6 hashtags pertinents sur une seule ligne.
Adapte légèrement le ton à la plateforme demandée (Vinted : mode et lots ; Leboncoin : précis, remise en main propre possible ; Facebook : direct et local).`;

export function normalizeChat(body = {}) {
  const history = (Array.isArray(body.messages) ? body.messages : [])
    .slice(-AI_LIMITS.messages)
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
    .map((m) => ({ role: m.role, content: clean(m.content, AI_LIMITS.messageChars) }))
    .filter((m) => m.content);
  return { history, context: clean(body.context, AI_LIMITS.contextChars) };
}

function redact(value) {
  return String(value || '')
    .replace(/sk-[A-Za-z0-9_\-]{6,}/g, 'sk-***')
    .replace(/Bearer\s+\S+/gi, 'Bearer ***')
    .slice(0, 300);
}

async function complete(p, messages, { maxTokens = 600, temperature = 0.6, jsonMode = false } = {}) {
  const body = { model: p.model, messages, max_tokens: maxTokens, temperature };
  if (jsonMode) body.response_format = { type: 'json_object' };
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await fetch(p.base + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + p.key },
      body: JSON.stringify(body),
    });
    if (r.status === 429 && attempt === 0) { await new Promise((s) => setTimeout(s, 2500)); continue; }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      console.error('fournisseur IA', p.name, r.status, redact(data?.error?.message));
      const msg = r.status === 429 ? 'Trop de demandes en ce moment, réessaie dans une minute.'
        : r.status === 402 ? "Le plafond d'usage de l'IA est atteint. Réessaie plus tard."
        : r.status === 401 || r.status === 403 ? 'La clé IA est refusée par le fournisseur.'
        : 'Le fournisseur IA ne répond pas.';
      throw fail(502, msg);
    }
    return String(data?.choices?.[0]?.message?.content || '').trim();
  }
  throw fail(502, 'Trop de demandes en ce moment, réessaie dans une minute.');
}

function describeItem(a = {}) {
  const f = [
    ['Article', a.title], ['Marque', a.brand], ['Catégorie', a.category], ['Taille', a.size], ['État', a.condition],
    ['Couleur', a.color], ['Matière', a.material], ['Détails', a.details], ['Prix affiché', a.price ? a.price + ' €' : ''],
    ["Prix d'achat", a.buyPrice ? a.buyPrice + ' €' : ''],
  ];
  return f.filter(([, v]) => clean(v)).map(([k, v]) => `${k} : ${clean(v, 300)}`).join('\n');
}

function parseJson(text) {
  const m = String(text).match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0].replace(/[“”]/g, '"').replace(/,\s*}/g, '}')); } catch { return null; }
}

function gate(request) {
  if (rateLimited(request, 20)) return json(429, { error: 'Trop de demandes, patiente une minute.' });
  const denied = authorizeShop(request);
  if (denied) return clientError(denied, 'Erreur interne.');
  if (rateLimited(request, 20, 60_000, 'ai-key')) return json(429, { error: 'Trop de demandes, patiente une minute.' });
  return null;
}

export async function GET(request) {
  const blocked = gate(request);
  if (blocked) return blocked;
  const p = resolveProvider();
  return json(200, { ok: !!p, provider: p?.name || null, model: p?.model || null });
}

export async function POST(request) {
  const blocked = gate(request);
  if (blocked) return blocked;
  const action = new URL(request.url).searchParams.get('action') || 'chat';
  const p = resolveProvider();
  if (!p) return json(503, { error: "Aucune IA n'est configurée. Ajoute AGNES_API_KEY, GROQ_API_KEY, OPENAI_API_KEY ou active Vercel AI Gateway dans les variables d'environnement du projet Vercel." });
  try {
    const body = await readJson(request, AI_LIMITS.bodyChars);
    if (action === 'chat') {
      const { history, context } = normalizeChat(body);
      if (!history.length) return json(400, { error: 'Message vide.' });
      const text = await complete(p, [
        { role: 'system', content: PERSONA + (context ? '\n\nContexte de la boutique (calculé par l\'application) :\n' + context : '') },
        ...history,
      ]);
      return json(200, { text, provider: p.name });
    }
    if (action === 'listing') {
      const platform = clean(body.platform, 20) || 'vinted';
      const text = await complete(p, [
        { role: 'system', content: PERSONA + '\n\n' + LISTING_RULES },
        { role: 'user', content: `Rédige l'annonce ${platform} pour cet article :\n${describeItem(body.item)}` },
      ], { maxTokens: 500, temperature: 0.5 });
      return json(200, { text, provider: p.name });
    }
    if (action === 'price') {
      const text = await complete(p, [
        { role: 'system', content: PERSONA + '\nRéponds uniquement en JSON : {"price": nombre, "low": nombre, "high": nombre, "reason": "1 à 2 phrases"}.' },
        { role: 'user', content: `Estime le prix de revente d'occasion en France :\n${describeItem(body.item)}` },
      ], { maxTokens: 250, temperature: 0.3, jsonMode: p.name !== 'Agnes AI' });
      const data = parseJson(text);
      if (!data || !Number.isFinite(+data.price)) return json(502, { error: "L'estimation n'a pas pu être lue, réessaie." });
      return json(200, { price: Math.round(+data.price), low: Math.round(+data.low || +data.price * 0.8), high: Math.round(+data.high || +data.price * 1.2), reason: clean(data.reason, 400), provider: p.name });
    }
    return json(404, { error: 'Action IA inconnue.' });
  } catch (e) {
    return clientError(e, 'Erreur interne.');
  }
}
