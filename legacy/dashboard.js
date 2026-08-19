// ---- Reza dashboard ----
const TOKEN = localStorage.getItem('reza_token');
if (!TOKEN) location.href = '/login';

// applique le thème mémorisé immédiatement (évite le flash de couleur)
function applyTheme(t) {
  document.documentElement.setAttribute('data-theme', t || 'indigo');
  document.body.setAttribute('data-theme', t || 'indigo');
}
applyTheme(localStorage.getItem('reza_theme'));

let BIZ = null, PLAN = null, PHOTO = '', BG = '', SET_DASH = 'indigo', SET_BOOK = 'indigo';
const DAYS = [['1','Lun'],['2','Mar'],['3','Mer'],['4','Jeu'],['5','Ven'],['6','Sam'],['7','Dim']];
const PALETTES = {
  indigo: { name: 'Indigo Nuit', sw: ['#6c8bff', '#8b5cf6', '#22d3a5'] },
  corail: { name: 'Corail', sw: ['#fb7185', '#f43f5e', '#f59e0b'] },
  emeraude: { name: 'Émeraude', sw: ['#34d399', '#10b981', '#818cf8'] },
  ambre: { name: 'Ambre', sw: ['#fbbf24', '#f59e0b', '#6c8bff'] },
  azur: { name: 'Azur', sw: ['#22d3ee', '#0ea5e9', '#a78bfa'] },
  rose: { name: 'Rose', sw: ['#f472b6', '#db2777', '#22d3a5'] },
};

