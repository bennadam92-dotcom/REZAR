# Étape 3 — Squelette du code

Le dépôt devient un monorepo npm : deux déployables (Vercel et Fly.io) qui
partagent le schéma, le domaine et la frontière fournisseur.

**Vérifié** : `tsc --noEmit` passe sur 92 fichiers, 62 tests verts,
`next build` produit les 5 routes, le serveur média démarre et refuse les
connexions non authentifiées.

---

## 1. Structure

```
rezar/
├── prisma/                     schéma, migrations, test d'isolation RLS
├── packages/
│   ├── core/                   domaine pur — aucune base, aucun réseau
│   │   ├── src/hours.ts        heures d'ouverture, fuseaux, heure avancée
│   │   ├── src/escalation.ts   évaluation des règles de triage
│   │   ├── src/guardrails.ts   mots d'escalade, garde-fou tarifaire
│   │   ├── src/revenue.ts      revenu récupéré, seaux disjoints
│   │   ├── src/prompt.ts       compilation de la base de connaissances
│   │   ├── src/tools.ts        schémas d'outils, délais, phrases d'attente
│   │   ├── src/money.ts        cents et micro-cents
│   │   └── test/               62 tests
│   ├── db/                     accès aux données
│   │   ├── src/tenant.ts       withTenant() — le contexte RLS
│   │   └── src/idempotency.ts  runOnce()
│   └── voice/                  frontière fournisseur
│       ├── src/provider.ts     VoiceProvider, VoiceSession
│       └── src/providers/      openai-realtime.ts
├── apps/
│   ├── web/                    Next.js → Vercel
│   │   └── src/app/api/        les 4 routes HTTP critiques
│   └── media/                  serveur WebSocket → Fly.io
│       ├── src/server.ts       la 5e route critique
│       ├── src/session.ts      une session = un appel
│       └── fly.toml
└── docs/
```

**Pourquoi `core` ne dépend de rien.** Les règles qui coûtent de l'argent
quand elles sont fausses — le calcul du revenu récupéré, le triage d'urgence,
le garde-fou tarifaire — sont des fonctions pures. Elles se testent en huit
millisecondes, sans base, sans réseau, sans horloge. Les 62 tests tournent en
moins d'une seconde, donc ils tournent vraiment.

---

## 2. Les interfaces principales

### `withTenant` — la seule porte vers les données

```ts
await withTenant({ agencyId, businessId }, async (db) => {
  return db.call.findMany({ where: { outcome: "APPOINTMENT_BOOKED" } });
});
```

Il n'y a pas de `prisma.call.findMany()` direct dans le code applicatif. Le
seul moyen d'obtenir un client est de passer par `withTenant`, qui ouvre une
transaction et pose `app.agency_id` / `app.business_id` avant d'exécuter quoi
que ce soit.

Deux propriétés :

- **`SET LOCAL` est porté par la transaction.** La remise à zéro est garantie
  par PostgreSQL au `COMMIT` comme au `ROLLBACK`, y compris quand une exception
  rend la connexion au pooler. Aucun risque de fuite de contexte entre deux
  requêtes qui partagent une connexion.
- **Le `where` du dessus est une commodité, pas la sécurité.** Si on l'oublie,
  RLS renvoie zéro ligne. L'oubli devient un bogue visible en test, pas une
  fuite silencieuse en production.

`withPlatform(reason, fn)` est la porte de service, avec un motif obligatoire :
un contournement discret n'existe pas, il se lit en revue de code.

### `VoiceProvider` — la frontière fournisseur

```ts
interface VoiceProvider {
  readonly id: string;
  open(params: OpenSessionParams): Promise<VoiceSession>;
  estimateCost(usage: SessionUsage): CostBreakdown;
}
```

`estimateCost` est dans le contrat, pas à côté. La marge par appel est une
exigence produit : un fournisseur qu'on ne sait pas facturer ne se branche pas.
Et les tarifs sont **injectés**, pas codés en dur — ils changent, et la marge
doit rester juste sans redéploiement.

