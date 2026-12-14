/* ==========================================================================
   «Jugar con amigos»: conexión con la base en vivo de Firebase (Realtime Database).
   - Salas en /salas/{id}: nombre, admin, pública o privada, estado (espera | juego | fin), tamaño (3 o 6 por
     bando), minutos de espera, hora de cierre de la espera (finEspera), jugadores (personas, con su alias,
     jerarquía, bando y soldado) e IA (ia/{ia_rojo_1…}, las suma el admin).
   - Contraseña de las privadas: solo su huella (SHA-256 de «id:contraseña») en /claves (nadie la puede leer);
     el que entra deja su huella en /ingresos y las reglas comparan. El link de WhatsApp lleva la huella.
   - Chat en /chat/{id} (uno cada 2 segundos, hasta 150 letras; las reglas lo controlan con /ritmo) con avisos:
     entró, se fue, fue echado, pasó a ser admin, privada/pública.
   - Si alguien cierra la página, Firebase lo saca solo de la sala (onDisconnect). Si el que se fue era el admin,
     el que entró primero después de él pasa a ser admin. La sala vacía la borra el próximo que mira el vestíbulo.
   - Las reglas (firebase/database.rules.json) aseguran que cada uno escriba solo lo suyo, que solo el admin
     cambie la sala, que el echado no vuelva y que nadie use un alias ajeno.
   ========================================================================== */
import { fbAuth, fbDb, aliasKey } from './fb.js';
import { LEVELS } from './niveles.js';
import { getAccount, getProfile, rankOf, rankFind, ensureSession } from './cuenta.js';
import { IS_MOBILE } from './device.js';

export const SIZES = [3, 6];
export const WAITS = [2, 3, 5];
export const GAME_MS = 300000; // la partida dura 5 minutos
const BAD = ['puto', 'puta', 'mierda', 'pija', 'concha', 'verga', 'choto', 'forro', 'pelotud', 'boludo', 'trolo', 'maricon', 'mogolic', 'retrasad', 'nazi', 'hitler', 'porno', 'violad', 'hdp', 'ctm', 'fuck', 'shit', 'bitch', 'pussy', 'nigg'];

/** Tapa las malas palabras con asteriscos (chat y nombres de sala) */
export function cleanText(t) {
  let s = String(t || '').replace(/\s+/g, ' ').trim();
  for (const w of BAD) {
    const re = new RegExp(w.split('').map((c) => c + '[\\W_]*').join(''), 'gi');
    s = s.replace(re, (m) => m[0] + '*'.repeat(Math.max(2, m.length - 1)));
  }
  return s;
}

/** Huella de la contraseña de una sala (nunca se guarda la contraseña) */
export async function roomHash(id, password) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id + ':' + String(password)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* ---------- quién sos ---------- */
/** Tu ficha para la sala (con cuenta, correo confirmado y alias), o lanza un error con el motivo.
 *  e.code: 'cuenta' (no entró), 'alias' (falta registrarse). */
export async function whoAmI() {
  const acc = getAccount() || (await ensureSession().catch(() => null));
  const { auth } = await fbAuth();
  const user = auth.currentUser;
  const p = getProfile();
  if (!acc || !user) throw Object.assign(new Error('Entrá o creá tu cuenta para jugar con amigos.'), { code: 'cuenta' });
  if (!user.emailVerified) throw Object.assign(new Error('Confirmá tu correo para jugar con amigos.'), { code: 'cuenta' });
  if (!p || p.email !== acc.email || !p.registrado || !p.apodo) throw Object.assign(new Error('Elegí tu alias en «Mi perfil» para jugar con amigos.'), { code: 'alias' });
  return {
    uid: user.uid,
    alias: p.apodo,
    clave: aliasKey(p.apodo),
    jerarquia: (p.totales ? rankOf(p.totales.puntos) : rankFind(p.jerarquia)).code, // el código (AP, VS, CB…)
    avatar: p.avatar ? JSON.stringify(p.avatar).slice(0, 600) : '',
  };
}

