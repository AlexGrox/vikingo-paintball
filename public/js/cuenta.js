/* ==========================================================================
   Cuenta de jugador (opcional): con Google o con correo y contraseña (Firebase, ver fb.js).
   - Con cuenta se guardan las batallas y los puntajes en la planilla del dueño (hojas «Batallas» y
     «Jugadores», ver tools/voucher-apps-script.gs), con alias único, jerarquía y soldado 3D. Sin cuenta se
     juega igual (no suma puntos).
   - El registro es el mismo Apps Script del voucher y la tienda (site.voucherUrl): «login_fb» comprueba la
     cuenta de Firebase y da una sesión de 6 horas (cuando vence se renueva sola, sin volver a entrar);
     «batalla_inicio» da un permiso por partida y «batalla_fin» la anota y devuelve los puntos y los totales.
   - «Mi perfil» (perfil.js): «perfil» trae el alias, el soldado 3D, la jerarquía y los totales;
     «perfil_guardar» los guarda. El alias se reserva primero en Firebase (único) y después se anota.
   - Registrarse = entrar + elegir alias + aceptar la política de privacidad (y, si quiere, las promociones).
   - Registro de partidas (con o sin cuenta): «partida_inicio» agrega la fila «En juego» en la hoja «Partidas en
     solitario» o «Partidas con amigos» y «partida_fin» la completa (matchStart / matchEnd).
   - En el navegador quedan la sesión del registro (nombre, e-mail, alias y el número de sesión, unas horas),
     la de Firebase y el perfil (alias y soldado, para vestir el arma y los guantes del juego sin esperar al
     registro) hasta «Usar otra cuenta».
   ========================================================================== */
import { store } from './store.js';
import { el } from './ui.js';
import { insigniaSvg } from './insignias.js';
import { trackEvent } from './analytics.js';
import { fbAuth, aliasKey, aliasProblem, aliasOwner, claimAlias, releaseAlias, TEST_API } from './fb.js';

const SESS_KEY = 'vp_cuenta';
const PROFILE_KEY = 'vp_perfil';
const FB_KEY = 'vp_fb'; // hay una cuenta de Firebase abierta en este navegador (para renovar la sesión sin pedir nada)
const SESS_MS = 6 * 3600000 - 60000; // la sesión del registro dura 6 horas
// navegadores dentro de apps (Instagram, Facebook, TikTok…): Google no permite entrar desde ahí
const IN_APP = /Instagram|FBAN|FBAV|FB_IAB|Line\/|; wv\)|TikTok|musical_ly|Snapchat|Twitter/i.test(navigator.userAgent);
const MAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const url = () => TEST_API || String(store.content.site?.voucherUrl || '').trim();

async function api(action, data = {}) {
  if (!url()) throw new Error('El registro de partidas no está disponible.');
  // text/plain evita la comprobación previa (CORS) que Apps Script no responde
  const res = await fetch(url(), { method: 'POST', body: JSON.stringify({ action, ...data }), redirect: 'follow' })
    .catch(() => { throw new Error('No se pudo conectar. Probá de nuevo en unos minutos.'); });
  const json = await res.json().catch(() => null);
  if (!json) throw new Error('No se pudo conectar. Probá de nuevo en unos segundos.');
  return json;
}

/* ---------- sesión guardada en este navegador ---------- */
/** La sesión del registro { sid, email, name, uid, alias, at } si sigue vigente, o null */
export function getAccount() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(SESS_KEY)); } catch { /* sin almacenamiento */ }
  if (!s || !s.sid || Date.now() - s.at > SESS_MS) return null;
  return s;
}
function setAccount(s) {
  try { s ? localStorage.setItem(SESS_KEY, JSON.stringify(s)) : localStorage.removeItem(SESS_KEY); } catch { /* modo privado */ }
}
const hasFb = () => { try { return localStorage.getItem(FB_KEY) === '1'; } catch { return false; } };
const setFb = (on) => { try { on ? localStorage.setItem(FB_KEY, '1') : localStorage.removeItem(FB_KEY); } catch { /* modo privado */ } };

/** Pide la sesión del registro con la cuenta de Firebase abierta. Lanza el error para mostrar (e.verify: falta confirmar el correo). */
async function sessionFrom(user, refresh = false) {
  const r = await api('login_fb', { idToken: await user.getIdToken(refresh) });
  if (!r.ok) {
    const e = new Error(r.error || 'No se pudo entrar.');
    e.verify = !!r.verify;
    throw e;
  }
  const prev = getProfile();
  if (prev && prev.email !== r.email) setProfile(null); // otra cuenta: el perfil guardado era de otro
  setAccount({ sid: r.sid, email: r.email, name: r.name, uid: r.uid, alias: r.alias || '', at: Date.now() });
  setFb(true);
  return getAccount();
}

