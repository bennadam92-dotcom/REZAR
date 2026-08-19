# Étape 4.3 — Le module audio

**261 tests verts** (47 contre un vrai PostgreSQL). `tsc --noEmit` passe,
`next build` produit les 6 routes.

Ce module ferme trois trous laissés ouverts : l'enregistrement n'existait pas,
l'accueil pré-rendu était un `return` vide, et la marge par appel ignorait son
poste le plus cher.

---

## 1. Ce qui a été construit

Deux paquets neufs, entièrement purs et testés :

| Paquet | Contenu |
|---|---|
| `packages/audio` | Codec μ-law G.711, écriture WAV, enregistreur bicanal, rééchantillonnage 24 → 8 kHz, lecteur cadencé |
| `packages/storage` | Chiffrement enveloppe AES-256-GCM, signature AWS SigV4, client S3/R2, nommage des objets |

Et le câblage : enregistrement pendant l'appel, dépôt chiffré à la fermeture,
lecture des clips pré-rendus, route d'écoute à URL signée, purge qui supprime
réellement, remontée des compteurs d'usage vers `CallCost`.

---

## 2. L'enregistrement : trois problèmes, trois décisions

### Les deux flux ne sont pas synchrones

Twilio envoie une trame de 20 ms **en continu**, même pendant les silences : le
canal appelant est donc une horloge fiable. L'agent, lui, ne produit de l'audio
que lorsqu'il parle.

Concaténer naïvement ferait dériver la piste agent de plusieurs minutes sur un
appel de six. `DualChannelRecorder` indexe donc la piste agent sur la position
de la piste appelante, en comblant avec du silence.

Un test le vérifie octet par octet : cinq trames d'appelant avant le premier mot
de l'agent, et les 800 premiers échantillons du canal droit doivent être nuls.

### Deux canaux, pas un mixage mono

Appelant à gauche, agent à droite. À la réécoute, on sait qui parlait, et on
voit les chevauchements quand l'agent coupe l'appelant. Un mixage mono coûte
deux fois moins cher en stockage et vaut deux fois moins.

### La mémoire est bornée, l'appel ne meurt jamais

L'audio est gardé en μ-law (1 octet par échantillon) et non en PCM 16 : un
appel de 10 minutes occupe 9,6 Mo au lieu de 19,2. La conversion se fait une
seule fois, à la fin.

Au-delà du plafond, l'enregistrement s'arrête et l'appel est marqué tronqué —
il ne meurt pas d'un manque de mémoire. Testé.

> Le flux vers le stockage pendant l'appel viendra quand le volume le
> justifiera. S3 impose 5 Mo minimum par partie sauf la dernière, ce qui
> interdit d'écrire l'entête WAV en premier avec des tailles encore inconnues.
> Le tampon mémoire est la solution simple et correcte à ce stade.

---

## 3. Conformité : le chiffrement enveloppe

Chaque enregistrement a **sa propre** clé de données, jetable, elle-même
chiffrée par la clé maître. Seule la version chiffrée est en base.

Trois conséquences concrètes :

- la base ne contient jamais de clé exploitable ;
- faire tourner la clé maître ne demande pas de rechiffrer des téraoctets
  d'audio, seulement les clés de données — un test le démontre ;
- compromettre un enregistrement n'aide pas à lire les autres.

AES-256-GCM chiffre et authentifie en une passe : **l'altération d'un seul
octet fait échouer le déchiffrement** au lieu de produire du bruit. Un
enregistrement corrompu doit être détecté, pas servi au propriétaire. Testé sur
le corps et sur l'IV.

Un test vérifie aussi qu'un objet volé dans le seau ne contient pas de WAV
lisible : les quatre premiers octets ne sont pas `RIFF`.

### Accès aux enregistrements

`GET /api/recordings/[callId]` ne sert jamais le fichier : il redirige vers une
URL signée valable 15 minutes.

- Le contexte locataire vient de la **session**, jamais de l'URL. Un
  identifiant d'appel deviné ne donne rien : RLS refuse la ligne.
- Un enregistrement purgé renvoie **410**, pas 404 — l'interface distingue
  « expiré » de « jamais existé ».
- Chaque accès produit une entrée `AuditLog`.

### La purge supprime vraiment

`purgeExpired` supprime maintenant l'objet du stockage **avant** de marquer la
ligne. Si la suppression échoue, la ligne reste en attente et la purge du
lendemain réessaie. L'ordre inverse laisserait un fichier que plus rien ne
référence — donc impossible à purger, et la rétention promise au client ne
serait pas tenue.

---

## 4. La signature S3, vérifiée contre la référence AWS

