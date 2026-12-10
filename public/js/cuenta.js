/* ==========================================================================
   Cuenta de Google del jugador (juego en equipo 2 vs 2) — opcional.
   - Quien entra con Google guarda sus batallas y puntajes en la planilla del dueño (hojas
     «Batallas» y «Jugadores», ver tools/voucher-apps-script.gs). Sin entrar se juega igual.
   - El registro es el mismo Apps Script del voucher y la tienda (site.voucherUrl): «login»
     verifica la cuenta y da una sesión de 6 horas; «batalla_inicio» da un permiso por partida
     y «batalla_fin» la anota y devuelve los puntos y los totales del jugador.
   - En el navegador solo queda la sesión (nombre, e-mail y el número de sesión), unas horas.
   ========================================================================== */
import { store } from './store.js';
import { el } from './ui.js';
import { trackEvent } from './analytics.js';

const SESS_KEY = 'vp_cuenta';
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
export function accountPanel(onChange = () => {}) {
  const box = el('div.cuenta-box');
  const render = () => {
    const acc = getAccount();
    if (acc) {
      const leave = el('button.link-btn', { type: 'button' }, 'Usar otra cuenta');
      leave.onclick = () => { setAccount(null); trackEvent('cuenta_salir'); render(); onChange(null); };
      box.replaceChildren(
        el('p.cuenta-who', {}, '✅ Jugás como ', el('strong', {}, acc.name || acc.email), '. Tus batallas y puntajes se guardan.'),
        el('p.help', {}, 'Puntos: 100 por cada baja tuya, 300 si gana tu equipo (100 si empatan) y −50 cada vez que te eliminan.'),
        el('p.cuenta-alt', {}, leave)
      );
      return;
    }
    const slot = el('div.gsi-slot', {}, el('p.help', {}, 'Cargando el acceso con Google…'));
    const err = el('p.voucher-err', { role: 'alert' });
    box.replaceChildren(
      el('p', {}, el('strong', {}, '¿Querés guardar tus batallas y puntajes?'), ' Entrá con tu cuenta de Google. Si no, podés jugar igual.'),
      slot, err,
      legalNote('Solo usamos tu nombre y tu e-mail para guardar tus resultados. Al entrar aceptás la ')
    );
    if (IN_APP) {
      slot.replaceChildren(el('p.help', {}, 'Desde esta app no se puede entrar con Google. Para guardar tus puntajes abrí la web en Chrome o Safari (menú ⋮ o ··· → «Abrir en el navegador»).'));
      return;
    }
    Promise.all([loadClientId(), loadGis()]).then(([clientId, gis]) => {
      if (!clientId) { slot.replaceChildren(); err.textContent = 'El registro de puntajes no está disponible por ahora. Podés jugar igual.'; return; }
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
            setAccount({ sid: r.sid, email: r.email, name: r.name, at: Date.now() });
            trackEvent('cuenta_login');
            render();
            onChange(getAccount());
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
      err.textContent = 'No se pudo cargar el acceso con Google. Podés jugar igual sin guardar.';
    });
  };
  render();
  return box;
}

function renderGisButton(gis, slot) {
  const holder = el('div.gsi-btn');
  slot.append(holder);
  gis.renderButton(holder, { type: 'standard', theme: 'filled_black', size: 'large', text: 'continue_with', shape: 'pill', locale: 'es-419', width: 260 });
}

function legalNote(start) {
  return el('p.form-note', {}, start, el('a', { href: '/privacidad/', target: '_blank', rel: 'noopener' }, 'política de privacidad'), '.');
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