/** La sesión del registro; si venció y la cuenta de Firebase sigue abierta, la renueva sola. null si no hay cuenta. */
export async function ensureSession() {
  const acc = getAccount();
  if (acc) return acc;
  if (!hasFb()) return null;
  try {
    const { auth } = await fbAuth();
    const user = auth.currentUser;
    if (!user) { setFb(false); return null; }
    if (!user.emailVerified) await user.reload().catch(() => {});
    if (!user.emailVerified) return null;
    return await sessionFrom(user, true);
  } catch (e) {
    console.warn('Sesión no disponible:', e.message);
    return null;
  }
}

/** Salir: cierra la cuenta y olvida la sesión y el perfil guardados en este navegador */
export function logout() {
  setAccount(null);
  setProfile(null);
  setFb(false);
  fbAuth().then(({ auth, A }) => A.signOut(auth)).catch(() => {});
  trackEvent('cuenta_salir');
}

/* ---------- jerarquías (las mismas que calcula el registro: CONFIG.JERARQUIAS del Apps Script) ---------- */
// jerarquías del Ejército Argentino (tropa y suboficiales); las mismas en el Apps Script (CONFIG.JERARQUIAS).
// code: lo que se guarda en la sala en línea (reglas de Firebase) y elige la insignia (insignias.js)
export const RANKS = [
  { from: 0, code: 'AP', name: 'Aspirante' },
  { from: 1000, code: 'VSEC', name: 'Soldado en comisión' },
  { from: 3000, code: 'VS', name: 'Soldado de segunda' },
  { from: 6000, code: 'VP', name: 'Soldado de primera' },
  { from: 10000, code: 'CB', name: 'Cabo' },
  { from: 16000, code: 'CI', name: 'Cabo primero' },
  { from: 25000, code: 'SG', name: 'Sargento' },
  { from: 38000, code: 'SI', name: 'Sargento primero' },
  { from: 55000, code: 'SA', name: 'Sargento ayudante' },
  { from: 80000, code: 'SP', name: 'Suboficial principal' },
  { from: 120000, code: 'SM', name: 'Suboficial mayor' },
];
/** La jerarquía por su código o su nombre (o la primera, si no se conoce) */
export function rankFind(key) {
  return RANKS.find((r) => r.code === key || r.name === key) || RANKS[0];
}
/** La insignia de una jerarquía (código, nombre o la jerarquía misma) para poner en la página */
export function rankIcon(rank) {
  const r = typeof rank === 'object' && rank ? rank : rankFind(rank);
  return el('span.rank-ins', { title: r.name, 'aria-label': r.name, role: 'img', html: insigniaSvg(r.code) });
}
/** Jerarquía según los puntos: { from, name, icon, next } (next: la siguiente, o null) */
export function rankOf(points) {
  let i = 0;
  RANKS.forEach((r, k) => { if ((Number(points) || 0) >= r.from) i = k; });
  return { ...RANKS[i], next: RANKS[i + 1] || null };
}

/* ---------- perfil (alias y soldado 3D) ---------- */
/** El último perfil que se vio en este navegador: { email, name, apodo, avatar, registrado, jerarquia, totales } o null */
export function getProfile() {
  try { return JSON.parse(localStorage.getItem(PROFILE_KEY)) || null; } catch { return null; }
}
function setProfile(p) {
  try { p ? localStorage.setItem(PROFILE_KEY, JSON.stringify(p)) : localStorage.removeItem(PROFILE_KEY); } catch { /* modo privado */ }
  window.dispatchEvent(new CustomEvent('vp-perfil', { detail: p }));
}
/** Trae el perfil del registro (con sesión). partidas: también «Mis partidas» (las últimas 20).
 *  Devuelve el perfil o lanza un error con el mensaje para mostrar. */
