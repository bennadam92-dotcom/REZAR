# Reza — SaaS de réservation en ligne

Reza est une plateforme **multi-tenant** de réservation pour salons de coiffure, barbershops,
instituts de beauté et autres commerces de proximité. Chaque commerce s'inscrit, configure ses
prestations et horaires, obtient une **page de réservation publique partageable**, et gère ses
rendez-vous depuis un **tableau de bord**.

C'est la généralisation en produit SaaS de la page mono-salon « Sizo ».

## Stack

- **Backend** : Python 3 — bibliothèque standard uniquement (`http.server` + `sqlite3`). **Zéro dépendance à installer.**
- **Base de données** : SQLite (`reza.db`, créé automatiquement).
- **Auth** : mots de passe hachés (PBKDF2-HMAC-SHA256), sessions par token signé HMAC (30 jours).
- **Frontend** : HTML/CSS/JS pur (aucun build), thème sombre responsive.

## Lancer

```bash
py saas/server.py
# puis ouvrir http://127.0.0.1:8000
```

Le port peut être changé via la variable d'environnement `PORT`.

## Compte de démonstration

- **Email** : `demo@reza.app`
- **Mot de passe** : `demo1234`
- **Page publique** : http://127.0.0.1:8000/b/sizo

## Pages

| URL              | Rôle                                                        |
|------------------|-------------------------------------------------------------|
| `/`              | Landing marketing + grille tarifaire (Découverte / Pro)     |
| `/login`         | Connexion + inscription d'un commerce                       |
| `/dashboard`     | Espace pro : aperçu, rendez-vous, prestations, paramètres   |
| `/b/<slug>`      | Page de réservation publique du commerce (partageable)      |

## Fonctionnalités

- Inscription d'un commerce → slug unique + prestations par défaut créées automatiquement.
- Page publique : le client choisit prestations → date → créneau libre → coordonnées → confirme.
- **Anti-double-réservation** : un créneau pris est verrouillé (renvoie 409). Les créneaux passés
  sont automatiquement grisés.
- Créneaux générés dynamiquement à partir des horaires, jours d'ouverture et durée de créneau.
- Dashboard : statistiques du jour, CA à venir, gestion (annulation) des rendez-vous, CRUD des
  prestations, réglages (horaires, jours, devise, adresse…).
- **Photo de profil** du salon (Paramètres + onboarding), affichée sur la page de réservation.
- **Multi-coiffeurs** : chaque coiffeur a son propre planning ; le client choisit son coiffeur (ou
  « peu importe » → premier disponible). Capacité d'un créneau = nombre de coiffeurs. Gestion des
  coiffeurs dans les Paramètres et l'onboarding.
- **Offre** : un seul plan `Pro` (29 €/mois, 30 prestations, rendez-vous illimités) avec **15 jours
  d'essai gratuit** offerts à chaque nouvelle inscription (sans carte bancaire). Le tableau de bord
  affiche le nombre de jours restants ; à la fin de l'essai, le compte reste marqué `Pro`.

## API (résumé)

| Méthode | Endpoint                          | Auth | Description                     |
|---------|-----------------------------------|------|---------------------------------|
| POST    | `/api/register`                   | —    | Créer un commerce               |
| POST    | `/api/login`                      | —    | Se connecter                    |
| GET     | `/api/me`                         | ✔    | Profil + statistiques           |
| PUT     | `/api/business`                   | ✔    | Réglages du commerce            |
| GET/POST/PUT/DELETE | `/api/services[/:id]` | ✔    | Gestion des prestations         |
| GET     | `/api/appointments?day=`          | ✔    | Lister les rendez-vous          |
| POST    | `/api/appointments/:id/cancel`    | ✔    | Annuler un rendez-vous          |
| GET     | `/api/public/:slug`               | —    | Infos + prestations publiques   |
| GET     | `/api/public/:slug/slots?day=`    | —    | Créneaux disponibles            |
| POST    | `/api/public/:slug/book`          | —    | Réserver un créneau             |

## Application installable (PWA)

Reza est une **PWA** : depuis Chrome/Edge, une icône « Installer » apparaît dans la barre
d'adresse ; sur mobile, menu → « Ajouter à l'écran d'accueil ». L'app s'ouvre alors en plein écran
comme une vraie appli (manifeste `manifest.webmanifest`, service worker `sw.js`, icônes SVG).

## Paiements Stripe

L'abonnement (formule Solo 19 €/mois ou Salon 39 €/mois, après 15 jours d'essai) est géré par Stripe.

- **Sans configuration → MODE DÉMO** : le bouton « S'abonner » simule un paiement réussi, pour
  tester tout le parcours sans clé ni carte.
- **Mode réel** : copiez `stripe_config.example.json` en `stripe_config.json` et renseignez :
  - `secret_key` : clé secrète (Dashboard Stripe → Développeurs → Clés API, `sk_test_...`)
  - `price_id` : identifiant du prix récurrent 29 €/mois (Produits → créez un produit → prix mensuel)
  - `webhook_secret` : secret du endpoint webhook (`whsec_...`), voir ci-dessous.
  (ou variables d'environnement `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID`, `STRIPE_WEBHOOK_SECRET`.)

Webhook à configurer dans Stripe → URL `https://votre-domaine/api/stripe/webhook`, événements :
`checkout.session.completed`, `invoice.paid`, `customer.subscription.updated`,
`customer.subscription.deleted`.

Cartes de test Stripe : `4242 4242 4242 4242`, date future, CVC quelconque.

## Vérification d'email (code + email de remerciement)

À l'inscription, un **code à 6 chiffres** est envoyé par email et le compte reste « non vérifié »
tant qu'il n'est pas saisi sur `/verify`. Une fois validé, un **email de remerciement** est envoyé
automatiquement et l'utilisateur passe à la configuration (`/onboarding`). Les pages `/dashboard` et
`/onboarding` sont inaccessibles tant que l'email n'est pas vérifié.

- **Sans configuration → MODE DÉMO** : aucun email réel ; le code s'affiche sur la page `/verify`
  et dans la console du serveur.
- **Mode réel** : copiez `email_config.example.json` en `email_config.json` et renseignez votre SMTP
  (ou variables d'environnement `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`).

Exemple Gmail : `host=smtp.gmail.com`, `port=587`, `user=votre@gmail.com`,
`password=` un **mot de passe d'application** (Compte Google → Sécurité → Validation en 2 étapes →
Mots de passe des applications), **pas** votre mot de passe habituel.

## Réinitialiser

Supprimez `saas/reza.db` (et `saas/.secret`) puis relancez le serveur : la base de démo est
recréée automatiquement.

## Pistes d'évolution

- Notifications SMS/email de confirmation et de rappel.
- Paiement d'acompte en ligne (Stripe/Flouci).
- Gestion multi-employés et calendriers par coiffeur.
- Export CSV, statistiques mensuelles, avis clients.
