/* ==========================================================================
   Cuenta de Google del jugador (juego en equipo) — opcional.
   - Quien entra con Google guarda sus batallas y puntajes en la planilla del dueño (hojas
     «Batallas» y «Jugadores», ver tools/voucher-apps-script.gs). Sin entrar se juega igual.
   - El registro es el mismo Apps Script del voucher y la tienda (site.voucherUrl): «login»
     verifica la cuenta y da una sesión de 6 horas; «batalla_inicio» da un permiso por partida
     y «batalla_fin» la anota y devuelve los puntos y los totales del jugador.
   - «Mi perfil» (perfil.js): «perfil» trae el apodo, el soldado 3D y los totales; «perfil_guardar» los guarda.
   - Registro de partidas (con o sin cuenta): «partida_inicio» agrega la fila «En juego» en la hoja «Partidas en
     solitario» o «Partidas con amigos» y «partida_fin» la completa (matchStart / matchEnd).
   - En el navegador quedan la sesión (nombre, e-mail y el número de sesión, unas horas) y el perfil (apodo y
     soldado, para vestir el arma y los guantes del juego sin esperar al registro) hasta «Usar otra cuenta».
   ========================================================================== */
import { store } from './store.js';
import { el } from './ui.js';
import { trackEvent } from './analytics.js';

const SESS_KEY = 'vp_cuenta';
const PROFILE_KEY = 'vp_perfil';
const SESS_MS = 6 * 3600000 - 60000; // la sesión del registro dura 6 horas
// navegadores dentro de apps (Instagram, Facebook, TikTok…): Google no permite entrar desde ahí
const IN_APP = /Instagram|FBAN|FBAV|FB_IAB|Line\/|; wv\)|TikTok|musical_ly|Snapchat|Twitter/i.test(navigator.userAgent);

const url = () => String(store.content.site?.voucherUrl || '').trim();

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
export function getAccount() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(SESS_KEY)); } catch { /* sin almacenamiento */ }
  if (!s || !s.sid || Date.now() - s.at > SESS_MS) return null;
  return s;
}
function setAccount(s) {
  try { s ? localStorage.setItem(SESS_KEY, JSON.stringify(s)) : localStorage.removeItem(SESS_KEY); } catch { /* modo privado */ }
}
/** Salir: se olvida la sesión y el perfil guardado en este navegador */
export function logout() {
  setAccount(null);
  setProfile(null);
  trackEvent('cuenta_salir');
}

/* ---------- perfil (apodo y soldado 3D) ---------- */
/** El último perfil que se vio en este navegador: { email, name, apodo, avatar, totales } o null */
export function getProfile() {
  try { return JSON.parse(localStorage.getItem(PROFILE_KEY)) || null; } catch { return null; }
}
function setProfile(p) {
  try { p ? localStorage.setItem(PROFILE_KEY, JSON.stringify(p)) : localStorage.removeItem(PROFILE_KEY); } catch { /* modo privado */ }
  window.dispatchEvent(new CustomEvent('vp-perfil', { detail: p }));
}
/** Trae el perfil del registro (con sesión). Devuelve el perfil o lanza un error con el mensaje para mostrar. */
export async function loadProfile() {
  const acc = getAccount();
  if (!acc) throw new Error('Entrá con tu cuenta de Google.');
  const r = await api('perfil', { sid: acc.sid });
  if (!r.ok) {
    if (r.relogin) setAccount(null);
    throw new Error(r.error || 'No se pudo cargar tu perfil.');
  }
  const p = { email: r.email, name: r.name || acc.name, apodo: r.apodo || '', avatar: r.avatar || null, totales: r.totales || null };
  setProfile(p);
  return p;
}
/** Guarda apodo y soldado. Devuelve el perfil actualizado o lanza un error. */
export async function saveProfile({ apodo, avatar }) {
  const acc = getAccount();
  if (!acc) throw new Error('Tu sesión venció. Volvé a entrar con Google.');
  const r = await api('perfil_guardar', { sid: acc.sid, apodo, avatar });
  if (!r.ok) {
    if (r.relogin) setAccount(null);
    throw new Error(r.error || 'No se pudo guardar.');
  }
  const prev = getProfile();
  const p = { ...(prev && prev.email === acc.email ? prev : { email: acc.email, name: acc.name, totales: null }), apodo: r.apodo, avatar: r.avatar };
  setProfile(p);
  trackEvent('perfil_guardar');
  return p;
}
/** Nombre para mostrar: el apodo, o el nombre de Google */
export const displayName = (acc = getAccount(), p = getProfile()) =>
  (p && acc && p.email === acc.email && p.apodo) || acc?.name || acc?.email || '';

/* ---------- acceso con Google ---------- */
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

/** Recuadro para el cartel del juego: con sesión muestra quién juega; sin sesión, el botón de Google.
 *  onChange() se llama al entrar o salir de la cuenta. */