export async function loadProfile({ partidas = false } = {}) {
  let acc = await ensureSession();
  if (!acc) throw new Error('Entrá con tu cuenta.');
  let r = await api('perfil', { sid: acc.sid, partidas });
  if (!r.ok && r.relogin) {
    setAccount(null); // la sesión del registro venció antes de tiempo: se pide otra
    acc = await ensureSession();
    if (acc) r = await api('perfil', { sid: acc.sid, partidas });
  }
  if (!r.ok) throw new Error(r.error || 'No se pudo cargar tu perfil.');
  const prev = getProfile();
  const p = { email: r.email, name: r.name || acc.name, apodo: r.apodo || '', avatar: r.avatar || null, registrado: !!r.registrado,
    jerarquia: r.jerarquia || '', totales: r.totales || null,
    partidas: r.partidas || (prev && prev.email === r.email ? prev.partidas : null) || null };
  setProfile(p);
  return p;
}

/** Guarda alias y soldado. registro: completa el registro (promos: si acepta recibir promociones).
 *  El alias nuevo se reserva primero en Firebase. Devuelve el perfil actualizado o lanza un error. */
export async function saveProfile({ apodo, avatar, registro = false, promos = false }) {
  const acc = await ensureSession();
  if (!acc) throw new Error('Tu sesión venció. Volvé a entrar.');
  apodo = String(apodo || '').trim();
  const bad = aliasProblem(apodo);
  if (bad) throw new Error(bad);
  const prev = getProfile();
  const mine = prev && prev.email === acc.email ? prev : null;
  const key = aliasKey(apodo), oldKey = mine && mine.apodo ? aliasKey(mine.apodo) : '';
  const { auth } = await fbAuth();
  const user = auth.currentUser;
  if (!user) throw new Error('Tu sesión venció. Volvé a entrar.');
  if (key !== oldKey || registro) {
    const owner = await aliasOwner(key);
    if (owner && owner !== user.uid) throw new Error('Ese alias ya lo tiene otro jugador.');
    if (!owner && !(await claimAlias(key, user))) throw new Error('Ese alias ya lo tiene otro jugador.');
  }
  const r = await api('perfil_guardar', { sid: acc.sid, apodo, avatar, registro, promos });
  if (!r.ok) {
    if (r.relogin) setAccount(null);
    throw new Error(r.error || 'No se pudo guardar.');
  }
  if (oldKey && oldKey !== key) releaseAlias(oldKey, user); // el alias anterior queda libre para otro
  const p = { ...(mine || { email: acc.email, name: acc.name, totales: null }), apodo: r.apodo, avatar: r.avatar,
    registrado: !!r.registrado || !!mine?.registrado };
  setProfile(p);
  setAccount({ ...acc, alias: r.apodo });
  trackEvent(registro ? 'cuenta_registro' : 'perfil_guardar');
  return p;
}
/** Nombre para mostrar: el alias, o el nombre de la cuenta */
export const displayName = (acc = getAccount(), p = getProfile()) =>
  (p && acc && p.email === acc.email && p.apodo) || acc?.alias || acc?.name || acc?.email || '';

/** ¿El alias del perfil es suyo en Firebase? Si está libre (cuentas de antes), lo reserva sin preguntar. */
async function aliasIsMine(apodo) {
  if (!apodo || aliasProblem(apodo)) return false;
  const { auth } = await fbAuth();
  const user = auth.currentUser;
  if (!user) return false;
  const owner = await aliasOwner(aliasKey(apodo));
  if (owner) return owner === user.uid;
  return claimAlias(aliasKey(apodo), user);
}

/* ---------- entrar o crear la cuenta ---------- */
let clientPromise = null; // ID de cliente de Google que informa el registro
function loadClientId() {
  if (!clientPromise) {
    clientPromise = api('hello')
      .then((r) => (r && r.clientId) || '')
      .catch((e) => { clientPromise = null; throw e; });
  }
  return clientPromise;
}

let gisPromise = null;
function loadGis() {
  if (!gisPromise) {
    gisPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = () => (window.google && google.accounts && google.accounts.id ? resolve(google.accounts.id) : reject(new Error('gis')));
      s.onerror = () => reject(new Error('gis'));
      document.head.append(s);
    }).catch((e) => { gisPromise = null; throw e; });
  }
  return gisPromise;
}

