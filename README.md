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
| 3 | Squelette du code | à venir |
| 4 | Implémentation | à venir |

## Stack

Next.js (App Router) · TypeScript · PostgreSQL (Neon/Supabase) · Prisma 7 ·
Twilio · Stripe Billing · Vercel

## Développement

```bash
npm install
cp .env.example .env          # renseigner DATABASE_URL
npx prisma migrate deploy
psql "$DATABASE_URL" -f prisma/tests/rls-isolation.test.sql
```

`legacy/` contient le prototype Python antérieur, conservé pour référence et
hors du périmètre de la nouvelle architecture.
