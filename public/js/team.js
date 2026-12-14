/* ==========================================================================
   Juego «Jugar en equipo» (6 contra 6 en la computadora, 3 contra 3 en el celular: TEAM_SIZE) — reemplaza al botón
   del voucher.
   - Vos y tus compañeros (brazalete rojo) contra los del equipo azul, en el campo en rombo con una bandera en cada
     punta (squad.js); algunos de cada equipo rodean el campo por atrás de la cabaña y de la Tienda.
   - Un impacto elimina y suma una baja al equipo que tiró (las de tus compañeros suman a tu equipo).
     El eliminado camina hasta su bandera y ahí recupera la vida; recién entonces vuelve a disparar.
   - La partida dura 5 minutos: gana el equipo con más bajas (si empatan, es empate).
   - Mientras dura se camina por el campo (walk.js), suena la música y los carteles no navegan.
   - Botón «Salir»: pausa la partida y pregunta «¿Deseas salir del juego?»; si sale, termina sin resultado.
   - A Google Analytics van solo eventos (inicio, resultado y salida antes de tiempo).
   - Bolitas: 100 por partida, en un termómetro abajo a la derecha (verde → rojo). Sin bolitas no se dispara;
     se recargan solas parado frente al mostrador de la Tienda o a la mesa de la cabaña (donde están los frascos de
     bolitas: si los rivales cuidan la Tienda, queda la cabaña). Después de
     llenar las 100, se puede volver a recargar recién cuando quedan 15 o menos.
   - Quien entra con Google (opcional, cuenta.js) guarda cada batalla y sus puntajes en la planilla
     del dueño; al final ve los puntos de la partida y sus totales.
   ========================================================================== */
import { el, modal, toast } from './ui.js';
import { trackEvent } from './analytics.js';
import { floatMessage } from './screen-splats.js';
import { logEvent, who, clearEvents } from './eventlog.js';
import { createMinimap } from './minimap.js';
import { accountPanel, getAccount, battleStart, battleEnd, loadProfile, matchStart, matchEnd, rankOf, rankIcon, getProfile } from './cuenta.js';
import { openAvatarDialog } from './perfil.js';
import { TEAM_SIZE, IS_MOBILE } from './device.js';
import { LEVELS, LEVEL_NAME } from './niveles.js';

const SECONDS = 300;
const LABEL = `Jugar en equipo ${TEAM_SIZE} vs ${TEAM_SIZE}`;
const NUM = { 2: 'dos', 3: 'tres', 5: 'cinco', 6: 'seis' };

let scene = () => null;
let onStartCb = null;
let onEndCb = null;
let goTo = () => {};
let onResumeCb = null;
let btn = null;
let hud = null;
let status = null;
let stats = null;
let exitBtn = null;
let ammo = null; // termómetro de bolitas { root, fill, num }
let emptyMsgAt = 0;
let board = null; // tabla de bajas de cada jugador (Tab, o el botón 📋 en el celular)
let boardT = 0;
let minimap = null; // arriba a la izquierda: el campo desde arriba (minimap.js)
let game = null; // { endAt, startedAt, timer, over, score: { red, blue }, mine, deaths, out, pausedAt, pausedTotal, tokenP }

