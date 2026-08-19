# 🚀 Mettre Reza en ligne (guide pas-à-pas)

Objectif : passer de `localhost` à une vraie adresse `https://…` accessible partout.
Hébergeur recommandé : **Render.com** (gratuit pour démarrer, HTTPS automatique).

Durée : ~20-30 min. Aucune compétence technique requise.

---

## ⚠️ Fichiers à NE PAS mettre en ligne (secrets)
Ces fichiers restent sur ton PC uniquement — ils contiennent des secrets ou des données :
- `.secret`
- `reza.db`
- `email_config.json`
- `stripe_config.json`

Le fichier `.gitignore` s'en occupe automatiquement si tu utilises Git. Si tu fais un envoi
manuel sur GitHub, **ne sélectionne pas ces fichiers**.

---

## Étape 1 — Créer un compte GitHub (gratuit)
GitHub sert de « pont » entre ton code et l'hébergeur.
1. Va sur **github.com** → **Sign up** → crée un compte.
2. Clique **New repository** (nouveau dépôt) → nomme-le `reza` → coche **Private** → **Create repository**.

## Étape 2 — Envoyer le code sur GitHub
Le plus simple sans outil : l'envoi par glisser-déposer.
1. Sur la page de ton dépôt, clique **« uploading an existing file »** (ou **Add file → Upload files**).
2. Depuis le dossier `saas/`, **glisse ces éléments** :
   - `server.py`
   - le dossier `static/` (entier)
   - `render.yaml`
   - `requirements.txt`
   - `README.md`
   - `.gitignore`
   - `stripe_config.example.json` et `email_config.example.json` (les *.example*, pas les vrais)
3. **NE PAS** envoyer : `.secret`, `reza.db`, `email_config.json`, `stripe_config.json`.
4. Clique **Commit changes**.

## Étape 3 — Créer le service sur Render
1. Va sur **render.com** → **Sign up** (connecte-toi avec GitHub, c'est plus simple).
2. **New +** → **Blueprint** → sélectionne ton dépôt `reza` → Render lit `render.yaml` tout seul.
   *(Si Blueprint n'apparaît pas : New + → **Web Service** → choisis le dépôt → Runtime **Python** →
   Start command `python server.py`.)*
3. Render va détecter la config. Clique **Apply / Create**.

## Étape 4 — Renseigner tes secrets (variables d'environnement)
Dans Render, ouvre ton service → onglet **Environment** → ajoute ces variables
(récupère les valeurs dans tes fichiers locaux `stripe_config.json` et `email_config.json`) :

| Variable | Valeur (depuis tes fichiers locaux) |
|---|---|
| `STRIPE_SECRET_KEY` | ta clé `sk_test_…` (stripe_config.json) |
| `STRIPE_PRICE_SOLO` | ton `price_…` Solo |
| `STRIPE_PRICE_SALON` | ton `price_…` Salon |
| `SMTP_HOST` | `smtp-relay.brevo.com` |
| `SMTP_PORT` | `587` |
| `SMTP_USER` | ton login `…@smtp-brevo.com` |
| `SMTP_PASSWORD` | ta clé SMTP `xsmtpsib-…` |
| `SMTP_FROM` | `Reza <ton-email-validé>` |
| `HOST` | `0.0.0.0` (déjà dans render.yaml) |

Clique **Save changes** → Render redéploie automatiquement.

## Étape 5 — C'est en ligne ! 🎉
Render te donne une adresse du type **`https://reza.onrender.com`**.
- Ton lien de réservation devient `https://reza.onrender.com/b/<ton-salon>`.
- Tu peux le partager à n'importe qui, il marche partout, même ton PC éteint.

---

## Recommandé pour un vrai lancement
- **Plan payant (~7 $/mois)** : le gratuit s'endort après 15 min d'inactivité (réveil lent) et
  **ne conserve pas la base de données**. Pour de vrais clients :
  1. Passe le service en plan **Starter**.
  2. Ajoute un **disque persistant** (dans `render.yaml`, décommente le bloc `disk` + mets `DATA_DIR=/data`).
- **Webhook Stripe (fiabilité)** : dans Stripe → Développeurs → Webhooks → ajoute l'URL
  `https://ton-adresse/api/stripe/webhook`, copie le secret `whsec_…` et mets-le dans la variable
  `STRIPE_WEBHOOK_SECRET` sur Render.
- **Nom de domaine** : tu peux brancher `reza.fr` (ou autre) dans les réglages Render → Custom Domain.

## Réinitialiser / mettre à jour
- Chaque envoi de code sur GitHub → Render redéploie automatiquement.
- La base repart de zéro à chaque déploiement **tant que tu n'as pas de disque persistant**.
