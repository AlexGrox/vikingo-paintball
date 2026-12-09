/* ==========================================================================
   Juego «Jugar en equipo» (2 contra 2) — reemplaza al botón del voucher.
   - Vos y tu compañero (chaleco verde y brazalete rojo) contra los dos jugadores del equipo azul,
     en el campo en rombo con una bandera en cada punta (squad.js).
   - Un impacto elimina y suma una baja al equipo que tiró (las de tu compañero suman a tu equipo).
     El eliminado camina hasta su bandera y ahí recupera la vida; recién entonces vuelve a disparar.
   - La partida dura 5 minutos: gana el equipo con más bajas (si empatan, es empate).
   - Mientras dura se camina por el campo (walk.js), suena la música y los carteles no navegan.
   - A Google Analytics van solo eventos (inicio y resultado).
   ========================================================================== */
import { el, modal, toast } from './ui.js';
import { trackEvent } from './analytics.js';
import { floatMessage } from './screen-splats.js';

const SECONDS = 300;
const LABEL = 'Jugar en equipo 2 vs 2';

let scene = () => null;
let onStartCb = null;
let onEndCb = null;
let goTo = () => {};
let btn = null;
let hud = null;
let status = null;
let game = null; // { endAt, startedAt, timer, over, score: { red, blue }, mine, out }

export function initTeam({ getScene, onStart, onEnd, navigate }) {
  scene = getScene;
  onStartCb = onStart;
  onEndCb = onEnd;
  goTo = navigate;
  btn = el('button#team-btn', { type: 'button', onclick: introDialog },
    el('span.vb-icon', { 'aria-hidden': 'true' }, '⚔️'), LABEL);
  hud = el('div#team-hud', { hidden: true, 'aria-live': 'polite' });
  status = el('div#team-status', { hidden: true, role: 'status' });
  document.querySelector('#hud').append(btn, hud, status);
  refresh();
}

function refresh() {
  if (btn) btn.hidden = !scene()?.team || !!game;
}

function introDialog() {
  modal({
    title: LABEL,
    body: el('div.voucher-intro', {},
      el('p', {}, 'Tu equipo es el ', el('strong.team-red', {}, 'rojo'), ': vos y tu compañero (chaleco verde, brazalete rojo y flecha roja). Juegan contra los dos jugadores del ',
        el('strong.team-blue', {}, 'equipo azul'), ', marcados con una flecha azul.'),
      el('p', {}, 'Cada impacto es una baja para el equipo que tiró. El eliminado tiene que volver caminando a su bandera para recuperar la vida: la tuya es la roja, detrás de donde arrancás.'),
      el('p', {}, `La partida dura ${SECONDS / 60} minutos y gana el equipo con más bajas.`),
      el('p.help', {}, 'Movete para esquivar las bolas y cubrite detrás de los bidones, la torre y la caja. La cinta amarilla marca el límite del campo.')
    ),
    actions: [
      { label: 'Ahora no', variant: 'ghost', onClick: (cl) => cl() },
      { label: '¡Empezar!', onClick: (cl) => { cl(); startGame(); } },
    ],
  });
}

async function startGame() {
  const s = scene();
  if (!s?.team || game) return;
  btn.disabled = true;
  try {
    await s.team.start();
  } catch (e) {
    console.warn('No se pudo empezar el juego en equipo', e);
    toast('No se pudo cargar el juego. Probá de nuevo en unos segundos.', 'err', 4000);
    btn.disabled = false;
    return;
  }
  btn.disabled = false;
  const now = performance.now();
  game = { startedAt: now, endAt: now + SECONDS * 1000, timer: setInterval(tick, 250), over: false, score: { red: 0, blue: 0 }, mine: 0, out: false };
  s.team.onEvent = onEvent;
  s.setNavLocked(true);
  onStartCb && onStartCb();
  trackEvent('equipo_inicio');
  refresh();
  hud.hidden = false;
  tick();
  floatMessage('¡A jugar!');
}

