/* ==========================================================================
   «Mi perfil» (/perfil/): el jugador entra con Google, ve sus batallas y puntajes del juego en equipo,
   elige su apodo y arma su soldado 3D (avatar.js). El mismo editor se abre en una ventana desde el juego
   (al entrar con Google por primera vez, o con «Armá tu soldado»). Los datos van al registro (cuenta.js).
   ========================================================================== */
import { el, modal } from './ui.js';
import { getAccount, getProfile, loadProfile, saveProfile, googleButton, logout, displayName } from './cuenta.js';
import { trackEvent } from './analytics.js';
import { TEAM_SIZE } from './device.js';

const loadAvatar = () => import('./avatar.js');

/** Editor del soldado y del apodo. Devuelve { el, isDirty() }. onSaved(perfil) al guardar. */
export function avatarEditor({ onSaved = null } = {}) {
  const root = el('div.av-editor', {}, el('p.help', {}, 'Cargando tu soldado…'));
  let isDirty = () => false;
  loadAvatar().then((A) => {
    const acc = getAccount();
    const p = getProfile();
    const own = !!(p && acc && p.email === acc.email);
    let saved = A.sanitizeAvatar(own ? p.avatar : null);
    let savedApodo = own ? p.apodo || '' : '';
    let cur = { ...saved };
    const viewer = A.avatarViewer(cur);
    const apodo = el('input#av-apodo', { type: 'text', maxlength: 20, value: savedApodo, placeholder: acc?.name || 'Tu apodo', autocomplete: 'nickname', spellcheck: 'false' });
    const status = el('p.av-status', { role: 'status' });
    const saveBtn = el('button.btn', { type: 'button' }, 'Guardar');
    const parts = A.PARTS.map((part) => {
      const now = el('span.av-cur');
      const btns = part.choices.map((c) => el('button.av-sw' + (part.camo ? '.camo' : ''), {
        type: 'button', title: c.label, 'aria-label': `${part.label}: ${c.label}`,
        style: { background: A.swatchStyle(part, c) },
        onclick: () => { cur = { ...cur, [part.key]: c.id }; viewer.set(cur); sync(); },
      }));
      return { part, now, btns, node: el('fieldset.av-part', {}, el('legend', {}, part.label, now), el('div.av-sws', {}, btns)) };
    });
    isDirty = () => !A.sameAvatar(cur, saved) || apodo.value.trim() !== savedApodo;
    function sync() {
      for (const { part, now, btns } of parts) {
        const id = cur[part.key];
        now.textContent = part.choices.find((c) => c.id === id)?.label || '';
        btns.forEach((b, i) => b.setAttribute('aria-pressed', String(part.choices[i].id === id)));
      }
      saveBtn.disabled = !isDirty();
    }
    apodo.addEventListener('input', () => { status.textContent = ''; sync(); });
    saveBtn.onclick = async () => {
      saveBtn.disabled = true;
      status.textContent = 'Guardando…';
      try {
        const np = await saveProfile({ apodo: apodo.value.trim(), avatar: cur });
        saved = A.sanitizeAvatar(np.avatar);
        savedApodo = np.apodo || '';
        apodo.value = savedApodo;
        status.textContent = '✅ ¡Listo! Guardamos tu soldado.';
        onSaved && onSaved(np);
      } catch (e) {
        status.textContent = e.message;
      }
      sync();
    };
    const random = el('button.link-btn', {
      type: 'button',
      onclick: () => {
        cur = Object.fromEntries(A.PARTS.map((pt) => [pt.key, pt.choices[Math.floor(Math.random() * pt.choices.length)].id]));
        viewer.set(cur);
        sync();
        trackEvent('perfil_sorpresa');
      },
    }, '🎲 Sorprendeme');
    const reset = el('button.link-btn', { type: 'button', onclick: () => { cur = { ...A.DEFAULT_AVATAR }; viewer.set(cur); sync(); } }, 'Equipo de fábrica');
    root.replaceChildren(el('div.av-grid', {},
      el('div.av-stage', {}, viewer.el),
      el('div.av-opts', {},
        el('label.av-name', { for: 'av-apodo' }, 'Tu apodo'),
        apodo,
        el('p.help', {}, 'Es el nombre con el que te mostramos en el juego (si lo dejás vacío, usamos tu nombre de Google).'),
        ...parts.map((x) => x.node),
        el('div.av-actions', {}, saveBtn, random, reset),
        status)));
    sync();
  }).catch((e) => {
    console.warn('Editor del soldado no disponible', e);
    root.replaceChildren(el('p.voucher-err', {}, 'No se pudo cargar el editor. Probá de nuevo en unos minutos.'));
  });
  return { el: root, isDirty: () => isDirty() };
}

