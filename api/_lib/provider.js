// Choix du fournisseur IA. Uniquement les variables d'environnement du serveur :
// jamais un en-tête envoyé par le navigateur (x-vercel-oidc-token compris).

export function resolveProvider(env = process.env) {
  if (env.AGNES_API_KEY) return { name: 'Agnes AI', base: 'https://apihub.agnes-ai.com/v1', key: env.AGNES_API_KEY, model: env.AGNES_MODEL || 'agnes-3.0-flash' };
  if (env.GROQ_API_KEY) return { name: 'Groq', base: 'https://api.groq.com/openai/v1', key: env.GROQ_API_KEY, model: env.GROQ_MODEL || 'openai/gpt-oss-20b' };
  if (env.OPENAI_API_KEY) return { name: 'OpenAI', base: 'https://api.openai.com/v1', key: env.OPENAI_API_KEY, model: env.OPENAI_MODEL || 'gpt-4.1-mini' };
  const gw = env.AI_GATEWAY_API_KEY || env.VERCEL_OIDC_TOKEN;
  if (gw) return { name: 'Vercel AI Gateway', base: 'https://ai-gateway.vercel.sh/v1', key: gw, model: env.AI_GATEWAY_MODEL || 'openai/gpt-4.1-mini' };
  return null;
}
