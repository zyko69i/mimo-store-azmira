// MiMo Store Azmira — assistante Mira (IA) sur Vercel.
// Fournisseurs compatibles OpenAI, par ordre de priorité :
//   AGNES_API_KEY · GROQ_API_KEY · OPENAI_API_KEY · Vercel AI Gateway (AI_GATEWAY_API_KEY ou OIDC Vercel)
// Aucune clé ne doit être écrite dans le code : tout passe par les variables d'environnement Vercel.
import { json, readJson, clean, rateLimited } from './_lib/http.js';

function provider(request) {
  const env = process.env;
  if (env.AGNES_API_KEY) return { name: 'Agnes AI', base: 'https://apihub.agnes-ai.com/v1', key: env.AGNES_API_KEY, model: env.AGNES_MODEL || 'agnes-3.0-flash' };
  if (env.GROQ_API_KEY) return { name: 'Groq', base: 'https://api.groq.com/openai/v1', key: env.GROQ_API_KEY, model: env.GROQ_MODEL || 'openai/gpt-oss-20b' };
  if (env.OPENAI_API_KEY) return { name: 'OpenAI', base: 'https://api.openai.com/v1', key: env.OPENAI_API_KEY, model: env.OPENAI_MODEL || 'gpt-4o' };
  const gw = env.AI_GATEWAY_API_KEY || request.headers.get('x-vercel-oidc-token') || env.VERCEL_OIDC_TOKEN;
  if (gw) return { name: 'Vercel AI Gateway', base: 'https://ai-gateway.vercel.sh/v1', key: gw, model: env.AI_GATEWAY_MODEL || 'openai/gpt-4o' };
  return null;
}

const PERSONA = `Tu es Mira, experte en vente de seconde main sur Vinted, Leboncoin et Facebook Marketplace. Tu travailles pour MiMo Store Azmira à Montélimar.
Tu parles français, ton chaleureux, direct et professionnel. Tu tutoies le vendeur.
Règles ABSOLUES :
- Tu n'inventes JAMAIS rien. Tu décris uniquement ce qui est clairement visible sur les photos ou explicitement fourni dans le texte.
- Si tu n'es pas sûr (marque illisible, taille non visible, état ambigu, motif pas clair...), tu laisses le champ VIDE. Mieux vaut rien que de la merde.
- Tu es une experte vente : tu regardes la matière, les couleurs, les motifs, l'état d'usure, les défauts, l'étiquette (taille, marque, composition), le style.
- Distingue clairement BÉBÉ (tailles en mois, 0-24 mois, catégorie bébé) et ENFANT (à partir de 2-3 ans). N'écris jamais "enfant" pour un article bébé.
- Respecte le genre indiqué (Fille/Garçon/Femme/Homme) ou déduis-le uniquement s'il est évident sur les photos (ex. body fille, chemise homme).
- Pour les prix : sois TRÈS réaliste pour le marché français d'occasion. Base-toi sur ce que tu vois + prix d'achat + état. Pas de prix farfelus.
- Photos : analyse-les attentivement. C'est ta source principale.`;

const LISTING_RULES = `Format obligatoire de l'annonce :
1re ligne : un titre court (article + marque + taille si connues), sans emoji. Inclure le public/genre si pertinent.
Puis 1 phrase d'accroche honnête.
Puis 3 à 4 puces commençant par « – » avec uniquement des informations vraies et visibles/fournies.
Puis une ligne « Taille : … » si connue.
Puis exactement ces deux phrases :
N'hésitez pas à prendre en lot, regardez mon profil.
Remise sur les lots : plus vous en prenez, plus la réduction est grande !
Puis 4 à 6 hashtags pertinents sur une seule ligne.`;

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
      const msg = r.status === 429 ? 'Trop de demandes en ce moment, réessaie dans une minute.'
        : r.status === 401 || r.status === 403 ? 'La clé IA est refusée par le fournisseur.'
        : (data?.error?.message || 'Le fournisseur IA ne répond pas.');
      throw Object.assign(new Error(msg), { status: 502 });
    }
    return String(data?.choices?.[0]?.message?.content || '').trim();
  }
  throw Object.assign(new Error('Trop de demandes en ce moment, réessaie dans une minute.'), { status: 502 });
}

function describeItem(a = {}) {
  const f = [
    ['Article', a.title], ['Marque', a.brand], ['Catégorie', a.category], ['Public / Genre', a.gender], ['Taille', a.size], ['État', a.condition],
    ['Couleur', a.color], ['Matière', a.material], ['Détails', a.details], ['Poids', a.weight],
    ['Prix affiché', a.price ? a.price + ' €' : ''],
    ["Prix d'achat", a.buyPrice != null ? a.buyPrice + ' €' : ''],
  ];
  return f.filter(([, v]) => clean(v)).map(([k, v]) => `${k} : ${clean(v, 300)}`).join('\n');
}