L'audio circule en μ-law 8 kHz, le format de Twilio. Un fournisseur qui exige
du PCM 24 kHz convertit dans son propre adaptateur.

### `runOnce` — l'idempotence sans verrou

```ts
await runOnce(db, { scope: "book_appointment", key: callSid }, async () => {
  const appointment = await createAppointment(...);
  return { resultRef: appointment.id, value: appointment };
});
```

Le verrou est la contrainte d'unicité elle-même : deux exécutions concurrentes
se battent sur l'`INSERT`, la perdante lit le résultat de la gagnante. Une
reprise Inngest ne crée jamais deux rendez-vous.

---

## 3. Les 5 routes critiques

### 1. `POST /api/voice/incoming` — l'appel entrant

Trois contraintes, par ordre d'importance :

1. **Elle ne renvoie jamais une erreur.** Toute exception, y compris une base
   injoignable, se termine par un TwiML de boîte vocale. Un 5xx ferait basculer
   Twilio sur la `voiceFallbackUrl` — ça marche, mais c'est déjà une dégradation.
2. **Elle est courte.** Résoudre le numéro appelé, créer la ligne `Call`,
   renvoyer le `<Connect><Stream>`. Rien d'autre. Tout le reste appartient au
   serveur média.
3. **Elle est idempotente.** `upsert` sur `provider_call_sid` : un rejeu Twilio
   devient une mise à jour sans effet.

C'est aussi ici qu'est posé `isRecoveredMissedCall`, à partir du paramètre
`ForwardedFrom` : un appel arrivé par renvoi sur non-réponse est littéralement
un appel qui aurait sonné dans le vide. Ce drapeau alimente le rapport mensuel.

### 2. `POST /api/voice/fallback` — le filet

La route qui tient la promesse « l'appel ne tombe jamais dans le vide ».
Quatre situations, distinguées par `stage` :

| `stage` | Situation | Suite |
|---|---|---|
| `stream` | Le flux média s'est fermé — fin normale, ou machine Fly morte | Si l'agent avait conclu : raccrochage. Sinon `FAILED_FALLBACK`, transfert, puis boîte vocale |
| `dial` | Un transfert vers un humain s'est terminé | `DialCallStatus` dit si quelqu'un a décroché ; sinon boîte vocale |
| `voicemail` | Un message vient d'être enregistré | Issue `VOICEMAIL_TAKEN` |
| `hard` | Notre route principale n'a pas répondu | Résolution minimale du propriétaire, transfert |

Règle absolue du fichier : il ne renvoie jamais autre chose que du TwiML
valide. Toute exception se termine par une boîte vocale.

Le marquage `FAILED_FALLBACK` compte : un repli après plantage de l'IA n'est
jamais compté comme un appel récupéré dans le rapport.

### 3. `POST /api/voice/status` — la fin d'appel

Un `upsert` de la durée, puis un événement Inngest. Rien de lourd.

Sa vraie fonction est d'être le **chemin de survie du post-traitement** : si le
serveur média est mort en plein appel et n'a rien écrit, ce webhook arrive
quand même et déclenche le traitement en mode dégradé.

L'identifiant d'idempotence est `${CallSid}:${CallStatus}` — « ringing » puis
« completed » sont deux événements du même appel, chacun traité une seule fois.

### 4. `POST /api/webhooks/stripe` — la facturation

Signature vérifiée sur le corps **brut** : un JSON re-sérialisé ne correspond
plus. `event.id` sert de clé d'idempotence, Stripe rejouant jusqu'à trois jours.

Détail qui compte : un défaut de paiement passe l'agence en `PAST_DUE`, ce qui
fait basculer ses commerces sur le renvoi direct au propriétaire — jamais sur
le silence. Un client qui ne paie pas ne doit pas découvrir le problème par des
appels perdus.

### 5. `GET /v1/media` (Fly) — le WebSocket

