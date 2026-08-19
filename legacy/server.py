#!/usr/bin/env python3
"""
Reza — SaaS de réservation multi-tenant pour salons & commerces de proximité.
Backend 100% bibliothèque standard Python (http.server + sqlite3). Aucune dépendance.

Lancer :  py server.py   (puis ouvrir http://127.0.0.1:8000)
"""
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import threading
import time
import smtplib
import ssl
import urllib.request
import urllib.error
from email.message import EmailMessage
from collections import Counter
from datetime import datetime, date, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs, urlencode

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")
# DATA_DIR : là où sont stockés la base et le secret (disque persistant en production).
DATA_DIR = os.environ.get("DATA_DIR", BASE_DIR)
os.makedirs(DATA_DIR, exist_ok=True)
DB_PATH = os.path.join(DATA_DIR, "reza.db")
SECRET_PATH = os.path.join(DATA_DIR, ".secret")
# HOST : 127.0.0.1 en local ; l'hébergeur passe HOST=0.0.0.0 pour être joignable.
HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "8000"))

TRIAL_DAYS = 15
THEMES = ("indigo", "corail", "emeraude", "ambre", "azur", "rose")
DEFAULT_PLAN = "solo"
PLANS = {
    "solo":  {"name": "Solo",  "price": 19, "max_services": 30, "max_appts_month": 100000, "max_staff": 1},
    "salon": {"name": "Salon", "price": 39, "max_services": 30, "max_appts_month": 100000, "max_staff": 5},
}


def plan_of(row):
    return PLANS.get(row_get(row, "plan", DEFAULT_PLAN), PLANS[DEFAULT_PLAN])

# ----------------------------------------------------------------------------
# Configuration Stripe (facultative)
# Renseignez saas/stripe_config.json OU des variables d'environnement pour
# activer les vrais paiements. Sans clé, l'app tourne en MODE DÉMO (paiement
# simulé) pour que tout le parcours soit testable immédiatement.
# ----------------------------------------------------------------------------
STRIPE = {"secret_key": "", "price_solo": "", "price_salon": "", "webhook_secret": ""}
_cfg = os.path.join(BASE_DIR, "stripe_config.json")
if os.path.exists(_cfg):
    try:
        STRIPE.update({k: v for k, v in json.load(open(_cfg)).items() if k in STRIPE})
    except Exception:
        pass
for k, env in [("secret_key", "STRIPE_SECRET_KEY"), ("price_solo", "STRIPE_PRICE_SOLO"),
               ("price_salon", "STRIPE_PRICE_SALON"), ("webhook_secret", "STRIPE_WEBHOOK_SECRET")]:
    STRIPE[k] = os.environ.get(env) or STRIPE[k]

STRIPE_PRICE = {"solo": STRIPE["price_solo"], "salon": STRIPE["price_salon"]}
STRIPE_LIVE = bool(STRIPE["secret_key"] and STRIPE["price_solo"] and STRIPE["price_salon"])


def stripe_api(path, data=None, method="POST"):
    """Appel minimal à l'API Stripe (form-encoded, auth Basic avec la clé secrète)."""
    url = "https://api.stripe.com/v1/" + path
    body = urlencode(data, doseq=True).encode() if data else None
    req = urllib.request.Request(url, data=body, method=method)
    token = base64.b64encode((STRIPE["secret_key"] + ":").encode()).decode()
    req.add_header("Authorization", "Basic " + token)
    req.add_header("Content-Type", "application/x-www-form-urlencoded")
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read())


# ----------------------------------------------------------------------------
# Configuration email (facultative)
# Renseignez saas/email_config.json OU des variables d'environnement pour
# envoyer de vrais emails. Sans config, MODE DÉMO : les emails sont affichés
# dans la console et le code de vérification est montré à l'écran.
# ----------------------------------------------------------------------------
EMAIL = {"host": "", "port": 587, "user": "", "password": "",
         "from": "Reza <no-reply@reza.app>"}
_ecfg = os.path.join(BASE_DIR, "email_config.json")
if os.path.exists(_ecfg):
    try:
        EMAIL.update({k: v for k, v in json.load(open(_ecfg)).items() if k in EMAIL})
    except Exception:
        pass
for k, env in [("host", "SMTP_HOST"), ("port", "SMTP_PORT"), ("user", "SMTP_USER"),
               ("password", "SMTP_PASSWORD"), ("from", "SMTP_FROM")]:
    EMAIL[k] = os.environ.get(env) or EMAIL[k]
EMAIL["port"] = int(EMAIL["port"] or 587)
EMAIL_LIVE = bool(EMAIL["host"] and EMAIL["user"] and EMAIL["password"])


def send_email(to, subject, text, html=None):
    """Envoie un email (SMTP réel si configuré, sinon affichage console en mode démo)."""
    if not EMAIL_LIVE:
        print("\n  ----- EMAIL (mode démo) -----")
        print(f"  À : {to}\n  Objet : {subject}\n  {text}")
        print("  -----------------------------\n")
        return True
    try:
        msg = EmailMessage()
        msg["From"] = EMAIL["from"]
        msg["To"] = to
        msg["Subject"] = subject
        msg.set_content(text)
        if html:
            msg.add_alternative(html, subtype="html")
        ctx = ssl.create_default_context()
        if EMAIL["port"] == 465:
            with smtplib.SMTP_SSL(EMAIL["host"], 465, context=ctx, timeout=20) as s:
                s.login(EMAIL["user"], EMAIL["password"])
                s.send_message(msg)
        else:
            with smtplib.SMTP(EMAIL["host"], EMAIL["port"], timeout=20) as s:
                s.starttls(context=ctx)
                s.login(EMAIL["user"], EMAIL["password"])
                s.send_message(msg)
        return True
    except Exception as e:
        print(f"  [EMAIL] échec envoi à {to} : {e}")
        return False


def gen_code():
    return f"{secrets.randbelow(900000) + 100000}"  # 6 chiffres


def send_verification_email(name, to, code):
    subject = "Votre code de vérification Reza"
    text = (f"Bonjour {name},\n\nVotre code de vérification Reza est : {code}\n"
            f"Il est valable 15 minutes.\n\nSi vous n'êtes pas à l'origine de cette demande, ignorez cet email.")
    html = f"""<div style="font-family:Segoe UI,Arial,sans-serif;max-width:480px;margin:auto">
      <h2 style="color:#6c8bff">Bienvenue sur Reza 👋</h2>
      <p>Bonjour <b>{name}</b>, confirmez votre adresse email avec ce code :</p>
      <div style="font-size:34px;font-weight:800;letter-spacing:8px;background:#f2f4fb;
      padding:16px;border-radius:12px;text-align:center;color:#1c2130">{code}</div>
      <p style="color:#667">Valable 15 minutes.</p></div>"""
    return send_email(to, subject, text, html)


