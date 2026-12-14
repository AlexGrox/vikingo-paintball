/* ==========================================================================
   «Jugar con amigos» (en línea): botón, vestíbulo, crear sala y sala de espera.
   - El botón «Jugar online» está a la vista de todos (desde el 12/12/2026; antes solo con ?amigos=1).
     Un link de invitación (?sala=ID) abre la sala directamente.
   - Hace falta cuenta con alias (cuenta.js); sin cuenta, el vestíbulo muestra cómo entrar o registrarse.
   - Vestíbulo: salas «Esperando jugadores» (nombre, admin con su insignia, candado si es privada, rojos y azules,
     tiempo que queda) y «En juego» (bandos, marcador, cuántos miran y, en las públicas, «👁 Mirar»: modo espectador
     en netgame.js). «Crear sala»: nombre, pública o privada
     (con contraseña), 3 contra 3 o 6 contra 6 y espera de 2, 3 o 5 minutos.
   - Sala de espera: columnas Rojo y Azul con «Unirme», contador con la hora del servidor, chat, invitar por
     WhatsApp o copiar el link y, para el admin (coronita), sumar o quitar IA, echar, pública/privada y «Empezar ya».
   La conexión con la base está en online.js; la partida en sí, en netgame.js.
   ========================================================================== */
import { el, modal, toast, confirmDialog } from './ui.js';
import { trackEvent } from './analytics.js';
import { accountFlow, rankIcon } from './cuenta.js';
import { LEVELS, LEVEL_NAME } from './niveles.js';

const FLAG = 'vp_amigos';
const online = () => import('./online.js');
let btn = null;
let current = null; // { session, dlg } la sala abierta
const EMOJIS = ['😀', '😂', '🤣', '😎', '😉', '😅', '😜', '🤔', '😬', '😱', '😡', '😭', '🥳', '😴', '😁', '👀',
  '👍', '👎', '👏', '🙌', '💪', '🤝', '🙏', '✌️', '🔥', '💥', '🎯', '🏆', '🥇', '⚔️', '🛡️', '👑', '❤️', '💙', '🎨', '⏱️', '🍺', '🧉', '⚡', '💀'];
let onGameStart = null; // (session, room) → la partida (netgame.js)
let onSpectate = null; // (roomId, done) → mirar una partida (netgame.js)

const badge = (jer) => rankIcon(jer); // insignia de la jerarquía
const fmtClock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

// la dirección se lee apenas carga el módulo: el enrutado de la página limpia la barra enseguida
const START_Q = new URLSearchParams(location.search);
// (la marca vieja de ?amigos=1 ya no hace falta: se borra)
try { localStorage.removeItem(FLAG); } catch { /* sin almacenamiento */ }

/** Arma el botón (si corresponde) y atiende los links de invitación. startGame(session, room): arranca la partida. */
export function initLobby({ startGame, spectate } = {}) {
  onGameStart = startGame || null;
  onSpectate = spectate || null;
  const sala = /^[A-Za-z0-9_-]{6,24}$/.test(START_Q.get('sala') || '') ? START_Q.get('sala') : '';
  {
    btn = el('button#friends-btn', { type: 'button', onclick: () => openLobby() }, el('span.vb-icon', { 'aria-hidden': 'true' }, '👥'), 'Jugar online');
    document.querySelector('#hud').append(btn);
    // se esconde junto con «Jugar en equipo» (durante una partida o dentro de una sección)
    const team = document.getElementById('team-btn');
    const sync = () => { btn.hidden = !!team?.hidden || !!current?.playing; };
    if (team) new MutationObserver(sync).observe(team, { attributes: true, attributeFilter: ['hidden'] });
    sync();
  }
  if (sala) {
    const k = START_Q.get('k') || '';
    setTimeout(() => openLobby({ join: { id: sala, hash: /^[0-9a-f]{64}$/.test(k) ? k : '' } }), 600);
  }
}
export const refreshLobbyButton = () => { if (btn) btn.hidden = !!document.getElementById('team-btn')?.hidden || !!current?.playing; };