/* ---------- hora del servidor ---------- */
let offset = 0, offsetOn = false;
/** La hora de Firebase (todos ven el mismo reloj) */
export const serverNow = () => Date.now() + offset;
async function syncClock() {
  if (offsetOn) return;
  offsetOn = true;
  const { db, D } = await fbDb();
  D.onValue(D.ref(db, '.info/serverTimeOffset'), (s) => { offset = Number(s.val()) || 0; });
}

/* ---------- vestíbulo ---------- */
/** Mira todas las salas en vivo. cb(lista) con { id, nombre, admin, privada, estado, tamano, espera, finEspera,
 *  jugadores: [...], ia: [...], marcador }. De paso borra las salas vacías o abandonadas. Devuelve la función para dejar de mirar. */
export async function watchRooms(cb) {
  const { db, D } = await fbDb();
  syncClock();
  const cleaned = new Set();
  return D.onValue(D.ref(db, 'salas'), (snap) => {
    const list = [];
    snap.forEach((c) => {
      const r = roomFrom(c.key, c.val());
      if (!r) return;
      const stale = !r.jugadores.length || r.finEspera < serverNow() - 3600000;
      if (stale) {
        if (!cleaned.has(r.id)) { cleaned.add(r.id); dropRoom(r.id).catch(() => {}); }
        return;
      }
      list.push(r);
    });
    list.sort((a, b) => b.creada - a.creada);
    cb(list);
  }, () => cb(null));
}

/** Sala con las listas ordenadas (o null si está rota) */
export function roomFrom(id, v) {
  if (!v || !v.admin) return null;
  const people = Object.entries(v.jugadores || {}).map(([uid, j]) => ({ uid, ...j, ia: false }));
  const bots = Object.entries(v.ia || {}).map(([uid, j]) => ({ uid, ...j, ia: true }));
  const byOrder = (a, b) => (a.orden || 0) - (b.orden || 0);
  people.sort(byOrder);
  bots.sort((a, b) => a.uid.localeCompare(b.uid, 'es', { numeric: true }));
  return {
    id, nombre: v.nombre || 'Sala', admin: v.admin, privada: !!v.privada, estado: v.estado || 'espera', tamano: v.tamano || 3,
    espera: v.espera || 3, creada: v.creada || 0, finEspera: v.finEspera || 0, empieza: v.empieza || 0, termina: v.termina || 0,
    ronda: v.ronda || 0, registroId: v.registroId || '', iaHost: v.iaHost || '', marcador: v.marcador || { rojo: 0, azul: 0 },
    jugadores: people, ia: bots, todos: [...people, ...bots],
  };
}
/** Cuántos hay en cada bando (personas + IA) */
export const sideCount = (r, side) => r.todos.filter((j) => j.bando === side).length;

/** Borra una sala con todo lo suyo (vacía, vieja, o la cierra su admin) */
async function dropRoom(id) {
  const { db, D } = await fbDb();
  await D.update(D.ref(db), { [`salas/${id}`]: null, [`chat/${id}`]: null, [`claves/${id}`]: null, [`echados/${id}`]: null,
    [`ingresos/${id}`]: null, [`ritmo/${id}`]: null, [`juego/${id}`]: null });
}