export function initTeam({ getScene, onStart, onEnd, onResume, navigate }) {
  scene = getScene;
  onResumeCb = onResume;
  onStartCb = onStart;
  onEndCb = onEnd;
  goTo = navigate;
  btn = el('button#team-btn', { type: 'button', onclick: introDialog },
    el('span.vb-icon', { 'aria-hidden': 'true' }, '⚔️'), 'Jugar contra la IA');
  hud = el('div#team-hud', { hidden: true, 'aria-live': 'polite' });
  status = el('div#team-status', { hidden: true, role: 'status' });
  // el botón queda fijo en el contador (solo se renuevan los números: así no se pierde un toque a mitad de camino)
  stats = el('div.th-stats');
  exitBtn = el('button.th-exit', { type: 'button', onclick: exitDialog, title: 'Terminar la partida' }, 'Salir ✕');
  // tabla de bajas: mientras se mantiene apretado Tab (PC) o el botón 📋 (celular)
  board = el('div#score-board', { hidden: true, 'aria-live': 'polite' });
  const boardBtn = el('button.th-board', { type: 'button', title: 'Bajas de cada jugador (mantené apretado)', 'aria-label': 'Bajas de cada jugador' }, '📋');
  boardBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); boardBtn.setPointerCapture?.(e.pointerId); showBoard(true); });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) boardBtn.addEventListener(t, () => showBoard(false));
  boardBtn.addEventListener('contextmenu', (e) => e.preventDefault());
  addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || !game || game.over || e.target?.closest?.('.modal')) return;
    e.preventDefault(); // Tab no salta entre botones durante la partida
    if (!e.repeat) showBoard(true);
  });
  addEventListener('keyup', (e) => { if (e.key === 'Tab') showBoard(false); });
  addEventListener('blur', () => showBoard(false));
  hud.append(stats, boardBtn, exitBtn);
  // termómetro de bolitas: el tubo se vacía y pasa de verde a rojo; en el bulbo, cuántas quedan
  const fill = el('div.am-fill'), num = el('span.am-num', {}, '100');
  ammo = {
    root: el('div#ammo-meter', { hidden: true, role: 'meter', 'aria-label': 'Bolitas que te quedan', 'aria-valuemin': '0', 'aria-valuemax': '100' },
      el('div.am-tube', {}, fill, el('div.am-glass')), el('div.am-bulb', {}, num), el('div.am-label', {}, 'bolitas')),
    fill, num,
  };
  minimap = createMinimap();
  document.querySelector('#hud').append(btn, hud, status, ammo.root, board, minimap.el);
  refresh();
  return { requestExit: exitDialog };
}

function refresh() {
  if (btn) btn.hidden = !scene()?.team || !!game;
}
export { refresh as refreshTeamButton };

/** Cuenta de Google en el cartel de inicio: al entrar por primera vez se abre el editor del soldado */
function introAccount() {
  let panel = null;
  const onEditAvatar = () => openAvatarDialog();
  const box = el('div');
  const mount = () => { panel = accountPanel(onLogin, { onEditAvatar }); box.replaceChildren(panel); };
  async function onLogin(acc) {
    if (!acc) return;
    try {
      const p = await loadProfile();
      mount(); // con el apodo y el botón del soldado al día
      if (!p.avatar && box.isConnected) openAvatarDialog({ first: true });
    } catch (e) {
      console.warn('Perfil no disponible', e.message);
    }
  }
  mount();
  return box;
}

/* Dificultad de las IA de la partida contra la computadora: por equipo (tus compañeros y los rivales) o una por una.
   Se recuerda en este navegador. */
const LEVELS_KEY = 'vp_ia_niveles';
function savedLevels() {
  const n = { red: TEAM_SIZE - 1, blue: TEAM_SIZE };
  let v = null;
  try { v = JSON.parse(localStorage.getItem(LEVELS_KEY)); } catch { /* sin almacenamiento */ }
  const fix = (t) => Array.from({ length: n[t] }, (_, k) => (LEVELS.includes(v?.[t]?.[k]) ? v[t][k] : 'media'));
  return { red: fix('red'), blue: fix('blue') };
}
function levelsPicker(levels) {
  const save = () => { try { localStorage.setItem(LEVELS_KEY, JSON.stringify(levels)); } catch { /* modo privado */ } };
  const box = el('div.ia-levels');
  const draw = () => {
    const row = (t, label) => {
      const all = levels[t].every((l) => l === levels[t][0]) ? levels[t][0] : null; // todo el equipo igual
      return el('div.ia-lv-row', {}, el('span.ia-lv-label.' + t, {}, label),
        el('div.ia-lv-chips', { role: 'group', 'aria-label': `Dificultad: ${label}` }, LEVELS.map((l) =>
          el('button.ia-lv' + (all === l ? '.on' : ''), { type: 'button', 'aria-pressed': String(all === l), onclick: () => { levels[t].fill(l); save(); draw(); } }, LEVEL_NAME[l]))));
    };
    const one = (t) => levels[t].map((l, k) => el('label.ia-lv-one', {}, `IA ${k + 1}`,
      el('select', { 'aria-label': `Dificultad de la IA ${k + 1} (${t === 'red' ? 'compañero' : 'rival'})`, onchange: (e) => { levels[t][k] = e.target.value; save(); draw(); } },
        LEVELS.map((x) => el('option', { value: x, selected: x === l }, LEVEL_NAME[x])))));
    const details = el('details.ia-lv-each', { open: box.dataset.open === '1', ontoggle: (e) => { box.dataset.open = e.target.open ? '1' : ''; } },
      el('summary', {}, 'Elegir la dificultad de cada IA'),
      el('div.ia-lv-grid', {}, el('div', {}, el('strong.team-red', {}, 'Compañeros'), ...one('red')), el('div', {}, el('strong.team-blue', {}, 'Rivales'), ...one('blue'))));
    box.replaceChildren(el('p.ia-lv-title', {}, el('strong', {}, 'Dificultad de la computadora')), row('red', 'Tus compañeros'), row('blue', 'Rivales'), details);
  };
  draw();
  return box;
}

