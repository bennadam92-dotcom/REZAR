# Étape 4.2 — Le pipeline post-appel

**209 tests verts** (42 contre un vrai PostgreSQL). `tsc --noEmit` passe,
`next build` produit les 5 routes.

C'est le module qui transforme un appel traité en quelque chose que le
propriétaire voit : un texto au client, un courriel de résumé, un lead
actionnable, et les chiffres du rapport mensuel.

---

## 1. L'enchaînement

```
call/completed
  ├── load-call            contexte + marque résolue
  ├── complete-transcript  segments → texte + version expurgée + dates de purge
  ├── summarize            modèle, ou repli déterministe
  ├── persist-summary      résumé sur l'appel, lead complété
  ├── notify-caller  ─┐    SMS de confirmation
  ├── notify-owner   ─┘    courriel + SMS si ça presse
  ├── sendEvent            call/messages.queued
  ├── compute-costs        ventilation + part de revenu attribuée
  ├── rollup-usage         agrégat mensuel
  └── mark-processed
```

`post-call.ts` ne contient que cet enchaînement ; chaque étape vit dans
`post-call-steps.ts` et se teste directement contre une base, sans démarrer
Inngest.

**L'ordre n'est pas arbitraire.** Les notifications passent après le résumé
mais avant le calcul des coûts. Si la ventilation échoue, le propriétaire a
déjà reçu son courriel — c'est lui le produit, ma marge attendra le prochain
essai.

---

## 2. Les décisions qui comptent

### Le résumé a un repli déterministe

`fallbackSummary` compose trois lignes à partir de ce que les outils ont déjà
collecté pendant l'appel, sans appeler aucun modèle.

Ce n'est pas une précaution d'ingénieur. Le résumé est ce que le propriétaire
lit sur son téléphone entre deux chantiers. Un courriel vide parce qu'un
fournisseur avait un incident vaut moins qu'un résumé imparfait mais présent.

Le repli sert aussi quand la transcription fait moins de 40 caractères :
appeler un modèle pour résumer trois mots est du gaspillage pur.

Et les champs collectés par les outils **priment toujours** sur l'extraction du
modèle : c'est `book_appointment` qui a fait épeler le numéro de téléphone, pas
le résumeur.

### Les messages sont écrits en file, jamais envoyés depuis le pipeline

Première version : chaque message émettait son propre événement d'envoi juste
après son écriture. Les tests l'ont cassée, et le défaut était réel — **si
l'émission échouait après l'écriture, le message restait en `QUEUED` pour
toujours.** Un résumé jamais reçu, et personne pour s'en apercevoir.

Version actuelle :

- `queueMessage` écrit la ligne, point.
- Le pipeline émet **un seul** événement en fin de course, via
  `step.sendEvent` — donc durable et rejoué par Inngest lui-même.
- `dispatchMessages` charge les messages `QUEUED` ou `FAILED` de l'appel et les
  envoie.
- **`sweepQueuedMessages`**, toutes les 10 minutes, rattrape tout message resté
  en file plus de 5 minutes.

Le filet est le point important : sans lui, un message perdu ne se découvre
qu'à la plainte du client.

### Un échec définitif ne se réessaie pas

Le transport distingue les erreurs temporaires des définitives. Twilio 21211
(numéro invalide), 21610 (désinscrit), 21614 (pas un mobile) : le message passe
en `UNDELIVERED`, terminal, et le balayage ne le reprend jamais. Réessayer
brûlerait du quota sans rien changer.

Une erreur réseau passe en `FAILED`, que le balayage reprend.

### L'agrégat est recalculé, jamais incrémenté

`rollupUsage` relit tous les appels de la période et réécrit la ligne
`UsagePeriod`. Un rejeu d'événement Inngest ne peut donc pas gonfler des
compteurs qui servent à facturer. Testé explicitement : trois passages
consécutifs donnent le même résultat.

### Un appel raté n'a pas de résumé, il a un client à rappeler

Quand l'issue est `FAILED_FALLBACK`, le propriétaire ne reçoit pas un résumé
vide : il reçoit « un appel n'a pas pu être traité normalement, nous vous
recommandons de le rappeler ». Message différent, gabarit différent.

