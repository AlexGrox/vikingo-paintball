/* ==========================================================================
   Partida en línea («Jugar con amigos»): todos en el escenario del juego en equipo, cada uno en su bando.
   - Arranca con una cuenta regresiva de 3 segundos con la hora del servidor (la misma para todos).
   - Cada compu o celular manda lo suyo 10 veces por segundo (posición, hacia dónde mira, agachado, salto,
     carrera y eliminado; si está quieto, una vez por segundo). Los demás se ven con su soldado personalizado,
     su insignia y su alias arriba y la flecha de su color, con 150 ms de retraso para que el movimiento sea suave.
   - Tiros: se ven las bolitas de todos. A quién le pegaron lo decide el que tiró: avisa «te pegué» y el que
     recibe lo ignora si está protegido (recién vuelto, en su zona de baja o ya eliminado); si cuenta, avisa la baja.
   - El marcador sale de las bajas avisadas: todos ven lo mismo. El reloj de 5 minutos, de la hora del servidor.
   - La IA de la sala la mueve una sola compu (iaHost, la del admin): las IA de verdad corren ahí con la misma
     inteligencia del juego en equipo (squad.js) y se transmiten como un jugador más; en las otras compus se ven
     como los demás jugadores. Si esa compu se va, el admin toma las IA desde donde estaban.
   - Al final: resultados con las bajas de cada jugador, los puntos de cada uno (con cuenta) y su ascenso;
     «Volver a la sala» (revancha) o «Salir al vestíbulo». El admin anota la partida en la planilla.
   - Espectadores (startSpectate): cualquiera con cuenta mira una partida pública en juego sin participar: la cámara
     sigue a un jugador desde atrás (◀ ▶ para cambiar) o muestra la cancha desde arriba; ve las bolitas, las bajas,
     el reloj y el marcador. Con ❤️ le manda corazones al jugador que está mirando: suben sobre su cabeza para
     todos, el jugador ve quién se los mandó y al final aparecen en la tabla de resultados. Los jugadores ven
     cuántos miran («👁 3» al lado del marcador).
   La sala y sus avisos están en online.js; la pantalla del juego (reloj, marcador, bolitas), en team.js.
   ========================================================================== */
import * as THREE from 'three';
import { el, modal } from './ui.js';
import { floatMessage } from './screen-splats.js';
import { logEvent, who, clearEvents } from './eventlog.js';
import { trackEvent } from './analytics.js';
import { loadSoldier, SOLDIER_HEIGHT } from './soldier.js';
import { dressAvatar } from './avatar.js';
import { makeArrow, UNIT_R, inBaseZone } from './squad.js';
import { startOnlineGame, setOnlineScore, setOnlineViewers, endOnlineGame, refreshTeamButton } from './team.js';
import { battleStart, battleEnd, matchStart, matchEnd, getAccount, rankOf, rankFind, rankIcon } from './cuenta.js';
import { insigniaUrl } from './insignias.js';
import { fbDb } from './fb.js';
import { serverNow, GAME_MS, spectateRoom } from './online.js';

const SEND_MS = 100; // 10 veces por segundo
const IDLE_MS = 1000; // quieto: una vez por segundo
const DELAY = 110; // ms de retraso mínimo al mostrar a los demás (movimiento suave); se suma el vaivén de la conexión
const EXTRA_MAX = 260; // … hasta este tanto más, con una conexión muy despareja (celular)
const AHEAD_MAX = 220; // si un aviso se demora, se sigue moviendo en la misma dirección hasta este tiempo
const SHOT_FLUSH = 250; // los tiros se juntan y se mandan de a grupos (4 por segundo como mucho)
const SIDE = { rojo: 'red', azul: 'blue' };
const PAINT = ['#ff3b1f', '#ffd60a', '#27e36b', '#1e90ff', '#ff2d92', '#b45cff', '#ff8a00', '#00e5ff'];
const badge = (jer) => rankIcon(jer); // insignia de la jerarquía
const r2 = (v) => Math.round(v * 100) / 100;
const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

let current = null; // la partida en curso

