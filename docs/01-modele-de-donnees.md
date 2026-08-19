# Étape 1 — Modèle de données

Fichiers livrés :

| Fichier | Contenu |
|---|---|
| `prisma/schema.prisma` | 40 modèles, 39 énumérations |
| `prisma/migrations/*_init/` | DDL généré |
| `prisma/migrations/*_rls_and_constraints/` | RLS, rôles, contraintes métier |
| `prisma/tests/rls-isolation.test.sql` | Preuve d'isolation, 5 scénarios |

Vérifié sur PostgreSQL 16 : les deux migrations s'appliquent, les 5 tests
d'isolation passent.

---

## 1. Le principe d'isolation

**La base est partagée, l'isolation est appliquée par PostgreSQL, pas par le
code applicatif.**

C'est la seule décision structurante du schéma. La justification tient en une
phrase : dans un produit qui expose les enregistrements téléphoniques et les
clients de commerces concurrents, un `where` oublié dans une requête ne doit
pas être une fuite de données. Avec Row Level Security, un `where` oublié
renvoie zéro ligne.

Les alternatives écartées :

- **Une base par agence.** Isolation parfaite, mais 50 agences = 50 bases à
  migrer, et les requêtes transverses (ma marge, mon usage global) deviennent
  impossibles. Écarté pour le MVP ; le schéma reste compatible avec un
  éclatement futur puisque `agency_id` est présent partout.
- **Un schéma PostgreSQL par agence.** Même problème de migration, plus une
  limite dure du pooler de connexions.
- **Filtrage applicatif seul.** C'est ce que font la plupart des SaaS, et c'est
  la source la plus courante de fuite inter-locataire.

### Comment ça marche concrètement

Trois variables de session, posées par transaction avec `SET LOCAL` :

```
app.agency_id     UUID de l'agence            — obligatoire
app.business_id   UUID du commerce, vide = toute l'agence
app.bypass_rls    'on' pour les tâches de fond
```

Prédicat appliqué à 24 tables :

```sql
app.bypass_rls() OR (
  agency_id = app.current_agency_id()
  AND (app.current_business_id() IS NULL OR business_id = app.current_business_id())
)
```

Point important : si `app.agency_id` n'est pas posé, `current_agency_id()`
renvoie NULL, la comparaison vaut NULL, donc faux. **Le défaut est le refus.**
Une requête sans contexte ne voit rien — c'est le scénario 1 du test.

Le prédicat sert à la fois de `USING` (lecture) et de `WITH CHECK` (écriture) :
on ne peut pas non plus *écrire* chez le voisin. C'est le scénario 5.

### Le contournement est doublement verrouillé

Les tâches de fond (traitement post-appel, génération des rapports, purge) et
le support plateforme ont besoin d'un accès transverse. `app.bypass_rls()` ne
renvoie vrai que si **la variable de session est posée ET le rôle PostgreSQL
courant est membre de `rezar_admin`**. Le rôle utilisé par l'application web
n'est membre que de `rezar_app` : même une injection SQL réussie côté web ne
peut pas s'octroyer le contournement.

`FORCE ROW LEVEL SECURITY` est activé partout, pour que le propriétaire des
tables soit lui aussi soumis aux politiques.

⚠️ Un rôle `SUPERUSER` ou `BYPASSRLS` contourne tout. C'est pourquoi le test
crée son propre rôle `NOSUPERUSER NOBYPASSRLS` : testé avec `postgres`, il
serait faussement vert. **En production, l'application ne doit jamais se
connecter avec le rôle propriétaire de la base.**

### `agency_id` dénormalisé partout

Chaque table locataire porte `agency_id`, même quand il est déductible par
jointure (`transcript_segments` → `transcripts` → `calls` → `businesses`).

Trois raisons : la politique RLS reste une comparaison sur une seule colonne
indexée, sans jointure récursive dans le plan ; la purge et l'export d'agence
deviennent un `DELETE ... WHERE agency_id = ...` par table ; et un éclatement
futur en base-par-agence devient un simple filtre à l'export.

Le coût est un risque d'incohérence si le code écrit un `agency_id` qui ne
correspond pas au parent. Traité à l'étape 3 par un repository qui dérive
toujours `agency_id` du contexte de session, jamais d'une entrée utilisateur.

### Politiques particulières

