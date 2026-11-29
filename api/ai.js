// MiMo Store Azmira — assistante Mira (IA) sur Vercel.
// Fournisseurs compatibles OpenAI, par ordre de priorité :
//   AGNES_API_KEY · GROQ_API_KEY · OPENAI_API_KEY · Vercel AI Gateway (AI_GATEWAY_API_KEY ou OIDC Vercel)
// Aucune clé ne doit être écrite dans le code : tout passe par les variables d'environnement Vercel.
import { json, readJson, clean, rateLimited } from './_lib/http.js';

function provider(request) {
  const env = process.env;
  if (env.AGNES_API_KEY) return { name: 'Agnes AI', base: 'https://apihub.agnes-ai.com/v1', key: env.AGNES_API_KEY, model: env.AGNES_MODEL || 'agnes-3.0-flash' };
  if (env.GROQ_API_KEY) return { name: 'Groq', base: 'https://api.groq.com/openai/v1', key: env.GROQ_API_KEY, model: env.GROQ_MODEL || 'openai/gpt-oss-20b' };
  if (env.OPENAI_API_KEY) return { name: 'OpenAI', base: 'https://api.openai.com/v1', key: env.OPENAI_API_KEY, model: env.OPENAI_MODEL || 'gpt-4.1-mini' };
  const gw = env.AI_GATEWAY_API_KEY || request.headers.get('x-vercel-oidc-token') || env.VERCEL_OIDC_TOKEN;
  if (gw) return { name: 'Vercel AI Gateway', base: 'https://ai-gateway.vercel.sh/v1', key: gw, model: env.AI_GATEWAY_MODEL || 'openai/gpt-4.1-mini' };
  return null;
}

function visionProvider(request) {
  const p = provider(request);
  if (!p) return null;
  if (p.name === 'Agnes AI') return { ...p, model: process.env.AGNES_VISION_MODEL || p.model || 'agnes-3.0-flash', vision: true };
  if (p.name === 'OpenAI') return { ...p, model: process.env.OPENAI_VISION_MODEL || process.env.OPENAI_MODEL || 'gpt-4.1-mini', vision: true };
  if (p.name === 'Vercel AI Gateway') return { ...p, model: process.env.AI_GATEWAY_VISION_MODEL || p.model, vision: true };
  if (p.name === 'Groq' && process.env.GROQ_VISION_MODEL) return { ...p, model: process.env.GROQ_VISION_MODEL, vision: true };
  return { ...p, vision: false };
}

const CATEGORIES = [
  'Femme — hauts', 'Femme — bas', 'Femme — robes', 'Homme — hauts', 'Homme — bas', 'Vestes & manteaux', 'Enfant', 'Bébé', 'Chaussures', 'Sacs & bagagerie', 'Accessoires', 'Bijoux & montres', 'Sport',
  'Déco', 'Cuisine', 'Livres', 'Jeux & jouets', 'Puériculture',
  'Téléphonie', 'Audio', 'Informatique', 'Jeux vidéo',
  'Outils voiture', 'Pièces auto', 'Pièces scooter / moto', 'Équipement moto',
  'Outillage', 'Jardin', 'Autre',
];
const CONDITIONS = ['Neuf avec étiquette', 'Neuf sans étiquette', 'Comme neuf', 'Peu porté (2 à 3 fois)', 'Peu porté (une dizaine de fois)', 'Très bon état', 'Bon état', 'Satisfaisant', 'Usé (traces visibles)', 'À réparer', 'Pour pièces'];
const WEIGHTS = ['< 250 g', '250 – 500 g', '500 g – 1 kg', '1 – 2 kg', '2 – 5 kg', '> 5 kg'];
const LOT_LINE = 'Lot possible, prix dégressif.';