async function api(path, method = 'GET', body = null) {
  const opt = { method, headers: { 'Authorization': 'Bearer ' + TOKEN } };
  if (body) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  const res = await fetch(path, opt);
  if (res.status === 401) { logout(); throw new Error('Session expirée'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Erreur');
  return data;
}
function logout() { localStorage.removeItem('reza_token'); location.href = '/login'; }
function toast(msg, isErr) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.className = 'toast show' + (isErr ? ' err' : '');
  setTimeout(() => t.className = 'toast', 2600);
}
function money(v) { return `${(+v).toFixed(v % 1 ? 2 : 0)} ${BIZ ? BIZ.currency : ''}`; }
function esc(s) { return (s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

function showView(v) {
  ['overview', 'appointments', 'services', 'settings'].forEach(x => {
    document.getElementById('view-' + x).classList.toggle('hidden', x !== v);
  });
  document.querySelectorAll('.side nav a[data-view]').forEach(a =>
    a.classList.toggle('active', a.dataset.view === v));
  if (v === 'appointments') loadAppointments();
  if (v === 'services') loadServices();
  if (v === 'settings') { fillSettings(); loadStaff(); }
}

// ---------- Overview ----------
async function loadOverview() {
  const me = await api('/api/me');
  if (!me.business.email_verified) { location.href = '/verify'; return; }
  BIZ = me.business; PLAN = me.plan;
  applyTheme(BIZ.dash_theme); localStorage.setItem('reza_theme', BIZ.dash_theme || 'indigo');
  const url = location.origin + '/b/' + BIZ.slug;
  document.getElementById('hello').textContent = 'Bonjour, ' + BIZ.name + ' 👋';
  const trial = me.trial || { active: false };
  const badge = document.getElementById('plan-badge');
  const subscribed = (me.billing || {}).subscribed;
  if (subscribed) {
    badge.textContent = 'Formule ' + (PLAN ? PLAN.name : 'Solo');
    document.getElementById('plan-line').textContent = 'Connecté en tant que ' + BIZ.email;
  } else if (trial.active) {
    badge.textContent = '⏳ Essai gratuit · ' + trial.days_left + ' j restant' + (trial.days_left > 1 ? 's' : '');
    document.getElementById('plan-line').textContent = BIZ.email + ' · Essai jusqu\'au ' + trial.ends;
  } else {
    badge.textContent = 'Formule ' + (PLAN ? PLAN.name : 'Solo');
    document.getElementById('plan-line').textContent = 'Connecté en tant que ' + BIZ.email;
  }
  document.getElementById('share-url').textContent = url;
  document.getElementById('open-page').href = url;
  document.getElementById('public-link').href = url;

  renderBilling(me.billing || {});

  const s = me.stats;
  document.getElementById('s-today').textContent = s.booked_today;
  document.getElementById('s-upcoming').textContent = s.upcoming;
  document.getElementById('s-revenue').textContent = money(s.revenue_upcoming);
  const limit = s.month_limit > 9999 ? '∞' : s.month_limit;
  document.getElementById('s-month').innerHTML = `${s.month_usage} <small>/ ${limit}</small>`;

  const appts = await api('/api/appointments');
  const upcoming = appts.filter(a => a.status === 'booked').slice(0, 6);
  const box = document.getElementById('next-appts');
  if (!upcoming.length) { box.innerHTML = '<p class="muted">Aucun rendez-vous pour le moment.</p>'; return; }
  box.innerHTML = renderTable(upcoming, false);
}

function renderTable(rows, withActions = true) {
  let h = '<table class="tbl"><thead><tr><th>Date</th><th>Heure</th><th>Coiffeur</th><th>Client</th><th>Prestation</th><th>Total</th><th>Statut</th>';
  if (withActions) h += '<th></th>';
  h += '</tr></thead><tbody>';
  for (const a of rows) {
    h += `<tr>
      <td>${a.day}</td><td><b>${a.time}</b></td>
      <td>${esc(a.staff_name) || '<span class="muted">—</span>'}</td>
      <td>${esc(a.customer_name)}<br><span class="muted" style="font-size:12px">${esc(a.customer_phone)}</span></td>
      <td>${esc(a.service_names)}</td>
      <td>${money(a.total_price)}</td>
      <td><span class="pill ${a.status}">${a.status === 'booked' ? 'Confirmé' : 'Annulé'}</span></td>`;
    if (withActions) {
      h += `<td>${a.status === 'booked'
        ? `<button class="btn sm danger" onclick="cancelAppt(${a.id})">Annuler</button>` : ''}</td>`;
    }
    h += '</tr>';
  }
  return h + '</tbody></table>';
}

// ---------- Appointments ----------
async function loadAppointments() {
  const d = document.getElementById('appt-date').value;
  const rows = await api('/api/appointments' + (d ? '?day=' + d : ''));
  const box = document.getElementById('appt-table');
  box.innerHTML = rows.length ? renderTable(rows, true)
    : '<p class="muted">Aucun rendez-vous' + (d ? ' pour cette date.' : '.') + '</p>';
}
async function cancelAppt(id) {
  if (!confirm('Annuler ce rendez-vous ?')) return;
  await api('/api/appointments/' + id + '/cancel', 'POST');
  toast('Rendez-vous annulé');
  loadAppointments(); loadOverview();
}

// --- Ajout manuel de RDV / blocage de créneau ---
function toggleAddAppt() {
  const card = document.getElementById('add-appt-card');
  const show = card.classList.contains('hidden');
  card.classList.toggle('hidden', !show);
  if (show) {
    document.getElementById('aa-date').value =
      document.getElementById('appt-date').value || new Date().toISOString().slice(0, 10);
    renderAddServices();
    renderAddStaff();
    loadAddSlots();
  }
}
async function renderAddStaff() {
  const sel = document.getElementById('aa-staff');
  const rows = await api('/api/staff');
  const active = rows.filter(s => s.active);
  sel.innerHTML = '<option value="any">Peu importe</option>' +
    active.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
}
function toggleBlockMode() {
  const block = document.getElementById('aa-block').checked;
  document.getElementById('aa-client-fields').classList.toggle('hidden', block);
  document.getElementById('aa-note-field').classList.toggle('hidden', !block);
}
async function renderAddServices() {
  const rows = await api('/api/services');
  document.getElementById('aa-services').innerHTML = rows.filter(s => s.active).map(s =>
    `<label class="btn sm" style="cursor:pointer;gap:6px">
      <input type="checkbox" value="${s.id}" class="aa-svc" style="width:auto"> ${esc(s.name)} · ${money(s.price)}
    </label>`).join('') || '<span class="muted">Aucune prestation.</span>';
}
async function loadAddSlots() {
  const day = document.getElementById('aa-date').value;
  const staff = document.getElementById('aa-staff').value || 'any';
  const sel = document.getElementById('aa-slot');
  sel.innerHTML = '<option value="">Chargement…</option>';
  const data = await fetch(`/api/public/${BIZ.slug}/slots?day=${day}&staff=${staff}`).then(r => r.json());
  const free = (data.slots || []).filter(s => !s.taken);
  sel.innerHTML = free.length
    ? free.map(s => `<option value="${s.time}">${s.time}</option>`).join('')
    : '<option value="">Aucun créneau libre ce jour</option>';
}
async function submitAppt() {
  const err = document.getElementById('aa-err'); err.textContent = '';
  const day = document.getElementById('aa-date').value;
  const time = document.getElementById('aa-slot').value;
  if (!time) { err.textContent = 'Choisissez un créneau libre.'; return; }
  const block = document.getElementById('aa-block').checked;
  const body = { day, time, block, staff_id: document.getElementById('aa-staff').value || 'any' };
  if (block) {
    body.note = document.getElementById('aa-note').value;
  } else {
    body.name = document.getElementById('aa-name').value.trim();
    body.phone = document.getElementById('aa-phone').value.trim();
    body.service_ids = [...document.querySelectorAll('.aa-svc:checked')].map(c => +c.value);
    if (!body.name) { err.textContent = 'Nom du client requis.'; return; }
  }
  try {
    await api('/api/appointments', 'POST', body);
    toast(block ? 'Créneau bloqué' : 'Rendez-vous ajouté');
    document.getElementById('aa-name').value = '';
    document.getElementById('aa-phone').value = '';
    document.getElementById('add-appt-card').classList.add('hidden');
    loadAppointments(); loadOverview();
  } catch (ex) { err.textContent = ex.message; }
}

async function exportCsv() {
  try {
    const res = await fetch('/api/appointments/export', { headers: { 'Authorization': 'Bearer ' + TOKEN } });
    if (!res.ok) throw new Error('Erreur export');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'rendezvous.csv'; a.click();
    URL.revokeObjectURL(url);
    toast('Export CSV téléchargé');
  } catch (ex) { toast(ex.message, true); }
}

// ---------- Services ----------
async function loadServices() {
  const rows = await api('/api/services');
  const box = document.getElementById('svc-list');
  if (!rows.length) { box.innerHTML = '<p class="muted">Aucune prestation. Ajoutez-en une ci-dessus.</p>'; return; }
  let h = '<table class="tbl"><thead><tr><th>Prestation</th><th>Prix</th><th>Durée</th><th>Visible</th><th></th></tr></thead><tbody>';
  for (const s of rows) {
    h += `<tr>
      <td><b>${esc(s.name)}</b></td>
      <td>${money(s.price)}</td>
      <td>${s.duration_min} min</td>
      <td><label style="cursor:pointer"><input type="checkbox" style="width:auto" ${s.active ? 'checked' : ''}
           onchange="toggleService(${s.id}, this.checked)"></label></td>
      <td><button class="btn sm danger" onclick="delService(${s.id})">Supprimer</button></td>
    </tr>`;
  }
  box.innerHTML = h + '</tbody></table>';
}
async function addService() {
  const err = document.getElementById('ns-err'); err.textContent = '';
  const name = document.getElementById('ns-name').value.trim();
  if (!name) { err.textContent = 'Le nom est requis.'; return; }
  try {
    await api('/api/services', 'POST', {
      name, price: document.getElementById('ns-price').value || 0,
      duration_min: document.getElementById('ns-dur').value || 30
    });
    document.getElementById('ns-name').value = '';
    document.getElementById('ns-price').value = '';
    toast('Prestation ajoutée'); loadServices();
  } catch (ex) { err.textContent = ex.message; }
}
async function toggleService(id, active) { await api('/api/services/' + id, 'PUT', { active }); toast('Mis à jour'); }
async function delService(id) {
  if (!confirm('Supprimer cette prestation ?')) return;
  await api('/api/services/' + id, 'DELETE'); toast('Supprimée'); loadServices();
}

// ---------- Settings ----------
// redimensionne une image (fichier) en avatar carré 256px -> data URL JPEG
function fileToAvatar(file, cb) {
  const reader = new FileReader();
  reader.onload = e => {
    const img = new Image();
    img.onload = () => {
      const size = 256, cv = document.createElement('canvas');
      cv.width = size; cv.height = size;
      const ctx = cv.getContext('2d');
      const scale = Math.max(size / img.width, size / img.height);
      const w = img.width * scale, h = img.height * scale;
      ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
      cb(cv.toDataURL('image/jpeg', 0.85));
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}
function updateAvatarPreview() {
  const el = document.getElementById('set-avatar');
  if (!el) return;
  el.innerHTML = PHOTO ? `<img src="${PHOTO}" alt="">` : esc((BIZ.name || 'S').slice(0, 1).toUpperCase());
}
function onPhotoPick(ev) {
  const f = ev.target.files[0];
  if (!f) return;
  fileToAvatar(f, url => { PHOTO = url; updateAvatarPreview(); });
}
function removePhoto() { PHOTO = ''; updateAvatarPreview(); }

// image de fond : redimensionne en paysage (max 1280px de large) -> data URL JPEG
function fileToBg(file, cb) {
  const reader = new FileReader();
  reader.onload = e => {
    const img = new Image();
    img.onload = () => {
      const maxW = 1280, scale = Math.min(1, maxW / img.width);
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.width * scale);
      cv.height = Math.round(img.height * scale);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      cb(cv.toDataURL('image/jpeg', 0.8));
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}
function updateBgPreview() {
  const el = document.getElementById('set-bg-preview');
  if (el) el.style.backgroundImage = BG ? `url("${BG}")` : 'none';
}
function onBgPick(ev) {
  const f = ev.target.files[0];
  if (!f) return;
  fileToBg(f, url => { BG = url; updateBgPreview(); });
}
function removeBg() { BG = ''; updateBgPreview(); }

function fillSettings() {
  PHOTO = BIZ.photo || '';
  BG = BIZ.book_bg || '';
  updateAvatarPreview();
  updateBgPreview();
  document.getElementById('set-name').value = BIZ.name;
  document.getElementById('set-phone').value = BIZ.phone || '';
  document.getElementById('set-currency').value = BIZ.currency;
  document.getElementById('set-address').value = BIZ.address || '';
  document.getElementById('set-open').value = BIZ.open_hour;
  document.getElementById('set-close').value = BIZ.close_hour;
  document.getElementById('set-slot').value = BIZ.slot_minutes;
  SET_DASH = BIZ.dash_theme || 'indigo';
  SET_BOOK = BIZ.book_theme || 'indigo';
  renderThemePalettes();
  const active = String(BIZ.work_days).split(',');
  const picker = document.getElementById('days-picker');
  picker.innerHTML = DAYS.map(([n, lbl]) =>
    `<button type="button" class="btn sm ${active.includes(n) ? 'primary' : ''}" data-day="${n}"
      onclick="this.classList.toggle('primary')">${lbl}</button>`).join('');
}
// ---------- Palette de couleurs ----------
function paletteCard(key, selected) {
  const p = PALETTES[key];
  return `<div class="palette ${selected ? 'sel' : ''}" data-key="${key}">
    <div class="swatches">${p.sw.map(c => `<span class="sw" style="background:${c}"></span>`).join('')}</div>
    <div class="pname">${p.name}</div>
  </div>`;
}
function renderThemePalettes() {
  const dash = document.getElementById('set-dash-palettes');
  const book = document.getElementById('set-book-palettes');
  dash.innerHTML = Object.keys(PALETTES).map(k => paletteCard(k, SET_DASH === k)).join('');
  book.innerHTML = Object.keys(PALETTES).map(k => paletteCard(k, SET_BOOK === k)).join('');
  dash.querySelectorAll('.palette').forEach(el => el.onclick = () => {
    SET_DASH = el.dataset.key; applyTheme(SET_DASH); renderThemePalettes();  // aperçu live
  });
  book.querySelectorAll('.palette').forEach(el => el.onclick = () => {
    SET_BOOK = el.dataset.key; renderThemePalettes();
  });
}

// ---------- Coiffeurs ----------
async function loadStaff() {
  const box = document.getElementById('staff-list');
  const rows = await api('/api/staff');
  if (!rows.length) { box.innerHTML = '<p class="muted">Aucun coiffeur. Ajoutez-en un ci-dessus.</p>'; return; }
  box.innerHTML = '<table class="tbl"><tbody>' + rows.map(s => `
    <tr><td>💈 <b>${esc(s.name)}</b></td>
    <td style="text-align:right"><button class="btn sm danger" onclick="delStaff(${s.id})">Supprimer</button></td></tr>`).join('')
    + '</tbody></table>';
}
async function addStaff() {
  const err = document.getElementById('staff-err'); err.textContent = '';
  const inp = document.getElementById('new-staff-name');
  const name = inp.value.trim();
  if (!name) { err.textContent = 'Nom requis.'; return; }
  try {
    await api('/api/staff', 'POST', { name });
    inp.value = ''; toast('Coiffeur ajouté'); loadStaff();
  } catch (ex) { err.textContent = ex.message; }
}
async function delStaff(id) {
  if (!confirm('Supprimer ce coiffeur ? Ses rendez-vous existants sont conservés.')) return;
  await api('/api/staff/' + id, 'DELETE'); toast('Coiffeur supprimé'); loadStaff();
}

async function saveSettings() {
  const days = [...document.querySelectorAll('#days-picker button.primary')].map(b => b.dataset.day).join(',');
  try {
    const updated = await api('/api/business', 'PUT', {
      name: document.getElementById('set-name').value,
      phone: document.getElementById('set-phone').value,
      currency: document.getElementById('set-currency').value || '€',
      address: document.getElementById('set-address').value,
      open_hour: +document.getElementById('set-open').value,
      close_hour: +document.getElementById('set-close').value,
      slot_minutes: +document.getElementById('set-slot').value,
      work_days: days || '1,2,3,4,5,6',
      dash_theme: SET_DASH,
      book_theme: SET_BOOK,
      photo: PHOTO,
      book_bg: BG
    });
    BIZ = updated;
    applyTheme(BIZ.dash_theme); localStorage.setItem('reza_theme', BIZ.dash_theme || 'indigo');
    document.getElementById('set-ok').textContent = '✓ Enregistré';
    toast('Paramètres enregistrés');
    setTimeout(() => document.getElementById('set-ok').textContent = '', 2500);
  } catch (ex) { toast(ex.message, true); }
}

// ---------- Abonnement / Stripe ----------
function planButtons(b) {
  const cur = b.currency || '€';
  return Object.entries(b.plans || {}).map(([key, p]) =>
    `<button class="btn ${key === 'salon' ? 'primary' : ''}" onclick="startCheckout('${key}',this)">
      S'abonner ${p.name} — ${p.price} ${cur}/mois</button>`).join(' ');
}
function renderBilling(b) {
  const box = document.getElementById('billing-card');
  if (!box) return;
  const cur = b.currency || '€';
  const modeNote = b.live_mode ? '' :
    ' <span class="muted" style="font-size:12px">(mode démo — aucune vraie carte)</span>';
  let html = '';
  if (b.subscribed) {
    const refund = b.refundable
      ? `<div style="margin-top:14px;border-top:1px solid var(--line);padding-top:12px">
          <button class="btn sm danger" onclick="doRefund(this)">Se faire rembourser (${b.refund_days_left} j restant${b.refund_days_left > 1 ? 's' : ''})</button>
          <span class="muted" style="font-size:12px;margin-left:8px">Remboursement intégral sous 14 jours, sans condition.</span></div>`
      : '';
    html = `<div class="card" style="border-color:#1f5f4a;background:rgba(34,211,165,.06);margin-bottom:22px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap">
        <div><b>✓ Abonnement ${b.plan_name} actif</b>${modeNote}
          <div class="muted" style="font-size:14px">Votre page reste en ligne. Merci !</div></div>
        <span class="pill booked">${b.plan_name} · ${b.price} ${cur}/mois</span>
      </div>${refund}</div>`;
  } else if (b.locked) {
    html = `<div class="card" style="border-color:#5a2730;background:rgba(255,93,108,.07);margin-bottom:22px">
      <div><b>⚠️ Votre essai gratuit est terminé</b>${modeNote}
        <div class="muted" style="font-size:14px;margin-bottom:12px">Choisissez une formule pour réactiver votre page et votre tableau de bord.</div>
        <div style="display:flex;gap:10px;flex-wrap:wrap">${planButtons(b)}</div></div></div>`;
  } else {
    html = `<div class="card" style="margin-bottom:22px">
      <b>Essai gratuit en cours · ${b.trial_days_left} j restant${b.trial_days_left > 1 ? 's' : ''}</b>${modeNote}
      <div class="muted" style="font-size:14px;margin-bottom:12px">Choisissez votre formule dès maintenant pour ne pas être interrompu.</div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">${planButtons(b)}</div></div>`;
  }
  box.innerHTML = html;
}

async function doRefund(btn) {
  if (!confirm('Demander le remboursement intégral et annuler votre abonnement ?\n\nVous gardez l\'accès jusqu\'à la fin de votre période d\'essai.')) return;
  btn.disabled = true; btn.textContent = 'Traitement…';
  try {
    await api('/api/billing/refund', 'POST');
    toast('Remboursement effectué. Abonnement annulé.');
    loadOverview();
  } catch (ex) { toast(ex.message, true); btn.disabled = false; btn.textContent = 'Réessayer'; }
}

async function startCheckout(plan, btn) {
  if (btn) { btn.disabled = true; btn.textContent = 'Redirection…'; }
  try {
    const res = await api('/api/billing/checkout', 'POST', { plan });
    if (res.url) { location.href = res.url; return; }          // vrai Stripe
    if (res.demo) {                                            // mode démo
      if (confirm('MODE DÉMO — aucune vraie carte n\'est débitée.\n\nSimuler un paiement réussi de la formule ' + plan + ' ?')) {
        await api('/api/billing/demo-complete', 'POST', { plan });
        toast('Abonnement activé ✓');
        loadOverview();
        return;
      }
    }
  } catch (ex) { toast(ex.message, true); }
  if (btn) { btn.disabled = false; btn.textContent = 'Réessayer'; }
}

function copyLink() {
  navigator.clipboard.writeText(document.getElementById('share-url').textContent)
    .then(() => toast('Lien copié !'));
}

// init
loadOverview().catch(ex => toast(ex.message, true));
document.getElementById('appt-date').value = new Date().toISOString().slice(0, 10);
(async function () {
  const params = new URLSearchParams(location.search);
  if (params.get('paid') === '1') {
    const sid = params.get('session_id');
    history.replaceState({}, '', '/dashboard');
    try {
      if (sid) await api('/api/billing/confirm', 'POST', { session_id: sid });
      toast('Paiement confirmé — merci ! 🎉');
      loadOverview();
    } catch (ex) { toast('Paiement reçu, activation en cours…'); }
  } else if (params.get('canceled') === '1') {
    history.replaceState({}, '', '/dashboard');
    toast('Paiement annulé.', true);
  }
})();