| Table | Règle | Pourquoi |
|---|---|---|
| `agencies` | `id = current_agency_id()` | L'agence ne voit qu'elle-même |
| `businesses` | portée sur `id`, pas `business_id` | Le commerce *est* la dimension |
| `brands` | la marque d'agence (`business_id IS NULL`) reste lisible en session commerce | Sinon le tableau de bord du commerce perd son habillage blanc |
| `subscriptions`, `invoices`, `api_keys` | sessions agence uniquement | Un propriétaire de commerce ne doit pas voir ce que l'agence paie à la plateforme — c'est la marge de mon client |
| `phone_numbers` | `agency_id IS NOT NULL AND ...` | Les numéros du pool plateforme non attribués restent invisibles |
| `webhook_events`, `idempotency_keys` | `bypass_rls()` seul | Données de plateforme, jamais exposées |
| `audit_logs` | lecture locataire, `INSERT` séparé | Un locataire ne doit pas pouvoir modifier son propre journal |
| `users`, `auth_*`, `plans` | hors RLS | Tables d'identité globales ; l'accès passe par `memberships`, qui est protégée |

---

## 2. Les trois niveaux

```
Platform  →  Agency  →  Business
 (moi)      (client     (client
             payant)     final)
```

### `User` est global, `Membership` porte la portée

Un utilisateur = une adresse courriel unique sur toute la plateforme. Le
rattachement passe par `Membership(user, agency, business?, role)`.

Pourquoi global : un propriétaire de garage peut être servi par deux agences
différentes (une pour son garage, une pour son commerce de déneigement). Avec
un `User` scopé par agence, il aurait deux mots de passe et deux comptes MFA
pour la même adresse. Avec un `User` global, il a un compte et deux adhésions.

La règle qui protège la marque blanche : **`AuthSession` porte un
`membership_id`**. Une session = un contexte locataire, et un seul. Changer
d'agence force une nouvelle session. Le contexte RLS est dérivé de l'adhésion
de la session, jamais d'un paramètre de requête.

`Membership.business_id` fait la bascule entre les deux familles de rôles :

- `NULL` → rôles `AGENCY_*`, accès à tous les commerces de l'agence
- renseigné → rôles `BUSINESS_*`, accès strictement à ce commerce

Le même mécanisme couvre le cas « l'agence donne un accès en lecture au
propriétaire du commerce » sans table supplémentaire.

### Marque blanche : `Brand`, résolue en cascade

`Brand` porte le nom affiché, le logo, les couleurs, **et les expéditeurs des
courriels et SMS**. Résolution : marque du commerce ?? marque de l'agence ??
défaut plateforme. Une agence peut ainsi laisser sa marque par défaut sur 45
commerces et co-marquer les 5 gros comptes.

`CustomDomain` est séparé et porte un `kind` (`APP`, `REPORTS`, `EMAIL`) parce
qu'une agence a besoin d'au moins deux domaines distincts : celui du tableau de
bord et celui qui signe les courriels (DKIM/SPF). L'état de vérification DNS et
les enregistrements attendus sont stockés pour être affichés tels quels dans
l'interface d'onboarding.

---

## 3. Les décisions non évidentes

### La configuration de l'agent est versionnée, les appels pointent vers la version

`AgentConfig` est le brouillon modifiable. `AgentConfigVersion` est un
instantané figé : configuration + heures + services + base de connaissances +
règles d'escalade, plus le **prompt système compilé** et les **définitions
d'outils** effectivement envoyés au modèle. `Call.agent_config_version_id`
pointe vers cette version.

Pourquoi : quand un propriétaire appelle son agence en disant « votre IA a
promis un prix de 300 $ », il faut pouvoir répondre avec le prompt exact en
vigueur ce jour-là. Sans versionnement, la configuration a déjà changé dix fois
et la preuve est perdue.

C'est aussi ce qui permet de comparer objectivement deux versions de prompt sur
les taux de prise de rendez-vous.

### Le triage d'urgence est déterministe, pas laissé au modèle

`EscalationRule` est une table de règles évaluées par du code, **après** la
classification par l'IA. Le modèle produit une intention et un niveau
d'urgence ; c'est le code qui décide de transférer, avec un `priority`, un
`transfer_timeout_seconds` et un `fallback_action`.

