/* ==========================================================================
   Juego en equipo (2 contra 2): el campo en rombo y los jugadores que maneja la computadora.
   - El campo es un rombo (diagrama del dueño): en la punta de nuestro lado, detrás de donde arrancás,
     está la bandera roja; en la punta de enfrente, dentro del pasillo del fuerte, la azul. Durante la
     partida una cinta amarilla marca el límite y un aro en el piso marca cada base.
   - Nuestro equipo: vos (la cámara) y un compañero con chaleco verde y brazalete rojo.
     Equipo azul: dos jugadores (el modelo tal como es: chaleco negro y brazalete azul).
   - Cada uno arranca junto a su bandera y corre de un punto a otro de su mitad del campo (y un poco más),
     buscando quedar cerca de algo que lo cubra (bidones, la torre, la caja…).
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

const SIZE = 1; // tamaño real: están en el campo, cerca del jugador
const SPEED = [2.8, 3.6]; // m/s
const BALL_SPEED = 38; // m/s
const RANGE = 45; // no tiran a más de esta distancia
const REACT = { blue: 0.8, red: 0.55 }; // segundos que tienen que ver al blanco antes de tirar
// error de puntería (desvío típico en m) = AIM_ERR · (0,3 + 0,03 · distancia)
const AIM_ERR = { blue: 1.0, red: 0.9 };
const PLAYER_R = 0.34; // tamaño del jugador (la cámara) para los impactos
const BODY_R = 0.4; // distancia mínima del centro de cada jugador de la computadora a un obstáculo (cuerpo y marcadora)
const BACK_SAFE = 1.5; // al volver de la bandera, segundos sin que le puedan pegar
// escondido detrás de un tacho: probabilidad de elegir uno como próximo punto, segundos agachado y
// distancia hasta la que tira desde ahí (solo a quien se le acerca)
const HIDE_CHANCE = 0.45, HIDE_TIME = [3, 6], HIDE_RANGE = 16;
const HIDE_GAP = 0.95; // distancia del centro del tacho al jugador agachado (radio del tacho + cuerpo)
// por dónde se mueve cada equipo (z mínima y máxima, además de quedar dentro del rombo)
const ZONE = { blue: [-29.5, -6], red: [-21, 3] };
const START = {
  blue: [[-2.4, -29.6], [2.4, -29.6]],
  red: [[1.8, 2.2]],
};
const UPV = new THREE.Vector3(0, 1, 0);
const R = (a, b) => a + (b - a) * Math.random();
const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

/** Flecha que flota sobre la cabeza: azul sobre los del equipo azul, roja sobre tu compañero (equipo rojo) */
function makeArrow(color, edgeColor) {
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

/** Cinta amarilla del límite (sobre estacas), aros de las bases y la columna de luz que marca tu bandera */
function buildCourse(groundHeight) {
  const g = new THREE.Group();
  g.name = 'circuito';
  const { cx, cz, hx, hz } = DIAMOND;
  const V = [[cx, cz + hz], [cx + hx, cz], [cx, cz - hz], [cx - hx, cz]];
  const tapeMat = new THREE.MeshLambertMaterial({ color: 0xffd21f, emissive: 0x403000 });
  const stakeMat = new THREE.MeshLambertMaterial({ color: 0x3a2a1a });
  const stakes = [];
  for (let i = 0; i < 4; i++) {
    const [ax, az] = V[i], [bx, bz] = V[(i + 1) % 4];
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.ceil(len / 4.5);
    for (let k = 0; k < n; k++) stakes.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
    const tape = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.06, len), tapeMat);
    tape.position.set((ax + bx) / 2, groundHeight((ax + bx) / 2, (az + bz) / 2) + 0.85, (az + bz) / 2);
    tape.rotation.y = Math.atan2(bx - ax, bz - az);
    g.add(tape);
  }
  const posts = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.03, 0.035, 1, 6), stakeMat, stakes.length);
  const m = new THREE.Matrix4();
  stakes.forEach(([x, z], i) => posts.setMatrixAt(i, m.makeTranslation(x, groundHeight(x, z) + 0.5, z)));
  g.add(posts);
  for (const [team, color] of [['red', 0xff3b2f], ['blue', 0x2f7bff]]) {
    const b = BASES[team];
    const ring = new THREE.Mesh(new THREE.RingGeometry(BASE_REACH - 0.25, BASE_REACH, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, depthWrite: false }));
    ring.position.set(b.x, groundHeight(b.x, b.z) + 0.03, b.z);
    g.add(ring);
  }
  const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 14, 20, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xff3b2f, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  beacon.position.set(BASES.red.x, groundHeight(BASES.red.x, BASES.red.z) + 7, BASES.red.z);
  beacon.visible = false;
  g.add(beacon);
  g.visible = false;
  return { group: g, beacon };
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
 */