Le seul endpoint temps réel, et le seul qui ne peut pas vivre sur Vercel.
Trois responsabilités : authentifier (JWT de 60 s lié à l'appel), instancier
une `CallSession`, et se retirer proprement en drainant quand Fly remplace la
machine.

Un jeton refusé ferme la connexion : Twilio invoque alors l'`action` du
`<Connect>` et l'appelant est transféré. Il n'entend jamais de silence.

**Vérifié de bout en bout** : jeton absent → 401, jeton invalide → 403, jeton
signé par le code de `apps/web` → connexion acceptée. Le contrat entre les deux
déployables est testé, pas supposé.

---

## 4. Ce que les tests couvrent

62 tests, tous sur des fonctions pures. Ils portent sur les endroits où une
erreur coûte de l'argent ou de la crédibilité :

| Domaine | Ce qui est vérifié |
|---|---|
| **Revenu récupéré** | Un appel hors heures *et* arrivé par renvoi n'est compté qu'une fois. Un `FAILED_FALLBACK` n'est jamais compté. Le démarchage, les abandons et les appels informatifs sont exclus. Un taux de conversion aberrant est borné plutôt que de gonfler le chiffre |
| **Heures d'ouverture** | Minuit vaut 0 minute et non 1440 (le piège h12/h24 qui décalerait tout d'un jour). L'heure avancée est suivie. Une fenêtre d'urgence ne transforme pas un appel de nuit en appel « pendant les heures » |
| **Garde-fous** | « parler a quelqu'un » sans accent et avec apostrophe typographique déclenche l'escalade. Un montant inventé hors fourchette est signalé. `275 $` n'est pas autorisé quand seuls `150 $` et `300 $` le sont |
| **Triage** | Toutes les conditions d'une règle doivent être satisfaites. Deux règles de même priorité sont départagées de façon déterministe |
| **Prompt** | Compilation déterministe. Aucun montant n'apparaît jamais dans le prompt. Un `FORBIDDEN_CLAIM` survit à la troncature même avec la pire priorité et un budget minuscule |
| **Signature Twilio** | Paramètre altéré, URL différente, signature absente ou de longueur différente : tous refusés. L'URL publique est reconstruite correctement derrière un domaine d'agence en marque blanche |

---

## 5. Décisions du squelette

| Décision | Raison |
|---|---|
| Monorepo npm workspaces | Deux déployables qui partagent le schéma et le domaine ; pnpm n'apporterait rien ici |
| `core` sans aucune dépendance d'infrastructure | Les règles qui coûtent de l'argent se testent en millisecondes |
| Les outils s'exécutent sur Fly, pas via une API Vercel | 100 à 300 ms de moins sur un budget de 800 ms |
| TwiML écrit à la main | Servi sur le chemin critique ; le repli doit pouvoir être produit même si tout le reste est indisponible |
| Signature Twilio réimplémentée | Comparaison à temps constant, et rien d'inutile chargé sur le chemin critique |
| Imports sans extension `.js` | Le bundler de Next ne résout pas `.js` vers `.ts` dans un paquet transpilé |
| `bluegreen` + drainage sur Fly | Reprendre à chaud l'état d'une session vocale coûterait bien plus cher que d'attendre la fin des appels |
| Prisma généré dans `packages/db/src/generated` | Ignoré par git ; régénéré au déploiement |

---

## 6. Ce qui reste explicitement à faire (étape 4)

Le squelette compile et les frontières sont posées. Les corps suivants sont
des `TODO` assumés, pas des oublis :

- `apps/media/src/tools/index.ts` → `run()` lève « outil non implémenté ». La
  validation des arguments, les délais et le format d'erreur sont déjà là et
  testables ; il manque les sept implémentations.
- `CallSession.playCachedAudio()` → lecture depuis R2 avec cache mémoire par
  version de configuration.
- L'adaptateur `openai-realtime` → transport, cycle de vie et comptabilité
  d'usage posés ; le mapping des transcriptions et des appels d'outils reste à
  terminer, avec des tests contre un serveur factice.
- `postCall` (Inngest) → les huit étapes sont déclarées et reprises
  indépendamment ; les corps sont vides.
- Les tableaux de bord agence et commerce.
- Le provisionnement en libre-service des numéros.