Pourquoi : « transférer l'appel au propriétaire à 3 h du matin » est une
décision qui doit être auditable et reproductible. Un modèle qui hallucine une
urgence coûte un client. Le modèle classe, la règle décide.

### Le calcul du revenu récupéré est figé à la génération

`UsagePeriod.recovered_revenue_cents` et `MonthlyReport.metrics` sont écrits une
fois et ne bougent plus. `MonthlyReport.brand_snapshot` fige aussi la marque.

Pourquoi : c'est le chiffre qui empêche l'annulation. Si le propriétaire change
sa « valeur moyenne de contrat » de 800 $ à 500 $ en septembre, le rapport
d'août déjà envoyé ne doit pas se réécrire — sinon le PDF dans sa boîte courriel
ne correspond plus à ce que montre le tableau de bord, et la confiance tombe.

Les paramètres du calcul vivent sur `Business` :

- `average_job_value_cents` — saisi à la configuration
- `emergency_job_value_cents` — les urgences valent plus
- `close_rate_basis_points` — pondération prudente (7000 = 70 %), pour ne pas
  annoncer un chiffre invraisemblable qui décrédibiliserait tout le rapport
- `count_after_hours_as_recovered` — un appel hors heures est-il compté ?

Et deux drapeaux sur `Call` alimentent le numérateur :

- `is_after_hours` — l'appel est arrivé hors des heures d'ouverture
- `is_recovered_missed_call` — l'appel est arrivé **par renvoi sur non-réponse
  ou occupation** : c'est littéralement un appel qui aurait sonné dans le vide

### Le coût est ventilé par appel

`CallCost` sépare téléphonie, transfert, STT, TTS, tokens LLM (entrée / sortie /
cache), SMS et stockage, en **micro-cents (`BigInt`)**. Pas de flottant sur de
l'argent, et une granularité qui survit à un coût de 0,0004 $ par appel.

C'est la table qui répond à « quelle est ma marge sur ce client ».
`attributed_revenue_micros` porte la part de revenu imputée à l'appel, ce qui
rend la marge calculable par appel, par commerce, par agence.

Les fournisseurs facturent en USD, la vente se fait en CAD : `currency` est
stockée explicitement, la conversion n'est jamais implicite.

### Un abonnement Stripe par agence, pas par commerce

`Subscription` est unique par agence : un article de licence dont la quantité
suit le nombre de commerces `ACTIVE`, plus un article à l'usage pour les minutes
en dépassement.

Pourquoi : l'agence est mon client payant. 50 abonnements Stripe pour une
agence de 50 commerces, ce sont 50 factures, 50 cycles de facturation et un
cauchemar de prorata au moindre ajout. Avec une quantité, ajouter un commerce
est un `PATCH` de quantité et Stripe gère le prorata.

**Aucune donnée de carte n'apparaît dans le schéma** — et n'apparaîtra jamais.
Checkout et Billing Portal hébergés par Stripe ; nous ne stockons que des
identifiants Stripe et un miroir en lecture des factures.

L'usage est agrégé dans `UsagePeriod` et reporté à Stripe **une seule fois par
période** (`reported_to_stripe_at`), plutôt qu'événement par événement : c'est
idempotent par construction et cent fois moins d'appels API.

### Chiffrement enveloppe des enregistrements

`Recording` ne contient jamais l'audio ni une clé en clair. Il porte
`storage_key`, `encryption_key_id` (référence KMS), `data_key_ciphertext` et
`encryption_iv`. Chaque enregistrement a sa propre clé de données, chiffrée par
la clé maître. Révoquer l'accès à un enregistrement, ou faire tourner la clé
maître, ne demande pas de rechiffrer les fichiers.

Même schéma pour les jetons OAuth de `CalendarConnection`
(`access_token_ciphertext`, `refresh_token_ciphertext`) et le secret MFA.

`purge_at` est calculé à l'écriture depuis `Business.recording_retention_days`
(30 / 90 / 365). L'index `(purge_at, purged_at)` fait de la purge un balayage
trivial. La rétention des transcriptions est **séparée** de celle de l'audio :
la valeur métier est dans le texte, le risque de vie privée est dans la voix.

### `Contact` est dédupliqué par commerce, pas par agence