def send_welcome_email(name, to):
    subject = "Votre compte Reza est activé 🎉 Merci !"
    text = (f"Bonjour {name},\n\nMerci d'avoir rejoint Reza ! Votre compte est vérifié et activé.\n"
            f"Vous pouvez dès maintenant configurer votre boutique et partager votre page de réservation.\n\n"
            f"À très vite,\nL'équipe Reza")
    html = f"""<div style="font-family:Segoe UI,Arial,sans-serif;max-width:480px;margin:auto">
      <h2 style="color:#22d3a5">Compte activé 🎉</h2>
      <p>Bonjour <b>{name}</b>,</p>
      <p>Merci d'avoir rejoint <b>Reza</b> ! Votre compte est vérifié et activé.
      Vous pouvez configurer votre boutique et partager votre page de réservation.</p>
      <p style="color:#667">À très vite,<br>L'équipe Reza</p></div>"""
    return send_email(to, subject, text, html)

# ----------------------------------------------------------------------------
# Secret persistant (pour signer les tokens de session)
# ----------------------------------------------------------------------------
if os.path.exists(SECRET_PATH):
    with open(SECRET_PATH, "r") as f:
        SECRET = f.read().strip().encode()
else:
    SECRET = secrets.token_hex(32).encode()
    with open(SECRET_PATH, "w") as f:
        f.write(SECRET.decode())

# ----------------------------------------------------------------------------
# Base de données
# ----------------------------------------------------------------------------
_db_lock = threading.Lock()
db = sqlite3.connect(DB_PATH, check_same_thread=False)
db.row_factory = sqlite3.Row


def init_db():
    with _db_lock:
        db.executescript(
            """
            CREATE TABLE IF NOT EXISTS businesses (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                slug TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                email TEXT UNIQUE NOT NULL,
                pw_hash TEXT NOT NULL,
                plan TEXT NOT NULL DEFAULT 'free',
                phone TEXT DEFAULT '',
                address TEXT DEFAULT '',
                open_hour INTEGER DEFAULT 9,
                close_hour INTEGER DEFAULT 19,
                slot_minutes INTEGER DEFAULT 30,
                work_days TEXT DEFAULT '1,2,3,4,5,6',
                currency TEXT DEFAULT '€',
                trial_ends_at TEXT DEFAULT '',
                sub_status TEXT DEFAULT 'trialing',
                stripe_customer TEXT DEFAULT '',
                stripe_sub TEXT DEFAULT '',
                dash_theme TEXT DEFAULT 'indigo',
                book_theme TEXT DEFAULT 'indigo',
                onboarded INTEGER DEFAULT 0,
                email_verified INTEGER DEFAULT 0,
                verify_code TEXT DEFAULT '',
                verify_expires TEXT DEFAULT '',
                photo TEXT DEFAULT '',
                book_bg TEXT DEFAULT '',
                sub_started_at TEXT DEFAULT '',
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS services (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                business_id INTEGER NOT NULL,
                name TEXT NOT NULL,
                price REAL DEFAULT 0,
                duration_min INTEGER DEFAULT 30,
                active INTEGER DEFAULT 1
            );
            CREATE TABLE IF NOT EXISTS appointments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                business_id INTEGER NOT NULL,
                day TEXT NOT NULL,
                time TEXT NOT NULL,
                service_names TEXT NOT NULL,
                total_price REAL DEFAULT 0,
                customer_name TEXT NOT NULL,
                customer_phone TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'booked',
                staff_id INTEGER DEFAULT 0,
                staff_name TEXT DEFAULT '',
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS staff (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                business_id INTEGER NOT NULL,
                name TEXT NOT NULL,
                active INTEGER DEFAULT 1
            );
            """
        )
        # migration appointments (bases existantes)
        for col, ddl in [("staff_id", "INTEGER DEFAULT 0"), ("staff_name", "TEXT DEFAULT ''")]:
            try:
                db.execute(f"ALTER TABLE appointments ADD COLUMN {col} {ddl}")
            except sqlite3.OperationalError:
                pass
        # migration : ajoute les colonnes manquantes aux bases existantes
        for col, ddl in [
            ("trial_ends_at", "TEXT DEFAULT ''"),
            ("sub_status", "TEXT DEFAULT 'trialing'"),
            ("stripe_customer", "TEXT DEFAULT ''"),
            ("stripe_sub", "TEXT DEFAULT ''"),
            ("dash_theme", "TEXT DEFAULT 'indigo'"),
            ("book_theme", "TEXT DEFAULT 'indigo'"),
            ("onboarded", "INTEGER DEFAULT 0"),
            ("email_verified", "INTEGER DEFAULT 0"),
            ("verify_code", "TEXT DEFAULT ''"),
            ("verify_expires", "TEXT DEFAULT ''"),
            ("photo", "TEXT DEFAULT ''"),
            ("book_bg", "TEXT DEFAULT ''"),
            ("sub_started_at", "TEXT DEFAULT ''"),
        ]:
            try:
                db.execute(f"ALTER TABLE businesses ADD COLUMN {col} {ddl}")
            except sqlite3.OperationalError:
                pass
        db.commit()


def q(sql, args=(), one=False):
    with _db_lock:
        cur = db.execute(sql, args)
        rows = cur.fetchall()
        db.commit()
        if one:
            return rows[0] if rows else None
        return rows


def q_insert(sql, args=()):
    with _db_lock:
        cur = db.execute(sql, args)
        db.commit()
        return cur.lastrowid


# ----------------------------------------------------------------------------
# Auth : hash mot de passe + tokens signés
# ----------------------------------------------------------------------------
def hash_pw(pw):
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt.encode(), 120000)
    return f"{salt}${dk.hex()}"


def verify_pw(pw, stored):
    try:
        salt, hexdk = stored.split("$")
    except ValueError:
        return False
    dk = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt.encode(), 120000)
    return hmac.compare_digest(dk.hex(), hexdk)


def make_token(business_id):
    exp = int(time.time()) + 60 * 60 * 24 * 30  # 30 jours
    body = base64.urlsafe_b64encode(json.dumps({"id": business_id, "exp": exp}).encode()).decode().rstrip("=")
    sig = hmac.new(SECRET, body.encode(), hashlib.sha256).hexdigest()[:32]
    return f"{body}.{sig}"


def read_token(token):
    if not token or "." not in token:
        return None
    body, sig = token.rsplit(".", 1)
    expected = hmac.new(SECRET, body.encode(), hashlib.sha256).hexdigest()[:32]
    if not hmac.compare_digest(sig, expected):
        return None
    try:
        pad = "=" * (-len(body) % 4)
        data = json.loads(base64.urlsafe_b64decode(body + pad))
    except Exception:
        return None
    if data.get("exp", 0) < time.time():
        return None
    return data.get("id")