function introDialog() {
  const levels = savedLevels();
  modal({
    title: LABEL,
    body: el('div.voucher-intro', {},
      el('p', {}, 'Tu equipo es el ', el('strong.team-red', {}, 'rojo'), `: vos y tus ${NUM[TEAM_SIZE - 1]} compañeros (brazalete rojo y flecha roja). Juegan contra los ${NUM[TEAM_SIZE]} jugadores del `,
        el('strong.team-blue', {}, 'equipo azul'), ', marcados con una flecha azul. Algunos rodean el campo por atrás de la cabaña y de la Tienda: ¡cuidá los costados!'),
      el('p', {}, 'Cada impacto es una baja para el equipo que tiró. El eliminado tiene que volver caminando a su bandera para recuperar la vida: la tuya es la roja, detrás de donde arrancás.'),
      el('p', {}, `La partida dura ${SECONDS / 60} minutos y gana el equipo con más bajas.`),
      el('p', {}, 'Tenés 100 bolitas (abajo a la derecha). Cuando te queden 15 o menos, parate frente al mostrador de la Tienda ',
        '—el puesto de toldo a rayas, a la derecha del campo— (o metete detrás del mostrador) o frente a la mesa de la cabaña, a la izquierda, ',
        el('strong', {}, 'donde están los frascos de bolitas'), ', y se recargan solas. Con más de 15 no se puede recargar: cuidalas.'),
      el('p.help', {}, 'Movete para esquivar las bolas y cubrite detrás de los bidones, la torre y la caja. El límite del campo es el cerco de yuyos altos.'),
      levelsPicker(levels),
      introAccount()
    ),
    actions: [
      { label: 'Ahora no', variant: 'ghost', onClick: (cl) => cl() },
      { label: '¡Empezar!', onClick: (cl) => { cl(); startGame(levels); } },
    ],
  });
}

async function startGame(levels = savedLevels()) {
  const s = scene();
  if (!s?.team || game) return;
  btn.disabled = true;
  try {
    await s.team.start({ levels });
  } catch (e) {
    console.warn('No se pudo empezar el juego en equipo', e);
    toast('No se pudo cargar el juego. Probá de nuevo en unos segundos.', 'err', 4000);
    btn.disabled = false;
    return;
  }
  btn.disabled = false;
  const now = performance.now();
  game = { startedAt: now, endAt: now + SECONDS * 1000, timer: setInterval(tick, 250), over: false, score: { red: 0, blue: 0 }, mine: 0, deaths: 0, out: false, pausedAt: 0, pausedTotal: 0,
    tokenP: battleStart() }; // con cuenta de Google: permiso para guardar la batalla (si falla, se juega igual)
  // toda partida (con o sin cuenta) queda anotada en la planilla del dueño, hoja «Partidas en solitario»
  const g = game;
  g.matchP = matchStart({ tipo: 'solitario', tamano: TEAM_SIZE, celular: IS_MOBILE });
  g.matchP.then((id) => { g.matchId = id; });
  s.team.onEvent = onEvent;
  s.setNavLocked(true);
  onStartCb && onStartCb();
  trackEvent('equipo_inicio');
  refresh();
  hud.hidden = false;
  ammo.root.hidden = false;
  drawAmmo(s.team.ammo ?? 100);
  minimap.start(s.team.mapStatic(), () => s.team.mapInfo());
  tick();
  clearEvents();
  floatMessage('¡A jugar!');
}