`@@unique([business_id, phone_e164])`. Deux commerces d'une même agence ne
partagent jamais leur clientèle — même s'il s'agit du même numéro. C'est une
contrainte commerciale autant que légale : le fichier client appartient au
commerce.

### `CallEvent`, la boîte noire

Journal append-only avec un décalage en millisecondes depuis le début de
l'appel : annonce d'enregistrement jouée, ouverture du flux média, détection de
langue, interruption (barge-in), appel d'outil, garde-fou déclenché, tentative
de transfert, bascule de repli, raccrochage.

Sans cette table, un appel qui tourne mal est indébogable après coup. Avec
elle, on reconstitue la seconde exacte où la latence a dérapé. C'est aussi la
source de `median_response_latency_ms` sur `Call` — la contrainte des 800 ms
n'est mesurable que si elle est enregistrée.

### Idempotence à deux niveaux

- `WebhookEvent` — tout webhook entrant est écrit avant traitement, avec
  `@@unique([provider, provider_event_id])` et `signature_verified`. Twilio et
  Stripe rejouent ; l'unicité rend le rejeu inoffensif.
- `IdempotencyKey` — pour nos propres écritures. Un `book_appointment` rejoué
  par une reprise de tâche ne crée pas deux rendez-vous.
- `Message.idempotency_key` — un résumé ne part jamais deux fois au
  propriétaire.

---

## 4. Contraintes posées dans la base

Au-delà de RLS, la migration `_rls_and_constraints` pose :

- Index unique partiel : une seule marque par défaut par agence
- `CHECK` : bornes de périodes, `end_at > start_at`, jour de semaine 0–6,
  heures d'ouverture cohérentes, fourchette de prix cohérente, taux de
  conversion entre 0 et 100 %, rétention entre 1 et 3650 jours
- `CHECK` de format E.164 sur `phone_numbers.e164` et `contacts.phone_e164`
- **Contrainte d'exclusion GiST** : aucun chevauchement de rendez-vous pour un
  même intervenant, sur les statuts actifs. Le double-booking devient
  impossible même en cas de course entre deux appels simultanés — un cas très
  réel quand deux personnes appellent le même plombier à la même seconde.

---

## 5. Choix techniques mineurs

| Choix | Justification |
|---|---|
| `uuid(7)` en clé primaire | Ordonné dans le temps : bien meilleure localité d'index que UUIDv4 sur `calls` et `call_events`, sans exposer de compteur séquentiel |
| `snake_case` partout (`@map`) | Le SQL brut, les politiques RLS et les requêtes analytiques restent lisibles sans guillemets |
| `timestamptz(3)` sur tous les `DateTime` | Commerces à cheval sur plusieurs fuseaux, heure avancée : `timestamp` sans fuseau est une classe de bogues à elle seule. Les dates de période restent en `date` |
| Argent en `Int` (cents), coûts en `BigInt` (micro-cents) | Jamais de flottant sur de l'argent |
| Base de connaissances compilée dans le prompt, pas de RAG | Une base par commerce tient largement dans la fenêtre de contexte ; un aller-retour d'embedding coûterait de la latence sur une contrainte à 800 ms. `KnowledgeItem.priority` gère la troncature si nécessaire |
| Prisma 7 (`prisma.config.ts`) | Les URLs de connexion ne sont plus dans le schéma |
| Suppression douce (`deleted_at`) sur agence / commerce / utilisateur | Une suppression accidentelle de commerce ne doit pas emporter 12 mois d'enregistrements. La purge réelle est un travail planifié |

---

## 6. Ce que le schéma ne couvre pas encore

À traiter aux étapes suivantes, volontairement laissé de côté :

- **Partitionnement** de `call_events` et `transcript_segments`. À 50 agences ×
  50 commerces × 30 appels/jour, `call_events` dépasse 100 M de lignes par an.
  Le partitionnement mensuel par `occurred_at` se pose sans changer le schéma
  Prisma.
- **Vues matérialisées** pour les tableaux de bord. `UsagePeriod` couvre le
  mensuel ; le « aujourd'hui / 7 derniers jours » se calcule à la volée tant
  que le volume est faible.
- **Table de tâches.** Le choix de file (étape 2) décidera s'il faut une table
  ou si le fournisseur gère la durabilité.
- **`pgvector`.** Prévu si la base de connaissances dépasse la fenêtre de
  contexte. Pas au MVP.
