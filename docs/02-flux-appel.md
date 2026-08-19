# Étape 2 — Flux d'appel de bout en bout

Décisions d'hébergement validées : **Fly.io** pour le média temps réel,
**speech-to-speech** pour l'agent, **Inngest** pour la file durable.

---

## 1. Les composants et pourquoi ils sont séparés

```mermaid
flowchart LR
  subgraph tel["Téléphonie"]
    C(["Appelant"])
    TW["Twilio<br/>Voice + Media Streams"]
  end

  subgraph vercel["Vercel — Next.js"]
    WH["/api/voice/*<br/>webhooks TwiML"]
    API["Tableaux de bord<br/>API REST"]
    ING["/api/inngest<br/>traitement asynchrone"]
  end

  subgraph fly["Fly.io — rezar-media (yyz)"]
    WS["Serveur WebSocket"]
    SESS["Session agent<br/>+ exécution des outils"]
    REC["Enregistreur<br/>flux vers R2"]
  end

  subgraph ext["Services"]
    LLM["Fournisseur vocal<br/>speech-to-speech"]
    CAL["Google Calendar<br/>Microsoft Graph"]
    R2[("Cloudflare R2<br/>audio chiffré")]
    PG[("PostgreSQL<br/>RLS")]
    STR["Stripe"]
  end

  C -->|RTC| TW
  TW -->|"HTTP webhook signé"| WH
  WH -->|"TwiML &lt;Connect&gt;&lt;Stream&gt;"| TW
  TW <-->|"WebSocket audio μ-law 8 kHz"| WS
  WS --> SESS
  SESS <-->|WebSocket| LLM
  SESS --> CAL
  SESS --> PG
  WS --> REC --> R2
  TW -->|"status callback"| WH
  WH --> ING
  ING --> PG
  ING --> R2
  ING --> STR
  API --> PG
```

**Pourquoi deux hébergements.** Une fonction Vercel ne peut pas tenir un
WebSocket audio bidirectionnel pendant six minutes. Fly.io tient le processus
persistant, en région `yyz`/`yul` pour coller aux points d'entrée Twilio
canadiens. Next.js reste sur Vercel pour les tableaux de bord, les domaines en
marque blanche et les webhooks.