/** Crea una sala y entra como admin. Devuelve su id. */
export async function createRoom({ nombre, privada = false, password = '', tamano = 3, espera = 3 }) {
  const me = await whoAmI();
  const { db, D } = await fbDb();
  await syncClock();
  const id = D.push(D.ref(db, 'salas')).key;
  const name = cleanText(nombre).slice(0, 30) || `Sala de ${me.alias}`;
  const upd = {
    [`salas/${id}`]: {
      nombre: name, admin: me.uid, privada: !!privada, estado: 'espera', tamano: SIZES.includes(+tamano) ? +tamano : 3,
      espera: WAITS.includes(+espera) ? +espera : 3, creada: D.serverTimestamp(), finEspera: Math.round(serverNow() + (WAITS.includes(+espera) ? +espera : 3) * 60000),
      ronda: 0, jugadores: { [me.uid]: player(me, 'rojo', D) }, miembros: { [me.uid]: true },
    },
    [`creo/${me.uid}`]: D.serverTimestamp(),
  };
  if (privada) upd[`claves/${id}`] = await roomHash(id, password);
  try {
    await D.update(D.ref(db), upd);
  } catch (e) {
    throw new Error(/permission/i.test(e.message) ? 'Esperá unos segundos antes de crear otra sala.' : 'No se pudo crear la sala. Probá de nuevo.');
  }
  return id;
}
const player = (me, bando, D) => {
  const j = { alias: me.alias, clave: me.clave, jerarquia: me.jerarquia, bando, orden: D.serverTimestamp(), cel: !!IS_MOBILE };
  if (me.avatar) j.avatar = me.avatar;
  return j;
};

/** Lee una sala una vez (o null si no existe) */
export async function getRoom(id) {
  const { db, D } = await fbDb();
  const s = await D.get(D.ref(db, `salas/${id}`));
  return roomFrom(id, s.val());
}

/** Entra a una sala. hash: la huella de la contraseña (o password). Lanza un error con el motivo para mostrar. */
export async function joinRoom(id, { password = '', hash = '' } = {}) {
  const me = await whoAmI();
  const { db, D } = await fbDb();
  await syncClock();
  const r = await getRoom(id);
  if (!r) throw new Error('Esa sala ya no existe.');
  const kicked = (await D.get(D.ref(db, `echados/${id}/${me.uid}`)).catch(() => null))?.val();
  if (kicked) throw Object.assign(new Error('El admin te sacó de esta sala: no podés volver a entrar.'), { code: 'echado' });
  const already = r.jugadores.some((j) => j.uid === me.uid);
  if (!already) {
    if (r.estado !== 'espera') {
      const member = (await D.get(D.ref(db, `salas/${id}/miembros/${me.uid}`)).catch(() => null))?.val();
      if (!member) throw new Error('Esa sala ya está jugando. Esperá a que termine o elegí otra.');
    }
    if (r.todos.length >= r.tamano * 2) throw new Error('La sala está llena.');
    if (r.privada && r.admin !== me.uid) {
      const h = hash || (password ? await roomHash(id, password) : '');
      if (!h) throw Object.assign(new Error('Esta sala es privada: escribí la contraseña.'), { code: 'clave' });
      await D.set(D.ref(db, `ingresos/${id}/${me.uid}`), h);
    }
    const side = sideCount(r, 'rojo') <= sideCount(r, 'azul') ? 'rojo' : 'azul';
    try {
      await D.set(D.ref(db, `salas/${id}/jugadores/${me.uid}`), player(me, side, D));
    } catch (e) {
      if (r.privada) throw Object.assign(new Error('La contraseña no es correcta.'), { code: 'clave' });
      throw new Error('No se pudo entrar a la sala. Probá de nuevo.');
    }
    if (r.estado === 'espera') D.set(D.ref(db, `salas/${id}/miembros/${me.uid}`), true).catch(() => {});
  }
  return openRoom(id, me, { fresh: !already });
}

/* ---------- dentro de la sala ---------- */
/** La sala abierta: avisa los cambios y hace las tareas del admin (pasar el mando, empezar a tiempo).
 *  Devuelve { me, on(evento, cb), say(texto), setSide(b), leave(), kick(uid), addAI(b), removeAI(b),
 *  setPrivate(on, password), startNow(), inviteLink(), room() }.
 *  Eventos: 'room' (sala), 'chat' (mensaje), 'gone' ({ motivo: 'echado' | 'borrada' }), 'start' (sala). */
