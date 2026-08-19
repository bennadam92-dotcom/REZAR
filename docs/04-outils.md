# Étape 4.1 — Les outils de l'agent

Premier module d'implémentation. Les sept outils sont fonctionnels, testés, et
la logique qui décide vraiment de quelque chose est pure et vérifiée hors base.

**131 tests verts**, dont 19 contre un vrai PostgreSQL. `tsc --noEmit` passe.

---

## 1. Ce qui a été construit

| Outil | Délai max | Rôle |
|---|---|---|
| `check_service_area` | 200 ms | Le commerce dessert-il l'adresse ? |
| `lookup_service` | 200 ms | Service, durée, et prix **si autorisé** |
| `lookup_availability` | 1 200 ms | Créneaux réellement libres |
| `book_appointment` | 1 500 ms | Réservation, arbitrée par la base |
| `transfer_to_human` | 2 000 ms | Inscrit la cible, ne compose pas |
| `take_message` | 300 ms | Crée un `Lead` actionnable |
| `end_call` | 100 ms | Conclusion propre |

Logique pure ajoutée dans `packages/core` : `availability.ts` (génération de
créneaux), `service-area.ts` (zone desservie), `service-match.ts` (recherche et
divulgation de prix), `locale.ts`.

---

## 2. Les quatre décisions qui comptent

### Le transfert ne compose aucun numéro

`transfer_to_human` inscrit la cible sur la ligne `Call`
(`transfer_to_e164`, `transfer_timeout_sec`) puis demande la fermeture du flux
média. C'est `/api/voice/fallback?stage=stream` qui produit le `<Dial>`.

Pourquoi ce détour plutôt qu'un appel direct à l'API Twilio depuis le serveur
média : **le transfert emprunte alors exactement le même chemin TwiML que le
repli sur plantage.** Un seul morceau de code compose des numéros, donc un seul
morceau de code à avoir raison. Et le comportement en cas de non-réponse — la
boîte vocale — est automatiquement identique dans les deux cas, sans qu'on ait
à y penser deux fois.

Effet de bord utile : le transfert voulu par l'agent n'est PAS marqué
`FAILED_FALLBACK`. La route distingue les deux, et le rapport mensuel reste
juste.

### La base arbitre le double-booking, pas le code

`book_appointment` ne prend aucun verrou et ne fait aucune vérification
optimiste. Il insère, et si la contrainte d'exclusion GiST refuse (`23P01`), il
renvoie « créneau pris » à l'agent, qui propose le suivant.

Le test le prouve pour de vrai : un rendez-vous concurrent est inséré entre la
proposition et la confirmation, et l'insertion échoue au niveau PostgreSQL. Le
message `prisma:error … exclusion constraint` dans la sortie des tests est la
preuve visible que le garde-fou est bien dans la base.

### L'agent ne peut pas inventer une heure

`book_appointment` refuse tout créneau qui n'a pas été renvoyé par
`lookup_availability` dans le même appel (`state.offeredSlots`). Un modèle qui
hallucine « mardi à 14 h » se voit répondre `SLOT_NOT_OFFERED` et doit
redemander les disponibilités.

Sans cette vérification, un appelant se présenterait à un rendez-vous qui
n'existe que dans la transcription.

### Le prix passe par un outil, pas par le prompt

`lookup_service` applique `price_disclosure` et l'interrupteur
`allowPriceQuotes` du commerce — le plus restrictif gagne. Ce qui sort est
exactement ce que l'agent a le droit de prononcer.

Deux détails testés :

- **Une fourchette exige ses deux bornes.** Avec une seule, l'agent
  prononcerait de fait un prix ferme — précisément ce que `RANGE_ONLY` cherche
  à empêcher. L'outil renvoie alors « aucun prix » plutôt qu'une demi-borne.
- **Les montants renvoyés sont mémorisés** dans `state.authorizedAmountsCents`,
  ce qui permet à la détection a posteriori de repérer un chiffre inventé.

---

## 3. Quatre bugs trouvés par les tests

Aucun n'aurait été visible à la relecture.

### Un service proposé pour un mot qui n'a rien à voir

La recherche acceptait qu'un jeton en contienne un autre. « **répar**er » contient
« **par** » de « Inspection **par** caméra » : un appelant demandant une
réparation se voyait proposer une inspection endoscopique. Corrigé par une
règle stricte — égalité, ou préfixe à partir de cinq caractères, ce qui couvre
les pluriels sans ouvrir la porte aux collisions.

### `Intl` refusait la locale du commerce

Les locales sont stockées en énumération PostgreSQL (`FR_CA`), pas en étiquette
BCP-47 (`fr-CA`). Passées telles quelles à `Intl.DateTimeFormat`, elles lèvent
`Incorrect locale information provided` — et **`lookup_availability` échouait
entièrement**. Aucun créneau proposé, sur tous les appels. Corrigé par
`localeTag()`, avec un test qui vérifie qu'`Intl` accepte réellement la sortie.

### Le tampon ne s'appliquait qu'au créneau candidat

Un rendez-vous de 11 h à 12 h avec 15 minutes de battement laissait proposer
12 h. Le technicien est sur la route à ce moment-là ; le résultat aurait été un
retard en cascade sur toute la journée, et un client mécontent.

La marge s'applique désormais à **toute** intervention du commerce : les plages
occupées sont étendues au même titre que le candidat.

### Un lead ne se corrigeait pas

Quand l'agent rappelait `take_message` après avoir découvert qu'il s'agissait
d'une urgence, la mise à jour n'écrivait ni la valeur estimée ni l'adresse. Une
urgence à 2 000 $ restait valorisée à 800 $ dans le rapport.

---

## 4. Dégradation plutôt qu'échec

Les agendas externes sont derrière une interface `BusySource`, agrégée par
`collectBusy` — chaque source sous son propre délai de 700 ms.

Une source qui tombe (jeton expiré, panne, lenteur) ne fait jamais échouer la
recherche. On propose des créneaux sur ce qu'on sait, `partialAvailability`
passe à vrai, et l'agent reçoit la consigne d'annoncer le créneau « à
confirmer », avec un texto qui suivra.

Le raisonnement est commercial : un appelant à qui l'on ne propose rien est un
appelant perdu ; un appelant à qui l'on propose un créneau à confirmer est un
rendez-vous.

L'agenda interne, lui, fait autorité : c'est la seule source dont
l'indisponibilité empêcherait de réserver.

---

## 5. Ce qui reste dans ce module

- `externalBusySource` lève encore : l'échange OAuth Google/Microsoft et les
  appels `freeBusy` sont le module suivant. Le contrat, la dégradation et les
  délais sont posés et testés.
- La création de l'événement dans l'agenda externe après réservation, et le SMS
  de confirmation : mis en file, pas envoyés depuis l'outil. L'appelant est en
  ligne, l'outil doit rendre la main.
- Les phrases d'attente pré-rendues (`playCachedAudio`) : le module audio.

---

## 6. Lancer les tests

```bash
npm test                    # 112 tests purs, aucune dépendance

createdb rezar_test
DATABASE_URL=... npx prisma migrate deploy
DATABASE_URL=... npm run test:integration   # 19 tests contre un vrai PostgreSQL
```

Les tests d'intégration se sautent d'eux-mêmes sans `DATABASE_URL`. Ils ne sont
pas simulables : la protection anti-double-booking est une contrainte
PostgreSQL, et la simuler reviendrait à tester le simulacre.