/* ---------- partida en línea (netgame.js) ----------
   La misma pantalla (reloj, marcador, bolitas y avisos) con tu bando, el reloj del servidor y el marcador de la sala.
   La partida en línea no se pausa; las bajas y el resultado los maneja netgame.js. */
/** side: 'red' | 'blue'; ai: IA de cada equipo que mueve esta compu ({ red, blue }) o null; endAt: fin (performance.now);
 *  hooks: { onEvent(tipo, datos), onExit(), onFinish() } */
export async function startOnlineGame({ side, ai = null, slot = 0, endAt, levels = null, hooks }) {
  const s = scene();
  if (!s?.team || game) return false;
  await s.team.start({ side, ai, slot, levels });
  const now = performance.now();
  game = { online: { side, ...hooks }, startedAt: now, endAt, timer: setInterval(tick, 250), over: false, score: { red: 0, blue: 0 }, mine: 0, deaths: 0, out: false, pausedAt: 0, pausedTotal: 0 };
  s.team.onEvent = onEvent;
  s.setNavLocked(true);
  onStartCb && onStartCb();
  refresh();
  hud.hidden = false;
  ammo.root.hidden = false;
  drawAmmo(s.team.ammo ?? 100);
  minimap.start(s.team.mapStatic(), () => s.team.mapInfo());
  tick();
  clearEvents();
  floatMessage('¡A jugar!');
  return true;
}
/** El marcador de la sala (lo calcula netgame.js con las bajas de todos) */
export function setOnlineScore({ red, blue, mine, deaths }) {
  if (!game?.online) return;
  Object.assign(game.score, { red, blue });
  game.mine = mine;
  game.deaths = deaths;
  tick();
}
/** Cuántos espectadores miran la partida en línea (se muestra «👁 3» al lado del marcador) */
export function setOnlineViewers(n) {
  if (!game?.online || game.viewers === n) return;
  game.viewers = n;
  tick();
}
/** Termina la partida en línea desde afuera (la sala se cerró, o te fuiste) */
export function endOnlineGame() {
  if (!game?.online) return;
  clearInterval(game.timer);
  end();
}

/** Botón «Salir»: pausa la partida y pregunta antes de terminarla (en línea no se pausa: los demás siguen) */
function exitDialog() {
  const s = scene();
  if (!game || game.over || game.pausedAt) return;
  if (game.online) {
    const g = game;
    let leaving = false;
    modal({
      title: '¿Salir de la partida?',
      body: el('p.help', {}, 'Tus compañeros siguen jugando sin vos y esta partida no te suma puntos.'),
      actions: [
        { label: 'Seguir jugando', variant: 'ghost', onClick: (cl) => cl() },
        { label: 'Salir', onClick: (cl) => { leaving = true; cl(); } },
      ],
      onClose: () => {
        if (!leaving) { onResumeCb && onResumeCb(); return; }
        if (game !== g) return;
        clearInterval(g.timer);
        end();
        g.online.onExit?.();
      },
    });
    return;
  }
  game.pausedAt = performance.now();
  s.team.setPaused(true);
  let leaving = false;
  modal({
    title: '¿Deseas salir del juego?',
    body: el('p.help', {}, 'La partida termina acá y no cuenta el resultado.'),
    actions: [
      { label: 'Seguir jugando', variant: 'ghost', onClick: (cl) => cl() },
      { label: 'Salir', onClick: (cl) => { leaving = true; cl(); } },
    ],
    // se cierra también con Escape o tocando afuera: en ese caso sigue la partida. La reanudación va un instante
    // después: el mismo Esc que cierra el cartel no tiene que volver a abrirlo (walk.js también escucha Esc)
    onClose: () => {
      if (leaving) return quit();
      onResumeCb && onResumeCb(); // dentro del clic: el navegador deja volver a capturar el ratón
      setTimeout(resume, 0);
    },
  });
}