Et le démarchage ne déclenche aucune notification : le bruit fait désactiver
les alertes, et une alerte désactivée est un contrat perdu.

### Le SMS ne double le courriel que si ça presse

`EMERGENCY` ou `URGENT` uniquement. Sinon c'est du bruit.

---

## 3. La marque blanche, vérifiée par les tests

`resolveBrand` applique la cascade commerce → agence → **habillage neutre**.

Le repli neutre ne porte pas le nom de la plateforme : c'est un habillage
générique. Une agence qui a mal configuré son compte expose une marque fade,
jamais la mienne.

Deux tests le verrouillent :

- aucun message sortant — SMS de confirmation, alerte, courriel de résumé — ne
  contient le nom de la plateforme ni « propulsé par » ;
- le repli neutre lui-même est vérifié mot à mot.

---

## 4. Conformité, réellement implémentée

### Expurgation des données sensibles

`redactPii` masque les numéros de carte (13 à 19 chiffres **validés par
Luhn**), les NAS canadiens (9 chiffres, Luhn) et toute suite de plus de
19 chiffres. La version expurgée est celle affichée par défaut.

Le vrai risque ici est le faux positif : masquer un numéro de téléphone rendrait
la transcription inutilisable, et le produit avec. D'où Luhn plutôt qu'une
simple recherche de chiffres — un numéro de facture à 16 chiffres ne saute pas.

Six tests couvrent uniquement les faux positifs : téléphones sous quatre
formats, codes postaux, dates, heures, montants.

### Purge automatique

`purgeExpired`, chaque nuit. Rétentions **distinctes** pour l'audio et le
texte : la valeur métier est dans le texte, le risque de vie privée est dans la
voix.

L'ordre compte, et c'est écrit dans le code : le fichier part du stockage
**avant** que la ligne soit marquée. Dans l'autre sens, un échec laisserait un
fichier que plus rien ne référence — donc impossible à purger ensuite.

La ligne survit à la purge, vidée : les statistiques historiques du rapport
mensuel tiennent, sans conserver le contenu.

---

## 5. Deux bugs trouvés pendant l'écriture

### `Date` ne survit pas à une frontière `step.run`

TypeScript a refusé de compiler le pipeline : Inngest sérialise les retours
d'étape en JSON, donc un `Date` revient en `string`. Les gabarits auraient reçu
une chaîne, et `Intl.DateTimeFormat` aurait produit une date invalide dans tous
les courriels de résumé.

Les instants voyagent désormais en ISO et sont revivifiés explicitement, avec
un commentaire à l'endroit du piège.

### Le compteur de segments SMS se trompait de moitié sur du français

Un seul caractère hors GSM-7 fait basculer tout le message en UCS-2 et divise
la capacité de 160 à 70 caractères. Le piège pour un produit québécois : `é` et
`è` **sont** dans le GSM-7, mais `ç`, `à`, `ê` et `ô` n'y sont pas. « Ça » en
début de phrase double le coût de tous les SMS.

Les caractères de la table d'extension (`^ { } [ ] ~ | €`) comptent double même
en GSM-7. Corrigé, avec cinq tests.

---

## 6. Ce qui reste

- **`computeCosts` ne reçoit pas encore l'usage du fournisseur vocal.** La
  ventilation et l'attribution de revenu sont complètes et testées, mais les
  postes STT/TTS/tokens valent zéro tant que le module audio ne remonte pas les
  compteurs de session.
- **Enregistrements** : `purgeDueRecordings` marque la ligne mais ne supprime
  pas encore l'objet dans R2 — module audio.
- **Événement d'agenda externe** après réservation, et donc `externalSyncedAt` :
  tant qu'il est nul, le SMS de confirmation dit « à confirmer » plutôt
  qu'affirmer. C'est volontaire, et testé.
- **Rapport mensuel PDF** : `UsagePeriod` est alimenté, le rendu reste à faire.

---

## 7. Lancer les tests

```bash
npm test                    # 167 tests purs
DATABASE_URL=... npm run test:integration   # 42 tests contre PostgreSQL
```