def verify_stripe_sig(payload, header):
    """Vérifie la signature d'un webhook Stripe (t=...,v1=HMAC-SHA256)."""
    try:
        parts = dict(p.split("=", 1) for p in header.split(","))
        signed = f"{parts.get('t')}.".encode() + payload
        expected = hmac.new(STRIPE["webhook_secret"].encode(), signed, hashlib.sha256).hexdigest()
        return hmac.compare_digest(expected, parts.get("v1", ""))
    except Exception:
        return False


# ----------------------------------------------------------------------------
# Helpers
# ----------------------------------------------------------------------------
def slugify(name):
    s = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return s or "salon"


def unique_slug(name):
    base = slugify(name)
    slug = base
    i = 2
    while q("SELECT 1 FROM businesses WHERE slug=?", (slug,), one=True):
        slug = f"{base}-{i}"
        i += 1
    return slug


def biz_public(row):
    return {
        "slug": row["slug"], "name": row["name"], "phone": row["phone"],
        "address": row["address"], "open_hour": row["open_hour"],
        "close_hour": row["close_hour"], "slot_minutes": row["slot_minutes"],
        "work_days": row["work_days"], "currency": row["currency"],
        "book_theme": row_get(row, "book_theme", "indigo"),
        "photo": row_get(row, "photo", ""),
        "book_bg": row_get(row, "book_bg", ""),
    }


def biz_private(row):
    d = biz_public(row)
    d.update({"email": row["email"], "plan": row["plan"], "id": row["id"],
              "trial_ends_at": row_get(row, "trial_ends_at"),
              "sub_status": row_get(row, "sub_status", "trialing"),
              "dash_theme": row_get(row, "dash_theme", "indigo"),
              "book_theme": row_get(row, "book_theme", "indigo"),
              "onboarded": row_get(row, "onboarded", 0),
              "email_verified": row_get(row, "email_verified", 0)})
    return d


def billing_info(row):
    t = trial_info(row)
    status = row_get(row, "sub_status", "trialing")
    active = (status == "active")
    return {
        "live_mode": STRIPE_LIVE,
        "status": status,
        "subscribed": active,
        "trial_active": t["active"],
        "trial_days_left": t["days_left"],
        "locked": (not active) and (not t["active"]),  # essai terminé et pas abonné
        "plan": row_get(row, "plan", DEFAULT_PLAN),
        "plan_name": plan_of(row)["name"],
        "price": plan_of(row)["price"],
        "plans": {k: {"name": v["name"], "price": v["price"], "max_staff": v["max_staff"]}
                  for k, v in PLANS.items()},
        "currency": row_get(row, "currency", "€"),
        **refund_status(row, active),
    }


def refund_status(row, active):
    """Éligibilité au remboursement (14 jours après le début de l'abonnement)."""
    started = row_get(row, "sub_started_at")
    if not active or not started:
        return {"refundable": False, "refund_days_left": 0}
    try:
        d0 = datetime.fromisoformat(started).date()
    except ValueError:
        return {"refundable": False, "refund_days_left": 0}
    days_left = 14 - (date.today() - d0).days
    return {"refundable": days_left >= 0, "refund_days_left": max(days_left, 0)}


def row_get(row, key, default=""):
    try:
        v = row[key]
        return v if v is not None else default
    except (IndexError, KeyError):
        return default


def trial_info(row):
    ends = row_get(row, "trial_ends_at")
    if not ends:
        return {"active": False, "days_left": 0, "ends": ""}
    try:
        d = datetime.strptime(ends, "%Y-%m-%d").date()
    except ValueError:
        return {"active": False, "days_left": 0, "ends": ""}
    days = (d - date.today()).days
    return {"active": days >= 0, "days_left": max(days, 0), "ends": ends}


def month_appt_count(business_id):
    ym = date.today().strftime("%Y-%m")
    r = q("SELECT COUNT(*) c FROM appointments WHERE business_id=? AND status='booked' AND created_at LIKE ?",
          (business_id, ym + "%"), one=True)
    return r["c"] if r else 0


def active_staff(business_id):
    return q("SELECT * FROM staff WHERE business_id=? AND active=1 ORDER BY id", (business_id,))


def compute_slots(biz, day_str, staff_id=None):
    """Créneaux [{time, taken}] pour une date.
    - staff_id précis : occupé si CE coiffeur a un RDV à cette heure.
    - staff_id None/0/'any' avec des coiffeurs : occupé si TOUS les coiffeurs sont pris (capacité = nb de coiffeurs).
    - sans coiffeur : capacité 1 (comportement historique).
    """
    try:
        d = datetime.strptime(day_str, "%Y-%m-%d").date()
    except ValueError:
        return []
    weekday = d.isoweekday()  # 1=lundi ... 7=dimanche
    work_days = [int(x) for x in str(biz["work_days"]).split(",") if x]
    if weekday not in work_days:
        return []
    n_staff = len(active_staff(biz["id"]))
    rows = q("SELECT time, staff_id FROM appointments WHERE business_id=? AND day=? AND status='booked'",
             (biz["id"], day_str))
    sid = None
    if staff_id not in (None, 0, "0", "", "any"):
        sid = int(staff_id)
        taken_times = {r["time"] for r in rows if r["staff_id"] == sid}
    counts = Counter(r["time"] for r in rows)
    slots = []
    step = int(biz["slot_minutes"])
    minute = int(biz["open_hour"]) * 60
    end = int(biz["close_hour"]) * 60
    now = datetime.now()
    while minute < end:
        h, m = divmod(minute, 60)
        t = f"{h:02d}:{m:02d}"
        is_past = (d == now.date()) and (h * 60 + m <= now.hour * 60 + now.minute)
        if sid is not None:
            busy = t in taken_times
        else:
            capacity = n_staff if n_staff >= 1 else 1
            busy = counts[t] >= capacity
        slots.append({"time": t, "taken": busy or is_past})
        minute += step
    return slots