function resume() {
  if (!game?.pausedAt) return;
  const paused = performance.now() - game.pausedAt;
  game.endAt += paused; // el reloj no corrió mientras estuvo el cartel
  game.pausedTotal += paused;
  game.pausedAt = 0;
  scene()?.team?.setPaused(false);
  tick();
}

function quit() {
  const g = game;
  if (!g) return;
  clearInterval(g.timer);
  trackEvent('equipo_salir', { bajas_equipo: g.score.red, bajas_azul: g.score.blue, bajas_propias: g.mine, segundos: playedSeconds(g) });
  saveBattle(g, true); // queda anotada como abandonada (sin puntos)
  logMatch(g, 'salio');
  end();
}

/** Segundos jugados, sin contar las pausas */
function playedSeconds(g) {
  return Math.round(((g.pausedAt || performance.now()) - g.startedAt - g.pausedTotal) / 1000);
}

/** Completa la fila de la partida en el registro (una sola vez). fin: 'completa' | 'salio' | 'cerro' */
function logMatch(g, fin, beacon = false) {
  if (g.logged || !g.matchP) return;
  g.logged = true;
  const data = { tipo: 'solitario', fin, rojo: g.score.red, azul: g.score.blue, propias: g.mine, eliminado: g.deaths,
    segundos: fin === 'completa' ? SECONDS : playedSeconds(g) };
  if (beacon) matchEnd(g.matchId, data, true); // la página se cierra: no se puede esperar al ID
  else g.matchP.then((id) => matchEnd(id, data));
}
// cerrar la pestaña o irse a otra página en medio de la partida
addEventListener('pagehide', () => { if (game && !game.over) logMatch(game, 'cerro', true); });

/** Anota la batalla en la planilla (solo con cuenta de Google). Devuelve la respuesta del registro o null. */
async function saveBattle(g, abandoned) {
  const token = await g.tokenP;
  if (!token) return null;
  const r = await battleEnd(token, {
    rojo: g.score.red, azul: g.score.blue, propias: g.mine, eliminado: g.deaths,
    segundos: abandoned ? playedSeconds(g) : SECONDS, abandonada: abandoned,
  });
  if (!r.ok) console.warn('No se guardó la batalla:', r.error);
  return r.ok ? r : null;
}

/** Termómetro: altura y color según las bolitas que quedan (100 = verde, 0 = rojo) */
function drawAmmo(left) {
  const max = scene()?.team?.ammoMax || 100;
  const k = Math.max(0, Math.min(1, left / max));
  const color = `hsl(${Math.round(120 * k)}, 85%, ${Math.round(44 + 6 * (1 - k))}%)`;
  ammo.fill.style.height = `${k * 100}%`;
  ammo.root.style.setProperty('--am-color', color);
  ammo.num.textContent = String(left);
  ammo.root.setAttribute('aria-valuenow', String(left));
  ammo.root.classList.toggle('low', left > 0 && k <= 0.2);
  ammo.root.classList.toggle('empty', left <= 0);
}