/** La arranca la sala (lobby.js) cuando el admin empieza. done(): volver a la sala */
export async function startNetGame({ session, room, done, getScene, dismissWelcome }) {
  if (current) return;
  const scene = getScene();
  if (!scene?.team || !scene.world) { done(); return; }
  const me = session.me;
  const mine = room.jugadores.find((j) => j.uid === me.uid);
  if (!mine) { done(); return; }
  const { db, D } = await fbDb();
  const id = room.id;
  const side = SIDE[mine.bando];
  const W = scene.world;
  const g = current = {
    session, room, done, scene, me, side, id, D, db,
    offs: [], puppets: new Map(), kills: {}, deaths: {}, outNow: new Set(), score: { red: 0, blue: 0 },
    names: {}, sides: {}, host: room.iaHost === me.uid, started: false, over: false, seen: new Set(),
    shotQ: new Map(), lastFlush: 0, claimed: new Map(), raf: 0, sendT: 0, lastSent: null, lastSentAt: 0, aiSent: new Map(),
    hearts: {}, fanNames: {}, fx: [], heartMsg: {},
  };
  for (const j of room.todos) { g.names[j.uid] = j.alias; g.sides[j.uid] = SIDE[j.bando]; }
  // IA de la sala: ia_rojo_1… → la unidad k de ese equipo en squad.js (en orden)
  g.aiIds = { red: room.ia.filter((x) => x.bando === 'rojo').map((x) => x.uid).sort(), blue: room.ia.filter((x) => x.bando === 'azul').map((x) => x.uid).sort() };
  g.aiOf = (u) => g.aiIds[u.team]?.[u.k] || null;
  // dificultad de cada IA (la eligió el admin al agregarla)
  const nivelOf = (aid) => room.ia.find((x) => x.uid === aid)?.nivel || 'media';
  g.levels = { red: g.aiIds.red.map(nivelOf), blue: g.aiIds.blue.map(nivelOf) };
  g.unitOf = (aid) => {
    for (const t of ['red', 'blue']) { const k = g.aiIds[t].indexOf(aid); if (k >= 0) return scene.team.squad.unit(t, k); }
    return null;
  };

  const posRef = D.ref(db, `juego/${id}/pos/${me.uid}`);
  D.onDisconnect(posRef).remove().catch(() => {});
  // al volver la conexión: de nuevo el «si me desconecto, borrá mi posición» y se manda enseguida dónde estás
  let wasOff = false;
  g.offs.push(D.onValue(D.ref(db, '.info/connected'), (s) => {
    if (!s.val()) { wasOff = true; return; }
    if (!wasOff) return;
    wasOff = false;
    D.onDisconnect(posRef).remove().catch(() => {});
    g.lastSent = null;
  }));
  const evRef = D.ref(db, `juego/${id}/ev`);
  const post = (ev) => D.set(D.push(evRef), { ...ev, t: D.serverTimestamp() }).catch((e) => console.warn('Aviso de la partida', e.message));
  g.post = post;

  // las fichas de los demás (jugadores y, si esta compu no mueve las IA, también las IA)
  for (const j of room.todos) if (j.uid !== me.uid && !(g.host && j.ia)) addPuppet(g, W, j);

  // cuenta regresiva (la misma para todos: la hora del servidor)
  dismissWelcome?.();
  const teamBtn = document.getElementById('team-btn');
  if (teamBtn) teamBtn.hidden = true; // durante la cuenta no se puede empezar otra partida
  const cd = countdown(room.empieza, side);
  const endAt = () => performance.now() + (room.empieza + GAME_MS - serverNow());
  g.tokenP = battleStart({ modo: 'amigos' }); // con cuenta: permiso para sumar la partida
  if (room.admin === me.uid && !room.registroId) {
    const humans = room.jugadores;
    matchStart({ tipo: 'amigos', sala: room.nombre, admin: me.alias, privada: room.privada, tamano: room.tamano,
      rojo: humans.filter((j) => j.bando === 'rojo').length, azul: humans.filter((j) => j.bando === 'azul').length,
      iaRojo: g.aiIds.red.length, iaAzul: g.aiIds.blue.length, celulares: humans.filter((j) => j.cel).length, compus: humans.filter((j) => !j.cel).length,
    }).then((rid) => { if (rid) session.setRecordId(rid); });
  }

  // avisos de la partida (desde un poco antes de empezar: si entrás tarde, ves las bajas que ya hubo)
  g.offs.push(D.onChildAdded(D.query(evRef, D.orderByChild('t'), D.startAt(room.empieza - 10000)), (s) => onNetEvent(g, s.key, s.val())));
  // posiciones
  const posAll = D.ref(db, `juego/${id}/pos`);
  const onPos = (s) => { if (s.key !== me.uid) g.puppets.get(s.key)?.push(s.val()); };
  g.offs.push(D.onChildAdded(posAll, onPos), D.onChildChanged(posAll, onPos),
    D.onChildRemoved(posAll, (s) => g.puppets.get(s.key)?.gone()));
  // espectadores (cuántos miran y sus alias) y los corazones que mandan
  watchFans(g, (n) => setOnlineViewers(n));
  // cambios en la sala: se fue alguien, cambió quién mueve las IA, se cerró
  g.offs.push(session.on('room', (r) => onRoom(g, r)));
  g.offs.push(session.on('gone', () => { if (current === g) { cleanup(g); endOnlineGame(); toast('La sala se cerró.'); done(); } }));

  // a jugar cuando termina la cuenta
  const wait = Math.max(0, room.empieza - serverNow());
  await new Promise((r) => setTimeout(r, wait));
  cd.remove();
  if (current !== g) return;
  if (serverNow() > room.empieza + GAME_MS - 3000) { cleanup(g); done(); return; } // ya terminó
  const ok = await startOnlineGame({
    side, slot: Math.max(0, room.jugadores.filter((j) => j.bando === mine.bando).findIndex((j) => j.uid === me.uid)), endAt: endAt(), ai: g.host ? { red: g.aiIds.red.length, blue: g.aiIds.blue.length } : { red: 0, blue: 0 }, levels: g.levels,
    hooks: { onEvent: (t, d) => onLocalEvent(g, t, d), onExit: () => leave(g), onFinish: () => finish(g), board: () => boardRows(g) },
  });
  if (!ok) { cleanup(g); done(); return; }
  g.started = true;
  trackEvent('amigos_partida', { tamano: room.tamano, ia: room.ia.length });
  // enganches en la escena: los demás se ven, se chocan y se les puede pegar
  scene.team.net = {
    bodies: () => [...g.puppets.values()].filter((p) => p.shown).map((p) => ({ x: p.x, z: p.z, r: UNIT_R })),
    allies: () => [...g.puppets.values()].filter((p) => p.shown && p.team === g.side).map((p) => ({ x: p.x, z: p.z, alive: p.alive })), // (minimapa)
    hitTest: (ray) => hitPuppets(g, (p) => p.rayHit(ray)),
    segmentHit: (from, to) => hitPuppets(g, (p) => p.segHit(from, to)),
    onHit: (h) => {
      // una ráfaga puede pegarle varias veces: se avisa una sola
      const now = performance.now();
      if (now - (g.claimed.get(h.puppet.id) || -1e9) < 1500) return;
      g.claimed.set(h.puppet.id, now);
      post({ tipo: 'tiro', de: me.uid, a: h.puppet.id });
    },
    onShot: (start, end) => queueShot(g, me.uid, start, end),
  };
  scene.team.onAIFire = (u, from, dir) => {
    const aid = g.aiOf(u);
    if (aid) queueShot(g, aid, from, from.clone().addScaledVector(dir, 40));
  };
  if (g.host) becomeHost(g, false);
  applyScore(g);
  // cada cuadro: los demás; 10 veces por segundo: lo tuyo (y las IA si las movés vos)
  let last = performance.now();
  const loop = (now) => {
    if (current !== g) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    for (const p of g.puppets.values()) p.update(dt, W.camera);
    updateFx(g, dt);
    if (now - g.sendT >= SEND_MS) { g.sendT = now; sendMine(g, posRef); if (g.host) sendAI(g); }
    if (g.shotQ.size && now - g.lastFlush >= SHOT_FLUSH) flushShots(g);
    g.raf = requestAnimationFrame(loop);
  };
  g.raf = requestAnimationFrame(loop);
  addEventListener('pagehide', g.onHide = () => { if (!g.over) saveBattle(g, true, true); });
}

/* ---------- cuenta regresiva ---------- */
function countdown(at, side) {
  const num = el('div.nc-num', {}, '3');
  const box = el('div#net-countdown', { role: 'status' },
    el('p.nc-side', {}, 'Jugás en el equipo ', el('strong.' + (side === 'red' ? 'team-red' : 'team-blue'), {}, side === 'red' ? 'rojo' : 'azul')),
    num,
    el('p.nc-help', {}, side === 'red' ? 'Tu bandera es la roja, detrás de donde arrancás.' : 'Tu bandera es la azul, detrás de donde arrancás.'));
  document.body.append(box);
  const t = setInterval(() => {
    if (!box.isConnected) { clearInterval(t); return; }
    const left = Math.ceil((at - serverNow()) / 1000);
    num.textContent = left > 0 ? String(Math.min(3, left)) : '¡Ya!';
  }, 100);
  return box;
}