/* ---------- vestíbulo ---------- */
export function openLobby({ join = null, resume = null } = {}) {
  if (current?.dlg) {
    if (current.dlg.box.isConnected || current.playing) return;
    // la ventana se cerró por otro lado: se vuelve a abrir con la sala en la que estabas
    resume = current.session;
    current = null;
  }
  const body = el('div.lobby');
  let stop = null;
  const dlg = modal({
    title: '👥 Jugar con amigos',
    body,
    wide: true,
    closeButton: true,
    onClose: () => { stop && stop(); if (current?.session && !current.playing) leaveRoom(); current = current?.playing ? current : null; },
  });
  dlg.box.classList.add('lobby-modal');
  current = { dlg, session: resume };
  trackEvent('amigos_vestibulo');
  const intro = el('p', {}, el('strong', {}, 'Para jugar con amigos necesitás tu cuenta'), ' (gratis): así cada uno juega con su alias, su soldado y suma puntos.');
  accountFlow(body, async () => {
    if (resume) { roomView(resume); return; }
    if (join) { enterRoom(join.id, { hash: join.hash }); return; }
    showList();
  }, { intro });

  async function showList() {
    stop && stop();
    const waiting = el('div.lobby-list'), playing = el('div.lobby-list');
    body.replaceChildren(
      el('div.lobby-top', {},
        el('p.help', {}, 'Elegí una sala para entrar o creá la tuya: vos sos el admin y la compartís por WhatsApp.'),
        el('button.btn', { type: 'button', onclick: () => createForm() }, '+ Crear sala')),
      el('h3', {}, 'Esperando jugadores'), waiting,
      el('h3', {}, 'En juego'), playing);
    waiting.append(el('p.help', {}, 'Buscando salas…'));
    const { watchRooms, watchViewers, sideCount, serverNow, GAME_MS } = await online();
    let rooms = [];
    // cuántos miran cada partida pública en juego (se escucha mientras se ve la lista)
    const viewers = new Map(); // id → { off, n }
    const syncViewers = () => {
      const want = new Set((rooms || []).filter((r) => r.estado === 'juego' && !r.privada).map((r) => r.id));
      for (const [id, v] of viewers) if (!want.has(id)) { v.off?.(); viewers.delete(id); }
      for (const id of want) {
        if (viewers.has(id)) continue;
        const v = { off: null, n: 0 };
        viewers.set(id, v);
        watchViewers(id, (n) => {
          v.n = n;
          body.querySelectorAll(`.rc-viewers[data-id="${id}"]`).forEach((x) => { x.textContent = n ? `👁 ${n} mirando` : ''; });
        }).then((off) => { if (viewers.get(id) === v) v.off = off; else off(); }).catch(() => {});
      }
    };
    const draw = () => {
      if (!rooms) { waiting.replaceChildren(el('p.voucher-err', {}, 'No se pudo cargar la lista de salas. Probá de nuevo en un rato.')); playing.replaceChildren(); return; }
      const w = rooms.filter((r) => r.estado === 'espera'), p = rooms.filter((r) => r.estado !== 'espera');
      waiting.replaceChildren(...(w.length ? w.map((r) => roomCard(r, true)) : [el('p.empty', {}, 'No hay salas esperando. ¡Creá la primera!')]));
      playing.replaceChildren(...(p.length ? p.map((r) => roomCard(r, false)) : [el('p.empty', {}, 'Ninguna sala está jugando ahora.')]));
    };
    const roomCard = (r, open) => {
      const admin = r.jugadores.find((j) => j.uid === r.admin) || r.jugadores[0];
      const left = r.finEspera - serverNow();
      return el('div.room-card' + (open ? '' : '.playing'), {},
        el('div.rc-main', {},
          el('strong.rc-name', {}, r.privada ? '🔒 ' : '', r.nombre),
          el('span.rc-admin', {}, '👑 ', admin ? [badge(admin.jerarquia), ' ', admin.alias] : ''),
          el('span.rc-meta', {}, `${r.tamano} contra ${r.tamano}`)),
        el('div.rc-sides', {},
          el('span.rc-red', {}, `Rojo ${sideCount(r, 'rojo')}/${r.tamano}`),
          el('span.rc-blue', {}, `Azul ${sideCount(r, 'azul')}/${r.tamano}`)),
        open
          ? el('div.rc-go', {},
            el('span.rc-time', { dataset: { fin: r.finEspera } }, left > 0 ? `Empieza en ${fmtClock(left)}` : 'Por empezar'),
            el('button.btn.small', { type: 'button', disabled: r.todos.length >= r.tamano * 2, onclick: () => enterRoom(r.id, { privada: r.privada, nombre: r.nombre }) },
              r.todos.length >= r.tamano * 2 ? 'Llena' : 'Entrar'))
          : el('div.rc-go', {}, el('span.rc-score', {}, el('b.red', {}, r.marcador.rojo), ' – ', el('b.blue', {}, r.marcador.azul)),
            el('span.rc-viewers.help', { dataset: { id: r.id } }, viewers.get(r.id)?.n ? `👁 ${viewers.get(r.id).n} mirando` : ''),
            !r.privada && onSpectate && r.estado === 'juego' && serverNow() < r.empieza + GAME_MS
              ? el('button.btn.small', { type: 'button', title: 'Mirar la partida sin jugar', onclick: () => watch(r) }, '👁 Mirar')
              : el('span.help', {}, r.privada ? '🔒 Jugando' : 'Jugando')));
    };
    const offRooms = await watchRooms((list) => { rooms = list; syncViewers(); draw(); });
    stop = () => { offRooms(); for (const v of viewers.values()) v.off?.(); viewers.clear(); };
    // los relojes de las tarjetas
    const clock = setInterval(() => {
      if (!body.isConnected) { clearInterval(clock); return; }
      body.querySelectorAll('.rc-time').forEach((n) => {
        const left = Number(n.dataset.fin) - serverNow();
        n.textContent = left > 0 ? `Empieza en ${fmtClock(left)}` : 'Por empezar';
      });
    }, 1000);
  }

  /* ---------- mirar una partida (espectador) ---------- */
  async function watch(r) {
    stop && stop(); stop = null;
    body.replaceChildren(el('p.help', {}, 'Entrando a mirar la partida…'));
    current.playing = true;
    refreshLobbyButton();
    dlg.box.parentElement.hidden = true;
    const back = () => {
      if (!current) return;
      current.playing = false;
      refreshLobbyButton();
      if (!dlg.box.isConnected) { current = null; openLobby(); return; }
      dlg.box.parentElement.hidden = false;
      showList();
    };
    try {
      await onSpectate(r.id, back);
      trackEvent('amigos_mirar_entrar');
    } catch (e) {
      current.playing = false;
      refreshLobbyButton();
      dlg.box.parentElement.hidden = false;
      body.replaceChildren(el('p.voucher-err', {}, e.message || 'No se pudo entrar a mirar.'), el('button.btn.ghost', { type: 'button', onclick: () => showList() }, 'Ver las salas'));
    }
  }

  /* ---------- crear sala ---------- */
  function createForm() {
    stop && stop(); stop = null;
    const name = el('input', { type: 'text', maxlength: 30, placeholder: 'Ej.: Los del barrio' });
    const pass = el('input', { type: 'text', maxlength: 30, placeholder: 'Contraseña de la sala', autocomplete: 'off', hidden: true });
    const err = el('p.voucher-err', { role: 'alert' });
    const choice = (nameAttr, opts, def) => el('div.chips', { role: 'radiogroup' }, ...opts.map(([v, label]) =>
      el('label.chip', {}, el('input', { type: 'radio', name: nameAttr, value: v, checked: v === def }), el('span', {}, label))));
    const priv = choice('lb-priv', [['no', 'Pública'], ['si', 'Privada (con contraseña)']], 'no');
    const size = choice('lb-size', [['3', '3 contra 3'], ['6', '6 contra 6']], '3');
    const wait = choice('lb-wait', [['2', '2 minutos'], ['3', '3 minutos'], ['5', '5 minutos']], '3');
    const sizeNote = el('p.help', { hidden: true }, 'En 6 contra 6, los celulares viejos pueden andar más lento.');
    const val = (n) => body.querySelector(`input[name=${n}]:checked`)?.value;
    priv.addEventListener('change', () => { pass.hidden = val('lb-priv') !== 'si'; if (!pass.hidden) pass.focus(); });
    size.addEventListener('change', () => { sizeNote.hidden = val('lb-size') !== '6'; });
    const go = el('button.btn', { type: 'submit' }, 'Crear sala');
    const form = el('form.lobby-create', { novalidate: true },
      el('h3', {}, 'Crear sala'),
      el('label.field', {}, el('span', {}, 'Nombre de la sala'), name),
      el('div.field', {}, el('span', {}, '¿Quién puede entrar?'), priv, pass),
      el('div.field', {}, el('span', {}, 'Tamaño'), size, sizeNote),
      el('div.field', {}, el('span', {}, 'Espera antes de empezar'), wait,
        el('p.help', {}, 'Como admin vas a poder tocar «Empezar ya» antes, sumar jugadores de la computadora (IA) y echar a quien moleste.')),
      err,
      el('div.modal-actions', {}, el('button.btn.ghost', { type: 'button', onclick: () => showList() }, 'Volver'), go));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      const privada = val('lb-priv') === 'si';
      if (privada && pass.value.trim().length < 3) { err.textContent = 'La contraseña tiene que tener al menos 3 letras.'; pass.focus(); return; }
      go.disabled = true;
      try {
        const { createRoom } = await online();
        const id = await createRoom({ nombre: name.value, privada, password: pass.value.trim(), tamano: +val('lb-size'), espera: +val('lb-wait') });
        trackEvent('amigos_sala_creada', { privada, tamano: +val('lb-size') });
        await enterRoom(id, { created: true });
      } catch (ex) {
        err.textContent = ex.message;
        go.disabled = false;
      }
    });
    body.replaceChildren(form);
    name.focus();
  }

  /* ---------- entrar ---------- */
  async function enterRoom(id, { hash = '', privada = false, created = false, nombre = '' } = {}) {
    stop && stop(); stop = null;
    const { joinRoom } = await online();
    const tryJoin = async (opts) => {
      body.replaceChildren(el('p.help', {}, 'Entrando a la sala…'));
      try {
        const session = await joinRoom(id, opts);
        current.session = session;
        roomView(session);
        if (!created) trackEvent('amigos_entrar');
      } catch (e) {
        if (e.code === 'clave') { askPassword(e.message); return; }
        if (e.code === 'cuenta' || e.code === 'alias') { accountFlow(body, () => tryJoin(opts)); return; }
        body.replaceChildren(el('p.voucher-err', {}, e.message), el('button.btn.ghost', { type: 'button', onclick: () => showList() }, 'Ver las salas'));
      }
    };
    const askPassword = (msg = '') => {
      const pass = el('input', { type: 'password', maxlength: 30, autocomplete: 'off' });
      const f = el('form.lobby-pass', { novalidate: true },
        el('h3', {}, '🔒 ', nombre || 'Sala privada'),
        el('label.field', {}, el('span', {}, 'Contraseña de la sala'), pass),
        msg ? el('p.voucher-err', {}, msg) : null,
        el('div.modal-actions', {}, el('button.btn.ghost', { type: 'button', onclick: () => showList() }, 'Volver'), el('button.btn', { type: 'submit' }, 'Entrar')));
      f.addEventListener('submit', (e) => { e.preventDefault(); if (pass.value) tryJoin({ password: pass.value }); });
      body.replaceChildren(f);
      pass.focus();
    };
    if (privada && !hash) askPassword();
    else tryJoin({ hash });
  }

  /* ---------- sala de espera ---------- */
  async function roomView(session) {
    const { sideCount, canStart, serverNow } = await online();
    const me = session.me;
    const title = el('h3.room-title');
    const clock = el('div.room-clock', { role: 'timer' });
    const cols = { rojo: el('ul.room-col-list'), azul: el('ul.room-col-list') };
    const heads = { rojo: el('div.room-col-head'), azul: el('div.room-col-head') };
    const adminBar = el('div.room-admin');
    const chatList = el('ul.chat-list', { 'aria-live': 'polite' });
    const chatIn = el('input', { type: 'text', maxlength: 150, placeholder: 'Escribí un mensaje…', 'aria-label': 'Mensaje para la sala' });
    // emojis: un botón con caritas al lado de «Enviar» abre la lista; tocar uno lo pone en el mensaje
    const emojiPanel = el('div.emoji-panel', { hidden: true, role: 'group', 'aria-label': 'Emojis' },
      EMOJIS.map((em) => el('button', { type: 'button', 'aria-label': em, onclick: () => {
        const at = chatIn.selectionStart ?? chatIn.value.length;
        const next = chatIn.value.slice(0, at) + em + chatIn.value.slice(chatIn.selectionEnd ?? at);
        if (next.length > 150) return;
        chatIn.value = next;
        chatIn.setSelectionRange?.(at + em.length, at + em.length);
        if (!matchMedia('(pointer: coarse)').matches) chatIn.focus(); // en el celular no se abre el teclado
      } }, em)));
    const emojiBtn = el('button.btn.small.ghost.emoji-btn', { type: 'button', title: 'Emojis', 'aria-label': 'Emojis', 'aria-expanded': 'false',
      onclick: () => { emojiPanel.hidden = !emojiPanel.hidden; emojiBtn.setAttribute('aria-expanded', String(!emojiPanel.hidden)); } }, '😀');
    const chatForm = el('form.chat-form', {}, emojiPanel, chatIn, emojiBtn, el('button.btn.small', { type: 'submit' }, 'Enviar'));
    let lastSay = 0;
    chatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (Date.now() - lastSay < 2000) { toast('Esperá un momento entre mensajes.', 'err', 1800); return; }
      if (session.say(chatIn.value)) { lastSay = Date.now(); chatIn.value = ''; emojiPanel.hidden = true; emojiBtn.setAttribute('aria-expanded', 'false'); }
    });
    const invite = el('div.room-invite', {},
      el('button.btn.small.wa', { type: 'button', onclick: async () => {
        const link = await session.inviteLink();
        const r = session.room();
        const txt = `¡Vení a jugar paintball conmigo en Vikingo! Sala «${r?.nombre || ''}» (${r?.tamano} contra ${r?.tamano}): ${link}`;
        trackEvent('amigos_invitar_whatsapp');
        window.open('https://wa.me/?text=' + encodeURIComponent(txt), '_blank', 'noopener');
      } }, '🟢 Invitar por WhatsApp'),
      el('button.btn.small.ghost', { type: 'button', onclick: async () => {
        const link = await session.inviteLink();
        try { await navigator.clipboard.writeText(link); toast('Link copiado'); } catch { prompt('Copiá el link:', link); }
      } }, '🔗 Copiar link'));
    const leaveBtn = el('button.btn.ghost.small.room-leave', { type: 'button', onclick: async () => { await leaveRoom(); showList(); } }, 'Salir de la sala');
    body.replaceChildren(
      el('div.room-top', {}, title, clock),
      el('div.room-cols', {},
        el('section.room-col.red', {}, heads.rojo, cols.rojo),
        el('section.room-col.blue', {}, heads.azul, cols.azul)),
      adminBar,
      el('div.room-bottom', {},
        el('section.room-chat', {}, el('h4', {}, 'Chat'), chatList, chatForm),
        el('div.room-side', {}, invite, leaveBtn)));

    const draw = (r) => {
      const amAdmin = r.admin === me.uid;
      const mine = r.jugadores.find((j) => j.uid === me.uid);
      title.replaceChildren(r.privada ? '🔒 ' : '', r.nombre, el('small', {}, ` · ${r.tamano} contra ${r.tamano}`));
      for (const side of ['rojo', 'azul']) {
        const n = sideCount(r, side);
        const full = r.todos.length >= r.tamano * 2;
        heads[side].replaceChildren(...[
          el('strong', {}, side === 'rojo' ? 'Rojo' : 'Azul', ` (${n})`),
          mine && mine.bando !== side && r.estado === 'espera'
            ? el('button.btn.small', { type: 'button', onclick: () => session.setSide(side).catch(() => toast('No se pudo cambiar de bando.', 'err')) }, 'Unirme')
            : null,
          amAdmin && r.estado === 'espera' ? el('span.ia-tools', {},
            el('button.btn.small.ghost', { type: 'button', title: 'Sumar un jugador de la computadora', disabled: full, onclick: () => pickLevel((nivel) => session.addAI(side, nivel).catch(() => toast('No se pudo sumar la IA.', 'err'))) }, '+ IA'),
            el('button.btn.small.ghost', { type: 'button', title: 'Quitar un jugador de la computadora', disabled: !r.ia.some((x) => x.bando === side), onclick: () => session.removeAI(side) }, '− IA')) : null,
        ].filter(Boolean));
        cols[side].replaceChildren(...r.todos.filter((j) => j.bando === side).map((j) => el('li.room-player' + (j.uid === me.uid ? '.me' : ''), {},
          el('span.rp-badge', { 'aria-hidden': 'true' }, j.ia ? '🤖' : badge(j.jerarquia)),
          el('span.rp-name', {}, j.alias, j.uid === r.admin ? el('span.crown', { title: 'Admin de la sala' }, ' 👑') : '', j.uid === me.uid ? el('small', {}, ' (vos)') : '',
            !j.ia && j.cel ? el('small.rp-dev', { title: 'Juega desde el celular' }, ' 📱') : ''),
          // dificultad de cada IA: el admin la cambia mientras esperan; los demás la ven
          j.ia ? (amAdmin && r.estado === 'espera'
            ? el('select.rp-level', { 'aria-label': `Dificultad de ${j.alias}`, title: 'Dificultad', onchange: (e) => session.setAILevel(j.uid, e.target.value).catch(() => toast('No se pudo cambiar.', 'err')) },
              LEVELS.map((l) => el('option', { value: l, selected: (j.nivel || 'media') === l }, LEVEL_NAME[l])))
            : el('small.rp-level-tag.' + (j.nivel || 'media'), {}, LEVEL_NAME[j.nivel] || 'Media')) : null,
          amAdmin && !j.ia && j.uid !== me.uid && r.estado === 'espera'
            ? el('button.rp-kick', { type: 'button', title: `Echar a ${j.alias}`, 'aria-label': `Echar a ${j.alias}`, onclick: async () => {
              if (await confirmDialog(`${j.alias} sale de la sala y no puede volver a entrar.`, 'Echar')) session.kick(j.uid);
            } }, '✕') : null)));
      }
      adminBar.replaceChildren();
      if (amAdmin && r.estado === 'espera') {
        adminBar.append(
          el('span.help', {}, '👑 Sos el admin.'),
          el('button.btn.small.ghost', { type: 'button', onclick: async () => {
            if (r.privada) { session.setPrivate(false); return; }
            const pw = prompt('Contraseña para la sala (al menos 3 letras):');
            if (pw && pw.trim().length >= 3) session.setPrivate(true, pw.trim());
            else if (pw !== null) toast('La contraseña tiene que tener al menos 3 letras.', 'err');
          } }, r.privada ? '🔓 Hacerla pública' : '🔒 Hacerla privada'),
          el('button.btn.small', { type: 'button', disabled: !canStart(r), title: canStart(r) ? '' : 'Tiene que haber al menos uno en cada bando', onclick: () => session.startNow() }, '▶ Empezar ya'));
      }
      drawClock();
    };
    const drawClock = () => {
      const r = session.room();
      if (!r) return;
      if (r.estado === 'juego') { clock.textContent = '¡Empieza la partida!'; clock.className = 'room-clock go'; return; }
      const left = r.finEspera - serverNow();
      if (left > 0) { clock.replaceChildren(el('small', {}, 'Empieza en'), ' ', fmtClock(left)); clock.className = 'room-clock' + (left < 15000 ? ' soon' : ''); }
      else { clock.textContent = canStart(r) ? 'Empezando…' : 'Falta al menos uno en cada bando'; clock.className = 'room-clock wait'; }
    };
    const tick = setInterval(() => { if (!clock.isConnected) { clearInterval(tick); return; } drawClock(); }, 500);
    const chatText = (m) => {
      if (!m.tipo) return [el('strong', {}, m.alias, ': '), m.texto];
      const who = el('strong', {}, m.quien);
      return { entro: [who, ' entró a la sala'], salio: [who, ' se fue'], echado: ['El admin sacó a ', who, ' de la sala'], admin: [who, ' pasó a ser admin de la sala'],
        privada: [who, ' hizo privada la sala'], publica: [who, ' hizo pública la sala'] }[m.tipo] || [''];
    };
    (session.viewOffs || []).forEach((f) => f()); // si la sala se vuelve a mostrar, los avisos viejos se sueltan
    session.viewOffs = [];
    const on = (ev, f) => session.viewOffs.push(session.on(ev, f));
    on('room', draw);
    on('chat', (m) => {
      chatList.append(el('li' + (m.tipo ? '.sys' : '') + (m.uid === me.uid && !m.tipo ? '.mine' : ''), {}, ...chatText(m)));
      while (chatList.children.length > 50) chatList.firstChild.remove();
      chatList.scrollTop = chatList.scrollHeight;
    });
    on('gone', ({ motivo }) => {
      current.session = null;
      body.replaceChildren(el('p.voucher-err', {}, motivo === 'echado' ? 'El admin te sacó de la sala.' : 'La sala se cerró.'),
        el('button.btn', { type: 'button', onclick: () => showList() }, 'Ver las salas'));
    });
    on('start', (r) => {
      // cada partida se juega una sola vez: si saliste de ella, volver a ver la sala no te mete de nuevo
      if (!onGameStart || session.playedRound === r.ronda) return;
      session.playedRound = r.ronda;
      current.playing = true;
      refreshLobbyButton();
      dlg.box.parentElement.hidden = true; // la sala queda abierta detrás de la partida
      onGameStart(session, r, ({ leave = false } = {}) => {
        if (!current) return;
        current.playing = false;
        refreshLobbyButton();
        if (!dlg.box.isConnected) {
          // la ventana de la sala ya no está: se abre de nuevo (o, si te vas, se sale de la sala)
          current.dlg = null;
          if (leave) { leaveRoom(); current = null; openLobby(); } else { const s = session; current = null; openLobby({ resume: s }); }
          return;
        }
        dlg.box.parentElement.hidden = false;
        if (leave) leaveRoom().then(() => showList());
      });
    });
  }
}

/** Pregunta la dificultad de la IA que se va a sumar */
function pickLevel(onPick) {
  modal({
    title: 'Dificultad de la IA',
    body: el('p.help', {}, 'Fácil: tarda en apuntar y tira de cerca. Media: como siempre. Difícil: tira de lejos y caminando, frena poco y no se regala en el campo rival.'),
    actions: LEVELS.map((l) => ({ label: LEVEL_NAME[l], variant: l === 'media' ? '' : 'ghost', onClick: (cl) => { cl(); onPick(l); } })),
    closeButton: true,
  });
}

/** Sale de la sala abierta (si hay) */
async function leaveRoom() {
  const s = current?.session;
  if (!s) return;
  current.session = null;
  await s.leave().catch(() => {});
}
export const isPlayingOnline = () => !!current?.playing;