/** Mensaje en castellano para los errores de Firebase */
function fbError(e) {
  const c = String(e?.code || '');
  if (!c) return e?.message || 'No se pudo completar. Probá de nuevo.';
  if (c.includes('email-already-in-use')) return 'Ya hay una cuenta con ese correo. Entrá con tu contraseña o con Google.';
  if (c.includes('invalid-email')) return 'Revisá el correo: no parece válido.';
  if (c.includes('weak-password') || c.includes('password-does-not-meet')) return 'La contraseña tiene que tener al menos 8 caracteres.';
  if (c.includes('invalid-credential') || c.includes('wrong-password') || c.includes('user-not-found') || c.includes('invalid-login')) return 'El correo o la contraseña no coinciden.';
  if (c.includes('too-many-requests')) return 'Demasiados intentos seguidos. Esperá unos minutos y probá de nuevo.';
  if (c.includes('network-request-failed')) return 'No hay conexión. Probá de nuevo en un momento.';
  if (c.includes('user-disabled')) return 'Esta cuenta está suspendida. Escribinos por WhatsApp.';
  if (c.includes('operation-not-allowed')) return 'Esta forma de entrar todavía no está habilitada.';
  return 'No se pudo completar. Probá de nuevo.';
}

const field = (label, input) => el('label.field.cuenta-field', {}, el('span', {}, label), input);

/** Formulario para entrar o crear la cuenta: «Continuar con Google» o con correo y contraseña.
 *  onLogin(acc) se llama con la sesión del registro ya lista. */
export function accessForm(onLogin) {
  const wrap = el('div.cuenta-access');
  const err = el('p.voucher-err', { role: 'alert' });
  const done = (acc) => { trackEvent('cuenta_login'); onLogin(acc); };

  // --- Google (el botón de siempre; su credencial se pasa a Firebase) ---
  const slot = el('div.gsi-slot', {}, el('p.help', {}, 'Cargando el acceso con Google…'));
  if (IN_APP) {
    slot.replaceChildren(el('p.help', {}, 'Desde esta app no se puede entrar con Google. Abrí la web en Chrome o Safari (menú ⋮ o ··· → «Abrir en el navegador») o usá tu correo.'));
  } else {
    Promise.all([loadClientId(), loadGis(), fbAuth()]).then(([clientId, gis, { auth, A }]) => {
      if (!clientId) { slot.replaceChildren(); return; }
      gis.initialize({
        client_id: clientId,
        ux_mode: 'popup',
        auto_select: false,
        callback: async (resp) => {
          err.textContent = '';
          slot.replaceChildren(el('p.help', {}, 'Verificando tu cuenta…'));
          try {
            const cred = await A.signInWithCredential(auth, A.GoogleAuthProvider.credential(resp.credential));
            setFb(true);
            done(await sessionFrom(cred.user));
          } catch (e) {
            console.warn('Google:', e.code || e.message);
            err.textContent = fbError(e);
            slot.replaceChildren();
            renderGisButton(gis, slot);
          }
        },
      });
      slot.replaceChildren();
      renderGisButton(gis, slot);
    }).catch(() => {
      slot.replaceChildren(el('p.help', {}, 'No se pudo cargar el acceso con Google. Podés usar tu correo.'));
    });
  }

  // --- correo y contraseña ---
  const name = el('input', { type: 'text', autocomplete: 'given-name', maxlength: 40 });
  const email = el('input', { type: 'email', autocomplete: 'email', maxlength: 100, inputmode: 'email' });
  const pass = el('input', { type: 'password', autocomplete: 'current-password', maxlength: 100 });
  const show = el('button.link-btn.cuenta-show', { type: 'button' }, 'Mostrar');
  show.onclick = () => { pass.type = pass.type === 'password' ? 'text' : 'password'; show.textContent = pass.type === 'password' ? 'Mostrar' : 'Ocultar'; };
  const submit = el('button.btn', { type: 'submit' });
  const forgot = el('button.link-btn', { type: 'button' }, 'Olvidé mi contraseña');
  const note = el('p.cuenta-ok', { role: 'status' });
  const nameField = field('Tu nombre', name);
  const passField = el('div.cuenta-pass', {}, field('Contraseña', pass), show);
  const tabs = { in: el('button.cuenta-tab', { type: 'button' }, 'Entrar'), up: el('button.cuenta-tab', { type: 'button' }, 'Crear cuenta') };
  let mode = 'in';
  const setMode = (m) => {
    mode = m;
    err.textContent = '';
    note.textContent = '';
    tabs.in.setAttribute('aria-pressed', String(m === 'in'));
    tabs.up.setAttribute('aria-pressed', String(m === 'up'));
    nameField.hidden = m !== 'up';
    forgot.hidden = m !== 'in';
    pass.autocomplete = m === 'up' ? 'new-password' : 'current-password';
    pass.placeholder = m === 'up' ? 'Al menos 8 caracteres' : '';
    submit.textContent = m === 'up' ? 'Crear mi cuenta' : 'Entrar';
  };
  tabs.in.onclick = () => setMode('in');
  tabs.up.onclick = () => setMode('up');
  const form = el('form.cuenta-mail', { novalidate: true },
    el('div.cuenta-tabs', { role: 'group', 'aria-label': 'Con tu correo' }, tabs.in, tabs.up),
    nameField, field('Correo electrónico', email), passField,
    el('div.cuenta-row', {}, submit, forgot), note);
  const busy = (on) => { for (const x of [submit, forgot, tabs.in, tabs.up]) x.disabled = on; };

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    err.textContent = '';
    note.textContent = '';
    const em = email.value.trim(), pw = pass.value, nm = name.value.trim().replace(/\s+/g, ' ');
    if (mode === 'up' && nm.length < 2) { err.textContent = 'Escribí tu nombre.'; name.focus(); return; }
    if (!MAIL_RE.test(em)) { err.textContent = 'Revisá el correo: no parece válido.'; email.focus(); return; }
    if (pw.length < (mode === 'up' ? 8 : 1)) { err.textContent = mode === 'up' ? 'La contraseña tiene que tener al menos 8 caracteres.' : 'Escribí tu contraseña.'; pass.focus(); return; }
    busy(true);
    try {
      const { auth, A } = await fbAuth();
      let user;
      if (mode === 'up') {
        user = (await A.createUserWithEmailAndPassword(auth, em, pw)).user;
        setFb(true);
        await A.updateProfile(user, { displayName: nm }).catch(() => {});
        await A.sendEmailVerification(user, { url: location.origin + '/perfil/' }).catch((e) => console.warn('Verificación:', e.code));
        trackEvent('cuenta_creada');
      } else {
        user = (await A.signInWithEmailAndPassword(auth, em, pw)).user;
        setFb(true);
      }
      if (!user.emailVerified) { wrap.replaceChildren(verifyView(user, done)); return; }
      done(await sessionFrom(user));
    } catch (e) {
      err.textContent = fbError(e);
      busy(false);
    }
  });
  forgot.onclick = async () => {
    err.textContent = '';
    note.textContent = '';
    const em = email.value.trim();
    if (!MAIL_RE.test(em)) { err.textContent = 'Escribí tu correo arriba y tocá de nuevo «Olvidé mi contraseña».'; email.focus(); return; }
    busy(true);
    try {
      const { auth, A } = await fbAuth();
      await A.sendPasswordResetEmail(auth, em, { url: location.origin + '/perfil/' });
    } catch (e) {
      if (!String(e.code || '').includes('user-not-found')) { err.textContent = fbError(e); busy(false); return; }
    }
    busy(false);
    note.textContent = `Si hay una cuenta con ${em}, te llegó un correo para elegir una contraseña nueva (mirá también en «Spam»).`;
  };
  setMode('in');

  wrap.append(slot, el('p.cuenta-or', {}, el('span', {}, 'o con tu correo')), form, err);
  return wrap;
}