/* ---------- los demás jugadores ---------- */
function addPuppet(g, W, j) {
  const team = SIDE[j.bando];
  const p = {
    id: j.uid, team, alias: j.alias, ia: !!j.ia, buf: [], shown: false, x: 0, z: 0, yaw: 0, pitch: 0, out: false, crouch: false,
    heading: team === 'red' ? Math.PI : 0, spd: 0, shotAt: -1e9, outT: -1, turned: false, s: null, holder: null,
    a: new THREE.Vector3(), b: new THREE.Vector3(), aim: new THREE.Vector3(), r: 0.34, alive: false,
  };
  p.arrow = team === 'blue' ? makeArrow(0x2f7bff, 0x0a2a66) : makeArrow(0xff3b2f, 0x5a0d08);
  p.tag = j.ia ? nameTag(`🤖 ${j.alias}`, team) : nameTag(j.alias, team, insigniaUrl(rankFind(j.jerarquia).code));
  W.scene.add(p.arrow, p.tag);
  loadSoldier({ ally: team === 'red' || !j.ia, shadows: W.mobile ? 'body' : true }).then(async (s) => {
    if (current !== g) return;
    const h = new THREE.Group();
    h.name = 'en-linea-' + j.alias;
    h.add(s.root);
    h.visible = false;
    W.scene.add(h);
    s.start();
    p.s = s;
    p.holder = h;
    if (j.avatar) { try { await dressAvatar(s.root, JSON.parse(j.avatar)); } catch { /* soldado común */ } }
  }).catch((e) => console.warn('Jugador sin soldado', e));
  // la hora de cada aviso es la del reloj de Firebase de quien lo manda, que en un celular puede estar corrido
  // varias décimas: por eso cada uno mide su propia diferencia con cada jugador (off) y cuánto varía (jit)
  p.push = (v) => {
    if (!v || typeof v.x !== 'number') return;
    const t = v.t || serverNow();
    const o = performance.now() - t; // demora de este aviso + diferencia de relojes
    if (p.off == null || o < p.off) p.off = o; // el que llegó más rápido marca la diferencia
    else p.off += (o - p.off) * 0.01; // (de a poco hacia arriba, por si cambia la red)
    p.jit = (p.jit || 0) + ((o - p.off) - (p.jit || 0)) * 0.1;
    p.buf.push({ t, x: v.x, z: v.z, h: v.h || 0, p: v.p || 0, e: v.e | 0, y: v.y || 0, v: v.v || 0 });
    while (p.buf.length > 30) p.buf.shift();
  };
  p.gone = () => { p.buf.length = 0; p.shown = false; };
  p.update = (dt, camera) => updatePuppet(p, dt, camera, W);
  const axA = new THREE.Vector3(), axB = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
  const hitRay = new THREE.Raycaster(), dir = new THREE.Vector3();
  p.rayHit = (ray) => {
    if (!p.shown || !p.alive || !p.s || inBaseZone(p.team, p.x, p.z)) return null;
    axA.copy(p.holder.position).addScaledVector(UP, 0.25);
    axB.copy(p.holder.position).addScaledVector(UP, 1.8);
    if (ray.ray.distanceSqToSegment(axA, axB) > 1.4 ** 2) return null;
    p.holder.updateMatrixWorld(true);
    const h = ray.intersectObjects(p.s.meshes, false)[0];
    return h ? { point: h.point.clone(), distance: h.distance, puppet: p } : null;
  };
  p.segHit = (from, to) => {
    const len = dir.copy(to).sub(from).length();
    if (len < 1e-6) return null;
    hitRay.set(from, dir.divideScalar(len));
    hitRay.near = 0;
    hitRay.far = len;
    return p.rayHit(hitRay);
  };
  p.dispose = () => {
    W.scene.remove(p.arrow, p.tag);
    p.tag.material.map.dispose();
    p.tag.material.dispose();
    if (p.holder) W.scene.remove(p.holder);
  };
  g.puppets.set(j.uid, p);
  return p;
}

/** Cartel con la insignia y el alias, del color del equipo */
function nameTag(text, team, insignia = null) {
  const font = 'bold 48px system-ui, "Segoe UI Emoji", sans-serif';
  const c = document.createElement('canvas');
  let x = c.getContext('2d');
  x.font = font;
  const ins = insignia ? 92 : 0; // lugar para la insignia (a la izquierda del alias)
  const w = Math.ceil(Math.min(600, x.measureText(text).width + 44 + ins));
  c.width = w + 8; c.height = 96; // el cartel justo del ancho del texto
  x = c.getContext('2d');
  x.font = font;
  x.fillStyle = team === 'blue' ? 'rgba(20, 60, 140, 0.85)' : 'rgba(150, 25, 15, 0.85)';
  x.beginPath();
  x.roundRect(4, 10, w, 76, 22);
  x.fill();
  x.fillStyle = '#fff';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText(text, c.width / 2 + ins / 2, 50, w - 20 - ins);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (insignia) {
    const img = new Image();
    img.onload = () => { x.drawImage(img, 20, 26, 84, 42); tex.needsUpdate = true; };
    img.src = insignia;
  }
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false, toneMapped: false }));
  s.center.set(0.5, 0);
  s.userData.aspect = c.width / c.height;
  s.visible = false;
  return s;
}

/** Dónde está ahora (con 150 ms de retraso, entre los dos avisos que lo rodean) */
function sample(p) {
  const b = p.buf;
  if (!b.length) return null;
  // se muestra un poco en el pasado (con la hora de quien manda): lo justo para tener siempre dos avisos entre los
  // que moverlo suave, según cuánto varía su conexión
  const T = performance.now() - (p.off ?? performance.now() - serverNow()) - DELAY - Math.min(EXTRA_MAX, 2 * (p.jit || 0));
  if (T <= b[0].t) return b[0];
  for (let i = b.length - 1; i > 0; i--) {
    const A = b[i - 1], B = b[i];
    if (T >= A.t && T <= B.t) {
      const k = (T - A.t) / Math.max(1, B.t - A.t);
      return { x: A.x + (B.x - A.x) * k, z: A.z + (B.z - A.z) * k, h: A.h + angDiff(B.h, A.h) * k, p: A.p + (B.p - A.p) * k, y: A.y + (B.y - A.y) * k, v: A.v + (B.v - A.v) * k, e: k < 0.5 ? A.e : B.e };
    }
  }
  // se demoró el próximo aviso: sigue un ratito en la dirección en que venía (si estaba caminando), en vez de frenar
  const L = b[b.length - 1], A = b[b.length - 2];
  if (A && L.v > 0.3 && !(L.e & 2) && T - L.t < AHEAD_MAX && L.t - A.t > 20 && L.t - A.t < 400) {
    const k = (T - L.t) / (L.t - A.t);
    return { ...L, x: L.x + (L.x - A.x) * k, z: L.z + (L.z - A.z) * k };
  }
  return L;
}