# ----------------------------------------------------------------------------
# HTTP handler
# ----------------------------------------------------------------------------
class Handler(BaseHTTPRequestHandler):
    server_version = "Reza/1.0"

    def log_message(self, fmt, *args):
        print(f"  {self.command} {self.path} -> {args[1] if len(args) > 1 else ''}")

    # --- utilitaires réponse ---
    def send_json(self, obj, status=200):
        payload = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def send_raw(self, data, ctype, filename=None):
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        if filename:
            self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
        self.end_headers()
        self.wfile.write(data)

    def send_file(self, path):
        if not os.path.isfile(path):
            self.send_error(404, "Not found")
            return
        ext = os.path.splitext(path)[1].lower()
        ctype = {
            ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
            ".js": "application/javascript; charset=utf-8", ".json": "application/json",
            ".svg": "image/svg+xml", ".ico": "image/x-icon",
            ".webmanifest": "application/manifest+json", ".png": "image/png",
        }.get(ext, "application/octet-stream")
        with open(path, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def body_json(self):
        length = int(self.headers.get("Content-Length", 0) or 0)
        if not length:
            return {}
        try:
            return json.loads(self.rfile.read(length) or b"{}")
        except Exception:
            return {}

    def current_biz(self):
        auth = self.headers.get("Authorization", "")
        token = auth[7:] if auth.startswith("Bearer ") else None
        bid = read_token(token)
        if not bid:
            return None
        return q("SELECT * FROM businesses WHERE id=?", (bid,), one=True)

    # --- routage ---
    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)
        if path.startswith("/api/"):
            return self.api_get(path, query)
        # pages
        if path == "/" or path == "":
            return self.send_file(os.path.join(STATIC_DIR, "index.html"))
        if path == "/login":
            return self.send_file(os.path.join(STATIC_DIR, "login.html"))
        if path == "/dashboard":
            return self.send_file(os.path.join(STATIC_DIR, "dashboard.html"))
        if path == "/onboarding":
            return self.send_file(os.path.join(STATIC_DIR, "onboarding.html"))
        if path == "/verify":
            return self.send_file(os.path.join(STATIC_DIR, "verify.html"))
        if path.startswith("/b/"):
            return self.send_file(os.path.join(STATIC_DIR, "book.html"))
        # fichiers statiques
        safe = os.path.normpath(path).lstrip("\\/")
        full = os.path.join(STATIC_DIR, safe)
        if os.path.commonpath([os.path.abspath(full), STATIC_DIR]) == STATIC_DIR:
            return self.send_file(full)
        self.send_error(404)

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/stripe/webhook":
            return self.stripe_webhook()
        if parsed.path.startswith("/api/"):
            return self.api_post(parsed.path, self.body_json())
        self.send_error(404)

    def do_PUT(self):
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/"):
            return self.api_put(parsed.path, self.body_json())
        self.send_error(404)

    def do_DELETE(self):
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/"):
            return self.api_delete(parsed.path)
        self.send_error(404)

    # ------------------------------------------------------------------
    # API GET
    # ------------------------------------------------------------------
    def api_get(self, path, query):
        # profil connecté
        if path == "/api/me":
            biz = self.current_biz()
            if not biz:
                return self.send_json({"error": "Non authentifié"}, 401)
            stats = self.build_stats(biz)
            return self.send_json({"business": biz_private(biz), "stats": stats,
                                   "plan": plan_of(biz),
                                   "trial": trial_info(biz), "billing": billing_info(biz)})

        if path == "/api/verify/status":
            biz = self.current_biz()
            if not biz:
                return self.send_json({"error": "Non authentifié"}, 401)
            verified = bool(row_get(biz, "email_verified", 0))
            resp = {"email": biz["email"], "name": biz["name"], "verified": verified, "email_live": EMAIL_LIVE}
            if not EMAIL_LIVE and not verified:
                resp["dev_code"] = row_get(biz, "verify_code")   # démo : facilite le test
            return self.send_json(resp)

        if path == "/api/services":
            biz = self.current_biz()
            if not biz:
                return self.send_json({"error": "Non authentifié"}, 401)
            rows = q("SELECT * FROM services WHERE business_id=? ORDER BY id", (biz["id"],))
            return self.send_json([dict(r) for r in rows])

        if path == "/api/staff":
            biz = self.current_biz()
            if not biz:
                return self.send_json({"error": "Non authentifié"}, 401)
            rows = q("SELECT * FROM staff WHERE business_id=? ORDER BY id", (biz["id"],))
            return self.send_json([dict(r) for r in rows])

        if path == "/api/appointments/export":
            biz = self.current_biz()
            if not biz:
                return self.send_json({"error": "Non authentifié"}, 401)
            rows = q("SELECT * FROM appointments WHERE business_id=? ORDER BY day DESC, time DESC", (biz["id"],))

            def cell(v):
                s = str(v if v is not None else "")
                return '"' + s.replace('"', '""') + '"'
            lines = ["Date;Heure;Coiffeur;Client;Téléphone;Prestations;Total;Statut;Créé le"]
            for r in rows:
                statut = "Confirmé" if r["status"] == "booked" else "Annulé"
                lines.append(";".join(cell(x) for x in [
                    r["day"], r["time"], row_get(r, "staff_name"), r["customer_name"], r["customer_phone"],
                    r["service_names"], r["total_price"], statut, r["created_at"][:16]]))
            csv = "﻿" + "\r\n".join(lines)   # BOM pour Excel
            return self.send_raw(csv.encode("utf-8"), "text/csv; charset=utf-8",
                                 f"rendezvous-{biz['slug']}.csv")

        if path == "/api/appointments":
            biz = self.current_biz()
            if not biz:
                return self.send_json({"error": "Non authentifié"}, 401)
            day = query.get("day", [None])[0]
            if day:
                rows = q("SELECT * FROM appointments WHERE business_id=? AND day=? ORDER BY time",
                         (biz["id"], day))
            else:
                rows = q("SELECT * FROM appointments WHERE business_id=? ORDER BY day DESC, time DESC LIMIT 200",
                         (biz["id"],))
            return self.send_json([dict(r) for r in rows])

        # --- public ---
        m = re.match(r"^/api/public/([a-z0-9\-]+)/slots$", path)
        if m:
            biz = q("SELECT * FROM businesses WHERE slug=?", (m.group(1),), one=True)
            if not biz:
                return self.send_json({"error": "Introuvable"}, 404)
            day = query.get("day", [date.today().isoformat()])[0]
            staff_id = query.get("staff", [None])[0]
            return self.send_json({"day": day, "slots": compute_slots(biz, day, staff_id)})

        m = re.match(r"^/api/public/([a-z0-9\-]+)$", path)
        if m:
            biz = q("SELECT * FROM businesses WHERE slug=?", (m.group(1),), one=True)
            if not biz:
                return self.send_json({"error": "Introuvable"}, 404)
            services = q("SELECT id,name,price,duration_min FROM services WHERE business_id=? AND active=1 ORDER BY id",
                         (biz["id"],))
            staff = q("SELECT id,name FROM staff WHERE business_id=? AND active=1 ORDER BY id", (biz["id"],))
            return self.send_json({"business": biz_public(biz), "services": [dict(s) for s in services],
                                   "staff": [dict(s) for s in staff]})

        self.send_json({"error": "Route inconnue"}, 404)

    def build_stats(self, biz):
        today = date.today().isoformat()
        booked_today = q("SELECT COUNT(*) c FROM appointments WHERE business_id=? AND day=? AND status='booked'",
                         (biz["id"], today), one=True)["c"]
        upcoming = q("SELECT COUNT(*) c FROM appointments WHERE business_id=? AND status='booked' AND day>=?",
                     (biz["id"], today), one=True)["c"]
        revenue = q("SELECT COALESCE(SUM(total_price),0) s FROM appointments WHERE business_id=? AND status='booked' AND day>=?",
                    (biz["id"], today), one=True)["s"]
        return {
            "booked_today": booked_today,
            "upcoming": upcoming,
            "revenue_upcoming": round(revenue, 2),
            "month_usage": month_appt_count(biz["id"]),
            "month_limit": plan_of(biz)["max_appts_month"],
        }

    # ------------------------------------------------------------------
    # API POST
    # ------------------------------------------------------------------
    def api_post(self, path, body):
        if path == "/api/register":
            return self.register(body)
        if path == "/api/login":
            return self.login(body)

        if path == "/api/verify":
            biz = self.current_biz()
            if not biz:
                return self.send_json({"error": "Non authentifié"}, 401)
            return self.verify_email(biz, body)

        if path == "/api/verify/resend":
            biz = self.current_biz()
            if not biz:
                return self.send_json({"error": "Non authentifié"}, 401)
            return self.verify_resend(biz)

        if path == "/api/billing/checkout":
            biz = self.current_biz()
            if not biz:
                return self.send_json({"error": "Non authentifié"}, 401)
            plan = body.get("plan") if body.get("plan") in PLANS else DEFAULT_PLAN
            return self.billing_checkout(biz, plan)

        if path == "/api/billing/confirm":
            biz = self.current_biz()
            if not biz:
                return self.send_json({"error": "Non authentifié"}, 401)
            return self.billing_confirm(biz, body.get("session_id"))

        if path == "/api/billing/refund":
            biz = self.current_biz()
            if not biz:
                return self.send_json({"error": "Non authentifié"}, 401)
            return self.billing_refund(biz)

        if path == "/api/billing/demo-complete":
            biz = self.current_biz()
            if not biz:
                return self.send_json({"error": "Non authentifié"}, 401)
            if STRIPE_LIVE:
                return self.send_json({"error": "Mode réel actif : utilisez le paiement Stripe."}, 400)
            plan = body.get("plan") if body.get("plan") in PLANS else DEFAULT_PLAN
            q("UPDATE businesses SET sub_status='active', plan=?, sub_started_at=? WHERE id=?",
              (plan, datetime.now().isoformat(), biz["id"]))
            return self.send_json({"ok": True, "status": "active", "plan": plan})

        if path == "/api/services":
            biz = self.current_biz()
            if not biz:
                return self.send_json({"error": "Non authentifié"}, 401)
            count = q("SELECT COUNT(*) c FROM services WHERE business_id=?", (biz["id"],), one=True)["c"]
            plan = plan_of(biz)
            if count >= plan["max_services"]:
                return self.send_json({"error": f"Limite de {plan['max_services']} prestations atteinte."}, 403)
            name = (body.get("name") or "").strip()
            if not name:
                return self.send_json({"error": "Nom requis"}, 400)
            sid = q_insert("INSERT INTO services (business_id,name,price,duration_min,active) VALUES (?,?,?,?,1)",
                           (biz["id"], name, float(body.get("price") or 0), int(body.get("duration_min") or 30)))
            return self.send_json(dict(q("SELECT * FROM services WHERE id=?", (sid,), one=True)))

        if path == "/api/staff":
            biz = self.current_biz()
            if not biz:
                return self.send_json({"error": "Non authentifié"}, 401)
            name = (body.get("name") or "").strip()
            if not name:
                return self.send_json({"error": "Nom du coiffeur requis"}, 400)
            count = q("SELECT COUNT(*) c FROM staff WHERE business_id=?", (biz["id"],), one=True)["c"]
            # abonné : limite de la formule ; en essai : on autorise jusqu'au max (Salon)
            if row_get(biz, "sub_status", "trialing") == "active":
                limit = plan_of(biz)["max_staff"]
            else:
                limit = max(p["max_staff"] for p in PLANS.values())
            if count >= limit:
                return self.send_json({"error": f"Votre formule est limitée à {limit} coiffeur(s). Passez à la formule Salon pour en ajouter davantage."}, 403)
            sid = q_insert("INSERT INTO staff (business_id,name,active) VALUES (?,?,1)", (biz["id"], name))
            return self.send_json(dict(q("SELECT * FROM staff WHERE id=?", (sid,), one=True)))

        if path == "/api/appointments":
            biz = self.current_biz()
            if not biz:
                return self.send_json({"error": "Non authentifié"}, 401)
            return self.owner_add_appt(biz, body)

        # réservation publique
        m = re.match(r"^/api/public/([a-z0-9\-]+)/book$", path)
        if m:
            return self.public_book(m.group(1), body)

        # annulation par le pro
        m = re.match(r"^/api/appointments/(\d+)/cancel$", path)
        if m:
            biz = self.current_biz()
            if not biz:
                return self.send_json({"error": "Non authentifié"}, 401)
            q("UPDATE appointments SET status='cancelled' WHERE id=? AND business_id=?",
              (int(m.group(1)), biz["id"]))
            return self.send_json({"ok": True})

        self.send_json({"error": "Route inconnue"}, 404)

    def register(self, body):
        name = (body.get("business_name") or "").strip()
        email = (body.get("email") or "").strip().lower()
        pw = body.get("password") or ""
        if not name or not email or len(pw) < 6:
            return self.send_json({"error": "Nom du commerce, email et mot de passe (6+ caractères) requis"}, 400)
        if q("SELECT 1 FROM businesses WHERE email=?", (email,), one=True):
            return self.send_json({"error": "Cet email est déjà utilisé"}, 409)
        slug = unique_slug(name)
        trial = (date.today() + timedelta(days=TRIAL_DAYS)).isoformat()
        bid = q_insert(
            "INSERT INTO businesses (slug,name,email,pw_hash,plan,phone,currency,trial_ends_at,created_at)"
            " VALUES (?,?,?,?, 'solo', ?, '€', ?,?)",
            (slug, name, email, hash_pw(pw), (body.get("phone") or "").strip(), trial, datetime.now().isoformat()))
        # prestations par défaut pour démarrer
        for sn, pr, du in [("Coupe", 20, 30), ("Coupe + Barbe", 30, 45), ("Barbe", 12, 20)]:
            q_insert("INSERT INTO services (business_id,name,price,duration_min,active) VALUES (?,?,?,?,1)",
                     (bid, sn, pr, du))
        # code de vérification envoyé par email (automatique)
        code = gen_code()
        expires = (datetime.now() + timedelta(minutes=15)).isoformat()
        q("UPDATE businesses SET verify_code=?, verify_expires=? WHERE id=?", (code, expires, bid))
        threading.Thread(target=send_verification_email, args=(name, email, code), daemon=True).start()
        biz = q("SELECT * FROM businesses WHERE id=?", (bid,), one=True)
        resp = {"token": make_token(bid), "business": biz_private(biz), "email_live": EMAIL_LIVE}
        if not EMAIL_LIVE:
            resp["dev_code"] = code   # en mode démo uniquement, pour faciliter le test
        return self.send_json(resp)

    def login(self, body):
        email = (body.get("email") or "").strip().lower()
        pw = body.get("password") or ""
        biz = q("SELECT * FROM businesses WHERE email=?", (email,), one=True)
        if not biz or not verify_pw(pw, biz["pw_hash"]):
            return self.send_json({"error": "Email ou mot de passe incorrect"}, 401)
        return self.send_json({"token": make_token(biz["id"]), "business": biz_private(biz)})

    def verify_email(self, biz, body):
        if row_get(biz, "email_verified", 0):
            return self.send_json({"ok": True, "already": True})
        code = (body.get("code") or "").strip()
        stored = row_get(biz, "verify_code")
        exp = row_get(biz, "verify_expires")
        if not stored:
            return self.send_json({"error": "Aucun code en attente. Cliquez sur « Renvoyer le code »."}, 400)
        try:
            if exp and datetime.fromisoformat(exp) < datetime.now():
                return self.send_json({"error": "Code expiré. Renvoyez un nouveau code."}, 400)
        except ValueError:
            pass
        if not code or code != stored:
            return self.send_json({"error": "Code incorrect."}, 400)
        q("UPDATE businesses SET email_verified=1, verify_code='', verify_expires='' WHERE id=?", (biz["id"],))
        # email de remerciement automatique
        threading.Thread(target=send_welcome_email, args=(biz["name"], biz["email"]), daemon=True).start()
        return self.send_json({"ok": True})

    def verify_resend(self, biz):
        if row_get(biz, "email_verified", 0):
            return self.send_json({"ok": True, "already": True})
        code = gen_code()
        expires = (datetime.now() + timedelta(minutes=15)).isoformat()
        q("UPDATE businesses SET verify_code=?, verify_expires=? WHERE id=?", (code, expires, biz["id"]))
        threading.Thread(target=send_verification_email, args=(biz["name"], biz["email"], code), daemon=True).start()
        resp = {"ok": True, "email_live": EMAIL_LIVE}
        if not EMAIL_LIVE:
            resp["dev_code"] = code
        return self.send_json(resp)

    def billing_checkout(self, biz, plan):
        """Crée une session de paiement Stripe pour la formule choisie (ou signale le mode démo)."""
        if not STRIPE_LIVE:
            return self.send_json({"demo": True})
        price = STRIPE_PRICE.get(plan)
        if not price:
            return self.send_json({"error": "Formule inconnue"}, 400)
        origin = self.headers.get("Origin") or f"http://{HOST}:{PORT}"
        try:
            customer = row_get(biz, "stripe_customer")
            if not customer:
                c = stripe_api("customers", {"email": biz["email"], "name": biz["name"]})
                customer = c["id"]
                q("UPDATE businesses SET stripe_customer=? WHERE id=?", (customer, biz["id"]))
            session = stripe_api("checkout/sessions", {
                "mode": "subscription",
                "customer": customer,
                "line_items[0][price]": price,
                "line_items[0][quantity]": 1,
                "success_url": origin + "/dashboard?paid=1&session_id={CHECKOUT_SESSION_ID}",
                "cancel_url": origin + "/dashboard?canceled=1",
                "client_reference_id": str(biz["id"]),
                "metadata[business_id]": str(biz["id"]),
                "metadata[plan]": plan,
                "subscription_data[metadata][business_id]": str(biz["id"]),
                "subscription_data[metadata][plan]": plan,
            })
            return self.send_json({"url": session["url"]})
        except urllib.error.HTTPError as e:
            return self.send_json({"error": "Stripe : " + e.read().decode()[:200]}, 400)
        except Exception as e:
            return self.send_json({"error": "Erreur Stripe : " + str(e)}, 400)

    def billing_confirm(self, biz, session_id):
        """Confirme le paiement en relisant la session Checkout (utilisé au retour de Stripe)."""
        if not STRIPE_LIVE:
            return self.send_json({"error": "Mode réel inactif"}, 400)
        if not session_id:
            return self.send_json({"error": "session_id manquant"}, 400)
        try:
            session = stripe_api("checkout/sessions/" + session_id, method="GET")
        except Exception as e:
            return self.send_json({"error": "Stripe : " + str(e)}, 400)
        if str(session.get("client_reference_id")) != str(biz["id"]):
            return self.send_json({"error": "Session non reconnue"}, 403)
        paid = session.get("payment_status") == "paid" or session.get("status") == "complete"
        if not paid:
            return self.send_json({"pending": True})
        plan = (session.get("metadata") or {}).get("plan", DEFAULT_PLAN)
        if plan not in PLANS:
            plan = DEFAULT_PLAN
        sub = session.get("subscription") or ""
        q("UPDATE businesses SET sub_status='active', plan=?, stripe_sub=?, sub_started_at=? WHERE id=?",
          (plan, str(sub), datetime.now().isoformat(), biz["id"]))
        return self.send_json({"ok": True, "plan": plan})

    def billing_refund(self, biz):
        """Remboursement sous 14 jours : rembourse le dernier paiement et annule l'abonnement."""
        if row_get(biz, "sub_status") != "active":
            return self.send_json({"error": "Aucun abonnement actif à rembourser."}, 400)
        info = refund_status(biz, True)
        if not info["refundable"]:
            return self.send_json({"error": "Le délai de remboursement de 14 jours est dépassé."}, 400)
        sub_id = row_get(biz, "stripe_sub")
        if STRIPE_LIVE and sub_id:
            try:
                sub = stripe_api("subscriptions/" + sub_id, method="GET")
                inv_id = sub.get("latest_invoice")
                if inv_id:
                    inv = stripe_api("invoices/" + inv_id, method="GET")
                    pi = inv.get("payment_intent")
                    if pi:
                        stripe_api("refunds", {"payment_intent": pi})
                stripe_api("subscriptions/" + sub_id, method="DELETE")
            except urllib.error.HTTPError as e:
                return self.send_json({"error": "Stripe : " + e.read().decode()[:200]}, 400)
            except Exception as e:
                return self.send_json({"error": "Erreur Stripe : " + str(e)}, 400)
        q("UPDATE businesses SET sub_status='refunded', stripe_sub='', sub_started_at='' WHERE id=?", (biz["id"],))
        return self.send_json({"ok": True})

    def stripe_webhook(self):
        length = int(self.headers.get("Content-Length", 0) or 0)
        payload = self.rfile.read(length) if length else b""
        if STRIPE["webhook_secret"] and not verify_stripe_sig(payload, self.headers.get("Stripe-Signature", "")):
            return self.send_json({"error": "Signature invalide"}, 400)
        try:
            event = json.loads(payload or b"{}")
        except Exception:
            return self.send_json({"error": "JSON invalide"}, 400)
        typ = event.get("type", "")
        obj = event.get("data", {}).get("object", {})
        ref = obj.get("client_reference_id") or (obj.get("metadata") or {}).get("business_id")
        bid = int(ref) if ref else None
        if not bid and obj.get("customer"):
            row = q("SELECT id FROM businesses WHERE stripe_customer=?", (obj["customer"],), one=True)
            bid = row["id"] if row else None
        if bid:
            if typ in ("checkout.session.completed", "customer.subscription.created",
                       "customer.subscription.updated", "invoice.paid"):
                sub = obj.get("subscription") or obj.get("id") or ""
                plan = (obj.get("metadata") or {}).get("plan")
                now = datetime.now().isoformat()
                if plan in PLANS:
                    q("UPDATE businesses SET sub_status='active', plan=?, stripe_sub=?,"
                      " sub_started_at=CASE WHEN sub_started_at='' THEN ? ELSE sub_started_at END WHERE id=?",
                      (plan, str(sub), now, bid))
                else:
                    q("UPDATE businesses SET sub_status='active', stripe_sub=?,"
                      " sub_started_at=CASE WHEN sub_started_at='' THEN ? ELSE sub_started_at END WHERE id=?",
                      (str(sub), now, bid))
            elif typ == "customer.subscription.deleted":
                q("UPDATE businesses SET sub_status='canceled' WHERE id=?", (bid,))
        return self.send_json({"received": True})

    def public_book(self, slug, body):
        biz = q("SELECT * FROM businesses WHERE slug=?", (slug,), one=True)
        if not biz:
            return self.send_json({"error": "Commerce introuvable"}, 404)
        if month_appt_count(biz["id"]) >= plan_of(biz)["max_appts_month"]:
            return self.send_json({"error": "Ce commerce a atteint sa limite de réservations ce mois-ci."}, 403)
        day = body.get("day")
        t = body.get("time")
        name = (body.get("name") or "").strip()
        phone = (body.get("phone") or "").strip()
        service_ids = body.get("service_ids") or []
        if not (day and t and name and phone and service_ids):
            return self.send_json({"error": "Champs manquants"}, 400)
        # validité du créneau (existe + pas passé)
        if t not in {s["time"] for s in compute_slots(biz, day, "any")}:
            return self.send_json({"error": "Créneau invalide"}, 400)
        try:
            d0 = datetime.strptime(day, "%Y-%m-%d").date()
            hh, mm = map(int, t.split(":"))
            now = datetime.now()
            if d0 == now.date() and hh * 60 + mm <= now.hour * 60 + now.minute:
                return self.send_json({"error": "Ce créneau est déjà passé."}, 409)
        except Exception:
            pass
        # attribution du coiffeur
        ok, resolved_id, resolved_name, err = self.resolve_staff(biz, day, t, body.get("staff_id"))
        if not ok:
            return self.send_json({"error": err}, 409)
        rows = q("SELECT name,price FROM services WHERE business_id=? AND active=1 AND id IN (%s)"
                 % ",".join("?" * len(service_ids)), tuple([biz["id"]] + [int(x) for x in service_ids]))
        if not rows:
            return self.send_json({"error": "Prestation invalide"}, 400)
        names = ", ".join(r["name"] for r in rows)
        total = round(sum(r["price"] for r in rows), 2)
        aid = q_insert(
            "INSERT INTO appointments (business_id,day,time,service_names,total_price,customer_name,customer_phone,status,staff_id,staff_name,created_at)"
            " VALUES (?,?,?,?,?,?,?, 'booked', ?,?,?)",
            (biz["id"], day, t, names, total, name, phone, resolved_id, resolved_name, datetime.now().isoformat()))
        return self.send_json({"ok": True, "id": aid, "service_names": names, "staff_name": resolved_name,
                               "total_price": total, "currency": biz["currency"]})

    def resolve_staff(self, biz, day, t, req_staff):
        """Choisit le coiffeur pour un RDV. Renvoie (ok, staff_id, staff_name, erreur)."""
        staff = active_staff(biz["id"])
        if not staff:
            # pas de coiffeur défini : capacité 1
            taken = {s["time"]: s["taken"] for s in compute_slots(biz, day)}
            if taken.get(t):
                return (False, 0, "", "Ce créneau vient d'être réservé, choisissez-en un autre.")
            return (True, 0, "", "")
        busy = {r["staff_id"] for r in q(
            "SELECT staff_id FROM appointments WHERE business_id=? AND day=? AND time=? AND status='booked'",
            (biz["id"], day, t))}
        if req_staff in (None, "", "any", 0, "0"):
            free = [s for s in staff if s["id"] not in busy]
            if not free:
                return (False, 0, "", "Ce créneau est complet, choisissez-en un autre.")
            return (True, free[0]["id"], free[0]["name"], "")
        sid = int(req_staff)
        srow = next((s for s in staff if s["id"] == sid), None)
        if not srow:
            return (False, 0, "", "Coiffeur invalide.")
        if sid in busy:
            return (False, 0, "", "Ce coiffeur est déjà pris sur ce créneau.")
        return (True, sid, srow["name"], "")

    def owner_add_appt(self, biz, body):
        """Ajout manuel d'un RDV (téléphone / sans rendez-vous) ou blocage d'un créneau."""
        day = body.get("day")
        t = body.get("time")
        block = bool(body.get("block"))
        if not day or not t:
            return self.send_json({"error": "Date et créneau requis"}, 400)
        if t not in {s["time"] for s in compute_slots(biz, day, "any")}:
            return self.send_json({"error": "Créneau invalide pour ce jour"}, 400)
        # attribution du coiffeur (précis ou premier libre)
        ok, resolved_id, resolved_name, err = self.resolve_staff(biz, day, t, body.get("staff_id"))
        if not ok:
            return self.send_json({"error": err}, 409)
        service_ids = body.get("service_ids") or []
        if block:
            names = (body.get("note") or "").strip() or "Indisponible"
            total = 0.0
            cname, cphone = "— (créneau bloqué)", "—"
        else:
            name = (body.get("name") or "").strip()
            if not name:
                return self.send_json({"error": "Nom du client requis"}, 400)
            cname = name
            cphone = (body.get("phone") or "").strip() or "—"
            if service_ids:
                rows = q("SELECT name,price FROM services WHERE business_id=? AND id IN (%s)"
                         % ",".join("?" * len(service_ids)),
                         tuple([biz["id"]] + [int(x) for x in service_ids]))
                names = ", ".join(r["name"] for r in rows) or "Rendez-vous"
                total = round(sum(r["price"] for r in rows), 2)
            else:
                names = (body.get("note") or "").strip() or "Rendez-vous"
                total = 0.0
        aid = q_insert(
            "INSERT INTO appointments (business_id,day,time,service_names,total_price,customer_name,customer_phone,status,staff_id,staff_name,created_at)"
            " VALUES (?,?,?,?,?,?,?, 'booked', ?,?,?)",
            (biz["id"], day, t, names, total, cname, cphone, resolved_id, resolved_name, datetime.now().isoformat()))
        return self.send_json({"ok": True, "id": aid})

    # ------------------------------------------------------------------
    # API PUT
    # ------------------------------------------------------------------
    def api_put(self, path, body):
        biz = self.current_biz()
        if not biz:
            return self.send_json({"error": "Non authentifié"}, 401)

        if path == "/api/business":
            fields = {}
            for k in ["name", "phone", "address", "currency", "work_days", "dash_theme", "book_theme"]:
                if k in body:
                    fields[k] = str(body[k])
            for k in ["open_hour", "close_hour", "slot_minutes", "onboarded"]:
                if k in body:
                    fields[k] = int(body[k])
            for k in ["dash_theme", "book_theme"]:
                if k in fields and fields[k] not in THEMES:
                    fields[k] = "indigo"
            if "photo" in body:
                p = str(body["photo"] or "")
                if len(p) > 3_000_000:
                    return self.send_json({"error": "Photo trop lourde (max ~2 Mo)."}, 400)
                if p and not p.startswith("data:image/"):
                    return self.send_json({"error": "Format de photo invalide."}, 400)
                fields["photo"] = p
            if "book_bg" in body:
                bg = str(body["book_bg"] or "")
                if len(bg) > 5_000_000:
                    return self.send_json({"error": "Image de fond trop lourde (max ~3,5 Mo)."}, 400)
                if bg and not bg.startswith("data:image/"):
                    return self.send_json({"error": "Format d'image invalide."}, 400)
                fields["book_bg"] = bg
            if fields:
                sets = ",".join(f"{k}=?" for k in fields)
                q(f"UPDATE businesses SET {sets} WHERE id=?", tuple(fields.values()) + (biz["id"],))
            biz = q("SELECT * FROM businesses WHERE id=?", (biz["id"],), one=True)
            return self.send_json(biz_private(biz))

        m = re.match(r"^/api/services/(\d+)$", path)
        if m:
            sid = int(m.group(1))
            owned = q("SELECT 1 FROM services WHERE id=? AND business_id=?", (sid, biz["id"]), one=True)
            if not owned:
                return self.send_json({"error": "Introuvable"}, 404)
            fields = {}
            if "name" in body:
                fields["name"] = str(body["name"])
            if "price" in body:
                fields["price"] = float(body["price"] or 0)
            if "duration_min" in body:
                fields["duration_min"] = int(body["duration_min"] or 30)
            if "active" in body:
                fields["active"] = 1 if body["active"] else 0
            if fields:
                sets = ",".join(f"{k}=?" for k in fields)
                q(f"UPDATE services SET {sets} WHERE id=?", tuple(fields.values()) + (sid,))
            return self.send_json(dict(q("SELECT * FROM services WHERE id=?", (sid,), one=True)))

        m = re.match(r"^/api/staff/(\d+)$", path)
        if m:
            sid = int(m.group(1))
            if not q("SELECT 1 FROM staff WHERE id=? AND business_id=?", (sid, biz["id"]), one=True):
                return self.send_json({"error": "Introuvable"}, 404)
            fields = {}
            if "name" in body:
                fields["name"] = str(body["name"])
            if "active" in body:
                fields["active"] = 1 if body["active"] else 0
            if fields:
                sets = ",".join(f"{k}=?" for k in fields)
                q(f"UPDATE staff SET {sets} WHERE id=?", tuple(fields.values()) + (sid,))
            return self.send_json(dict(q("SELECT * FROM staff WHERE id=?", (sid,), one=True)))

        self.send_json({"error": "Route inconnue"}, 404)

    # ------------------------------------------------------------------
    # API DELETE
    # ------------------------------------------------------------------
    def api_delete(self, path):
        biz = self.current_biz()
        if not biz:
            return self.send_json({"error": "Non authentifié"}, 401)
        m = re.match(r"^/api/services/(\d+)$", path)
        if m:
            q("DELETE FROM services WHERE id=? AND business_id=?", (int(m.group(1)), biz["id"]))
            return self.send_json({"ok": True})
        m = re.match(r"^/api/staff/(\d+)$", path)
        if m:
            q("DELETE FROM staff WHERE id=? AND business_id=?", (int(m.group(1)), biz["id"]))
            return self.send_json({"ok": True})
        self.send_json({"error": "Route inconnue"}, 404)