export function createSquad({ scene, camera, colliders, solids, groundHeight, shadows = false, onSolidHit, onBurst, onPlayerHit, onOut, onBack, covers = [] }) {
  const units = [];
  let loading = null;
  let active = false;
  let time = 0;
  const balls = [];
  const ballGeo = new THREE.SphereGeometry(0.045, 8, 6);
  const ray = new THREE.Raycaster();
  const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3();
  const lineRay = new THREE.Ray();
  const shots = { blue: 0, red: 0 };
  const course = buildCourse(groundHeight);
  scene.add(course.group);

  function load() {
    loading ||= Promise.all([
      ...START.blue.map(() => loadSoldier({ shadows })),
      ...START.red.map(() => loadSoldier({ shadows, ally: true })),
    ]).then((list) => {
      list.forEach((s, i) => {
        const team = i < START.blue.length ? 'blue' : 'red';
        const holder = new THREE.Group();
        holder.name = team === 'blue' ? 'azul' : 'companero';
        holder.add(s.root);
        holder.scale.setScalar(SIZE);
        holder.visible = false;
        scene.add(holder);
        // flecha del color de su equipo: azul sobre los enemigos, roja sobre tu compañero
        const arrow = team === 'blue' ? makeArrow(0x2f7bff, 0x0a2a66) : makeArrow(0xff3b2f, 0x5a0d08);
        scene.add(arrow);
        units.push({ team, s, holder, arrow, home: (team === 'blue' ? START.blue : START.red)[team === 'blue' ? i : i - START.blue.length] });
      });
    });
    return loading;
  }

  /* ---------------- recorrido ---------------- */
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
    const [z0, z1] = ZONE[u.team];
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
      if (units.some((o) => o !== u && o.alive && Math.hypot((o.goal || o).x - x, (o.goal || o).z - z) < 2.5)) continue; // ocupado
      if (!pathClear(u.x, u.z, x, z)) continue;
      options.push({ x, z, cover: c, face: Math.atan2(-dx, -dz) }); // face: de cara al tacho (hacia el otro equipo)
    }
    return options.length ? options[Math.floor(Math.random() * options.length)] : null;
  }
  /** Próximo punto mientras juega: a veces un tacho para agacharse; si no, un lugar dentro de su zona y del rombo,
      mejor cerca de algo que lo cubra */
  function pickGoal(u) {
    if (Math.random() < HIDE_CHANCE) {
      const spot = pickCover(u);
      if (spot) { u.goal = spot; return; }
    }
    const [z0, z1] = ZONE[u.team];
    let best = null, bestScore = -Infinity;
    for (let k = 0; k < 16; k++) {
      const x = R(-DIAMOND.hx, DIAMOND.hx), z = R(z0, z1);
      if (!inDiamond(x, z, 0.8) || blocked(x, z, 0.8) || inBaseZone(u.team, x, z, 0.8)) continue; // no se queda en la zona de baja
      const d = Math.hypot(x - u.x, z - u.z);
      if (d < 3 || d > 14 || !pathClear(u.x, u.z, x, z)) continue;
      const cover = colliders.some((c) => Math.hypot(c.x - x, c.z - z) - c.r < 1.8) ? 2 : 0;
      const crowd = units.some((o) => o !== u && o.alive && o.team === u.team && Math.hypot((o.goal || o).x - x, (o.goal || o).z - z) < 5) ? 3 : 0;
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
      if (!inDiamond(x, z, 0.5) || blocked(x, z, 0.7) || !pathClear(u.x, u.z, x, z)) continue;
      const score = Math.hypot(x - tx, z - tz) + (pathClear(x, z, tx, tz) ? 0 : 6) + 0.3 * Math.hypot(x - u.x, z - u.z);
      if (score < bestScore) { bestScore = score; best = { x, z }; }
    }
    return best;
  }
  /** Último recurso si no encuentra camino: un punto libre cualquiera cerca (sin mirar si hay algo en el medio) */
  function escape(u) {
    for (let k = 0; k < 30; k++) {
      const x = u.x + R(-4, 4), z = u.z + R(-4, 4);
      if (inDiamond(x, z, 0.5) && !blocked(x, z, 0.7)) return { x, z };
    }
    return { x: DIAMOND.cx, z: DIAMOND.cz };
  }
  /** Avanza hacia el objetivo sin atravesar obstáculos (se desliza por su borde) ni salir del rombo */
  function stepTo(u, goal, dist) {
    const dx = goal.x - u.x, dz = goal.z - u.z, d = Math.hypot(dx, dz) || 1;
    const step = Math.min(d, dist);
    u.x += (dx / d) * step;
    u.z += (dz / d) * step;
    // primero dentro de la cinta y después fuera de los obstáculos: lo último que se corrige es no atravesarlos
    [u.x, u.z] = clampToDiamond(u.x, u.z, 0.3);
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
    for (const o of units) if (o.alive && o.team !== u.team && !inBaseZone(o.team, o.x, o.z)) list.push({ unit: o, point: chest(o, new THREE.Vector3()) });
    if (u.team === 'blue' && playerOn) list.push({ unit: null, point: camera.position.clone().add(v1.set(0, -0.15, 0)) });
    return list;
  }
  function think(u, playerOn) {
    const from = chest(u, v2);
    let best = null, bestD = u.hideT > 0 ? HIDE_RANGE : RANGE; // agachado, solo a quien se le acerca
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
    if (best && u.target && best.unit === u.target.unit) u.seen += 0.25;
    else u.seen = 0;
    u.target = best;
  }

  /* ---------------- bolas ---------------- */
  function fire(u, aim) {
    const from = u.s.muzzle.getWorldPosition(new THREE.Vector3());
    const dist = from.distanceTo(aim);
    const sd = AIM_ERR[u.team] * (0.3 + dist * 0.03);
    const to = aim.clone().add(v1.set(gauss() * sd, gauss() * sd * 0.7, gauss() * sd));
    const dir = to.sub(from).normalize();
    const color = new THREE.Color(PAINT[Math.floor(Math.random() * PAINT.length)]);
    const mesh = new THREE.Mesh(ballGeo, new THREE.MeshBasicMaterial({ color }));
    mesh.position.copy(from);
    scene.add(mesh);
    balls.push({ mesh, pos: from, dir, left: RANGE + 15, team: u.team, color });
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
      for (const o of units) {
        if (!o.alive || o.team === b.team) continue;
        const h = segmentHitUnit(o, b.pos, next);
        if (h && (!hit || h.distance < hit.distance)) hit = { ...h, unit: o };
      }
      if (b.team === 'blue' && playerOn) {
        const d = lineRay.set(b.pos, b.dir).distanceSqToPoint(camera.position);
        const along = v3.copy(camera.position).sub(b.pos).dot(b.dir);
        if (d < PLAYER_R * PLAYER_R && along >= 0 && along <= step && (!hit || along < hit.distance)) hit = { player: true, distance: along };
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
          onPlayerHit?.(THREE.MathUtils.clamp(0.5 + local.x * 0.6, 0.2, 0.8), THREE.MathUtils.clamp(0.5 - local.y * 0.6, 0.25, 0.75), '#' + b.color.getHexString());
        } else if (hit.unit) {
          onBurst?.(hit.point, b.dir.clone().negate(), b.color);
          playSplat(Math.max(0.15, Math.min(1, 1.4 - camera.position.distanceTo(hit.point) / 30)));
          if (markHit(hit.unit, b.pos)) onOut?.(hit.unit.team, b.team);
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
    u.safe = BACK_SAFE;
    u.goal = null;
    u.target = null;
    u.seen = 0;
    u.burst = 0;
    u.cool = R(0.8, 1.5);
    u.speed = R(SPEED[0], SPEED[1]);
    u.s.start(); // sigue mirando hacia donde caminaba: gira solo al salir corriendo al próximo punto
    onBack?.(u.team);
  }

  /* ---------------- cada cuadro ---------------- */
  function updateUnit(u, dt, playerOn) {
    let pace = 0;
    if (u.alive) {
      u.safe = Math.max(0, u.safe - dt);
      if (u.hideT > 0) {
        // agachado detrás de un tacho: quieto, de cara al otro equipo; al terminar se levanta y sigue
        u.heading += angDiff(u.hideFace, u.heading) * Math.min(1, dt * 6);
        if ((u.hideT -= dt) <= 0) { u.s.crouch(false); u.standT = 0.45; }
      } else if (u.standT > 0) {
        u.standT -= dt; // terminando de levantarse
      } else if (!u.goal) {
        pickGoal(u);
        // si no encuentra adónde ir (o no avanza), sale a un punto libre cercano
        u.idleT = u.goal ? 0 : (u.idleT || 0) + dt;
        if (u.idleT > 1.5) { u.goal = escape(u); u.idleT = 0; }
        u.goalT = 0;
      }
      if (u.goal && !(u.hideT > 0) && !(u.standT > 0)) {
        const dx = u.goal.x - u.x, dz = u.goal.z - u.z, d = Math.hypot(dx, dz);
        if (d < 0.15 && u.goal.cover) {
          // llegó al tacho: se agacha unos segundos
          u.hideT = R(HIDE_TIME[0], HIDE_TIME[1]);
          u.hideFace = u.goal.face;
          u.lastCover = u.goal.cover;
          u.goal = null;
          u.s.crouch(true);
        } else if ((d < 0.4 && !u.goal.cover) || (u.goalT += dt) > 10) {
          u.goal = null;
          u.speed = R(SPEED[0], SPEED[1]);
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
      if (u.target && (u.target.unit ? u.target.unit.alive : playerOn) && u.seen >= REACT[u.team]) {
        const aim = u.target.unit ? chest(u.target.unit, u.target.point) : u.target.point.copy(camera.position).add(v1.set(0, -0.15, 0));
        u.s.aimAt(aim, true);
        if (u.cool <= 0 && u.s.aimReady()) {
          if (u.burst <= 0) u.burst = Math.floor(R(2, 3.99));
          fire(u, aim);
          u.burst--;
          u.cool = u.burst > 0 ? R(0.13, 0.2) : R(1.6, 3);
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
          const dx = u.goal.x - u.x, dz = u.goal.z - u.z;
          pace = u.s.walkSpeed();
          if (Math.hypot(dx, dz) > 0.05) u.heading += angDiff(Math.atan2(dx, dz), u.heading) * Math.min(1, dt * 5);
          stepTo(u, u.goal, pace * dt);
          u.holder.rotation.y = u.heading;
        }
      }
    }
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
    async start() {
      await load();
      time = 0;
      for (const u of units) {
        [u.x, u.z] = u.home;
        u.heading = u.team === 'blue' ? 0 : Math.PI; // de cara al campo
        u.alive = true;
        u.safe = 0;
        u.hideT = u.standT = 0;
        u.lastCover = null;
        u.walking = false;
        u.goal = null;
        u.target = null;
        u.seen = 0;
        u.cool = R(1, 2);
        u.burst = 0;
        u.thinkT = R(0, 0.25);
        u.speed = R(SPEED[0], SPEED[1]);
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
      for (const u of units) updateUnit(u, dt, playerOn);
      updateBalls(dt, playerOn);
      if (course.beacon.visible) course.beacon.material.opacity = 0.16 + 0.1 * Math.sin(time * 4);
    },
    /** Columna de luz sobre tu bandera (mientras estás eliminado) */
    showBeacon(on) { course.beacon.visible = !!on; },
    /** Para la mira: ¿el rayo toca a un jugador azul en juego? */
    hitTest(raycaster) {
      if (!active) return null;
      let best = null;
      for (const u of units) {
        if (u.team !== 'blue' || inBaseZone(u.team, u.x, u.z)) continue; // en su zona de baja no se marca
        const h = rayHitUnit(u, raycaster);
        if (h && (!best || h.distance < best.distance)) best = { ...h, unit: u };
      }
      return best;
    },
    /** Tus bolas: ¿el tramo de `from` a `to` atraviesa a un jugador azul en juego? */
    segmentHit(from, to) {
      if (!active) return null;
      let best = null;
      for (const u of units) {
        if (u.team !== 'blue') continue;
        const h = segmentHitUnit(u, from, to);
        if (h && (!best || h.distance < best.distance)) best = { ...h, unit: u };
      }
      return best;
    },
    markHit,
    /** Para las pruebas automáticas: los jugadores de la computadora */
    testUnits: () => units,
    /** Para las pruebas automáticas: dónde está cada uno y cuántas bolas tiró */
    debug: () => ({ time, shots: { ...shots }, units: units.map((u) => ({ team: u.team, x: +u.x.toFixed(1), z: +u.z.toFixed(1), alive: u.alive, aiming: !!u.target, seen: u.seen, hiding: u.hideT > 0 })) }),
  };
}