function updatePuppet(p, dt, camera, W) {
  const st = sample(p);
  const s = p.s;
  p.shown = !!st && !!s;
  if (p.holder) p.holder.visible = p.shown;
  p.tag.visible = p.shown;
  p.arrow.visible = false;
  if (!p.shown) return;
  const dx = st.x - p.x, dz = st.z - p.z;
  p.x = st.x; p.z = st.z; p.yaw = st.h; p.pitch = st.p;
  const out = !!(st.e & 2), crouch = !!(st.e & 1);
  p.alive = !out;
  const g = W.groundHeight(p.x, p.z);
  p.spd += (st.v - p.spd) * Math.min(1, dt * 6);
  const aimYaw = p.yaw + Math.PI;
  const moveYaw = Math.hypot(dx, dz) > 1e-3 ? Math.atan2(dx, dz) : p.heading;
  let pace = p.spd, aiming = false;
  if (out) {
    if (p.outT < 0) { p.outT = 0; p.turned = false; s.setOut(true, 1); }
    p.outT += dt;
    if (!p.turned && p.outT >= s.OUT.turned) { p.turned = true; p.heading += Math.PI; }
    if (p.turned && p.spd > 0.3) p.heading += angDiff(moveYaw, p.heading) * Math.min(1, dt * 8);
    pace = p.turned ? Math.min(p.spd, s.paceOf('walk') * 1.15) : 0;
  } else {
    if (p.outT >= 0) { p.outT = -1; s.start(); }
    const run = p.spd > 1.2;
    const back = run && Math.abs(angDiff(moveYaw, aimYaw)) >= 1.9;
    const want = run && !back ? moveYaw : aimYaw;
    p.heading += angDiff(want, p.heading) * Math.min(1, dt * 10);
    s.crouch(crouch);
    aiming = !run || crouch || back || performance.now() - p.shotAt < 1500;
    s.back(back); // para atrás corre de espaldas (mirando hacia su mira)
    pace = Math.min(p.spd, s.paceOf(back ? 'back' : aiming ? 'shoot' : 'run') * 1.15);
  }
  p.holder.position.set(p.x, g - 0.03 + st.y, p.z);
  p.holder.rotation.y = p.heading;
  p.holder.updateMatrixWorld(true);
  if (!out) {
    // hacia dónde mira (la mira de su pantalla)
    const cp = Math.cos(p.pitch);
    p.aim.set(p.x - Math.sin(p.yaw) * cp * 20, g + 1.5 + Math.sin(p.pitch) * 20, p.z - Math.cos(p.yaw) * cp * 20);
    s.aimAt(p.aim, aiming);
  }
  s.update(dt, pace, 0.25);
  // su cuerpo (para que las IA de esta compu le tiren)
  const k = crouch ? 1 : 0;
  p.a.set(p.x, g + 0.4 + st.y, p.z);
  p.b.set(p.x, g + 1.45 - 0.75 * k + st.y, p.z);
  p.aim.set(p.x, g + 1.15 - 0.55 * k + st.y, p.z);
  // flecha (en juego) y cartel con su alias: siempre del mismo tamaño en la pantalla
  const dist = camera.position.distanceTo(p.holder.position);
  const kk = Math.max(0.5, (0.06 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / 0.95);
  const top = g + st.y + SOLDIER_HEIGHT * (crouch ? 0.72 : 1) + 0.2;
  p.arrow.visible = !out;
  if (p.arrow.visible) {
    const now = performance.now() / 1000;
    p.arrow.scale.setScalar(kk);
    p.arrow.position.set(p.x, top + 0.25 * kk + Math.abs(Math.sin(now * 4 + p.x)) * 0.25 * kk, p.z);
    p.arrow.rotation.y = now * 2;
  }
  p.tag.position.set(p.x, top + (p.arrow.visible ? 1.1 * kk : 0.1), p.z);
  p.tag.scale.set(0.7 * kk * p.tag.userData.aspect, 0.7 * kk, 1);
  if (p.focus) { p.arrow.visible = false; p.tag.visible = false; } // el que sigue el espectador: su nombre ya está abajo
}

/** El jugador de otro equipo más cercano que toca el rayo o el tramo */
function hitPuppets(g, test) {
  let best = null;
  for (const p of g.puppets.values()) {
    if (p.team === g.side) continue; // a los de tu equipo no les pegás
    const h = test(p);
    if (h && (!best || h.distance < best.distance)) best = h;
  }
  return best;
}

/* ---------- lo que se manda ---------- */
function sendMine(g, posRef) {
  const st = g.scene.team.myState();
  if (!st.walking) return;
  const v = { x: r2(st.x), z: r2(st.z), h: r2(st.yaw), p: r2(st.pitch), e: (st.crouch ? 1 : 0) | (st.out ? 2 : 0), y: r2(st.jump), v: r2(st.speed) };
  const now = performance.now();
  const L = g.lastSent;
  const same = L && L.x === v.x && L.z === v.z && Math.abs(angDiff(L.h, v.h)) < 0.02 && Math.abs(L.p - v.p) < 0.02 && L.e === v.e && L.y === v.y;
  if (same && now - g.lastSentAt < IDLE_MS) return;
  g.lastSent = v;
  g.lastSentAt = now;
  g.D.set(posRef, { ...v, t: Math.round(serverNow()) }).catch(() => {});
}
/** La compu que mueve las IA manda dónde está cada una */
function sendAI(g) {
  const now = performance.now();
  for (const u of g.scene.team.squad.playing()) {
    const aid = g.aiOf(u);
    if (!aid) continue;
    const v = { x: r2(u.x), z: r2(u.z), h: r2(u.heading - Math.PI), p: 0, e: (u.hideT > 0 ? 1 : 0) | (u.alive ? 0 : 2), y: 0, v: r2(u.moving ? u.speed || 3 : 0) };
    const L = g.aiSent.get(aid);
    if (L && L.v.x === v.x && L.v.z === v.z && L.v.e === v.e && Math.abs(angDiff(L.v.h, v.h)) < 0.02 && now - L.at < IDLE_MS) continue;
    g.aiSent.set(aid, { v, at: now });
    const ref = g.D.ref(g.db, `juego/${g.id}/pos/${aid}`);
    g.D.set(ref, { ...v, t: Math.round(serverNow()) }).catch(() => {});
  }
}
function queueShot(g, who, start, end) {
  const q = g.shotQ.get(who) || [];
  q.push([start.x, start.y, start.z, end.x, end.y, end.z].map(r2).join(','));
  g.shotQ.set(who, q);
  if (performance.now() - g.lastFlush >= SHOT_FLUSH) flushShots(g);
}
function flushShots(g) {
  if (!g.shotQ.size) return;
  g.lastFlush = performance.now();
  for (const [who, list] of g.shotQ) if (list.length) g.post({ tipo: 'tiro', de: who, p: list.slice(0, 20).join('|') });
  g.shotQ.clear();
}

/* ---------- lo que avisan los demás ---------- */
function onNetEvent(g, key, ev) {
  if (!ev || g.seen.has(key)) return;
  g.seen.add(key);
  const me = g.me.uid;
  const mineAI = (x) => g.host && typeof x === 'string' && x.startsWith('ia_');
  if (ev.tipo === 'tiro') {
    if (ev.p && ev.de !== me && !mineAI(ev.de) && g.started) {
      // bolitas de otro (solo para ver)
      const p = g.puppets.get(ev.de);
      if (p) p.shotAt = performance.now();
      for (const seg of String(ev.p).split('|').slice(0, 20)) {
        const n = seg.split(',').map(Number);
        if (n.length === 6 && n.every(Number.isFinite)) g.scene.team.remoteShot(n.slice(0, 3), n.slice(3), PAINT[Math.floor(Math.random() * PAINT.length)]);
      }
    }
    if (ev.a && g.started && !g.over) {
      // «te pegué»: el que recibe decide si cuenta
      if (ev.a === me) {
        if (g.sides[ev.de] && g.sides[ev.de] !== g.side && g.scene.team.netHit(PAINT[Math.floor(Math.random() * PAINT.length)])) {
          g.post({ tipo: 'baja', de: me, por: ev.de });
          g.scene.team.onEvent?.('player-out', { remote: true });
        }
      } else if (mineAI(ev.a)) {
        const u = g.unitOf(ev.a), shooter = g.puppets.get(ev.de);
        if (u && g.sides[ev.de] !== u.team && g.scene.team.squad.markHit(u, new THREE.Vector3(shooter?.x ?? u.x, 1, shooter?.z ?? u.z))) {
          g.post({ tipo: 'baja', de: ev.a, por: ev.de });
        }
      }
    }
  } else if (ev.tipo === 'baja') {
    if (g.outNow.has(ev.de)) return; // ya estaba eliminado: no cuenta dos veces
    g.outNow.add(ev.de);
    const by = g.sides[ev.por] || (g.sides[ev.de] === 'red' ? 'blue' : 'red');
    g.score[by]++;
    g.kills[ev.por] = (g.kills[ev.por] || 0) + 1;
    g.deaths[ev.de] = (g.deaths[ev.de] || 0) + 1;
    if (g.started && !g.over) {
      // historial: quién eliminó a quién (con el color de su equipo)
      const name = (uid) => who(g.names[uid] || 'Alguien', g.sides[uid] || (by === 'red' ? 'blue' : 'red'));
      if (ev.por === me) logEvent(['¡Baja! Eliminaste a ', name(ev.de)], 'good');
      else if (ev.de === me) logEvent([name(ev.por), ' te eliminó · volvé a tu bandera'], 'bad');
      else logEvent([name(ev.por), ' eliminó a ', name(ev.de)]);
    }
    applyScore(g);
  } else if (ev.tipo === 'vuelta') {
    g.outNow.delete(ev.de);
    if (g.started && !g.over && ev.de !== me && g.sides[ev.de] === g.side) logEvent([who(g.names[ev.de] || 'Alguien', g.sides[ev.de]), ' volvió al juego']);
  }
}

function applyScore(g) {
  if (g.spec) { g.drawHud?.(); return; }
  setOnlineScore({ red: g.score.red, blue: g.score.blue, mine: g.kills[g.me.uid] || 0, deaths: g.deaths[g.me.uid] || 0 });
  if (g.room.admin === g.me.uid || g.session.room()?.admin === g.me.uid) {
    clearTimeout(g.scoreT);
    g.scoreT = setTimeout(() => g.session.setScore(g.score.red, g.score.blue), 800);
  }
}

/** La escena avisa lo de esta compu: te pegó una IA (la movés vos), volviste a tu bandera, bajas y vueltas de las IA */
function onLocalEvent(g, type, d) {
  const me = g.me.uid;
  if (type === 'player-out' && d.unit) {
    const aid = g.aiOf(d.unit);
    g.post({ tipo: 'baja', de: me, por: aid || 'ia' });
  } else if (type === 'player-back') {
    g.post({ tipo: 'vuelta', de: me });
  } else if (type === 'out' && d.unit) {
    const victim = g.aiOf(d.unit);
    if (victim) g.post({ tipo: 'baja', de: victim, por: d.byPlayer ? me : g.aiOf(d.shooter) || 'ia' });
  } else if (type === 'back' && d.unit) {
    const aid = g.aiOf(d.unit);
    if (aid) g.post({ tipo: 'vuelta', de: aid });
  }
}

/* ---------- cambios en la sala ---------- */
function onRoom(g, r) {
  g.room = r;
  for (const j of r.todos) { g.names[j.uid] = j.alias; g.sides[j.uid] ||= SIDE[j.bando]; }
  // se fue alguien: su soldado desaparece (la partida sigue)
  for (const [pid, p] of g.puppets) {
    if (!r.todos.some((j) => j.uid === pid)) { p.dispose(); g.puppets.delete(pid); }
  }
  // volvió alguien que se había ido (o entró tarde): aparece de nuevo
  for (const j of r.todos) {
    if (j.uid !== g.me.uid && !g.puppets.has(j.uid) && !(g.host && j.ia)) addPuppet(g, g.scene.world, j);
  }
  if (r.estado === 'juego' && r.iaHost === g.me.uid && !g.host && g.started) becomeHost(g, true);
}

/** Esta compu pasa a mover las IA (al empezar, o porque se fue la que las movía: siguen desde donde estaban) */
async function becomeHost(g, takeover) {
  g.host = true;
  const sq = g.scene.team.squad;
  if (takeover) {
    const last = {};
    for (const t of ['red', 'blue']) for (const aid of g.aiIds[t]) {
      const p = g.puppets.get(aid);
      if (p) { last[aid] = { x: p.x, z: p.z, h: p.heading, out: !p.alive }; p.dispose(); g.puppets.delete(aid); }
    }
    await sq.start({ team: g.side, use: { red: g.aiIds.red.length, blue: g.aiIds.blue.length }, levels: g.levels });
    for (const u of sq.playing()) {
      const l = last[g.aiOf(u)];
      if (!l) continue;
      u.x = l.x; u.z = l.z; u.heading = l.h;
      if (l.out) { u.alive = true; sq.markHit(u, new THREE.Vector3(u.x, 1, u.z + 1)); }
    }
  }
  // las IA también ven, le tiran y no atraviesan a los jugadores de verdad
  sq.setRemotes({
    list: () => [...g.puppets.values()].filter((p) => p.shown && !p.ia),
    onHit: (pid, unit) => { const aid = unit && g.aiOf(unit); if (aid) g.post({ tipo: 'tiro', de: aid, a: pid }); },
  });
}

/* ---------- final ---------- */
function finish(g) {
  if (g.over) return;
  g.over = true;
  const r = g.session.room() || g.room;
  const amAdmin = r.admin === g.me.uid;
  const red = g.score.red, blue = g.score.blue;
  if (amAdmin) {
    if (r.registroId) matchEnd(r.registroId, { tipo: 'amigos', fin: 'completa', rojo: red, azul: blue, segundos: GAME_MS / 1000 });
    g.session.setScore(red, blue);
  }
  const saved = saveBattle(g, false);
  const result = (g.side === 'red' ? red - blue : blue - red) > 0 ? 'ganado' : red === blue ? 'empate' : 'perdido';
  trackEvent('amigos_' + result, { bajas_propias: g.kills[g.me.uid] || 0 });
  const roomNow = g.session.room() || g.room;
  cleanup(g);
  resultDialog(g, roomNow, result, saved, amAdmin);
}

async function saveBattle(g, abandoned, beacon = false) {
  if (g.saved) return null;
  g.saved = true;
  const token = await g.tokenP;
  if (!token) return null;
  const mineS = g.score[g.side], other = g.score[g.side === 'red' ? 'blue' : 'red'];
  const secs = abandoned ? Math.max(0, Math.round((serverNow() - g.room.empieza) / 1000)) : GAME_MS / 1000;
  if (beacon) return null; // al cerrar la página no se puede esperar la respuesta: no suma
  const r = await battleEnd(token, { rojo: mineS, azul: other, propias: g.kills[g.me.uid] || 0, eliminado: g.deaths[g.me.uid] || 0, segundos: Math.min(secs, GAME_MS / 1000), abandonada: abandoned,
    corazones: g.hearts[g.me.uid] || 0 }); // los que le mandaron los espectadores
  return r.ok ? r : null;
}

/** Te fuiste en el medio de la partida (sigue la sala) */
function leave(g) {
  if (current !== g) return;
  saveBattle(g, true);
  cleanup(g);
  g.done();
}

function cleanup(g) {
  if (current !== g) return;
  current = null;
  cancelAnimationFrame(g.raf);
  clearTimeout(g.scoreT);
  g.offs.forEach((f) => { try { f(); } catch { /* ya estaba */ } });
  for (const p of g.puppets.values()) p.dispose();
  g.puppets.clear();
  const t = g.scene.team;
  t.net = null;
  t.onAIFire = null;
  t.squad.setRemotes(null);
  for (const x of g.fx) disposeFx(g, x);
  g.fx.length = 0;
  if (!g.spec) {
    g.D.remove(g.D.ref(g.db, `juego/${g.id}/pos/${g.me.uid}`)).catch(() => {});
    g.D.onDisconnect(g.D.ref(g.db, `juego/${g.id}/pos/${g.me.uid}`)).cancel().catch(() => {});
  }
  if (g.onHide) removeEventListener('pagehide', g.onHide);
  document.getElementById('net-countdown')?.remove();
  refreshTeamButton();
}

function toast(msg) { floatMessage(msg); }

/** Tabla de bajas mientras se juega (Tab): todos los de la sala, con sus bajas y las veces que los eliminaron */
function boardRows(g) {
  const r = g.session.room() || g.room;
  const rows = { red: [], blue: [] };
  for (const j of r?.todos || []) {
    rows[j.bando === 'rojo' ? 'red' : 'blue'].push({ name: j.alias, icon: j.ia ? '🤖' : badge(j.jerarquia), kills: g.kills[j.uid] || 0, deaths: g.deaths[j.uid] || 0, me: j.uid === g.me.uid });
  }
  return rows;
}

function resultDialog(g, r, result, saved, amAdmin) {
  const red = g.score.red, blue = g.score.blue;
  const title = { ganado: '🏆 ¡Ganó tu equipo!', perdido: `Ganó el equipo ${g.side === 'red' ? 'azul' : 'rojo'}`, empate: '¡Empate!' }[result];
  const row = (j) => el('tr' + (j.uid === g.me.uid ? '.me' : ''), {},
    el('td', {}, j.ia ? '🤖 ' : [badge(j.jerarquia), ' '], j.alias, j.uid === g.me.uid ? el('small', {}, ' (vos)') : ''),
    el('td.num', {}, String(g.kills[j.uid] || 0)), el('td.num', {}, String(g.deaths[j.uid] || 0)), el('td.num', {}, String(g.hearts[j.uid] || 0)));
  const table = (bando) => resultTable(g, r, bando, row);
  const acc = getAccount();
  const save = el('p.battle-save', {}, acc ? 'Sumando tu partida…' : '');
  const promo = el('div.battle-rank');
  const n = (v) => Number(v || 0).toLocaleString('es-AR');
  saved.then((x) => {
    if (!x) { save.textContent = acc ? 'Esta partida no sumó puntos (hay que jugarla completa).' : ''; return; }
    const t = x.total || {};
    save.replaceChildren('Sumaste ', el('strong', {}, `${n(x.puntos)} puntos`), x.porMinutos && x.puntos >= x.porMinutos ? ` (${n(x.porMinutos)} por los minutos jugados)` : '', '. ',
      `Llevás ${n(t.puntos)} puntos en total.`);
    const rk = rankOf(t.puntos);
    if (t.ascenso) {
      promo.replaceChildren(el('p.rank-up', {}, el('span.rank-up-icon', { 'aria-hidden': 'true' }, rankIcon(rk)), ' ¡Ascendiste a ', el('strong', {}, t.ascenso), '!'));
      trackEvent('ascenso', { jerarquia: t.ascenso });
    } else if (t.siguiente) {
      promo.replaceChildren(el('p.help', {}, rankIcon(rk), ` Sos ${rk.name}: te faltan ${n(t.siguiente.faltan)} puntos para ${t.siguiente.nombre}.`));
    }
  });
  let leaveRoom = false;
  modal({
    title,
    body: el('div.voucher-intro.net-res', {},
      el('div.net-res-cols', {}, table('rojo'), table('azul')),
      save, promo,
      el('p.help', {}, 'Mirá cómo vas en el ', el('a', { href: '/ranking/#juego' }, 'ranking del juego'), '.')),
    actions: [
      { label: 'Salir al vestíbulo', variant: 'ghost', onClick: (cl) => { leaveRoom = true; cl(); } },
      { label: 'Volver a la sala', onClick: (cl) => cl() },
    ],
    closeButton: true,
    onClose: () => {
      // el admin deja la sala lista para la revancha (con una nueva espera)
      if (amAdmin || g.session.room()?.admin === g.me.uid) g.session.backToWaiting();
      g.done({ leave: leaveRoom });
    },
  });
}

/** Tabla de un bando en los resultados (jugadores y espectadores): bajas, veces eliminado y corazones */
function resultTable(g, r, bando, row) {
  const sc = bando === 'rojo' ? g.score.red : g.score.blue;
  return el('div.net-res-side.' + (bando === 'rojo' ? 'red' : 'blue'), {},
    el('h4', {}, `${bando === 'rojo' ? 'Rojo' : 'Azul'} · ${sc} bajas`),
    el('table.games-table', {}, el('thead', {}, el('tr', {}, el('th', {}, 'Jugador'), el('th', {}, 'Bajas'), el('th', {}, 'Eliminado'),
      el('th', { title: 'Corazones que mandaron los espectadores' }, '❤️'))),
    el('tbody', {}, ...r.todos.filter((j) => j.bando === bando).map(row))));
}

/* ---------- espectadores y corazones (para jugadores y espectadores) ---------- */
/** Escucha quién mira (cb(cantidad)) y los corazones que llegan */
function watchFans(g, cb) {
  const { D, db, id } = g;
  g.offs.push(D.onValue(D.ref(db, `juego/${id}/miran`), (s) => {
    let n = 0;
    s.forEach((c) => { n++; g.fanNames[c.key] = c.val()?.alias || g.fanNames[c.key] || ''; });
    g.viewers = n;
    cb?.(n);
  }, () => {}));
  g.offs.push(D.onChildAdded(D.ref(db, `juego/${id}/fans`), (s) => onFans(g, s.val()), () => {}));
}
function onFans(g, f) {
  if (!f || typeof f.a !== 'string' || !(f.n > 0)) return;
  const n = Math.min(20, f.n | 0);
  g.hearts[f.a] = (g.hearts[f.a] || 0) + n;
  g.drawHud?.();
  if (g.over || (g.spec && f.de === g.me.uid)) return; // los tuyos ya subieron al tocar el botón
  if (!g.spec && f.a === g.me.uid) {
    // te los mandaron a vos: suben corazones en tu pantalla y el historial dice de quién (uno por espectador cada tanto)
    heartBurst(n);
    // los que manda seguidos un mismo espectador se juntan en un solo aviso
    const agg = g.heartMsg[f.de] || (g.heartMsg[f.de] = { n: 0, t: 0 });
    agg.n += n;
    clearTimeout(agg.t);
    agg.t = setTimeout(() => {
      delete g.heartMsg[f.de];
      if (current !== g) return;
      const name = g.fanNames[f.de] || 'Un espectador';
      logEvent(['❤️ ', el('strong', {}, name), agg.n === 1 ? ' te mandó un corazón' : ` te mandó ${agg.n} corazones`], 'good');
    }, 2500);
    return;
  }
  const p = g.puppets.get(f.a);
  if (p) heartOver(g, p, n);
}

let heartTex = null;
/** Corazón rojo dibujado (igual en todos los celulares: no depende de los emojis del sistema) */
function heartTexture() {
  if (heartTex) return heartTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  x.beginPath();
  x.moveTo(32, 56);
  x.bezierCurveTo(4, 36, 4, 10, 20, 10);
  x.bezierCurveTo(27, 10, 31, 15, 32, 20);
  x.bezierCurveTo(33, 15, 37, 10, 44, 10);
  x.bezierCurveTo(60, 10, 60, 36, 32, 56);
  x.closePath();
  x.fillStyle = '#ff2d55';
  x.fill();
  x.lineWidth = 4;
  x.strokeStyle = '#fff';
  x.stroke();
  heartTex = new THREE.CanvasTexture(c);
  heartTex.colorSpace = THREE.SRGBColorSpace;
  return heartTex;
}
/** Corazones que suben desde la cabeza de un jugador (los ven todos) */
function heartOver(g, p, n) {
  if (!p.shown || !p.holder) return;
  const W = g.scene.world;
  for (let i = 0; i < Math.min(6, n); i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: heartTexture(), transparent: true, depthWrite: false, fog: false, toneMapped: false }));
    s.visible = false;
    W.scene.add(s);
    g.fx.push({ s, p, t: -i * 0.18, dur: 1.8, dx: (Math.random() - 0.5) * 0.8, dz: (Math.random() - 0.5) * 0.8 });
  }
}
function updateFx(g, dt) {
  const cam = g.scene.world.camera;
  for (let i = g.fx.length - 1; i >= 0; i--) {
    const f = g.fx[i];
    f.t += dt;
    if (f.t < 0) continue;
    const k = f.t / f.dur;
    if (k >= 1 || !f.p.holder) { disposeFx(g, f); g.fx.splice(i, 1); continue; }
    const base = f.p.holder.position;
    const dist = cam.position.distanceTo(base);
    const size = Math.max(0.35, dist * 0.045) * (0.6 + 0.4 * Math.min(1, k * 4));
    f.s.visible = true;
    f.s.position.set(base.x + f.dx * k, base.y + SOLDIER_HEIGHT + 0.4 + k * 1.8, base.z + f.dz * k);
    f.s.scale.setScalar(size);
    f.s.material.opacity = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
  }
}
function disposeFx(g, f) {
  g.scene.world.scene.remove(f.s);
  f.s.material.dispose();
}
/** Corazones que suben por tu pantalla (te los mandaron a vos) */
function heartBurst(n) {
  for (let i = 0; i < Math.min(8, n + 1); i++) {
    const h = el('span.heart-fly', { 'aria-hidden': 'true' }, '❤️');
    h.style.left = `${50 + (Math.random() - 0.5) * 30}%`;
    h.style.animationDelay = `${i * 0.15}s`;
    document.body.append(h);
    setTimeout(() => h.remove(), 2600 + i * 150);
  }
}

