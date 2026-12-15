/* ==========================================================================
   Ranking «En el juego» (pestaña de la sección Ranking): automático, sale de la planilla
   (acción «ranking» del Apps Script). Dos vistas: «Este mes» e «Histórico».
   Orden: puntos, después ganadas, después tiempo jugado. Columnas: puesto, insignia,
   alias, soldado en miniatura, puntos, ganadas, partidas y tiempo jugado. Nunca el correo.
   Abajo, «Los más queridos por el público»: los que más corazones recibieron de los espectadores.
   ========================================================================== */
import { el } from './ui.js';
import { gameRanking, rankIcon, getAccount, getProfile } from './cuenta.js';
import { aliasKey } from './fb.js';

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const n = (v) => Number(v || 0).toLocaleString('es-AR');
const cache = {}; // vista → respuesta ya llegada (mientras dure la visita)
const pending = {}; // vista → pedido en curso
const SAVE_KEY = 'vp-rk-'; // + vista: el último ranking visto en este navegador (se muestra al instante mientras llega el nuevo)
const SAVE_MS = 30 * 24 * 3600 * 1000;

/** Pide el ranking a la planilla (una sola vez por vista aunque lo pidan varios) y lo guarda en el navegador */
function load(vista) {
  if (cache[vista]) return Promise.resolve(cache[vista]);
  if (!pending[vista]) {
    pending[vista] = gameRanking(vista).then((r) => {
      cache[vista] = r;
      try { localStorage.setItem(SAVE_KEY + vista, JSON.stringify({ at: Date.now(), r })); } catch { /* sin almacenamiento */ }
      return r;
    }).finally(() => { delete pending[vista]; });
  }
  return pending[vista];
}
/** Adelanta el pedido (al abrir la sección Ranking, antes de tocar «En el juego»): la planilla tarda unos segundos */
export function prefetch(vista = 'mes') {
  load(vista).catch(() => { /* se reintenta al abrir la pestaña */ });
}
/** El último ranking guardado de esa vista (el del mes, solo si es de este mes) */
function saved(vista) {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY + vista));
    if (!s || !s.r || Date.now() - s.at > SAVE_MS) return null;
    const d = new Date(), mes = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (vista === 'mes' && String(s.r.mes) !== mes) return null;
    return s.r;
  } catch { return null; }
}

