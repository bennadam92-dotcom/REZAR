// ---- Reza — vérification email ----
const TOKEN = localStorage.getItem('reza_token');
if (!TOKEN) location.href = '/login';

async function api(path, method = 'GET', body = null) {
  const opt = { method, headers: { 'Authorization': 'Bearer ' + TOKEN } };
  if (body) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  const res = await fetch(path, opt);
  if (res.status === 401) { logout(); throw new Error('Session'); }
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
function showDevCode(code) {
  if (!code) return;
  document.getElementById('demo-banner').classList.remove('hidden');
  document.getElementById('demo-code').textContent = code;
  document.getElementById('code').value = code;   // pré-rempli pour faciliter la démo
}

async function submitCode() {
  const err = document.getElementById('err'); err.textContent = '';
  const code = document.getElementById('code').value.trim();
  if (code.length !== 6) { err.textContent = 'Entrez les 6 chiffres.'; return; }
  try {
    await api('/api/verify', 'POST', { code });
    toast('Compte vérifié ✓ Email de confirmation envoyé');
    setTimeout(() => location.href = '/onboarding', 700);
  } catch (ex) { err.textContent = ex.message; }
}

async function resend() {
  try {
    const r = await api('/api/verify/resend', 'POST');
    toast('Nouveau code envoyé');
    if (r.dev_code) showDevCode(r.dev_code);
  } catch (ex) { toast(ex.message, true); }
}

// init
(async function () {
  try {
    const s = await api('/api/verify/status');
    if (s.verified) { location.href = '/onboarding'; return; }
    document.getElementById('email').textContent = s.email;
    if (!s.email_live && s.dev_code) showDevCode(s.dev_code);
  } catch (e) { /* ignore */ }
})();

// Entrée = valider
document.getElementById('code').addEventListener('keydown', e => { if (e.key === 'Enter') submitCode(); });