async function openRoom(id, me, { fresh }) {
  const { db, D } = await fbDb();
  const handlers = { room: [], chat: [], gone: [], start: [] };
  const emit = (ev, x) => handlers[ev].forEach((f) => { try { f(x); } catch (e) { console.error(e); } });
  const myRef = D.ref(db, `salas/${id}/jugadores/${me.uid}`);
  await D.onDisconnect(myRef).remove();
  let room = null, closed = false, lastStartRound = -1, tick = 0, bandoBefore = '';
  const offs = [];
  const queue = []; let sending = false, lastSent = 0;
  const known = new Map(); // uid → alias (para avisar quién se fue)
  const kickedNow = new Set(); // echados por mí (ya tienen su aviso)
  const chatLog = []; // los mensajes ya llegados (la pantalla puede suscribirse después)

  /** Mensajes con el ritmo de las reglas (uno cada 2 segundos por persona) */
  function post(msg) {
    queue.push(msg);
    pump();
  }
  async function pump() {
    if (sending || !queue.length || closed) return;
    sending = true;
    const wait = Math.max(0, lastSent + 2100 - Date.now());
    if (wait) await new Promise((r) => setTimeout(r, wait));
    const msg = queue.shift();
    const key = D.push(D.ref(db, `chat/${id}`)).key;
    try {
      await D.update(D.ref(db), { [`chat/${id}/${key}`]: { uid: me.uid, t: D.serverTimestamp(), ...msg }, [`ritmo/${id}/${me.uid}`]: D.serverTimestamp() });
      lastSent = Date.now();
    } catch (e) {
      lastSent = Date.now(); // el ritmo no dio: se reintenta una vez
      if (!msg.retry) queue.unshift({ ...msg, retry: true });
    }
    sending = false;
    pump();
  }

  offs.push(D.onValue(D.ref(db, `salas/${id}`), (snap) => {
    const r = roomFrom(id, snap.val());
    if (!r) { if (!closed) { closed = true; cleanup(); emit('gone', { motivo: 'borrada' }); } return; }
    const prev = room;
    room = r;
    bandoBefore = r.jugadores.find((j) => j.uid === me.uid)?.bando || bandoBefore;
    const mine = r.jugadores.find((j) => j.uid === me.uid);
    if (!mine && prev && prev.jugadores.some((j) => j.uid === me.uid)) {
      // me sacaron (o se cortó y Firebase me quitó): si estoy echado, no vuelvo
      D.get(D.ref(db, `echados/${id}/${me.uid}`)).then((s) => {
        if (s.val()) { closed = true; cleanup(); emit('gone', { motivo: 'echado' }); }
        else if (!closed) D.set(myRef, player(me, prev.jugadores.find((j) => j.uid === me.uid)?.bando || 'rojo', D)).catch(() => {});
      }).catch(() => {});
    }
    adminDuties(prev, r);
    if (room !== r) return; // adminDuties escribió y Firebase ya avisó la versión nueva: esta quedó vieja
    r.jugadores.forEach((j) => known.set(j.uid, j.alias));
    emit('room', r);
    if (r.estado === 'juego' && r.ronda !== lastStartRound) { lastStartRound = r.ronda; emit('start', r); }
  }));
  // si se corta la conexión (un túnel, otra app en el celular), Firebase te saca de la sala; al volver la conexión
  // hay que volver a dejar armado el «si me desconecto, sacame» (y la sala te vuelve a poner: ver arriba)
  let wasOff = false;
  offs.push(D.onValue(D.ref(db, '.info/connected'), (s) => {
    if (!s.val()) { wasOff = true; return; }
    if (!wasOff || closed) return;
    wasOff = false;
    D.onDisconnect(myRef).remove().catch(() => {});
    if (room && !room.jugadores.some((j) => j.uid === me.uid)) {
      D.get(D.ref(db, `echados/${id}/${me.uid}`)).then((e) => {
        if (!e.val() && !closed) D.set(myRef, player(me, bandoBefore || 'rojo', D)).catch(() => {});
      }).catch(() => {});
    }
  }));
  // chat: los últimos 50
  offs.push(D.onChildAdded(D.query(D.ref(db, `chat/${id}`), D.orderByChild('t'), D.limitToLast(50)), (s) => { const m = { id: s.key, ...s.val() }; chatLog.push(m); if (chatLog.length > 50) chatLog.shift(); emit('chat', m); }, (e) => console.warn('chat', e.message)));

  /** Lo que hace el admin (o el que tiene que pasar a serlo) cada vez que cambia la sala */
  function adminDuties(prev, r) {
    const amAdmin = r.admin === me.uid;
    const adminHere = r.jugadores.some((j) => j.uid === r.admin);
    if (!adminHere) {
      // el que entró primero (después del admin que se fue) toma el mando
      const next = r.jugadores[0];
      if (next && next.uid === me.uid) {
        D.set(D.ref(db, `salas/${id}/admin`), me.uid).then(() => {
          const oldAlias = known.get(r.admin);
          if (oldAlias) post({ tipo: 'salio', quien: oldAlias });
          post({ tipo: 'admin', quien: me.alias });
        }).catch(() => {});
      }
      return;
    }
    // en juego: si se fue la compu que mueve las IA, las toma el admin
    if (amAdmin && r.estado === 'juego' && r.iaHost && !r.jugadores.some((j) => j.uid === r.iaHost)) {
      D.set(D.ref(db, `salas/${id}/iaHost`), me.uid).catch(() => {});
    }
    if (!amAdmin || !prev) return;
    // avisos de los que se fueron (los echados ya tienen su aviso)
    for (const j of prev.jugadores) {
      if (j.uid !== me.uid && !r.jugadores.some((x) => x.uid === j.uid) && !kickedNow.has(j.uid)) post({ tipo: 'salio', quien: j.alias });
    }
  }

  // reloj del admin: empieza cuando se acaba la espera (si hay al menos uno en cada bando)
  tick = setInterval(() => {
    if (!room || closed || room.admin !== me.uid) return;
    if (room.estado === 'espera' && serverNow() >= room.finEspera && canStart(room)) start();
    // una partida que quedó colgada (todos se fueron antes del final): vuelve a la espera
    if (room.estado !== 'espera' && serverNow() > (room.empieza || 0) + GAME_MS + 20000) api.backToWaiting();
  }, 500);

  function cleanup() {
    clearInterval(tick);
    offs.forEach((f) => { try { f(); } catch { /* ya estaba */ } });
    D.onDisconnect(myRef).cancel().catch(() => {});
  }
  async function start() {
    if (!room || room.estado !== 'espera') return;
    const S = `salas/${id}/`;
    // la partida anterior (posiciones y avisos) se borra al empezar la nueva
    const upd = { [`juego/${id}`]: null, [S + 'estado']: 'juego', [S + 'empieza']: Math.round(serverNow() + 4000), [S + 'ronda']: (room.ronda || 0) + 1,
      [S + 'iaHost']: me.uid, [S + 'marcador']: { rojo: 0, azul: 0 } };
    await D.update(D.ref(db), upd).catch((e) => console.warn('No se pudo empezar', e));
  }

  if (fresh) post({ tipo: 'entro', quien: me.alias });

  const api = {
    id, me,
    room: () => room,
    on(ev, cb) { handlers[ev].push(cb); if (ev === 'room' && room) cb(room); if (ev === 'chat') chatLog.forEach((m) => cb(m)); if (ev === 'start' && room?.estado === 'juego') cb(room); /* entraste con la partida empezada */ return () => { handlers[ev] = handlers[ev].filter((f) => f !== cb); }; },
    say(texto) {
      const t = cleanText(texto).slice(0, 150);
      if (!t) return false;
      post({ alias: me.alias, texto: t });
      return true;
    },
    async setSide(bando) {
      if (!room) return;
      if (room.jugadores.find((j) => j.uid === me.uid)?.bando === bando) return;
      await D.update(myRef, { bando });
    },
    async kick(uid) {
      if (!room || room.admin !== me.uid || uid === me.uid) return;
      const j = room.jugadores.find((x) => x.uid === uid);
      kickedNow.add(uid);
      await D.update(D.ref(db), { [`echados/${id}/${uid}`]: true, [`salas/${id}/jugadores/${uid}`]: null });
      if (j) post({ tipo: 'echado', quien: j.alias });
    },
    /** Suma una IA al bando, con su dificultad ('facil' | 'media' | 'dificil') */
    async addAI(bando, nivel = 'media') {
      if (!room || room.admin !== me.uid || room.todos.length >= room.tamano * 2) return;
      const used = new Set(room.ia.map((x) => Number(x.uid.split('_')[2])));
      let n = 1;
      while (used.has(n)) n++;
      await D.set(D.ref(db, `salas/${id}/ia/ia_${bando}_${n}`), { alias: `IA ${n}`, bando, nivel: LEVELS.includes(nivel) ? nivel : 'media', orden: D.serverTimestamp() });
    },
    /** Cambia la dificultad de una IA (en la sala de espera) */
    async setAILevel(uid, nivel) {
      if (!room || room.admin !== me.uid || !LEVELS.includes(nivel) || !room.ia.some((x) => x.uid === uid)) return;
      await D.set(D.ref(db, `salas/${id}/ia/${uid}/nivel`), nivel);
    },
    async removeAI(bando) {
      if (!room || room.admin !== me.uid) return;
      const last = room.ia.filter((x) => x.bando === bando).pop();
      if (last) await D.remove(D.ref(db, `salas/${id}/ia/${last.uid}`));
    },
    async setPrivate(on, password = '') {
      if (!room || room.admin !== me.uid) return;
      if (on) await D.update(D.ref(db), { [`claves/${id}`]: await roomHash(id, password), [`salas/${id}/privada`]: true });
      else await D.set(D.ref(db, `salas/${id}/privada`), false);
      post({ tipo: on ? 'privada' : 'publica', quien: me.alias });
    },
    startNow: () => (room && room.admin === me.uid && canStart(room) ? start() : null),
    /** Revancha: vuelve a la sala de espera con una nueva espera */
    async backToWaiting() {
      if (!room || room.admin !== me.uid || room.estado === 'espera') return;
      await D.update(D.ref(db, `salas/${id}`), { estado: 'espera', finEspera: Math.round(serverNow() + room.espera * 60000) });
    },
    /** El admin: marcador en vivo (para el vestíbulo) y el ID de la partida en la planilla */
    setScore: (rojo, azul) => (room?.admin === me.uid ? D.update(D.ref(db, `salas/${id}/marcador`), { rojo, azul }).catch(() => {}) : null),
    setRecordId: (rid) => (room?.admin === me.uid ? D.set(D.ref(db, `salas/${id}/registroId`), rid).catch(() => {}) : null),
    async inviteLink() {
      const u = new URL(location.origin + '/');
      u.searchParams.set('sala', id);
      // en las privadas, el link del admin entra directo: lleva la huella de la contraseña
      if (room?.privada && room.admin === me.uid) {
        const h = await D.get(D.ref(db, `claves/${id}`)).then((s) => s.val()).catch(() => null);
        if (h) u.searchParams.set('k', h);
      }
      return u.toString();
    },
    async leave() {
      if (closed) return;
      closed = true;
      cleanup();
      const r = room;
      const others = r ? r.jugadores.filter((j) => j.uid !== me.uid) : [];
      try {
        if (!others.length) await dropRoom(id); // era el último: la sala se borra
        else await D.remove(myRef);
      } catch (e) {
        await D.remove(myRef).catch(() => {});
      }
    },
  };
  return api;
}