/** Flecha según hacia dónde queda tu bandera respecto de hacia donde mirás */
function arrowFor(angle) {
  const a = ((angle % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI; // -π..π
  return ['⬇️', '↙️', '⬅️', '↖️', '⬆️', '↗️', '➡️', '↘️', '⬇️'][Math.round((a + Math.PI) / (Math.PI / 4))];
}

function tick() {
  if (!game) return;
  const left = game.over ? game.leftAtEnd : Math.max(0, game.endAt - performance.now());
  const s = Math.ceil(left / 1000);
  hud.replaceChildren(
    el('span.vh-time' + (s <= 10 && !game.over ? '.urgent' : ''), {}, `⏱ ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`),
    el('span.th-mine', { title: 'Bajas de tu equipo' }, `🔴 ${game.score.red}`),
    el('span.th-blue', { title: 'Bajas del equipo azul' }, `🔵 ${game.score.blue}`)
  );
  // eliminado: hacia dónde y a cuántos metros está tu bandera; en el círculo de tu bandera: zona de baja
  const zone = !game.out && scene().team.inZone;
  status.hidden = (!game.out && !zone) || game.over;
  if (!status.hidden && game.out) {
    const h = scene().team.flagHint();
    status.replaceChildren(
      el('strong', {}, 'Estás eliminado'),
      ` · volvé a tu bandera roja ${arrowFor(h.angle)} ${Math.max(0, Math.round(h.dist - 2))} m`
    );
  } else if (!status.hidden) {
    status.replaceChildren(el('strong', {}, 'Zona de baja'), ' · acá no podés disparar ni te pueden eliminar');
  }
  if (!game.over && left <= 0) finish();
}

/** Bajas y vueltas que avisa la escena */
function onEvent(type, data = {}) {
  if (!game || game.over) return;
  if (type === 'out') {
    game.score[data.by]++;
    if (data.team === 'blue') {
      if (data.byPlayer) game.mine++;
      floatMessage(data.byPlayer ? '¡Baja!' : '¡Baja de tu compañero!');
    } else {
      floatMessage('¡Eliminaron a tu compañero!');
    }
  } else if (type === 'player-out') {
    game.score.blue++;
    game.out = true;
    floatMessage('¡Te dieron! Volvé a tu bandera');
  } else if (type === 'player-back') {
    game.out = false;
    floatMessage('¡Recuperaste la vida!');
  } else if (type === 'back' && data.team === 'red') {
    floatMessage('Tu compañero volvió al juego');
  }
  tick();
}

function finish() {
  const g = game;
  g.leftAtEnd = 0;
  g.over = true;
  clearInterval(g.timer);
  tick();
  const { red, blue } = g.score;
  const result = red > blue ? 'ganado' : red < blue ? 'perdido' : 'empate';
  trackEvent('equipo_' + result, { bajas_equipo: red, bajas_azul: blue, bajas_propias: g.mine });
  floatMessage({ ganado: '¡Ganó tu equipo!', perdido: 'Ganó el equipo azul', empate: '¡Empate!' }[result]);
  // se ve el final en el campo y después el cartel
  setTimeout(() => {
    end();
    resultDialog(result, g.score, g.mine);
  }, 2600);
}

function end() {
  const s = scene();
  game = null;
  hud.hidden = true;
  status.hidden = true;
  if (s?.team) {
    s.team.onEvent = null;
    s.team.stop();
    s.setNavLocked(false);
  }
  onEndCb && onEndCb();
  refresh();
}

function resultDialog(result, score, mine) {
  const tally = `Bajas: tu equipo ${score.red}, equipo azul ${score.blue}.`;
  const own = mine === 1 ? 'Vos hiciste 1.' : mine > 1 ? `Vos hiciste ${mine}.` : 'Esta vez no hiciste ninguna.';
  const title = { ganado: '🏆 ¡Ganó tu equipo!', perdido: 'Ganó el equipo azul', empate: '¡Empate!' }[result];
  modal({
    title,
    body: el('div.voucher-intro', {},
      el('p', {}, `${tally} ${own}`),
      el('p.help', {}, '¿Querés vivirlo de verdad? Reservá tu partida en Vikingo Paintball.')
    ),
    actions: [
      { label: 'Ir a Reservas', variant: 'ghost', onClick: (cl) => { cl(); goTo('reservas'); } },
      { label: 'Jugar otra vez', onClick: (cl) => { cl(); startGame(); } },
    ],
  });
}
