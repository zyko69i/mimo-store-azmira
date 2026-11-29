# MiMo Store Azmira

Studio de revente multi-plateformes (Vinted, Leboncoin, Facebook Marketplace et vitrine en ligne), inspiré du concept AZMIRA et poussé plus loin.

## Fonctionnalités

- **Tableau de bord** : CA et bénéfice du mois, valeur du stock, ventes des 6 derniers mois, plateformes qui vendent le mieux, colis à préparer, articles qui traînent avec baisse de prix suggérée.
- **Stock** : fiches article complètes (jusqu'à 6 photos avec rotation, catégories, état, prix d'achat / affiché / plancher, emplacement, SKU), marge en direct, repère de prix hors-ligne et estimation IA, historique des prix, étiquette QR imprimable, duplication.
- **Annonces** : texte prêt à coller adapté à chaque plateforme, avec la phrase de fin sur les lots (jamais en double), amélioration par l'assistante Mira, copie en un clic, « Marquer en ligne ».
- **Ventes & envois** : suivi À envoyer → Envoyé → Livré → Payé, délai de 5 jours ouvrés (week-ends et jours fériés français exclus), alertes de retard, numéro de suivi, frais de port, net et bénéfice.
- **Clients** : carnet d'acheteurs, historique d'achats, total dépensé.
- **Comptabilité micro-entreprise** : tableau mensuel, dépenses, cotisations URSSAF estimées (12,3 %, versement libératoire 1 % en option), suivi du seuil de 203 100 €, export CSV du livre des recettes. Repères : [cotisations](https://entreprendre.service-public.gouv.fr/vosdroits/F37353), [seuils](https://entreprendre.service-public.gouv.fr/vosdroits/F36232).
- **Vitrine en ligne** (`/#/boutique`) : boutique publique avec filtres, fiche produit, panier et commande par WhatsApp ou e-mail.
- **Mira** : assistante qui connaît le stock, les ventes et les envois. Sans clé IA, elle répond en mode hors-ligne (bilan, colis, articles qui traînent, annonces à publier).
- **Réglages** : boutique, frais par plateforme, règles (délai, marge minimale, baisse suggérée), sauvegarde/restauration JSON, données de démo.

Les données sont enregistrées dans le navigateur (IndexedDB). L'export JSON inclut les photos importées. Pense à sauvegarder régulièrement.

## Stack

Vite, React 18, TypeScript, Tailwind CSS, fonctions serverless Vercel (`api/`), Vercel Blob pour la vitrine.

## Déploiement sur Vercel

1. Sur [vercel.com/new](https://vercel.com/new), importe le dépôt GitHub `mimo-store-azmira` (preset Vite détecté automatiquement).
2. Déploie. Le stock, les ventes et la comptabilité marchent tout de suite sur l'appareil. L'IA en ligne et la vitrine partagée attendent les variables ci-dessous.

### Variables d'environnement

La publication de la vitrine et Mira en ligne exigent l'empreinte de la clé de boutique. Sans elle, les routes refusent l'appel (l'application continue en mode hors-ligne). La clé elle-même reste dans le navigateur (Réglages) : seule son empreinte est sur le serveur. Ne commite jamais la clé ni l'empreinte.

| Variable | Rôle |
| --- | --- |
| `MIMO_SHOP_KEY_HASH` | Empreinte SHA-256 de la clé de boutique. Obligatoire pour publier et pour appeler l'IA. |
| `AGNES_API_KEY`, `GROQ_API_KEY` ou `OPENAI_API_KEY` | Active l'assistante Mira (une seule suffit, testées dans cet ordre). |
| `AI_GATEWAY_API_KEY` | Alternative : clé Vercel AI Gateway. Sinon, le serveur utilise `VERCEL_OIDC_TOKEN` (posé par Vercel, jamais envoyé par le navigateur). |
| `BLOB_READ_WRITE_TOKEN` | Ajouté automatiquement quand tu crées un store Blob (Storage → Create → Blob → Connect au projet). Active la vitrine publique. |
| `MIMO_BLOB_ACCESS` | Mettre `public` si le store Blob est public (par défaut : privé). |

#### Générer `MIMO_SHOP_KEY_HASH`

Dans Réglages, copie la clé de boutique (48 caractères hexadécimaux), puis sur ton ordinateur :

```bash
node --input-type=module -e "import {createHash} from 'node:crypto'; const key=process.argv[1]; if(!/^[a-f0-9]{48}$/.test(key)) { console.error('La clé doit faire 48 caractères hexadécimaux.'); process.exit(1);} console.log(createHash('sha256').update('mimo-shop-v1:'+key).digest('hex'));" TA_CLE
```

Colle la ligne affichée (64 caractères hexadécimaux) dans `MIMO_SHOP_KEY_HASH` sur Vercel → Settings → Environment Variables, pour Production (et Preview si tu t'en sers). Redéploie ensuite. Le premier navigateur venu ne peut plus revendiquer la vitrine.

#### Plafond Vercel AI Gateway

Si Mira passe par Vercel AI Gateway, pose un budget : sans plafond, la dépense de la passerelle n'est pas bornée. Ouvre [AI Gateway → Budgets](https://vercel.com/docs/ai-gateway/observability-and-spend/budgets), ajoute un budget de projet (montant en dollars, renouvellement mensuel). Le contrôle se fait avant chaque appel. Ce budget ne couvre pas une clé fournisseur personnelle (`AGNES_API_KEY`, `GROQ_API_KEY`, `OPENAI_API_KEY`) : dans ce cas, fixe aussi le plafond chez le fournisseur.

Après avoir ajouté une variable, redéploie le projet.

## Développement local

```bash
npm install
npm test
npm run dev
```

Les routes `/api` ne tournent qu'avec `vercel dev` ; sans elles, l'application bascule sur ses modes hors-ligne.