/** Falta confirmar el correo: reenviar el mensaje o seguir cuando ya tocó el enlace */
function verifyView(user, onLogin) {
  const msg = el('p.voucher-err', { role: 'alert' });
  const ready = el('button.btn', { type: 'button' }, 'Ya lo confirmé');
  const again = el('button.link-btn', { type: 'button' }, 'Reenviar el correo');
  const other = el('button.link-btn', { type: 'button' }, 'Usar otra cuenta');
  ready.onclick = async () => {
    ready.disabled = true;
    msg.textContent = '';
    try {
      await user.reload();
      if (!user.emailVerified) { msg.textContent = 'Todavía no figura confirmado. Tocá el enlace del correo y volvé a probar.'; ready.disabled = false; return; }
      onLogin(await sessionFrom(user, true));
    } catch (e) {
      msg.textContent = fbError(e);
      ready.disabled = false;
    }
  };
  let wait = 0;
  again.onclick = async () => {
    if (Date.now() < wait) { msg.textContent = 'Ya te lo mandamos: esperá un minuto antes de pedir otro.'; return; }
    wait = Date.now() + 60000;
    try {
      const { A } = await fbAuth();
      await A.sendEmailVerification(user, { url: location.origin + '/perfil/' });
      msg.textContent = '';
      again.textContent = 'Correo reenviado ✔';
    } catch (e) {
      msg.textContent = fbError(e);
    }
  };
  const view = el('div.cuenta-verify', {},
    el('p', {}, '📩 ', el('strong', {}, 'Confirmá tu correo.'), ` Te mandamos un enlace a ${user.email}. Tocalo (mirá también en «Spam») y después volvé acá y tocá «Ya lo confirmé».`),
    el('div.cuenta-row', {}, ready, again, other),
    msg);
  other.onclick = () => { logout(); view.replaceWith(accessForm(onLogin)); };
  return view;
}

