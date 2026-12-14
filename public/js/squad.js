/* ==========================================================================
   Juego en equipo (6 contra 6 en la computadora, 3 contra 3 en el celular): el campo en rombo y los jugadores
   que maneja la computadora.
   - El campo es un rombo (diagrama del dueño): en la punta de nuestro lado, detrás de donde arrancás,
     está la bandera roja; en la punta de enfrente, dentro del pasillo del fuerte, la azul. Durante la
     partida un aro en el piso marca cada base. Los jugadores de la computadora se mueven dentro del rombo;
     vos podés recorrer todo el campo hasta el cerco de yuyos altos (por ejemplo, para recargar en la Tienda).
   - Nuestro equipo: vos (la cámara) y tus compañeros con brazalete rojo. Equipo azul: los del brazalete azul.
   - Cada uno arranca junto a su bandera. Los primeros (un compañero y dos azules) corren de un punto a otro de su
     mitad del rombo, buscando quedar cerca de algo que lo cubra (bidones, la torre, la caja…). Los que se suman
     (`sizes`) hacen un circuito por fuera del rombo, alrededor del escenario: pasan por atrás de la cabaña y de la
     Tienda (ahí se agachan un rato) y cruzan por el medio; unos van en un sentido y otros en el otro.
   - Si ven a alguien del otro equipo (sin nada en el medio), giran el torso, apuntan y tiran ráfagas.
     Las bolas vuelan en línea recta con un error de puntería que crece con la distancia: un jugador
     que se mueve las esquiva más.
   - Un impacto elimina (también a vos) y suma una baja al equipo que tiró. El eliminado levanta la
     marcadora, da media vuelta y camina hasta su bandera; al llegar recupera la vida y vuelve a jugar.
     Mientras camina no tira ni se le puede tirar. Nadie desaparece del campo.
   La escena (scene.js) maneja tus disparos, tus impactos y tu vuelta a la bandera; la partida, team.js.
   ========================================================================== */
import * as THREE from 'three';
import { playShot, playSplat, playWhoosh } from './audio.js';
import { loadSoldier, SOLDIER_HEIGHT } from './soldier.js';
import { PAINT } from './runners.js';
import { LEVEL_NAME } from './niveles.js';

/* ---------------- el campo ---------------- */
// rombo: centro (cx, cz) y medias diagonales; puntas en (0, 7), (0, -34) y (±18, -13,5)
export const DIAMOND = { cx: 0, cz: -13.5, hx: 18, hz: 20.5 };
// banderas de cada equipo (también son el decorado del escenario: scene.js las pone acá)
export const BASES = { red: { x: 0, z: 4 }, blue: { x: 0, z: -30.5 } };
// dónde se para un jugador de la computadora para recuperar la vida (delante del mástil, del lado del campo)
const BASE_SPOT = { red: { x: 0, z: 2.7 }, blue: { x: 0, z: -29.2 } };
export const BASE_REACH = 2.2; // a esta distancia del mástil recuperás la vida
/** ¿(x, z) está dentro del círculo (zona de baja) de la bandera de ese equipo? Ahí no se dispara ni cuentan las bajas */
export const inBaseZone = (team, x, z, pad = 0) => Math.hypot(x - BASES[team].x, z - BASES[team].z) < BASE_REACH + pad;
const DN = Math.hypot(1 / DIAMOND.hx, 1 / DIAMOND.hz);
/** Distancia al borde del rombo (positiva adentro) */
function diamondDist(x, z) {
  return (1 - Math.abs(x - DIAMOND.cx) / DIAMOND.hx - Math.abs(z - DIAMOND.cz) / DIAMOND.hz) / DN;
}
export const inDiamond = (x, z, pad = 0) => diamondDist(x, z) >= pad;
/** Mete el punto adentro del rombo, a `pad` del borde (te deslizás por la cinta) */
export function clampToDiamond(x, z, pad = 0) {
  for (let k = 0; k < 3; k++) {
    const d = diamondDist(x, z);
    if (d >= pad) break;
    const nx = (x - DIAMOND.cx >= 0 ? 1 : -1) / DIAMOND.hx / DN, nz = (z - DIAMOND.cz >= 0 ? 1 : -1) / DIAMOND.hz / DN;
    x -= nx * (pad - d);
    z -= nz * (pad - d);
  }
  return [x, z];
}

// todo el campo (donde también caminás vos): una elipse hasta el cerco de yuyos altos
export const FIELD = { cz: -16, sx: 1.3, r: 24.5 };
const fieldDist = (x, z) => FIELD.r - Math.hypot(x / FIELD.sx, z - FIELD.cz); // aprox. metros hasta el borde
const inField = (x, z, pad = 0) => fieldDist(x, z) >= pad * 1.3;
function clampToField(x, z, pad = 0) {
  const d = Math.hypot(x / FIELD.sx, z - FIELD.cz), lim = FIELD.r - pad;
  if (d <= lim) return [x, z];
  const k = lim / d;
  return [x * k, FIELD.cz + (z - FIELD.cz) * k];
}

const SIZE = 1; // tamaño real: están en el campo, cerca del jugador
const SPEED = [2.8, 3.6]; // m/s
const BALL_SPEED = 38; // m/s
const RANGE = 45; // no tiran a más de esta distancia
const REACT = { blue: 0.8, red: 0.55 }; // segundos que tienen que ver al blanco antes de tirar
// error de puntería (desvío típico en m) = AIM_ERR · (0,3 + 0,03 · distancia)
const AIM_ERR = { blue: 1.0, red: 0.9 };
const PLAYER_R = 0.34; // tamaño del jugador (la cámara) para los impactos
const BODY_R = 0.4; // distancia mínima del centro de cada jugador de la computadora a un obstáculo (cuerpo y marcadora)
// entre jugadores (también con vos) se chocan: no se atraviesan ni se paran en el mismo lugar
export const UNIT_R = 0.35;
const BUMP_WAIT = 2.5; // después de chocar y darse vuelta, segundos sin volver a darse vuelta
const BACK_SAFE = 1.5; // al volver de la bandera, segundos sin que le puedan pegar
// escondido detrás de un tacho: probabilidad de elegir uno como próximo punto, segundos agachado y
// distancia hasta la que tira desde ahí (solo a quien se le acerca)
const HIDE_CHANCE = 0.45, HIDE_TIME = [3, 6], HIDE_RANGE = 16;
const HIDE_GAP = 0.95; // distancia del centro del tacho al jugador agachado (radio del tacho + cuerpo)
// por dónde se mueve cada equipo (z mínima y máxima, además de quedar dentro del rombo)
const ZONE = { blue: [-29.5, -6], red: [-21, 3] };
// dónde arranca cada uno: primero los del rombo (un compañero y dos azules), después los que hacen el circuito
const START = {
  blue: [[-2.4, -29.6], [2.4, -29.6], [-4.6, -28.4], [4.6, -28.4], [-6.6, -27.2], [6.6, -27.2]],
  red: [[1.8, 2.2], [-1.8, 2.2], [3.8, 1.2], [-3.8, 1.2], [5.8, 0.2], [-5.8, 0.2]],
};
const ROMBO = { blue: 2, red: 1 }; // cuántos de cada equipo juegan dentro del rombo; el resto, el circuito
// circuito de cada equipo (vuelta cerrada): sale por la izquierda, pasa por atrás de la cabaña, cruza el medio por
// delante de la torre (del lado azul), pasa por atrás de la Tienda y vuelve por la derecha. hold: ahí se agacha unos
// segundos. Cada equipo tiene el suyo (la torre no está en el medio exacto) y se agachan en lugares distintos
const CIRCUIT = {
  red: [[-6, 1.5], [-17, -2.5], [-26.5, -7.5], [-29, -12], [-29, -16.5, 'hold'], [-21.5, -20.5], [-15.5, -18], [-7.5, -13.5],
    [-3, -14.5], [6, -14.5], [12, -18], [19.5, -19.5], [25.5, -16, 'hold'], [27.5, -9], [18, -2.5], [6, 1.5]],
  blue: [[-6, -28.5], [-17, -24.5], [-26.5, -19.5], [-29, -15], [-29, -10.5, 'hold'], [-21.5, -6.5], [-15, -9], [-6.5, -15.5],
    [-3, -17], [6, -18.5], [15.5, -22], [23.5, -17.5], [26.5, -11.5, 'hold'], [28.5, -17.5], [20, -24.5], [6, -28.5]],
};
const HOLD_TIME = [2.5, 5];
/* La cabaña: a veces uno entra por la puerta más cercana, se para en una ventana que da al otro equipo a tirar,
   se agacha un rato detrás de la pared, vuelve a tirar y sale por la otra puerta. Los del rombo salen de la cinta
   para eso y después vuelven; los del circuito, al pasar cerca. */