function pickClosest(value, allowed) {
  const v = String(value || '').trim();
  if (!v) return '';
  const exact = allowed.find((a) => a.toLowerCase() === v.toLowerCase());
  if (exact) return exact;
  const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const nv = norm(v);
  const hit = allowed.find((a) => norm(a).includes(nv) || nv.includes(norm(a)));
  return hit || '';
}

function ensureLotLine(text) {
  let t = clean(text, 1500);
  if (!t) return LOT_LINE;
  if (!/lot possible,\s*prix d[ée]gressif\.?/i.test(t)) t = t.replace(/\s+$/, '') + (t.endsWith('.') ? ' ' : '. ') + LOT_LINE;
  return t;
}

function gramsFrom(v) {
  if (typeof v === 'number') return v > 0 ? v : 0;
  const m = String(v || '').replace(',', '.').match(/(\d+(?:\.\d+)?)\s*(kg|g)?/i);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  return (m[2] || '').toLowerCase() === 'kg' || (!m[2] && n < 30) ? n * 1000 : n;
}
function weightBucket(g) {
  if (!(g > 0)) return '';
  if (g < 250) return WEIGHTS[0]; if (g <= 500) return WEIGHTS[1]; if (g <= 1000) return WEIGHTS[2];
  if (g <= 2000) return WEIGHTS[3]; if (g <= 5000) return WEIGHTS[4]; return WEIGHTS[5];
}

function normalizeFiche(data) {
  const category = pickClosest(data.category, CATEGORIES) || 'Autre';
  const condition = pickClosest(data.condition, CONDITIONS);
  const weight = weightBucket(gramsFrom(data.weightGrams)) || pickClosest(data.weight, WEIGHTS) || weightBucket(gramsFrom(data.weight));
  const price = Math.max(0, Math.round((+data.price || 0) * 2) / 2);
  const floor = Math.max(0, Math.round((+data.floorPrice || price * 0.7) * 2) / 2);
  return {
    title: clean(data.title, 90),
    brand: clean(data.brand, 60),
    category,
    size: clean(data.size, 30),
    color: clean(data.color, 40),
    material: clean(data.material, 80),
    condition,
    details: clean(data.details, 800),
    description: ensureLotLine(data.description || data.details),
    price,
    floorPrice: floor,
    weight,
  };
}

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

// Fiche depuis les photos : consignes strictes, aucune invention.
const ANALYZE_SYSTEM = `Tu es un vérificateur d'articles d'occasion pour MiMo Store (revente en France). Tu décris UNIQUEMENT ce qui est clairement visible sur les photos fournies. Tu n'inventes jamais rien : pas de détail, de marque, de taille, de matière, de modèle, de défaut ni d'accessoire que tu ne vois pas nettement. Dans le doute, tu laisses le champ vide. Tu réponds uniquement par un objet JSON valide, sans texte autour, sans balises Markdown.`;
const ANALYZE_PROMPT = `Remplis la fiche de cet article à partir des photos (une photo peut être l'étiquette).

Règles strictes :
- brand : uniquement si la marque est lisible sur l'étiquette ou l'article, recopiée telle qu'écrite. Sinon "".
- size : uniquement la taille lue sur l'étiquette, recopiée telle quelle (ex. "M", "42", "8 ans"). Ne jamais deviner. Sinon "".
- material : uniquement la composition lue sur l'étiquette, recopiée mot pour mot avec les pourcentages (ex. "98% coton, 2% élasthanne"). Ne jamais déduire la matière de l'aspect. Sinon "".
- color : la couleur principale visible, en un ou deux mots simples (ex. "Bleu", "Noir").
- title : court (type d'article + marque + taille si connues), sans adjectif ni emoji.
- category, une seule valeur parmi : ${CATEGORIES.join(' | ')}. Si aucune ne convient clairement : "Autre".
- condition, une seule valeur exactement parmi : ${CONDITIONS.join(' | ')}. Choisis selon l'usure réellement visible ; "Neuf avec étiquette" seulement si l'étiquette de vente est visible attachée. Si l'état n'est pas évaluable sur les photos : "".
- details : uniquement des faits visibles et vérifiables (défauts, accessoires présents, inscriptions lues). Pas d'avis, pas de supposition, pas de mot comme "superbe", "intemporel", "soigné". Si rien de notable : "".
- description : courte et rapide, 1 à 2 phrases factuelles maximum, sans superlatif, puis se termine exactement par « ${LOT_LINE} ».
- price : prix de revente d'occasion réaliste en euros (nombre), tel qu'il se vend vraiment sur Vinted ou Leboncoin pour cette marque et cet état ; reste prudent. floorPrice : environ 70 à 80 % du prix.
- weightGrams : OBLIGATOIRE, poids d'expédition estimé en grammes (article + emballage), nombre entier, d'après le type d'article (ex. t-shirt 200, jean 600, pull 500, veste 1000, manteau 1500, baskets 1100, sac 800, téléphone 350, livre 450). Ne jamais laisser vide : donne ton estimation la plus probable.
- weight : la tranche correspondant à weightGrams, une seule valeur parmi : ${WEIGHTS.join(' | ')}.

Réponds uniquement avec ce JSON : {"title":"","brand":"","category":"","size":"","color":"","material":"","condition":"","details":"","description":"","price":0,"floorPrice":0,"weightGrams":0,"weight":""}`;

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