`packages/storage/src/sigv4.ts` implémente Signature Version 4 à la main : le
serveur média tourne sur le chemin d'un appel et n'a pas à charger plusieurs
mégaoctets de SDK pour signer un PUT.

Le test décisif rejoue le vecteur de la documentation AWS
(« Signature Calculation for Presigned URL ») et **reproduit exactement** la
signature attendue :

```
aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404
```

Un détail qui aurait mordu plus tard : `encodeURIComponent` laisse passer
`! ' ( ) *`, que S3 attend encodés. Une clé contenant une apostrophe aurait
produit des signatures invalides de façon intermittente.

---

## 5. L'accueil pré-rendu, enfin réel

`playCachedAudio` lisait `return`. Il lit maintenant depuis R2, avec un cache
mémoire partagé par toutes les sessions d'une machine Fly : le premier appel
d'un commerce paie l'aller-retour, les suivants lisent en microsecondes.

Les clips sont rendus par `renderAgentAudio` à la **publication** d'une version
de configuration — jamais pendant un appel. La synthèse peut prendre deux
secondes, elle est payée une fois pour des milliers d'appels.

La clé de stockage inclut l'identifiant de version : publier une nouvelle
version invalide le cache sans purge explicite.

**L'annonce d'enregistrement est la première phrase de l'accueil**, dans la même
piste audio. Elle est donc jouée avant tout traitement — ce que la conformité
exige — sans coûter une milliseconde, puisqu'elle occupe le temps de démarrage
de la session vocale.

Un clip absent n'est jamais bloquant : le lecteur le saute et l'agent parle de
lui-même.

### Le lecteur est cadencé et interruptible

Deux exigences contradictoires : ne pas tout envoyer d'un coup (sinon un `clear`
Twilio viderait un tampon dont on ignore la position), et ne pas laisser de trou
(un timer JavaScript ne tient pas 20 ms exactement).

Compromis : une avance de 200 ms. Assez pour absorber la gigue, assez court
pour qu'une interruption coupe l'agent en moins d'un quart de seconde — le
seuil au-delà duquel l'appelant a l'impression de parler à un répondeur.

---

## 6. La marge par appel n'est plus aveugle

L'usage du fournisseur vocal n'existe **que** dans le processus média : la
session se ferme, les compteurs disparaissent. Ils sont donc écrits dans
`CallCost` à la fermeture, et le pipeline post-appel complète les autres postes
**sans les écraser** — il les relit avant de calculer.

Sans cette écriture, la ventilation ignorait son poste le plus cher et la marge
par commerce était fausse.

---

## 7. Trois bugs trouvés par les tests

### L'encodeur μ-law était faux

J'avais dérivé la formule au lieu d'utiliser l'algorithme G.711. `encode(0)`
donnait `0xE7` au lieu de `0xFF` : **tous les enregistrements auraient été
inaudibles**, et le silence aurait grésillé.

L'erreur venait de l'échelle — l'encodage travaille sur 14 bits, avec un
écrêtage à 8159 et non 32635. Le test « aller-retour exact sur les 256
valeurs » l'a attrapé immédiatement.

Il a aussi révélé une propriété du format qui vaut d'être écrite : `0x7F` est le
« zéro négatif ». G.711 a deux codes pour zéro, et l'encodeur canonise vers
`0xFF`. 255 valeurs sur 256 font un aller-retour exact ; celle-là est la
onzième décimale du format, pas un bug.

### `cancel()` ne résolvait jamais sa promesse

Un barge-in pendant l'accueil laissait un `await` suspendu pour toujours. En
production : une session qui attend la fin d'une lecture déjà annulée, donc une
fuite de promesse à chaque interruption — et le cas se produit sur une bonne
partie des appels.

### Importer `@rezar/db` exigeait une base de données

Le client Prisma était créé au chargement du module. Conséquence : **aucun test
pur ne pouvait tourner sans PostgreSQL**, alors qu'aucun n'en avait besoin.
Instanciation rendue paresseuse ; `npm test` tourne maintenant sur 214 tests
sans rien installer.

---

## 8. Ce qui reste

- **Le silence côté agent n'est pas compressé.** Un appel de dix minutes
  produit dix minutes de WAV sur les deux pistes. Passer en Opus diviserait le
  stockage par dix, au prix d'une dépendance de codec.
- **La synthèse ne gère qu'un fournisseur.** L'interface est posée ; ajouter
  ElevenLabs ou Cartesia est un fichier.
- **Le flux vers le stockage pendant l'appel**, quand le volume le justifiera.
- **`estimateCost` du fournisseur vocal** renvoie des tarifs injectés, mais les
  compteurs de tokens ne sont pas encore remontés par l'adaptateur temps réel —
  le mapping des événements d'usage reste à terminer.