/** Campo del alias con la comprobación al instante («✔ Disponible» / «✖ Ya existe»).
 *  Devuelve { el, input, ok(): Promise<boolean> }. onChange(ok) cada vez que cambia el resultado. */
export function aliasField({ value = '', uid = '', label = 'Tu alias', id = 'av-apodo', onChange = () => {} } = {}) {
  const input = el('input#' + id + '.alias-input', { type: 'text', maxlength: 16, value, placeholder: 'Ej.: Ragnar_cba', autocomplete: 'nickname', spellcheck: 'false', autocapitalize: 'off' });
  const status = el('p.alias-status', { role: 'status' });
  let seq = 0, timer = 0, state = { key: null, ok: false };
  const set = (text, cls) => { status.textContent = text; status.className = 'alias-status' + (cls ? ' ' + cls : ''); };
  async function check() {
    const v = input.value.trim();
    const key = aliasKey(v);
    const my = ++seq;
    const bad = aliasProblem(v);
    if (!v) { set('', ''); state = { key, ok: false }; onChange(false); return false; }
    if (bad) { set('✖ ' + bad, 'no'); state = { key, ok: false }; onChange(false); return false; }
    set('Comprobando…', '');
    try {
      const owner = await aliasOwner(key);
      if (my !== seq) return state.key === key && state.ok;
      const ok = !owner || owner === uid;
      set(ok ? (owner ? '✔ Es tu alias' : '✔ Disponible') : '✖ Ya existe: probá con otro', ok ? 'si' : 'no');
      state = { key, ok };
    } catch (e) {
      if (my !== seq) return false;
      set('✖ ' + e.message, 'no');
      state = { key, ok: false };
    }
    onChange(state.ok);
    return state.ok;
  }
  input.addEventListener('input', () => { clearTimeout(timer); onChange(false); timer = setTimeout(check, 350); });
  if (value) setTimeout(check, 0);
  return {
    el: el('div.alias-field', {}, el('label.av-name', { for: id }, label), input, status),
    input,
    ok: () => (state.key === aliasKey(input.value.trim()) ? Promise.resolve(state.ok) : check()),
  };
}

/** Completar el registro: alias único, aceptar la política de privacidad y (si quiere) promociones.
 *  onDone(perfil) al terminar. note: aviso arriba (por ejemplo, que su apodo de antes ya lo tiene otro). */
export function registrationStep(onDone, { note = '' } = {}) {
  const acc = getAccount();
  const p = getProfile();
  const prevAlias = (p && acc && p.email === acc.email && p.apodo) || '';
  const first = String(acc?.name || '').split(' ')[0];
  const suggestion = note ? '' : prevAlias || first.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16);
  const save = el('button.btn', { type: 'submit', disabled: true }, 'Listo');
  const accept = el('input', { type: 'checkbox' });
  const promos = el('input', { type: 'checkbox' });
  const err = el('p.voucher-err', { role: 'alert' });
  let aliasOk = false;
  const sync = () => { save.disabled = !(aliasOk && accept.checked); };
  const af = aliasField({ value: suggestion, uid: acc?.uid, id: 'reg-alias', label: 'Elegí tu alias', onChange: (ok) => { aliasOk = ok; sync(); } });
  accept.addEventListener('change', sync);
  const form = el('form.cuenta-reg', { novalidate: true },
    el('p', {}, '¡Hola', first ? `, ${first}` : '', '! ', el('strong', {}, 'Último paso:'), ' elegí el alias con el que vas a aparecer en el juego y en el ranking. Es único: nadie más puede usarlo.'),
    note ? el('p.cuenta-note', {}, note) : null,
    af.el,
    el('p.help', {}, 'De 3 a 16 letras o números, sin espacios (podés usar guion o guion bajo).'),
    el('label.cuenta-check', {}, accept, el('span', {}, 'Acepto la ', el('a', { href: '/privacidad/', target: '_blank', rel: 'noopener' }, 'política de privacidad'), '.')),
    el('label.cuenta-check', {}, promos, el('span', {}, 'Quiero recibir promociones de Vikingo Paintball por correo.')),
    el('div.cuenta-row', {}, save),
    err);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    err.textContent = '';
    if (!accept.checked) { err.textContent = 'Para registrarte tenés que aceptar la política de privacidad.'; return; }
    save.disabled = true;
    save.textContent = 'Guardando…';
    try {
      if (!(await af.ok())) throw new Error('Elegí otro alias.');
      const np = await saveProfile({ apodo: af.input.value.trim(), registro: true, promos: promos.checked });
      onDone(np);
    } catch (e) {
      err.textContent = e.message;
      save.textContent = 'Listo';
      sync();
    }
  });
  return form;
}

