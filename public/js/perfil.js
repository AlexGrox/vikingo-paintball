/* ==========================================================================
   «Mi perfil» (/perfil/): el jugador entra o crea su cuenta (Google o correo, ver cuenta.js), elige su alias
   único, ve su jerarquía, sus batallas y puntajes del juego en equipo y arma su soldado 3D (avatar.js). El
   mismo editor se abre en una ventana desde el juego (al registrarse, o con «Armá tu soldado»). Los datos
   van al registro (cuenta.js).
   ========================================================================== */
import { el, modal } from './ui.js';
import { getAccount, getProfile, loadProfile, saveProfile, logout, displayName, accountFlow, aliasField, rankOf, rankIcon } from './cuenta.js';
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
    let aliasOk = !!savedApodo;
    const af = aliasField({ value: savedApodo, uid: acc?.uid, label: 'Tu alias', onChange: (ok) => { aliasOk = ok; sync(); } });
    const apodo = af.input;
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
      saveBtn.disabled = !isDirty() || (apodo.value.trim() !== savedApodo && !aliasOk);
    }
    apodo.addEventListener('input', () => { status.textContent = ''; sync(); });
    saveBtn.onclick = async () => {
      saveBtn.disabled = true;
      status.textContent = 'Guardando…';
      try {
        if (apodo.value.trim() !== savedApodo && !(await af.ok())) throw new Error('Elegí otro alias.');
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
        af.el,
        el('p.help', {}, 'Es el nombre con el que aparecés en el juego y en el ranking. Es único: de 3 a 16 letras o números, sin espacios.'),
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
    wrap.append(el('p.help', {}, 'Acá cada jugador entra o crea su cuenta (con Google o con su correo), elige su alias, ve su jerarquía, sus batallas y puntajes y arma su soldado 3D. No hay nada para editar.'));
    return wrap;
  }
  const render = () => {
    const box = el('div.perfil-login');
    wrap.replaceChildren(box);
    accountFlow(box, (acc) => { trackEvent('perfil_login'); loggedIn(acc); }, {
      intro: el('p', {}, el('strong', {}, 'Creá tu cuenta gratis o entrá'), ' para sumar puntos, subir de jerarquía, aparecer en el ranking y armar tu soldado: camuflaje, chaleco, máscara, visor, guantes, borceguíes, arma y tolva.'),
    });
  };
  function loggedIn(acc) {
    const cached = getProfile();
    const own = !!(cached && cached.email === acc.email);
    const hello = el('strong');
    const drawHello = () => { hello.textContent = displayName(acc); };
    drawHello();
    const rank = el('p.perfil-rank');
    const stats = el('div.perfil-stats', { 'aria-live': 'polite' });
    const drawStats = (t) => {
      if (!t) { rank.replaceChildren(); stats.replaceChildren(el('p.help', {}, 'Cargando tus batallas…')); return; }
      const r = rankOf(t.puntos);
      rank.replaceChildren(el('span.perfil-badge', { 'aria-hidden': 'true' }, rankIcon(r)), ' Jerarquía: ', el('strong', {}, r.name),
        r.next ? el('span.help', {}, ` · te faltan ${fmtInt(r.next.from - (t.puntos || 0))} puntos para ${r.next.name} `, rankIcon(r.next)) : el('span.help', {}, ' · ¡la más alta!'));
      const tile = (n, label) => el('div.perfil-stat' + (typeof n === 'string' ? '.text' : ''), {}, el('strong', {}, typeof n === 'string' ? n : fmtInt(n)), el('span', {}, label));
      stats.replaceChildren(...[
        tile(t.batallas, t.batallas === 1 ? 'batalla' : 'batallas'),
        tile(t.ganadas, t.ganadas === 1 ? 'ganada' : 'ganadas'),
        tile(t.bajas, 'bajas tuyas'),
        tile(t.puntos, 'puntos'),
        tile(t.mejor, 'mejor puntaje'),
        t.corazones > 0 ? tile(t.corazones, t.corazones === 1 ? '❤️ corazón del público' : '❤️ corazones del público') : null,
        t.segundos > 0 && t.segundos < 1e8 ? tile(fmtTime(t.segundos), 'tiempo jugado') : null,
        t.batallas ? null : el('p.help.perfil-none', {}, `Todavía no tenés batallas guardadas. Jugá «Jugar en equipo ${TEAM_SIZE} vs ${TEAM_SIZE}» desde la portada con tu cuenta y acá se van sumando.`),
      ].filter(Boolean));
    };
    const games = el('div.perfil-games', { 'aria-live': 'polite' });
    const drawGames = (list) => {
      if (!list) { games.replaceChildren(el('p.help', {}, 'Cargando tus partidas…')); return; }
      if (!list.length) { games.replaceChildren(el('p.help', {}, 'Acá vas a ver tus últimas 20 batallas.')); return; }
      games.replaceChildren(el('div.table-wrap', {}, el('table.data.games-table', {},
        el('thead', {}, el('tr', {}, ...['Fecha', 'Modo', 'Resultado', 'Bajas', '❤️', 'Duración', 'Puntos'].map((h) => el('th', { scope: 'col' }, h)))),
        el('tbody', {}, ...list.map((g) => el('tr', {},
          el('td', {}, fmtDate(g.fecha)),
          el('td', {}, g.modo === 'Con amigos' ? '👥 Con amigos' : '🤖 Solitario'),
          el('td', {}, el('span.game-res.' + resClass(g.resultado), {}, g.resultado)),
          el('td.num', {}, fmtInt(g.bajas)),
          el('td.num', { title: 'Corazones que te mandaron los espectadores' }, g.corazones ? fmtInt(g.corazones) : '—'),
          el('td.num', {}, fmtTime(g.segundos)),
          el('td.num', {}, el('strong', {}, fmtInt(g.puntos)))))))));
    };
    const host = el('div');
    let editor = null;
    const mount = () => { editor = avatarEditor({ onSaved: drawHello }); host.replaceChildren(editor.el); };
    wrap.replaceChildren(
      el('div.perfil-head', {},
        el('p', {}, '¡Hola, ', hello, '!'),
        el('p.help', {}, acc.email, ' · ', el('button.link-btn', { type: 'button', onclick: () => { logout(); render(); } }, 'Usar otra cuenta'))),
      rank,
      el('h2', {}, 'Tus batallas'),
      stats,
      el('h2', {}, 'Tu soldado y tu alias'),
      el('p.help', {}, 'Arrastralo con el mouse o el dedo para verlo de todos lados. El arma, la tolva y los guantes que elijas los ves también al jugar.'),
      host,
      el('h2', {}, 'Mis partidas'),
      games,
      el('p.help', {}, 'Mirá cómo vas contra los demás en el ', el('a', { href: '/ranking/#juego' }, 'ranking del juego'), '.'));
    drawStats(own ? cached.totales : null);
    drawGames(own && cached.partidas ? cached.partidas : null);
    if (own) mount();
    loadProfile({ partidas: true }).then((np) => {
      drawStats(np.totales);
      drawGames(np.partidas || []);
      drawHello();
      const changed = !own || np.apodo !== cached.apodo || JSON.stringify(np.avatar) !== JSON.stringify(cached.avatar);
      if (!editor || (changed && !editor.isDirty())) mount();
    }).catch((e) => {
      if (!getAccount()) { render(); return; } // venció la sesión y no se pudo renovar: vuelve a pedir que entre
      stats.replaceChildren(el('p.voucher-err', {}, e.message));
      games.replaceChildren();
      if (!editor) mount();
    });
  }
  render();
  return wrap;
}

/** «11/12 18:30» */
function fmtDate(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const p2 = (v) => String(v).padStart(2, '0');
  return `${p2(d.getDate())}/${p2(d.getMonth() + 1)} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
const resClass = (r) => ({ Ganada: 'win', Perdida: 'loss', Empate: 'tie' }[r] || 'quit');

/** Tiempo jugado: «1 h 05 min» o «12 min» */
function fmtTime(secs) {
  const m = Math.round(secs / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`;
}