export async function GET(request) {
  const p = visionProvider(request) || provider(request);
  return json(200, { ok: !!p, provider: p?.name || null, model: p?.model || null, vision: !!(p && p.vision) });
}

export async function POST(request) {
  if (rateLimited(request, 40)) return json(429, { error: 'Trop de demandes, patiente une minute.' });
  const action = new URL(request.url).searchParams.get('action') || 'chat';
  const p = provider(request);
  if (!p) return json(503, { error: "Aucune IA n'est configurée. Ajoute AGNES_API_KEY, GROQ_API_KEY, OPENAI_API_KEY ou active Vercel AI Gateway dans les variables d'environnement du projet Vercel." });
  try {
    const body = await readJson(request, action === 'analyze' ? 4_000_000 : 2_000_000);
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
    if (action === 'analyze') {
      const vp = visionProvider(request);
      if (!vp) return json(503, { error: "Aucune IA n'est configurée." });
      if (!vp.vision) return json(503, { error: "Le fournisseur IA actuel n'accepte pas les photos. Ajoute OPENAI_API_KEY (modèle vision) ou une clé Agnès." });
      const images = (Array.isArray(body.images) ? body.images : []).slice(0, 6);
      const content = [];
      content.push({ type: 'text', text: ANALYZE_PROMPT });
      let n = 0;
      for (const img of images) {
        const role = clean(img?.role, 20) || 'photo';
        let url = String(img?.url || img?.data || '');
        if (url.startsWith('data:image/')) {
          if (url.length > 1_200_000) continue;
        } else if (/^https:\/\/\S+$/i.test(url)) {
          url = url.slice(0, 2000);
        } else continue;
        content.push({ type: 'text', text: role === 'label' || role === 'etiquette' ? 'Photo d\'étiquette :' : `Photo ${n + 1} :` });
        content.push({ type: 'image_url', image_url: { url } });
        n += 1;
      }
      if (!n) return json(400, { error: 'Ajoute au moins une photo.' });
      const text = await complete(vp, [
        { role: 'system', content: ANALYZE_SYSTEM },
        { role: 'user', content },
      ], { maxTokens: 700, temperature: 0, jsonMode: vp.name !== 'Agnes AI' });
      const data = parseJson(text);
      if (!data) return json(502, { error: "L'analyse n'a pas pu être lue, réessaie." });
      return json(200, { ...normalizeFiche(data), provider: vp.name, model: vp.model });
    }
    return json(404, { error: 'Action IA inconnue.' });
  } catch (e) {
    return json(e.status || 500, { error: e.message || 'Erreur IA.' });
  }
}
