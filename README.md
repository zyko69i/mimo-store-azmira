# AZMIRI

Boutique en ligne & gestion des stocks en temps réel — studio de revente multi-plateformes (Vinted, Leboncoin, Facebook Marketplace et vitrine).

## Fonctionnalités

- **Tableau de bord** : CA et bénéfice du mois, valeur du stock, graphiques linéaires dynamiques (7j / 30j / à vie), camemberts, santé du stock, export CSV.
- **Stock** : navigation hiérarchique par catégories (Vêtements → Bébé/Enfant/Adulte → Genre), fiches complètes, photos, marge en direct.
- **Annonces** : texte prêt à coller par plateforme, assistance Mira.
- **Ventes & envois** : suivi complet, délais ouvrés, alertes.
- **Clients**, **Comptabilité micro-entreprise**, **Vitrine publique** (`/#/boutique`).
- **Mira** : assistante experte vente seconde main (analyse photos, estimation prix réaliste, sans invention).
- **Réglages** : boutique, frais, sauvegarde JSON.

Les données sont enregistrées dans le navigateur (IndexedDB). Pense à exporter une sauvegarde régulièrement.

## Stack

Vite, React 18, TypeScript, Tailwind CSS, fonctions serverless Vercel (`api/`), Vercel Blob pour la vitrine.

## Déploiement sur Vercel

1. Sur [vercel.com/new](https://vercel.com/new), importe le dépôt GitHub `mimo-store-azmira`.
2. Déploie.

### Variables d'environnement (facultatives)

| Variable | Rôle |
| --- | --- |
| `AGNES_API_KEY`, `GROQ_API_KEY` ou `OPENAI_API_KEY` | Active Mira. |
| `AI_GATEWAY_API_KEY` | Alternative Vercel AI Gateway. |
| `BLOB_READ_WRITE_TOKEN` | Active la vitrine publique. |
| `MIMO_BLOB_ACCESS` | `public` si le store Blob est public. |

## Développement local

```bash
npm install
npm run dev
```