/* ---------- modo espectador ---------- */
const TOUCH = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** Mira una partida pública en juego (lo llama el vestíbulo, lobby.js). done(): volver a la lista de salas.
 *  Lanza el error para mostrar si no se puede mirar. */
export async function startSpectate({ roomId, done, getScene, dismissWelcome, startMusic, endMusic }) {
  if (current) throw new Error('Ya estás en una partida.');
  const scene = getScene();
  if (!scene?.team || !scene.world || scene.mode !== 'home') throw new Error('Volvé a la portada para mirar la partida.');
  const sess = await spectateRoom(roomId);
  const room = sess.room();
  const { db, D } = await fbDb();
  const W = scene.world;
  const g = current = {
    spec: true, sess, room, done, scene, me: sess.me, side: null, id: roomId, D, db,
    offs: [], puppets: new Map(), kills: {}, deaths: {}, outNow: new Set(), score: { red: 0, blue: 0 },
    names: {}, sides: {}, host: false, started: false, over: false, seen: new Set(), claimed: new Map(), raf: 0,
    hearts: {}, fanNames: {}, fx: [], heartMsg: {}, sentHearts: 0, pending: new Map(), follow: null, aerial: false, viewers: 0, endMusic,
  };
  for (const j of room.todos) { g.names[j.uid] = j.alias; g.sides[j.uid] = SIDE[j.bando]; }
  for (const j of room.todos) addPuppet(g, W, j);
  dismissWelcome?.();
  const teamBtn = document.getElementById('team-btn');
  if (teamBtn) teamBtn.hidden = true;
  scene.team.spectate(true);
  document.body.classList.add('spectating');
  clearEvents();
  specHud(g);
  startMusic?.();
  trackEvent('amigos_mirar', { tamano: room.tamano });
  // avisos (bajas y tiros) desde el principio de la partida: así el marcador queda al día. Los de antes de entrar no
  // se muestran (ni tiros ni historial): recién después de un momento
  const evRef = D.ref(db, `juego/${roomId}/ev`);
  g.offs.push(D.onChildAdded(D.query(evRef, D.orderByChild('t'), D.startAt(room.empieza - 10000)), (s) => onNetEvent(g, s.key, s.val())));
  setTimeout(() => { if (current === g) g.started = true; }, 1500);
  const posAll = D.ref(db, `juego/${roomId}/pos`);
  const onPos = (s) => g.puppets.get(s.key)?.push(s.val());
  g.offs.push(D.onChildAdded(posAll, onPos), D.onChildChanged(posAll, onPos), D.onChildRemoved(posAll, (s) => g.puppets.get(s.key)?.gone()));
  watchFans(g, () => g.drawHud?.());
  g.offs.push(sess.onRoom((r) => {
    if (current !== g) return;
    if (!r) { stopSpectate(g); toast('La sala se cerró.'); done(); return; }
    if (r.estado !== 'juego' || r.ronda !== room.ronda) { finishSpectate(g); return; }
    onRoom(g, r);
  }));
  // teclas: ← → cambian de jugador, espacio manda un corazón, V vista aérea, Esc sale
  g.onKey = (e) => {
    if (e.target?.closest?.('input, textarea, select, .modal, [role="dialog"]')) return;
    const k = e.key.toLowerCase();
    if (k === 'arrowleft' || k === 'a') { e.preventDefault(); nextPlayer(g, -1); }
    else if (k === 'arrowright' || k === 'd') { e.preventDefault(); nextPlayer(g, 1); }
    else if (k === ' ' || k === 'h') { e.preventDefault(); if (!e.repeat) sendHeart(g); }
    else if (k === 'v') { e.preventDefault(); setAerial(g, !g.aerial); }
    else if (k === 'escape') { e.preventDefault(); leaveSpectate(g); }
  };
  addEventListener('keydown', g.onKey);
  let last = performance.now(), hudT = 0, heartT = 0;
  const loop = (now) => {
    if (current !== g) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    for (const p of g.puppets.values()) { p.focus = !g.aerial && p.id === g.follow; p.update(dt, W.camera); }
    updateFx(g, dt);
    // a quién sigue la cámara (si se fue o todavía no apareció, el próximo que se vea)
    let p = g.follow && g.puppets.get(g.follow);
    if (!g.aerial && (!p || !p.shown)) { pickFirst(g); p = g.follow && g.puppets.get(g.follow); }
    scene.team.follow(!g.aerial && p?.shown ? { x: p.x, z: p.z, yaw: p.yaw, y: 0 } : null);
    if ((hudT += dt) >= 0.25) { hudT = 0; g.drawHud(); }
    if ((heartT += dt) >= 0.4) { heartT = 0; flushHearts(g); }
    if (serverNow() >= room.empieza + GAME_MS) { finishSpectate(g); return; }
    g.raf = requestAnimationFrame(loop);
  };
  g.raf = requestAnimationFrame(loop);
}