function arrowFor(angle) {
  const a = ((angle % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI; // -π..π
  return ['⬇️', '↙️', '⬅️', '↖️', '⬆️', '↗️', '➡️', '↘️', '⬇️'][Math.round((a + Math.PI) / (Math.PI / 4))];
}

function tick() {
  if (!game) return;
  const left = game.over ? game.leftAtEnd : Math.max(0, game.endAt - (game.pausedAt || performance.now()));
  const s = Math.ceil(left / 1000);
  const blueMine = game.online?.side === 'blue';
  stats.replaceChildren(
    el('span.vh-time' + (s <= 10 && !game.over ? '.urgent' : ''), {}, `⏱ ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`),
    el('span.th-mine', { title: blueMine ? 'Bajas del equipo rojo' : 'Bajas de tu equipo' }, `🔴 ${game.score.red}`),
    el('span.th-blue' + (blueMine ? '.yours' : ''), { title: blueMine ? 'Bajas de tu equipo' : 'Bajas del equipo azul' }, `🔵 ${game.score.blue}`),
    game.viewers > 0 ? el('span.th-viewers', { title: game.viewers === 1 ? 'Una persona está mirando la partida' : `${game.viewers} personas están mirando la partida` }, `👁 ${game.viewers}`) : ''
  );
  exitBtn.hidden = game.over;
  // eliminado: hacia dónde y a cuántos metros está tu bandera; en el círculo de tu bandera: zona de baja;
  // sin bolitas: hacia dónde queda la Tienda o la cabaña (la más cercana); recargando: aviso; frente al frasco con
  // muchas: cuándo se puede
  const t = scene().team;
  const flagName = game.online?.side === 'blue' ? 'azul' : 'roja';
  const zone = !game.out && t.inZone;
  const refill = !game.out && !zone && t.refilling;
  const wait = !game.out && !zone && !refill && t.refillWait;
  const empty = !game.out && !zone && !refill && !wait && t.ammo < 1;
  status.hidden = (!game.out && !zone && !refill && !wait && !empty) || game.over;
  if (!status.hidden && refill) {
    status.replaceChildren(el('strong', {}, 'Recargando bolitas'), '…');
  } else if (!status.hidden && wait) {
    status.replaceChildren(el('strong', {}, `Todavía tenés ${t.ammo} bolitas`), ` · podés recargar cuando te queden ${t.ammoLow} o menos`);
  } else if (!status.hidden && empty) {
    const h = t.shopHint();
    status.replaceChildren(el('strong', {}, 'Sin bolitas'), ` · andá a ${h.where === 'cabaña' ? 'la cabaña' : 'la Tienda'} a recargar ${arrowFor(h.angle)} ${Math.round(h.dist)} m`);
  } else if (!status.hidden && game.out) {
    const h = scene().team.flagHint();
    status.replaceChildren(
      el('strong', {}, 'Estás eliminado'),
      ` · volvé a tu bandera ${flagName} ${arrowFor(h.angle)} ${Math.max(0, Math.round(h.dist - 2))} m`
    );
  } else if (!status.hidden) {
    status.replaceChildren(el('strong', {}, 'Zona de baja'), ' · acá no podés disparar ni te pueden eliminar');
  }
  if (!game.over && left <= 0) finish();
}

/** Bajas y vueltas que avisa la escena */
function onEvent(type, data = {}) {
  if (!game || game.over) return;
  if (game.online) return onlineEvent(type, data);
  if (type === 'out') {
    tally(data.byPlayer ? 'me' : data.shooter, data.unit);
    game.score[data.by]++;
    if (data.byPlayer) game.mine++;
    const victim = who(aiName(data.unit), data.team);
    if (data.byPlayer) logEvent(['¡Baja! Eliminaste a ', victim], 'good');
    else logEvent([who(aiName(data.shooter), data.by), ' eliminó a ', victim]);
  } else if (type === 'player-out') {
    tally(data.unit, 'me');
    game.score.blue++;
    game.deaths++;
    game.out = true;
    logEvent([who(aiName(data.unit), 'blue'), ' te eliminó · volvé a tu bandera'], 'bad');
  } else if (type === 'player-back') {
    game.out = false;
    logEvent('¡Recuperaste la vida!', 'good');
  } else if (type === 'back' && data.team === 'red') { // (solo los de tu equipo)
    logEvent([who(aiName(data.unit), data.team), ' volvió al juego']);
  } else if (type === 'ammo') {
    drawAmmo(data.left);
    return; // una por bolita: no hace falta redibujar el contador
  } else if (type === 'ammo-empty') {
    const now = performance.now();
    if (now - emptyMsgAt > 2500) { emptyMsgAt = now; floatMessage('¡Sin bolitas! Recargá en la Tienda o en la cabaña'); }
  } else if (type === 'refill-open') {
    floatMessage(`¡Te quedan ${scene().team.ammoLow}! Ya podés recargar en la Tienda o en la cabaña`);
  } else if (type === 'reloaded') {
    drawAmmo(scene().team.ammo);
    floatMessage('¡Recargaste 100 bolitas!');
    trackEvent('equipo_recarga');
  }
  tick();
}

/** Nombre de un jugador de la computadora (el mismo de la tabla de bajas) */
const aiName = (u) => (u ? `IA ${u.k + 1}` : 'La IA');

/** Partida contra la computadora: suma la baja al que tiró y al eliminado (unidades de la escena o 'me') */
function tally(by, victim) {
  const st = (game.stats ||= new Map());
  const get = (who) => st.get(who) || (st.set(who, { kills: 0, deaths: 0 }), st.get(who));
  if (by) get(by).kills++;
  if (victim) get(victim).deaths++;
}

/** Filas de la tabla de bajas: { red: [...], blue: [...] } con { name, icon, kills, deaths, me } */
function boardRows() {
  if (game.online) return game.online.board?.() || { red: [], blue: [] };
  const st = game.stats || new Map();
  const of = (who) => st.get(who) || { kills: 0, deaths: 0 };
  const acc = getAccount();
  const pts = getProfile()?.totales?.puntos;
  const rows = { red: [{ name: acc?.alias || 'Vos', icon: pts != null ? rankIcon(rankOf(pts)) : '🎯', ...of('me'), me: true }], blue: [] };
  for (const u of scene()?.team?.squad?.playing() || []) rows[u.team]?.push({ name: `IA ${u.k + 1}`, icon: '🤖', ...of(u) });
  return rows;
}

/** Muestra (o esconde) la tabla de bajas; mientras se ve, se actualiza sola */
function showBoard(on) {
  clearInterval(boardT);
  if (!on || !game) { board.hidden = true; return; }
  const draw = () => {
    if (!game) { showBoard(false); return; }
    const rows = boardRows();
    const side = (t) => {
      const list = [...rows[t]].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
      return el('div.sb-side.' + t, {},
        el('h4', {}, `${t === 'red' ? 'Rojo' : 'Azul'} · ${game.score[t]} bajas`),
        el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, 'Jugador'), el('th', {}, 'Bajas'), el('th', {}, 'Eliminado'))),
          el('tbody', {}, ...list.map((j) => el('tr' + (j.me ? '.me' : ''), {},
            el('td', {}, j.icon ? [j.icon, ' '] : '', j.name, j.me ? el('small', {}, ' (vos)') : ''), el('td', {}, String(j.kills)), el('td', {}, String(j.deaths)))))));
    };
    board.replaceChildren(side('red'), side('blue'));
  };
  draw();
  board.hidden = false;
  boardT = setInterval(draw, 500);
}