const CABIN = {
  chance: 0.18, near: 16, // del rombo: probabilidad al elegir el próximo lugar, si la cabaña está a menos de near m
  routeChance: 0.5, routeNear: 10, // del circuito: al llegar a un punto a menos de routeNear m
  max: 2, // cuántos a la vez adentro
  stay: [3, 6], again: [2.5, 5], duck: [1.5, 3], // segundos tirando de pie, otra vez después de agacharse, agachado
  cool: 30, // segundos hasta volver a pensar en ir
};
/* Dificultad de cada IA (se elige al agregarla): «media» es como jugó siempre. «difícil» copia cómo juega el dueño
   (partida grabada el 11/12/2026): tira de lejos y caminando, frena poco detrás de las cosas y no se mete hondo en el
   campo rival. «fácil» tarda en apuntar, tira de cerca y se queda más quieta. */
const LEVEL = {
  facil: { react: 1.3, aim: 1.7, range: 26, hideRange: 11, cool: [2.4, 3.8], hideChance: 0.55, hide: [4, 7], hold: [4, 6.5], speed: [2.3, 3.0] },
  media: null,
  dificil: { react: 0.35, aim: 0.55, range: 45, hideRange: 28, cool: [0.9, 1.6], hideChance: 0.25, hide: [0.8, 1.6], hold: [0.8, 1.6], speed: [3.3, 4.2],
    zone: { red: [-15, 3], blue: [-29.5, -11.5] } },
};
const lv = (u) => LEVEL[u.level] || null;
const react = (u) => lv(u)?.react ?? REACT[u.team];
const aimErr = (u) => lv(u)?.aim ?? AIM_ERR[u.team];
const zoneOf = (u) => lv(u)?.zone?.[u.team] ?? ZONE[u.team];
const newSpeed = (u) => { const v = lv(u)?.speed ?? SPEED; return R(v[0], v[1]); };
const UPV = new THREE.Vector3(0, 1, 0);
const R = (a, b) => a + (b - a) * Math.random();
const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

/** Flecha que flota sobre la cabeza: azul sobre los del equipo azul, roja sobre tu compañero (equipo rojo) */
export function makeArrow(color, edgeColor) {
  const arrow = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color, fog: false, toneMapped: false });
  const edge = new THREE.MeshBasicMaterial({ color: edgeColor, fog: false, toneMapped: false, side: THREE.BackSide });
  const head = new THREE.ConeGeometry(0.34, 0.5, 4).rotateX(Math.PI);
  const shaft = new THREE.BoxGeometry(0.2, 0.42, 0.2);
  for (const [g, y] of [[head, 0.25], [shaft, 0.7]]) {
    const m = new THREE.Mesh(g, mat);
    const o = new THREE.Mesh(g, edge);
    m.position.y = o.position.y = y;
    o.scale.setScalar(1.14);
    arrow.add(m, o);
  }
  arrow.visible = false;
  return arrow;
}

/** Aros de las bases y la columna de luz que marca tu bandera (el límite del campo es el cerco de yuyos altos) */
function buildCourse(groundHeight) {
  const g = new THREE.Group();
  g.name = 'circuito';
  for (const [team, color] of [['red', 0xff3b2f], ['blue', 0x2f7bff]]) {
    const b = BASES[team];
    const ring = new THREE.Mesh(new THREE.RingGeometry(BASE_REACH - 0.25, BASE_REACH, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, depthWrite: false }));
    ring.position.set(b.x, groundHeight(b.x, b.z) + 0.03, b.z);
    g.add(ring);
  }
  const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 14, 20, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xff3b2f, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  const place = (team) => beacon.position.set(BASES[team].x, groundHeight(BASES[team].x, BASES[team].z) + 7, BASES[team].z);
  place('red');
  beacon.visible = false;
  g.add(beacon);
  g.visible = false;
  return { group: g, beacon, place };
}

/**
 * @param {object} o
 * @param {THREE.Scene} o.scene
 * @param {THREE.PerspectiveCamera} o.camera
 * @param {{x:number,z:number,r:number}[]} o.colliders  obstáculos redondos del campo
 * @param {THREE.Object3D[]} o.solids  lo que frena las bolas y tapa la vista
 * @param {(x:number, z:number)=>number} o.groundHeight
 * @param {boolean|'body'} [o.shadows]  sombra de los jugadores ('body': solo el cuerpo, más liviana)
 * @param {(hit:THREE.Intersection, dir:THREE.Vector3, color:THREE.Color)=>void} o.onSolidHit  bola que pega en el escenario
 * @param {(point:THREE.Vector3, normal:THREE.Vector3, color:THREE.Color)=>void} o.onBurst  bola que revienta en un jugador
 * @param {(x:number, y:number, color:string)=>void} o.onPlayerHit  te pegaron (x, y: lugar de la pantalla, 0..1)
 * @param {(team:'blue'|'red', by:'blue'|'red')=>void} o.onOut  eliminaron a un jugador de la computadora (by: equipo que tiró)
 * @param {(team:'blue'|'red')=>void} [o.onBack]  un jugador de la computadora recuperó la vida en su bandera
 * @param {{x:number, z:number, gap?:number}[]} [o.covers]  tachos y tarimas detrás de los que se agachan (gap: distancia del centro)
 * @param {object} [o.cabin]  la cabaña: { center, doors: [{ out, in }], windows: [{ x, z, face }], corners: [{ x, z }], inside(x, z) }
 * @param {() => {a:THREE.Vector3, b:THREE.Vector3, r:number, aim:THREE.Vector3}} [o.playerBody]  tu cuerpo: segmento a-b de
 *   radio r (los impactos) y el punto al que apuntan; sin esto, una esfera un poco debajo de la cámara
 */