/** Los jugadores en el orden de la pantalla: rojos y después azules, primero las personas */
function specOrder(g) {
  const r = g.room;
  const list = [...r.todos].sort((a, b) => (a.bando === b.bando ? 0 : a.bando === 'rojo' ? -1 : 1) || (a.ia - b.ia));
  return list.map((j) => g.puppets.get(j.uid)).filter((p) => p && p.shown);
}
function pickFirst(g) {
  const list = specOrder(g);
  if (!list.length) { g.follow = null; return; }
  if (!list.some((p) => p.id === g.follow)) g.follow = list[0].id;
}
function nextPlayer(g, step) {
  const list = specOrder(g);
  if (!list.length) return;
  if (g.aerial) setAerial(g, false);
  const i = list.findIndex((p) => p.id === g.follow);
  g.follow = list[(i + step + list.length) % list.length].id;
  g.drawHud();
}
function setAerial(g, on) {
  g.aerial = !!on;
  if (!on) pickFirst(g);
  g.drawHud();
}
function sendHeart(g) {
  const p = !g.aerial && g.follow && g.puppets.get(g.follow);
  if (!p || !p.shown || g.over) return;
  g.pending.set(p.id, (g.pending.get(p.id) || 0) + 1);
  g.sentHearts++;
  heartOver(g, p, 1);
  g.heartBtn?.classList.remove('pop');
  void g.heartBtn?.offsetWidth;
  g.heartBtn?.classList.add('pop');
  g.drawHud();
}
/** Los corazones tocados se mandan juntos (uno por vez cada 1,6 s, como piden las reglas) */
function flushHearts(g) {
  if (!g.pending.size || g.flushing) return;
  const [to, n] = g.pending.entries().next().value;
  g.flushing = true;
  g.sess.sendHearts(to, n).then((ok) => { if (ok) { const left = (g.pending.get(to) || 0) - n; if (left > 0) g.pending.set(to, left); else g.pending.delete(to); } })
    .catch((e) => console.warn('Corazones', e.message))
    .finally(() => { g.flushing = false; });
}

