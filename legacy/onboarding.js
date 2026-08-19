// ---- Reza — assistant de configuration ----
const TOKEN = localStorage.getItem('reza_token');
if (!TOKEN) location.href = '/login';

const PALETTES = {
  indigo: { name: 'Indigo Nuit', desc: 'Bleu-violet, élégant', sw: ['#6c8bff', '#8b5cf6', '#22d3a5'] },
  corail: { name: 'Corail', desc: 'Rose chaleureux', sw: ['#fb7185', '#f43f5e', '#f59e0b'] },
  emeraude: { name: 'Émeraude', desc: 'Vert frais et naturel', sw: ['#34d399', '#10b981', '#818cf8'] },
  ambre: { name: 'Ambre', desc: 'Jaune-orangé lumineux', sw: ['#fbbf24', '#f59e0b', '#6c8bff'] },
  azur: { name: 'Azur', desc: 'Cyan-bleu moderne', sw: ['#22d3ee', '#0ea5e9', '#a78bfa'] },
  rose: { name: 'Rose', desc: 'Magenta vif', sw: ['#f472b6', '#db2777', '#22d3a5'] },
};
const DAYS = [['1', 'Lun'], ['2', 'Mar'], ['3', 'Mer'], ['4', 'Jeu'], ['5', 'Ven'], ['6', 'Sam'], ['7', 'Dim']];
const NB_STEPS = 4;

const state = {
  step: 0,
  dash: 'indigo',
  book: 'indigo',
  photo: '',
  days: ['1', '2', '3', '4', '5', '6'],
  staff: ['Coiffeur 1'],
  services: [
    { name: 'Coupe', price: 20, dur: 30 },
    { name: 'Coupe + Barbe', price: 30, dur: 45 },
    { name: 'Barbe', price: 12, dur: 20 },
  ],
};