/** En línea: la escena avisa lo tuyo (las bajas las cuenta netgame.js con lo que avisan todos) */
function onlineEvent(type, data) {
  if (type === 'player-out') {
    game.out = true; // (el aviso, con quién te eliminó, lo da netgame.js cuando llega la baja)
  } else if (type === 'player-back') {
    game.out = false;
    floatMessage('¡Recuperaste la vida!');
  } else if (type === 'ammo') {
    drawAmmo(data.left);
  } else if (type === 'ammo-empty') {
    const now = performance.now();
    if (now - emptyMsgAt > 2500) { emptyMsgAt = now; floatMessage('¡Sin bolitas! Recargá en la Tienda o en la cabaña'); }
  } else if (type === 'refill-open') {
    floatMessage(`¡Te quedan ${scene().team.ammoLow}! Ya podés recargar en la Tienda o en la cabaña`);
  } else if (type === 'reloaded') {
    drawAmmo(scene().team.ammo);
    floatMessage('¡Recargaste 100 bolitas!');
  }
  game.online.onEvent?.(type, data);
  if (type !== 'ammo') tick();
}

function finish() {
  const g = game;
  g.leftAtEnd = 0;
  g.over = true;
  clearInterval(g.timer);
  tick();
  if (g.online) {
    // se ve el final en el campo y después el cartel (netgame.js)
    setTimeout(() => { if (game === g) end(); g.online.onFinish?.(); }, 2600);
    return;
  }
  const { red, blue } = g.score;
  const result = red > blue ? 'ganado' : red < blue ? 'perdido' : 'empate';
  trackEvent('equipo_' + result, { bajas_equipo: red, bajas_azul: blue, bajas_propias: g.mine });
  floatMessage({ ganado: '¡Ganó tu equipo!', perdido: 'Ganó el equipo azul', empate: '¡Empate!' }[result]);
  const saved = saveBattle(g, false); // se guarda mientras se ve el final
  logMatch(g, 'completa');
  // se ve el final en el campo y después el cartel
  setTimeout(() => {
    end();
    resultDialog(result, g.score, g.mine, saved);
  }, 2600);
}