/** Recorrido completo de la cuenta dentro de `box`: entrar o crear la cuenta → completar el registro → listo.
 *  onReady(acc, perfil) cuando ya está registrado (también al volver con la cuenta abierta).
 *  intro: lo que se muestra arriba del formulario cuando no hay cuenta. */
export function accountFlow(box, onReady, { intro = null } = {}) {
  const show = (...nodes) => box.replaceChildren(...nodes);
  async function step() {
    let acc = getAccount();
    if (!acc && hasFb()) {
      show(el('p.help', {}, 'Conectando tu cuenta…'));
      acc = await ensureSession();
      if (!acc) {
        // ¿la cuenta abierta todavía no confirmó su correo?
        const user = await fbAuth().then(({ auth }) => auth.currentUser).catch(() => null);
        if (user && !user.emailVerified) { show(el('div.cuenta-access', {}, verifyView(user, () => step()))); return; }
      }
    }
    if (!acc) { show(intro, accessForm(() => step())); return; }
    const cached = getProfile();
    if (cached && cached.email === acc.email && cached.registrado && cached.apodo) {
      onReady(acc, cached); // al instante con lo guardado
      return;
    }
    show(el('p.help', {}, 'Cargando tu perfil…'));
    try {
      const p = await loadProfile();
      if (p.registrado && (await aliasIsMine(p.apodo))) { onReady(getAccount() || acc, p); return; }
      const taken = p.apodo && !aliasProblem(p.apodo) && !(await aliasIsMine(p.apodo));
      const note = taken ? `Tu apodo de antes, «${p.apodo}», ya lo tiene otro jugador: elegí uno nuevo.` : '';
      show(registrationStep((np) => onReady(getAccount() || acc, np), { note }));
    } catch (e) {
      show(el('p.voucher-err', {}, e.message), el('button.link-btn', { type: 'button', onclick: () => step() }, 'Probar de nuevo'));
    }
  }
  step();
}

/** Recuadro para el cartel del juego: con cuenta muestra quién juega; sin cuenta, cómo entrar o registrarse.
 *  onChange(acc) se llama al terminar de entrar o registrarse, y con null al salir. */
export function accountPanel(onChange = () => {}, { onEditAvatar = null } = {}) {
  const box = el('div.cuenta-box');
  const ready = (acc) => {
    const leave = el('button.link-btn', { type: 'button' }, 'Usar otra cuenta');
    leave.onclick = () => { logout(); render(false); onChange(null); };
    const p = getProfile();
    const own = p && p.email === acc.email;
    box.replaceChildren(
      el('p.cuenta-who', {}, '✅ Jugás como ', el('strong', {}, displayName(acc)), own && p.jerarquia ? ` (${p.jerarquia})` : '', '. Tus batallas y puntajes se guardan.'),
      el('p.help', {}, 'Puntos: 100 por cada baja tuya, 300 si gana tu equipo (100 si empatan), 10 por minuto jugado (hasta 50) y −50 cada vez que te eliminan.'),
      el('p.cuenta-alt', {},
        onEditAvatar ? el('button.link-btn', { type: 'button', onclick: () => onEditAvatar() }, own && p.avatar ? '🎨 Cambiar mi soldado' : '🎨 Armá tu soldado') : null,
        onEditAvatar ? el('span', { 'aria-hidden': 'true' }, '·') : null,
        leave,
        // a la vista: un botón (no un enlace más)
        el('a.btn.secondary.small.cuenta-perfil', { href: '/perfil/' }, '👤 Mi perfil'))
    );
  };
  // ya registrado al abrir el cartel: no es un ingreso nuevo (no avisa); después de entrar o registrarse, sí
  const render = (quiet) => {
    let silent = quiet;
    accountFlow(box, (acc, p) => { ready(acc, p); if (!silent) onChange(acc); silent = false; }, {
      intro: el('p', {}, el('strong', {}, '¿Querés sumar puntos y aparecer en el ranking?'), ' Entrá o creá tu cuenta gratis. Si no, podés jugar igual (sin sumar puntos).'),
    });
  };
  const p0 = getProfile(), a0 = getAccount();
  render(!!(a0 && p0 && p0.email === a0.email && p0.registrado));
  return box;
}