/** «3 h 05 min», «12 min» */
export function fmtTime(secs) {
  const m = Math.round((Number(secs) || 0) / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`;
}

/** El panel de la pestaña (se arma una vez y carga la vista elegida) */
export function gameRankingPanel() {
  const root = el('div.rk-juego');
  const body = el('div.rk-body', { 'aria-live': 'polite' });
  const views = [['mes', 'Este mes'], ['historico', 'Histórico']];
  const btns = views.map(([k, label]) => el('button.rk-view', { type: 'button', 'aria-pressed': 'false', onclick: () => show(k) }, label));
  root.append(
    el('p.rk-intro', {}, 'Los mejores del juego «Jugar en equipo» de esta página. Para aparecer, ',
      el('a', { href: '/perfil/' }, 'creá tu cuenta'), ' y jugá: cada batalla suma puntos.'),
    el('div.rk-views', { role: 'group', 'aria-label': 'Período' }, ...btns),
    body
  );
  let current = '';
  async function show(vista) {
    current = vista;
    views.forEach(([k], i) => btns[i].setAttribute('aria-pressed', String(k === vista)));
    if (cache[vista]) { body.replaceChildren(...render(cache[vista])); return; }
    // mientras llega el ranking nuevo, el último que se vio en este navegador (con el aviso «Actualizando…»)
    const old = saved(vista);
    const note = el('p.help.rk-updating', {}, old ? 'Actualizando…' : 'Cargando el ranking…');
    body.replaceChildren(note, ...(old ? render(old) : []));
    try {
      const r = await load(vista);
      if (current !== vista) return;
      if (old && old.actualizado === r.actualizado) note.remove(); // no cambió nada: queda la que ya se ve
      else body.replaceChildren(...render(r));
    } catch (e) {
      if (current !== vista) return;
      const retry = el('button.link-btn', { type: 'button', onclick: () => show(vista) }, 'Probar de nuevo');
      if (old) note.replaceChildren('No se pudo actualizar: es el último ranking que viste. ', retry);
      else body.replaceChildren(el('p.voucher-err', {}, e.message), retry);
    }
  }
  show('mes');
  return root;
}

function render(r) {
  const out = [];
  if (r.vista === 'mes' && r.mes) {
    const m = MESES[Number(String(r.mes).slice(4)) - 1] || '';
    out.push(el('p.rk-period', {}, `Ranking de ${m} de ${String(r.mes).slice(0, 4)}: arranca de cero cada mes.`));
  }
  // tu puesto (con cuenta y alias), aunque no estés entre los primeros
  const acc = getAccount(), p = getProfile();
  const mine = p && acc && p.email === acc.email && p.registrado && p.apodo ? aliasKey(p.apodo) : '';
  if (mine) {
    const pos = r.puestos && r.puestos[mine];
    out.push(el('p.rk-mine', {}, pos ? ['Tu puesto: ', el('strong', {}, `${pos[0]}.º`), ` de ${n(r.total)}, con ${n(pos[1])} puntos.`]
      : r.vista === 'mes' ? 'Todavía no jugaste este mes: tu primera batalla te pone en la tabla.' : 'Jugá tu primera batalla para aparecer en la tabla.'));
  }
  if (!r.filas || !r.filas.length) {
    out.push(el('p.empty', {}, r.vista === 'mes' ? 'Este mes todavía nadie jugó con cuenta. ¡Podés ser el primero!' : 'Todavía nadie jugó con cuenta. ¡Podés ser el primero!'));
    return out;
  }
  const thumbs = [];
  const rows = r.filas.map((f) => {
    const icon = rankIcon(f.jerarquia);
    const img = el('img.rk-thumb', { alt: '', width: 44, height: 44, loading: 'lazy', hidden: true });
    thumbs.push([img, f.avatar]);
    const me = mine && aliasKey(f.alias) === mine;
    return el('tr' + (me ? '.rk-me' : ''), {},
      el('td.rk-pos', {}, f.pos <= 3 ? ['🥇', '🥈', '🥉'][f.pos - 1] : `${f.pos}`),
      el('td.rk-who', {},
        el('span.rk-av', {}, img),
        el('span.rk-name', {}, el('span.rk-badge', { title: f.jerarquia || '', 'aria-label': f.jerarquia || '' }, icon), ' ', el('strong', {}, f.alias),
          el('small.rk-rank', {}, f.jerarquia || ''))),
      el('td.rk-num', {}, n(f.puntos)),
      el('td.rk-num', {}, n(f.ganadas)),
      el('td.rk-num', {}, n(f.batallas)),
      el('td.rk-num.rk-time', {}, fmtTime(f.segundos)));
  });
  out.push(el('div.table-wrap', {}, el('table.data.rk-table', {},
    el('thead', {}, el('tr', {},
      el('th', { scope: 'col' }, '#'), el('th', { scope: 'col' }, 'Jugador'), el('th', { scope: 'col' }, 'Puntos'),
      el('th', { scope: 'col' }, 'Ganadas'), el('th', { scope: 'col' }, 'Partidas'), el('th', { scope: 'col' }, 'Tiempo jugado'))),
    el('tbody', {}, ...rows))));
  out.push(el('p.help.rk-note', {}, 'Orden: puntos; si empatan, partidas ganadas; si siguen empatados, tiempo jugado. Se actualiza cada 5 minutos.'));
  out.push(...loved(r, mine));
  drawThumbs(thumbs);
  return out;
}

/** «Los más queridos por el público»: corazones que mandaron los espectadores en «Jugar online» */
function loved(r, mine) {
  const list = r.queridos || [];
  const head = el('h3.rk-loved-title', {}, '❤️ Los más queridos por el público');
  const help = el('p.help', {}, 'Los corazones los mandan los espectadores que miran las partidas públicas de «Jugar online».');
  if (!list.length) {
    return [head, help, el('p.empty', {}, r.vista === 'mes' ? 'Este mes todavía nadie recibió corazones.' : 'Todavía nadie recibió corazones.')];
  }
  let pos = 0;
  return [head, help, el('ol.rk-loved', {}, ...list.map((f, i) => {
    if (!i || list[i - 1].corazones !== f.corazones) pos = i + 1;
    return el('li' + (mine && aliasKey(f.alias) === mine ? '.rk-me' : ''), {},
      el('span.rk-pos', {}, pos <= 3 ? ['🥇', '🥈', '🥉'][pos - 1] : String(pos)),
      el('span.rk-name', {}, el('span.rk-badge', { title: f.jerarquia || '', 'aria-label': f.jerarquia || '' }, rankIcon(f.jerarquia)), ' ', el('strong', {}, f.alias)),
      el('span.rk-hearts', {}, '❤️ ' + n(f.corazones)));
  }))];
}

/** Soldados en miniatura: un solo visor 3D saca la foto de cada avatar (los repetidos se reusan) */
async function drawThumbs(list) {
  if (!list.length) return;
  try {
    const { avatarSnapshots } = await import('./avatar.js');
    const urls = await avatarSnapshots(list.map(([, a]) => a), 88);
    list.forEach(([img], i) => { if (urls[i]) { img.src = urls[i]; img.hidden = false; } });
  } catch (e) {
    console.warn('Miniaturas no disponibles', e);
  }
}