/** Ventana con el editor (desde el juego). first: recién entró con Google y todavía no armó su soldado. */
export function openAvatarDialog({ first = false } = {}) {
  const editor = avatarEditor({ onSaved: () => trackEvent(first ? 'perfil_primer_soldado' : 'perfil_soldado') });
  // Escape cierra solo esta ventana (no el cartel del juego que queda debajo)
  let dlg = null;
  const onEsc = (e) => {
    if (e.key !== 'Escape') return;
    e.stopImmediatePropagation();
    dlg?.close();
  };
  document.addEventListener('keydown', onEsc, true);
  dlg = modal({
    title: first ? '¡Armá tu soldado!' : 'Tu soldado',
    wide: true,
    closeButton: true,
    body: el('div.av-dialog', {},
      first ? el('p', {}, 'Elegí los colores de tu equipo. Los de tu arma, tu tolva y tus guantes los vas a ver al jugar. Podés cambiarlo cuando quieras desde ', el('a', { href: '/perfil/' }, 'Mi perfil'), '.') : null,
      editor.el),
    actions: [{ label: 'Listo', variant: 'ghost', onClick: (cl) => cl() }],
    onClose: () => document.removeEventListener('keydown', onEsc, true),
  });
  return dlg;
}

/* ---------- bloque de la página «Mi perfil» ---------- */
const fmtInt = (n) => Number(n || 0).toLocaleString('es-AR');

/** Alto de la cabecera del panel (para que el soldado quede fijo justo debajo al bajar por las opciones) */
let topWatch = null;
function watchPanelTop() {
  const top = document.querySelector('#panel .panel-top');
  if (!top || topWatch) return;
  const set = () => document.documentElement.style.setProperty('--ptop', top.offsetHeight + 'px');
  topWatch = new ResizeObserver(set);
  topWatch.observe(top);
  set();
}

export function renderPerfil(b, ctx = {}) {
  watchPanelTop();
  const wrap = el('div.perfil');
  if (ctx.editing) {
    wrap.append(el('p.help', {}, 'Acá cada jugador, después de entrar con Google, ve sus batallas y puntajes, elige su apodo y arma su soldado 3D. No hay nada para editar.'));
    return wrap;
  }
  const render = () => {
    const acc = getAccount();
    if (!acc) {
      wrap.replaceChildren(el('div.perfil-login', {},
        el('p', {}, el('strong', {}, 'Entrá con tu cuenta de Google'), ' para ver tus batallas y puntajes del juego en equipo, elegir tu apodo y armar tu soldado: camuflaje, chaleco, máscara, visor, guantes, borceguíes, arma y tolva.'),
        googleButton(() => { trackEvent('perfil_login'); render(); }),
        el('p.form-note', {}, 'Solo usamos tu nombre y tu e-mail para guardar tus resultados, tu apodo y tu soldado. Ver la ',
          el('a', { href: '/privacidad/' }, 'política de privacidad'), '.')));
      return;
    }
    const cached = getProfile();
    const own = !!(cached && cached.email === acc.email);
    const hello = el('strong');
    const drawHello = () => { hello.textContent = displayName(acc); };
    drawHello();
    const stats = el('div.perfil-stats', { 'aria-live': 'polite' });
    const drawStats = (t) => {
      if (!t) { stats.replaceChildren(el('p.help', {}, 'Cargando tus batallas…')); return; }
      const tile = (n, label) => el('div.perfil-stat', {}, el('strong', {}, fmtInt(n)), el('span', {}, label));
      stats.replaceChildren(...[
        tile(t.batallas, t.batallas === 1 ? 'batalla' : 'batallas'),
        tile(t.ganadas, t.ganadas === 1 ? 'ganada' : 'ganadas'),
        tile(t.bajas, 'bajas tuyas'),
        tile(t.puntos, 'puntos'),
        tile(t.mejor, 'mejor puntaje'),
        t.batallas ? null : el('p.help.perfil-none', {}, `Todavía no tenés batallas guardadas. Jugá «Jugar en equipo ${TEAM_SIZE} vs ${TEAM_SIZE}» desde la portada con tu cuenta y acá se van sumando.`),
      ].filter(Boolean));
    };
    const host = el('div');
    let editor = null;
    const mount = () => { editor = avatarEditor({ onSaved: drawHello }); host.replaceChildren(editor.el); };
    wrap.replaceChildren(
      el('div.perfil-head', {},
        el('p', {}, '¡Hola, ', hello, '!'),
        el('p.help', {}, acc.email, ' · ', el('button.link-btn', { type: 'button', onclick: () => { logout(); render(); } }, 'Usar otra cuenta'))),
      el('h2', {}, 'Tus batallas'),
      stats,
      el('h2', {}, 'Tu soldado'),
      el('p.help', {}, 'Arrastralo con el mouse o el dedo para verlo de todos lados. El arma, la tolva y los guantes que elijas los ves también al jugar.'),
      host);
    drawStats(own ? cached.totales : null);
    if (own) mount();
    loadProfile().then((np) => {
      drawStats(np.totales);
      drawHello();
      const changed = !own || np.apodo !== cached.apodo || JSON.stringify(np.avatar) !== JSON.stringify(cached.avatar);
      if (!editor || (changed && !editor.isDirty())) mount();
    }).catch((e) => {
      if (!getAccount()) { render(); return; } // venció la sesión: vuelve a pedir que entre
      stats.replaceChildren(el('p.voucher-err', {}, e.message));
      if (!editor) mount();
    });
  };
  render();
  return wrap;
}