/* ---------- espectadores ---------- */
// Cualquiera con cuenta puede mirar una partida pública en juego (las reglas lo permiten solo en las públicas).
// Mientras mira queda anotado en /juego/{sala}/miran/{uid} con su alias (así los jugadores ven «👁 3» y saben de
// quién son los corazones); al irse o cerrar la página, Firebase lo borra. Los corazones van a /juego/{sala}/fans
// ({ de, a, n, t }: n corazones juntos), uno cada 1,5 segundos por espectador (las reglas lo controlan con /ritmo).

/** Cuántos miran una sala en juego. cb(cantidad, { uid: alias }). Devuelve la función para dejar de mirar. */
export async function watchViewers(id, cb) {
  const { db, D } = await fbDb();
  return D.onValue(D.ref(db, `juego/${id}/miran`), (s) => {
    const who = {};
    s.forEach((c) => { who[c.key] = c.val()?.alias || ''; });
    cb(Object.keys(who).length, who);
  }, () => cb(0, {}));
}

/** Empieza a mirar una sala en juego. Devuelve { me, room, onRoom(cb), sendHearts(uid, n), leave() } o lanza el motivo. */
export async function spectateRoom(id) {
  const me = await whoAmI();
  const { db, D } = await fbDb();
  await syncClock();
  const r = await getRoom(id);
  if (!r) throw new Error('Esa sala ya no existe.');
  if (r.privada) throw new Error('Esta sala es privada: solo se pueden mirar las públicas.');
  if (r.estado !== 'juego' || serverNow() > r.empieza + GAME_MS) throw new Error('Esa partida ya terminó. Elegí otra o esperá la próxima.');
  if (r.jugadores.some((j) => j.uid === me.uid)) throw new Error('Estás jugando en esta sala.');
  const myRef = D.ref(db, `juego/${id}/miran/${me.uid}`);
  try {
    await D.set(myRef, { alias: me.alias, clave: me.clave });
  } catch (e) {
    throw new Error('No se pudo entrar a mirar. Probá de nuevo.');
  }
  D.onDisconnect(myRef).remove().catch(() => {});
  const offs = [];
  let room = r, closed = false;
  // si se corta la conexión, al volver se anota de nuevo
  let wasOff = false;
  offs.push(D.onValue(D.ref(db, '.info/connected'), (s) => {
    if (!s.val()) { wasOff = true; return; }
    if (!wasOff || closed) return;
    wasOff = false;
    D.onDisconnect(myRef).remove().catch(() => {});
    D.set(myRef, { alias: me.alias, clave: me.clave }).catch(() => {});
  }));
  const handlers = [];
  offs.push(D.onValue(D.ref(db, `salas/${id}`), (snap) => {
    room = roomFrom(id, snap.val());
    handlers.forEach((f) => { try { f(room); } catch (e) { console.error(e); } });
  }));
  let lastHeart = 0;
  return {
    me, id,
    room: () => room,
    /** cb(sala) cada vez que cambia (null: se borró) */
    onRoom(cb) { handlers.push(cb); return () => handlers.splice(handlers.indexOf(cb), 1); },
    /** Manda n corazones juntos a un jugador (o IA). Devuelve false si todavía no pasó el tiempo entre envíos. */
    async sendHearts(to, n) {
      if (closed || Date.now() - lastHeart < 1600) return false;
      lastHeart = Date.now();
      const key = D.push(D.ref(db, `juego/${id}/fans`)).key;
      await D.update(D.ref(db), {
        [`juego/${id}/fans/${key}`]: { de: me.uid, a: to, n: Math.max(1, Math.min(20, n | 0)), t: D.serverTimestamp() },
        [`juego/${id}/ritmo/${me.uid}`]: D.serverTimestamp(),
      });
      return true;
    },
    async leave() {
      if (closed) return;
      closed = true;
      offs.forEach((f) => { try { f(); } catch { /* ya estaba */ } });
      D.onDisconnect(myRef).cancel().catch(() => {});
      await D.remove(myRef).catch(() => {});
    },
  };
}

/** ¿Se puede empezar? Al menos uno en cada bando (persona o IA) */
export const canStart = (r) => sideCount(r, 'rojo') > 0 && sideCount(r, 'azul') > 0;