/** La pantalla del espectador: arriba reloj, marcador y cuántos miran; abajo a quién mirás, ◀ ▶, ❤️ y la vista aérea */
function specHud(g) {
  const stats = el('div.th-stats');
  const exit = el('button.th-exit', { type: 'button', onclick: () => leaveSpectate(g), title: 'Dejar de mirar' }, 'Salir ✕');
  const top = el('div#spec-hud', { 'aria-live': 'off' }, stats, exit);
  const who = el('div.sb-who', { 'aria-live': 'polite' });
  const prev = el('button.sb-arrow', { type: 'button', 'aria-label': 'Jugador anterior', onclick: () => nextPlayer(g, -1) }, '◀');
  const next = el('button.sb-arrow', { type: 'button', 'aria-label': 'Jugador siguiente', onclick: () => nextPlayer(g, 1) }, '▶');
  const heart = el('button.sb-heart', { type: 'button', 'aria-label': 'Mandarle un corazón', onclick: () => sendHeart(g) }, '❤️');
  const view = el('button.btn.small.ghost.sb-view', { type: 'button', onclick: () => setAerial(g, !g.aerial) });
  const help = TOUCH ? null : el('p.sb-help', {}, '← → cambiar de jugador · Espacio: ❤️ · V: vista aérea · Esc: salir');
  const bar = el('div#spec-bar', {},
    el('div.sb-tag', {}, '👁 Estás mirando'),
    el('div.sb-row', {}, prev, who, next, heart),
    view, help);
  document.querySelector('#hud').append(top, bar);
  g.heartBtn = heart;
  g.hudEls = [top, bar];
  g.drawHud = () => {
    const left = Math.max(0, g.room.empieza + GAME_MS - serverNow());
    const sec = Math.ceil(left / 1000);
    const wait = g.room.empieza - serverNow();
    stats.replaceChildren(
      el('span.vh-time' + (sec <= 10 ? '.urgent' : ''), {}, wait > 0 ? `Empieza en ${Math.ceil(wait / 1000)}` : `⏱ ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`),
      el('span.th-mine', { title: 'Bajas del equipo rojo' }, `🔴 ${g.score.red}`),
      el('span.th-blue', { title: 'Bajas del equipo azul' }, `🔵 ${g.score.blue}`),
      el('span.th-viewers', { title: 'Personas mirando la partida' }, `👁 ${Math.max(1, g.viewers)}`));
    const p = !g.aerial && g.follow && g.puppets.get(g.follow);
    const j = p && g.room.todos.find((x) => x.uid === p.id);
    if (p && j) {
      who.className = 'sb-who ' + (p.team === 'red' ? 'red' : 'blue');
      who.replaceChildren(
        el('span.sb-badge', { 'aria-hidden': 'true' }, j.ia ? '🤖' : badge(j.jerarquia)),
        el('span.sb-name', {}, j.alias),
        el('small', {}, p.alive ? (p.team === 'red' ? 'Equipo rojo' : 'Equipo azul') : 'Eliminado · vuelve a su bandera'),
        el('span.sb-hearts', { title: 'Corazones que recibió' }, `❤️ ${g.hearts[p.id] || 0}`));
    } else {
      who.className = 'sb-who';
      who.replaceChildren(el('span.sb-name', {}, g.aerial ? 'Vista aérea' : 'Esperando a los jugadores…'),
        el('small', {}, g.aerial ? 'Tocá ◀ ▶ para seguir a un jugador' : ''));
    }
    heart.disabled = !p;
    heart.title = p ? `Mandarle un corazón a ${j?.alias || ''}` : 'Elegí un jugador para mandarle corazones';
    view.textContent = g.aerial ? '🎯 Seguir a un jugador' : '🎥 Vista aérea';
  };
  g.drawHud();
}

