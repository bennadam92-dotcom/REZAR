// ---- Reza public booking page ----
const SLUG = location.pathname.split('/b/')[1]?.replace(/\/$/, '') || '';
const root = document.getElementById('root');
let BIZ = null, SERVICES = [], SELECTED = new Set(), DAY = null, TIME = null, SLOTS = [];
let STAFF = [], STAFF_ID = 'any';

function esc(s) { return (s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function toast(msg, isErr) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.className = 'toast show' + (isErr ? ' err' : '');
  setTimeout(() => t.className = 'toast', 3000);
}
function total() { return SERVICES.filter(s => SELECTED.has(s.id)).reduce((a, s) => a + s.price, 0); }
function money(v) { return `${(+v).toFixed(v % 1 ? 2 : 0)} ${BIZ.currency}`; }

async function load() {
  try {
    const data = await fetch('/api/public/' + SLUG).then(r => r.json());
    if (data.error) { root.innerHTML = errorScreen(data.error); return; }
    BIZ = data.business; SERVICES = data.services; STAFF = data.staff || [];
    const theme = BIZ.book_theme || 'indigo';
    document.documentElement.setAttribute('data-theme', theme);
    document.body.setAttribute('data-theme', theme);
    if (BIZ.book_bg) {
      // image de fond personnalisée + voile sombre pour la lisibilité
      document.body.style.background =
        `linear-gradient(rgba(9,11,16,.80), rgba(9,11,16,.93)), url("${BIZ.book_bg}") center center / cover fixed no-repeat`;
    }
    DAY = new Date().toISOString().slice(0, 10);
    render();
    loadSlots();
  } catch (ex) { root.innerHTML = errorScreen('Impossible de charger cette page.'); }
}
function errorScreen(msg) {
  return `<div class="book-head" style="margin-top:60px"><div class="logo-lg">R</div>
    <h1>Oups</h1><p class="muted">${esc(msg)}</p><a class="btn" href="/">Accueil Reza</a></div>`;
}

function render() {
  let n = 0; const N = () => ++n;   // numérotation auto des étapes
  const initials = BIZ.name.slice(0, 1).toUpperCase();
  const avatar = BIZ.photo
    ? `<div class="logo-lg" style="padding:0;overflow:hidden"><img src="${BIZ.photo}" alt="${esc(BIZ.name)}" style="width:100%;height:100%;object-fit:cover"></div>`
    : `<div class="logo-lg">${esc(initials)}</div>`;
  root.innerHTML = `
    <div class="book-head">
      ${avatar}
      <h1>${esc(BIZ.name)}</h1>
      <div class="info-line">
        ${BIZ.address ? `<span>📍 ${esc(BIZ.address)}</span>` : ''}
        ${BIZ.phone ? `<span>📞 ${esc(BIZ.phone)}</span>` : ''}
        <span>🕒 ${BIZ.open_hour}h–${BIZ.close_hour}h</span>
      </div>
    </div>

    <div class="step-label">${N()} · Choisissez vos prestations</div>
    <div class="svc-list" id="svc-list"></div>

    ${STAFF.length ? `<div class="step-label">${N()} · Choisissez votre coiffeur</div>
    <div class="svc-list" id="staff-list"></div>` : ''}

    <div class="step-label">${N()} · Choisissez une date</div>
    <input type="date" id="date-in" value="${DAY}" min="${DAY}">

    <div class="step-label">${N()} · Choisissez un créneau</div>
    <div class="slot-grid" id="slot-grid"><p class="muted">Sélectionnez une date…</p></div>

    <div class="step-label">${N()} · Vos coordonnées</div>
    <div class="row">
      <div><input id="cust-name" placeholder="Votre nom"></div>
      <div><input id="cust-phone" type="tel" placeholder="Téléphone"></div>
    </div>

    <div class="summary-bar">
      <div class="tot">Total<b id="tot">${money(0)}</b></div>
      <button class="btn primary" id="confirm" onclick="book()">Confirmer la réservation</button>
    </div>
    <p class="center muted" style="margin-top:22px;font-size:12px">Propulsé par <a class="link" href="/">Reza</a></p>`;

  renderServices();
  if (STAFF.length) renderStaffChoice();
  document.getElementById('date-in').addEventListener('change', e => { DAY = e.target.value; TIME = null; loadSlots(); });
}

function renderStaffChoice() {
  const box = document.getElementById('staff-list');
  if (!box) return;
  const opt = (id, label, sub) => `<div class="svc ${STAFF_ID == id ? 'sel' : ''}" onclick="pickStaff('${id}')">
    <div class="check">${STAFF_ID == id ? '✓' : ''}</div>
    <div><div class="svc-name">${esc(label)}</div>${sub ? `<div class="svc-meta">${sub}</div>` : ''}</div></div>`;
  box.innerHTML = opt('any', 'Peu importe', 'Le premier coiffeur disponible')
    + STAFF.map(s => opt(String(s.id), s.name)).join('');
}
function pickStaff(id) { STAFF_ID = id; TIME = null; renderStaffChoice(); loadSlots(); }

function renderServices() {
  const box = document.getElementById('svc-list');
  if (!SERVICES.length) { box.innerHTML = '<p class="muted">Aucune prestation disponible.</p>'; return; }
  box.innerHTML = SERVICES.map(s => `
    <div class="svc ${SELECTED.has(s.id) ? 'sel' : ''}" onclick="toggleSvc(${s.id})">
      <div class="check">${SELECTED.has(s.id) ? '✓' : ''}</div>
      <div><div class="svc-name">${esc(s.name)}</div><div class="svc-meta">${s.duration_min} min</div></div>
      <div class="svc-price">${money(s.price)}</div>
    </div>`).join('');
}
function toggleSvc(id) {
  SELECTED.has(id) ? SELECTED.delete(id) : SELECTED.add(id);
  renderServices();
  document.getElementById('tot').textContent = money(total());
}

async function loadSlots() {
  const grid = document.getElementById('slot-grid');
  grid.innerHTML = '<p class="muted">Chargement des créneaux…</p>';
  const data = await fetch(`/api/public/${SLUG}/slots?day=${DAY}&staff=${STAFF_ID}`).then(r => r.json());
  SLOTS = data.slots || [];
  if (!SLOTS.length) { grid.innerHTML = '<p class="muted">Fermé ce jour-là. Choisissez une autre date.</p>'; return; }
  grid.innerHTML = SLOTS.map(s =>
    `<div class="slot ${s.taken ? 'taken' : ''} ${TIME === s.time ? 'sel' : ''}"
      ${s.taken ? '' : `onclick="pickSlot('${s.time}')"`}>${s.time}</div>`).join('');
}
function pickSlot(t) { TIME = t; loadSlots(); }

async function book() {
  const name = document.getElementById('cust-name').value.trim();
  const phone = document.getElementById('cust-phone').value.trim();
  if (!SELECTED.size) return toast('Choisissez au moins une prestation.', true);
  if (!TIME) return toast('Choisissez un créneau horaire.', true);
  if (!name || !phone) return toast('Indiquez votre nom et téléphone.', true);

  const btn = document.getElementById('confirm');
  btn.disabled = true; btn.textContent = 'Réservation…';
  try {
    const res = await fetch(`/api/public/${SLUG}/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ day: DAY, time: TIME, service_ids: [...SELECTED], name, phone, staff_id: STAFF_ID })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erreur');
    success(data);
  } catch (ex) {
    toast(ex.message, true);
    btn.disabled = false; btn.textContent = 'Confirmer la réservation';
    loadSlots();
  }
}

function success(data) {
  root.innerHTML = `
    <div class="success-box">
      <div class="big">✅</div>
      <h1>C'est réservé !</h1>
      <p class="muted">Votre rendez-vous chez <b>${esc(BIZ.name)}</b> est confirmé.</p>
      <div class="card" style="max-width:360px;margin:22px auto;text-align:left">
        <div style="display:flex;justify-content:space-between;margin-bottom:8px"><span class="muted">Date</span><b>${DAY}</b></div>
        <div style="display:flex;justify-content:space-between;margin-bottom:8px"><span class="muted">Heure</span><b>${TIME}</b></div>
        ${data.staff_name ? `<div style="display:flex;justify-content:space-between;margin-bottom:8px"><span class="muted">Coiffeur</span><b>${esc(data.staff_name)}</b></div>` : ''}
        <div style="display:flex;justify-content:space-between;margin-bottom:8px"><span class="muted">Prestation</span><b>${esc(data.service_names)}</b></div>
        <div style="display:flex;justify-content:space-between"><span class="muted">Total</span><b>${money(data.total_price)}</b></div>
      </div>
      <button class="btn primary" onclick="location.reload()">Nouvelle réservation</button>
    </div>`;
}

load();
