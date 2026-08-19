# Rezar — Réceptionniste IA téléphonique en marque blanche

SaaS B2B2B : les agences s'abonnent, revendent le service à des commerces
locaux. L'IA répond 24/7, qualifie l'appel, prend le rendez-vous et prouve
chaque mois le revenu récupéré.

**Plateforme → Agence → Commerce**, isolation stricte aux trois niveaux.

## État

| Étape | Sujet | État |
|---|---|---|
| 1 | Modèle de données ([docs](docs/01-modele-de-donnees.md)) | à valider |
| 2 | Flux d'appel de bout en bout ([docs](docs/02-flux-appel.md)) | à valider |
| 3 | Squelette du code ([docs](docs/03-squelette.md)) | à valider |
| 4.1 | Outils de l'agent ([docs](docs/04-outils.md)) | à valider |
| 4.2 | Pipeline post-appel ([docs](docs/05-post-appel.md)) | à valider |
| 4.3 | Module audio ([docs](docs/06-audio.md)) | à valider |
| 4.4 | Tableaux de bord | à venir |

## Stack

Next.js (App Router) · TypeScript · PostgreSQL (Neon/Supabase) · Prisma 7 ·
Twilio · Stripe Billing · Vercel

## Développement

```bash
npm install
cp .env.example .env          # renseigner au minimum DATABASE_URL
npx prisma generate
npx prisma migrate deploy
psql "$DATABASE_URL" -f prisma/tests/rls-isolation.test.sql

npm test                      # 214 tests purs, aucune dépendance
npm run test:integration      # 47 tests, requiert DATABASE_URL
npm run typecheck
npm run dev:web               # Next.js  → Vercel
npm run dev:media             # WebSocket → Fly.io
```

## Structure

| Dossier | Rôle |
|---|---|
| `packages/core` | Domaine pur : heures, triage, garde-fous, revenu récupéré, prompt |
| `packages/db` | `withTenant()` — le contexte RLS, seule porte vers les données |
| `packages/voice` | `VoiceProvider` — la frontière fournisseur |
| `packages/audio` | μ-law, WAV, enregistreur bicanal, lecteur cadencé |
| `packages/storage` | Chiffrement enveloppe, signature S3, client R2 |
| `apps/web` | Next.js : tableaux de bord et webhooks |
| `apps/media` | Serveur WebSocket temps réel |

`legacy/` contient le prototype Python antérieur, conservé pour référence et
hors du périmètre de la nouvelle architecture.