/** Te vas antes del final */
function leaveSpectate(g) {
  if (current !== g) return;
  stopSpectate(g);
  g.done();
}
function stopSpectate(g) {
  if (current !== g) return;
  cancelAnimationFrame(g.raf);
  flushHearts(g);
  removeEventListener('keydown', g.onKey);
  g.hudEls?.forEach((n) => n.remove());
  g.scene.team.spectate(false);
  document.body.classList.remove('spectating');
  g.endMusic?.();
  g.sess.leave();
  cleanup(g);
}
/** Terminó la partida: resultados (con los corazones) y de vuelta a la lista de salas */
function finishSpectate(g) {
  if (current !== g || g.over) return;
  g.over = true;
  const r = g.sess.room() || g.room;
  const red = g.score.red, blue = g.score.blue;
  stopSpectate(g);
  trackEvent('amigos_mirar_fin', { corazones: g.sentHearts });
  const row = (j) => el('tr', {},
    el('td', {}, j.ia ? '🤖 ' : [badge(j.jerarquia), ' '], j.alias),
    el('td.num', {}, String(g.kills[j.uid] || 0)), el('td.num', {}, String(g.deaths[j.uid] || 0)), el('td.num', {}, String(g.hearts[j.uid] || 0)));
  const top = Object.entries(g.hearts).sort((a, b) => b[1] - a[1])[0];
  const fav = top && top[1] > 0 ? g.names[top[0]] : '';
  modal({
    title: red === blue ? '¡Empate!' : `🏆 Ganó el equipo ${red > blue ? 'rojo' : 'azul'}`,
    body: el('div.voucher-intro.net-res', {},
      el('div.net-res-cols', {}, resultTable(g, r, 'rojo', row), resultTable(g, r, 'azul', row)),
      g.sentHearts ? el('p.help', {}, `Mandaste ${g.sentHearts} ${g.sentHearts === 1 ? 'corazón' : 'corazones'}. ❤️`) : null,
      fav ? el('p.help', {}, '❤️ El preferido del público: ', el('strong', {}, fav), '.') : null,
      el('p.help', {}, 'Cuando la sala vuelva a esperar jugadores, vas a poder entrar desde la lista para jugar la próxima.')),
    actions: [{ label: 'Ver las salas', onClick: (cl) => cl() }],
    closeButton: true,
    onClose: () => g.done(),
  });
}

/** Para las pruebas automáticas en la PC */
if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) window.__vpNet = () => current && { puppets: [...current.puppets.values()].map((p) => ({ id: p.id, alias: p.alias, team: p.team, shown: p.shown, x: r2(p.x), z: r2(p.z), alive: p.alive })), score: { ...current.score }, kills: { ...current.kills }, host: current.host, side: current.side, spec: !!current.spec, hearts: { ...current.hearts }, viewers: current.viewers || 0, follow: current.follow || null, aerial: !!current.aerial };