function end() {
  const s = scene();
  game = null;
  showBoard(false);
  hud.hidden = true;
  status.hidden = true;
  ammo.root.hidden = true;
  minimap.stop();
  if (s?.team) {
    s.team.onEvent = null;
    s.team.stop();
    s.setNavLocked(false);
  }
  onEndCb && onEndCb();
  refresh();
}

function resultDialog(result, score, mine, saved) {
  const tally = `Bajas: tu equipo ${score.red}, equipo azul ${score.blue}.`;
  const own = mine === 1 ? 'Vos hiciste 1.' : mine > 1 ? `Vos hiciste ${mine}.` : 'Esta vez no hiciste ninguna.';
  const title = { ganado: '🏆 ¡Ganó tu equipo!', perdido: 'Ganó el equipo azul', empate: '¡Empate!' }[result];
  // puntos y totales del jugador (con cuenta de Google); se completan cuando responde el registro
  const acc = getAccount();
  const save = el('p.battle-save', {}, acc ? 'Guardando tu batalla…' : 'Creá tu cuenta gratis (o entrá) al empezar la próxima: así sumás puntos, subís de jerarquía y aparecés en el ranking.');
  const promo = el('div.battle-rank');
  const n = (v) => Number(v || 0).toLocaleString('es-AR');
  saved.then((r) => {
    if (!r) { if (acc) save.textContent = 'Esta batalla no se pudo guardar.'; return; }
    const t = r.total || {};
    save.replaceChildren(
      'Sumaste ', el('strong', {}, `${n(r.puntos)} puntos`), r.porMinutos && r.puntos >= r.porMinutos ? ` (${n(r.porMinutos)} por los minutos jugados)` : '', '. ',
      t.record ? el('strong', {}, '¡Nuevo récord! ') : '',
      `Llevás ${n(t.batallas)} ${t.batallas === 1 ? 'batalla' : 'batallas'} (${n(t.ganadas)} ganadas) y ${n(t.puntos)} puntos en total.`
    );
    const rk = rankOf(t.puntos);
    if (t.ascenso) {
      promo.replaceChildren(el('p.rank-up', {}, el('span.rank-up-icon', { 'aria-hidden': 'true' }, rankIcon(rk)), ' ¡Ascendiste a ', el('strong', {}, t.ascenso), '!'));
      trackEvent('ascenso', { jerarquia: t.ascenso });
    } else if (t.siguiente) {
      promo.replaceChildren(el('p.help', {}, rankIcon(rk), ` Sos ${rk.name}: te faltan ${n(t.siguiente.faltan)} puntos para ${t.siguiente.nombre}.`));
    }
  });
  modal({
    title,
    body: el('div.voucher-intro', {},
      el('p', {}, `${tally} ${own}`),
      save,
      promo,
      acc ? el('p.help', {}, 'Tus partidas y tu soldado están en ', el('a', { href: '/perfil/' }, 'Mi perfil'), '. Mirá cómo vas en el ', el('a', { href: '/ranking/#juego' }, 'ranking del juego'), '.') : null,
      el('p.help', {}, '¿Querés vivirlo de verdad? Reservá tu partida en Vikingo Paintball.')
    ),
    actions: [
      { label: 'Ir a Reservas', variant: 'ghost', onClick: (cl) => { cl(); goTo('reservas'); } },
      { label: 'Jugar otra vez', onClick: (cl) => { cl(); startGame(); } },
    ],
    closeButton: true,
  });
}