function renderGisButton(gis, slot) {
  const holder = el('div.gsi-btn');
  slot.append(holder);
  gis.renderButton(holder, { type: 'standard', theme: 'filled_black', size: 'large', text: 'continue_with', shape: 'pill', locale: 'es-419', width: 260 });
}

/* ---------- registro de partidas (todas, con o sin cuenta) ---------- */
/** Anota que empezó una partida. info: { tipo: 'solitario'|'amigos', tamano, ... }.
 *  Devuelve su ID, o null si no se pudo (se juega igual). */
export async function matchStart(info) {
  try {
    const r = await api('partida_inicio', { ...info, sid: getAccount()?.sid || '' });
    if (r.ok) return r.id;
    console.warn('Partida sin anotar:', r.error);
  } catch (e) {
    console.warn('Partida sin anotar:', e.message);
  }
  return null;
}

/** Completa la fila de la partida. data: { tipo, fin: 'completa'|'salio'|'cerro'|'vacia', rojo, azul, segundos, ... }.
 *  beacon: al cerrar la página (se manda igual aunque la página se cierre; no espera respuesta) */
export function matchEnd(id, data, beacon = false) {
  if (!id || !url()) return;
  const body = JSON.stringify({ action: 'partida_fin', id, ...data });
  if (beacon && navigator.sendBeacon) { navigator.sendBeacon(url(), body); return; }
  fetch(url(), { method: 'POST', body, redirect: 'follow', keepalive: true }).catch(() => { /* sin conexión: queda «Sin terminar» */ });
}

/* ---------- batallas ---------- */
/** Pide el permiso para guardar una batalla (con cuenta; si la sesión venció, la renueva sola).
 *  Devuelve el permiso, o null si no hay cuenta o falló (la partida se juega igual). */
export async function battleStart({ modo = 'solitario' } = {}) {
  const acc = await ensureSession();
  if (!acc) return null;
  try {
    const r = await api('batalla_inicio', { sid: acc.sid, modo });
    if (r.ok) return r.token;
    if (r.relogin) setAccount(null); // venció la sesión del registro: la próxima vez se renueva
    console.warn('Batalla sin guardar:', r.error);
  } catch (e) {
    console.warn('Batalla sin guardar:', e.message);
  }
  return null;
}

/** Anota la batalla. data: { rojo, azul, propias, eliminado, segundos, abandonada }.
 *  Devuelve { ok, puntos, porMinutos, resultado, total: { batallas, ganadas, puntos, mejor, record, jerarquia, ascenso, siguiente } }
 *  o { ok: false, error }. ascenso: el nombre de la jerarquía nueva si subió. */
export async function battleEnd(token, data) {
  if (!token) return { ok: false };
  try {
    const r = await api('batalla_fin', { token, ...data });
    // los totales nuevos quedan en el perfil guardado (Mi perfil y el cartel los muestran al día)
    const p = getProfile(), acc = getAccount();
    if (r.ok && r.total && p && acc && p.email === acc.email) {
      setProfile({ ...p, jerarquia: r.total.jerarquia || p.jerarquia,
        totales: { ...(p.totales || {}), batallas: r.total.batallas, ganadas: r.total.ganadas, puntos: r.total.puntos, mejor: r.total.mejor } });
    }
    return r;
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/* ---------- ranking del juego ---------- */
/** Ranking automático: vista 'mes' | 'historico'. Devuelve { ok, filas: [{ pos, alias, jerarquia, avatar, puntos,
 *  ganadas, batallas, segundos }], puestos: { claveAlias: [pos, puntos] }, total, mes } o lanza un error. */
export async function gameRanking(vista = 'mes') {
  const r = await api('ranking', { vista });
  // el registro todavía no tiene el ranking (Apps Script sin actualizar)
  if (!r.ok && /desconocida/i.test(r.error || '')) throw new Error('El ranking del juego estará disponible muy pronto.');
  if (!r.ok) throw new Error(r.error || 'No se pudo cargar el ranking.');
  return r;
}