async function api(path, method = 'GET', body = null) {
  const opt = { method, headers: { 'Authorization': 'Bearer ' + TOKEN } };
  if (body) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  const res = await fetch(path, opt);
  if (res.status === 401) { location.href = '/login'; throw new Error('Session'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Erreur');
  return data;
}
function toast(msg, isErr) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.className = 'toast show' + (isErr ? ' err' : '');
  setTimeout(() => t.className = 'toast', 2600);
}
function esc(s) { return (s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function applyDashTheme() {
  document.documentElement.setAttribute('data-theme', state.dash);
  document.body.setAttribute('data-theme', state.dash);
}

// ---------- Photo ----------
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
function updateWizAvatar() {
  const el = document.getElementById('wiz-avatar');
  el.innerHTML = state.photo ? `<img src="${state.photo}" alt="">` : 'S';
}
function onWizPhoto(ev) {
  const f = ev.target.files[0];
  if (f) fileToAvatar(f, url => { state.photo = url; updateWizAvatar(); });
}
function wizRemovePhoto() { state.photo = ''; updateWizAvatar(); }

// ---------- Coiffeurs ----------
function renderStaff() {
  const box = document.getElementById('staff-editor');
  box.innerHTML = state.staff.map((name, i) => `
    <div class="svc-row">
      <input class="in-name" placeholder="Nom du coiffeur" value="${esc(name)}" oninput="updStaff(${i},this.value)">
      <button class="rm" title="Supprimer" onclick="rmStaff(${i})">✕</button>
    </div>`).join('');
}
function updStaff(i, v) { state.staff[i] = v; }
function addStaff() { state.staff.push(''); renderStaff(); }
function rmStaff(i) { state.staff.splice(i, 1); renderStaff(); }

// ---------- Palettes ----------
function paletteCard(key, selected) {
  const p = PALETTES[key];
  return `<div class="palette ${selected ? 'sel' : ''}" data-key="${key}">
    <div class="swatches">${p.sw.map(c => `<span class="sw" style="background:${c}"></span>`).join('')}</div>
    <div class="pname">${p.name}</div><div class="pdesc">${p.desc}</div>
  </div>`;
}
function renderPalettes() {
  const dash = document.getElementById('dash-palettes');
  const book = document.getElementById('book-palettes');
  dash.innerHTML = Object.keys(PALETTES).map(k => paletteCard(k, state.dash === k)).join('');
  book.innerHTML = Object.keys(PALETTES).map(k => paletteCard(k, state.book === k)).join('');
  dash.querySelectorAll('.palette').forEach(el => el.onclick = () => {
    state.dash = el.dataset.key; applyDashTheme(); renderPalettes();
  });
  book.querySelectorAll('.palette').forEach(el => el.onclick = () => {
    state.book = el.dataset.key; renderPalettes();
  });
}

// ---------- Jours ----------
function renderDays() {
  const box = document.getElementById('days');
  box.innerHTML = DAYS.map(([n, lbl]) =>
    `<button type="button" class="btn sm ${state.days.includes(n) ? 'primary' : ''}" data-day="${n}">${lbl}</button>`).join('');
  box.querySelectorAll('button').forEach(b => b.onclick = () => {
    const d = b.dataset.day;
    state.days.includes(d) ? state.days = state.days.filter(x => x !== d) : state.days.push(d);
    renderDays();
  });
}

// ---------- Prestations ----------
function renderServices() {
  const box = document.getElementById('svc-editor');
  box.innerHTML = state.services.map((s, i) => `
    <div class="svc-row">
      <input class="in-name" placeholder="Nom" value="${esc(s.name)}" oninput="upd(${i},'name',this.value)">
      <input class="in-price" type="number" min="0" step="0.5" placeholder="€" value="${s.price}" oninput="upd(${i},'price',this.value)">
      <input class="in-dur" type="number" min="5" step="5" placeholder="min" value="${s.dur}" oninput="upd(${i},'dur',this.value)">
      <button class="rm" title="Supprimer" onclick="rmRow(${i})">✕</button>
    </div>`).join('');
}
function upd(i, k, v) { state.services[i][k] = (k === 'name') ? v : (parseFloat(v) || 0); }
function addRow() { state.services.push({ name: '', price: 0, dur: 30 }); renderServices(); }
function rmRow(i) { state.services.splice(i, 1); renderServices(); }

// ---------- Récap ----------
function renderRecap() {
  const open = document.getElementById('open').value;
  const close = document.getElementById('close').value;
  const slot = document.getElementById('slot').value;
  const dayLbls = DAYS.filter(([n]) => state.days.includes(n)).map(([, l]) => l).join(', ') || '—';
  const svcs = state.services.filter(s => s.name.trim());
  const rows = svcs.map(s => `<div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--line)">
      <span>${esc(s.name)} <span class="muted">· ${s.dur} min</span></span><b>${s.price} €</b></div>`).join('');
  document.getElementById('recap').innerHTML = `
    <div class="grid" style="gap:14px">
      <div class="card" style="background:var(--bg-soft)">
        <b>🎨 Thèmes</b>
        <div class="muted" style="font-size:14px;margin-top:4px">Tableau de bord : <b style="color:var(--text)">${PALETTES[state.dash].name}</b> · Réservation : <b style="color:var(--text)">${PALETTES[state.book].name}</b></div>
      </div>
      <div class="card" style="background:var(--bg-soft)">
        <b>💈 ${state.staff.filter(s => s.trim()).length} coiffeur(s)</b>
        <div class="muted" style="font-size:14px;margin-top:4px">${state.staff.filter(s => s.trim()).map(esc).join(', ') || '—'}</div>
      </div>
      <div class="card" style="background:var(--bg-soft)">
        <b>🕒 Créneaux</b>
        <div class="muted" style="font-size:14px;margin-top:4px">${open}h–${close}h · toutes les ${slot} min · ${dayLbls}</div>
      </div>
      <div class="card" style="background:var(--bg-soft)">
        <b>✂️ ${svcs.length} prestation${svcs.length > 1 ? 's' : ''}</b>
        <div style="margin-top:8px">${rows || '<span class="muted">Aucune prestation</span>'}</div>
      </div>
    </div>`;
}

// ---------- Navigation ----------
function showStep() {
  document.querySelectorAll('.wiz-step').forEach(el =>
    el.classList.toggle('active', +el.dataset.step === state.step));
  document.getElementById('dots').innerHTML =
    Array.from({ length: NB_STEPS }, (_, i) => `<span class="dot ${i <= state.step ? 'on' : ''}"></span>`).join('');
  document.getElementById('prev').style.visibility = state.step === 0 ? 'hidden' : 'visible';
  document.getElementById('next').textContent = state.step === NB_STEPS - 1 ? '🚀 Lancer ma boutique' : 'Continuer →';
  if (state.step === 3) renderRecap();
}
function go(dir) {
  if (dir === 1 && state.step === NB_STEPS - 1) return finish();
  if (dir === 1 && state.step === 2 && !state.services.some(s => s.name.trim())) {
    toast('Ajoutez au moins une prestation.', true); return;
  }
  state.step = Math.max(0, Math.min(NB_STEPS - 1, state.step + dir));
  showStep();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function finish() {
  const btn = document.getElementById('next');
  btn.disabled = true; btn.textContent = 'Création…';
  const err = document.getElementById('wiz-err'); err.textContent = '';
  try {
    await api('/api/business', 'PUT', {
      dash_theme: state.dash, book_theme: state.book, photo: state.photo,
      open_hour: +document.getElementById('open').value,
      close_hour: +document.getElementById('close').value,
      slot_minutes: +document.getElementById('slot').value,
      work_days: state.days.join(',') || '1,2,3,4,5,6',
      onboarded: 1,
    });
    // On remplace les prestations par défaut par celles saisies
    const existing = await api('/api/services');
    for (const s of existing) await api('/api/services/' + s.id, 'DELETE');
    for (const s of state.services.filter(x => x.name.trim())) {
      await api('/api/services', 'POST', { name: s.name.trim(), price: s.price, duration_min: s.dur });
    }
    // Coiffeurs
    const exStaff = await api('/api/staff');
    for (const s of exStaff) await api('/api/staff/' + s.id, 'DELETE');
    for (const nm of state.staff.filter(x => x.trim())) {
      await api('/api/staff', 'POST', { name: nm.trim() });
    }
    localStorage.setItem('reza_theme', state.dash);
    toast('Boutique prête ! 🎉');
    setTimeout(() => location.href = '/dashboard', 600);
  } catch (ex) {
    err.textContent = ex.message;
    btn.disabled = false; btn.textContent = '🚀 Lancer ma boutique';
  }
}

// ---------- Init ----------
(async function init() {
  try {
    const me = await api('/api/me');
    if (!me.business.email_verified) { location.href = '/verify'; return; }
    document.getElementById('wiz-title').textContent = me.business.name;
    // pré-remplit avec les valeurs existantes du compte
    state.dash = me.business.dash_theme || 'indigo';
    state.book = me.business.book_theme || 'indigo';
    state.photo = me.business.photo || '';
    state.days = String(me.business.work_days || '1,2,3,4,5,6').split(',');
    document.getElementById('open').value = me.business.open_hour;
    document.getElementById('close').value = me.business.close_hour;
    document.getElementById('slot').value = me.business.slot_minutes;
    const svcs = await api('/api/services');
    if (svcs.length) state.services = svcs.map(s => ({ name: s.name, price: s.price, dur: s.duration_min }));
    const stf = await api('/api/staff');
    if (stf.length) state.staff = stf.map(s => s.name);
  } catch (e) { /* garde les valeurs par défaut */ }
  applyDashTheme();
  updateWizAvatar();
  renderPalettes();
  renderDays();
  renderStaff();
  renderServices();
  showStep();
})();