# ----------------------------------------------------------------------------
# Données de démonstration
# ----------------------------------------------------------------------------
def seed():
    if q("SELECT 1 FROM businesses LIMIT 1", one=True):
        return
    bid = q_insert(
        "INSERT INTO businesses (slug,name,email,pw_hash,plan,phone,address,open_hour,close_hour,slot_minutes,work_days,currency,sub_status,email_verified,onboarded,created_at)"
        " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        ("sizo", "Sizo — Salon Homme", "demo@reza.app", hash_pw("demo1234"), "salon",
         "+33 6 12 34 56 78", "24 Rue de la République, 69002 Lyon", 10, 21, 30, "1,2,3,4,5,6,7", "€",
         "active", 1, 1, datetime.now().isoformat()))
    for sn, pr, du in [("Coupe", 20, 30), ("Coupe + Barbe", 30, 45), ("Barbe", 12, 20),
                       ("Coloration", 45, 60), ("Enfant", 15, 20)]:
        q_insert("INSERT INTO services (business_id,name,price,duration_min,active) VALUES (?,?,?,?,1)",
                 (bid, sn, pr, du))
    staff_ids = {}
    for sname in ["Yassine", "Mohamed", "Sofien"]:
        staff_ids[sname] = q_insert("INSERT INTO staff (business_id,name,active) VALUES (?,?,1)", (bid, sname))
    today = date.today().isoformat()
    q_insert("INSERT INTO appointments (business_id,day,time,service_names,total_price,customer_name,customer_phone,status,staff_id,staff_name,created_at)"
             " VALUES (?,?,?,?,?,?,?, 'booked', ?,?,?)",
             (bid, today, "11:00", "Coupe + Barbe", 30, "Lucas M.", "+33 6 00 00 00 00",
              staff_ids["Yassine"], "Yassine", datetime.now().isoformat()))
    print("  Compte demo cree :  demo@reza.app / demo1234  (page publique : /b/sizo)")


def main():
    try:
        import sys
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    init_db()
    seed()
    httpd = ThreadingHTTPServer((HOST, PORT), Handler)
    print("\n  ===============================================")
    print("   Reza - SaaS de reservation en ligne")
    print(f"   ->  http://{HOST}:{PORT}")
    print("  ===============================================\n")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n  Arrêt du serveur.")


if __name__ == "__main__":
    main()