**Pourquoi les outils s'exécutent sur Fly et pas via une API sur Vercel.** Un
aller-retour supplémentaire coûterait 100 à 300 ms sur un budget de 800 ms. Le
serveur média parle directement à PostgreSQL (avec le contexte RLS de l'agence)
et aux API de calendrier.

**Pourquoi c'est le serveur média qui enregistre, pas Twilio.** Il a déjà les
deux flux audio. Il écrit en multipart vers R2 au fil de l'appel. Cela
supprime les frais d'enregistrement Twilio, le délai de mise à disposition, et
tout un webhook susceptible de se perdre. Cloudflare R2 plutôt que S3 : pas de
frais de sortie, et un rapport mensuel fait télécharger de l'audio.

---

## 2. Le flux nominal

```mermaid
sequenceDiagram
  autonumber
  participant A as Appelant
  participant T as Twilio
  participant V as Vercel /api/voice
  participant M as Fly rezar-media
  participant P as Fournisseur vocal
  participant D as PostgreSQL
  participant G as Calendrier
  participant I as Inngest

  A->>T: compose le numéro (direct ou renvoi)
  T->>V: POST /incoming (signé)
  V->>V: vérifie X-Twilio-Signature
  V->>D: upsert Call (unique sur provider_call_sid)
  V-->>T: TwiML <Connect action=/fallback><Stream url=wss://…?t=JWT>
  T->>M: WebSocket ouvert, event "start"
  M->>M: valide le JWT (60 s, lié au call_id)
  M->>T: diffuse l'accueil pré-rendu (annonce d'enregistrement incluse)
  Note over M,P: en parallèle, la session agent démarre
  M->>P: ouvre la session (prompt compilé + définitions d'outils)

  loop Conversation
    A->>T: parole
    T->>M: frames media (20 ms, μ-law 8 kHz)
    M->>M: mot d'escalade ? (recherche déterministe)
    M->>P: audio entrant
    P-->>M: début de parole détecté
    M->>T: message "clear" (barge-in : vide le tampon sortant)
    P-->>M: audio de réponse + transcription
    M->>T: frames media sortantes
    M->>D: segments de transcription (par lots de 2 s)
  end

  P->>M: appel d'outil lookup_availability
  M->>T: phrase d'attente pré-rendue
  M->>G: free/busy (cache 60 s)
  M-->>P: créneaux disponibles
  P->>M: appel d'outil book_appointment
  M->>D: INSERT appointment (exclusion GiST)
  M->>G: création de l'événement
  M-->>P: confirmé

  A->>T: raccroche
  T->>M: event "stop", WebSocket fermé
  M->>D: état final de l'appel + CallEvent
  T->>V: status callback (completed)
  V->>D: upsert durée facturable
  V->>I: événement call/completed (clé = call_sid)
  I->>I: pipeline post-appel
```

---

## 3. Le budget des 800 ms

La latence perçue se mesure entre **la fin de la parole de l'appelant** et
**le premier son de la réponse**. Elle est enregistrée dans
`Call.median_response_latency_ms` — sans mesure, la contrainte n'existe pas.

| Poste | Budget | Note |
|---|---|---|
| Détection de fin de parole (VAD serveur) | 150–250 ms | Le poste le plus lourd, et le plus réglable |
| Twilio → Fly (`yyz`) | 10–20 ms | Même région |
| Fly → fournisseur vocal | 30–60 ms | Le fournisseur est aux États-Unis |
| Premier octet audio du modèle | 200–400 ms | Hors de notre contrôle |
| Retour + tampon de gigue | 30–60 ms | |
| **Total** | **420–790 ms** | Tient, sans marge |

### Les trois choses qui font exploser ce budget

**1. Le démarrage de session.** Ouvrir la session vocale et envoyer le prompt
compilé prend 300 à 800 ms. Si on attend, l'appelant entend un blanc dès le
décrochage — l'impression la plus coûteuse de tout l'appel.

*Solution* : l'accueil est **pré-rendu en audio et mis en cache dans R2, par
version de configuration d'agent**. Il part dès l'ouverture du WebSocket,
pendant que la session démarre en parallèle. L'annonce d'enregistrement est la
première phrase de cet accueil : elle est jouée avant tout traitement, ce qui
est exactement ce que la conformité demande, et elle ne coûte rien en latence
puisqu'elle occupe le temps de démarrage.

**2. Les appels d'outils.** Une vérification de disponibilité prend 300 à
800 ms à elle seule et s'ajoute au budget.

*Solutions cumulées* :
- **Cache free/busy** de 14 jours par calendrier, TTL 60 s, rafraîchi par les
  notifications push Google et les abonnements Microsoft Graph. Un cache chaud
  répond en moins de 20 ms.
- **Préchargement spéculatif** : dès qu'un service est identifié dans la
  conversation, la disponibilité est demandée en tâche de fond, avant que le
  modèle n'appelle l'outil.
- **Phrases d'attente pré-rendues** (« parfait, je regarde ça ») jouées pendant
  l'exécution. Un humain fait exactement la même chose.
- **Délai maximal de 1,2 s** sur tout outil. Au-delà, l'outil renvoie une
  erreur exploitable et l'agent bascule sur la prise de message.

**3. Le trajet réseau.** Fly en `yyz` (Toronto) ou `yul` (Montréal), machines
toujours démarrées — pas de démarrage à froid sur un appel entrant.

---

## 4. Les outils exposés à l'agent

Exécutés dans le processus Fly, jamais par le modèle directement.

| Outil | Rôle | Délai max |
|---|---|---|
| `check_service_area(postal_code, city)` | Le commerce dessert-il l'adresse ? | 200 ms |
| `lookup_service(query)` | Service, durée, et prix **si autorisé** | 200 ms |
| `lookup_availability(service_id, window)` | Créneaux réels | 1 200 ms |
| `book_appointment(...)` | Réservation + événement calendrier | 1 500 ms |
| `transfer_to_human(reason, urgency)` | Transfert en direct | — |
| `take_message(...)` | Message + promesse de rappel | 300 ms |
| `end_call(reason)` | Conclusion propre | — |

**`lookup_service` est le garde-fou tarifaire.** Le modèle n'a aucun prix dans
son prompt : il doit appeler l'outil, et l'outil applique
`ServiceOffering.price_disclosure` (`NEVER` / `RANGE_ONLY` / `EXACT_ALLOWED`).
Un prix ferme non autorisé n'est pas seulement interdit par instruction — il
n'est jamais fourni au modèle. C'est la différence entre un garde-fou et une
consigne polie.

**`book_appointment` s'appuie sur la contrainte d'exclusion GiST.** Deux appels
simultanés qui visent le même créneau : la base en refuse un, l'outil renvoie
« créneau pris », l'agent propose le suivant. Aucun verrou applicatif à écrire.

---

## 5. Les garde-fous, en speech-to-speech

Le choix speech-to-speech supprime l'étape texte où l'on pourrait filtrer avant
de prononcer. Les garde-fous sont donc posés ailleurs, en trois couches.

**Couche 1 — privation d'information.** Ce que le modèle n'a pas, il ne peut
pas le promettre. Les prix, les délais d'intervention et les engagements ne
sont pas dans le prompt ; ils passent par des outils qui appliquent les règles
du commerce. Les entrées `FORBIDDEN_CLAIM` de la base de connaissances sont
compilées en interdictions explicites dans le prompt système.

**Couche 2 — interception déterministe sur le flux de l'appelant.** La
transcription de l'appelant arrive en continu. Une recherche de chaîne, en
moins de 5 ms, sur `AgentConfig.escalation_keywords_fr/en` :

> « parler à quelqu'un », « un humain », « une vraie personne », « urgence »

**Le transfert est déclenché par ce code, pas par le modèle.** C'est ce qui rend
l'exigence « escalade déclenchable à tout moment » réellement fiable : elle ne
dépend pas de la bonne volonté d'un modèle génératif.

**Couche 3 — détection a posteriori.** La transcription de l'agent est
analysée au fil de l'eau : tout montant en dollars prononcé hors des valeurs
retournées par `lookup_service` produit un `CallEvent GUARDRAIL_BLOCKED`, une
alerte au propriétaire, et un marquage de l'appel. On ne peut pas dédire ce qui
a été dit ; on peut garantir que personne ne l'apprend trois mois plus tard.

Le triage d'urgence suit la même logique : le modèle **classe** (`UrgencyLevel`),
la table `EscalationRule` **décide**, par priorité, avec son propre délai de
transfert et son action de repli.

---

## 6. « L'appel ne tombe jamais dans le vide »

C'est la garantie la plus importante du produit. Elle est construite en quatre
couches, et **la couche la plus profonde ne dépend d'aucune de nos machines**.

```mermaid
flowchart TD
  START["Appel entrant"] --> L1{"Couche 1<br/>notre webhook répond ?"}
  L1 -->|oui| L2{"Couche 2<br/>flux média établi ?"}
  L1 -->|non, timeout ou 5xx| FB["Voice Fallback URL"]
  FB --> FB2{"le repli répond ?"}
  FB2 -->|oui| DIAL["&lt;Dial&gt; propriétaire<br/>puis boîte vocale"]
  FB2 -->|non| BIN["TwiML Bin hébergé chez Twilio<br/>&lt;Dial&gt; numéro du propriétaire"]

  L2 -->|oui| L3{"Couche 3<br/>l'agent répond ?"}
  L2 -->|non| ACT["&lt;Connect action&gt; → /fallback"]
  ACT --> DIAL

  L3 -->|oui| CONV["Conversation"]
  L3 -->|"non — chien de garde 3 s"| RETRY["reconnexion, 1 essai < 1,5 s"]
  RETRY -->|échec| APO["phrase d'excuse pré-rendue"] --> DIAL

  CONV --> TR{"transfert demandé ?"}
  TR -->|oui| D2["&lt;Dial action timeout=20&gt;"]
  D2 -->|"pas de réponse"| VM["&lt;Record&gt; boîte vocale<br/>+ SMS au propriétaire"]
  TR -->|non| END["fin normale"]

  BIN --> SAFE(["L'appelant parle à quelqu'un<br/>ou laisse un message"])
  DIAL --> SAFE
  VM --> SAFE
  END --> SAFE
```

**Couche 0 — hors de notre infrastructure.** Chaque numéro Twilio est
provisionné avec un `voiceFallbackUrl` **et** un TwiML Bin statique hébergé chez
Twilio qui fait `<Dial>` vers le numéro du propriétaire. Si Vercel, Fly, Neon,
Cloudflare et Inngest tombent tous en même temps, l'appel sonne quand même chez
le plombier. C'est le seul niveau qui compte vraiment, et c'est le seul qui ne
peut pas être cassé par un de nos déploiements.

**Couche 1 — repli du webhook.** Si `/api/voice/incoming` dépasse 15 s ou
renvoie une erreur, Twilio appelle `voiceFallbackUrl`, qui sert un TwiML
statique : `<Dial>` propriétaire, `timeout=20`, puis `<Record>`.

**Couche 2 — `action` sur `<Connect>`.** Si le flux média ne s'établit pas, ou
se ferme prématurément, Twilio invoque l'URL `action` avec le motif. On
enchaîne sur le transfert puis la boîte vocale — **l'appel est toujours en
ligne à ce moment-là**, l'appelant n'a rien entendu d'anormal.

**Couche 3 — chiens de garde dans le serveur média.**

| Chien de garde | Seuil | Action |
|---|---|---|
| Aucun audio de l'agent | 3 s | Reconnexion de session, 1 essai |
| Reconnexion échouée | — | Phrase d'excuse pré-rendue, puis transfert / boîte vocale |
| Silence de l'appelant | `silence_timeout_seconds` | Relance ×2, puis boîte vocale |
| Durée d'appel | `max_call_duration_seconds` | Conclusion polie, puis raccrochage |
| Coût anormal | plafond dur | Fin d'appel + alerte |

---

## 7. Tableau des défaillances

| # | Défaillance | Détection | Comportement |
|---|---|---|---|
| 1 | Webhook indisponible ou lent | Twilio, 15 s | Fallback URL → `<Dial>` propriétaire |
| 2 | Base de données injoignable | échec de la requête | Fallback URL (aucune donnée requise) |
| 3 | Numéro inconnu / commerce `PAUSED` | code | Renvoi direct vers le numéro du propriétaire |
| 4 | Commerce `ARCHIVED`, agence suspendue | code | Message d'indisponibilité, puis boîte vocale |
| 5 | JWT du flux média invalide ou expiré | serveur média | Fermeture, `<Connect action>` → repli |
| 6 | Machine Fly redémarre en plein appel | WebSocket fermé côté Twilio | `<Connect action>` → transfert puis boîte vocale |
| 7 | Session vocale coupée | fermeture WS fournisseur | Reconnexion 1 essai, sinon repli |
| 8 | Fournisseur vocal muet | chien de garde 3 s | Idem |
| 9 | Outil calendrier en erreur ou lent | délai 1,2 s | Prise de message, `Lead` créé, promesse de rappel |
| 10 | Jeton OAuth calendrier expiré | statut `NEEDS_REAUTH` | Réservation désactivée, prise de message, alerte à l'agence |
| 11 | Créneau pris entre-temps | contrainte GiST | L'agent propose le créneau suivant |
| 12 | Transfert sans réponse | `<Dial action>`, `DialCallStatus` | Boîte vocale + SMS immédiat au propriétaire |
| 13 | Aucun numéro de transfert configuré | code | Boîte vocale directe |
| 14 | Perte de l'upload d'enregistrement | somme de contrôle à la clôture | L'appel reste exploitable : transcription déjà en base |
| 15 | Statut d'appel jamais reçu | tâche de réconciliation, 15 min | Clôture depuis l'API Twilio |
| 16 | Post-traitement en échec | reprises Inngest | `post_process_attempts`, alerte à 3 ; l'appel reste consultable |
| 17 | Webhook rejoué | `webhook_events` unique | Ignoré silencieusement |
| 18 | Report d'usage Stripe en échec | `reported_to_stripe_at` NULL | Rejoué au cron suivant |
| 19 | Signature de webhook invalide | vérification | `DISCARDED`, journalisé, 403 |
| 20 | Appelant robot / démarchage | classification | `Contact.is_blocked`, non facturé, hors rapport |

**La propriété qui compte** : dans les cas 6, 7 et 8 — l'IA plante en plein
appel — l'appelant est transféré ou tombe sur une boîte vocale. Il n'entend
jamais un silence ni une tonalité d'occupation. Et si le transfert échoue à son
tour, la boîte vocale reste. Le `Call` est marqué `FAILED_FALLBACK` avec son
motif, et **cet appel n'est pas compté comme récupéré dans le rapport** : on ne
facture pas un échec comme une réussite.

---

## 8. Le traitement asynchrone

Aucun traitement lourd dans la requête HTTP. Le webhook `status callback` fait
un seul `upsert` puis émet un événement Inngest avec `call_sid` comme clé
d'idempotence.

```mermaid
flowchart TD
  EV["call/completed"] --> S1["finaliser<br/>durée, issue, drapeaux"]
  S1 --> S2["clore l'enregistrement<br/>chiffrement enveloppe → R2, purge_at"]
  S1 --> S3["compléter la transcription<br/>déjà écrite en continu"]
  S3 --> S4["résumé LLM<br/>3 lignes, intention, urgence, Lead"]
  S4 --> S5A["SMS de confirmation<br/>à l'appelant"]
  S4 --> S5B["courriel + SMS de résumé<br/>au propriétaire"]
  S1 --> S6["ventilation des coûts<br/>CallCost, micro-cents"]
  S6 --> S7["agrégat UsagePeriod"]
  S7 --> S8["report Stripe<br/>une fois par période"]
```

**La transcription est écrite pendant l'appel**, par lots de deux secondes. Le
tableau de bord affiche l'appel en direct, et le post-traitement n'attend pas
une transcription par lots après coup — le résumé part quelques secondes après
le raccrochage, pas quelques minutes.

Chaque étape Inngest est reprise indépendamment. Un échec de l'envoi du SMS ne
perd ni la transcription ni la ventilation des coûts. `Message.idempotency_key`
garantit qu'une reprise ne renvoie jamais deux fois le même résumé.

**Tâches planifiées** : réconciliation des appels toutes les 15 min ; purge des
enregistrements et transcriptions expirés, chaque nuit ; agrégats d'usage,
chaque heure ; report Stripe et rapports mensuels PDF, le 1er du mois.

---

## 9. L'interface `VoiceProvider`

La frontière qui rend le fournisseur remplaçable. Elle porte **uniquement** ce
qu'un agent vocal temps réel sait faire, sans rien laisser fuir de la
plateforme choisie.

```ts
interface VoiceSession {
  sendAudio(frame: Buffer): void          // μ-law 8 kHz, 20 ms
  commitTools(results: ToolResult[]): void
  interrupt(): void                        // barge-in
  say(text: string): Promise<void>         // phrases de secours
  close(reason: string): Promise<void>
}

interface VoiceProvider {
  readonly id: string
  open(params: {
    prompt: string
    tools: ToolDefinition[]
    voice: VoiceSettings
    locales: Locale[]
    onAudio(frame: Buffer): void
    onTranscript(seg: TranscriptSegment): void
    onSpeechStarted(): void                // déclenche le "clear" Twilio
    onToolCall(call: ToolCall): void
    onError(err: VoiceError): void
    onClose(reason: string): void
  }): Promise<VoiceSession>
  estimateCost(usage: SessionUsage): CostBreakdown
}
```

Trois points volontaires :

- **Le format audio est μ-law 8 kHz**, celui de Twilio. Un fournisseur qui
  demande du PCM 24 kHz fait sa conversion dans son adaptateur, pas dans le
  cœur de l'application.
- **`estimateCost` est dans l'interface.** La ventilation des coûts par appel
  est une exigence produit, pas une option : un fournisseur qu'on ne sait pas
  facturer ne peut pas être branché.
- **Aucune notion de « message » ni d'« historique ».** Le passage à un pipeline
  composé (STT → LLM → TTS) ne changerait pas cette interface, seulement son
  implémentation.

`ToolDefinition` et l'exécution des outils vivent **au-dessus** du fournisseur :
changer de fournisseur ne réécrit ni la vérification de disponibilité, ni les
garde-fous tarifaires, ni les règles d'escalade.

---

## 10. Sécurité du chemin d'appel

- **Toute requête entrante est signée.** `X-Twilio-Signature` sur les webhooks
  voix et SMS, `Stripe-Signature` sur la facturation. Signature invalide →
  `WebhookEvent DISCARDED` et 403, sans traitement.
- **Le WebSocket média est authentifié par un JWT** de 60 s, lié au `call_id` et
  au `provider_call_sid`, signé côté Vercel et transmis dans l'URL du `<Stream>`.
  L'URL du serveur média n'est pas un secret : le jeton l'est.
- **Le serveur média se connecte à PostgreSQL avec `rezar_app`**, et pose
  `app.agency_id` / `app.business_id` au début de chaque transaction. Un défaut
  de résolution du commerce donne zéro ligne, pas les données d'un autre.
- **Les URL d'enregistrement sont signées et à durée limitée** (15 min), et
  chaque téléchargement produit une entrée `AuditLog`.
- **Aucune donnée de carte** n'atteint nos serveurs : Stripe Checkout et Billing
  Portal hébergés.

---

## 11. Ce qui reste à trancher à l'étape 3

- Le pool de connexions PostgreSQL depuis Fly : `SET LOCAL` exige le mode
  transaction du pooler, ce qui contraint l'extension Prisma à ouvrir une
  transaction explicite par requête.
- Le format d'enregistrement : deux canaux séparés (appelant / agent) coûtent
  plus cher en stockage mais rendent la transcription et la réécoute bien
  meilleures. Penche pour deux canaux.
- Le mécanisme de reprise de session lorsqu'une machine Fly est remplacée
  pendant un déploiement : drainage des connexions plutôt que reprise d'état.