export function accountPanel(onChange = () => {}, { onEditAvatar = null } = {}) {
  const box = el('div.cuenta-box');
  const render = () => {
    const acc = getAccount();
    if (acc) {
      const leave = el('button.link-btn', { type: 'button' }, 'Usar otra cuenta');
      leave.onclick = () => { logout(); render(); onChange(null); };
      const p = getProfile();
      const own = p && p.email === acc.email;
      box.replaceChildren(
        el('p.cuenta-who', {}, '✅ Jugás como ', el('strong', {}, displayName(acc)), '. Tus batallas y puntajes se guardan.'),
        el('p.help', {}, 'Puntos: 100 por cada baja tuya, 300 si gana tu equipo (100 si empatan) y −50 cada vez que te eliminan.'),
        el('p.cuenta-alt', {},
          onEditAvatar ? el('button.link-btn', { type: 'button', onclick: () => onEditAvatar() }, own && p.avatar ? '🎨 Cambiar mi soldado' : '🎨 Armá tu soldado') : null,
          onEditAvatar ? el('span', { 'aria-hidden': 'true' }, '·') : null,
          leave,
          // a la vista: un botón (no un enlace más)
          el('a.btn.secondary.small.cuenta-perfil', { href: '/perfil/' }, '👤 Mi perfil'))
      );
      return;
    }
    box.replaceChildren(
      el('p', {}, el('strong', {}, '¿Querés guardar tus batallas y puntajes?'), ' Entrá con tu cuenta de Google. Si no, podés jugar igual.'),
      googleButton(() => { render(); onChange(getAccount()); }, 'Podés jugar igual sin guardar.'),
      legalNote('Solo usamos tu nombre y tu e-mail para guardar tus resultados (y, si querés, tu apodo y cómo armás tu soldado). Al entrar aceptás la ')
    );
  };
  render();
  return box;
}

/** Botón «Continuar con Google». onLogin() se llama ya con la sesión guardada (el perfil se pide aparte, sin esperar).
 *  fallback: qué hacer si no está disponible (se agrega al mensaje de error). */
export function googleButton(onLogin, fallback = '') {
  const wrap = el('div');
  const slot = el('div.gsi-slot', {}, el('p.help', {}, 'Cargando el acceso con Google…'));
  const err = el('p.voucher-err', { role: 'alert' });
  wrap.append(slot, err);
  if (IN_APP) {
    slot.replaceChildren(el('p.help', {}, 'Desde esta app no se puede entrar con Google. Abrí la web en Chrome o Safari (menú ⋮ o ··· → «Abrir en el navegador»).'));
    return wrap;
  }
  Promise.all([loadClientId(), loadGis()]).then(([clientId, gis]) => {
    if (!clientId) { slot.replaceChildren(); err.textContent = `El acceso con Google no está disponible por ahora. ${fallback}`.trim(); return; }
    gis.initialize({
      client_id: clientId,
      ux_mode: 'popup',
      auto_select: false,
      callback: async (resp) => {
        err.textContent = '';
        slot.replaceChildren(el('p.help', {}, 'Verificando tu cuenta…'));
        try {
          const r = await api('login', { idToken: resp.credential });
          if (!r.ok) throw new Error(r.error || 'No se pudo entrar.');
          const prev = getProfile();
          if (prev && prev.email !== r.email) setProfile(null); // otra cuenta: el perfil guardado era de otro
          setAccount({ sid: r.sid, email: r.email, name: r.name, at: Date.now() });
          trackEvent('cuenta_login');
          onLogin(getAccount());
        } catch (e) {
          err.textContent = e.message;
          slot.replaceChildren();
          renderGisButton(gis, slot);
        }
      },
    });
    slot.replaceChildren();
    renderGisButton(gis, slot);
  }).catch(() => {
    slot.replaceChildren();
    err.textContent = `No se pudo cargar el acceso con Google. ${fallback}`.trim();
  });
  return wrap;
}

function renderGisButton(gis, slot) {
  const holder = el('div.gsi-btn');
  slot.append(holder);
  gis.renderButton(holder, { type: 'standard', theme: 'filled_black', size: 'large', text: 'continue_with', shape: 'pill', locale: 'es-419', width: 260 });
}

function legalNote(start) {
  return el('p.form-note', {}, start, el('a', { href: '/privacidad/', target: '_blank', rel: 'noopener' }, 'política de privacidad'), '.');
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
/** Pide el permiso para guardar una batalla. Devuelve el permiso, o null si no hay cuenta o falló
 *  (la partida se juega igual). */
export async function battleStart() {
  const acc = getAccount();
  if (!acc) return null;
  try {
    const r = await api('batalla_inicio', { sid: acc.sid });
    if (r.ok) return r.token;
    if (r.relogin) setAccount(null); // venció la sesión del registro: la próxima vez pide entrar de nuevo
    console.warn('Batalla sin guardar:', r.error);
  } catch (e) {
    console.warn('Batalla sin guardar:', e.message);
  }
  return null;
}

/** Anota la batalla. data: { rojo, azul, propias, eliminado, segundos, abandonada }.
 *  Devuelve { ok, puntos, resultado, total: { batallas, ganadas, puntos, mejor, record } } o { ok: false, error }. */
export async function battleEnd(token, data) {
  if (!token) return { ok: false };
  try {
    return await api('batalla_fin', { token, ...data });
  } catch (e) {
    return { ok: false, error: e.message };
  }
}