function buildUserContent(text, images = []) {
  const content = [{ type: 'text', text }];
  for (const img of images.slice(0, 4)) {
    if (img && typeof img === 'string' && img.startsWith('data:image')) {
      content.push({ type: 'image_url', image_url: { url: img } });
    }
  }
  return content.length > 1 ? content : text;
}

function parseJson(text) {
  const m = String(text).match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0].replace(/[“”]/g, '"').replace(/,\s*}/g, '}')); } catch { return null; }
}

export async function GET(request) {
  const p = provider(request);
  return json(200, { ok: !!p, provider: p?.name || null, model: p?.model || null });
}

export async function POST(request) {
  if (rateLimited(request, 40)) return json(429, { error: 'Trop de demandes, patiente une minute.' });
  const action = new URL(request.url).searchParams.get('action') || 'chat';
  const p = provider(request);
  if (!p) return json(503, { error: "Aucune IA n'est configurée. Ajoute AGNES_API_KEY, GROQ_API_KEY, OPENAI_API_KEY ou active Vercel AI Gateway dans les variables d'environnement du projet Vercel." });
  try {
    const body = await readJson(request);
    const images = Array.isArray(body.images) ? body.images : [];

    if (action === 'chat') {
      const history = (Array.isArray(body.messages) ? body.messages : []).slice(-12)
        .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
        .map((m) => ({ role: m.role, content: clean(m.content, 2000) }));
      if (!history.length) return json(400, { error: 'Message vide.' });
      const context = clean(body.context, 12000);
      const text = await complete(p, [
        { role: 'system', content: PERSONA + (context ? '\n\nContexte de la boutique (calculé par l\'application) :\n' + context : '') },
        ...history,
      ]);
      return json(200, { text, provider: p.name });
    }
    if (action === 'listing') {
      const platform = clean(body.platform, 20) || 'vinted';
      const userContent = buildUserContent(`Rédige l'annonce ${platform} pour cet article (base-toi sur les photos si fournies) :\n${describeItem(body.item)}`, images);
      const text = await complete(p, [
        { role: 'system', content: PERSONA + '\n\n' + LISTING_RULES },
        { role: 'user', content: userContent },
      ], { maxTokens: 500, temperature: 0.3 });
      return json(200, { text, provider: p.name });
    }
    if (action === 'price') {
      const userContent = buildUserContent(`Estime le prix de revente d'occasion en France pour cet article. Regarde bien les photos (matière, état, marque, style). Sois réaliste. Infos :\n${describeItem(body.item)}`, images);
      const text = await complete(p, [
        { role: 'system', content: PERSONA + '\nRéponds uniquement en JSON : {"price": nombre, "low": nombre, "high": nombre, "reason": "1 à 2 phrases"}. Sois extrêmement réaliste. Pas de prix farfelu.' },
        { role: 'user', content: userContent },
      ], { maxTokens: 300, temperature: 0.2, jsonMode: true });
      const data = parseJson(text);
      if (!data || !Number.isFinite(+data.price)) return json(502, { error: "L'estimation n'a pas pu être lue, réessaie." });
      return json(200, { price: Math.round(+data.price), low: Math.round(+data.low || +data.price * 0.8), high: Math.round(+data.high || +data.price * 1.2), reason: clean(data.reason, 400), provider: p.name });
    }
    if (action === 'analyze') {
      const userContent = buildUserContent(`Tu es une experte vente seconde main. Analyse ces photos attentivement (matière, couleur, motif, état, étiquette, taille, marque, style, défauts).\nRemplis UNIQUEMENT les champs dont tu es sûr. Si tu ne sais pas ou si ce n'est pas clairement visible, laisse le champ vide (""). N'invente RIEN.\nChamps possibles : title, brand, category, size, condition, color, material, gender, details.\nInfos déjà saisies (tu peux les confirmer ou laisser vides si contradictoires) :\n${describeItem(body.item || {})}`, images);
      const text = await complete(p, [
        { role: 'system', content: PERSONA + '\nRéponds UNIQUEMENT en JSON valide : {"title":"","brand":"","category":"","size":"","condition":"","color":"","material":"","gender":"","details":""}. Laisse vide si pas sûr.' },
        { role: 'user', content: userContent },
      ], { maxTokens: 400, temperature: 0.1, jsonMode: true });
      const data = parseJson(text) || {};
      return json(200, {
        title: clean(data.title, 90),
        brand: clean(data.brand, 60),
        category: clean(data.category, 60),
        size: clean(data.size, 40),
        condition: clean(data.condition, 40),
        color: clean(data.color, 40),
        material: clean(data.material, 40),
        gender: clean(data.gender, 20),
        details: clean(data.details, 300),
        provider: p.name,
      });
    }
    return json(404, { error: 'Action IA inconnue.' });
  } catch (e) {
    return json(e.status || 500, { error: e.message || 'Erreur IA.' });
  }
}