export function createSquad({ scene, camera, colliders, solids, groundHeight, shadows = false, onSolidHit, onBurst, onPlayerHit, onOut, onBack, onFire, covers = [], cabin = null, playerBody = null, sizes = { blue: 2, red: 1 } }) {
  const nBlue = Math.min(sizes.blue, START.blue.length), nRed = Math.min(sizes.red, START.red.length);
  const units = [];
  let loading = null;
  let active = false;
  let time = 0;
  let playerTeam = 'red'; // tu equipo (en línea podés estar en el azul)
  let playing = units; // los que juegan esta partida (en línea, solo las IA de la sala)
  // en línea: los otros jugadores de verdad (blancos y cuerpos) y a quién le pegaron las IA
  let remotes = null; // { list(): [{ id, team, a, b, r, aim, alive }], onHit(id, by, point) }
  let levelMap = null; // dificultad de cada IA (setLevels)
  const levelFor = (u) => { const v = levelMap?.[u.team]; const l = Array.isArray(v) ? v[u.k] : v; return LEVEL_NAME[l] ? l : 'media'; };
  const balls = [];
  const ballGeo = new THREE.SphereGeometry(0.045, 8, 6);
  const ray = new THREE.Raycaster();
  const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3();
  const lineRay = new THREE.Ray();
  const shots = { blue: 0, red: 0 };
  const own = { a: new THREE.Vector3(), b: new THREE.Vector3(), r: PLAYER_R, aim: new THREE.Vector3() };
  /** Tu cuerpo ahora (de pie, agachado, en primera persona o visto desde atrás) */
  const player = () => {
    if (playerBody) return playerBody();
    own.a.copy(camera.position).y -= 0.15;
    own.b.copy(own.a).y += 0.001;
    own.aim.copy(own.a);
    return own;
  };
  const pRay = new THREE.Vector3(), pSeg = new THREE.Vector3();
  const course = buildCourse(groundHeight);
  scene.add(course.group);

  function load() {
    loading ||= Promise.all([
      ...START.blue.slice(0, nBlue).map(() => loadSoldier({ shadows })),
      ...START.red.slice(0, nRed).map(() => loadSoldier({ shadows, ally: true })),
    ]).then((list) => {
      list.forEach((s, i) => {
        const team = i < nBlue ? 'blue' : 'red';
        addUnit(team, team === 'blue' ? i : i - nBlue, s); // número dentro de su equipo
      });
    });
    return loading;
  }

  /** Carga más jugadores si una partida en línea pide más IA de un equipo que las que hay */
  async function grow(use) {
    await load();
    const more = [];
    for (const team of ['blue', 'red']) {
      const have = units.filter((u) => u.team === team).length;
      for (let k = have; k < Math.min(use[team] || 0, START[team].length); k++) more.push([team, k]);
    }
    const list = await Promise.all(more.map(([team]) => loadSoldier({ shadows, ally: team === 'red' })));
    list.forEach((s, i) => addUnit(more[i][0], more[i][1], s));
  }
  function addUnit(team, k, s) {
    const holder = new THREE.Group();
    holder.name = team === 'blue' ? 'azul' : 'companero';
    holder.add(s.root);
    holder.scale.setScalar(SIZE);
    holder.visible = false;
    scene.add(holder);
    const arrow = team === 'blue' ? makeArrow(0x2f7bff, 0x0a2a66) : makeArrow(0xff3b2f, 0x5a0d08);
    scene.add(arrow);
    const n = k - ROMBO[team];
    const route = n >= 0 ? (n % 2 ? [...CIRCUIT[team]].reverse() : CIRCUIT[team]) : null;
    units.push({ id: `${team}_${k}`, k, team, s, holder, arrow, home: START[team][k], route, route0: route, wp0: route ? Math.floor(n / 2) * 4 % route.length : 0, free: !!route });
  }

  /* ---------------- recorrido ---------------- */
  // por dónde puede andar: los del rombo, dentro de él; los del circuito, por todo el campo
  const inArea = (u, x, z, pad) => (u.free ? inField(x, z, pad) : inDiamond(x, z, pad));
  /** Próximo punto del circuito (los que se agachan, de cara al medio del campo) */
  function nextWaypoint(u) {
    const [x, z, hold] = u.route[u.wp % u.route.length];
    u.wp = (u.wp + 1) % u.route.length;
    u.goal = { x, z, hold: hold === 'hold', face: Math.atan2(DIAMOND.cx - x, DIAMOND.cz - z) };
    u.goalT = 0;
  }
  /** Al volver a jugar: sigue el circuito desde el punto más cercano */
  function nearestWaypoint(u) {
    let best = 0, bd = Infinity;
    u.route.forEach(([x, z], i) => { const d = Math.hypot(x - u.x, z - u.z); if (d < bd) { bd = d; best = i; } });
    u.wp = best;
  }
  /** ¿Choca con un obstáculo en (x, z)? */
  const blocked = (x, z, pad) => colliders.some((c) => (x - c.x) ** 2 + (z - c.z) ** 2 < (c.r + pad) ** 2);
  /** ¿Se puede ir en línea recta de A a B sin atravesar obstáculos? */
  function pathClear(ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1e-6;
    for (const c of colliders) {
      // si ya está pegado a este obstáculo (se cubría ahí), vale cualquier camino que se aleje de él
      const ox = ax - c.x, oz = az - c.z;
      if (ox * ox + oz * oz < (c.r + 0.45) ** 2) {
        if (ox * dx + oz * dz >= 0) continue;
        return false;
      }
      const t = Math.max(0, Math.min(1, ((c.x - ax) * dx + (c.z - az) * dz) / L2));
      const px = ax + dx * t - c.x, pz = az + dz * t - c.z;
      if (px * px + pz * pz < (c.r + 0.45) ** 2) return false;
    }
    return true;
  }
  /** Lugar para agacharse detrás de un tacho: del lado de su bandera (el tacho queda entre él y el otro equipo) */
  function pickCover(u) {
    const [z0, z1] = zoneOf(u);
    const foe = BASES[u.team === 'blue' ? 'red' : 'blue'];
    const options = [];
    for (const c of covers) {
      if (c === u.lastCover) continue; // no vuelve enseguida al mismo
      const dx = c.x - foe.x, dz = c.z - foe.z, dl = Math.hypot(dx, dz) || 1;
      const gap = c.gap ?? HIDE_GAP;
      const x = c.x + (dx / dl) * gap, z = c.z + (dz / dl) * gap;
      const d = Math.hypot(x - u.x, z - u.z);
      if (d < 2 || d > 16 || z < z0 || z > z1 || !inDiamond(x, z, 0.6) || inBaseZone(u.team, x, z, 0.8)) continue;
      if (blocked(x, z, 0.35)) continue; // el lugar quedaría pegado a otro obstáculo (la otra tarima de una «L»)
      if (playing.some((o) => o !== u && o.alive && Math.hypot((o.goal || o).x - x, (o.goal || o).z - z) < 2.5)) continue; // ocupado
      if (!pathClear(u.x, u.z, x, z)) continue;
      options.push({ x, z, cover: c, face: Math.atan2(-dx, -dz) }); // face: de cara al tacho (hacia el otro equipo)
    }
    return options.length ? options[Math.floor(Math.random() * options.length)] : null;
  }
  /** Próximo punto mientras juega: a veces un tacho para agacharse; si no, un lugar dentro de su zona y del rombo,
      mejor cerca de algo que lo cubra */
  function pickGoal(u) {
    if (tryCabin(u, CABIN.chance, CABIN.near)) return;
    if (Math.random() < (lv(u)?.hideChance ?? HIDE_CHANCE)) {
      const spot = pickCover(u);
      if (spot) { u.goal = spot; return; }
    }
    const [z0, z1] = zoneOf(u);
    let best = null, bestScore = -Infinity;
    for (let k = 0; k < 16; k++) {
      const x = R(-DIAMOND.hx, DIAMOND.hx), z = R(z0, z1);
      if (!inDiamond(x, z, 0.8) || blocked(x, z, 0.8) || inBaseZone(u.team, x, z, 0.8)) continue; // no se queda en la zona de baja
      const d = Math.hypot(x - u.x, z - u.z);
      if (d < 3 || d > 14 || !pathClear(u.x, u.z, x, z)) continue;
      const cover = colliders.some((c) => Math.hypot(c.x - x, c.z - z) - c.r < 1.8) ? 2 : 0;
      const crowd = playing.some((o) => o !== u && o.alive && o.team === u.team && Math.hypot((o.goal || o).x - x, (o.goal || o).z - z) < 5) ? 3 : 0;
      const score = cover - crowd + Math.random() * 1.5;
      if (score > bestScore) { bestScore = score; best = { x, z }; }
    }
    u.goal = best; // si no encontró, prueba en el próximo cuadro
  }
  /** Camino a la bandera: derecho si se puede; si no, un punto intermedio libre que acerque */
  function routeTo(u, tx, tz) {
    if (pathClear(u.x, u.z, tx, tz)) return { x: tx, z: tz };
    let best = null, bestScore = Infinity;
    for (let k = 0; k < 20; k++) {
      const x = u.x + R(-8, 8), z = u.z + R(-8, 8);
      if (!inArea(u, x, z, 0.5) || blocked(x, z, 0.7) || !pathClear(u.x, u.z, x, z)) continue;
      const score = Math.hypot(x - tx, z - tz) + (pathClear(x, z, tx, tz) ? 0 : 6) + 0.3 * Math.hypot(x - u.x, z - u.z);
      if (score < bestScore) { bestScore = score; best = { x, z }; }
    }
    return best;
  }
  /** Último recurso si no encuentra camino: un punto libre cualquiera cerca (sin mirar si hay algo en el medio) */
  function escape(u) {
    for (let k = 0; k < 30; k++) {
      const x = u.x + R(-4, 4), z = u.z + R(-4, 4);
      if (inArea(u, x, z, 0.5) && !blocked(x, z, 0.7)) return { x, z };
    }
    return { x: DIAMOND.cx, z: DIAMOND.cz };
  }
  /* ---------------- cabaña ---------------- */
  const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  /** Puntos para ir de A a B rodeando la cabaña: [] si se puede derecho; si no, una o dos esquinas */
  function around(a, b) {
    if (pathClear(a.x, a.z, b.x, b.z)) return [];
    let best = null, bestD = Infinity;
    const cs = cabin.corners;
    for (const c of cs) {
      const d = dist(a, c) + dist(c, b);
      if (d < bestD && pathClear(a.x, a.z, c.x, c.z) && pathClear(c.x, c.z, b.x, b.z)) { best = [c]; bestD = d; }
    }
    if (best) return best;
    for (const c1 of cs) for (const c2 of cs) {
      if (c1 === c2) continue;
      const d = dist(a, c1) + dist(c1, c2) + dist(c2, b);
      if (d < bestD && pathClear(a.x, a.z, c1.x, c1.z) && pathClear(c1.x, c1.z, c2.x, c2.z) && pathClear(c2.x, c2.z, b.x, b.z)) { best = [c1, c2]; bestD = d; }
    }
    return best || [];
  }
  const step = (p, extra) => ({ x: p.x, z: p.z, cab: true, ...extra });
  /** Ventana libre que dé al otro equipo (o null si ya hay muchos adentro) */
  function pickWindow(u) {
    if (playing.filter((o) => o !== u && o.alive && o.plan).length >= CABIN.max) return null;
    const foe = BASES[u.team === 'blue' ? 'red' : 'blue'];
    const dx = foe.x - cabin.center.x, dz = foe.z - cabin.center.z, dl = Math.hypot(dx, dz) || 1;
    let best = null, bestScore = -Infinity;
    for (const w of cabin.windows) {
      if (playing.some((o) => o !== u && o.alive && o.cabWin === w)) continue; // ocupada
      const dot = (Math.sin(w.face) * dx + Math.cos(w.face) * dz) / dl;
      if (dot < 0.1) continue; // da para el otro lado
      const score = dot + R(0, 0.6);
      if (score > bestScore) { bestScore = score; best = w; }
    }
    return best;
  }
  /** Tira los dados para ir a la cabaña (una vez cada CABIN.cool s como mucho); si va, arma el camino */
  function tryCabin(u, chance, near) {
    if (!cabin || u.cabCool > 0 || dist(u, cabin.center) > near) return false;
    u.cabCool = CABIN.cool;
    if (Math.random() >= chance) return false;
    const w = pickWindow(u);
    if (!w) return false;
    const [d1, d2] = cabin.doors;
    const [inD, outD] = dist(u, d1.out) <= dist(u, d2.out) ? [d1, d2] : [d2, d1]; // entra por la más cercana
    u.cabWin = w;
    u.free = true; // puede salir de la cinta
    u.plan = [
      ...around(u, inD.out).map((p) => step(p)), step(inD.out), step(inD.in, { door: true }),
      step(w, { win: w }),
      step(outD.in), step(outD.out, { door: true }),
    ];
    if (!u.route) { // los del rombo vuelven a la cinta
      const [x, z] = clampToDiamond(outD.out.x, outD.out.z, 1.2);
      u.plan.push(...around(outD.out, { x, z }).map((p) => step(p)), step({ x, z }, { back: true }));
    }
    u.goal = null;
    return true;
  }
  /** Terminó (o se trabó): si quedó adentro, sale por la puerta más cercana; si no, sigue jugando */
  function endCabin(u) {
    u.goal = null;
    u.winT = u.winNext = 0;
    u.cabWin = null;
    if (cabin.inside(u.x, u.z)) { u.plan = exitPlan(u); return; }
    u.plan = null;
    u.cabCool = CABIN.cool;
    if (u.route) { nearestWaypoint(u); return; }
    if (inDiamond(u.x, u.z, 0.2)) { u.free = false; return; }
    const [x, z] = clampToDiamond(u.x, u.z, 1.2);
    u.plan = [step({ x, z }, { back: true })];
  }
  /** Desde adentro: a la puerta más cercana y afuera */
  function exitPlan(u) {
    const d = cabin.doors.reduce((a, b) => (dist(u, a.in) <= dist(u, b.in) ? a : b));
    return [step(d.in), step(d.out, { door: true })];
  }

  const you = { x: 0, z: 0, on: false }; // dónde estás vos (para no atravesarte)
  /** Lo empuja fuera de los demás jugadores (los que se ven en el campo y vos). Devuelve con quién chocó de frente
      estando ese otro quieto o agachado (para que se dé vuelta), o null */
  function pushOffOthers(u) {
    let bump = null;
    const fx = Math.sin(u.heading), fz = Math.cos(u.heading);
    const push = (o, x, z, still) => {
      const ox = u.x - x, oz = u.z - z, rr = 2 * UNIT_R, d2 = ox * ox + oz * oz;
      if (d2 >= rr * rr) return;
      const dd = Math.sqrt(d2) || 1e-4;
      u.x = x + (ox / dd) * rr;
      u.z = z + (oz / dd) * rr;
      if (still && (-ox * fx - oz * fz) / dd > 0.4) bump = o; // el otro le queda adelante
    };
    // cruzando la puerta de la cabaña o adentro no choca con los demás jugadores de la computadora (si uno entra y
    // otro sale por la misma puerta se traban de frente, y adentro uno puede encajonar a otro contra la pared)
    const inDoor = u.goal?.door, inHouse = (o) => o.plan && cabin.inside(o.x, o.z);
    const house = cabin && u.plan && inHouse(u);
    for (const o of playing) {
      if (o === u || !o.holder.visible || inDoor || o.goal?.door || (house && inHouse(o))) continue;
      push(o, o.x, o.z, !o.moving || o.hideT > 0 || o.standT > 0);
    }
    if (you.on) push(you, you.x, you.z, false);
    if (remotes) for (const r of remotes.list()) push(r, r.a.x, r.a.z, false);
    return bump;
  }
  /** Chocó de frente con alguien quieto: en el circuito se da vuelta y vuelve por donde venía; en el rombo, busca otro lugar */
  function bounce(u) {
    if (u.bumpT > 0) return;
    u.bumpT = BUMP_WAIT;
    if (u.plan) return; // yendo a la cabaña o saliendo: sigue (el empujón ya lo corrió)
    if (u.route) {
      const n = u.route.length, from = (u.wp - 2 + n * 2) % n; // el punto del que venía
      u.route = [...u.route].reverse();
      u.wp = n - 1 - from;
    }
    u.goal = null;
  }
  /** Avanza hacia el objetivo sin atravesar obstáculos (se desliza por su borde) ni salir del rombo */
  function stepTo(u, goal, dist) {
    const dx = goal.x - u.x, dz = goal.z - u.z, d = Math.hypot(dx, dz) || 1;
    const step = Math.min(d, dist);
    u.x += (dx / d) * step;
    u.z += (dz / d) * step;
    // primero dentro de la cinta y después fuera de los obstáculos: lo último que se corrige es no atravesarlos
    [u.x, u.z] = u.free ? clampToField(u.x, u.z, 0.6) : clampToDiamond(u.x, u.z, 0.3);
    for (let it = 0; it < 3; it++) {
      for (const c of colliders) {
        const ox = u.x - c.x, oz = u.z - c.z, rr = c.r + BODY_R;
        const d2 = ox * ox + oz * oz;
        if (d2 < rr * rr) {
          const dd = Math.sqrt(d2) || 1e-4;
          u.x = c.x + (ox / dd) * rr;
          u.z = c.z + (oz / dd) * rr;
        }
      }
      // y fuera de los demás jugadores (de frente contra uno quieto, un jugador en juego se da vuelta)
      const bump = pushOffOthers(u);
      if (bump && u.alive && it === 0) bounce(u);
    }
  }

  /* ---------------- puntería ---------------- */
  const chest = (u, out) => out.set(u.x, groundHeight(u.x, u.z) + (1.3 - 0.3 * u.s.crouched) * SIZE, u.z); // agachado, más bajo
  /** ¿Nada en el medio entre dos puntos? */
  function clearLine(a, b) {
    const d = v3.copy(b).sub(a);
    const len = d.length();
    ray.set(a, d.divideScalar(len));
    ray.near = 0;
    ray.far = Math.max(0.1, len - 0.6);
    return ray.intersectObjects(solids, false).length === 0;
  }
  /** Blancos posibles para u: { point, unit? } (el jugador no tiene unit) */
  function targetsOf(u, playerOn) {
    const list = [];
    for (const o of playing) if (o.alive && o.team !== u.team && !inBaseZone(o.team, o.x, o.z)) list.push({ unit: o, point: chest(o, new THREE.Vector3()) });
    if (u.team !== playerTeam && playerOn) list.push({ unit: null, point: player().aim.clone() });
    if (remotes) for (const r of remotes.list()) if (r.alive && r.team !== u.team && !inBaseZone(r.team, r.a.x, r.a.z)) list.push({ unit: null, remote: r, point: r.aim.clone() });
    return list;
  }
  function think(u, playerOn) {
    const from = chest(u, v2);
    let best = null, bestD = u.hideT > 0 ? lv(u)?.hideRange ?? HIDE_RANGE : lv(u)?.range ?? RANGE; // agachado, solo a quien se le acerca
    for (const t of targetsOf(u, playerOn)) {
      const d = from.distanceTo(t.point);
      if (d > bestD) continue;
      // tiene que poder girar el torso hacia el blanco (no tira para atrás)
      const ang = Math.atan2(t.point.x - u.x, t.point.z - u.z);
      if (Math.abs(angDiff(ang, u.heading)) > 1.65) continue;
      if (!clearLine(from, t.point)) continue;
      best = t;
      bestD = d;
    }
    if (best && u.target && best.unit === u.target.unit && best.remote?.id === u.target.remote?.id) u.seen += 0.25;
    else u.seen = 0;
    u.target = best;
  }

  /* ---------------- bolas ---------------- */
  function fire(u, aim) {
    const from = u.s.muzzle.getWorldPosition(new THREE.Vector3());
    const dist = from.distanceTo(aim);
    const sd = aimErr(u) * (0.3 + dist * 0.03);
    const to = aim.clone().add(v1.set(gauss() * sd, gauss() * sd * 0.7, gauss() * sd));
    const dir = to.sub(from).normalize();
    const color = new THREE.Color(PAINT[Math.floor(Math.random() * PAINT.length)]);
    const mesh = new THREE.Mesh(ballGeo, new THREE.MeshBasicMaterial({ color }));
    mesh.position.copy(from);
    scene.add(mesh);
    balls.push({ mesh, pos: from, dir, left: RANGE + 15, team: u.team, color, unit: u });
    onFire?.(u, from, dir, color);
    shots[u.team]++;
    const near = camera.position.distanceTo(from);
    playShot(Math.max(0.08, Math.min(0.7, 9 / (near + 4))));
  }
  function removeBall(i) {
    const b = balls[i];
    scene.remove(b.mesh);
    b.mesh.material.dispose();
    balls.splice(i, 1);
  }
  function updateBalls(dt, playerOn) {
    for (let i = balls.length - 1; i >= 0; i--) {
      const b = balls[i];
      const step = Math.min(b.left, BALL_SPEED * dt);
      const next = v2.copy(b.pos).addScaledVector(b.dir, step);
      // lo primero que toca en este tramo: un jugador del otro equipo, vos o el escenario
      let hit = null;
      for (const o of playing) {
        if (!o.alive || o.team === b.team) continue;
        const h = segmentHitUnit(o, b.pos, next);
        if (h && (!hit || h.distance < hit.distance)) hit = { ...h, unit: o };
      }
      if (remotes) {
        for (const r of remotes.list()) {
          if (!r.alive || r.team === b.team) continue;
          const d = lineRay.set(b.pos, b.dir).distanceSqToSegment(r.a, r.b, pRay, pSeg);
          const along = pRay.sub(b.pos).dot(b.dir);
          if (d < r.r * r.r && along >= 0 && along <= step && (!hit || along < hit.distance)) hit = { remote: r, distance: along, point: pSeg.clone() };
        }
      }
      if (b.team !== playerTeam && playerOn) {
        const pb = player();
        const d = lineRay.set(b.pos, b.dir).distanceSqToSegment(pb.a, pb.b, pRay, pSeg);
        const along = pRay.sub(b.pos).dot(b.dir);
        if (d < pb.r * pb.r && along >= 0 && along <= step && (!hit || along < hit.distance)) hit = { player: true, distance: along };
        // la que pasa cerca: zumbido por el lado por donde pasa
        if (!b.whoosh && along > step && along < step + 3 && d < 2.5 * 2.5) {
          b.whoosh = true;
          const right = v1.set(1, 0, 0).applyQuaternion(camera.quaternion);
          playWhoosh(Math.sign(v3.copy(b.pos).addScaledVector(b.dir, along).sub(camera.position).dot(right)) || 1, 0.8);
        }
      }
      ray.set(b.pos, b.dir);
      ray.near = 0;
      ray.far = step;
      const sh = ray.intersectObjects(solids, false)[0];
      if (sh && (!hit || sh.distance < hit.distance)) hit = { solid: sh, distance: sh.distance };
      if (hit) {
        if (hit.player) {
          // revienta en la pantalla: más o menos en el centro, según por dónde llegó
          const local = v1.copy(b.dir).negate().applyQuaternion(camera.quaternion.clone().invert());
          onPlayerHit?.(THREE.MathUtils.clamp(0.5 + local.x * 0.6, 0.2, 0.8), THREE.MathUtils.clamp(0.5 - local.y * 0.6, 0.25, 0.75), '#' + b.color.getHexString(), b.unit);
        } else if (hit.remote) {
          onBurst?.(hit.point, b.dir.clone().negate(), b.color);
          playSplat(Math.max(0.15, Math.min(1, 1.4 - camera.position.distanceTo(hit.point) / 30)));
          remotes.onHit(hit.remote.id, b.unit, hit.point);
        } else if (hit.unit) {
          onBurst?.(hit.point, b.dir.clone().negate(), b.color);
          playSplat(Math.max(0.15, Math.min(1, 1.4 - camera.position.distanceTo(hit.point) / 30)));
          if (markHit(hit.unit, b.pos)) onOut?.(hit.unit.team, b.team, hit.unit, b.unit);
        } else if (hit.solid) {
          onSolidHit?.(hit.solid, b.dir, b.color);
        }
        removeBall(i);
        continue;
      }
      b.pos.copy(next);
      b.left -= step;
      b.mesh.position.copy(b.pos);
      if (b.left <= 0) removeBall(i);
    }
  }

  /* ---------------- impactos ---------------- */
  const hitRay = new THREE.Raycaster(), segDir = new THREE.Vector3();
  const axA = new THREE.Vector3(), axB = new THREE.Vector3();
  function rayHitUnit(u, raycaster) {
    if (!u.alive || u.safe > 0 || !u.holder.visible) return null;
    axA.copy(u.holder.position).addScaledVector(UPV, 0.25 * SIZE);
    axB.copy(u.holder.position).addScaledVector(UPV, 1.8 * SIZE);
    if (raycaster.ray.distanceSqToSegment(axA, axB) > (1.4 * SIZE) ** 2) return null; // descarte rápido
    u.holder.updateMatrixWorld(true);
    const h = raycaster.intersectObjects(u.s.meshes, false)[0];
    return h ? { point: h.point.clone(), distance: h.distance } : null;
  }
  function segmentHitUnit(u, from, to) {
    const len = segDir.copy(to).sub(from).length();
    if (len < 1e-6) return null;
    hitRay.set(from, segDir.divideScalar(len));
    hitRay.near = 0;
    hitRay.far = len;
    return rayHitUnit(u, hitRay);
  }
  /** Queda eliminado (una vez por vida; en la zona de baja de su bandera no cuenta). from: de dónde vino el tiro (gira hacia ese lado) */
  function markHit(u, from) {
    if (!u.alive || inBaseZone(u.team, u.x, u.z)) return false;
    u.alive = false;
    u.hideT = u.standT = 0;
    u.outT = 0;
    if (u.plan) u.exitPlan = cabin.inside(u.x, u.z) ? exitPlan(u) : null; // eliminado en la cabaña: sale por la puerta
    u.plan = u.cabWin = null;
    u.winT = u.winNext = 0;
    u.target = null;
    u.goal = null;
    u.walking = false;
    const a = u.heading + Math.PI / 2;
    const dir = Math.sin(a) * (from.x - u.x) + Math.cos(a) * (from.z - u.z) >= 0 ? 1 : -1;
    u.s.setOut(true, dir);
    u.arrow.visible = false;
    return true;
  }
  /** Llegó a su bandera: recupera la vida y vuelve a jugar */
  function revive(u) {
    u.alive = true;
    u.free = !!u.route0; // (si había salido de la cinta para ir a la cabaña)
    u.exitPlan = null;
    u.safe = BACK_SAFE;
    u.goal = null;
    u.target = null;
    u.seen = 0;
    u.burst = 0;
    u.cool = R(0.8, 1.5);
    u.speed = newSpeed(u);
    if (u.route) nearestWaypoint(u);
    u.s.start(); // sigue mirando hacia donde caminaba: gira solo al salir corriendo al próximo punto
    onBack?.(u.team, u);
  }

  /* ---------------- cada cuadro ---------------- */
  function updateUnit(u, dt, playerOn) {
    let pace = 0;
    u.bumpT = Math.max(0, (u.bumpT || 0) - dt);
    if (u.alive) {
      u.safe = Math.max(0, u.safe - dt);
      u.cabCool = Math.max(0, (u.cabCool || 0) - dt);
      if (u.hideT > 0) {
        // agachado detrás de un tacho: quieto, de cara al otro equipo; al terminar se levanta y sigue
        u.heading += angDiff(u.hideFace, u.heading) * Math.min(1, dt * 6);
        if ((u.hideT -= dt) <= 0) {
          u.s.crouch(false);
          u.standT = 0.45;
          if (u.winNext) { u.winT = u.winNext; u.winNext = 0; } // en la ventana: se levanta a tirar otra vez
        }
      } else if (u.standT > 0) {
        u.standT -= dt; // terminando de levantarse
      } else if (u.winT > 0) {
        // en la ventana de la cabaña: de pie, mirando afuera (tira a lo que ve); después se agacha detrás de la pared
        u.heading += angDiff(u.cabWin.face, u.heading) * Math.min(1, dt * 6);
        if ((u.winT -= dt) <= 0) {
          if (u.winNext) { u.hideT = R(CABIN.duck[0], CABIN.duck[1]); u.hideFace = u.cabWin.face; u.s.crouch(true); }
          else u.goal = null; // listo: sigue el camino de salida
        }
      } else if (!u.goal && u.plan) {
        if (u.plan.length) { u.goal = u.plan.shift(); u.goal.max = 4 + dist(u, u.goal) / 1.2; u.goalT = 0; } else endCabin(u);
      } else if (!u.goal && u.route) {
        if (!tryCabin(u, CABIN.routeChance, CABIN.routeNear)) nextWaypoint(u);
      } else if (!u.goal) {
        pickGoal(u);
        // si no encuentra adónde ir (o no avanza), sale a un punto libre cercano
        u.idleT = u.goal ? 0 : (u.idleT || 0) + dt;
        if (u.idleT > 1.5) { u.goal = escape(u); u.idleT = 0; }
        u.goalT = 0;
      }
      if (u.goal && !(u.hideT > 0) && !(u.standT > 0) && !(u.winT > 0)) {
        const dx = u.goal.x - u.x, dz = u.goal.z - u.z, d = Math.hypot(dx, dz);
        const near = u.goal.win ? 0.12 : 0.35; // en la ventana, justo en el medio
        if (u.goal.cab && (d < near || (u.goalT += dt) > u.goal.max)) {
          // camino de la cabaña: al llegar a cada punto pasa al siguiente; si se trabó (tarda mucho más que lo normal
          // para ese tramo), lo deja
          const g = u.goal;
          u.goal = null;
          if (d >= near) endCabin(u);
          else if (g.back) { u.plan = null; u.free = false; } // de vuelta en la cinta
          else if (g.win) {
            u.winT = R(CABIN.stay[0], CABIN.stay[1]);
            u.winNext = Math.random() < 0.65 ? R(CABIN.again[0], CABIN.again[1]) : 0; // a veces se agacha y vuelve a tirar
          }
        } else if (u.goal.cab) {
          stepTo(u, u.goal, u.speed * dt);
          pace = u.speed;
          u.heading += angDiff(Math.atan2(dx, dz), u.heading) * Math.min(1, dt * 7);
        } else if (u.route && (d < 0.5 || (u.goalT += dt) > 12)) {
          // circuito: al llegar sigue al próximo punto (o se agacha un rato, de cara al medio del campo);
          // si en 12 s no llegó (trabado), pasa al siguiente
          if (u.goal.hold && d < 0.5) {
            const hold = lv(u)?.hold ?? HOLD_TIME;
            u.hideT = R(hold[0], hold[1]);
            u.hideFace = u.goal.face;
            u.s.crouch(true);
          }
          u.goal = null;
        } else if (d < 0.15 && u.goal.cover) {
          // llegó al tacho: se agacha unos segundos
          const hide = lv(u)?.hide ?? HIDE_TIME;
          u.hideT = R(hide[0], hide[1]);
          u.hideFace = u.goal.face;
          u.lastCover = u.goal.cover;
          u.goal = null;
          u.s.crouch(true);
        } else if (!u.route && ((d < 0.4 && !u.goal.cover) || (u.goalT += dt) > 10)) {
          u.goal = null;
          u.speed = newSpeed(u);
        } else {
          stepTo(u, u.goal, u.speed * dt);
          pace = u.speed;
          u.heading += angDiff(Math.atan2(dx, dz), u.heading) * Math.min(1, dt * 7);
        }
      }
      // mira y tira (en la zona de baja de su bandera no puede disparar)
      if (inBaseZone(u.team, u.x, u.z)) { u.target = null; u.seen = 0; }
      else if ((u.thinkT -= dt) <= 0) { u.thinkT = 0.25; think(u, playerOn); }
      u.cool -= dt;
      const tr = u.target?.remote;
      if (u.target && (u.target.unit ? u.target.unit.alive : tr ? tr.alive : playerOn) && u.seen >= react(u)) {
        const aim = u.target.unit ? chest(u.target.unit, u.target.point) : tr ? u.target.point.copy(tr.aim) : u.target.point.copy(player().aim);
        u.s.aimAt(aim, true);
        if (u.cool <= 0 && u.s.aimReady()) {
          if (u.burst <= 0) u.burst = Math.floor(R(2, 3.99));
          fire(u, aim);
          u.burst--;
          const cool = lv(u)?.cool ?? [1.6, 3];
          u.cool = u.burst > 0 ? R(0.13, 0.2) : R(cool[0], cool[1]);
        }
      } else {
        u.s.aimAt(null, false);
        u.burst = 0;
      }
      u.holder.rotation.y = u.heading;
    } else {
      // eliminado: frena, levanta la marcadora, da media vuelta y camina hasta su bandera
      const t = (u.outT += dt);
      const O = u.s.OUT;
      if (t < O.stop) {
        pace = u.speed * (1 - t / O.stop);
        stepTo(u, { x: u.x + Math.sin(u.heading), z: u.z + Math.cos(u.heading) }, pace * dt);
      } else if (t >= O.turned) {
        const spot = BASE_SPOT[u.team];
        const toSpot = Math.hypot(spot.x - u.x, spot.z - u.z);
        if (!u.walking) {
          u.walking = true;
          u.heading += Math.PI; // la media vuelta de la animación terminó: el grupo gira con ella
          u.routeT = 0;
          u.bestD = toSpot;
          u.stuckT = 0;
        }
        if (toSpot < 0.7) {
          revive(u);
        } else if (t > O.turned + 45) {
          // red de seguridad: si en 45 s no llegó (trabado), aparece en su bandera
          u.x = spot.x;
          u.z = spot.z;
          revive(u);
        } else {
          if (u.exitPlan?.length && dist(u, u.exitPlan[0]) < 0.35) u.exitPlan.shift();
          if (u.exitPlan?.length) {
            // eliminado adentro de la cabaña: primero sale por la puerta más cercana
            u.goal = u.exitPlan[0];
            u.routeT = 0;
            u.stuckT = 0;
            u.bestD = toSpot;
          } else {
            // si en 3 s no se acercó medio metro a la bandera, prueba por otro lado
            if (toSpot < u.bestD - 0.5) { u.bestD = toSpot; u.stuckT = 0; } else u.stuckT += dt;
            if (u.stuckT > 3) {
              u.goal = escape(u);
              u.routeT = 2.5;
              u.stuckT = 0;
              u.bestD = toSpot;
            } else if ((u.routeT -= dt) <= 0 || !u.goal || Math.hypot(u.goal.x - u.x, u.goal.z - u.z) < 0.4) {
              u.goal = routeTo(u, spot.x, spot.z) || escape(u);
              u.routeT = 1;
            }
          }
          const dx = u.goal.x - u.x, dz = u.goal.z - u.z;
          pace = u.s.walkSpeed();
          if (Math.hypot(dx, dz) > 0.05) u.heading += angDiff(Math.atan2(dx, dz), u.heading) * Math.min(1, dt * 5);
          stepTo(u, u.goal, pace * dt);
          u.holder.rotation.y = u.heading;
        }
      }
    }
    u.moving = pace > 0.2; // (los demás lo usan para saber si chocaron contra alguien quieto)
    u.holder.position.set(u.x, groundHeight(u.x, u.z) - 0.03, u.z);
    u.s.update(dt, pace);
    // flecha sobre la cabeza de cada uno en juego: ~3 % del alto de la pantalla, esté cerca o lejos
    u.arrow.visible = u.alive;
    if (u.arrow.visible) {
      const dist = camera.position.distanceTo(u.holder.position);
      const k = Math.max(0.5, (0.06 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / 0.95);
      const now = performance.now() / 1000;
      u.arrow.scale.setScalar(k);
      u.arrow.position.copy(u.holder.position);
      u.arrow.position.y += SOLDIER_HEIGHT * SIZE + 0.2 + 0.25 * k + Math.abs(Math.sin(now * 4 + u.x)) * 0.25 * k;
      u.arrow.rotation.y = now * 2;
    }
  }

  return {
    get active() { return active; },
    /** Empieza una partida: cada uno junto a su bandera (espera a que carguen los modelos) */
    async start({ team = 'red', use = null, levels = null } = {}) {
      if (use) await grow(use);
      await load();
      if (levels) levelMap = levels;
      time = 0;
      playerTeam = team;
      // use: cuántos juegan de cada equipo (en línea, las IA de la sala); sin use, todos los cargados
      const count = { blue: 0, red: 0 };
      playing = units.filter((u) => !use || count[u.team]++ < (use[u.team] || 0));
      for (const u of units) if (!playing.includes(u)) { u.holder.visible = false; u.arrow.visible = false; u.alive = false; }
      course.place(team);
      for (const u of playing) {
        u.level = levelFor(u);
        [u.x, u.z] = u.home;
        u.heading = u.team === 'blue' ? 0 : Math.PI; // de cara al campo
        u.alive = true;
        u.safe = 0;
        u.hideT = u.standT = 0;
        u.lastCover = null;
        u.plan = u.exitPlan = u.cabWin = null;
        u.winT = u.winNext = 0;
        u.cabCool = R(6, 20); // no salen todos a la cabaña apenas empieza
        u.free = !!u.route0;
        u.walking = false;
        u.goal = null;
        u.target = null;
        u.seen = 0;
        u.cool = R(1, 2);
        u.burst = 0;
        u.thinkT = R(0, 0.25);
        u.speed = newSpeed(u);
        u.wp = u.wp0;
        u.goalT = 0;
        u.bumpT = 0;
        u.moving = false;
        if (u.route0) u.route = u.route0; // (si se dio vuelta en la partida anterior)
        u.s.start();
        u.holder.visible = true;
        u.holder.rotation.y = u.heading;
      }
      course.group.visible = true;
      active = true;
    },
    /** Termina la partida: se van todos y se saca la cinta */
    stop() {
      active = false;
      course.group.visible = false;
      course.beacon.visible = false;
      for (const u of units) { u.holder.visible = false; u.arrow.visible = false; }
      for (let i = balls.length - 1; i >= 0; i--) removeBall(i);
    },
    /** playerOn: si el equipo azul puede tirarte (estás en juego y en el campo) */
    update(dt, playerOn) {
      if (!active) return;
      time += dt;
      const pb = player();
      you.x = pb.a.x;
      you.z = pb.a.z;
      you.on = true;
      for (const u of playing) updateUnit(u, dt, playerOn);
      updateBalls(dt, playerOn);
      if (course.beacon.visible) course.beacon.material.opacity = 0.16 + 0.1 * Math.sin(time * 4);
    },
    /** Dónde están los jugadores de la computadora (para que vos no los atravieses) */
    bodies() {
      if (!active) return [];
      return playing.filter((u) => u.holder.visible).map((u) => ({ x: u.x, z: u.z, r: UNIT_R }));
    },
    /** Columna de luz sobre tu bandera (mientras estás eliminado) */
    showBeacon(on) { course.beacon.visible = !!on; },
    /** Espectador de una partida en línea: la cinta y las zonas de las banderas, sin jugadores de la computadora */
    showCourse(on) { if (active) return; course.group.visible = !!on; course.beacon.visible = false; },
    /** Para la mira: ¿el rayo toca a un jugador azul en juego? */
    hitTest(raycaster) {
      if (!active) return null;
      let best = null;
      for (const u of playing) {
        if (u.team === playerTeam || inBaseZone(u.team, u.x, u.z)) continue; // en su zona de baja no se marca
        const h = rayHitUnit(u, raycaster);
        if (h && (!best || h.distance < best.distance)) best = { ...h, unit: u };
      }
      return best;
    },
    /** Tus bolas: ¿el tramo de `from` a `to` atraviesa a un jugador azul en juego? */
    segmentHit(from, to) {
      if (!active) return null;
      let best = null;
      for (const u of playing) {
        if (u.team === playerTeam) continue;
        const h = segmentHitUnit(u, from, to);
        if (h && (!best || h.distance < best.distance)) best = { ...h, unit: u };
      }
      return best;
    },
    markHit,
    /** En línea: los jugadores de verdad (para que las IA los vean, les tiren y no los atraviesen) */
    setRemotes(r) { remotes = r; },
    /** Dificultad de cada IA: { red, blue }, cada uno 'facil' | 'media' | 'dificil' (todo el equipo) o una lista por número */
    setLevels(levels) {
      levelMap = levels || null;
      for (const u of playing) u.level = levelFor(u);
    },
    /** En línea: las IA de esta partida (la anfitriona transmite su estado) */
    playing: () => (active ? playing : []),
    /** En línea: la IA k de ese equipo (para marcarle un impacto que avisó otro jugador) */
    unit: (team, k) => playing.find((u) => u.team === team && u.k === k) || null,
    /** Para las pruebas automáticas: los jugadores de la computadora y los obstáculos */
    testUnits: () => units,
    testColliders: () => colliders,
    /** Para las pruebas automáticas: manda a ese jugador a la cabaña ya mismo (si hay ventana libre) */
    testCabin: (u) => { u.cabCool = 0; u.goal = null; u.hideT = u.standT = 0; return tryCabin(u, 1, Infinity); },
    /** Para las pruebas automáticas: tramos del circuito y lugares de salida que chocan con algo */
    routeCheck: () => {
      const bad = [];
      for (const team of ['red', 'blue']) {
        const r = CIRCUIT[team];
        r.forEach(([x, z], i) => {
          const [x2, z2] = r[(i + 1) % r.length];
          if (blocked(x, z, BODY_R) || !inField(x, z, 0.6)) bad.push(`${team} punto ${i} (${x}, ${z})`);
          if (!pathClear(x, z, x2, z2)) bad.push(`${team} tramo ${i}→${(i + 1) % r.length}`);
        });
        START[team].forEach(([x, z], i) => { if (blocked(x, z, BODY_R)) bad.push(`${team} salida ${i} (${x}, ${z})`); });
      }
      return bad;
    },
    /** Para las pruebas automáticas: dónde está cada uno y cuántas bolas tiró */
    debug: () => ({ time, shots: { ...shots }, units: units.map((u) => ({ team: u.team, x: +u.x.toFixed(1), z: +u.z.toFixed(1), alive: u.alive, aiming: !!u.target, seen: u.seen, hiding: u.hideT > 0, cabin: u.plan ? (u.winT > 0 ? 'ventana' : 'camino') : null })) }),
  };
}
