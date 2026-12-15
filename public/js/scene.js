/* ==========================================================================
   Escena 3D de la portada
   - Campo de paintball (tierra, árboles alrededor, caja)
   - Pórtico con 4 carteles de madera (menú) y escudo vikingo con el logo
   - Marcadora procedural en primera persona que apunta a la mira del ratón
   - Disparo de bolas de pintura con trayectoria, salpicadura y partículas
   ========================================================================== */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { toCreasedNormals, mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import { playShot, playSplat, playWood, playBallDrop } from './audio.js';
import { createAtmosphere, installCloudShadows, cloudUniforms, cloudOccludes } from './atmosphere.js';
import { mediaUrl } from './media.js';
import { createDrum, DRUM_HEIGHT, createWoodBarrel, cardboardMaterial, thatchMaterial } from './props.js';
import { createRunner, PAINT as RUNNER_PAINT } from './runners.js';
import { createSquad, BASES, BASE_REACH, inBaseZone, FIELD, DIAMOND } from './squad.js';
import { IS_MOBILE, TEAM_SIZE } from './device.js';
import { buildHopper } from './hopper.js';
import { dressFirstPerson, dressAvatar } from './avatar.js';
import { loadSoldier, JUMP_CLIP } from './soldier.js';
import { createLinks3D } from './links3d.js';
import { screenSplat, preloadScreenSplats, floatMessage } from './screen-splats.js';

const PAINT_COLORS = ['#ff3b1f', '#ffd60a', '#27e36b', '#1e90ff', '#ff2d92', '#b45cff', '#ff8a00', '#00e5ff'];
const BALL_SPEED = 55; // m/s (antes 38): llega antes al jugador que corre
const BURST = 10; // bolitas por clic
const BURST_GAP = 120; // ms entre bolita y bolita de la ráfaga (unas 8 por segundo)
// juego en equipo: bolitas por partida; se recargan solas parado frente al mostrador de la Tienda, bajo el toldo
const AMMO_MAX = 100;
const AMMO_REFILL = 50; // bolitas por segundo mientras recargás
const AMMO_LOW = 15; // con las 100 llenas no se puede volver a recargar hasta que queden estas o menos
const SHOP_REACH = 1.1; // metros por delante del mostrador (además de lo que ocupa el cuerpo del jugador)
/* Cabaña (Reservas): se puede entrar. Paredes de troncos con ventanas para tirar en los dos lados largos (adelante,
   hacia el campo, y atrás) y dos puertas enfrentadas, una en cada pared corta: se entra por una y se sale por la otra. Medidas en metros, en coordenadas de la casa: x a lo largo, z hacia el frente, y desde el piso.
   Huecos de cada pared: [desde, hasta] a lo largo de la pared (adelante y atrás: x; costados: z). */
const CABIN_HOUSE = {
  L: 8, D: 4.6, H: 2.4, base: 0.25, T: 0.2, // largo, ancho, alto de las paredes, alto del piso, grosor
  door: 2.3, // alto de las puertas (casi hasta el techo: desde adentro se ve al enemigo por la puerta)
  win: [1.05, 2.05], // ventanas: desde y hasta qué altura del piso (de pie se tira por la ventana; agachado, la pared te cubre)
  doors: { left: [[-0.65, 0.65]], right: [[-0.65, 0.65]] }, // 1,3 m de ancho: pasan cómodos
  windows: { front: [[-3.4, -1.9], [-0.75, 0.75], [1.9, 3.4]], back: [[-3.4, -1.9], [-0.75, 0.75], [1.9, 3.4]] }, // de 1,5 m
  porch: { hx: 4.5, z0: -2.7, z1: 3.7 }, // tarima (el piso): se pisa a la altura de base
};
// cartel «Reservas» delante de la cabaña: centro (x de la casa) y distancia entre los postes
const CABIN_SIGN = { x: -2.05, span: 2.6 };
/** Piezas de las paredes de la cabaña (sin los huecos), en coordenadas de la casa: { x, y, z, w, h, d, low }
 *  (centro y medidas; low: arranca en el piso, es lo que frena al caminar) */
function cabinWalls() {
  const { L, D, H, T, door, win, doors, windows } = CABIN_HOUSE;
  const out = [];
  const walls = [
    { key: 'front', len: L, at: (u, w) => ({ x: u, z: D / 2 - T / 2, w, d: T }) },
    { key: 'back', len: L, at: (u, w) => ({ x: u, z: -(D / 2 - T / 2), w, d: T }) },
    { key: 'left', len: D - 2 * T, at: (u, w) => ({ x: -(L / 2 - T / 2), z: u, w: T, d: w }) },
    { key: 'right', len: D - 2 * T, at: (u, w) => ({ x: L / 2 - T / 2, z: u, w: T, d: w }) },
  ];
  for (const wall of walls) {
    const ds = doors[wall.key] || [], ws = windows[wall.key] || [];
    const cuts = [...new Set([-wall.len / 2, wall.len / 2, ...ds.flat(), ...ws.flat()])].sort((a, b) => a - b);
    for (let i = 0; i < cuts.length - 1; i++) {
      const a = cuts[i], b = cuts[i + 1], mid = (a + b) / 2;
      const inDoor = ds.some(([p, q]) => mid > p && mid < q), inWin = ws.some(([p, q]) => mid > p && mid < q);
      // tramos de alto: pared entera, arriba de la puerta, o abajo y arriba de la ventana
      const spans = inDoor ? [[door, H]] : inWin ? [[0, win[0]], [win[1], H]] : [[0, H]];
      for (const [y0, y1] of spans) out.push({ ...wall.at(mid, b - a), y: (y0 + y1) / 2, h: y1 - y0, low: y0 === 0 });
    }
  }
  return out;
}
/** Cuánto más alto que el terreno se pisa en (x, z): la tarima de la cabaña (con 25 cm de rampa en el borde) */
function cabinFloor(x, z) {
  const st = STATIONS.reservas, c = Math.cos(st.rot), s = Math.sin(st.rot);
  const dx = x - st.prop[0], dz = z - st.prop[1];
  const lx = dx * c - dz * s, lz = dx * s + dz * c;
  const P = CABIN_HOUSE.porch;
  const inside = Math.min(P.hx - Math.abs(lx), lz - P.z0, P.z1 - lz); // metros hasta el borde (positivo adentro)
  if (inside <= -0.25) return 0;
  const k = Math.min(1, (inside + 0.25) / 0.25);
  return CABIN_HOUSE.base * k * k * (3 - 2 * k);
}
/** La cabaña para los jugadores de la computadora (en coordenadas del campo): puertas (un punto afuera y uno adentro),
 *  lugares para pararse en cada ventana (face: hacia dónde mira, hacia afuera), esquinas para rodearla y si un punto
 *  está adentro */
function cabinForBots() {
  const st = STATIONS.reservas, c = Math.cos(st.rot), s = Math.sin(st.rot);
  const W = (lx, lz) => ({ x: st.prop[0] + lx * c + lz * s, z: st.prop[1] - lx * s + lz * c });
  const face = (fx, fz) => Math.atan2(fx * c + fz * s, -fx * s + fz * c);
  const { L, D, T, doors, windows } = CABIN_HOUSE;
  const mid = ([a, b]) => (a + b) / 2;
  const inZ = D / 2 - T - 0.55, inX = L / 2 - T - 0.55; // parado a 55 cm de la pared (con la marcadora asomando)
  const spot = {
    front: (m) => ({ ...W(m, inZ), face: face(0, 1) }),
    back: (m) => ({ ...W(m, -inZ), face: face(0, -1) }),
    left: (m) => ({ ...W(-inX, m), face: face(-1, 0) }),
    right: (m) => ({ ...W(inX, m), face: face(1, 0) }),
  };
  return {
    center: W(0, 0),
    doors: [
      { out: W(-L / 2 - 1.1, mid(doors.left[0])), in: W(-L / 2 + 0.95, mid(doors.left[0])) },
      { out: W(L / 2 + 1.1, mid(doors.right[0])), in: W(L / 2 - 0.95, mid(doors.right[0])) },
    ],
    windows: Object.entries(windows).flatMap(([key, list]) => list.map((w) => spot[key](mid(w)))),
    corners: [W(5.1, -3.4), W(5.1, 4.7), W(-5.1, 4.7), W(-5.1, -3.4)],
    inside(x, z) {
      const dx = x - st.prop[0], dz = z - st.prop[1];
      return Math.abs(dx * c - dz * s) < L / 2 && Math.abs(dx * s + dz * c) < D / 2;
    },
  };
}
/** Altura a la que se para un jugador: el terreno, o la tarima de la cabaña */
const standHeight = (x, z) => terrainHeight(x, z) + cabinFloor(x, z);

// segundo frasco de bolitas: en la mesa de la cabaña (Reservas), en coordenadas de la casa (x a lo largo, z hacia el
// frente). La casa frena al jugador a 4,8 m de su centro (más su cuerpo): se recarga parado delante de la mesa
const CABIN_JAR = { x: 1.75, z: 3.55 };
const CABIN_REACH = { halfW: 1.3, from: 4.0, to: 6.1, aim: 5.4 }; // franja de recarga (z de la casa) y punto de la flecha
const MAX_SPLATS = 90;
const SPLAT_HOLD = 4; // segundos que la mancha se ve nítida
const SPLAT_SIZE = 0.5; // tamaño real de la mancha (m): la perspectiva la hace pequeña a lo lejos
const SPLAT_FADE = 3; // segundos que tarda en desvanecerse
const DEPTH = 9; // distancia del pórtico de carteles
const HOME_POS = new THREE.Vector3(0, 1.15, 0); // posición de la cámara en la portada (baja, para mirar desde abajo hacia arriba)
const HOME_PITCH = THREE.MathUtils.degToRad(9); // inclinación hacia arriba en la portada (perspectiva desde abajo hacia arriba)

/* Perfil de calidad: en móviles se reduce lo que más cuesta sin cambiar el aspecto general.
   Además, la resolución se ajusta sola si los fotogramas por segundo bajan (ver frame()). */
export const QUALITY = IS_MOBILE
  ? { mobile: true, pixelRatio: 1.5, minPixelRatio: 1, antialias: true, shadowSize: 1024, softShadows: false,
      shadowEvery: 3, rays: 20, aniso: 4, stationHalfRate: true, spawnTries: 4, grass: 1500 }
  : { mobile: false, pixelRatio: 2, minPixelRatio: 1, antialias: true, shadowSize: 2048, softShadows: true,
      shadowEvery: 2, rays: 42, aniso: 16, stationHalfRate: false, spawnTries: 10, grass: 6000 };
// Fondo fotográfico del escenario (public/img/fondo-pinos.webp: pinar con cielo, foto de Pexels 22504409 con el cielo
// prolongado hacia arriba —espejo suavizado y más azul— para que, al mirar hacia arriba al caminar, no se vea el borde de la foto)
const BACKDROP = {
  url: 'img/fondo-pinos.webp',
  radius: 115, // distancia del panorama
  arc: 150, // grados que abarca la foto, centrada al frente; a los costados se repite en espejo (al caminar se puede girar ±86°)
  eye: 0.777, // altura relativa del horizonte en la foto (0 = arriba): las copas de los pinos quedan unos 15° sobre el horizonte y arriba se ve el cielo; el resto del bosque lo tapan el suelo y las lomas
  sunAzimuth: -150, // el sol (día claro) queda detrás de la cámara, a la izquierda: ilumina de frente los carteles y la torre, como en la foto
  sunElevation: 32, // altura del sol (grados): bastante bajo para que se vea en el cielo al darse vuelta
};
const BOARD_RATIO = 2.56; // ancho/alto de los carteles

/* ---------- utilidades ---------- */
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261105);
const sharedRnd = rnd;
const R = (a, b) => a + (b - a) * rnd();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

/** Une en una sola pieza las mallas fijas de `root` que comparten material (menos llamadas de dibujo y de sombra).
 *  No toca las de `keep` (y lo que cuelga de ellas), las instanciadas, las de varios materiales ni las que
 *  tienen datos propios (carteles, enlaces, piezas que se mueven). Se llama antes de ubicar `root` en la escena. */
function mergeStatic(root, keep = []) {
  const skip = new Set();
  for (const k of keep) k.traverse((o) => skip.add(o));
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const buckets = new Map();
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || skip.has(o) || Array.isArray(o.material) || Object.keys(o.userData).length) return;
    const g = o.geometry;
    const key = [o.material.uuid, o.castShadow, o.receiveShadow, !!g.index, Object.keys(g.attributes).sort().join()].join('|');
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(o);
  });
  const m = new THREE.Matrix4();
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const geos = list.map((o) => o.geometry.clone().applyMatrix4(m.multiplyMatrices(inv, o.matrixWorld)));
    const geo = mergeGeometries(geos);
    for (const g of geos) g.dispose();
    if (!geo) continue;
    const mesh = new THREE.Mesh(geo, list[0].material);
    mesh.castShadow = list[0].castShadow;
    mesh.receiveShadow = list[0].receiveShadow;
    for (const o of list) o.removeFromParent();
    root.add(mesh);
  }
}

/* ---------- texturas procedurales ---------- */
function woodCanvas(w, h, { planks = 4, hue = 28, light = 30, vertical = false } = {}) {
  const [c, g] = makeCanvas(w, h);
  for (let i = 0; i < planks; i++) {
    const x0 = vertical ? (i * w) / planks : 0;
    const y0 = vertical ? 0 : (i * h) / planks;
    const pw = vertical ? w / planks : w;
    const ph = vertical ? h : h / planks;
    g.fillStyle = `hsl(${hue + R(-4, 4)}, ${R(35, 48)}%, ${light + R(-5, 5)}%)`;
    g.fillRect(x0, y0, pw, ph);
    // vetas
    for (let k = 0; k < 46; k++) {
      g.strokeStyle = rnd() < 0.6 ? `rgba(30,15,5,${R(0.05, 0.16)})` : `rgba(255,225,180,${R(0.03, 0.08)})`;
      g.lineWidth = R(0.6, 2.6);
      g.beginPath();
      const off = R(0, vertical ? pw : ph);
      const freq = R(0.004, 0.02);
      const amp = R(1, 5);
      const len = vertical ? ph : pw;
      for (let s = 0; s <= len; s += 12) {
        const wob = Math.sin(s * freq + k) * amp;
        if (vertical) g.lineTo(x0 + off + wob, y0 + s);
        else g.lineTo(x0 + s, y0 + off + wob);
      }
      g.stroke();
    }
    // nudos
    for (let k = 0; k < 2; k++) {
      if (rnd() < 0.5) continue;
      const kx = vertical ? x0 + R(0.2, 0.8) * pw : R(0, w);
      const ky = vertical ? R(0, h) : y0 + R(0.2, 0.8) * ph;
      const r = R(4, 10);
      const grd = g.createRadialGradient(kx, ky, 0, kx, ky, r * 2);
      grd.addColorStop(0, 'rgba(25,12,4,.75)');
      grd.addColorStop(1, 'rgba(25,12,4,0)');
      g.fillStyle = grd;
      g.beginPath();
      g.ellipse(kx, ky, vertical ? r : r * 2.2, vertical ? r * 2.2 : r, 0, 0, Math.PI * 2);
      g.fill();
    }
    // separación entre tablas
    g.fillStyle = 'rgba(15,8,3,.7)';
    if (vertical) g.fillRect(x0, 0, 3, h);
    else g.fillRect(0, y0, w, 3);
  }
  return c;
}

/* Césped del suelo: verde con zonas más claras, más oscuras y algo secas, y grano fino de pasto visto desde arriba.
   (Sin mapa de rugosidad: el pasto es mate.) */
function grassGroundTexture(maxAniso) {
  // generador propio: así la textura no altera la posición de neumáticos, bidones, etc.
  const local = mulberry32(5150);
  const R = (a, b) => a + (b - a) * local();
  // la textura de tierra anterior consumía 99 224 números del generador compartido: se avanzan igual
  // para que el resto del escenario mantenga exactamente su distribución
  for (let i = 0; i < 99224; i++) sharedRnd();
  const N = QUALITY.mobile ? 256 : 512;
  const s = N / 512;
  const [c, g] = makeCanvas(N, N);
  g.fillStyle = '#36672a';
  g.fillRect(0, 0, N, N);
  // manchas grandes (dibujadas también en los bordes para repetir sin costura)
  const blob = (x, y, r, inner) => {
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
      const grd = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      grd.addColorStop(0, inner);
      grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd;
      g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
    }
  };
  for (let i = 0; i < 34; i++) {
    const x = R(0, N), y = R(0, N), r = R(28, 110) * s, k = local();
    if (k < 0.4) blob(x, y, r, 'rgba(108,168,52,.30)'); // pasto más claro
    else if (k < 0.8) blob(x, y, r, 'rgba(22,66,24,.38)'); // más oscuro
    else blob(x, y, r, 'rgba(160,150,70,.22)'); // algo seco
  }
  // briznas vistas desde arriba
  const bladesN = QUALITY.mobile ? 6000 : 16000;
  for (let i = 0; i < bladesN; i++) {
    const x = R(0, N), y = R(0, N), a = -Math.PI / 2 + R(-0.9, 0.9), len = R(3, 8) * s;
    g.strokeStyle = `hsla(${R(78, 110)}, ${R(34, 56)}%, ${R(17, 44)}%, ${R(0.35, 0.8)})`;
    g.lineWidth = Math.max(0.5, R(0.7, 1.5) * s);
    for (const ox of [-N, 0, N]) {
      if (x + ox < -10 || x + ox > N + 10) continue;
      g.beginPath();
      g.moveTo(x + ox, y);
      g.lineTo(x + ox + Math.cos(a) * len, y + Math.sin(a) * len);
      g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(110, 110);
  t.anisotropy = QUALITY.mobile ? Math.min(maxAniso, 2) : maxAniso;
  return { map: t };
}

/* Mechón de pasto con transparencia (varias hojas curvas, oscuras en la base y más claras en la punta):
   se usa en dos planos cruzados repetidos miles de veces (ver el bloque «césped» de createScene). */
function tuftTexture(maxAniso) {
  const local = mulberry32(8812);
  const R = (a, b) => a + (b - a) * local();
  const W = QUALITY.mobile ? 64 : 128, H = W; // textura chica: el pasto se ve de lejos y pesa menos
  const [c, g] = makeCanvas(W, H);
  const blades = 15;
  for (let i = 0; i < blades; i++) {
    const x0 = W * (0.1 + 0.8 * (i + R(-0.25, 0.25)) / (blades - 1));
    const centered = 1 - Math.abs(x0 / W - 0.5) * 1.3; // las hojas del centro, más altas
    const hgt = H * R(0.55, 0.98) * (0.65 + 0.35 * centered);
    const lean = R(-0.32, 0.32) * hgt;
    const wBase = R(7, 13) * (W / 256);
    const tipX = x0 + lean, tipY = H - hgt;
    const grd = g.createLinearGradient(0, H, 0, tipY);
    const hue = R(88, 108);
    grd.addColorStop(0, `hsl(${hue}, 55%, 16%)`);
    grd.addColorStop(0.5, `hsl(${hue}, 50%, 28%)`);
    grd.addColorStop(1, `hsl(${hue - 12}, 54%, ${R(42, 54)}%)`);
    g.fillStyle = grd;
    g.beginPath();
    g.moveTo(x0 - wBase / 2, H);
    g.quadraticCurveTo(x0 - wBase * 0.3 + lean * 0.15, H - hgt * 0.6, tipX, tipY);
    g.quadraticCurveTo(x0 + wBase * 0.3 + lean * 0.15, H - hgt * 0.6, x0 + wBase / 2, H);
    g.closePath();
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = QUALITY.mobile ? 1 : Math.min(maxAniso, 4);
  return t;
}

function splatCanvas() {
  const [c, g] = makeCanvas(256, 256);
  g.fillStyle = '#fff';
  const cx = 128, cy = 128;
  g.beginPath();
  g.arc(cx, cy, R(38, 48), 0, Math.PI * 2);
  g.fill();
  for (let i = 0; i < 14; i++) {
    const a = R(0, Math.PI * 2), d = R(20, 50), r = R(14, 26);
    g.beginPath();
    g.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, r, 0, Math.PI * 2);
    g.fill();
  }
  // rayos
  for (let i = 0; i < 11; i++) {
    const a = R(0, Math.PI * 2), len = R(60, 112), w = R(5, 11);
    g.save();
    g.translate(cx, cy);
    g.rotate(a);
    g.beginPath();
    g.moveTo(0, -w);
    g.quadraticCurveTo(len * 0.6, -w * 0.4, len, 0);
    g.quadraticCurveTo(len * 0.6, w * 0.4, 0, w);
    g.fill();
    g.beginPath();
    g.arc(len, 0, w * R(0.6, 1.1), 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  // gotas sueltas
  for (let i = 0; i < 16; i++) {
    const a = R(0, Math.PI * 2), d = R(70, 120);
    g.beginPath();
    g.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, R(2, 6), 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Corteza de pino procedural: placas irregulares alargadas (celdas tipo Voronoi, repetibles
 *  sin costuras) separadas por grietas profundas, con mapa de relieve calculado de la altura. */
export function barkTextures() {
  const Wt = 256, Ht = 512; // espacio «virtual» de la textura
  const S = QUALITY.mobile ? 2 : 1; // en móvil se calcula 1 de cada 2 píxeles (4 veces menos trabajo)
  const Ow = Wt / S, Oh = Ht / S;
  // puntos de las placas (más separados en vertical: placas alargadas)
  const pts = [];
  for (let k = 0; k < 70; k++) {
    pts.push({
      x: R(0, Wt), y: R(0, Ht),
      h: R(18, 30), s: R(16, 34), l: R(15, 30), // color de la placa
      lift: R(0.75, 1), // altura de la placa
    });
  }
  const SY = 0.38; // escala vertical de la distancia → placas ~2,6 veces más altas que anchas
  const img = new ImageData(Ow, Oh);
  const height = new Float32Array(Ow * Oh);
  const tmp = new THREE.Color();
  for (let oy = 0; oy < Oh; oy++) {
    for (let ox = 0; ox < Ow; ox++) {
      const px = ox * S, py = oy * S;
      let d1 = 1e9, d2 = 1e9, best = null;
      for (const p of pts) {
        // distancia toroidal: la textura se repite sin costuras
        let dx = Math.abs(px - p.x); dx = Math.min(dx, Wt - dx);
        let dy = Math.abs(py - p.y); dy = Math.min(dy, Ht - dy);
        // borde ondulado de las placas
        const d = Math.hypot(dx, dy * SY) + Math.sin(py * 0.15 + p.x) * 1.6;
        if (d < d1) { d2 = d1; d1 = d; best = p; } else if (d < d2) d2 = d;
      }
      const edge = d2 - d1; // 0 en la grieta entre dos placas
      const crack = Math.min(1, edge / 5.5); // anchura de la grieta
      const grain = Math.sin(px * 0.9 + Math.sin(py * 0.05) * 3) * 0.04 + (Math.random() - 0.5) * 0.08;
      height[oy * Ow + ox] = crack * crack * best.lift + grain * crack;
      // color: placa marrón-grisácea, grieta casi negra, bordes de placa algo más claros (desgaste)
      tmp.setHSL(best.h / 360, best.s / 100, Math.max(0, (best.l / 100) * (0.35 + 0.65 * crack) + (crack > 0.6 && crack < 0.85 ? 0.03 : 0) + grain * 0.25));
      const k = (oy * Ow + ox) * 4;
      img.data[k] = tmp.r * 255;
      img.data[k + 1] = tmp.g * 255;
      img.data[k + 2] = tmp.b * 255;
      img.data[k + 3] = 255;
    }
  }
  const [c, g] = makeCanvas(Ow, Oh);
  g.putImageData(img, 0, 0);
  g.scale(1 / S, 1 / S); // los líquenes se dibujan en el espacio virtual
  // líquenes y polvo
  for (let k = 0; k < 900; k++) {
    g.fillStyle = rnd() < 0.6 ? `rgba(0,0,0,${R(0.08, 0.22)})` : `rgba(150,140,95,${R(0.05, 0.14)})`;
    g.fillRect(R(0, Wt), R(0, Ht), R(1, 3), R(1, 4));
  }
  // mapa de normales desde la altura (grietas hundidas, placas en relieve)
  const H_ = (x, y) => height[((y + Oh) % Oh) * Ow + ((x + Ow) % Ow)];
  const nimg = new ImageData(Ow, Oh);
  for (let py = 0; py < Oh; py++) {
    for (let px = 0; px < Ow; px++) {
      const dx = ((H_(px + 1, py) - H_(px - 1, py)) * 2.2) / S;
      const dy = ((H_(px, py + 1) - H_(px, py - 1)) * 2.2) / S;
      const k = (py * Ow + px) * 4;
      nimg.data[k] = Math.max(0, Math.min(255, 128 - dx * 127));
      nimg.data[k + 1] = Math.max(0, Math.min(255, 128 + dy * 127));
      nimg.data[k + 2] = 255;
      nimg.data[k + 3] = 255;
    }
  }
  const [nc, ng] = makeCanvas(Ow, Oh);
  ng.putImageData(nimg, 0, 0);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const normal = new THREE.CanvasTexture(nc);
  for (const t of [map, normal]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(2, 14); // 2 vueltas alrededor y 14 a lo alto del tronco
    t.anisotropy = 8;
  }
  return { map, normal };
}

/** Espray de pintura: núcleo denso y miles de gotitas que se dispersan hacia fuera */
function sprayTexture() {
  const S = 256, c = S / 2;
  const [cv, g] = makeCanvas(S, S);
  const core = g.createRadialGradient(c, c, 0, c, c, S * 0.32);
  core.addColorStop(0, 'rgba(255,255,255,.95)');
  core.addColorStop(0.5, 'rgba(255,255,255,.5)');
  core.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = core;
  g.fillRect(0, 0, S, S);
  g.fillStyle = '#fff';
  for (let i = 0; i < 1400; i++) {
    const a = Math.random() * Math.PI * 2;
    const d = Math.pow(Math.random(), 0.7) * S * 0.47; // más densas en el centro
    const r = Math.max(0.6, (1 - d / (S * 0.47)) * 2.6 * Math.random());
    g.globalAlpha = 0.35 + Math.random() * 0.65;
    g.beginPath();
    g.arc(c + Math.cos(a) * d, c + Math.sin(a) * d, r, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function softDotTexture() {
  const [c, g] = makeCanvas(64, 64);
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.4, 'rgba(255,255,255,.5)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/* Cartel de tablas con las letras quemadas en la madera.
   Las tablas (color y relieve) se hacen en Blender: tools/torre/madera.py → models/torre/tabla_*.webp.
   Mientras cargan se usa la madera dibujada de antes. */
const BOARD_IMGS = { color: null, normal: null };
function drawBoard(canvas, label, normalCanvas = null) {
  const g = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  g.clearRect(0, 0, W, H);
  if (BOARD_IMGS.color) {
    g.drawImage(BOARD_IMGS.color, 0, 0, W, H);
    burnText(g, label, W, H);
    if (normalCanvas && BOARD_IMGS.normal) engraveNormal(normalCanvas, label);
    return;
  }
  g.drawImage(woodCanvas(W, H, { planks: 3, hue: 27, light: 31 }), 0, 0);
  burnText(g, label, W, H);
}

/** Tamaño de letra para que el texto ocupe como mucho el 80 % del ancho del cartel */
function boardFont(g, text, W) {
  let size = 230;
  g.font = `${size}px "Germania One", Impact, serif`;
  while (g.measureText(text).width > W * 0.8 && size > 40) {
    size -= 6;
    g.font = `${size}px "Germania One", Impact, serif`;
  }
  return size;
}

/** Letras quemadas a fuego: oscurecen la madera sin taparla (se sigue viendo la veta) y la chamuscan alrededor */
function burnText(g, label, W, H) {
  const text = (label || '').toUpperCase();
  if (!text) return;
  g.save();
  const size = boardFont(g, text, W);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const x = W / 2, y = H / 2 + size * 0.06;
  g.globalCompositeOperation = 'multiply';
  // chamuscado: solo la sombra difusa del texto (el texto se dibuja fuera del lienzo)
  const off = W * 4;
  g.fillStyle = '#000';
  g.shadowOffsetX = off;
  g.shadowColor = 'rgba(150, 92, 48, .55)';
  g.shadowBlur = size * 0.22;
  g.fillText(text, x - off, y);
  g.shadowColor = 'rgba(110, 58, 26, .75)';
  g.shadowBlur = size * 0.06;
  g.fillText(text, x - off, y);
  g.shadowColor = 'transparent';
  g.shadowOffsetX = 0;
  // la quemadura: dos pasadas que multiplican el color de la madera (queda marrón casi negro, con veta)
  g.fillStyle = 'rgb(96, 56, 34)';
  g.fillText(text, x, y);
  g.fillStyle = 'rgb(128, 86, 62)';
  g.fillText(text, x, y);
  g.restore();
}

/** Relieve del cartel: el de las tablas más las letras apenas hundidas (la quemadura se come la madera) */
function engraveNormal(nc, label) {
  const W = nc.width, H = nc.height;
  const g = nc.getContext('2d', { willReadFrequently: true });
  g.drawImage(BOARD_IMGS.normal, 0, 0, W, H);
  const text = (label || '').toUpperCase();
  if (!text) return;
  const [mc, mg] = makeCanvas(W, H);
  const size = boardFont(mg, text, W);
  mg.textAlign = 'center';
  mg.textBaseline = 'middle';
  mg.fillStyle = '#000';
  mg.fillRect(0, 0, W, H);
  // borde suave: sombra del texto dibujado fuera del lienzo
  mg.shadowColor = '#fff';
  mg.shadowBlur = Math.max(2, size * 0.025);
  mg.shadowOffsetX = W * 4;
  mg.fillStyle = '#fff';
  mg.fillText(text, W / 2 - W * 4, H / 2 + size * 0.06);
  const m = mg.getImageData(0, 0, W, H).data;
  const img = g.getImageData(0, 0, W, H);
  const d = img.data;
  const depth = 5; // fuerza del hundido
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = (y * W + x) * 4;
      const dx = (m[i + 4] - m[i - 4]) / 255, dy = (m[i - W * 4] - m[i + W * 4]) / 255;
      if (!dx && !dy) continue;
      let nx = (d[i] / 255) * 2 - 1, ny = (d[i + 1] / 255) * 2 - 1, nz = (d[i + 2] / 255) * 2 - 1;
      // la altura baja donde hay letra: el gradiente de la máscara inclina la normal hacia afuera del borde
      nx += dx * depth * 0.5;
      ny += dy * depth * 0.5;
      const l = Math.hypot(nx, ny, nz) || 1;
      d[i] = (nx / l * 0.5 + 0.5) * 255;
      d[i + 1] = (ny / l * 0.5 + 0.5) * 255;
      d[i + 2] = (nz / l * 0.5 + 0.5) * 255;
    }
  }
  g.putImageData(img, 0, 0);
}

/* Escudo vikingo con el logo */
function drawShield(canvas, logoImg) {
  const g = canvas.getContext('2d');
  const S = canvas.width, C = S / 2;
  g.clearRect(0, 0, S, S);
  g.save();
  g.beginPath();
  g.arc(C, C, C, 0, Math.PI * 2);
  g.clip();
  g.drawImage(woodCanvas(S, S, { planks: 7, vertical: true, hue: 30, light: 34 }), 0, 0);
  for (let i = 0; i < 8; i++) {
    g.beginPath();
    g.moveTo(C, C);
    g.arc(C, C, C, (i * Math.PI) / 4 - Math.PI / 8, ((i + 1) * Math.PI) / 4 - Math.PI / 8);
    g.closePath();
    g.fillStyle = i % 2 ? 'rgba(146,26,16,.86)' : 'rgba(228,208,160,.8)';
    g.fill();
  }
  // desgaste: arañazos que dejan ver la madera
  for (let i = 0; i < 260; i++) {
    g.strokeStyle = `rgba(80,48,22,${R(0.25, 0.6)})`;
    g.lineWidth = R(1, 3);
    const x = R(0, S), y = R(0, S), a = R(0, Math.PI), l = R(6, 30);
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    g.stroke();
  }
  // medallón central
  g.beginPath();
  g.arc(C, C, S * 0.385, 0, Math.PI * 2);
  g.fillStyle = '#1a120b';
  g.fill();
  g.lineWidth = S * 0.018;
  g.strokeStyle = '#c9a13b';
  g.stroke();
  if (logoImg && logoImg.width) {
    const box = S * 0.74;
    const ar = logoImg.width / logoImg.height;
    const w = ar >= 1 ? box : box * ar;
    const h = ar >= 1 ? box / ar : box;
    g.drawImage(logoImg, C - w / 2, C - h / 2, w, h);
  }
  // sombreado del borde y remaches
  const grd = g.createRadialGradient(C, C, S * 0.4, C, C, C);
  grd.addColorStop(0, 'rgba(0,0,0,0)');
  grd.addColorStop(0.8, 'rgba(0,0,0,0)');
  grd.addColorStop(1, 'rgba(0,0,0,.55)');
  g.fillStyle = grd;
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const x = C + Math.cos(a) * S * 0.455, y = C + Math.sin(a) * S * 0.455;
    g.fillStyle = '#3a3633';
    g.beginPath();
    g.arc(x, y, S * 0.011, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(255,255,255,.4)';
    g.beginPath();
    g.arc(x - 2, y - 2, S * 0.004, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}

function loadImage(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    // solo para otros dominios: así comparte caché con las <img> de la página
    if (/^https?:/i.test(src) && !src.startsWith(location.origin)) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/* ==========================================================================
   Marcadora procedural (eje +Z = cañón, origen en la empuñadura)
   ========================================================================== */
/** Tolva de las marcadoras del exhibidor de la Tienda: se ven de lejos, alcanza con menos detalle */
const RACK_HOPPER_DETAIL = 0.4;

function buildMarker({ hopper = true, hopperDetail = 1 } = {}) {
  /* Marcadora estilo carabina táctica (tipo Bravo One) con loader encima.
     Ejes: +Z = cañón, +Y = arriba; origen sobre el gatillo. Medidas aprox. en metros. */
  const root = new THREE.Group();
  const poly = new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.62, metalness: 0.15 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x232427, roughness: 0.36, metalness: 0.65 });
  const darker = new THREE.MeshStandardMaterial({ color: 0x0d0d0e, roughness: 0.8, metalness: 0.1 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xa4aab0, roughness: 0.35, metalness: 1 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x111112, roughness: 0.95 });
  const add = (geo, mat, x, y, z, parent = root) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  };
  const cylZ = (r1, r2, len, seg = 20) => new THREE.CylinderGeometry(r1, r2, len, seg).rotateX(Math.PI / 2);
  /** Perfil 2D en el plano lateral (u = z, v = y) extruido a lo ancho (x) */
  const sideShape = (pts, width, holes = []) => {
    const s = new THREE.Shape(pts.map(([u, v]) => new THREE.Vector2(u, v)));
    for (const h of holes) s.holes.push(new THREE.Path(h.map(([u, v]) => new THREE.Vector2(u, v))));
    return new THREE.ExtrudeGeometry(s, { depth: width, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 1 })
      .rotateY(-Math.PI / 2)
      .translate(width / 2, 0, 0);
  };

  /* ---- receptor superior e inferior ---- */
  add(new RoundedBoxGeometry(0.052, 0.068, 0.25, 3, 0.008), metal, 0, 0.034, -0.005);
  add(new RoundedBoxGeometry(0.048, 0.052, 0.21, 3, 0.008), poly, 0, -0.022, -0.02);
  add(new RoundedBoxGeometry(0.046, 0.05, 0.075, 2, 0.006), poly, 0, -0.03, 0.07); // pozo del cargador
  // tapa de expulsión, asistente de cierre y selector
  add(new THREE.BoxGeometry(0.003, 0.026, 0.09), darker, 0.0275, 0.03, 0.02);
  add(new THREE.CylinderGeometry(0.008, 0.008, 0.03, 12).rotateX(Math.PI / 2), metal, 0.026, 0.05, -0.085);
  add(new THREE.CylinderGeometry(0.007, 0.007, 0.006, 12).rotateZ(Math.PI / 2), metal, -0.027, -0.01, -0.05);
  add(new THREE.BoxGeometry(0.004, 0.006, 0.02), metal, -0.031, -0.008, -0.05);

  /* ---- asa de transporte con alza trasera ---- */
  add(
    sideShape(
      [[-0.115, 0.066], [0.0, 0.066], [0.0, 0.112], [-0.115, 0.112]],
      0.018,
      [[[-0.09, 0.074], [-0.025, 0.074], [-0.025, 0.1], [-0.09, 0.1]]]
    ),
    poly, 0, 0, 0
  );
  add(new THREE.BoxGeometry(0.03, 0.022, 0.03), poly, 0, 0.12, -0.1);
  add(new THREE.CylinderGeometry(0.006, 0.006, 0.034, 10).rotateZ(Math.PI / 2), metal, 0, 0.122, -0.08);

  /* ---- guardamanos estriado y anillo ---- */
  add(cylZ(0.037, 0.037, 0.018, 24), metal, 0, 0.032, 0.13);
  add(cylZ(0.032, 0.032, 0.2, 16), poly, 0, 0.032, 0.235);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const rib = add(new THREE.BoxGeometry(0.008, 0.006, 0.19), poly, Math.cos(a) * 0.033, 0.032 + Math.sin(a) * 0.033, 0.235);
    rib.rotation.z = a;
  }
  add(cylZ(0.034, 0.034, 0.012, 20), metal, 0, 0.032, 0.34);

  /* ---- cañón, alza delantera en "A" y bocacha tipo jaula ---- */
  add(cylZ(0.0115, 0.0115, 0.17, 16), metal, 0, 0.032, 0.43);
  add(cylZ(0.016, 0.016, 0.024, 16), metal, 0, 0.032, 0.375);
  add(
    sideShape(
      [[0.358, 0.04], [0.392, 0.04], [0.379, 0.112], [0.371, 0.112]],
      0.012,
      [[[0.367, 0.05], [0.383, 0.05], [0.377, 0.085], [0.373, 0.085]]]
    ),
    poly, 0, 0, 0
  );
  add(new THREE.BoxGeometry(0.004, 0.018, 0.004), metal, 0, 0.12, 0.375);
  add(new THREE.TorusGeometry(0.008, 0.002, 6, 12).rotateY(Math.PI / 2), metal, 0, 0.004, 0.375); // anilla de correa
  add(cylZ(0.0145, 0.0145, 0.045, 18), metal, 0, 0.032, 0.535);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const slot = add(new THREE.BoxGeometry(0.004, 0.0035, 0.026), darker, Math.cos(a) * 0.0135, 0.032 + Math.sin(a) * 0.0135, 0.54);
    slot.rotation.z = a;
  }
  add(cylZ(0.0085, 0.0085, 0.046, 12), new THREE.MeshBasicMaterial({ color: 0x050505 }), 0, 0.032, 0.536);

  /* ---- cargador curvo (decorativo) ---- */
  const mag = new THREE.Group();
  mag.position.set(0, -0.05, 0.075);
  root.add(mag);
  for (let i = 0; i < 4; i++) {
    const seg = add(new THREE.BoxGeometry(0.026, 0.05, 0.062 - i * 0.002), poly, 0, -0.025 - i * 0.046, i * i * 0.004, mag);
    seg.rotation.x = -0.06 * i;
  }
  for (let i = 0; i < 7; i++) add(new THREE.BoxGeometry(0.028, 0.004, 0.05), darker, 0, -0.02 - i * 0.022, 0.006 + i * 0.0035, mag);
  add(new THREE.BoxGeometry(0.03, 0.012, 0.072), poly, 0, -0.2, 0.04, mag).rotation.x = -0.2;

  /* ---- guardamonte, gatillo y empuñadura ---- */
  add(new THREE.BoxGeometry(0.012, 0.006, 0.07), poly, 0, -0.066, 0.005);
  add(new THREE.BoxGeometry(0.012, 0.022, 0.006), poly, 0, -0.056, 0.038);
  const trig = add(new THREE.BoxGeometry(0.006, 0.026, 0.006), metal, 0, -0.04, 0.012);
  trig.rotation.x = 0.35;
  const grip = add(new RoundedBoxGeometry(0.034, 0.115, 0.044, 3, 0.01), poly, 0, -0.085, -0.055);
  grip.rotation.x = 0.36;
  for (let i = 0; i < 3; i++) add(new THREE.BoxGeometry(0.036, 0.004, 0.012), darker, 0, 0.02 - i * 0.025, 0.02, grip);

  /* ---- culata telescópica ---- */
  add(cylZ(0.016, 0.016, 0.22, 16), metal, 0, 0.035, -0.235);
  for (let i = 0; i < 6; i++) add(cylZ(0.0175, 0.0175, 0.004, 16), darker, 0, 0.035, -0.17 - i * 0.02);
  add(
    sideShape([[-0.235, 0.064], [-0.375, 0.064], [-0.375, -0.064], [-0.355, -0.068], [-0.245, 0.0], [-0.235, 0.012]], 0.04),
    poly, 0, 0, 0
  );
  add(new THREE.BoxGeometry(0.045, 0.138, 0.016), rubber, 0, -0.002, -0.383);
  add(new THREE.BoxGeometry(0.008, 0.012, 0.03), metal, 0, -0.03, -0.27); // palanca de ajuste

  /* ---- manguera remote (malla trenzada) ---- */
  const hose = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.13, -0.085),
    new THREE.Vector3(0, -0.17, -0.1),
    new THREE.Vector3(0.012, -0.2, -0.16),
    new THREE.Vector3(0.03, -0.22, -0.27),
    new THREE.Vector3(0.05, -0.3, -0.4),
  ]);
  add(new THREE.TubeGeometry(hose, 28, 0.0055, 8), steel, 0, 0, 0);
  add(cylZ(0.009, 0.009, 0.022, 12), metal, 0, -0.13, -0.085).rotation.x = Math.PI / 2 + 0.6;

  if (hopper) root.add(buildHopper({ detail: hopperDetail }));

  root.traverse((o) => o.isMesh && (o.castShadow = true));
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.032, 0.56);
  root.add(muzzle);
  return { root, muzzle };
}

/* ==========================================================================
   Modelo 3D real de la marcadora (GLB generado a partir de foto)
   El archivo trae el cañón hacia +X; se normaliza a los ejes de buildMarker:
   cañón hacia +Z, origen sobre el gatillo y eje del cañón a y = 0.032.
   ========================================================================== */
const MARKER_GLB = 'models/bravoone.glb';
const MARKER_LENGTH = 0.9; // longitud total deseada (m)
let markerTemplatePromise = null;

export function loadMarkerTemplate() {
  if (!markerTemplatePromise) {
    markerTemplatePromise = new GLTFLoader().loadAsync(MARKER_GLB).then(async (gltf) => {
      const model = gltf.scene;
      // El exportador incluye 4 luces direccionales (intensidad 10) para su visor: quitarlas,
      // si no, cada copia de la marcadora sobreilumina toda la escena.
      const lights = [];
      model.traverse((o) => o.isLight && lights.push(o));
      lights.forEach((l) => l.removeFromParent());
      const meshes = [];
      model.traverse((o) => o.isMesh && meshes.push(o));
      meshes.forEach(rebuildMarkerMesh);
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      const scale = MARKER_LENGTH / size.x;
      const triggerX = box.min.x + size.x * 0.35; // posición del gatillo a lo largo del arma
      const boreY = box.min.y + size.y * 0.69; // altura del eje del cañón
      model.position.set(-triggerX, -boreY, -(box.min.z + box.max.z) / 2);
      const inner = new THREE.Group();
      inner.add(model);
      inner.scale.setScalar(scale);
      inner.rotation.y = -Math.PI / 2; // +X del archivo → +Z (hacia delante)
      inner.position.y = 0.032;
      // conjunto final: modelo + placas laterales proyectadas sobre su superficie
      const holder = new THREE.Group();
      holder.add(inner);
      holder.updateMatrixWorld(true);
      try {
        holder.add(await buildBadges(meshes[0]));
      } catch (e) {
        console.warn('No se pudieron crear las placas de la marcadora', e);
      }
      return { inner: holder, muzzleZ: (box.max.x - triggerX) * scale };
    });
  }
  return markerTemplatePromise;
}

/* ---------- Placas laterales con la marca (en lugar de las del fabricante) ---------- */
function drawPlate() {
  const [c, g] = makeCanvas(512, 112);
  const r = 20;
  const rr = (x, y, w, h, rad) => {
    g.beginPath();
    g.roundRect(x, y, w, h, rad);
  };
  const silver = g.createLinearGradient(0, 0, 0, 112);
  silver.addColorStop(0, '#f1f3f5'); silver.addColorStop(0.5, '#9aa1a8'); silver.addColorStop(1, '#e3e6e9');
  rr(2, 2, 508, 108, r); g.fillStyle = silver; g.fill();
  const dark = g.createLinearGradient(0, 0, 0, 112);
  dark.addColorStop(0, '#2b2c2e'); dark.addColorStop(1, '#121314');
  rr(12, 12, 488, 88, r - 8); g.fillStyle = dark; g.fill();
  g.font = '74px "Germania One", Impact, serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = 'rgba(0,0,0,.6)';
  g.fillText('VIKINGO', 258, 62);
  g.fillStyle = silver;
  g.fillText('VIKINGO', 256, 59);
  return c;
}
function drawBadge(logo) {
  const [c, g] = makeCanvas(256, 320);
  const silver = g.createLinearGradient(0, 0, 256, 320);
  silver.addColorStop(0, '#f1f3f5'); silver.addColorStop(0.5, '#8d949b'); silver.addColorStop(1, '#e3e6e9');
  g.beginPath(); g.roundRect(2, 2, 252, 316, 18); g.fillStyle = silver; g.fill();
  g.beginPath(); g.roundRect(14, 14, 228, 292, 10); g.fillStyle = '#0d0e10'; g.fill();
  if (logo && logo.width) {
    const box = 210, ar = logo.width / logo.height;
    const w = ar >= 1 ? box : box * ar, h = ar >= 1 ? box / ar : box;
    g.drawImage(logo, 128 - w / 2, 160 - h / 2, w, h);
  }
  return c;
}
async function buildBadges(bodyMesh) {
  const group = new THREE.Group();
  try {
    await Promise.race([document.fonts.load('74px "Germania One"'), new Promise((r) => setTimeout(r, 1500))]);
  } catch { /* sin fuente web */ }
  const logo = await loadImage('img/logo-vikingo.webp');
  const mat = (cnv) => new THREE.MeshStandardMaterial({
    map: canvasTex(cnv, 8), transparent: true, metalness: 0.55, roughness: 0.32, envMapIntensity: 1.4,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, depthWrite: false,
  });
  const plateMat = mat(drawPlate());
  const badgeMat = mat(drawBadge(logo));
  const ray = new THREE.Raycaster();
  const helper = new THREE.Object3D();
  const place = (y, z, side, size, material) => {
    ray.set(new THREE.Vector3(side * 0.25, y, z), new THREE.Vector3(-side, 0, 0));
    const hit = ray.intersectObject(bodyMesh, false)[0];
    if (!hit) return;
    // proyectar casi perpendicular al lateral (la superficie generada por IA es irregular)
    const n = hit.face.normal.clone().transformDirection(bodyMesh.matrixWorld).lerp(new THREE.Vector3(side, 0, 0), 0.7).normalize();
    helper.position.copy(hit.point);
    helper.lookAt(hit.point.clone().add(n));
    const decal = new THREE.Mesh(new DecalGeometry(bodyMesh, hit.point, helper.rotation, size), material);
    decal.renderOrder = 2;
    group.add(decal);
  };
  for (const side of [1, -1]) {
    place(MARKER_BADGES.plate.y, MARKER_BADGES.plate.z, side, new THREE.Vector3(0.078, 0.017, 0.05), plateMat);
    place(MARKER_BADGES.badge.y, MARKER_BADGES.badge.z, side, new THREE.Vector3(0.026, 0.0325, 0.05), badgeMat);
  }
  return group;
}
// posición de las placas en el espacio de la marcadora (z = hacia el cañón desde el gatillo, y = altura)
const MARKER_BADGES = { plate: { y: 0.058, z: 0.035 }, badge: { y: 0.004, z: 0.045 } };

/** Zonas (coordenadas crudas del archivo, vista lateral) que en la marcadora real están huecas */
const MARKER_HOLES = [
  // abertura del asa de transporte: entre el receptor y el borde inferior del asa (inclinado hacia delante)
  (x, y) => x > -0.183 && x < -0.03 && y > 0.1225 && y < 0.183 - 0.13 * (x + 0.19) - 0.03,
  // interior del guardamonte (deja ver el gatillo)
  (x, y) => x > -0.174 && x < -0.116 && y > -0.016 && y < 0.0135,
];

/** Mapa de normales de grano fino (pintura en polvo), repetido sobre el atlas UV */
let _powderNormal = null;
function powderCoatNormal() {
  if (_powderNormal) return _powderNormal;
  const S = 256;
  const [c, g] = makeCanvas(S, S);
  const img = g.createImageData(S, S);
  const h = new Float32Array(S * S).map(() => Math.random());
  // suavizado ligero para que el grano no sea ruido puro
  const hs = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let s = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += h[((y + dy + S) % S) * S + ((x + dx + S) % S)];
    hs[y * S + x] = s / 9;
  }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = hs[y * S + ((x + 1) % S)] - hs[y * S + ((x - 1 + S) % S)];
    const dy = hs[((y + 1) % S) * S + x] - hs[((y - 1 + S) % S) * S + x];
    const k = (y * S + x) * 4;
    img.data[k] = 128 + dx * 400;
    img.data[k + 1] = 128 + dy * 400;
    img.data[k + 2] = 255;
    img.data[k + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  _powderNormal = new THREE.CanvasTexture(c);
  _powderNormal.wrapS = _powderNormal.wrapT = THREE.RepeatWrapping;
  _powderNormal.repeat.set(10, 10);
  return _powderNormal;
}

/** Mapa de normales de malla trenzada (diagonales cruzadas) para la manguera */
let _braidNormal = null;
function braidNormal() {
  if (_braidNormal) return _braidNormal;
  const S = 64;
  const [c, g] = makeCanvas(S, S);
  const img = g.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const a = Math.sin(((x + y) / S) * Math.PI * 8), b = Math.sin(((x - y) / S) * Math.PI * 8);
    const k = (y * S + x) * 4;
    img.data[k] = 128 + (a + b) * 50;
    img.data[k + 1] = 128 + (a - b) * 50;
    img.data[k + 2] = 255;
    img.data[k + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  _braidNormal = new THREE.CanvasTexture(c);
  _braidNormal.wrapS = _braidNormal.wrapT = THREE.RepeatWrapping;
  _braidNormal.repeat.set(40, 40);
  return _braidNormal;
}

/**
 * Reconstruye la malla generada por IA como modelo propio:
 * - normales recalculadas por ángulo de arista (superficies lisas, aristas nítidas)
 * - textura limpiada: se conserva el relieve oscuro y se eliminan las manchas claras
 *   (restos del fondo blanco de la foto)
 * - la manguera remote (zona clara bajo la empuñadura) se separa con material de acero
 */
function rebuildMarkerMesh(mesh) {
  const src = mesh.material.map && mesh.material.map.image;
  let data = null, W = 0, H = 0;
  if (src) {
    W = src.width; H = src.height;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(src, 0, 0);
    const img = ctx.getImageData(0, 0, W, H);
    data = img.data.slice(); // copia original para clasificar
    // limpieza: los píxeles claros se funden hacia el negro del polímero y se reduce el tinte azulado
    const d = img.data;
    // tono de referencia: gris carbón (foto Bravo One), no negro puro
    const ref = [40, 42, 45];
    for (let k = 0; k < d.length; k += 4) {
      const L = (0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2]) / 255;
      const t = Math.min(1, Math.max(0, (L - 0.16) / 0.14));
      const w = t * t * (3 - 2 * t);
      const g = 0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2];
      for (let ch = 0; ch < 3; ch++) {
        const desat = d[k + ch] * 0.3 + g * 0.7;
        // aclarar el relieve oscuro hacia el carbón, conservando su contraste
        const lifted = Math.min(255, desat * 1.3 + 8);
        d[k + ch] = lifted * (1 - w) + ref[ch] * w;
      }
    }
    ctx.putImageData(img, 0, 0);
    var cleanTex = new THREE.CanvasTexture(c);
    cleanTex.flipY = false; // convención glTF
    cleanTex.colorSpace = THREE.SRGBColorSpace;
    cleanTex.anisotropy = 4;
  }
  const lum = (u, v) => {
    if (!data) return 0;
    const x = Math.min(W - 1, Math.max(0, Math.floor(u * W)));
    const y = Math.min(H - 1, Math.max(0, Math.floor(v * H)));
    const k = (y * W + x) * 4;
    return (0.2126 * data[k] + 0.7152 * data[k + 1] + 0.0722 * data[k + 2]) / 255;
  };

  // separar triángulos: cuerpo / manguera
  const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
  const pos = geo.attributes.position, uv = geo.attributes.uv;
  const body = { p: [], u: [] }, hose = { p: [], u: [] };
  for (let t = 0; t < pos.count; t += 3) {
    let L = 0, cx = 0, cy = 0, uu = 0, vv = 0;
    for (let k = 0; k < 3; k++) {
      const i = t + k;
      L += lum(uv.getX(i), uv.getY(i));
      uu += uv.getX(i); vv += uv.getY(i);
      cx += pos.getX(i); cy += pos.getY(i);
    }
    L = (L + lum(uu / 3, vv / 3)) / 4;
    cx /= 3; cy /= 3;
    // huecos que la IA rellenó (asa de transporte y guardamonte): se eliminan esos triángulos
    if (MARKER_HOLES.some((h) => h(cx, cy))) continue;
    // zona de la manguera: por debajo del gatillo y por detrás del cargador (coordenadas del archivo)
    const isHose = L > 0.26 && cy < -0.085 && cx > -0.32 && cx < -0.03;
    const dst = isHose ? hose : body;
    for (let k = 0; k < 3; k++) {
      const i = t + k;
      dst.p.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      dst.u.push(uv.getX(i), uv.getY(i));
    }
  }
  const build = (part) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(part.p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(part.u, 2));
    return toCreasedNormals(g, THREE.MathUtils.degToRad(32));
  };

  mesh.geometry = build(body);
  mesh.material = new THREE.MeshStandardMaterial({
    map: cleanTex || null,
    color: cleanTex ? 0xffffff : 0x2a2c2f,
    roughness: 0.5,
    metalness: 0.32,
    envMapIntensity: 1.25,
    // acabado texturizado tipo pintura en polvo (grano fino)
    normalMap: powderCoatNormal(),
    normalScale: new THREE.Vector2(0.15, 0.15),
    // al abrir los huecos, el interior de la carcasa queda a la vista por los bordes
    side: THREE.DoubleSide,
  });
  mesh.castShadow = true;

  // gatillo curvo dentro del guardamonte (coordenadas crudas del archivo: cañón hacia +X)
  const trigger = new THREE.Mesh(
    new THREE.TorusGeometry(0.018, 0.0032, 8, 14, 1.35),
    new THREE.MeshStandardMaterial({ color: 0x2b2d30, roughness: 0.35, metalness: 0.7 })
  );
  trigger.rotation.z = Math.PI - 0.675; // arco "(" con la punta inferior hacia delante
  trigger.position.set(-0.124, -0.001, 0);
  const tg = new THREE.Group();
  tg.add(trigger);
  tg.position.copy(mesh.position);
  tg.quaternion.copy(mesh.quaternion);
  tg.scale.copy(mesh.scale);
  mesh.parent.add(tg);
  if (hose.p.length) {
    const h = new THREE.Mesh(build(hose), new THREE.MeshStandardMaterial({
      color: 0xd2d7dc, roughness: 0.3, metalness: 1, envMapIntensity: 1.6,
      normalMap: braidNormal(), normalScale: new THREE.Vector2(0.6, 0.6),
    }));
    h.position.copy(mesh.position);
    h.quaternion.copy(mesh.quaternion);
    h.scale.copy(mesh.scale);
    h.castShadow = true;
    mesh.parent.add(h);
  }
}

/** Crea una marcadora a partir del modelo GLB (con o sin loader) */
function markerFromTemplate(tpl, { hopper = true, hopperDetail = 1 } = {}) {
  const root = new THREE.Group();
  root.add(tpl.inner.clone());
  if (hopper) root.add(buildHopper({ detail: hopperDetail }));
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.032, tpl.muzzleZ + 0.005);
  root.add(muzzle);
  return { root, muzzle };
}

/* ==========================================================================
   Marcadora de primera persona: rifle «Low Poly Colt M4A1» de puresaltt (CC BY 4.0,
   crédito en legal.js; el mismo que lleva el jugador) con la tolva de siempre y la
   manguera remote trenzada debajo de la empuñadura. Mismos ejes que buildMarker.
   ========================================================================== */
const RIFLE_GLB = 'models/rifle_m4.glb';
// tolva de la marcadora de primera persona: la de «Paintball Marker Spyder MR 100» de olgasardykova (CC BY 4.0, crédito
// en legal.js), separada del modelo y con sus texturas horneadas a 1024 px (tools/marcadora/tolva_exportar.py)
const HOPPER_GLB = 'models/tolva.glb';
// en el archivo (m; cañón hacia +X con la boca en x = 0, arriba +Y): base del cuello de la tolva,
// en el mismo lugar que en el jugador (adelante de la manija y metido 4 cm en el cajón)
const RIFLE_HOPPER = { x: -0.4, y: -0.009 };
const RIFLE_HOPPER_SIDE = -0.068; // corrimiento de la tolva hacia la derecha (en los ejes de la marcadora, +X = izquierda)
// la manguera remote va de la garrafa (debajo de la empuñadura) al cargador
const RIFLE_HOSE_END = { x: -0.483, y: -0.1 }; // borde de atrás del cargador (pedido del usuario: pegado al cargador)
// tonos del jugador (lineales); las piezas se juntan en metal y plástico con color por vértice
const RIFLE_TONE = { Black_Metal: 0.05, Grey_Metal: 0.07, Black_Plastic: 0.035, Grey_Plastic: 0.022 };
// manos con guantes que agarran el rifle: las del «M4 - FPS Weapon Animations Pack (v.1)» de BarcodeGames (CC BY 4.0,
// crédito en legal.js), congeladas en la pose de arma lista y llevadas a los ejes del archivo del rifle con
// tools/manos/extraer_manos.py
const HANDS_GLB = 'models/manos/manos.glb';
// con la luz del escenario (sol + relleno de la marcadora) la piel y el guante salían lavados: se oscurecen un poco
const HANDS_TONE = { piel: 0.5, guante: 0.8 };
// con esas manos el rifle quedaba chico: se agranda (con tolva y manguera) alrededor del gatillo; las manos no cambian de
// tamaño y extraer_manos.py ya las corrió para que sigan agarrando la empuñadura y el guardamanos (ESCALA_ARMA = 1.15)
const RIFLE_GROW = 1.15;
const RIFLE_TRIGGER = { x: -0.5222, y: -0.0628 }; // gatillo en el archivo del rifle
// logo de Vikingo Paintball pegado al costado del receptor, arriba del gatillo: ahí el costado es plano (7,5 × 4,5 cm);
// en el bloque del cargador una nervadura lo cortaba (centro en el archivo del rifle, m)
const RIFLE_LOGO = { src: 'img/logo-vikingo.webp', x: -0.531, y: -0.021, size: 0.045 };
let rifleTemplatePromise = null;

// los brazos del archivo son finitos al lado de los de tu soldado en la vista desde atrás: la piel se infla hacia afuera
// (m); cerca del guante no cambia (la muñeca y los dedos que asoman del guante sin dedos) y a partir de `full` del todo
const ARM_GROW = { by: 0.013, from: 0.035, full: 0.1 };
function thickenArms(skin, glove) {
  const p = skin.attributes.position, nr = skin.attributes.normal, gp = glove.attributes.position;
  // normal promedio por posición: los vértices repetidos en las costuras de la textura se mueven juntos (sin rajas)
  const key = (i) => `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
  const sum = new Map();
  for (let i = 0; i < p.count; i++) {
    const k = key(i), s = sum.get(k) || [0, 0, 0];
    s[0] += nr.getX(i); s[1] += nr.getY(i); s[2] += nr.getZ(i);
    sum.set(k, s);
  }
  const n = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    let d2 = Infinity;
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    for (let j = 0; j < gp.count; j++) {
      const dx = gp.getX(j) - x, dy = gp.getY(j) - y, dz = gp.getZ(j) - z;
      const d = dx * dx + dy * dy + dz * dz;
      if (d < d2) d2 = d;
    }
    const k = THREE.MathUtils.smoothstep(Math.sqrt(d2), ARM_GROW.from, ARM_GROW.full);
    if (!k) continue;
    n.fromArray(sum.get(key(i))).normalize().multiplyScalar(ARM_GROW.by * k);
    p.setXYZ(i, x + n.x, y + n.y, z + n.z);
  }
  p.needsUpdate = true;
  skin.computeBoundingSphere();
}

function loadHands() {
  return new GLTFLoader().loadAsync(HANDS_GLB).then((gltf) => {
    gltf.scene.updateMatrixWorld(true);
    const parts = [];
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
      for (const t of ['map', 'normalMap']) if (o.material[t]) o.material[t].anisotropy = 4;
      o.material.color.multiplyScalar(HANDS_TONE[o.material.name] ?? 1);
      parts.push({ geo: g, mat: o.material });
    });
    const skin = parts.find((x) => x.mat.name === 'piel'), glove = parts.find((x) => x.mat.name === 'guante');
    if (skin && glove) thickenArms(skin.geo, glove.geo);
    return parts;
  });
}

export function loadRifleTemplate() {
  if (!rifleTemplatePromise) {
    const hands = loadHands().catch((e) => { console.warn('Manos no disponibles', e); return null; });
    const logo = new THREE.TextureLoader().loadAsync(RIFLE_LOGO.src).catch(() => null);
    const hopperModel = new GLTFLoader().loadAsync(HOPPER_GLB).then((g) => {
      g.scene.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.material.envMapIntensity = 1.2; } });
      return g.scene;
    }).catch((e) => { console.warn('Tolva no disponible', e); return null; }); // sin ella, queda la tolva dibujada
    rifleTemplatePromise = Promise.all([new GLTFLoader().loadAsync(RIFLE_GLB), hands, logo, hopperModel]).then(([gltf, handsTpl, logoTex, hopperTpl]) => {
      gltf.scene.updateMatrixWorld(true);
      const metal = [], plastic = [];
      let grip = null;
      gltf.scene.traverse((o) => {
        if (!o.isMesh || !o.geometry.attributes.normal) return; // el archivo trae una pieza suelta sin normales
        const name = o.material.name;
        const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
        g.deleteAttribute('uv');
        const tone = RIFLE_TONE[name] ?? 0.03;
        g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(tone), 3));
        (name.endsWith('Metal') ? metal : plastic).push(g);
        if (name === 'Grey_Plastic') grip = g; // empuñadura
      });
      const all = mergeGeometries([...metal, ...plastic]);
      all.computeBoundingBox();
      const box = all.boundingBox;
      // origen como en la Bravo One (35 % desde la culata) y eje del cañón a y = 0.032
      const ox = box.min.x + (box.max.x - box.min.x) * 0.35;
      const pos = all.attributes.position;
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < pos.count; i++) {
        if (pos.getX(i) > box.max.x - 0.02) { lo = Math.min(lo, pos.getY(i)); hi = Math.max(hi, pos.getY(i)); }
      }
      const oy = (lo + hi) / 2;
      const oz = (box.min.z + box.max.z) / 2;
      // archivo → ejes de la marcadora: +X del archivo pasa a +Z (adelante)
      const toMarker = (x, y, z) => new THREE.Vector3(-(z - oz), y - oy + 0.032, x - ox);
      const fix = (g) => g.translate(-ox, -oy, -oz).rotateY(-Math.PI / 2).translate(0, 0.032, 0);
      // base de la empuñadura, de donde sale la manguera
      const gp = grip.attributes.position;
      let gy = Infinity;
      for (let i = 0; i < gp.count; i++) gy = Math.min(gy, gp.getY(i));
      const foot = new THREE.Vector3();
      let n = 0;
      for (let i = 0; i < gp.count; i++) {
        if (gp.getY(i) < gy + 0.012) { foot.add(new THREE.Vector3(gp.getX(i), gp.getY(i), gp.getZ(i))); n++; }
      }
      foot.divideScalar(n);
      if (handsTpl) for (const p of handsTpl) fix(p.geo);
      const metalGeo = fix(mergeGeometries(metal));
      const plasticGeo = fix(mergeGeometries(plastic));
      // calcomanía del logo pegada al costado izquierdo del receptor (el que se ve en primera persona): se proyecta
      // sobre el arma entera para que siga sus relieves
      let logoGeo = null;
      if (logoTex) {
        const body = new THREE.Mesh(mergeGeometries([metalGeo, plasticGeo]));
        const at = toMarker(RIFLE_LOGO.x, RIFLE_LOGO.y, 0);
        const hit = new THREE.Raycaster(new THREE.Vector3(0.3, at.y, at.z), new THREE.Vector3(-1, 0, 0)).intersectObject(body, false)[0];
        if (hit) {
          const helper = new THREE.Object3D();
          helper.position.copy(hit.point);
          helper.lookAt(hit.point.clone().add(new THREE.Vector3(1, 0, 0)));
          const decal = new DecalGeometry(body, hit.point, helper.rotation, new THREE.Vector3(RIFLE_LOGO.size, RIFLE_LOGO.size, 0.04));
          // solo las caras que miran hacia afuera de ese costado (la caja de proyección alcanza el interior del arma)
          const p = decal.attributes.position, n = decal.attributes.normal, u = decal.attributes.uv;
          const keep = { p: [], n: [], u: [] };
          for (let i = 0; i < p.count; i += 3) {
            if (n.getX(i) + n.getX(i + 1) + n.getX(i + 2) < 0.6) continue;
            for (let k = i; k < i + 3; k++) {
              keep.p.push(p.getX(k), p.getY(k), p.getZ(k));
              keep.n.push(n.getX(k), n.getY(k), n.getZ(k));
              keep.u.push(u.getX(k), u.getY(k));
            }
          }
          decal.dispose();
          logoGeo = new THREE.BufferGeometry();
          logoGeo.setAttribute('position', new THREE.Float32BufferAttribute(keep.p, 3));
          logoGeo.setAttribute('normal', new THREE.Float32BufferAttribute(keep.n, 3));
          logoGeo.setAttribute('uv', new THREE.Float32BufferAttribute(keep.u, 2));
        }
        body.geometry.dispose();
        logoTex.colorSpace = THREE.SRGBColorSpace;
        logoTex.anisotropy = 8;
      }
      return {
        hands: handsTpl,
        trigger: toMarker(RIFLE_TRIGGER.x, RIFLE_TRIGGER.y, 0),
        metal: metalGeo,
        plastic: plasticGeo,
        logo: logoGeo,
        hopper: toMarker(RIFLE_HOPPER.x, RIFLE_HOPPER.y, 0),
        hopperModel: hopperTpl,
        // la manguera sale del regulador de la garrafa, pegado debajo de la base de la empuñadura (primer punto), cuelga
        // un poco y sube hasta el borde de atrás del cargador
        hose: (() => {
          const v = [foot.x + 0.006, gy - 0.002], e = [RIFLE_HOSE_END.x, RIFLE_HOSE_END.y];
          return [
            v,
            [v[0] + 0.016, v[1] - 0.007],
            [v[0] + 0.045, v[1] - 0.01],
            [e[0] - 0.018, e[1] - 0.012],
            e,
          ].map(([x, y]) => toMarker(x, y, foot.z));
        })(),
        muzzleZ: box.max.x - ox,
        mats: {
          // negro intenso con brillo metálico: casi sin color propio (no se ve gris a la sombra) y reflejos del sol y del cielo
          // nombres: avatar.js los busca para pintar el arma con los colores del perfil del jugador
          metal: new THREE.MeshStandardMaterial({ name: 'armaMetal', vertexColors: true, roughness: 0.28, metalness: 1, envMapIntensity: 1.6 }),
          plastic: new THREE.MeshStandardMaterial({ name: 'armaPlastico', vertexColors: true, roughness: 0.36, metalness: 0.85, envMapIntensity: 1.4 }),
          logo: logoTex && new THREE.MeshStandardMaterial({
            map: logoTex, transparent: true, roughness: 0.45, metalness: 0.15,
            polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, depthWrite: false,
          }),
        },
      };
    });
  }
  return rifleTemplatePromise;
}

/** Garrafa de aire comprimido pegada debajo de la empuñadura, acostada hacia atrás (como en las marcadoras con la
 *  garrafa abajo): cilindro negro brillante con las puntas redondeadas y, adelante, el regulador donde entra la manguera.
 *  front: punto (ejes de la marcadora) donde la manguera entra al regulador. */
const TANK = { r: 0.034, len: 0.13, reg: 0.03 };
let tankGeo = null;
function buildTank(front, regMat) {
  tankGeo ??= {
    body: new THREE.CapsuleGeometry(TANK.r, TANK.len, 12, 32).rotateX(Math.PI / 2),
    reg: new THREE.CylinderGeometry(0.0125, 0.0145, TANK.reg, 20).rotateX(Math.PI / 2),
    ring: new THREE.CylinderGeometry(0.017, 0.017, 0.006, 24).rotateX(Math.PI / 2),
  };
  const g = new THREE.Group();
  g.position.copy(front);
  const reg = new THREE.Mesh(tankGeo.reg, regMat);
  reg.position.z = -TANK.reg / 2;
  const ring = new THREE.Mesh(tankGeo.ring, regMat);
  ring.position.z = -TANK.reg + 0.003;
  const body = new THREE.Mesh(tankGeo.body, new THREE.MeshStandardMaterial({
    color: 0x0b0b0c, roughness: 0.2, metalness: 0.55, envMapIntensity: 1.6,
  }));
  body.position.z = -TANK.reg - TANK.r - TANK.len / 2 + 0.004;
  g.add(reg, ring, body);
  return g;
}

/** Rifle de primera persona con tolva y manguera remote, agarrado por las manos */
export function rifleFromTemplate(tpl) {
  const root = new THREE.Group();
  // el arma va en su propio grupo, agrandado alrededor del gatillo (las manos quedan en root, de su tamaño)
  const gun = new THREE.Group();
  gun.scale.setScalar(RIFLE_GROW);
  gun.position.copy(tpl.trigger).multiplyScalar(1 - RIFLE_GROW);
  root.add(gun);
  gun.add(new THREE.Mesh(tpl.metal, tpl.mats.metal), new THREE.Mesh(tpl.plastic, tpl.mats.plastic));
  // tolva: buildHopper pone la base del cuello en (0, HOPPER_BASE.y, HOPPER_BASE.z). Va corrida a la derecha del
  // tirador sobre un codo, para que se vean el alza y el guión del rifle
  const hopper = buildHopper({ side: RIFLE_HOPPER_SIDE, model: tpl.hopperModel });
  hopper.position.set(0, tpl.hopper.y - 0.065, tpl.hopper.z);
  gun.add(hopper);
  // manguera remote de malla trenzada, con un racor en cada punta
  const curve = new THREE.CatmullRomCurve3(tpl.hose);
  const hose = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.0055, 8), new THREE.MeshStandardMaterial({
    color: 0xd2d7dc, roughness: 0.3, metalness: 1, envMapIntensity: 1.6,
    normalMap: braidNormal(), normalScale: new THREE.Vector2(0.6, 0.6),
  }));
  const fitGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.02, 12);
  const fitMat = new THREE.MeshStandardMaterial({ color: 0x232427, roughness: 0.36, metalness: 0.65 });
  gun.add(hose);
  // racor del guardamonte (adelante); atrás la manguera entra al regulador de la garrafa
  const fit = new THREE.Mesh(fitGeo, fitMat);
  fit.position.copy(curve.getPointAt(1));
  fit.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), curve.getTangentAt(1));
  gun.add(fit);
  gun.add(buildTank(tpl.hose[0], fitMat));
  for (const p of tpl.hands || []) root.add(new THREE.Mesh(p.geo, p.mat));
  root.traverse((o) => o.isMesh && (o.castShadow = true));
  if (tpl.logo) {
    const logo = new THREE.Mesh(tpl.logo, tpl.mats.logo);
    logo.renderOrder = 2;
    gun.add(logo);
  }
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.032, tpl.muzzleZ + 0.005);
  gun.add(muzzle);
  return { root, muzzle };
}

/* ==========================================================================
   Estaciones: cada sección es un lugar del escenario al que viaja la cámara
   ========================================================================== */
export const STATIONS = {
  reservas: { cam: [-13.2, 2.5, -5.2], look: [-22, 1.7, -13.8], prop: [-22, -13.8], rot: 0.83 },
  juegos: { cam: [0, 11.5, -12.5], look: [0, 0, -25.5] },
  tienda: { cam: [13.4, 2.3, -4.6], look: [21, 1.5, -11.8], prop: [21, -11.8], rot: -0.84 },
  ranking: { cam: [0, 2.9, -35.5], look: [0, 2, -45.5], prop: [0, -45.5], rot: 0 },
};
// zonas que deben quedar libres de árboles y neumáticos (x, z, radio)
const CLEAR_ZONES = [
  [-22, -13.8, 7.5], [-17.6, -9.5, 3.2], [-13.2, -5.2, 2.5],
  [21, -11.8, 6.5], [17.2, -8.2, 3], [13.4, -4.6, 2.5],
  [0, -45.5, 10], [0, -40, 4], [0, -35.5, 2.5],
];
const inClearZone = (x, z, pad = 0) => CLEAR_ZONES.some(([cx, cz, r]) => Math.hypot(x - cx, z - cz) < r + pad);
// árboles alrededor del campo (modelo de 19,7 m de alto y 14 m de copa): cuántos, a qué distancia (en las mismas
// unidades que la elipse del campo, que termina en 27) y de qué tamaño
const TREE_GLB = 'models/arbol/arbol.glb';
// light: aclara el material simple (no recibe la luz ambiente del entorno como el del archivo)
// height: alto del modelo (m, antes de achicarlo); sway: cuánto se mueve la copa con el viento (m)
const TREES = { desktop: 22, mobile: 14, ring: 31, spread: 5, scale: [0.6, 0.85], light: 1.35, height: 19.7, sway: 0.8 };
// cerco de pasto alto en el borde del campo (justo afuera de donde se puede caminar): en filas (cuántas en PC y en
// celular), una mata cada `gap` metros; deja abierta la entrada al Ranking
// fuerza de los reflejos y de la luz ambiente que da el cielo (ver «Reflejos y luz ambiente» en createScene)
const ENV_INTENSITY = 1;
const HEDGE_TEX = 'models/pasto/pasto.webp';
// césped del suelo: foto de Vecteezy hecha mosaico (crédito en legal.js); cada repetición cubre GROUND_TILE metros
const GROUND_TEX = 'models/pasto/suelo.webp';
const GROUND_TEX_MOBILE = 'models/pasto/suelo_movil.webp';
const GROUND_TILE = 1.25;
// aspect: alto/ancho de la imagen; size: ancho de cada mata en metros (el alto sale de la imagen: unos 2/3)
const HEDGE = { ring: 26, rowGap: 0.8, rows: { desktop: 2, mobile: 1 }, gap: { desktop: 1.2, mobile: 1.4 }, aspect: 0.673,
  size: [2.3, 2.9], stretch: 1.6, tint: [0.62, 0.74, 0.45] }; // stretch: cuánto se estiran las matas hacia arriba

/** Altura del terreno: campo llano, ondulación suave fuera del campo y una ladera boscosa
 *  detrás del fuerte (así el suelo del bosque asoma por encima de la empalizada).
 *  El centro (podio del Ranking) queda llano. */
const HILL = 7;
function terrainHeight(x, z) {
  const grass = clamp((Math.hypot(x / 1.3, z + 16) - 26) / 14, 0, 1);
  const wave = grass * (Math.sin(x * 0.05) + Math.cos(z * 0.04)) * 0.9;
  let k = clamp((Math.abs(x) - 9) / 7, 0, 1);
  k = k * k * (3 - 2 * k); // 0 en el centro, 1 a los lados
  const z0 = -57 + 19 * k; // la ladera empieza en z=-57 en el centro y en z=-38 a los lados
  let t = clamp((z0 - z) / (14 + 10 * (1 - k)), 0, 1); // más pronunciada a los lados
  t = t * t * (3 - 2 * t);
  return wave + HILL * t;
}

/** Follaje de láminas con las dos caras visibles (hojas de los árboles): three.js da vuelta la
 *  normal en el revés de cada lámina y esa cara queda iluminada como desde abajo (casi negra). Se deja la normal
 *  que trae el modelo (hacia arriba y afuera de la copa), igual de los dos lados. */
function foliageNormals(shader) {
  cloudUniforms(shader); // (el onBeforeCompile propio tapa el que agrega la sombra de las nubes)
  shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>',
    '#include <normal_fragment_begin>\n#ifdef DOUBLE_SIDED\n\tnormal *= faceDirection;\n#endif');
}

/** Viento compartido por el pasto, los yuyos y los árboles (solo en el vertex shader: casi no cuesta nada).
 *  windGust(p): fuerza del viento en un punto del suelo. Ráfagas que cruzan el escenario en la dirección del viento,
 *  con una intensidad que sube y baja sin ritmo fijo (sumas de ondas lentas de períodos distintos).
 *  windToLocal(w): pasa un desplazamiento del mundo (m) al espacio de cada instancia (InstancedMesh con giro y escala). */
const WIND_GLSL = `
  uniform float uTime;
  uniform float uWind;
  const vec3 WIND_DIR = vec3( 0.85, 0.0, 0.5 ); // igual que el avance de las nubes
  float windGust( vec2 p ) {
    float wave = 0.5 + 0.5 * sin( uTime * 0.55 + p.x * 0.045 - p.y * 0.035 );
    float swell = 0.55 + 0.25 * sin( uTime * 0.173 + p.x * 0.011 ) + 0.2 * sin( uTime * 0.071 - p.y * 0.017 + 1.3 );
    return 0.12 + wave * swell * 1.3;
  }
  vec3 windToLocal( vec3 w ) {
    vec3 c0 = instanceMatrix[0].xyz, c1 = instanceMatrix[1].xyz, c2 = instanceMatrix[2].xyz;
    return vec3( dot( c0, w ) / dot( c0, c0 ), dot( c1, w ) / dot( c1, c1 ), dot( c2, w ) / dot( c2, c2 ) );
  }
`;

function canvasTex(c, aniso = 4) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  return t;
}

/** Tela animada (bandera sujeta por la izquierda o estandarte colgado por arriba) */
function makeCloth(w, h, tex, mode) {
  const geo = new THREE.PlaneGeometry(w, h, 18, 12);
  const base = geo.attributes.position.array.slice();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.9 }));
  mesh.castShadow = true;
  const phase = R(0, 6);
  return {
    mesh,
    update(t) {
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = base[i * 3], y = base[i * 3 + 1];
        let z;
        if (mode === 'flag') {
          const k = (x + w / 2) / w;
          z = (Math.sin(x * 2.4 - t * 4.2 + phase) * 0.2 + Math.sin(y * 1.8 + t * 2.3) * 0.05) * k;
        } else {
          const k = (h / 2 - y) / h;
          z = (Math.sin(y * 1.5 - t * 1.8 + phase) * 0.14 + Math.sin(x * 2 + t * 1.3) * 0.05) * k;
        }
        p.setZ(i, z);
      }
      p.needsUpdate = true;
      geo.computeVertexNormals();
    },
  };
}

function flagCanvas(color, dark) {
  const [c, g] = makeCanvas(256, 160);
  g.fillStyle = color;
  g.fillRect(0, 0, 256, 160);
  g.fillStyle = dark;
  g.fillRect(0, 0, 256, 14);
  g.fillRect(0, 146, 256, 14);
  g.strokeStyle = '#f3e6c8';
  g.lineWidth = 10;
  g.beginPath();
  g.arc(128, 80, 38, 0, Math.PI * 2);
  g.moveTo(98, 50); g.lineTo(158, 110);
  g.moveTo(158, 50); g.lineTo(98, 110);
  g.stroke();
  return c;
}

function stoneMaterial() {
  const [c, g] = makeCanvas(256, 256);
  g.fillStyle = '#8b877f';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 3000; i++) {
    g.fillStyle = `hsla(40, ${R(0, 10)}%, ${R(35, 70)}%, ${R(0.15, 0.5)})`;
    g.fillRect(R(0, 256), R(0, 256), R(1, 4), R(1, 4));
  }
  const t = canvasTex(c);
  return new THREE.MeshStandardMaterial({ map: t, roughness: 0.95 });
}

function numeralMaterial(n, color) {
  const [c, g] = makeCanvas(256, 256);
  g.drawImage(stoneMaterial().map.image, 0, 0);
  g.font = '190px "Germania One", Impact, serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = 'rgba(0,0,0,.45)';
  g.fillText(n, 134, 146);
  g.fillStyle = color;
  g.fillText(n, 128, 138);
  return new THREE.MeshStandardMaterial({ map: canvasTex(c), roughness: 0.8, metalness: 0.1 });
}

function trophy(color) {
  const pts = [[0, 0], [0.2, 0], [0.2, 0.05], [0.07, 0.09], [0.05, 0.26], [0.1, 0.3], [0.22, 0.36], [0.27, 0.54], [0.28, 0.68], [0.25, 0.68], [0.23, 0.55], [0.18, 0.4], [0, 0.36]]
    .map(([x, y]) => new THREE.Vector2(x, y));
  const mat = new THREE.MeshStandardMaterial({ color, metalness: 1, roughness: 0.22 });
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.LatheGeometry(pts, 28), mat));
  for (const s of [-1, 1]) {
    const h = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.018, 8, 16, Math.PI * 1.2), mat);
    h.position.set(s * 0.28, 0.52, 0);
    h.rotation.z = s > 0 ? -Math.PI * 0.6 : Math.PI * 0.4 + Math.PI;
    g.add(h);
  }
  g.traverse((o) => o.isMesh && (o.castShadow = true));
  return g;
}

/* Fuego animado: hoja de fotogramas con transparencia (generada a partir de un GIF de fuego) */
const FIRE = { url: 'img/fuego-sheet.webp', cols: 9, rows: 9, frames: 73, fps: 25 };
let fireImage = null;
const fireSource = new THREE.Source(null);
function fireTexture() {
  // cada antorcha tiene su propia textura (comparte la imagen) para ir en un fotograma distinto
  const tex = new THREE.Texture();
  tex.source = fireSource; // la misma imagen (una sola copia en la placa de video); cada una mueve su recorte
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.repeat.set(1 / FIRE.cols, 1 / FIRE.rows);
  fireWaiting.push(tex);
  if (fireImage) fireImage.then(applyFire);
  return tex;
}
const fireWaiting = [];
function applyFire(img) {
  if (!img) return;
  fireSource.data = img;
  for (const tex of fireWaiting.splice(0)) tex.needsUpdate = true;
}
/** Descarga diferida de la hoja del fuego (788 KB): solo se ve en Ranking */
function loadFire() {
  if (!fireImage) fireImage = loadImage(FIRE.url);
  fireImage.then(applyFire);
}
function setFireFrame(tex, f) {
  const col = f % FIRE.cols, row = Math.floor(f / FIRE.cols);
  tex.offset.set(col / FIRE.cols, 1 - (row + 1) / FIRE.rows);
}

function torch() {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 1.9, 8), new THREE.MeshStandardMaterial({ color: 0x3b2a1b, roughness: 1 }));
  pole.position.y = 0.95;
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.1, 0.2, 12), new THREE.MeshStandardMaterial({ color: 0x2b2b2b, metalness: 0.8, roughness: 0.5 }));
  bowl.position.y = 1.95;
  // llama: sprite siempre de cara a la cámara, con la base apoyada en el cuenco
  const fireTex = fireTexture();
  const flame = new THREE.Sprite(new THREE.SpriteMaterial({ map: fireTex, transparent: true, depthWrite: false, toneMapped: false }));
  flame.center.set(0.5, 0.17); // la base de la llama está al 17 % desde abajo del fotograma
  flame.scale.set(0.95, 1.42, 1);
  flame.position.y = 2.02;
  flame.renderOrder = 3;
  // sin luz propia: toda la luz del escenario viene del sol (la llama ya es luminosa)
  pole.castShadow = true;
  g.add(pole, bowl, flame);
  const phase = R(0, 10);
  setFireFrame(fireTex, Math.floor(phase * 7) % FIRE.frames);
  g.userData = { fireTex, phase };
  return g;
}

function signPosts(parent, x, z, height, span, mat) {
  for (const s of [-1, 1]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, height, 8), mat);
    p.position.set(x + (s * span) / 2, height / 2, z);
    p.castShadow = true;
    parent.add(p);
  }
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, span + 0.3, 8).rotateZ(Math.PI / 2), mat);
  bar.position.set(x, height - 0.1, z);
  parent.add(bar);
}

function buildStations({ scene, woodMat, logMat, solid }) {
  const slots = {}; // grupos donde se colgará el cartel de cada sección
  const rack = []; // marcadoras expuestas en la tienda
  const animated = [];
  const torches = [];
  const add = (parent, geo, mat, x, y, z) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const place = (g, key) => {
    const st = STATIONS[key];
    g.position.set(st.prop[0], 0, st.prop[1]);
    g.rotation.y = st.rot;
    scene.add(g);
    g.traverse((o) => o.isMesh && !o.userData.noHit && solid(o));
  };
  const slot = (parent, key, x, y, z, scale) => {
    const s = new THREE.Group();
    s.position.set(x, y, z);
    s.scale.setScalar(scale);
    parent.add(s);
    slots[key] = s;
  };

  /* Frasco de vidrio lleno de bolitas (ahí se recarga en el juego en equipo): en el mostrador de la Tienda y en la mesa
     de la cabaña. Las bolitas son una sola malla, cada una con su color, apiladas en capas dentro del frasco; las formas,
     los materiales y la etiqueta se hacen una vez y los comparten los dos frascos. (x, z): centro; top: altura de la base */
  let jarRes = null;
  const ballJar = (g, x, top, z) => {
    const JAR_R = 0.2, JAR_H = 0.46;
    if (!jarRes) {
      let seed = 7;
      const jr = () => ((seed = (seed * 16807) % 2147483647) / 2147483647); // azar propio: no mueve el resto del escenario
      const spots = [];
      for (let layer = 0; layer < 6; layer++) {
        const y = 0.036 + layer * 0.06;
        const shift = (layer % 2) * 0.034;
        for (let gx = -3; gx <= 3; gx++) for (let gz = -3; gz <= 3; gz++) {
          const bx = gx * 0.068 + shift, bz = gz * 0.068 + shift * 0.5;
          if (Math.hypot(bx, bz) < JAR_R - 0.045) spots.push([bx + (jr() - 0.5) * 0.01, y + (jr() - 0.5) * 0.01, bz + (jr() - 0.5) * 0.01, PAINT_COLORS[Math.floor(jr() * PAINT_COLORS.length)]]);
        }
      }
      const [lc, lg] = makeCanvas(256, 96);
      lg.fillStyle = '#f3e6c8';
      lg.fillRect(0, 0, 256, 96);
      lg.strokeStyle = '#a3261a';
      lg.lineWidth = 6;
      lg.strokeRect(6, 6, 244, 84);
      lg.fillStyle = '#1a120b';
      lg.font = 'bold 52px Impact, Arial Black, sans-serif';
      lg.textAlign = 'center';
      lg.textBaseline = 'middle';
      lg.fillText('BOLITAS', 128, 52);
      jarRes = {
        spots,
        ballGeo: new THREE.SphereGeometry(0.034, 7, 5),
        ballMat: new THREE.MeshLambertMaterial(),
        // vidrio: se ve el contenido con un brillo suave (sin escribir profundidad, para que no tape las bolitas)
        glass: new THREE.MeshStandardMaterial({ color: 0xe6f6ff, roughness: 0.08, metalness: 0, transparent: true, opacity: 0.2, depthWrite: false }),
        side: new THREE.CylinderGeometry(JAR_R, JAR_R * 0.96, JAR_H, 28, 1, true),
        bottom: new THREE.CylinderGeometry(JAR_R * 0.96, JAR_R * 0.96, 0.012, 28),
        rim: new THREE.TorusGeometry(JAR_R * 0.99, 0.012, 6, 28).rotateX(Math.PI / 2),
        lid: new THREE.CylinderGeometry(JAR_R * 1.04, JAR_R * 1.04, 0.07, 28),
        lidMat: new THREE.MeshStandardMaterial({ color: 0xc4231a, roughness: 0.45, metalness: 0.3 }),
        label: new THREE.CylinderGeometry(JAR_R + 0.004, JAR_R + 0.004, 0.11, 20, 1, true, -0.75, 1.5),
        labelMat: new THREE.MeshLambertMaterial({ map: canvasTex(lc) }),
      };
    }
    const R = jarRes;
    const balls = new THREE.InstancedMesh(R.ballGeo, R.ballMat, R.spots.length);
    const mtx = new THREE.Matrix4(), ballCol = new THREE.Color();
    R.spots.forEach(([bx, by, bz, col], k) => {
      balls.setMatrixAt(k, mtx.makeTranslation(x + bx, top + by, z + bz));
      balls.setColorAt(k, ballCol.set(col));
    });
    g.add(balls);
    const jar = add(g, R.side, R.glass, x, top + JAR_H / 2, z);
    jar.userData.noHit = true;
    jar.renderOrder = 2;
    add(g, R.bottom, R.glass, x, top + 0.006, z).renderOrder = 2;
    // boca, tapa roja y etiqueta «BOLITAS»
    add(g, R.rim, R.glass, x, top + JAR_H, z).renderOrder = 2;
    add(g, R.lid, R.lidMat, x, top + JAR_H + 0.04, z);
    add(g, R.label, R.labelMat, x, top + 0.16, z).userData.noHit = true;
  };

  /* ---------- RESERVAS: casa larga vikinga ---------- */
  {
    const g = new THREE.Group();
    const { L, D, H, base } = CABIN_HOUSE, top = base + H;
    const thatch = thatchMaterial(); // paja en hileras con relieve
    const dark = new THREE.MeshStandardMaterial({ color: 0x2a1c12, roughness: 0.9 });
    add(g, new THREE.BoxGeometry(L + 1, base, D + 1.8), woodMat, 0, base / 2, 0.5);
    // paredes de troncos con las ventanas y las puertas (por dentro se ve la misma madera). La textura se reparte
    // según el tamaño real de cada pieza, para que los troncos sigan de una pieza a la otra
    for (const p of cabinWalls()) {
      const geo = new THREE.BoxGeometry(p.w, p.h, p.d).translate(p.x, base + p.y, p.z);
      const pos = geo.attributes.position, nor = geo.attributes.normal, uv = geo.attributes.uv;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i) - base, z = pos.getZ(i);
        if (Math.abs(nor.getY(i)) > 0.5) uv.setXY(i, x / L, z / L);
        else uv.setXY(i, (Math.abs(nor.getZ(i)) > 0.5 ? x : z) / L, y / H);
      }
      add(g, geo, logMat, 0, 0, 0);
    }
    // marcos de las ventanas: alféizar y dintel de tabla
    const winMat = woodMat;
    for (const [key, list] of Object.entries(CABIN_HOUSE.windows)) {
      for (const [a, b] of list) {
        const mid = (a + b) / 2, w = b - a + 0.16;
        for (const y of CABIN_HOUSE.win) {
          const along = key === 'front' || key === 'back';
          const off = key === 'front' ? D / 2 : key === 'back' ? -D / 2 : key === 'left' ? -L / 2 : L / 2;
          add(g, along ? new THREE.BoxGeometry(w, 0.07, CABIN_HOUSE.T + 0.12) : new THREE.BoxGeometry(CABIN_HOUSE.T + 0.12, 0.07, w), winMat,
            along ? mid : off - Math.sign(off) * CABIN_HOUSE.T / 2, base + y, along ? off - Math.sign(off) * CABIN_HOUSE.T / 2 : mid);
        }
      }
    }
    const ang = Math.atan(1.6 / 2.7);
    for (const s of [-1, 1]) {
      const r = add(g, new THREE.BoxGeometry(L + 0.8, 0.22, 3.2), thatch, 0, top + 0.8, s * 1.35);
      r.rotation.x = s * ang;
    }
    const tri = new THREE.Shape([new THREE.Vector2(-2.3, 0), new THREE.Vector2(2.3, 0), new THREE.Vector2(0, 1.55)]);
    const gableMat = woodMat.clone(); // los dos hastiales comparten el material (de doble cara)
    gableMat.side = THREE.DoubleSide;
    for (const s of [-1, 1]) {
      const gable = add(g, new THREE.ShapeGeometry(tri), gableMat, s * (L / 2 - 0.01), top, 0);
      gable.rotation.y = s * Math.PI / 2;
      // vigas cruzadas en el hastial (cabezas de dragón)
      for (const k of [-1, 1]) {
        const beam = add(g, new THREE.BoxGeometry(0.14, 2.4, 0.14), dark, s * (L / 2 + 0.35), top + 1.7, 0);
        beam.rotation.x = k * 0.62;
      }
    }
    // dinteles de las dos puertas (en las paredes cortas) y marcos oscuros a los costados, para que se vean de lejos
    for (const [key, side] of [['left', -1], ['right', 1]]) {
      for (const [a, b] of CABIN_HOUSE.doors[key]) {
        add(g, new THREE.BoxGeometry(0.16, 0.14, b - a + 0.4), woodMat, side * (L / 2 + 0.05), base + CABIN_HOUSE.door + 0.05, (a + b) / 2);
        for (const z of [a - 0.05, b + 0.05]) {
          add(g, new THREE.BoxGeometry(CABIN_HOUSE.T + 0.08, CABIN_HOUSE.door, 0.1), dark, side * (L / 2 - CABIN_HOUSE.T / 2), base + CABIN_HOUSE.door / 2, z);
        }
      }
    }
    // escudos en la fachada
    const shieldMats = [0x8e1b12, 0x1f4f7a].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7 }));
    const boss = new THREE.MeshStandardMaterial({ color: 0x777777, metalness: 0.9, roughness: 0.4 });
    [-1.3, 1.3].forEach((x, i) => { // entre las ventanas
      add(g, new THREE.CylinderGeometry(0.42, 0.42, 0.05, 24).rotateX(Math.PI / 2), shieldMats[i], x, base + 1.55, D / 2 + 0.05);
      add(g, new THREE.SphereGeometry(0.09, 12, 8), boss, x, base + 1.55, D / 2 + 0.09);
    });
    // mesa con libro de reservas y farol
    const tz = D / 2 + 1.25;
    add(g, new THREE.BoxGeometry(1.7, 0.08, 0.8), woodMat, 2.3, 0.95, tz);
    for (const [dx, dz] of [[-0.75, -0.32], [0.75, -0.32], [-0.75, 0.32], [0.75, 0.32]]) add(g, new THREE.BoxGeometry(0.08, 0.7, 0.08), woodMat, 2.3 + dx, 0.6, tz + dz);
    const book = add(g, new THREE.BoxGeometry(0.42, 0.07, 0.3), new THREE.MeshStandardMaterial({ color: 0x7a1d14, roughness: 0.6 }), 2.35, 1.03, tz);
    book.rotation.y = 0.3;
    // otro frasco de bolitas (si los rivales cuidan la Tienda, se puede recargar acá): ver CABIN
    ballJar(g, CABIN_JAR.x, 0.99, CABIN_JAR.z);
    add(g, new THREE.BoxGeometry(0.18, 0.28, 0.18), new THREE.MeshStandardMaterial({ color: 0x2b2b2b, metalness: 0.7, roughness: 0.4 }), 2.85, 1.13, tz);
    add(g, new THREE.BoxGeometry(0.12, 0.18, 0.12), new THREE.MeshBasicMaterial({ color: 0xffc46b }), 2.85, 1.13, tz);
    // barriles de madera con duelas y aros de hierro
    for (const [bx, bz, ry] of [[-2.7, D / 2 + 1.1, 0.4], [-3.4, D / 2 + 0.6, 1.9]]) {
      const b = createWoodBarrel();
      b.position.set(bx, base, bz); // apoyados sobre la tarima
      b.rotation.y = ry;
      g.add(b);
    }
    // cartel de la sección sobre postes
    // cartel medio metro más alto que los demás y con los postes en los bordes de las ventanas: así no tapa la
    // vista desde la cabaña
    signPosts(g, CABIN_SIGN.x, D / 2 + 1.9, 3.4, CABIN_SIGN.span, logMat);
    slot(g, 'reservas', CABIN_SIGN.x, 2.75, D / 2 + 1.95, 2.2);
    mergeStatic(g);
    place(g, 'reservas');
  }

  /* ---------- TIENDA: puesto de mercado ---------- */
  {
    const g = new THREE.Group();
    const [sc, sg] = makeCanvas(256, 64);
    for (let i = 0; i < 8; i++) {
      sg.fillStyle = i % 2 ? '#efe2c2' : '#a3261a';
      sg.fillRect(i * 32, 0, 32, 64);
    }
    const stripes = canvasTex(sc);
    stripes.wrapS = THREE.RepeatWrapping;
    stripes.repeat.set(2, 1);
    const canvasMat = new THREE.MeshStandardMaterial({ map: stripes, roughness: 0.9, side: THREE.DoubleSide });
    const poleGeo = new THREE.CylinderGeometry(0.08, 0.08, 2.75, 8);
    for (const [x, z] of [[-1.9, -1.2], [1.9, -1.2], [-1.9, 1.3], [1.9, 1.3]]) add(g, poleGeo, logMat, x, 1.37, z);
    add(g, new THREE.BoxGeometry(3.6, 1.0, 0.85), woodMat, 0, 0.5, 0.95);
    add(g, new THREE.BoxGeometry(3.8, 2.6, 0.1), woodMat, 0, 1.3, -1.25);
    const roof = add(g, new THREE.BoxGeometry(4.3, 0.05, 3.1), canvasMat, 0, 2.8, 0.05);
    roof.rotation.x = 0.13;
    add(g, new THREE.BoxGeometry(4.3, 0.32, 0.03), canvasMat, 0, 2.47, 1.62);
    // marcadoras expuestas en la pared
    const pegGeo = new THREE.CylinderGeometry(0.015, 0.015, 0.12, 6).rotateX(Math.PI / 2);
    for (let i = 0; i < 3; i++) {
      const m = buildMarker({ hopper: i === 2, hopperDetail: RACK_HOPPER_DETAIL }).root;
      m.scale.setScalar(1.25);
      m.rotation.y = Math.PI / 2;
      m.position.set(-0.1, 1.0 + i * 0.52, -1.1);
      m.userData.hopper = i === 2;
      m.traverse((o) => (o.userData.noHit = true));
      g.add(m);
      rack.push(m);
      for (const px of [-0.45, 0.3]) add(g, pegGeo, logMat, px, 0.94 + i * 0.52, -1.15);
    }
    // frasco de vidrio lleno de bolitas sobre el mostrador (ahí se recarga en el juego en equipo)
    ballJar(g, 0, 1.0, 0.95); // el mostrador llega a 1 m
    const box = cardboardMaterial(); // cajas de cartón con cinta
    add(g, new THREE.BoxGeometry(0.55, 0.42, 0.45), box, 2.45, 0.21, 1.4);
    add(g, new THREE.BoxGeometry(0.5, 0.38, 0.42), box, 2.42, 0.61, 1.38).rotation.y = 0.2;
    add(g, new THREE.BoxGeometry(0.55, 0.42, 0.45), box, -2.5, 0.21, 1.2).rotation.y = -0.3;
    slot(g, 'tienda', 0, 3.25, 1.45, 2.4);
    mergeStatic(g, rack);
    place(g, 'tienda');
  }

  /* ---------- RANKING: podio, trofeos, estandarte y antorchas ---------- */
  let bannerCanvas, bannerTex;
  {
    const g = new THREE.Group();
    const stone = stoneMaterial();
    const podium = [
      { x: -1.5, h: 1.0, n: '2', c: '#d8dde2', tc: 0xc8ccd0 },
      { x: 0, h: 1.45, n: '1', c: '#ffd34d', tc: 0xe2b23c },
      { x: 1.5, h: 0.7, n: '3', c: '#d9925a', tc: 0xb87333 },
    ];
    for (const p of podium) {
      const mats = [stone, stone, stone, stone, numeralMaterial(p.n, p.c), stone];
      add(g, new THREE.BoxGeometry(1.45, p.h, 1.4), mats, p.x, p.h / 2, 0);
      const tr = trophy(p.tc);
      tr.scale.setScalar(p.n === '1' ? 1.5 : 1.1);
      tr.position.set(p.x, p.h, 0);
      g.add(tr);
    }
    for (const s of [-1, 1]) add(g, new THREE.CylinderGeometry(0.13, 0.16, 5.6, 10), logMat, s * 2.6, 2.8, -1.6);
    add(g, new THREE.CylinderGeometry(0.1, 0.1, 5.8, 10).rotateZ(Math.PI / 2), logMat, 0, 5.3, -1.6);
    [bannerCanvas] = makeCanvas(512, 640);
    bannerTex = canvasTex(bannerCanvas, 16); // estandarte con el logo: siempre nítido
    const banner = makeCloth(3.4, 4.2, bannerTex, 'hang');
    banner.mesh.position.set(0, 3.15, -1.65);
    g.add(banner.mesh);
    animated.push(banner);
    for (const s of [-1, 1]) {
      const t = torch();
      t.position.set(s * 3.4, 0, 1.1);
      g.add(t);
      torches.push(t);
    }
    slot(g, 'ranking', 0, 5.95, -1.6, 2.4);
    mergeStatic(g, [...torches.filter((t) => t.isObject3D), banner.mesh]);
    place(g, 'ranking');
  }

  /* ---------- JUEGOS: banderas de equipo y cartel en la entrada del fuerte ----------
     Las banderas están en las puntas del campo del juego en equipo (squad.js): la roja detrás de la
     posición de salida de la portada y la azul dentro del pasillo del fuerte. */
  {
    const flags = [
      { ...BASES.red, c: flagCanvas('#b3261a', '#6e140c') },
      { ...BASES.blue, c: flagCanvas('#1f5fa8', '#0f3462') },
    ];
    for (const f of flags) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 4.6, 8), new THREE.MeshStandardMaterial({ color: 0xcfcfcf, metalness: 0.8, roughness: 0.3 }));
      pole.position.set(f.x, 2.3, f.z);
      pole.castShadow = true;
      const cloth = makeCloth(1.6, 1.0, canvasTex(f.c), 'flag');
      cloth.mesh.position.set(f.x + 0.82, 4.0, f.z);
      scene.add(pole, cloth.mesh);
      animated.push(cloth);
    }
    const g = new THREE.Group();
    signPosts(g, 0, -26.6, 4.2, 4.2, logMat);
    slot(g, 'juegos', 0, 3.4, -26.5, 3);
    scene.add(g);
  }

  function drawBanner(logoImg) {
    const g = bannerCanvas.getContext('2d');
    const W = bannerCanvas.width, H = bannerCanvas.height;
    g.fillStyle = '#7d1810';
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < 1800; i++) {
      g.fillStyle = `rgba(0,0,0,${R(0.03, 0.1)})`;
      g.fillRect(R(0, W), R(0, H), R(1, 3), R(4, 14));
    }
    g.strokeStyle = '#d8a743';
    g.lineWidth = 16;
    g.strokeRect(26, 26, W - 52, H - 52);
    g.lineWidth = 4;
    g.strokeRect(48, 48, W - 96, H - 96);
    if (logoImg && logoImg.width) {
      const box = W * 0.66, ar = logoImg.width / logoImg.height;
      const w = ar >= 1 ? box : box * ar, h = ar >= 1 ? box / ar : box;
      g.drawImage(logoImg, (W - w) / 2, H * 0.42 - h / 2, w, h);
    }
    g.fillStyle = '#d8a743';
    g.font = '64px "Germania One", Impact, serif';
    g.textAlign = 'center';
    g.fillText('HALL OF FAME', W / 2, H - 92);
    bannerTex.needsUpdate = true;
  }

  /** Sustituye las marcadoras procedurales del expositor por el modelo GLB */
  function swapRack(tpl) {
    rack.forEach((old, i) => {
      const m = markerFromTemplate(tpl, { hopper: old.userData.hopper, hopperDetail: RACK_HOPPER_DETAIL }).root;
      m.position.copy(old.position);
      m.rotation.copy(old.rotation);
      m.scale.copy(old.scale);
      old.parent.add(m);
      old.removeFromParent();
      rack[i] = m;
    });
  }

  return {
    slots,
    drawBanner,
    swapRack,
    animate(t) {
      for (const a of animated) a.update(t);
      for (const tc of torches) {
        const { fireTex, phase } = tc.userData;
        if (fireTex) setFireFrame(fireTex, Math.floor(t * FIRE.fps + phase * 7) % FIRE.frames);
      }
    },
  };
}

/* ==========================================================================
   createScene
   ========================================================================== */
export async function createScene({ canvas, crosshair, content, onSectionHit, onFirstShot, onLinkHit, onShot, onRunnerHit }) {
  let navLocked = false; // durante el juego del voucher los carteles y enlaces no navegan
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: QUALITY.antialias, powerPreference: 'high-performance' });
  const maxPixelRatio = Math.min(window.devicePixelRatio || 1, QUALITY.pixelRatio);
  let pixelRatio = maxPixelRatio;
  renderer.setPixelRatio(pixelRatio);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = QUALITY.softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  // en móvil el mapa de sombras se recalcula cada pocos fotogramas (casi todo el escenario es estático)
  if (QUALITY.shadowEvery > 1) renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  // comprobar errores de shaders obliga a esperar cada compilación (bloquea la página ~1-5 s en móvil):
  // solo se hace al probar en el PC
  renderer.debug.checkShaderErrors = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const maxAniso = Math.min(renderer.capabilities.getMaxAnisotropy(), QUALITY.aniso);
  // logo, carteles y estandarte: filtrado máximo en todos los dispositivos (es muy barato y mejora mucho el texto)
  const sharpAniso = renderer.capabilities.getMaxAnisotropy();

  const scene = new THREE.Scene();
  // Paleta de la foto de fondo (pinar de día, cielo azul con nubes): bruma verde grisácea en el horizonte
  const HORIZON = new THREE.Color(0x6d8b63);
  scene.fog = new THREE.Fog(HORIZON, 40, 175); // niebla suave: los pinos lejanos conservan su color
  scene.background = HORIZON;

  const pmrem = new THREE.PMREMGenerator(renderer); // (el ambiente se arma con el cielo, después de ubicar el sol)
  scene.environmentIntensity = ENV_INTENSITY;

  const camera = new THREE.PerspectiveCamera(55, 1, 0.03, 400);
  camera.position.copy(HOME_POS);
  camera.rotation.set(HOME_PITCH, 0, 0, 'YXZ');
  scene.add(camera);

  /* ----- cielo ----- */
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(300, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { top: { value: new THREE.Color(0x5b9be0) }, mid: { value: HORIZON } },
      vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader:
        'uniform vec3 top; uniform vec3 mid; varying vec3 vP; void main(){ float h = normalize(vP).y; vec3 c = mix(mid, top, smoothstep(0.02, 0.55, h)); gl_FragColor = vec4(c,1.0); }',
    })
  );
  scene.add(sky);

  /* ----- luces ----- */
  // Toda la luz viene del sol: la luz directa (con sombras) y la claridad del cielo, que es la misma luz del sol
  // dispersada en el aire (azul de arriba, verde rebotado del pasto desde abajo). Sin ella las sombras serían negras.
  scene.add(new THREE.HemisphereLight(0xcfe2ff, 0x5a7040, 1.0));
  // sol de día claro, blanco cálido y bastante alto (sombras cortas), por detrás de la cámara
  const sun = new THREE.DirectionalLight(0xfff1d8, 2.8);
  sun.target.position.set(0, 0, -14);
  const TO_SUN = new THREE.Vector3(); // dirección hacia el sol (la usan también los rayos de luz)
  {
    const az = THREE.MathUtils.degToRad(BACKDROP.sunAzimuth), el = THREE.MathUtils.degToRad(BACKDROP.sunElevation);
    TO_SUN.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    sun.position.copy(sun.target.position).addScaledVector(TO_SUN, 60);
  }
  installCloudShadows(TO_SUN); // la sombra de las nubes que pasan (antes de compilar cualquier material)
  sun.castShadow = true;
  sun.shadow.mapSize.set(QUALITY.shadowSize, QUALITY.shadowSize);
  Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, near: 1, far: 140 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target);
  // Reflejos y luz ambiente de los materiales: el mismo cielo, más claro hacia el lado del sol, y el pasto abajo
  // (antes era una habitación de estudio genérica). Sin el disco del sol: su brillo directo lo pone la luz del sol.
  {
    const envScene = new THREE.Scene();
    envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 64, 32), new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {
        // arriba, un cielo celeste con nubes blancas (más claro y menos azul que el del fondo: si no, el metal se ve azul)
        top: { value: new THREE.Color(0xa9c3df) }, mid: { value: HORIZON }, low: { value: new THREE.Color(0x3d5229) },
        toSun: { value: TO_SUN.clone().normalize() }, sunCol: { value: new THREE.Color(0xfff1d8) },
      },
      vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform vec3 top, mid, low, toSun, sunCol; varying vec3 vP;
        void main(){
          vec3 d = normalize(vP);
          vec3 c = d.y >= 0.0 ? mix(mid, top, smoothstep(0.02, 0.55, d.y)) : mix(mid, low, smoothstep(0.0, 0.2, -d.y));
          float k = max(dot(d, toSun), 0.0);
          c += sunCol * (pow(k, 6.0) * 0.5 + pow(k, 48.0) * 1.5) * step(0.0, d.y + 0.05);
          gl_FragColor = vec4(c, 1.0);
        }`,
    })));
    scene.environment = pmrem.fromScene(envScene, 0.02).texture;
    envScene.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
  }

  /* ----- fondo fotográfico: panorama curvo con fondo.png ----- */
  loadImage(BACKDROP.url).then((img) => {
    if (!img) return;
    // en el celular, a la mitad de resolución (la pantalla es chica): ocupa la cuarta parte en la placa de video
    const k = QUALITY.mobile ? Math.min(1, 1024 / img.width) : 1;
    const [c, g] = makeCanvas(Math.round(img.width * k), Math.round(img.height * k));
    // dibujado en espejo: el cilindro se ve desde dentro
    g.save();
    g.translate(c.width, 0);
    g.scale(-1, 1);
    g.drawImage(img, 0, 0, c.width, c.height);
    g.restore();
    // borde superior fundido con el cielo
    g.globalCompositeOperation = 'destination-in';
    const gy = g.createLinearGradient(0, 0, 0, c.height);
    gy.addColorStop(0, 'rgba(0,0,0,0)');
    gy.addColorStop(0.1, 'rgba(0,0,0,1)');
    gy.addColorStop(1, 'rgba(0,0,0,1)');
    g.fillStyle = gy;
    g.fillRect(0, 0, c.width, c.height);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    // la foto ocupa BACKDROP.arc grados al frente y se repite en espejo hacia los costados. El cilindro da la vuelta
    // completa: el principio y el fin de la textura se eligen para que también se unan en espejo (sin ningún corte a
    // la vista) y del lado contrario al sol. Con la repetición en espejo (período 2), el principio u0 y el fin
    // u0 + turns coinciden si u0 = n - turns / 2.
    const arc = THREE.MathUtils.degToRad(BACKDROP.arc);
    const turns = (Math.PI * 2) / arc;
    const TAU = Math.PI * 2, wrap = (a) => ((a % TAU) + TAU) % TAU;
    const sunTheta = Math.atan2(TO_SUN.x, TO_SUN.z); // ángulo del cilindro (x = sen θ, z = cos θ) hacia el sol
    let seam = 0, u0 = 0, far = -1;
    for (const n of [0, 1]) {
      const start = n - turns / 2;
      const th = Math.PI - ((0.5 - start) / turns) * TAU; // el centro de la foto (u = 0,5) queda al frente (-z)
      const d = Math.abs(Math.atan2(Math.sin(th - sunTheta), Math.cos(th - sunTheta)));
      if (d > far) { far = d; seam = wrap(th); u0 = start; }
    }
    tex.wrapS = THREE.MirroredRepeatWrapping;
    tex.repeat.x = turns;
    tex.offset.x = u0;
    const height = (BACKDROP.radius * arc) / (img.width / img.height);
    const geo = new THREE.CylinderGeometry(BACKDROP.radius, BACKDROP.radius, height, 192, 1, true, seam, Math.PI * 2);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      map: tex, side: THREE.BackSide, transparent: true, depthWrite: false, fog: false, toneMapped: false,
    }));
    // la línea del horizonte de la foto queda a la altura de los ojos
    mesh.position.y = HOME_POS.y - (0.5 - BACKDROP.eye) * height;
    mesh.renderOrder = -1; // siempre detrás de la bruma y los rayos
    scene.add(mesh);
  });

  /* ----- el sol: disco blanco con resplandor y rayos, en la dirección de la luz (de ahí vienen las sombras); se apaga cuando pasa una nube ----- */
  const sunGlow = (() => {
    const sprite = (draw, deg, { additive = false, occlusion = 1 } = {}) => {
      const S = 512;
      const [c, g] = makeCanvas(S, S);
      draw(g, S);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.SpriteMaterial({
        map: tex, depthWrite: false, fog: false, toneMapped: false, transparent: true,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      });
      cloudOccludes(mat, occlusion); // se apaga cuando una nube pasa delante
      const sp = new THREE.Sprite(mat);
      sp.position.copy(TO_SUN).multiplyScalar(D);
      sp.scale.setScalar(2 * D * Math.tan(THREE.MathUtils.degToRad(deg / 2)));
      return sp;
    };
    const radial = (stops) => (g, S) => {
      const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
      for (const [t, col] of stops) grad.addColorStop(t, col);
      g.fillStyle = grad;
      g.fillRect(0, 0, S, S);
    };
    // rayos: haces finos de largo y ancho distintos que salen del centro y se desvanecen hacia afuera
    const rays = (g, S) => {
      const rr = mulberry32(7);
      g.translate(S / 2, S / 2);
      for (let i = 0; i < 26; i++) {
        const a = (i / 26) * Math.PI * 2 + (rr() - 0.5) * 0.2;
        const len = (S / 2) * (0.5 + rr() * 0.5), w = 0.014 + rr() * 0.032; // medio ancho (radianes)
        const grad = g.createRadialGradient(0, 0, 0, 0, 0, len);
        grad.addColorStop(0, `rgba(255,255,250,${0.75 + rr() * 0.25})`);
        grad.addColorStop(0.4, 'rgba(255,252,235,0.35)');
        grad.addColorStop(1, 'rgba(255,250,230,0)');
        g.fillStyle = grad;
        g.beginPath();
        g.moveTo(0, 0);
        g.arc(0, 0, len, a - w, a + w);
        g.closePath();
        g.fill();
      }
    };
    const D = 100; // más cerca que el panorama (115): se dibuja delante del cielo de la foto
    const holder = new THREE.Group(); // acompaña a la cámara: el sol no se mueve al caminar
    // resplandor blanco que aclara el cielo alrededor (unos 40°)
    holder.add(sprite(radial([[0, 'rgba(255,255,245,.8)'], [0.12, 'rgba(255,252,232,.5)'], [0.35, 'rgba(255,248,220,.18)'], [1, 'rgba(255,245,215,0)']]), 40, { additive: true, occlusion: 0.9 }));
    // rayos que salen del sol (unos 44°), giran muy despacio
    const raySprite = sprite(rays, 44, { additive: true, occlusion: 1 });
    holder.add(raySprite);
    // disco: blanco, con un borde apenas cálido y un halo corto (unos 3,5°)
    holder.add(sprite(radial([[0, '#ffffff'], [0.3, '#ffffff'], [0.36, '#fffbe8'], [0.42, 'rgba(255,248,215,.8)'], [0.7, 'rgba(255,245,210,.25)'], [1, 'rgba(255,240,200,0)']]), 10, { occlusion: 0.8 }));
    holder.userData.rays = raySprite;
    scene.add(holder);
    return holder;
  })();

  const solids = []; // objetos que reciben impactos
  const solid = (o) => (solids.push(o), o);
  const colliders = []; // obstáculos redondos {x, z, r} que frenan al jugador al recorrer el campo
  /** Rectángulo macizo (centro cx, cz; medio ancho hw y medio fondo hd; giro rot como rotation.y) hecho con obstáculos redondos chicos */
  function boxColliders(cx, cz, hw, hd, rot = 0, cell = 0.5) {
    const nx = Math.max(1, Math.ceil((2 * hw) / cell)), nz = Math.max(1, Math.ceil((2 * hd) / cell));
    const sx = (2 * hw) / nx, sz = (2 * hd) / nz, r = Math.hypot(sx, sz) / 2;
    const c = Math.cos(rot), s = Math.sin(rot);
    const out = [];
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const lx = -hw + sx * (i + 0.5), lz = -hd + sz * (j + 0.5);
      out.push({ x: cx + lx * c + lz * s, z: cz - lx * s + lz * c, r });
    }
    return out;
  }

  /* ----- suelo ----- */
  const SEG = QUALITY.mobile ? 80 : 112; // cuadros de 4 m en el celular y de 2,9 m en la PC (el relieve es suave)
  const BLOCK = 8; // cuadros por bloque para los rayos (SEG tiene que ser múltiplo)
  const groundGeo = new THREE.PlaneGeometry(320, 320, SEG, SEG).rotateX(-Math.PI / 2);
  {
    const pos = groundGeo.attributes.position;
    const colors = [];
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const n = Math.sin(x * 0.11) * Math.cos(z * 0.13) * 0.5 + Math.sin(x * 0.031 + z * 0.047) * 0.5;
      // césped: variación suave de tono y luz a gran escala (la textura aporta el detalle)
      c.setRGB(0.92 + n * 0.1, 1 + n * 0.08, 0.88 + n * 0.08);
      colors.push(c.r, c.g, c.b);
      // ondulación suave fuera del campo
      pos.setY(i, terrainHeight(x, z));
    }
    groundGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    groundGeo.computeVertexNormals();
  }
  // en móvil usa MeshLambertMaterial (sin cálculo PBR/IBL por píxel); se compensa levemente el color para igualar la luz difusa
  const groundTex = grassGroundTexture(maxAniso);
  const groundMat = QUALITY.mobile
    ? new THREE.MeshLambertMaterial({ ...groundTex, vertexColors: true, color: new THREE.Color(1.12, 1.12, 1.12) })
    : new THREE.MeshStandardMaterial({ ...groundTex, vertexColors: true, roughness: 1 });
  // Foto de césped (tools/pasto/preparar_suelo.py): reemplaza a la dibujada en cuanto carga. Para que no se vean los
  // cuadros que se repiten, cada punto mezcla la foto con otra copia girada y a otra escala; cuánto de cada una
  // depende de un ruido suave del lugar (manchas de unos 6 m).
  groundMat.onBeforeCompile = (shader) => {
    cloudUniforms(shader); // sombra de las nubes que pasan
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', /* glsl */ `
#ifdef USE_MAP
      vec2 gq = vMapUv * 0.2;
      vec2 gi = floor(gq), gf = fract(gq);
      gf = gf * gf * (3.0 - 2.0 * gf);
      #define GH(p) fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453)
      float gn = mix(mix(GH(gi), GH(gi + vec2(1.0, 0.0)), gf.x), mix(GH(gi + vec2(0.0, 1.0)), GH(gi + vec2(1.0, 1.0)), gf.x), gf.y);
      vec4 gA = texture2D(map, vMapUv);
      vec4 gB = texture2D(map, mat2(0.8, 0.6, -0.6, 0.8) * vMapUv * 0.83 + vec2(0.31, 0.57));
      diffuseColor *= mix(gA, gB, smoothstep(0.3, 0.7, gn));
#endif
`);
  };
  new THREE.TextureLoader().loadAsync(QUALITY.mobile ? GROUND_TEX_MOBILE : GROUND_TEX).then((tex) => {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(320 / GROUND_TILE, 320 / GROUND_TILE);
    tex.anisotropy = QUALITY.mobile ? Math.min(maxAniso, 4) : maxAniso;
    const old = groundMat.map;
    groundMat.map = tex;
    // de lejos la foto se ve como su color promedio, un verde seco claro: se oscurece y se lleva un poco al verde
    // para que combine con las matas de pasto y los árboles
    groundMat.color.multiply(new THREE.Color(0.5, 0.7, 0.37));
    old.dispose();
  }).catch(() => {}); // sin la foto queda el césped dibujado
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.receiveShadow = true;
  scene.add(ground);
  {
    // Para los rayos (puntería, impactos) el suelo se parte en bloques: cada rayo solo revisa los
    // triángulos de los bloques que cruza (unos cientos) y no los del suelo entero, que costaba más que
    // todo el resto del escenario junto (en un celular, más de un fotograma por rayo). No se dibujan: el suelo
    // que se ve sigue siendo el mismo.
    const NB = SEG / BLOCK;
    const index = groundGeo.index.array, pos = groundGeo.attributes.position;
    const lists = Array.from({ length: NB * NB }, () => []);
    for (let tri = 0; tri < SEG * SEG * 2; tri++) {
      const cell = tri >> 1;
      lists[Math.floor(cell / SEG / BLOCK) * NB + Math.floor((cell % SEG) / BLOCK)].push(index[tri * 3], index[tri * 3 + 1], index[tri * 3 + 2]);
    }
    const p = new THREE.Vector3();
    for (const list of lists) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', pos); // comparte los vértices
      g.setIndex(list);
      const box = new THREE.Box3();
      for (const v of list) box.expandByPoint(p.fromBufferAttribute(pos, v));
      g.boundingBox = box; // a mano: calcularlo miraría todos los vértices del suelo
      g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      solid(new THREE.Mesh(g, groundMat));
    }
  }

  /* ----- materiales de madera ----- */
  const woodTex = new THREE.CanvasTexture(woodCanvas(512, 512, { planks: 4, hue: 28, light: 36 }));
  woodTex.colorSpace = THREE.SRGBColorSpace;
  woodTex.wrapS = woodTex.wrapT = THREE.RepeatWrapping;
  const woodMat = new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.9 });
  const logTex = new THREE.CanvasTexture(woodCanvas(256, 512, { planks: 1, hue: 26, light: 28, vertical: true }));
  logTex.colorSpace = THREE.SRGBColorSpace;
  logTex.wrapS = logTex.wrapT = THREE.RepeatWrapping;
  logTex.repeat.set(3, 1);
  const logMat = new THREE.MeshStandardMaterial({ map: logTex, roughness: 0.95 });

  /* ----- neumáticos apilados: QUITADOS (pesaban mucho al dibujar) -----
     Se siguen sacando los mismos números al azar que usaban, para que el resto del campo (bidones, troncos…)
     quede exactamente donde estaba. */
  {
    const stacks = [];
    const tryAdd = (x, z, h) => {
      if (Math.abs(x) < 2.2 && z > -14) return;
      if (z > -6 && Math.abs(x) < 5) return;
      if (inClearZone(x, z, 0.8)) return;
      if (stacks.some((s) => Math.hypot(s.x - x, s.z - z) < 1.1)) return;
      stacks.push({ x, z, h });
    };
    for (let i = 0; i < 60 && stacks.length < 34; i++) tryAdd(R(-16, 16), R(-34, -3.5), Math.floor(R(2, 6)));
    for (let i = 0; i < 4; i++) tryAdd(-6.5 + i * 0.95, -15, 3); // (eran los muros de neumáticos)
    for (let i = 0; i < 4; i++) tryAdd(4 + i * 0.95, -18, 4);
    for (let i = 0; i < 3; i++) tryAdd(-11 + i * 0.95, -7.5, 3);
    for (const s of stacks) {
      rnd(); R(0, 1); // polvo de la pila
      for (let j = 0; j < s.h; j++) { R(0, 1); R(0, 1); R(0, 1); R(0, 1); R(0, 1); R(0, 1); } // inclinación, giro, posición y color de cada neumático
    }
  }

  /* ----- bidones ----- */
  const drumSpots = [];
  {
    // bidones metálicos de 200 L con aros, tapa, pintura gastada y óxido (ver props.js)
    const colors = [0x8e2a1a, 0x24476e, 0x3d5228, 0x8e2a1a, 0x5c5e60, 0xa8821f];
    for (let i = 0; i < 7; i++) {
      const x = R(-12, 12), z = R(-28, -6);
      if (Math.abs(x) < 2.5) continue;
      const drum = createDrum(colors[i % colors.length]);
      drum.position.y = -DRUM_HEIGHT / 2; // pivote en el centro
      const b = new THREE.Group();
      b.add(drum);
      b.position.set(x, DRUM_HEIGHT / 2, z);
      b.rotation.y = (i * 2.399) % 6.28;
      if (rnd() < 0.3) { b.rotation.z = Math.PI / 2; b.position.y = 0.297; b.rotation.y = R(0, 3); } // tumbado
      scene.add(b);
      solid(drum.children[0]);
      colliders.push({ x, z, r: 0.5 });
      drumSpots.push({ x, z }); // los jugadores de la computadora se agachan detrás
    }
  }

  /* ----- tarimas de madera paradas (como en la cancha real): sueltas o de a dos en «L» -----
     Una sola tarima armada una vez y repetida con InstancedMesh (una llamada de dibujo para todas), con la
     misma madera que la caja de palés. Lugares fijos (sin números al azar: el resto del campo no se mueve). */
  {
    const PW = 1.2, PH = 1.0, PT = 0.144; // ancho, alto y espesor
    const parts = [];
    const board = (w, h, d, x, y, z) => parts.push(new THREE.BoxGeometry(w, h, d).translate(x, y, z));
    for (let i = 0; i < 7; i++) board(PW, 0.1, 0.022, 0, 0.05 + i * 0.15, PT / 2 - 0.011); // tablas de adelante
    for (const y of [0.05, 0.5, 0.95]) board(PW, 0.1, 0.022, 0, y, -PT / 2 + 0.011); // tablas de atrás
    for (const x of [-0.55, 0, 0.55]) board(0.1, PH, 0.1, x, PH / 2, 0); // tacos del medio
    const palletGeo = mergeGeometries(parts);
    parts.forEach((g) => g.dispose());
    // [x, z, ladoDeLaL] (0 = suelta; ±1 = con otra tarima en ángulo recto en ese extremo)
    const SPOTS = [
      [-6, -5, 0], [6.5, -4.5, 1], [-9.5, -10, 0], [4.5, -13, 0], [-13, -13.5, -1], [13, -15, 0],
      [-1, -16, 0], [7, -21, -1], [-8.5, -15.5, 0], [11, -19, 0], [3.5, -24, 1],
    ];
    const placed = [];
    const red = BASES.red, blue = BASES.blue;
    SPOTS.forEach(([x, z, side], i) => {
      // de frente a las dos banderas a la vez: sirve de cobertura para los dos equipos
      const ax = x - blue.x, az = z - blue.z, al = Math.hypot(ax, az);
      const bx = red.x - x, bz = red.z - z, bl = Math.hypot(bx, bz);
      const rot = Math.atan2(ax / al + bx / bl, az / al + bz / bl) + ((i * 0.37) % 0.2) - 0.1;
      placed.push({ x, z, rot });
      colliders.push(...boxColliders(x, z, PW / 2, PT / 2, rot, 0.4));
      drumSpots.push({ x, z, gap: 0.85 }); // los jugadores de la computadora también se agachan detrás
      if (side) {
        // la segunda tarima, en ángulo recto en un extremo y hacia el lado azul
        const c = Math.cos(rot), s = Math.sin(rot);
        const lx = side * (PW / 2 + PT / 2), lz = -PW / 2 + PT / 2;
        const x2 = x + lx * c + lz * s, z2 = z - lx * s + lz * c, rot2 = rot + Math.PI / 2;
        placed.push({ x: x2, z: z2, rot: rot2 });
        colliders.push(...boxColliders(x2, z2, PW / 2, PT / 2, rot2, 0.4));
      }
    });
    const pallets = new THREE.InstancedMesh(palletGeo, woodMat, placed.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1);
    const tint = new THREE.Color();
    placed.forEach((p, i) => {
      e.set(0, p.rot, ((i % 3) - 1) * 0.02); // apenas torcidas, como apoyadas a mano
      m.compose(new THREE.Vector3(p.x, 0, p.z), q.setFromEuler(e), one);
      pallets.setMatrixAt(i, m);
      const k = 0.82 + ((i * 0.29) % 0.3); // unas más gastadas que otras
      pallets.setColorAt(i, tint.setRGB(k, k * 0.97, k * 0.93));
    });
    pallets.castShadow = pallets.receiveShadow = true;
    scene.add(solid(pallets));
  }

  /* ----- empalizada vikinga: QUITADA (en su lugar, árboles alrededor del campo) -----
     Se siguen sacando los mismos números al azar que usaba (la altura de cada tronco), para que el resto del
     escenario (bruma, rayos de sol…) quede exactamente igual. */
  for (const [x1, z1, x2, z2] of [[-17, -23, -6, -27], [6, -27, 17, -23], [-6, -27, -6, -31], [6, -27, 6, -31]]) {
    const n = Math.floor(Math.hypot(x2 - x1, z2 - z1) / 0.34);
    for (let i = 0; i <= n; i++) R(2.2, 2.8);
  }

  /* ----- árboles y cerco de pasto alrededor del campo: en grupos por zona -----
     Cada cosa repetida (un árbol, una mata) se dibuja con InstancedMesh, pero repartida en RING_SECTORS grupos según
     hacia dónde queda del centro del campo: three.js no dibuja los grupos que quedan fuera de la vista (detrás de la
     cámara). Todo usa su propio azar: no cambia nada del resto del escenario. Quedan fuera del campo (no frenan el
     paso ni reciben bolitas). */
  const RING_SECTORS = 8;
  const _ringQ = new THREE.Quaternion(), _ringUp = new THREE.Vector3(0, 1, 0);
  const ringMatrix = (x, y, z, rot, sx, sy = sx) =>
    new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), _ringQ.setFromAxisAngle(_ringUp, rot), new THREE.Vector3(sx, sy, sx));
  function addRing(geo, mat, spots, { castShadow = false, receiveShadow = false } = {}) {
    const groups = Array.from({ length: RING_SECTORS }, () => []);
    for (const t of spots) {
      const a = Math.atan2(t.x / 1.3, -(t.z + 16)); // ángulo alrededor del centro del campo
      groups[Math.floor(((a + Math.PI) / (2 * Math.PI)) * RING_SECTORS) % RING_SECTORS].push(t);
    }
    for (const g of groups) {
      if (!g.length) continue;
      const im = new THREE.InstancedMesh(geo, mat, g.length);
      im.name = 'anillo'; // (para reconocerlos en las pruebas de rendimiento)
      g.forEach((t, i) => im.setMatrixAt(i, t.matrix));
      im.computeBoundingSphere(); // la esfera que abarca solo este grupo: con ella se decide si se dibuja
      im.castShadow = castShadow;
      im.receiveShadow = receiveShadow;
      scene.add(im);
    }
  }

  /* árboles: «Realistic Jungletree» de Garecra (Sketchfab, CC BY 4.0; crédito en legal.js), aligerado en Blender con
     tools/arbol/optimizar_arbol.py (de 185 MB y un millón de triángulos a 1,2 MB y 16 mil). Material simple (Lambert:
     sin brillos, mucho más barato de pintar que el del archivo; de lejos se ve igual). */
  new GLTFLoader().loadAsync(TREE_GLB).then((gltf) => {
    const rand = mulberry32(20261210);
    const N = QUALITY.mobile ? TREES.mobile : TREES.desktop;
    const spots = [];
    for (let i = 0; i < N; i++) {
      // un anillo alrededor de la elipse del campo, con los árboles un poco corridos para que no se vea en fila
      const a = ((i + (rand() - 0.5) * 0.6) / N) * Math.PI * 2;
      const rho = TREES.ring + rand() * TREES.spread;
      const x = Math.sin(a) * rho * 1.3, z = -16 - Math.cos(a) * rho;
      const s = TREES.scale[0] + rand() * (TREES.scale[1] - TREES.scale[0]), rot = rand() * Math.PI * 2;
      if (inClearZone(x, z, 4)) continue; // detrás del podio del Ranking no: taparían el cartel
      // apenas hundido: en las lomas no queda el pie al aire
      spots.push({ x, z, matrix: ringMatrix(x, terrainHeight(x, z) - 0.15, z, rot, s) });
    }
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      const geo = o.geometry.clone().applyMatrix4(o.matrixWorld);
      const src = o.material;
      const leaves = src.name !== 'corteza';
      for (const k of ['color', 'tangent']) if (geo.attributes[k]) geo.deleteAttribute(k);
      const mat = leaves
        // hojas: recorte nítido en vez de transparencia (sin problemas de orden al dibujar, y con sombra de cada hoja)
        ? new THREE.MeshLambertMaterial({ map: src.map, alphaTest: 0.45, side: THREE.DoubleSide, color: new THREE.Color().setScalar(TREES.light) })
        : new THREE.MeshLambertMaterial({ map: src.map, normalMap: QUALITY.mobile ? null : src.normalMap, color: new THREE.Color().setScalar(TREES.light) });
      // se balancean con el viento: la copa se mueve y la base no (el modelo mide TREES.height m); las hojas, además,
      // tiemblan un poco. Mismo desplazamiento para tronco y hojas: las hojas no se separan de las ramas
      mat.onBeforeCompile = (shader) => {
        if (leaves) foliageNormals(shader);
        else cloudUniforms(shader);
        shader.uniforms.uTime = grassUni.uTime;
        shader.uniforms.uWind = grassUni.uWind;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\n' + WIND_GLSL)
          .replace('#include <begin_vertex>', `#include <begin_vertex>
            vec2 iw = vec2( instanceMatrix[3][0], instanceMatrix[3][2] );
            float g = windGust( iw );
            float hy = clamp( position.y / ${TREES.height.toFixed(1)}, 0.0, 1.0 );
            float sway = ( g * 0.8 + sin( uTime * 0.9 + iw.x * 0.7 + iw.y * 0.3 ) * 0.3 * g ) * hy * hy * uWind * ${TREES.sway.toFixed(2)};
            vec3 windW = WIND_DIR * sway;
            ${leaves ? `float fl = sin( uTime * 5.3 + dot( position, vec3( 1.7, 2.3, 1.1 ) ) ) * 0.06 * g * hy * uWind;
            windW += vec3( fl * 0.5, fl, fl * 0.4 );` : ''}
            transformed += windToLocal( windW );`);
      };
      mat.customProgramCacheKey = () => (leaves ? 'arbol-hojas' : 'arbol-corteza');
      src.dispose();
      // sin sombra propia: calcularla obliga a dibujar otra vez todas las hojas y era lo que más costaba (unos 3-4 ms
      // por imagen en una notebook); los árboles quedan afuera del campo y casi no se nota
      addRing(geo, mat, spots, { receiveShadow: !leaves });
    });
  }).catch((e) => console.warn('No se pudieron cargar los árboles', e));

  /* cerco de pasto alto en el borde del campo: la imagen de «Grass» de Cybertron B-127 (Sketchfab, CC BY 4.0; crédito
     en legal.js), recortada con tools/pasto/preparar_pasto.py, en tres láminas cruzadas por mata (6 triángulos; el
     modelo original tenía 116), con el mismo viento e iluminación que el pasto del suelo. */
  new THREE.TextureLoader().loadAsync(HEDGE_TEX).then((tex) => {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    const card = new THREE.PlaneGeometry(1, HEDGE.aspect).translate(0, HEDGE.aspect / 2, 0); // base en el suelo
    const geo = mergeGeometries([0, 1, 2].map((k) => card.clone().rotateY((k * Math.PI) / 3)));
    card.dispose();
    const mat = new THREE.MeshLambertMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide, color: new THREE.Color(...HEDGE.tint) });
    mat.onBeforeCompile = (shader) => {
      cloudUniforms(shader);
      shader.uniforms.uTime = grassUni.uTime;
      shader.uniforms.uWind = grassUni.uWind;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\n' + WIND_GLSL)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vec2 iw = vec2( instanceMatrix[3][0], instanceMatrix[3][2] );
          float gust = windGust( iw );
          float wob = sin( uTime * 1.7 + iw.x * 0.31 + iw.y * 0.23 ) * 0.6 + sin( uTime * 3.6 + iw.x * 0.83 - iw.y * 0.57 ) * 0.25;
          float h = uv.y; // 0 en la base, 1 en la punta
          transformed += windToLocal( WIND_DIR * ( gust * 0.75 + wob * gust * 0.5 ) * h * h * uWind * 0.22 );`);
      // como el pasto del suelo: se ilumina como una superficie horizontal, mire hacia donde mire cada lámina
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>',
        '#include <normal_fragment_begin>\n          normal = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );');
    };
    const rand = mulberry32(20261211);
    const rows = QUALITY.mobile ? HEDGE.rows.mobile : HEDGE.rows.desktop;
    const gap = QUALITY.mobile ? HEDGE.gap.mobile : HEDGE.gap.desktop;
    const spots = [];
    for (let row = 0; row < rows; row++) {
      const rho = HEDGE.ring + row * HEDGE.rowGap;
      // se recorre la elipse en pasos chicos y se pone una mata cada `gap` metros (las filas, corridas a medias)
      let next = row * gap * 0.5, len = 0;
      let px = 0, pz = -16 - rho;
      for (let k = 1; k <= 2000; k++) {
        const a = (k / 2000) * Math.PI * 2;
        const x = Math.sin(a) * rho * 1.3, z = -16 - Math.cos(a) * rho;
        len += Math.hypot(x - px, z - pz);
        px = x; pz = z;
        if (len < next) continue;
        next += gap * (0.85 + rand() * 0.3);
        const j = (rand() - 0.5) * 0.5; // un poco adentro o afuera: que no quede en fila perfecta
        const sx = Math.sin(a) * (rho + j) * 1.3, sz = -16 - Math.cos(a) * (rho + j);
        const s = HEDGE.size[0] + rand() * (HEDGE.size[1] - HEDGE.size[0]), rot = rand() * Math.PI * 2;
        const tall = (0.9 + rand() * 0.25) * HEDGE.stretch;
        if (inClearZone(sx, sz)) continue; // entrada al Ranking
        spots.push({ x: sx, z: sz, matrix: ringMatrix(sx, terrainHeight(sx, sz) - 0.05, sz, rot, s, s * tall) });
      }
    }
    addRing(geo, mat, spots, { castShadow: !QUALITY.mobile });
  }).catch((e) => console.warn('No se pudo cargar el cerco de pasto', e));

  /* ----- nubes que pasan (con su sombra) y rayos de sol entre los árboles ----- */
  // despejado (sin rayos): el campo de juego (misma elipse que el suelo de tierra) y las estaciones
  const isClearArea = (x, z, pad = 0) => Math.hypot(x / 1.3, z + 16) < 27 + pad || inClearZone(x, z, pad);
  const atmosphere = createAtmosphere({
    scene, toSun: TO_SUN, rand: rnd, isClear: isClearArea, groundHeight: terrainHeight,
    rayCount: QUALITY.rays,
  });

  /* ----- un jugador en silueta cruza corriendo entre los árboles (uno cada vez) ----- */
  preloadScreenSplats(RUNNER_PAINT);
  const runner = createRunner({
    scene,
    camera,
    isClear: isClearArea,
    occluders: solids,
    spawnTries: QUALITY.spawnTries,
    shadows: QUALITY.mobile ? 'body' : true, // en el celular, sombra liviana (solo el cuerpo)
    // solo dispara a la cámara en la portada y con la cámara quieta
    canShoot: () => mode === 'home' && !tween,
    onScreenHit: screenSplat,
    groundHeight: terrainHeight,
  });

  /* ----- juego en equipo (6 contra 6 en la computadora, 3 contra 3 en el celular): los jugadores que maneja la
     computadora (squad.js) ----- */
  // active: hay partida; playerOut: te eliminaron (no disparás hasta volver a tu bandera); safe: segundos sin que te
  // puedan pegar al volver; outT: segundos eliminado (sin caminar por el campo, volvés solo a los 8 s)
  const team = { active: false, playerOut: false, safe: 0, outT: 0, paused: false, ammo: AMMO_MAX, refilling: false, locked: true, atShop: false, side: 'red' };
  let walkSpawn = null; // en línea, del equipo azul: salís de tu bandera, del otro lado del campo
  // dónde se recarga: parado frente al mostrador del puesto de la Tienda, bajo el toldo, o detrás del mostrador (en
  // coordenadas del puesto: a lo ancho del mostrador y hasta SHOP_REACH m por delante, o en el hueco de atrás)
  const SHOP = (() => {
    const st = STATIONS.tienda, c = Math.cos(st.rot), s = Math.sin(st.rot);
    const front = 1.375; // frente del mostrador
    const ahead = (x, z) => {
      const dx = x - st.prop[0], dz = z - st.prop[1];
      return { lx: dx * c - dz * s, lz: dx * s + dz * c };
    };
    return {
      // punto al que apunta la flecha: el medio de la franja de recarga
      x: st.prop[0] + s * (front + 0.4 + SHOP_REACH / 2),
      z: st.prop[1] + c * (front + 0.4 + SHOP_REACH / 2),
      has(x, z) {
        const p = ahead(x, z);
        if (Math.abs(p.lx) <= 2.1 && p.lz >= front && p.lz <= front + 0.4 + SHOP_REACH) return true;
        return this.behind(x, z); // detrás del mostrador también (cubierto mientras recargás)
      },
      /** ¿Detrás del mostrador (en el hueco hasta la pared)? Ahí se ofrece agacharse, como junto a un tacho */
      behind(x, z) {
        const p = ahead(x, z);
        return Math.abs(p.lx) <= 1.95 && p.lz >= -1.2 && p.lz <= 0.53;
      },
    };
  })();
  // la mesa de la cabaña: el otro lugar para recargar (si los rivales cuidan la Tienda)
  const CABIN = (() => {
    const st = STATIONS.reservas, c = Math.cos(st.rot), s = Math.sin(st.rot);
    const world = (lx, lz) => ({ x: st.prop[0] + lx * c + lz * s, z: st.prop[1] - lx * s + lz * c });
    return {
      ...world(CABIN_JAR.x, CABIN_REACH.aim),
      has(x, z) {
        const dx = x - st.prop[0], dz = z - st.prop[1];
        const lx = dx * c - dz * s, lz = dx * s + dz * c;
        return Math.abs(lx - CABIN_JAR.x) <= CABIN_REACH.halfW && lz >= CABIN_REACH.from && lz <= CABIN_REACH.to;
      },
    };
  })();
  const REFILLS = [SHOP, CABIN]; // donde se recargan las bolitas (la flecha del aviso va al más cercano)
  const teamApi = { onEvent: null }; // la partida (team.js) se entera de las bajas
  const squad = createSquad({
    scene,
    camera,
    colliders,
    solids,
    groundHeight: standHeight,
    shadows: QUALITY.mobile ? 'body' : true, // en el celular, sombra liviana (solo el cuerpo)
    onSolidHit: (hit, dir, color) => paintHit(hit, dir, color, false),
    onBurst: (point, normal, color) => burst(point, normal, color),
    onPlayerHit: (x, y, color, unit) => { if (playerHit(x, y, color)) teamApi.onEvent?.('player-out', { unit }); },
    onOut: (who, by, unit, shooter) => teamApi.onEvent?.('out', { team: who, by, unit, shooter }),
    onBack: (who, unit) => teamApi.onEvent?.('back', { team: who, unit }),
    onFire: (unit, from, dir, color) => teamApi.onAIFire?.(unit, from, dir, color), // en línea: la anfitriona transmite los tiros de las IA
    covers: drumSpots,
    cabin: cabinForBots(), // a veces entran a la cabaña a tirar desde las ventanas
    playerBody, // dónde está tu cuerpo (en la vista de atrás la cámara no está donde estás vos)
    sizes: { blue: TEAM_SIZE, red: TEAM_SIZE - 1 }, // en el rojo, vos sos uno
  });
  /** Te pegaron: quedás eliminado (salvo recién vuelto, en tu zona de baja o ya eliminado). Devuelve si contó */
  function playerHit(x, y, color) {
    if (!team.active || team.playerOut || team.safe > 0 || playerInZone()) return false;
    team.playerOut = true;
    team.outT = 0;
    squad.showBeacon(true);
    screenSplat(x, y, color);
    screenSplat(Math.min(0.85, x + 0.12), Math.max(0.2, y - 0.1), color);
    playSplat(1);
    return true;
  }
  /** Volviste a tu bandera: recuperás la vida */
  function playerBack() {
    team.playerOut = false;
    team.safe = 1.5;
    squad.showBeacon(false);
    teamApi.onEvent?.('player-back');
  }
  /** ¿Estás dentro del círculo de tu bandera (zona de baja)? Ahí no podés disparar ni te pueden eliminar */
  function playerInZone() {
    return team.active && WALK.active && inBaseZone(team.side, WALK.x, WALK.z);
  }
  Object.defineProperty(teamApi, 'playerOut', { get: () => team.playerOut }); // (Object.assign copiaría el valor, no el getter)
  Object.defineProperty(teamApi, 'inZone', { get: () => !team.playerOut && playerInZone() });
  Object.defineProperty(teamApi, 'ammo', { get: () => Math.floor(team.ammo) });
  Object.defineProperty(teamApi, 'refilling', { get: () => team.refilling });
  /** Frente al mostrador pero sin poder recargar todavía (tiene más de AMMO_LOW después de llenar las 100) */
  Object.defineProperty(teamApi, 'refillWait', { get: () => team.atShop && team.locked && team.ammo < AMMO_MAX });
  teamApi.ammoMax = AMMO_MAX;
  teamApi.ammoLow = AMMO_LOW;
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) window.__vpSquad = squad; // pruebas automáticas en el PC

  /* ----- caja de palés en primer plano (como en la foto) ----- */
  let crateGroup = null, crateFrontZ = 0;
  {
    const crate = new THREE.Group();
    const W = 1.6, H = 1.05, D = 1.15, slatH = 0.14, gap = 0.07;
    // las tablas y los parantes se unen en una sola pieza (una sola llamada de dibujo y de sombra)
    const slatGeoW = new THREE.BoxGeometry(W, slatH, 0.035);
    const slatGeoD = new THREE.BoxGeometry(0.035, slatH, D);
    const postGeo = new THREE.BoxGeometry(0.08, H + 0.05, 0.08);
    const parts = [];
    const place = new THREE.Object3D();
    const addPart = (geo, x, y, z, rz = 0) => {
      place.position.set(x, y, z);
      place.rotation.set(0, 0, rz);
      place.updateMatrix();
      parts.push(geo.clone().applyMatrix4(place.matrix));
    };
    for (let y = slatH / 2 + 0.02; y < H; y += slatH + gap) {
      for (const z of [-D / 2, D / 2]) addPart(slatGeoW, 0, y, z, R(-0.01, 0.01));
      for (const x of [-W / 2, W / 2]) addPart(slatGeoD, x, y, 0);
    }
    for (const x of [-W / 2, W / 2]) for (const z of [-D / 2, D / 2]) addPart(postGeo, x, (H + 0.05) / 2, z);
    const wood = new THREE.Mesh(mergeGeometries(parts), woodMat);
    for (const g of [slatGeoW, slatGeoD, postGeo, ...parts]) g.dispose();
    wood.castShadow = wood.receiveShadow = true;
    crate.add(solid(wood));
    crate.position.set(-2.3, 0, -3.6);
    crate.rotation.y = 0.32;
    colliders.push(...boxColliders(-2.3, -3.6, W / 2, D / 2, 0.32));
    scene.add(crate);
    crateGroup = crate;
    crateFrontZ = D / 2 + 0.0175;
  }

  /* ----- enlaces en el escenario: placas de redes sociales y de ubicación ----- */
  const links = createLinks3D({ scene, solids, crate: crateGroup, crateFrontZ, maxAniso: sharpAniso });

  /* ----- estaciones de cada sección ----- */
  const stations = buildStations({ scene, woodMat, logMat, solid });

  /* ==========================================================================
     Pórtico con carteles (menú) y escudo
     ========================================================================== */
  const gate = new THREE.Group();
  scene.add(gate);
  /* Torre del campo (ícono de Vikingo): cuatro postes altos formando una torre con soportes en "X" en la base
     (atrás y a los costados), un tronco frontal del que cuelgan los carteles, travesaños arriba/costados,
     el logo colgando al frente y una escalera apoyada al frente. Las medidas se calculan en layout(). */
  // madera de la torre: troncos de pino pelado hechos en Blender (tools/torre/madera.py → models/torre/).
  // Cada pieza guarda solo cuánto se repite la textura y su tono: se dibujan todas juntas (mergeTower)
  const TORRE = 'models/torre/';
  const towerMat = (tint) => new THREE.MeshStandardMaterial({ map: new THREE.Texture(), bumpMap: new THREE.Texture(), color: tint });
  // postes: madera vieja verdosa y grisácea (el tono multiplica la textura clara del tronco)
  const postMat = towerMat(0x95aba9), postBackMat = towerMat(0x80938f);
  // travesaño de arriba, largueros y soportes en X: del mismo tono que los postes. El travesaño bajo el logo
  // (donde apoya la escalera) va marrón oscuro como la escalera
  const beamMat = towerMat(0xf3eee3), crossMat = towerMat(0x95aba9), crossMidMat = towerMat(0x674a39);
  const frameMat = towerMat(0x8a9f9c), braceMat = towerMat(0x95aba9);
  const railMat = towerMat(0x674a39), rungMat = towerMat(0x674a39); // escalera: marrón oscuro
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 1, 12).rotateZ(Math.PI / 2), beamMat);
  const postGeo = new THREE.CylinderGeometry(0.46, 0.5, 1, 14);
  const postL = new THREE.Mesh(postGeo, postMat); // postes delanteros (radio = escala X/Z)
  const postR = postL.clone();
  const postBackL = new THREE.Mesh(postGeo, postBackMat); // postes traseros
  const postBackR = postBackL.clone();
  const hLogGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 10).rotateZ(Math.PI / 2); // tronco horizontal: largo = escala X, grosor = Y/Z
  const vLogGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 8); // palo vertical: largo = escala Y, grosor = X/Z
  const crossTop = new THREE.Mesh(hLogGeo, crossMat); // travesaño de arriba, del que cuelga el logo
  const crossMid = new THREE.Mesh(hLogGeo, crossMidMat); // travesaño bajo el tronco
  // largueros/travesaños que cierran la torre atrás y a los costados (a altura del tronco y arriba)
  const towerFrames = Array.from({ length: 6 }, () => new THREE.Mesh(vLogGeo, frameMat));
  // soportes en "X" en la base (2 diagonales + 1 travesaño superior por cara: trasera, izquierda y derecha)
  const towerBraces = Array.from({ length: 9 }, () => new THREE.Mesh(vLogGeo, braceMat));
  const ladder = new THREE.Group(); // escalera apoyada en la torre (origen en el pie, +Y hacia arriba)
  const rails = [new THREE.Mesh(vLogGeo, railMat), new THREE.Mesh(vLogGeo, railMat)];
  // escalones: cuatro, cada uno hecho con la mitad de un tronco (lado curvo hacia el frente, cara plana contra los largueros)
  const HALF_LOG_R = 0.08; // = el radio del travesaño de arriba en pantallas anchas (ver `lk` en layout)
  const halfLogGeo = (() => {
    const half = new THREE.CylinderGeometry(HALF_LOG_R, HALF_LOG_R, 1, 16, 1, false, -Math.PI / 2, Math.PI).rotateZ(Math.PI / 2); // abulta hacia +Z (el frente)
    const flat = new THREE.PlaneGeometry(1, 2 * HALF_LOG_R).rotateY(Math.PI); // la cara plana (mira a -Z, hacia los largueros)
    const uv = flat.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), uv.getX(i)); // las vetas corren a lo largo del escalón
    return mergeGeometries([half, flat]);
  })();
  const LADDER_RUNGS = 4;
  const rungs = Array.from({ length: LADDER_RUNGS }, () => new THREE.Mesh(halfLogGeo, rungMat));
  ladder.add(...rails, ...rungs);
  gate.add(ladder);
  const towerParts = [beam, postL, postR, postBackL, postBackR, crossTop, crossMid, ...towerFrames, ...towerBraces];
  for (const o of towerParts) gate.add(o);
  // las piezas sueltas solo sirven de molde: se dibuja una sola pieza unida (mergeTower, al final de layout)
  for (const o of [...towerParts, ...rails, ...rungs]) o.visible = false;
  // mientras cargan las texturas, madera lisa del mismo tono
  const towerMerged = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ color: 0xa88a66, roughness: 0.9, metalness: 0, vertexColors: true }));
  const texLoader = new THREE.TextureLoader();
  Promise.all(['tronco_color', 'tronco_normal', 'tronco_rug'].map((n) => texLoader.loadAsync(TORRE + n + '.webp')))
    .then(([map, normalMap, roughnessMap]) => {
      map.colorSpace = THREE.SRGBColorSpace;
      for (const t of [map, normalMap, roughnessMap]) {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = maxAniso;
      }
      Object.assign(towerMerged.material, { map, normalMap, roughnessMap, roughness: 1 });
      towerMerged.material.color.set(0xffffff);
      towerMerged.material.normalScale.set(1.2, 1.2);
      towerMerged.material.needsUpdate = true;
    })
    .catch((e) => console.warn('No se pudo cargar la madera de la torre', e));
  towerMerged.castShadow = towerMerged.receiveShadow = true; // también recibe sombra (la del tronco sobre los postes, etc.)
  gate.add(solid(towerMerged));
  /** Une todas las piezas de madera de la torre y la escalera en una sola malla: cada pieza conserva su
   *  repetición de textura (pasada a sus coordenadas) y su tono (como color de vértice) */
  function mergeTower() {
    gate.updateMatrixWorld(true);
    const inv = gate.matrixWorld.clone().invert(), m = new THREE.Matrix4(), tint = new THREE.Color();
    const geos = [...towerParts, ...rails, ...rungs].map((o) => {
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      g.applyMatrix4(m.multiplyMatrices(inv, o.matrixWorld));
      const { repeat, offset } = o.material.map;
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * repeat.x + offset.x, uv.getY(i) * repeat.y + offset.y);
      tint.copy(o.material.color);
      const col = new Float32Array(uv.count * 3);
      for (let i = 0; i < uv.count; i++) tint.toArray(col, i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k);
      g.clearGroups();
      return g;
    });
    const merged = mergeGeometries(geos);
    for (const g of geos) g.dispose();
    towerMerged.geometry.dispose();
    towerMerged.geometry = merged;
  }

  const gatePosts = Array.from({ length: 4 }, () => ({ x: 0, z: -DEPTH, r: 0.3 }));
  colliders.push(...gatePosts);
  const towerBlock = []; // la planta de la torre y de la escalera (se rehace en layout: cambia con el ancho de la pantalla)
  for (const b of [BASES.red, BASES.blue]) colliders.push({ x: b.x, z: b.z, r: 0.25 }); // mástiles de las banderas
  colliders.push({ x: -2.1, z: -26.6, r: 0.3 }, { x: 2.1, z: -26.6, r: 0.3 }); // postes del cartel de Juegos
  {
    // cabaña: se entra por las puertas (las paredes frenan, también debajo de las ventanas); afuera, la mesa del
    // frasco, los dos barriles y los postes del cartel
    const st = STATIONS.reservas, c = Math.cos(st.rot), s = Math.sin(st.rot);
    const world = (lx, lz) => ({ x: st.prop[0] + lx * c + lz * s, z: st.prop[1] - lx * s + lz * c });
    for (const p of cabinWalls()) {
      if (!p.low) continue;
      const w = world(p.x, p.z);
      colliders.push(...boxColliders(w.x, w.z, p.w / 2, p.d / 2, st.rot, 0.25));
    }
    const tz = CABIN_HOUSE.D / 2 + 1.25;
    const t = world(2.3, tz);
    colliders.push(...boxColliders(t.x, t.z, 0.85, 0.4, st.rot, 0.4)); // mesa
    for (const [lx, lz, r] of [[-2.7, CABIN_HOUSE.D / 2 + 1.1, 0.36], [-3.4, CABIN_HOUSE.D / 2 + 0.6, 0.36],
      [CABIN_SIGN.x - CABIN_SIGN.span / 2, CABIN_HOUSE.D / 2 + 1.9, 0.12], [CABIN_SIGN.x + CABIN_SIGN.span / 2, CABIN_HOUSE.D / 2 + 1.9, 0.12]]) {
      colliders.push({ ...world(lx, lz), r }); // barriles y postes del cartel
    }
  }
  {
    // puesto de mercado con su forma real: mostrador, pared de atrás, los cuatro postes y las cajas de cartón. Se puede
    // llegar caminando hasta pegado al mostrador para recargar bolitas y meterse por los costados al hueco entre el
    // mostrador y la pared, para cubrirse detrás del mostrador
    const st = STATIONS.tienda, c = Math.cos(st.rot), s = Math.sin(st.rot);
    const local = (lx, lz, hw, hd, cell = 0.5) =>
      colliders.push(...boxColliders(st.prop[0] + lx * c + lz * s, st.prop[1] - lx * s + lz * c, hw, hd, st.rot, cell));
    local(0, 0.95, 1.8, 0.425); // mostrador
    local(0, -1.25, 1.9, 0.05, 0.25); // pared de atrás (círculos chicos: no se comen el hueco)
    for (const [lx, lz] of [[-1.9, -1.2], [1.9, -1.2], [-1.9, 1.3], [1.9, 1.3]]) local(lx, lz, 0.08, 0.08); // postes
    local(2.45, 1.4, 0.3, 0.25); // cajas
    local(-2.5, 1.2, 0.3, 0.25);
  }

  const ropeMat = new THREE.MeshStandardMaterial({ color: 0xb59a6a, roughness: 1 });
  const ropeGeo = new THREE.CylinderGeometry(0.012, 0.012, 1, 6);
  // caja provisoria hasta que carga el cartel de tablas de Blender (mismos grupos: el frente es el material 4)
  let boardGeo = new THREE.BoxGeometry(1, 1 / BOARD_RATIO, 0.05);
  // cantos y parte de atrás de las tablas (misma madera que el frente, sin letras)
  const boardSideMat = new THREE.MeshStandardMaterial({ color: 0xa88a66, roughness: 0.9 });
  const boardMats = (front) => [boardSideMat, boardSideMat, boardSideMat, boardSideMat, front, boardSideMat];

  /* ---- modelos de Blender: tronco irregular (postes, travesaños, escalera) y cartel de tres tablas ---- */
  new GLTFLoader().loadAsync(TORRE + 'torre.glb').then((gltf) => {
    const byMat = {};
    gltf.scene.traverse((o) => { if (o.isMesh) byMat[o.material.name] = o.geometry; });
    const clean = (g) => {
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
      return g;
    };
    const log = clean(byMat.tronco);
    for (const o of [postL, postR, postBackL, postBackR]) o.geometry = log;
    beam.geometry = log.clone().scale(0.28, 1, 0.28).rotateZ(Math.PI / 2);
    const hLog = log.clone().rotateY(2.1).rotateZ(Math.PI / 2); // girado: así no se repiten los mismos bultos
    crossTop.geometry = crossMid.geometry = hLog;
    const vLog = log.clone().rotateY(4.2);
    for (const o of [...towerFrames, ...towerBraces, ...rails]) o.geometry = vLog;
    // cartel: el frente pasa a ser el grupo 4 y el resto el 0 (como en la caja)
    const sign = mergeGeometries([clean(byMat.frente), clean(byMat.madera)], true);
    sign.groups[0].materialIndex = 4;
    sign.groups[1].materialIndex = 0;
    boardGeo = sign;
    for (const b of boards) b.mesh.geometry = sign;
    for (const slot of Object.values(stations.slots)) if (slot.userData.sign) slot.userData.sign.geometry = sign;
    layout();
  }).catch((e) => console.warn('No se pudieron cargar la torre y los carteles de Blender', e));
  Promise.all([loadImage(TORRE + 'tabla_color.webp'), loadImage(TORRE + 'tabla_normal.webp')]).then(([color, normal]) => {
    if (!color || !normal) return;
    BOARD_IMGS.color = color;
    BOARD_IMGS.normal = normal;
    const side = new THREE.Texture(color), sideN = new THREE.Texture(normal);
    side.colorSpace = THREE.SRGBColorSpace;
    side.needsUpdate = sideN.needsUpdate = true;
    Object.assign(boardSideMat, { map: side, normalMap: sideN });
    boardSideMat.color.set(0xffffff);
    boardSideMat.needsUpdate = true;
    // se vuelven a dibujar los carteles con las tablas nuevas
    for (const b of boards) {
      drawBoard(b.canvas, b.label, b.ncanvas);
      b.tex.needsUpdate = b.ntex.needsUpdate = true;
      b.front.normalMap = b.ntex;
      b.front.needsUpdate = true;
    }
    if (blankTex) {
      drawBoard(blankTex.image, '', blankNormal.image);
      blankTex.needsUpdate = blankNormal.needsUpdate = true;
      for (const b of boards) { b.frontBlank.normalMap = blankNormal; b.frontBlank.needsUpdate = true; }
    }
  });

  const boards = [];
  function createBoard(key) {
    const pivot = new THREE.Group();
    const rig = new THREE.Group();
    pivot.add(rig);
    const cnv = document.createElement('canvas');
    cnv.width = 1024;
    cnv.height = 400;
    const tex = new THREE.CanvasTexture(cnv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = sharpAniso; // texto del cartel siempre nítido
    // relieve del frente (tablas + letras hundidas): se dibuja junto con el texto
    const ncnv = document.createElement('canvas');
    ncnv.width = cnv.width;
    ncnv.height = cnv.height;
    const ntex = new THREE.CanvasTexture(ncnv);
    const ready = !!BOARD_IMGS.normal;
    const front = new THREE.MeshStandardMaterial({ map: tex, normalMap: ready ? ntex : null, roughness: 0.88, emissive: 0xffb347, emissiveMap: tex, emissiveIntensity: 0 });
    // versión sin texto: cuando el nombre se dibuja en HTML encima (pantallas pequeñas)
    const frontBlank = new THREE.MeshStandardMaterial({ map: blankBoardTex(), normalMap: ready ? blankNormal : null, roughness: 0.88, emissive: 0xffb347, emissiveMap: blankBoardTex(), emissiveIntensity: 0 });
    const labelEl = document.createElement('span');
    labelEl.className = 'board-label';
    labelEl.setAttribute('aria-hidden', 'true');
    labelLayer.append(labelEl);
    const mesh = new THREE.Mesh(boardGeo, boardMats(front));
    const ropeN = 0.18, hN = 1 / BOARD_RATIO;
    mesh.position.y = -(ropeN + hN / 2);
    mesh.castShadow = true;
    mesh.userData = { section: key, dynamic: true };
    rig.add(mesh);
    for (const x of [-0.38, 0.38]) {
      const r = new THREE.Mesh(ropeGeo, ropeMat);
      r.scale.y = ropeN + 0.02;
      r.position.set(x, -ropeN / 2, 0);
      rig.add(r);
    }
    gate.add(pivot);
    solid(mesh);
    const b = { key, pivot, rig, mesh, canvas: cnv, tex, ncanvas: ncnv, ntex, front, frontBlank, labelEl, label: null, swing: 0, swingV: 0, phase: R(0, 6), hover: 0, emPerChar: 0.6 };
    boards.push(b);
    return b;
  }

  /* ---- nombres de los carteles en HTML (nítidos en pantallas pequeñas) ---- */
  const labelLayer = document.createElement('div');
  labelLayer.id = 'board-labels';
  labelLayer.hidden = true;
  canvas.after(labelLayer);
  let blankTex = null, blankNormal = null;
  function blankBoardTex() {
    if (!blankTex) {
      const c = document.createElement('canvas'), nc = document.createElement('canvas');
      c.width = nc.width = 1024;
      c.height = nc.height = 400;
      drawBoard(c, '', nc);
      blankTex = new THREE.CanvasTexture(c);
      blankTex.colorSpace = THREE.SRGBColorSpace;
      blankTex.anisotropy = sharpAniso;
      blankNormal = new THREE.CanvasTexture(nc);
    }
    return blankTex;
  }
  const measureCtx = document.createElement('canvas').getContext('2d');
  /** ancho del texto (en «em») para ajustar la letra al cartel como en la textura */
  function textEm(text) {
    measureCtx.font = '100px "Germania One", Impact, serif';
    return Math.max(1, measureCtx.measureText(text.toUpperCase()).width / 100);
  }
  let htmlLabels = false; // se decide en layout(): móvil o pantalla vertical
  let labelsOn = false;
  function setLabels(on) {
    if (on === labelsOn) return;
    labelsOn = on;
    labelLayer.hidden = !on;
    for (const b of boards) b.mesh.material[4] = on ? b.frontBlank : b.front;
  }
  const lc = new THREE.Vector3(), lr = new THREE.Vector3(), lu = new THREE.Vector3();
  const lf = new THREE.Vector3();
  function updateLabels() {
    const W = canvas.clientWidth, H = canvas.clientHeight;
    camera.getWorldDirection(lf);
    const hN = 1 / BOARD_RATIO;
    let common = Infinity; // todos los nombres con la misma letra: la del que menos entra
    for (const b of boards) {
      b.mesh.updateWorldMatrix(true, false);
      // centro, borde derecho y borde superior de la cara frontal, proyectados a la pantalla
      lc.set(0, 0, 0.026).applyMatrix4(b.mesh.matrixWorld);
      const inFront = tmpV.copy(lc).sub(camera.position).dot(lf) > 0.2; // al caminar, un cartel puede quedar a la espalda
      b.labelEl.style.display = inFront ? '' : 'none';
      if (!inFront) continue;
      lc.project(camera);
      lr.set(0.5, 0, 0.026).applyMatrix4(b.mesh.matrixWorld).project(camera);
      lu.set(0, hN / 2, 0.026).applyMatrix4(b.mesh.matrixWorld).project(camera);
      const x = (lc.x + 1) * W / 2, y = (1 - lc.y) * H / 2;
      const rx = (lr.x + 1) * W / 2 - x, ry = (1 - lr.y) * H / 2 - y;
      const ux = (lu.x + 1) * W / 2 - x, uy = (1 - lu.y) * H / 2 - y;
      const w = Math.hypot(rx, ry) * 2, h = Math.hypot(ux, uy) * 2;
      // la letra llena más el cartel que la del texto 3D (en el celular tiene que leerse bien)
      common = Math.min(common, h * 0.7, (w * 0.9) / b.emPerChar);
      const st = b.labelEl.style;
      st.width = w.toFixed(1) + 'px';
      st.height = h.toFixed(1) + 'px';
      st.transform = `translate(${(x - w / 2).toFixed(1)}px, ${(y - h / 2).toFixed(1)}px) rotate(${Math.atan2(ry, rx).toFixed(4)}rad)`;
    }
    if (common < Infinity) labelLayer.style.fontSize = common.toFixed(1) + 'px';
  }

  // escudo
  const shield = { pivot: new THREE.Group(), body: new THREE.Group(), swing: 0, swingV: 0 };
  const shieldCanvas = document.createElement('canvas');
  shieldCanvas.width = shieldCanvas.height = 1024;
  const shieldTex = new THREE.CanvasTexture(shieldCanvas);
  shieldTex.colorSpace = THREE.SRGBColorSpace;
  shieldTex.anisotropy = sharpAniso; // logo siempre nítido
  {
    // color < blanco atenúa el brillo del escudo (logo); roughness alta = sin reflejos
    const face = new THREE.Mesh(new THREE.CircleGeometry(1, 72), new THREE.MeshStandardMaterial({ map: shieldTex, color: 0xa8a29a, roughness: 0.92, envMapIntensity: 0.6 }));
    face.position.z = 0.05;
    face.userData = { shield: true, dynamic: true };
    const back = new THREE.Mesh(new THREE.CircleGeometry(1, 48).rotateY(Math.PI), woodMat);
    back.position.z = -0.05;
    const side = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.1, 72, 1, true).rotateX(Math.PI / 2), logMat);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(1, 0.035, 8, 72), new THREE.MeshStandardMaterial({ color: 0x4a4440, metalness: 0.9, roughness: 0.45 }));
    rim.position.z = 0.05;
    shield.body.add(face, back, side, rim);
    shield.body.traverse((o) => o.isMesh && (o.castShadow = true));
    shield.chains = [new THREE.Mesh(ropeGeo, ropeMat), new THREE.Mesh(ropeGeo, ropeMat)];
    shield.pivot.add(shield.body, ...shield.chains);
    gate.add(shield.pivot);
    solid(face);
    shield.face = face;
  }

  /* ==========================================================================
     Césped que se mueve con el viento
     Miles de mechones (dos planos cruzados con transparencia) sobre el suelo verde. El viento se calcula en la
     GPU: la punta de cada mechón se inclina hacia donde sopla y oscila con ráfagas lentas que cruzan el campo
     (la base queda quieta). No son blancos (no están en `solids`): los disparos siguen cayendo en el suelo.
     ========================================================================== */
  const grassUni = {
    uTime: { value: 0 },
    // con «reducir movimiento» activado en el sistema, el pasto queda quieto
    uWind: { value: typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1 },
  };
  {
    const card = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0); // ancho = escala X, alto = escala Y; la base en el suelo
    const tuftGeo = mergeGeometries([card, card.clone().rotateY(Math.PI / 2)]);
    // calidad baja en todos los equipos (material simple, sin bordes suavizados): el pasto es lo que más se repite
    const grassMat = new THREE.MeshLambertMaterial({
      map: tuftTexture(maxAniso), side: THREE.DoubleSide, alphaTest: 0.45, color: new THREE.Color(1.12, 1.12, 1.12),
    });
    grassMat.onBeforeCompile = (shader) => {
      cloudUniforms(shader); // sombra de las nubes que pasan
      shader.uniforms.uTime = grassUni.uTime;
      shader.uniforms.uWind = grassUni.uWind;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\n' + WIND_GLSL)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vec2 iw = vec2( instanceMatrix[3][0], instanceMatrix[3][2] );
          float gust = windGust( iw ); // ráfagas que cruzan el campo, más fuertes o más suaves sin ritmo fijo
          float wob = sin( uTime * 2.1 + iw.x * 0.31 + iw.y * 0.23 ) * 0.6 + sin( uTime * 4.3 + iw.x * 0.83 - iw.y * 0.57 ) * 0.25;
          float h = uv.y; // 0 en la base, 1 en la punta: solo se mueve la parte alta
          float bend = ( gust * 0.75 + wob * gust * 0.5 ) * h * h * uWind * 0.16; // metros de desplazamiento en la punta
          // el viento sopla en una dirección fija del mundo (se pasa al espacio de cada mechón usando la inversa ortogonal)
          transformed += windToLocal( vec3( 0.85, -0.08 * h, 0.5 ) * bend );`);
      // el pasto se ilumina como una superficie horizontal, sin importar hacia dónde mire cada plano
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        '#include <normal_fragment_begin>\n          normal = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );');
    };

    const rg = mulberry32(31337); // generador propio: no altera la distribución del resto del escenario
    const Rg = (a, b) => a + (b - a) * rg();
    const MAXN = QUALITY.grass;
    const blades = new THREE.InstancedMesh(tuftGeo, grassMat, MAXN);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
    const up = new THREE.Vector3(0, 1, 0);
    const xLim = QUALITY.mobile ? 24 : 42, zMin = QUALITY.mobile ? -36 : -64, zMax = QUALITY.mobile ? 4 : 6;
    let n = 0;
    for (let tries = 0; n < MAXN && tries < MAXN * 8; tries++) {
      const x = Rg(-xLim, xLim), z = Rg(zMin, zMax);
      const dist = Math.hypot(x, z);
      if (dist < 2) continue; // nada pegado a la cámara
      if (rg() > clamp(1.25 - dist / 60, 0.15, 1)) continue; // más denso cerca, más ralo lejos
      if (inClearZone(x, z, 0.4)) continue; // estaciones
      let blocked = false;
      for (const o of colliders) {
        const dx = x - o.x, dz = z - o.z, rr = o.r + 0.25;
        if (dx * dx + dz * dz < rr * rr) { blocked = true; break; }
      }
      if (blocked) continue; // troncos, bidones, cajón…
      const w = Rg(0.5, 0.85);
      p.set(x, terrainHeight(x, z) - 0.02, z);
      q.setFromAxisAngle(up, Rg(0, Math.PI * 2));
      sc.set(w, Rg(0.3, 0.5), w);
      blades.setMatrixAt(n, m.compose(p, q, sc));
      const v = Rg(0.7, 1.05);
      blades.setColorAt(n, col.setRGB(v * 0.97, v, v * 0.85));
      n++;
    }
    blades.count = n;
    blades.receiveShadow = false; // el suelo ya recibe las sombras: no se recalculan por cada mechón
    blades.frustumCulled = false; // una sola llamada de dibujo y casi todo el campo está a la vista
    scene.add(blades);
  }

  // zoom de la mira (botón derecho del ratón, o el botón de la lupa en el celular): la vista se acerca ZOOM_X veces
  const ZOOM_X = 2.2;
  const ZOOM = { on: false, k: 0 }; // k: 0 = vista normal … 1 = acercada del todo (va de a poco)
  let baseFov = 55; // el ángulo de la cámara sin zoom (depende de la forma de la pantalla)
  const zoomedFov = () => 2 * THREE.MathUtils.radToDeg(Math.atan(Math.tan(THREE.MathUtils.degToRad(baseFov / 2)) / (1 + ZOOM.k * (ZOOM_X - 1))));
  let layoutInfo = { W: 1, H: 1 };
  function layout() {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    const aspect = w / h;
    camera.aspect = aspect;
    baseFov = aspect < 0.8 ? 72 : aspect < 1.3 ? 63 : 55;
    camera.fov = zoomedFov();
    camera.updateProjectionMatrix();

    const tanHalf = Math.tan(THREE.MathUtils.degToRad(baseFov / 2));
    const H = DEPTH * tanHalf;
    const W = H * aspect;
    layoutInfo = { W, H };
    const camY = HOME_POS.y;
    const n = boards.length || 1;
    // 0 = pantalla vertical (celular) … 1 = apaisada ancha: el diseño se adapta entre ambos extremos
    const a = clamp((aspect - 0.8) / 0.5, 0, 1);
    const mix = (vertical, wide) => vertical + (wide - vertical) * a;
    // altura del mundo a distancia DEPTH para una altura de pantalla (-1 abajo … 1 arriba), teniendo en cuenta la inclinación hacia arriba
    const yAt = (ndc) => camY + DEPTH * Math.tan(HOME_PITCH + Math.atan(ndc * tanHalf));
    const beamY = yAt(mix(0.76, 0.89)); // tronco del que cuelgan los carteles (arriba del encuadre para subir todo el menú)
    const topY = yAt(mix(0.95, 1.12)); // travesaño superior que cierra la torre por encima del tronco

    /* ----- torre: cuatro postes (dos adelante y dos detrás) + soportes en X en la base ----- */
    // medio ancho de la torre (hasta el borde exterior de los postes). En el celular la pantalla es angosta pero alta:
    // se ensancha para que la torre guarde la proporción robusta de la PC (si no, queda flaca y el escudo sobresale)
    const tw = W * mix(0.27, 0.165);
    const pw = tw * 0.30; // grosor de cada poste (permite distinguir los traseros detrás de los delanteros)
    const postX = tw - pw / 2; // eje de cada poste
    const gap = 2 * (tw - pw); // hueco entre postes
    const towerD = Math.max(2 * postX, 2.5); // profundidad de la torre hacia atrás
    const backZ = -DEPTH - towerD;
    const postH = yAt(1.35);
    const postLayout = [
      [postL, -postX, -DEPTH],
      [postR, postX, -DEPTH],
      [postBackL, -postX, backZ],
      [postBackR, postX, backZ],
    ];
    postLayout.forEach(([p, x, z], idx) => {
      p.scale.set(pw, postH, pw);
      p.position.set(x, postH / 2, z);
      Object.assign(gatePosts[idx], { x, z, r: pw / 2 + 0.1 });
    });
    // el tronco atraviesa el frente de la torre de lado a lado y termina cerca de los bordes de la pantalla
    const beamLen = 2 * Math.min(W * 0.97, 11);
    beam.scale.set(beamLen, 1, 1);
    beam.position.set(0, beamY + 0.1, -DEPTH);
    // travesaños frontales entre los postes (por delante de ellos)
    const cbT = Math.min(0.2, pw * 0.55);
    crossTop.scale.set(2 * postX, cbT, cbT);
    crossTop.position.set(0, topY, -DEPTH + 0.34);
    // logo central colgado debajo del tronco principal, despejado del botón superior del voucher
    const shieldY = yAt(mix(0.4, 0.48));
    const Rs = Math.min(W * mix(0.17, 0.1), 1.9, (beamY - shieldY) * 0.45);
    const chainLen = Math.max(0.25, beamY - shieldY - Rs);
    const midY = shieldY - Rs - Math.max(0.18, 0.04 * H);
    crossMid.scale.set(2 * postX, cbT * 0.8, cbT * 0.8);
    crossMid.position.set(0, midY, -DEPTH + 0.3);
    // Helper para ubicar troncos entre dos puntos 3D (travesaños de la torre y cruces en X)
    const strutA = new THREE.Vector3(), strutB = new THREE.Vector3(), strutDir = new THREE.Vector3();
    const UP_AXIS = new THREE.Vector3(0, 1, 0);
    const placeStrut = (mesh, ax, ay, az, bx, by, bz, thick) => {
      strutA.set(ax, ay, az);
      strutB.set(bx, by, bz);
      strutDir.subVectors(strutB, strutA);
      const len = strutDir.length();
      mesh.position.addVectors(strutA, strutB).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(UP_AXIS, strutDir.normalize());
      mesh.scale.set(thick, len, thick);
      return len;
    };
    const frameSpecs = [
      [-postX, beamY + 0.1, backZ, postX, beamY + 0.1, backZ, cbT * 1.15], // viga trasera a altura del tronco
      [-postX, topY, backZ, postX, topY, backZ, cbT], // travesaño trasero superior
      [-postX, beamY + 0.1, -DEPTH, -postX, beamY + 0.1, backZ, cbT * 1.1], // lateral izq. medio
      [postX, beamY + 0.1, -DEPTH, postX, beamY + 0.1, backZ, cbT * 1.1], // lateral der. medio
      [-postX, topY, -DEPTH, -postX, topY, backZ, cbT], // lateral izq. superior
      [postX, topY, -DEPTH, postX, topY, backZ, cbT], // lateral der. superior
    ];
    let frameLenRef = 1;
    frameSpecs.forEach((s, i) => { frameLenRef = Math.max(frameLenRef, placeStrut(towerFrames[i], ...s)); });
    // soportes en forma de "X" en la base (cara trasera y ambos costados) para estabilizar la torre
    const braceH = Math.min(midY * 0.34, 1.55), braceY0 = 0.08, braceT = cbT * 0.9, off = braceT * 0.32;
    const braceSpecs = [
      // cara trasera
      [-postX, braceY0, backZ + off, postX, braceH, backZ + off],
      [postX, braceY0, backZ - off, -postX, braceH, backZ - off],
      [-postX, braceH, backZ, postX, braceH, backZ],
      // costado izquierdo
      [-postX - off, braceY0, -DEPTH, -postX - off, braceH, backZ],
      [-postX + off, braceY0, backZ, -postX + off, braceH, -DEPTH],
      [-postX, braceH, -DEPTH, -postX, braceH, backZ],
      // costado derecho
      [postX + off, braceY0, -DEPTH, postX + off, braceH, backZ],
      [postX - off, braceY0, backZ, postX - off, braceH, -DEPTH],
      [postX, braceH, -DEPTH, postX, braceH, backZ],
    ];
    let braceLenRef = 1;
    braceSpecs.forEach((s, i) => { braceLenRef = Math.max(braceLenRef, placeStrut(towerBraces[i], ...s, braceT)); });
    // la textura se repite según el tamaño de cada pieza: un «azulejo» mide el doble de largo que la vuelta del tronco
    const tile = (m, length, diameter) => { m.map.repeat.set(1, length / (2 * Math.PI * diameter)); m.bumpMap.repeat.copy(m.map.repeat); };
    tile(postMat, postH, pw);
    tile(postBackMat, postH, pw);
    tile(beamMat, beamLen, 0.28);
    tile(crossMat, 2 * postX, cbT);
    tile(crossMidMat, 2 * postX, cbT * 0.8);
    tile(frameMat, frameLenRef, cbT);
    tile(braceMat, braceLenRef, braceT);
    // escalera apoyada: el pie más adelantado para que baje más y tenga mayor inclinación; la punta descansa en crossMid debajo del logo
    const ladW = Math.max(0.4, gap * 0.72);
    const topZ = -DEPTH + 0.42, baseZ = -DEPTH + mix(2.8, 3.4);
    const ladLen = Math.hypot(midY, baseZ - topZ);
    ladder.position.set(0, 0, baseZ);
    ladder.rotation.x = -Math.atan2(baseZ - topZ, midY);
    // escalones un 30 % más gruesos que el travesaño de arriba (`lk` = 1 si coincidieran); los largueros, del mismo grosor que los escalones
    // y pegados a su cara plana (por detrás); los escalones sobresalen un poco a cada lado
    const lk = 1.3 * (cbT * 0.8) / (2 * HALF_LOG_R);
    const ladD = 2 * HALF_LOG_R * lk; // grosor de escalones y largueros
    rails.forEach((r, i) => { r.scale.set(ladD, ladLen, ladD); r.position.set((i ? 1 : -1) * ladW / 2, ladLen / 2, -ladD / 2); });
    rungs.forEach((r, i) => { r.scale.set(ladW + ladD + 0.1 * lk, lk, lk); r.position.set(0, (ladLen * (i + 1)) / (LADDER_RUNGS + 1), 0); });
    tile(railMat, ladLen, ladD);
    tile(rungMat, ladW + ladD + 0.1 * lk, ladD);
    // nadie atraviesa la torre (entre los cuatro postes, cerrada por los soportes en X) ni la escalera. La zona
    // bloqueada cubre los postes enteros y un margen alrededor, para que ni el cuerpo ni la marcadora rocen los troncos
    for (const c of towerBlock) colliders.splice(colliders.indexOf(c), 1);
    towerBlock.length = 0;
    const TOWER_PAD = 0.25;
    towerBlock.push(
      ...boxColliders(0, -DEPTH - towerD / 2, postX + pw / 2 + TOWER_PAD, towerD / 2 + pw / 2 + TOWER_PAD),
      ...boxColliders(0, (baseZ - DEPTH) / 2 + TOWER_PAD / 2, (ladW + ladD) / 2 + TOWER_PAD, (baseZ + DEPTH) / 2 + TOWER_PAD / 2)
    );
    colliders.push(...towerBlock);

    /* ----- carteles: la mitad a cada lado de la torre, colgados del tronco ----- */
    const nL = Math.floor(n / 2), nR = n - nL;
    // celular parado: los carteles ocupan casi todo el tronco y cuelgan por delante de los postes de la torre
    // (más grandes y legibles); solo queda libre el centro, donde cuelgan las cadenas del escudo
    const overTower = aspect < 0.8;
    const xin = overTower ? Rs * 0.5 : tw + W * 0.035, xout = Math.min(W * 0.97, 11);
    const signZ = overTower ? pw / 2 + 0.1 : 0; // adelante de los postes y del tronco
    const slotL = nL ? (xout - xin) / nL : 0, slotR = (xout - xin) / nR;
    const slot = Math.min(nL ? slotL : slotR, slotR);
    const bw = clamp(slot * mix(0.96, 0.8), 0.5, 2.6); // en el celular los carteles casi se tocan: más grandes y legibles
    boards.forEach((b, i) => {
      const x = i < nL ? -xout + slotL * (i + 0.5) : xin + slotR * (i - nL + 0.5);
      b.pivot.position.set(x, beamY, -DEPTH + signZ);
      b.rig.scale.setScalar(bw);
    });
    // dónde terminan los carteles en la pantalla (px desde arriba): en el celular los botones de jugar van justo debajo
    // (style.css, --signs-bottom) para no taparlos. Borde de abajo del cartel: soga + alto del cartel, por su escala
    if (boards.length) {
      const bottomY = beamY - (0.18 + 1 / BOARD_RATIO) * bw;
      const ndc = Math.tan(Math.atan((bottomY - camY) / (DEPTH - signZ)) - HOME_PITCH) / tanHalf;
      document.documentElement.style.setProperty('--signs-bottom', `${Math.round(((1 - ndc) / 2) * h)}px`);
    }

    /* ----- logo colgante desde el tronco principal, en el centro de la torre ----- */
    shield.pivot.position.set(0, beamY, -DEPTH + 0.36);
    shield.body.scale.setScalar(Rs);
    shield.body.position.set(0, -(chainLen + Rs), 0);
    const ax = Rs * 0.3;
    const chainBottom = chainLen + Rs - Math.sqrt(Math.max(0, Rs * Rs - ax * ax));
    shield.chains.forEach((c, i) => {
      c.scale.set(1.4, chainBottom, 1.4);
      c.position.set((i ? 1 : -1) * Math.max(0.04, ax), -chainBottom / 2, 0);
    });

    positionGun();
    if (WALK.active) centerCrosshair();
    links.layout(camera, HOME_POS.y, HOME_PITCH);
    htmlLabels = QUALITY.mobile || camera.aspect < 1;
    // el encuadre de la estación depende del ancho de pantalla
    if (mode === 'station' && currentStation) stationPose = poseFor(currentStation);
    mergeTower();
  }

  async function refresh(c) {
    const order = c.order || Object.keys(c.sections);
    order.forEach((key, i) => {
      const b = boards[i] || createBoard(key);
      b.key = key;
      b.mesh.userData.section = key;
      const label = c.sections[key]?.label || key;
      if (label !== b.label) {
        b.label = label;
        drawBoard(b.canvas, label, b.ncanvas);
        b.labelEl.textContent = label;
        b.emPerChar = textEm(label);
        b.tex.needsUpdate = b.ntex.needsUpdate = true;
      }
      // copia del cartel en la estación de la sección (comparte textura)
      const slot = stations.slots[key];
      if (slot && !slot.userData.sign) {
        const sign = new THREE.Mesh(boardGeo, boardMats(b.front));
        sign.castShadow = true;
        slot.add(sign);
        slot.userData.sign = sign;
      }
    });
    if (c.site.logo !== shield.logoSrc) {
      shield.logoSrc = c.site.logo;
      const img = await loadImage(mediaUrl(c.site.logo));
      drawShield(shieldCanvas, img);
      shieldTex.needsUpdate = true;
      stations.drawBanner(img);
    }
    links.refresh(c.site || {});
    layout();
  }

  /* ==========================================================================
     Marcadora
     ========================================================================== */
  const gunPivot = new THREE.Group();
  const gunRecoil = new THREE.Group();
  // se empieza con la marcadora procedural y se sustituye por el rifle en cuanto carga
  let { root: gunModel, muzzle } = buildMarker();
  gunRecoil.add(gunModel);
  let fpAvatar = null; // colores del perfil del jugador (arma, tolva y guantes); null = los de fábrica
  loadRifleTemplate()
    .then((tpl) => {
      const real = rifleFromTemplate(tpl);
      dressFirstPerson(real.root, fpAvatar);
      real.root.scale.copy(gunModel.scale);
      gunRecoil.remove(gunModel);
      gunRecoil.add(real.root);
      gunModel = real.root;
      muzzle = real.muzzle;
    })
    .catch((e) => console.warn('Rifle no disponible, se usa la marcadora procedural.', e));
  // el exhibidor de la Tienda sigue con la Bravo One
  loadMarkerTemplate()
    .then((tpl) => stations.swapRack(tpl))
    .catch((e) => console.warn('Modelo de marcadora no disponible para el exhibidor.', e));
  gunPivot.add(gunRecoil);
  camera.add(gunPivot);

  function positionGun() {
    const d = 0.62;
    const h = d * Math.tan(THREE.MathUtils.degToRad(baseFov / 2));
    const w = h * camera.aspect;
    const portrait = camera.aspect < 0.8;
    gunPivot.position.set(w * (portrait ? 0.42 : 0.4), -h * (portrait ? 0.52 : 0.55), -d);
    gunPivot.userData.base = gunPivot.position.clone();
    gunModel.scale.setScalar(portrait ? 0.62 : 0.74);
  }

  /* ==========================================================================
     Interacción
     ========================================================================== */
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2(0, 0.7);
  const aimPoint = new THREE.Vector3(0, 6.2, -DEPTH);
  let pointerActive = false;
  let pointerDirty = true;
  let hovered = null;

  /* ----- texto sobre las placas de redes y de ubicación al apuntarles ----- */
  const LINK_TIPS = {
    map: 'Ver ubicación', whatsapp: 'Escribinos por WhatsApp', instagram: 'Seguinos en Instagram',
    facebook: 'Seguinos en Facebook', tiktok: 'Seguinos en TikTok',
  };
  const linkTip = document.createElement('div');
  linkTip.id = 'link-tip';
  linkTip.setAttribute('aria-hidden', 'true');
  canvas.after(linkTip);
  let linkKind = null;
  const tipBox = new THREE.Box3(), tipV = new THREE.Vector3();
  function setLinkTip(kind) {
    if (kind === linkKind) return;
    linkKind = kind;
    linkTip.classList.toggle('on', !!kind);
    if (kind) { linkTip.textContent = LINK_TIPS[kind] || kind; placeLinkTip(); }
  }
  /** Lo coloca centrado justo por encima del ícono (las placas se balancean: se recalcula cada cuadro) */
  function placeLinkTip() {
    const obj = links.anchor(linkKind);
    if (!obj || (mode !== 'home' && !WALK.active)) return setLinkTip(null);
    tipBox.setFromObject(obj);
    tipV.set((tipBox.min.x + tipBox.max.x) / 2, tipBox.max.y, (tipBox.min.z + tipBox.max.z) / 2).project(camera);
    const r = canvas.getBoundingClientRect();
    const w = linkTip.offsetWidth, h = linkTip.offsetHeight;
    const x = Math.min(Math.max(r.left + ((tipV.x + 1) / 2) * r.width, w / 2 + 8), innerWidth - w / 2 - 8);
    const y = r.top + ((1 - tipV.y) / 2) * r.height - 14; // 14 px de aire: queda por encima del aro dorado
    linkTip.style.transform = `translate(${(x - w / 2).toFixed(1)}px, ${(y - h - 7).toFixed(1)}px)`;
  }
  let navigating = false;
  let burstLeft = 0; // bolitas que faltan de la ráfaga en curso
  let shotCount = 0;
  let running = true;
  const tmpV = new THREE.Vector3();
  const tmpQ = new THREE.Quaternion();
  const curQ = new THREE.Quaternion();

  /* ----- modos de cámara: 'home' (portada), 'travel' (viajando), 'station' (en una sección) ----- */
  let mode = 'home';
  let currentStation = null;
  let stationPose = null;
  let tween = null;
  let gunAway = 0;
  const parallax = { x: 0, y: 0 };
  const UP = new THREE.Vector3(0, 1, 0);
  const homeQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(HOME_PITCH, 0, 0, 'YXZ'));

  /* ----- recorrer el campo (modo caminar) -----
     La cámara se mueve a pie por el campo (WASD / palanca izquierda) y se gira con el ratón o la palanca derecha;
     la mira queda en el centro de la pantalla. Los obstáculos (árboles, neumáticos, empalizada…) frenan el paso. */
  const WALK = { active: false, x: 0, z: 0, yaw: 0, pitch: 0, mx: 0, my: 0, vx: 0, vz: 0, bob: 0, aimT: 0, speed: 0 };
  const WALK_SPEED = 3.4; // m/s a palanca completa
  const WALK_LIMIT = FIELD.r; // el campo es una elipse (x/1.3, z+16): no se sale de ella
  const PLAYER_R = 0.35;
  const YAW_MAX = 1.5; // ±86° respecto al frente (detrás del jugador no hay escenario)
  const PITCH_MIN = -0.6, PITCH_MAX = 0.5;
  const walkEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const walkApi = { onChange: null }; // la interfaz (walk.js) se entera cuando el modo termina por su cuenta

  /* ----- vista y postura: en primera persona ('fp') o desde atrás de tu soldado ('tp'), y agachado -----
     Agachado no se camina: la cámara (o tu soldado) baja detrás del tacho o la tarima y las bolas que pasan por
     encima no te pegan. Volver a moverte te levanta (si ya venías moviéndote al agacharte, primero hay que soltar). */
  const VIEW = { mode: 'fp', crouch: false, crouchHold: false, crouchK: 0, camDist: 0, eyeK: 1 };
  try { if (localStorage.getItem('vp_vista') === 'tp') VIEW.mode = 'tp'; } catch { /* sin almacenamiento */ }
  // primera persona: los ojos a 1,65 m del piso, como un adulto (el soldado mide 1,90 con el casco). La portada mira
  // desde más abajo (HOME_POS); al empezar a caminar la vista sube de a poco
  const EYE = 1.65;
  const CROUCH_DROP = 0.65; // agachado, los ojos quedan a 1 m (debajo del marco de las ventanas de la cabaña)
  const COVER_NEAR = 1.8; // a esta distancia de un tacho o una tarima se ofrece agacharse (celular)
  // cámara de la vista de atrás: por encima del hombro derecho, mirando hacia donde apunta la mira
  const TP = { back: 2.6, side: 0.55, up: 0.28, head: 1.6, headLow: 1.0, minDist: 0.5 };
  /* Salto (barra espaciadora): sube y baja ~30 cm en JUMP_AIR segundos, siguiendo la dirección en la que venías;
     al caer amortigua (el clip «saltar»: arriba con las piernas recogidas, las estira, toca el piso y flexiona) */
  const JUMP_AIR = 0.5;
  const JUMP_G = 9.8;
  const JUMP_V0 = (JUMP_G * JUMP_AIR) / 2;
  const JUMP_LAND = JUMP_CLIP.end - JUMP_CLIP.land; // amortiguar en el piso
  const JUMP_STRETCH = JUMP_CLIP.land - JUMP_CLIP.fall; // estirar las piernas antes de tocar el piso
  const JUMP = { t: -1, y: 0, dip: 0, clip: 0, w: 0 };
  function startJump() {
    if (!WALK.active || team.playerOut || JUMP.t >= 0) return false;
    VIEW.crouch = VIEW.crouchHold = false; // agachado: se para y salta
    JUMP.t = 0;
    return true;
  }
  /** Avanza el salto: altura, hundida de la cámara al caer y cuadro del clip */
  function updateJump(dt) {
    if (JUMP.t < 0) return;
    if (team.playerOut) { JUMP.t = -1; JUMP.y = JUMP.dip = JUMP.w = 0; return; }
    const t = (JUMP.t += dt);
    const up = JUMP_AIR - JUMP_STRETCH; // hasta acá arriba con las piernas recogidas
    if (t < JUMP_AIR) {
      JUMP.y = JUMP_V0 * t - (JUMP_G * t * t) / 2;
      JUMP.dip = 0;
      JUMP.clip = t < up ? (t / up) * JUMP_CLIP.top : JUMP_CLIP.fall + ((t - up) / JUMP_STRETCH) * (JUMP_CLIP.land - JUMP_CLIP.fall);
      JUMP.w = Math.min(1, t / 0.12);
    } else if (t < JUMP_AIR + JUMP_LAND) {
      const tl = t - JUMP_AIR;
      JUMP.y = 0;
      JUMP.dip = Math.sin((Math.PI * tl) / JUMP_LAND) * 0.15;
      JUMP.clip = JUMP_CLIP.land + tl;
      JUMP.w = Math.min(1, (JUMP_LAND - tl) / 0.12);
    } else {
      JUMP.t = -1;
      JUMP.y = JUMP.dip = JUMP.w = 0;
    }
  }
  const tpHead = new THREE.Vector3(), tpDir = new THREE.Vector3(), tpRay = new THREE.Raycaster();
  /** Tu soldado (con los colores de Mi perfil) para la vista de atrás */
  const me = { s: null, holder: null, loading: null, heading: Math.PI, outT: -1, turned: false, shotAt: -1e9,
    spd: 0, run: false, back: false, aimDist: 30, aim: new THREE.Vector3() };
  const PACE_MAX = 1.15; // el paso puede ir hasta un 15 % más rápido que el natural (el resto, los pies se deslizan)
  const AIM_HOLD = 1.5; // segundos que sigue apuntando después de disparar mientras corre
  function loadMe() {
    me.loading ||= loadSoldier({ ally: true, shadows: QUALITY.mobile ? 'body' : true }).then(async (s) => {
      const h = new THREE.Group();
      h.name = 'vos';
      h.add(s.root);
      h.visible = false;
      scene.add(h);
      s.start();
      me.s = s;
      me.holder = h;
      await dressAvatar(s.root, fpAvatar);
    }).catch((e) => { console.warn('Tu soldado no está disponible', e); });
    return me.loading;
  }
  const tpOn = () => WALK.active && VIEW.mode === 'tp';
  const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
  /** Tu cuerpo para los disparos de la computadora: segmento a-b (radio r) y el punto al que apuntan.
      En primera persona es como siempre: una esfera un poco debajo de la cámara (que baja al agacharte). */
  const body = { a: new THREE.Vector3(), b: new THREE.Vector3(), r: 0.34, aim: new THREE.Vector3() };
  function playerBody() {
    // el mismo cuerpo en primera persona y desde atrás (y el mismo que el de los jugadores en línea)
    const g = standHeight(WALK.x, WALK.z), k = VIEW.crouchK;
    const j = JUMP.y - JUMP.dip;
    body.a.set(WALK.x, g + 0.4 + j, WALK.z);
    body.b.set(WALK.x, g + 1.45 - 0.75 * k + j, WALK.z);
    body.aim.set(WALK.x, g + 1.15 - 0.55 * k + j, WALK.z);
    body.r = 0.3;
    return body;
  }
  /** ¿Hay un tacho o una tarima al lado? */
  function nearCover() {
    if (!WALK.active || !team.active || team.playerOut) return false;
    return SHOP.behind(WALK.x, WALK.z) || drumSpots.some((c) => Math.hypot(c.x - WALK.x, c.z - WALK.z) < COVER_NEAR);
  }
  function setCrouch(on) {
    on = !!on && WALK.active && !team.playerOut;
    if (on === VIEW.crouch) return VIEW.crouch;
    VIEW.crouch = on;
    VIEW.crouchHold = on && Math.abs(WALK.mx) + Math.abs(WALK.my) > 0.05;
    return on;
  }
  function setView(m) {
    VIEW.mode = m === 'tp' ? 'tp' : 'fp';
    try { localStorage.setItem('vp_vista', VIEW.mode); } catch { /* sin almacenamiento */ }
    if (VIEW.mode === 'tp') loadMe();
    pointerDirty = true;
    return VIEW.mode;
  }
  /** Tu soldado sigue tu posición: corre hacia donde vas, apunta hacia la mira, se agacha y, eliminado, levanta la
      marcadora y vuelve caminando (como los de la computadora) */
  function updateMe(dt) {
    const show = tpOn() && !!me.s;
    if (me.holder) me.holder.visible = show;
    if (!show) return;
    const s = me.s;
    const g = standHeight(WALK.x, WALK.z);
    // velocidad suavizada: la medida cuadro a cuadro salta al rozar tachos y tarimas, y cambiaba de pose sin parar
    me.spd += (WALK.speed - me.spd) * Math.min(1, dt * 6);
    const speed = me.spd;
    const aimYaw = WALK.yaw + Math.PI; // el soldado mira hacia +Z; la cámara, hacia −Z
    const moveYaw = Math.atan2(WALK.vx, WALK.vz);
    let pace = speed, aiming = false;
    if (team.playerOut) {
      if (me.outT < 0) { me.outT = 0; me.turned = false; s.setOut(true, 1); }
      me.outT += dt;
      if (!me.turned && me.outT >= s.OUT.turned) { me.turned = true; me.heading += Math.PI; } // terminó la media vuelta
      if (me.turned && speed > 0.3) me.heading += angDiff(moveYaw, me.heading) * Math.min(1, dt * 8);
      // vuelve caminando con la mano en alto: vos vas más rápido que el paso de caminar
      pace = me.turned ? Math.min(speed, s.paceOf('walk') * PACE_MAX) : 0;
    } else {
      if (me.outT >= 0) { me.outT = -1; s.start(); }
      // corre hacia donde va (como los de la computadora, con la marcadora baja); para atrás no se da vuelta
      // con margen entre entrar y salir de cada estado, para que no titile cuando la velocidad o el ángulo rondan el límite
      me.run = me.run ? speed > 0.5 : speed > 1.2;
      const off = Math.abs(angDiff(moveYaw, aimYaw));
      me.back = me.run && (me.back ? off > 1.6 : off >= 1.9);
      const back = me.back;
      let want = aimYaw;
      if (me.run && !back) want = moveYaw;
      me.heading += angDiff(want, me.heading) * Math.min(1, dt * 10);
      s.crouch(VIEW.crouch);
      // apunta quieto, agachado, yendo para atrás o al disparar (corriendo, el paso de apuntar es corto y se veía acelerado)
      aiming = !me.run || VIEW.crouch || back || performance.now() - me.shotAt < AIM_HOLD * 1000;
      s.back(back); // para atrás corre de espaldas (mirando hacia la mira)
      pace = Math.min(speed, s.paceOf(back ? 'back' : aiming ? 'shoot' : 'run') * PACE_MAX);
    }
    me.holder.position.set(WALK.x, g - 0.03 + JUMP.y, WALK.z);
    s.jump(JUMP.clip, team.playerOut ? 0 : JUMP.w);
    me.holder.rotation.y = me.heading;
    me.holder.updateMatrixWorld(true);
    // apunta hacia el centro de la pantalla en cada cuadro (la mira se recalcula 15 veces por segundo: el torso iba a saltos)
    if (!team.playerOut) {
      me.aimDist += (Math.min(60, camera.position.distanceTo(aimPoint)) - me.aimDist) * Math.min(1, dt * 4);
      camera.getWorldDirection(me.aim).multiplyScalar(Math.max(me.aimDist, VIEW.camDist + 2)).add(camera.position);
      s.aimAt(me.aim, aiming);
    }
    s.update(dt, pace, 0.25);
  }

  function centerCrosshair() {
    const r = canvas.getBoundingClientRect();
    crosshair.style.transform = `translate(${r.left + r.width / 2}px, ${r.top + r.height / 2}px)`;
    crosshair.classList.add('visible');
  }
  function endWalk() {
    if (!WALK.active) return;
    setZoom(false, true);
    WALK.active = false;
    WALK.mx = WALK.my = WALK.vx = WALK.vz = 0;
    pointerActive = false;
    walkApi.onChange?.(false);
  }
  /** Empuja la posición fuera de los obstáculos y dentro del campo (el jugador se desliza por los bordes) */
  function resolveWalk(x, z) {
    const d = Math.hypot(x / 1.3, z + 16);
    if (d > WALK_LIMIT) { const k = WALK_LIMIT / d; x *= k; z = -16 + (z + 16) * k; }
    const others = squad.bodies(); // los jugadores de la computadora tampoco se atraviesan (ni los de verdad, en línea)
    if (teamApi.net) others.push(...teamApi.net.bodies());
    for (let it = 0; it < 2; it++) {
      for (const c of others.length ? colliders.concat(others) : colliders) {
        const dx = x - c.x, dz = z - c.z, rr = c.r + PLAYER_R;
        const d2 = dx * dx + dz * dz;
        if (d2 < rr * rr) {
          const dd = Math.sqrt(d2) || 1e-4;
          x = c.x + (dx / dd) * rr;
          z = c.z + (dz / dd) * rr;
        }
      }
    }
    return [x, z];
  }
  /** Zoom de la mira: on = acercar; now = sin transición */
  function setZoom(on, now = false) {
    ZOOM.on = !!on;
    if (now) { ZOOM.k = ZOOM.on ? 1 : 0; camera.fov = zoomedFov(); camera.updateProjectionMatrix(); }
  }
  function updateZoom(dt) {
    if (ZOOM.on && team.playerOut) ZOOM.on = false; // la mira queda puesta hasta sacarla, salvo que te eliminen
    const want = ZOOM.on && WALK.active && !team.playerOut ? 1 : 0;
    if (ZOOM.k === want) return;
    ZOOM.k += (want - ZOOM.k) * Math.min(1, dt * 14);
    if (Math.abs(want - ZOOM.k) < 0.01) ZOOM.k = want;
    camera.fov = zoomedFov();
    camera.updateProjectionMatrix();
  }
  function updateWalk(dt) {
    updateZoom(dt);
    const k = Math.min(1, dt * 9);
    // agachado: quieto; moverte te levanta
    const moving = Math.abs(WALK.mx) + Math.abs(WALK.my) > 0.05;
    if (VIEW.crouch && (team.playerOut || (moving && !VIEW.crouchHold))) VIEW.crouch = false;
    if (!moving) VIEW.crouchHold = false;
    VIEW.crouchK += ((VIEW.crouch ? 1 : 0) - VIEW.crouchK) * Math.min(1, dt * 9);
    const go = VIEW.crouch ? 0 : WALK_SPEED;
    const sy = Math.sin(WALK.yaw), cy = Math.cos(WALK.yaw);
    updateJump(dt);
    // en el aire sigue en la dirección y a la velocidad con que saltó
    if (!(JUMP.t >= 0 && JUMP.t < JUMP_AIR)) {
      // adelante = (-sen, -cos); derecha = (cos, -sen)
      WALK.vx += ((-sy * WALK.my + cy * WALK.mx) * go - WALK.vx) * k;
      WALK.vz += ((-cy * WALK.my - sy * WALK.mx) * go - WALK.vz) * k;
    }
    const [x, z] = resolveWalk(WALK.x + WALK.vx * dt, WALK.z + WALK.vz * dt);
    const speed = Math.hypot(x - WALK.x, z - WALK.z) / Math.max(dt, 1e-3);
    WALK.x = x;
    WALK.z = z;
    WALK.speed = speed < 0.05 ? 0 : speed;
    WALK.bob += speed * dt * 2.3; // balanceo de pasos según lo recorrido
    const g = standHeight(x, z);
    camera.quaternion.setFromEuler(walkEuler.set(WALK.pitch, WALK.yaw, 0, 'YXZ'));
    if (VIEW.mode !== 'tp') {
      const bob = JUMP.t >= 0 ? 0 : Math.sin(WALK.bob) * 0.028 * Math.min(1, speed / 2);
      VIEW.eyeK = Math.min(1, VIEW.eyeK + dt * 1.6);
      const eye = HOME_POS.y + (EYE - HOME_POS.y) * VIEW.eyeK * VIEW.eyeK * (3 - 2 * VIEW.eyeK);
      camera.position.set(x, eye + g - CROUCH_DROP * VIEW.crouchK + JUMP.y - JUMP.dip + bob, z);
      VIEW.camDist = 0;
      return;
    }
    // desde atrás: por encima del hombro derecho; si algo se mete en el medio, la cámara se acerca
    loadMe();
    tpHead.set(x, g + TP.head - (TP.head - TP.headLow) * VIEW.crouchK + JUMP.y * 0.7, z);
    const from = tmpV.set(1, 0, 0).applyQuaternion(camera.quaternion).multiplyScalar(TP.side).add(tpHead);
    tpDir.set(0, 0, 1).applyQuaternion(camera.quaternion).multiplyScalar(TP.back).add(new THREE.Vector3(0, TP.up, 0));
    let len = tpDir.length();
    tpDir.divideScalar(len);
    tpRay.set(from, tpDir);
    tpRay.far = len;
    const block = tpRay.intersectObjects(solids, false)[0];
    if (block) len = Math.max(TP.minDist, block.distance - 0.25);
    camera.position.copy(from).addScaledVector(tpDir, len);
    camera.position.y = Math.max(camera.position.y, standHeight(camera.position.x, camera.position.z) + 0.3);
    VIEW.camDist = camera.position.distanceTo(tpHead);
  }

  /* ----- espectador de una partida en línea (netgame.js): la cámara sigue a un jugador desde atrás o mira la
     cancha desde arriba, girando despacio. Se mueve suave de una a otra (al cambiar de jugador, se desliza). ----- */
  const SPEC = { on: false, target: null, pos: new THREE.Vector3(), look: new THREE.Vector3(), yaw: 0, orbit: 0, ready: false };
  const SPEC_CENTER = new THREE.Vector3(DIAMOND.cx, 0, DIAMOND.cz);
  const specRay = new THREE.Raycaster();
  const specWant = new THREE.Vector3(), specLook = new THREE.Vector3(), specHead = new THREE.Vector3(), specDir = new THREE.Vector3();
  function updateSpec(dt) {
    const T = SPEC.target;
    if (T) {
      // desde atrás y un poco arriba de su hombro, mirando hacia donde apunta (si algo se mete en el medio, se acerca)
      SPEC.yaw += Math.atan2(Math.sin(T.yaw - SPEC.yaw), Math.cos(T.yaw - SPEC.yaw)) * Math.min(1, dt * 3);
      const g = standHeight(T.x, T.z) + (T.y || 0);
      specHead.set(T.x, g + 1.7, T.z);
      specDir.set(Math.sin(SPEC.yaw) * 4.2, 1.3, Math.cos(SPEC.yaw) * 4.2);
      let len = specDir.length();
      specDir.divideScalar(len);
      specRay.set(specHead, specDir);
      specRay.far = len;
      const block = specRay.intersectObjects(solids, false)[0];
      if (block) len = Math.max(0.6, block.distance - 0.25);
      specWant.copy(specHead).addScaledVector(specDir, len);
      // los mástiles de las banderas son finitos (no frenan el rayo): si uno queda entre la cámara y el jugador (al
      // salir, cada uno arranca delante de su bandera), la cámara se corre a un costado para que no lo tape
      const bx = Math.sin(SPEC.yaw), bz = Math.cos(SPEC.yaw); // hacia atrás del jugador
      const rx = bz, rz = -bx; // a su costado
      const back = Math.hypot(specWant.x - T.x, specWant.z - T.z);
      for (const b of [BASES.red, BASES.blue]) {
        const along = (b.x - T.x) * bx + (b.z - T.z) * bz, side = (b.x - T.x) * rx + (b.z - T.z) * rz;
        if (along < 0.3 || along > back + 0.6 || Math.abs(side) > 0.55) continue;
        const shift = Math.max(-2.5, Math.min(2.5, (side + (side >= 0 ? -0.6 : 0.6)) * back / Math.max(0.5, along)));
        specWant.x += rx * shift; specWant.z += rz * shift;
      }
      specWant.y = Math.max(specWant.y, standHeight(specWant.x, specWant.z) + 0.4);
      // mirando un poco hacia abajo: el jugador queda en el medio de la pantalla (no tapado por la barra de abajo)
      specLook.set(T.x - Math.sin(SPEC.yaw) * 3.5, g + 0.8, T.z - Math.cos(SPEC.yaw) * 3.5);
    } else {
      // la cancha entera desde arriba, dando la vuelta muy despacio (una vuelta cada 2 minutos)
      SPEC.orbit += dt * (Math.PI * 2 / 120);
      specWant.set(SPEC_CENTER.x + Math.sin(SPEC.orbit) * 30, 24, SPEC_CENTER.z + Math.cos(SPEC.orbit) * 30);
      specLook.copy(SPEC_CENTER);
    }
    if (!SPEC.ready) { SPEC.ready = true; SPEC.pos.copy(specWant); SPEC.look.copy(specLook); }
    const k = 1 - Math.exp(-dt * (T ? 5 : 2));
    SPEC.pos.lerp(specWant, k);
    SPEC.look.lerp(specLook, k);
    camera.position.copy(SPEC.pos);
    camera.lookAt(SPEC.look);
  }

  function startWalk() {
    if (WALK.active) return true;
    if (mode !== 'home' || tween || navigating) return false;
    WALK.active = true;
    WALK.x = walkSpawn ? walkSpawn.x : HOME_POS.x;
    WALK.z = walkSpawn ? walkSpawn.z : HOME_POS.z;
    WALK.vx = WALK.vz = WALK.speed = 0;
    WALK.yaw = walkSpawn ? walkSpawn.yaw : 0;
    WALK.pitch = HOME_PITCH;
    VIEW.crouch = VIEW.crouchHold = false;
    VIEW.crouchK = 0;
    VIEW.eyeK = 0; // sale de la altura de la portada y sube a la de los ojos
    JUMP.t = -1;
    JUMP.y = JUMP.dip = JUMP.w = 0;
    me.heading = WALK.yaw + Math.PI;
    if (VIEW.mode === 'tp') loadMe();
    pointer.set(0, 0);
    pointerActive = true;
    pointerDirty = true;
    centerCrosshair();
    walkApi.onChange?.(true);
    return true;
  }
  /** Termina el recorrido y vuelve suavemente al pórtico de carteles */
  function stopWalk() {
    if (!WALK.active) return Promise.resolve(true);
    endWalk();
    return travel({ pos: HOME_POS.clone(), q: homeQ }, 'home');
  }
  function walkFire() {
    if (!WALK.active || navigating || mode !== 'home') return;
    fireBurst(true);
  }
  // (Object.assign copiaría el valor, no el getter)
  Object.defineProperty(walkApi, 'active', { get: () => WALK.active });
  /** ¿Está agachado? */
  Object.defineProperty(walkApi, 'crouched', { get: () => VIEW.crouch });
  /** Vista: 'fp' (primera persona) o 'tp' (desde atrás de tu soldado); se recuerda en este navegador */
  Object.defineProperty(walkApi, 'view', { get: () => VIEW.mode });
  /** ¿Con zoom de la mira? */
  Object.defineProperty(walkApi, 'zoomed', { get: () => ZOOM.on });
  Object.assign(walkApi, {
    pose: () => ({ x: WALK.x, z: WALK.z, yaw: WALK.yaw, pitch: WALK.pitch }),
    start: startWalk,
    stop: stopWalk,
    halt: endWalk, // termina sin viaje de vuelta (cuando se abre una página sin cartel)
    fire: walkFire,
    setMove(x, y) { WALK.mx = clamp(x, -1, 1); WALK.my = clamp(y, -1, 1); },
    /** Agacharse o levantarse (Ctrl o C en la PC; botón al lado de un tacho o una tarima en el celular) */
    crouch: setCrouch,
    toggleCrouch: () => setCrouch(!VIEW.crouch),
    /** Saltar (barra espaciadora en la PC) en la dirección en la que venías */
    jump: startJump,
    nearCover,
    setView,
    toggleView: () => setView(VIEW.mode === 'tp' ? 'fp' : 'tp'),
    setZoom: (on) => setZoom(on),
    look(dYaw, dPitch) {
      // con zoom se gira más despacio (para apuntar fino)
      const z = 1 / (1 + ZOOM.k * (ZOOM_X - 1));
      dYaw *= z;
      dPitch *= z;
      // en el juego en equipo se gira entero (tu bandera queda detrás de donde arrancás)
      WALK.yaw = team.active ? WALK.yaw + dYaw : clamp(WALK.yaw + dYaw, -YAW_MAX, YAW_MAX);
      WALK.pitch = clamp(WALK.pitch + dPitch, PITCH_MIN, PITCH_MAX);
    },
  });

  /** Posición y orientación de la cámara en una estación (con desplazamiento lateral en pantallas anchas) */
  function poseFor(key) {
    const st = STATIONS[key] || STATIONS.juegos;
    const look = new THREE.Vector3(...st.look);
    const pos = new THREE.Vector3(...st.cam);
    // en vertical el campo de visión horizontal es estrecho: alejar la cámara para que quepa el decorado
    if (camera.aspect < 1) pos.sub(look).multiplyScalar(1 + (1 - camera.aspect) * 0.9).add(look);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(pos, look, UP));
    const w = canvas.clientWidth || window.innerWidth;
    if (camera.aspect > 1.25 && w >= 1000) {
      // el contenido va a la izquierda: girar la cámara para que el decorado quede a la derecha
      const hfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect);
      q.multiply(new THREE.Quaternion().setFromAxisAngle(UP, hfov * 0.25));
    } else if (camera.aspect < 1.25) {
      // pantallas verticales: el contenido va debajo, inclinar la cámara para que el decorado suba
      q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -THREE.MathUtils.degToRad(camera.fov) * 0.2));
    }
    return { pos, q };
  }

  function travel(pose, to, instant) {
    endWalk();
    if (tween) tween.resolve(false);
    hovered = null;
    setLinkTip(null);
    crosshair.classList.remove('target', 'visible');
    return new Promise((resolve) => {
      if (instant) {
        camera.position.copy(pose.pos);
        camera.quaternion.copy(pose.q);
        mode = to === 'home' ? 'home' : 'station';
        gunAway = to === 'home' ? 0 : 1;
        tween = null;
        return resolve(true);
      }
      const p0 = camera.position.clone();
      const q0 = camera.quaternion.clone();
      const dist = p0.distanceTo(pose.pos);
      const ctrl = p0.clone().add(pose.pos).multiplyScalar(0.5);
      ctrl.y = Math.max(ctrl.y + dist * 0.22 + 2, Math.max(p0.y, pose.pos.y) + 1.5);
      mode = 'travel';
      tween = { p0, q0, ctrl, p1: pose.pos, q1: pose.q, t: 0, dur: clamp(dist / 11, 1.3, 2.6), to, resolve };
    });
  }

  function setPointer(e) {
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    crosshair.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
    crosshair.classList.add('visible');
    pointerActive = true;
    pointerDirty = true;
  }
  const onMove = (e) => mode === 'home' && !WALK.active && !SPEC.on && setPointer(e);
  const onLeave = () => { if (!WALK.active) { crosshair.classList.remove('visible'); setLinkTip(null); } };
  const onDown = (e) => {
    if (SPEC.on) return; // mirando una partida no se dispara
    if (WALK.active) { // recorriendo el campo: se dispara al centro (con el ratón; en el móvil, con la palanca derecha)
      if (e.pointerType === 'mouse' && e.button === 0) walkFire();
      return;
    }
    if (e.button !== 0 || navigating || mode !== 'home') return;
    setPointer(e);
    updateAim();
    fireBurst(false);
    if (e.pointerType === 'touch') setTimeout(() => crosshair.classList.remove('visible'), 900);
  };
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  function updateAim() {
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(solids, false);
    const hit = hits.find((h) => h.distance > (tpOn() ? VIEW.camDist + 0.6 : 1.2)); // desde atrás: no lo que queda entre la cámara y vos
    if (hit) aimPoint.copy(hit.point);
    else raycaster.ray.at(60, aimPoint);
    const ud = hit ? hit.object.userData : {};
    hovered = ud.section ? boards.find((b) => b.mesh === hit.object) : null;
    // la mira se marca sobre carteles y sobre los enlaces (placas de redes sociales y de ubicación);
    // durante el juego en equipo las placas no se marcan ni muestran su texto
    const link = team.active ? null : ud.link || null;
    crosshair.classList.toggle('target', !!(ud.section || link));
    // y se pone roja sobre el soldado (si no hay nada delante de él)
    const rHit = runner.hitTest(raycaster) || squad.hitTest(raycaster) || teamApi.net?.hitTest(raycaster);
    crosshair.classList.toggle('enemy', !!rHit && (!hit || rHit.distance < hit.distance));
    setLinkTip(link);
    pointerDirty = false;
    return hit;
  }

  /* ----- proyectiles, salpicaduras y partículas ----- */
  const splatTextures = Array.from({ length: 6 }, splatCanvas);
  const dotTex = softDotTexture();
  const ballGeo = new THREE.SphereGeometry(0.045, 8, 6); // bolitas en calidad baja (se ven un instante y chicas)
  const dropGeo = new THREE.SphereGeometry(0.014, 4, 3);
  const shellGeo = new THREE.BoxGeometry(0.03, 0.004, 0.022); // trozo de la cáscara de gelatina
  const balls = [];
  const drops = [];
  const splats = [];
  const puffs = [];
  const mists = []; // nubes de pintura pulverizada de cada impacto
  const sprayTex = sprayTexture();

  /** Un clic (o un toque) dispara una ráfaga de BURST bolitas seguidas; mientras dura, otro clic no hace nada.
   *  Cada bolita sale hacia donde apunta la mira en ese momento. walking: ráfaga del recorrido a pie. */
  function fireBurst(walking) {
    if (burstLeft > 0) return;
    if (team.active && team.ammo < 1 && !team.playerOut && !playerInZone()) { teamApi.onEvent?.('ammo-empty'); return; }
    // apuntando a un cartel o a una placa (WhatsApp, Instagram, ubicación) sale un solo tiro: con la ráfaga, cada
    // bolita que le pegara volvería a abrir la página o la ventana (en los juegos no abren nada: ahí sigue la ráfaga)
    const ud = updateAim()?.object.userData || {};
    burstLeft = !navLocked && (ud.section || ud.link) ? 1 : BURST;
    const step = () => {
      if (burstLeft <= 0) return;
      // si en el medio se abre una página o termina el recorrido, la ráfaga se corta
      if (navigating || mode !== 'home' || (walking && !WALK.active)) { burstLeft = 0; return; }
      burstLeft--;
      shoot();
      crosshair.classList.add('fire');
      setTimeout(() => crosshair.classList.remove('fire'), BURST_GAP - 15);
      if (burstLeft > 0) setTimeout(step, BURST_GAP);
    };
    step();
  }

  function shoot() {
    if (team.playerOut || playerInZone()) return;
    if (team.active) {
      // cada bolita de la ráfaga gasta una; sin bolitas se corta la ráfaga
      if (team.ammo < 1) { burstLeft = 0; teamApi.onEvent?.('ammo-empty'); return; }
      team.ammo -= 1;
      teamApi.onEvent?.('ammo', { left: Math.floor(team.ammo) });
    }
    if (shotCount++ === 0 && onFirstShot) onFirstShot();
    if (onShot) onShot();

    const hit = updateAim();
    // la bola va en línea recta hacia donde apunta la mira, sin seguir al soldado:
    // le pega solo si en el momento en que pasa la bola el soldado está en esa línea (ver la animación de las bolas)
    const end = hit ? hit.point.clone() : raycaster.ray.at(90, new THREE.Vector3());
    me.shotAt = performance.now(); // tu soldado levanta la marcadora
    const fromMe = tpOn() && me.s && me.holder.visible; // desde atrás: sale de la marcadora de tu soldado
    const start = (fromMe ? me.s.muzzle : muzzle).getWorldPosition(new THREE.Vector3());
    const aimFrom = fromMe ? start.clone() : raycaster.ray.origin.clone();
    const color = new THREE.Color(PAINT_COLORS[Math.floor(Math.random() * PAINT_COLORS.length)]);
    const mesh = new THREE.Mesh(ballGeo, new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: 0.25 }));
    mesh.position.copy(start);
    scene.add(mesh);
    const dist = start.distanceTo(end);
    balls.push({ mesh, start, end, t: 0, dur: Math.max(0.06, dist / BALL_SPEED), arc: Math.min(0.35, dist * 0.018), hit: !!hit, color, aimFrom, aimAt: aimFrom.clone() });
    teamApi.net?.onShot(start, end, color);

    // retroceso + soplo de aire
    gunRecoil.userData.kick = 1;
    const puff = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTex, color: 0xffffff, transparent: true, opacity: 0.7, depthWrite: false }));
    puff.position.copy(start);
    puff.scale.setScalar(0.04);
    scene.add(puff);
    puffs.push({ s: puff, life: 0 });
    playShot();
  }

  /** Bola que le pega al soldado */
  function hitRunner(ball, point) {
    scene.remove(ball.mesh);
    ball.mesh.material.dispose();
    burst(point, camera.position.clone().sub(point).normalize(), ball.color);
    playSplat(1);
    // una sola baja por pasada: las bolas que llegan después (ya eliminado) no cuentan
    if (!runner.markHit()) return;
    if (onRunnerHit) onRunnerHit(); // el juego del voucher muestra su propio mensaje con el contador
    else floatMessage('¡Baja!');
  }

  /** Bola que le pega a un jugador del equipo azul (juego en equipo) */
  function hitSquad(ball, h) {
    scene.remove(ball.mesh);
    ball.mesh.material.dispose();
    burst(h.point, camera.position.clone().sub(h.point).normalize(), ball.color);
    playSplat(1);
    if (squad.markHit(h.unit, camera.position)) teamApi.onEvent?.('out', { team: h.unit.team, by: team.side, byPlayer: true, unit: h.unit });
  }

  function impact(ball) {
    scene.remove(ball.mesh);
    ball.mesh.material.dispose();
    if (!ball.hit) return;
    // volver a trazar al llegar (los carteles se mueven)
    const dir = tmpV.copy(ball.end).sub(ball.start).normalize();
    raycaster.set(ball.end.clone().addScaledVector(dir, -0.6), dir);
    raycaster.near = 0;
    raycaster.far = 1.4;
    const hit = raycaster.intersectObjects(solids, false)[0];
    raycaster.near = 0;
    raycaster.far = Infinity;
    if (!hit) return;
    paintHit(hit, dir, ball.color, true);
  }

  /** Mancha y explosión donde pegó una bola. mine: tu disparo (los carteles y enlaces responden) */
  function paintHit(hit, dir, color, mine) {
    const normal = new THREE.Vector3(0, 1, 0);
    if (hit.face) {
      normal.copy(hit.face.normal);
      if (hit.object.isInstancedMesh && hit.instanceId != null) {
        const im = new THREE.Matrix4();
        hit.object.getMatrixAt(hit.instanceId, im);
        normal.transformDirection(im);
      }
      normal.transformDirection(hit.object.matrixWorld);
    }
    if (normal.dot(dir) > 0) normal.negate();
    const dist = camera.position.distanceTo(hit.point);
    addSplat(hit, normal, color, SPLAT_SIZE * R(0.8, 1.2)); // tamaño real, igual a cualquier distancia
    burst(hit.point, normal, color);
    playSplat(clamp(1.4 - dist / 30, 0.25, 1));

    const ud = hit.object.userData;
    if (ud.section) {
      const b = boards.find((x) => x.mesh === hit.object);
      if (b) b.swingV += 3.2;
      playWood();
      if (mine && !navigating && !navLocked) {
        navigating = true;
        const p = hit.point.clone().project(camera);
        const rect = canvas.getBoundingClientRect();
        const screen = { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height };
        setTimeout(() => onSectionHit(ud.section, screen, '#' + color.getHexString()), 320);
      }
    } else if (ud.shield) {
      shield.swingV += 1.6;
      playWood();
    } else if (ud.link) {
      links.hit(ud.link);
      playWood();
      if (mine && onLinkHit && !navLocked) setTimeout(() => onLinkHit(ud.link), 380); // se ve la explosión y luego se abre el widget
    }
  }

  function addSplat(hit, normal, color, size) {
    const mat = new THREE.MeshStandardMaterial({
      map: splatTextures[Math.floor(Math.random() * splatTextures.length)],
      color,
      transparent: true,
      roughness: 0.35,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const s = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    s.position.copy(hit.point).addScaledVector(normal, 0.006);
    s.lookAt(tmpV.copy(s.position).add(normal));
    s.rotateZ(Math.random() * Math.PI * 2);
    s.scale.setScalar(size * 0.2);
    s.userData.target = size * (0.8 + Math.random() * 0.4);
    s.userData.age = 0;
    s.renderOrder = 2;
    scene.add(s);
    if (hit.object.userData.dynamic) hit.object.attach(s);
    splats.push(s);
    if (splats.length > MAX_SPLATS) removeSplat(splats.shift());
  }

  function removeSplat(s) {
    s.removeFromParent();
    s.geometry.dispose();
    s.material.dispose();
  }

  /** Explosión de la bola al impactar (todo en tamaño real: de lejos se ve pequeña, de cerca grande) */
  function burst(point, normal, color) {
    // 1) nube de pintura pulverizada que se expande y se disipa
    for (const [size, life, op, flash] of [[R(0.9, 1.25), 0.42, 1, false], [R(0.35, 0.45), 0.1, 1, true]]) {
      const tint = flash ? color.clone().lerp(new THREE.Color(0xffffff), 0.5) : color; // destello central más claro
      const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: flash ? dotTex : sprayTex, color: tint, transparent: true, opacity: op, depthWrite: false }));
      m.material.rotation = R(0, Math.PI * 2);
      m.position.copy(point).addScaledVector(normal, flash ? 0.1 : 0.16);
      m.scale.setScalar(0.05);
      m.renderOrder = 3;
      scene.add(m);
      mists.push({ s: m, life: 0, max: life, size, op });
    }
    // ejes de la superficie impactada
    const t1 = new THREE.Vector3().crossVectors(normal, Math.abs(normal.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize();
    const t2 = new THREE.Vector3().crossVectors(normal, t1);
    // 2) gotas en abanico, casi rasantes a la superficie, que vuelan como estelas
    const mat = new THREE.MeshLambertMaterial({ color });
    for (let i = 0; i < 12; i++) {
      const a = R(0, Math.PI * 2);
      const v = t1.clone().multiplyScalar(Math.cos(a)).addScaledVector(t2, Math.sin(a)).multiplyScalar(R(1.8, 5.2))
        .addScaledVector(normal, R(0.4, 2.4));
      const d = new THREE.Mesh(dropGeo, mat);
      d.position.copy(point).addScaledVector(normal, 0.02);
      d.userData.size = R(0.5, 1.6);
      scene.add(d);
      drops.push({ d, v, life: 0, max: R(0.3, 0.6), mat });
    }
    // 3) trozos de la cáscara que salen girando
    const shellMat = new THREE.MeshStandardMaterial({ color: color.clone().lerp(new THREE.Color(0xffffff), 0.2), roughness: 0.4, side: THREE.DoubleSide });
    for (let i = 0; i < 4; i++) {
      const d = new THREE.Mesh(shellGeo, shellMat);
      d.position.copy(point).addScaledVector(normal, 0.03);
      d.rotation.set(R(0, 6), R(0, 6), R(0, 6));
      const v = normal.clone().multiplyScalar(R(1.2, 2.6)).addScaledVector(t1, R(-1.5, 1.5)).addScaledVector(t2, R(-1.5, 1.5));
      scene.add(d);
      drops.push({ d, v, life: 0, max: R(0.5, 0.8), mat: shellMat, spin: new THREE.Vector3(R(-18, 18), R(-18, 18), R(-18, 18)) });
    }
  }

  /* ==========================================================================
     Bucle de animación
     ========================================================================== */
  const clock = new THREE.Clock();
  let t = 0;
  let frameNo = 0;
  let idleAimT = 0; // segundos desde la última puntería automática (mira sin puntero)
  const perf = { time: 0, frames: 0, good: 0 };
  /** Resolución dinámica: baja si los FPS caen y sube despacio cuando sobra margen */
  function adaptResolution(dt) {
    perf.time += dt;
    perf.frames++;
    if (perf.time < 1.5) return;
    const fps = perf.frames / perf.time;
    perf.time = perf.frames = 0;
    if (fps < 48 && pixelRatio > QUALITY.minPixelRatio) {
      pixelRatio = Math.max(QUALITY.minPixelRatio, pixelRatio - 0.2);
      renderer.setPixelRatio(pixelRatio);
      perf.good = 0;
    } else if (fps > 57 && pixelRatio < maxPixelRatio) {
      if (++perf.good >= 3) { // varios periodos seguidos con margen antes de subir
        pixelRatio = Math.min(maxPixelRatio, pixelRatio + 0.1);
        renderer.setPixelRatio(pixelRatio);
        perf.good = 0;
      }
    } else perf.good = 0;
  }
  function frame() {
    if (!running) return;
    requestAnimationFrame(frame);
    const dt = Math.min(clock.getDelta(), 0.05);
    t += dt;

    /* ----- cámara ----- */
    if (tween) {
      tween.t = Math.min(1, tween.t + dt / tween.dur);
      const k = tween.t < 0.5 ? 4 * tween.t ** 3 : 1 - (-2 * tween.t + 2) ** 3 / 2; // easeInOutCubic
      const u = 1 - k;
      camera.position.set(0, 0, 0)
        .addScaledVector(tween.p0, u * u)
        .addScaledVector(tween.ctrl, 2 * u * k)
        .addScaledVector(tween.p1, k * k);
      // la orientación gira un poco antes que la posición para "mirar hacia dónde va"
      camera.quaternion.slerpQuaternions(tween.q0, tween.q1, Math.min(1, k * 1.25));
      if (tween.to === 'home' && tween.t > 0.6) gunAway += (0 - gunAway) * Math.min(1, dt * 6);
      if (tween.t >= 1) {
        const done = tween;
        tween = null;
        mode = done.to === 'home' ? 'home' : 'station';
        if (mode === 'home') { parallax.x = parallax.y = 0; pointerDirty = true; }
        done.resolve(true);
      }
    } else if (mode === 'home' && SPEC.on) {
      updateSpec(dt);
    } else if (mode === 'home' && WALK.active) {
      updateWalk(dt);
    } else if (mode === 'home') {
      // ligero balanceo de cámara según el puntero (paralaje)
      parallax.x += (-pointer.x * 0.035 - parallax.x) * 0.05;
      parallax.y += (pointer.y * 0.02 - parallax.y) * 0.05;
      camera.position.copy(HOME_POS);
      camera.quaternion.setFromEuler(new THREE.Euler(HOME_PITCH + parallax.y, parallax.x, 0, 'YXZ'));
    } else if (mode === 'station' && stationPose) {
      // respiración suave de la cámara mientras se lee la sección
      camera.position.copy(stationPose.pos).add(tmpV.set(Math.sin(t * 0.31) * 0.12, Math.sin(t * 0.47) * 0.06, Math.cos(t * 0.27) * 0.08));
      camera.quaternion.copy(stationPose.q);
    }
    camera.updateMatrixWorld();

    if (mode === 'home' && !tween && !SPEC.on) {
      if (WALK.active) {
        // la mira va al centro; se recalcula a qué apunta unas 15 veces por segundo (basta para la marcadora y el resalte)
        pointer.set(0, 0);
        pointerActive = true;
        pointerDirty = (WALK.aimT += dt) >= 0.066;
        if (pointerDirty) WALK.aimT = 0;
      }
      if (!pointerActive) {
        // sin puntero (celular sin tocar): la mira se mece sola; a qué apunta se recalcula ~30 veces por segundo, no en cada fotograma
        pointer.set(Math.sin(t * 0.5) * 0.12, 0.7 + Math.sin(t * 0.7) * 0.05);
        if ((idleAimT += dt) >= 0.033) { idleAimT = 0; updateAim(); }
      } else if (pointerDirty) {
        updateAim();
      }
      gunAway += (0 - gunAway) * Math.min(1, dt * 6);
    } else if (!(tween && tween.to === 'home')) {
      gunAway += (1 - gunAway) * Math.min(1, dt * 5);
    }

    // marcadora apunta a la mira (suavizado) y baja cuando la cámara viaja
    curQ.copy(gunPivot.quaternion);
    gunPivot.lookAt(aimPoint);
    tmpQ.copy(gunPivot.quaternion);
    gunPivot.quaternion.copy(curQ).slerp(tmpQ, 1 - Math.pow(0.0005, dt));
    const base = gunPivot.userData.base;
    if (base) gunPivot.position.set(base.x, base.y + Math.sin(t * 1.8) * 0.003 - gunAway * 0.45, base.z + Math.sin(t * 0.9) * 0.002 + gunAway * 0.1);
    gunPivot.visible = gunAway < 0.97 && !tpOn() && ZOOM.k < 0.35; // apuntando con zoom no se ve la marcadora
    updateMe(dt);
    stations.animate(t);
    links.update(t, dt);
    grassUni.uTime.value = t; // viento
    if (linkKind) placeLinkTip();
    atmosphere.update(t);
    sunGlow.position.copy(camera.position);
    sunGlow.userData.rays.material.rotation = t * 0.012; // los rayos del sol giran muy despacio
    runner.update(dt);
    if (team.active && !team.paused) {
      team.safe = Math.max(0, team.safe - dt);
      if (team.playerOut) {
        team.outT += dt;
        // recuperás la vida al llegar caminando a tu bandera (o sola a los 8 s si no estás recorriendo el campo)
        const flag = BASES[team.side];
        if (WALK.active ? Math.hypot(WALK.x - flag.x, WALK.z - flag.z) < BASE_REACH : team.outT > 8) playerBack();
      }
      // frente al mostrador de la Tienda o a la mesa de la cabaña las bolitas se recargan solas (de a poco: se ve
      // subir el termómetro)
      const atShop = WALK.active && !team.playerOut && REFILLS.some((r) => r.has(WALK.x, WALK.z));
      team.atShop = atShop;
      // después de llenar las 100, se habilita de nuevo recién con AMMO_LOW o menos
      if (team.locked && team.ammo <= AMMO_LOW) { team.locked = false; teamApi.onEvent?.('refill-open'); }
      if (atShop && !team.locked && team.ammo < AMMO_MAX) {
        const before = Math.floor(team.ammo);
        if (!team.refilling) { team.refilling = true; teamApi.onEvent?.('refill-start'); }
        team.ammo = Math.min(AMMO_MAX, team.ammo + AMMO_REFILL * dt);
        if (Math.floor(team.ammo) !== before) {
          teamApi.onEvent?.('ammo', { left: Math.floor(team.ammo) });
          // bolitas cayendo en el tarro (una por cada bolita que entra)
          for (let n = Math.floor(team.ammo) - before; n > 0; n--) playBallDrop(team.ammo / AMMO_MAX);
        }
        if (team.ammo >= AMMO_MAX) { team.refilling = false; team.locked = true; teamApi.onEvent?.('reloaded'); }
      } else if (team.refilling) {
        team.refilling = false;
        teamApi.onEvent?.('refill-stop');
      }
    }
    // en pausa (el cartel de «¿Deseas salir del juego?» abierto) los jugadores de la computadora quedan quietos
    squad.update(team.paused ? 0 : dt, !team.paused && !team.playerOut && team.safe <= 0 && !playerInZone() && mode === 'home' && !tween);
    const kick = gunRecoil.userData.kick || 0;
    gunRecoil.position.z = -kick * 0.045;
    gunRecoil.rotation.x = -kick * 0.12;
    gunRecoil.userData.kick = kick * Math.pow(0.0004, dt);

    // carteles
    for (const b of boards) {
      b.swingV += (-b.swing * 18 - b.swingV * 2.2) * dt;
      b.swing += b.swingV * dt;
      b.pivot.rotation.x = b.swing;
      b.pivot.rotation.z = Math.sin(t * 0.9 + b.phase) * 0.018;
      const target = b === hovered ? 1 : 0;
      b.hover += (target - b.hover) * Math.min(1, dt * 10);
      b.front.emissiveIntensity = b.frontBlank.emissiveIntensity = b.hover * 0.28;
      b.rig.position.z = b.hover * 0.15;
    }
    // nombres en HTML solo en la portada (al viajar a una sección vuelve el texto 3D)
    setLabels(htmlLabels && mode === 'home' && !tween);
    if (labelsOn) updateLabels();
    shield.swingV += (-shield.swing * 10 - shield.swingV * 1.6) * dt;
    shield.swing += shield.swingV * dt;
    shield.pivot.rotation.x = shield.swing;
    shield.pivot.rotation.z = Math.sin(t * 0.6) * 0.01;

    // bolas
    for (let i = balls.length - 1; i >= 0; i--) {
      const b = balls[i];
      b.t = Math.min(1, b.t + dt / b.dur);
      // ¿el soldado se cruzó en la línea de tiro? (tramo recorrido en este cuadro, sobre la línea de la mira)
      tmpV.lerpVectors(b.aimFrom, b.end, b.t);
      const rHit = b.remote ? null : runner.segmentHit(b.aimAt, tmpV);
      if (rHit) {
        balls.splice(i, 1);
        hitRunner(b, rHit.point);
        continue;
      }
      const sHit = b.remote ? null : squad.segmentHit(b.aimAt, tmpV);
      if (sHit) {
        balls.splice(i, 1);
        hitSquad(b, sHit);
        continue;
      }
      const nHit = b.remote || !teamApi.net ? null : teamApi.net.segmentHit(b.aimAt, tmpV);
      if (nHit) {
        balls.splice(i, 1);
        scene.remove(b.mesh);
        b.mesh.material.dispose();
        burst(nHit.point, camera.position.clone().sub(nHit.point).normalize(), b.color);
        playSplat(1);
        teamApi.net.onHit(nHit);
        continue;
      }
      if (b.t >= 1) {
        balls.splice(i, 1);
        impact(b);
        continue;
      }
      b.aimAt.copy(tmpV);
      b.mesh.position.lerpVectors(b.start, b.end, b.t);
      b.mesh.position.y += Math.sin(Math.PI * b.t) * b.arc;
    }
    for (let i = drops.length - 1; i >= 0; i--) {
      const p = drops[i];
      p.life += dt;
      p.v.y -= 9.8 * dt;
      p.v.multiplyScalar(1 - 1.5 * dt); // rozamiento con el aire
      p.d.position.addScaledVector(p.v, dt);
      if (p.spin) {
        p.d.rotation.x += p.spin.x * dt;
        p.d.rotation.y += p.spin.y * dt;
        p.d.rotation.z += p.spin.z * dt;
      } else {
        // gota estirada en la dirección de vuelo (estela) que se va consumiendo
        const k = p.d.userData.size * (1 - p.life / p.max);
        const stretch = 1 + Math.min(4, p.v.length() * 0.9);
        p.d.scale.set(k, k, k * stretch);
        p.d.lookAt(tmpV.copy(p.d.position).add(p.v));
      }
      if (p.life > p.max || p.d.position.y < 0) {
        scene.remove(p.d);
        drops.splice(i, 1);
        if (!drops.some((o) => o.mat === p.mat)) p.mat.dispose();
      }
    }
    for (let i = mists.length - 1; i >= 0; i--) {
      const m = mists[i];
      m.life += dt;
      const k = Math.min(1, m.life / m.max);
      m.s.scale.setScalar(0.05 + m.size * (1 - (1 - k) ** 3)); // se expande rápido y frena
      m.s.material.opacity = m.op * (1 - k ** 1.6); // se mantiene densa y luego se disipa
      if (k >= 1) {
        scene.remove(m.s);
        m.s.material.dispose();
        mists.splice(i, 1);
      }
    }
    for (let i = puffs.length - 1; i >= 0; i--) {
      const p = puffs[i];
      p.life += dt;
      p.s.scale.setScalar(0.04 + p.life * 1.4);
      p.s.material.opacity = Math.max(0, 0.6 - p.life * 4);
      if (p.life > 0.16) {
        scene.remove(p.s);
        p.s.material.dispose();
        puffs.splice(i, 1);
      }
    }
    for (let i = splats.length - 1; i >= 0; i--) {
      const s = splats[i];
      // desvanecimiento: nítida durante SPLAT_HOLD y luego se apaga suavemente
      const age = (s.userData.age += dt);
      if (age > SPLAT_HOLD) {
        const f = 1 - (age - SPLAT_HOLD) / SPLAT_FADE;
        if (f <= 0) {
          splats.splice(i, 1);
          removeSplat(s);
          continue;
        }
        s.material.opacity = f * f * (3 - 2 * f); // suavizado (smoothstep)
      }
      const tg = s.userData.target;
      if (tg && s.scale.x < tg) {
        const parentScale = s.parent && s.parent !== scene ? s.parent.getWorldScale(tmpV).x : 1;
        const k = Math.min(tg / parentScale, (s.scale.x * parentScale + dt * 14 * tg) / parentScale); // se extiende de golpe
        s.scale.setScalar(k);
        if (k >= tg / parentScale - 1e-4) s.userData.target = 0;
      }
    }

    frameNo++;
    // en una sección (cámara casi quieta) el móvil dibuja a media velocidad: más fluidez al leer y hacer scroll
    const halfRate = QUALITY.stationHalfRate && mode === 'station' && !tween;
    if (halfRate && frameNo % 2) return;
    // desde atrás en la compu la sombra de tu soldado se actualiza en cada cuadro (si no, queda una sombra «doble» que lo sigue)
    const shadowEvery = tpOn() && !QUALITY.mobile ? 1 : QUALITY.shadowEvery;
    if (QUALITY.shadowEvery > 1 && frameNo % shadowEvery === 0) renderer.shadowMap.needsUpdate = true;
    if (!halfRate) adaptResolution(dt);
    renderer.render(scene, camera);
  }

  // fuentes listas antes de dibujar los carteles
  try {
    await Promise.race([document.fonts.load('100px "Germania One"'), new Promise((r) => setTimeout(r, 2500))]);
  } catch { /* sin fuentes web */ }
  await refresh(content);

  setTimeout(loadFire, 2500); // el fuego (solo en Ranking) no retrasa la carga inicial
  const ro = new ResizeObserver(() => layout());
  ro.observe(canvas);
  try {
    // compilación en paralelo (sin bloquear la página): la pantalla de carga sigue animada
    await Promise.race([renderer.compileAsync(scene, camera), new Promise((r) => setTimeout(r, 6000))]);
  } catch { /* si el navegador no lo admite, se compila al dibujar */ }
  frame();

  const api = {
    refresh,
    /** Colores del perfil del jugador para el arma, la tolva y los guantes de primera persona (null = de fábrica) */
    setAvatar(a) {
      fpAvatar = a || null;
      dressFirstPerson(gunModel, fpAvatar);
      if (me.s) dressAvatar(me.s.root, fpAvatar);
    },
    /** Bloquea la navegación por carteles/enlaces (mientras corre el juego del voucher) */
    setNavLocked(v) {
      navLocked = !!v;
    },
    /** Viaja a la estación de una sección. Devuelve true al llegar (false si otro viaje lo interrumpe). */
    goTo(key, { instant = false } = {}) {
      currentStation = key;
      stationPose = poseFor(key);
      navigating = true;
      return travel(stationPose, key, instant);
    },
    /** Vuelve a la portada (pórtico de carteles) */
    async goHome({ instant = false } = {}) {
      currentStation = null;
      const arrived = await travel({ pos: HOME_POS.clone(), q: homeQ }, 'home', instant);
      if (arrived) navigating = false;
      return arrived;
    },
    /** Recorrer el campo a pie (ver «modo caminar» arriba) */
    walk: walkApi,
    /** Para el juego en línea (netgame.js): la escena 3D, la cámara y la altura del terreno */
    world: { scene, camera, groundHeight: standHeight, mobile: !!QUALITY.mobile },
    /** Juego en equipo: arranca y termina a los jugadores de la computadora; onEvent avisa las bajas */
    team: Object.assign(teamApi, {
      /** side: tu equipo ('red' o 'blue', en línea); ai: cuántos de la computadora juegan de cada equipo ({ red, blue }) */
      async start({ side = 'red', ai = null, slot = 0, levels = null } = {}) {
        Object.assign(team, { playerOut: false, safe: 0, outT: 0, paused: false, ammo: AMMO_MAX, refilling: false, locked: true, atShop: false, side });
        // del lado azul salís delante de su bandera, mirando hacia el campo (como del rojo, pero del otro lado);
        // en línea, cada uno del mismo equipo sale a un costado del anterior (slot: su número en el equipo)
        const off = [0, -2.2, 2.2, -4.4, 4.4, 6.6][slot] || 0;
        walkSpawn = side === 'blue' ? { x: BASES.blue.x + off, z: BASES.blue.z + (BASES.red.z - HOME_POS.z), yaw: Math.PI }
          : off ? { x: HOME_POS.x + off, z: HOME_POS.z, yaw: 0 } : null;
        runner.setEnabled(false);
        await squad.start({ team: side, use: ai, levels }); // levels: dificultad de las IA
        team.active = true;
        links.setQuiet(true); // las placas de redes no invitan a dispararles
        setLinkTip(null);
      },
      stop() {
        squad.stop();
        Object.assign(team, { active: false, playerOut: false, safe: 0, paused: false, side: 'red' });
        walkSpawn = null;
        links.setQuiet(false);
        runner.setEnabled(true);
      },
      /** En línea: la bolita de otro jugador (solo se ve: a quién le pega lo decide el que tiró) */
      remoteShot(start, end, color) {
        const from = new THREE.Vector3().fromArray(start), to = new THREE.Vector3().fromArray(end);
        const c = new THREE.Color(color);
        const mesh = new THREE.Mesh(ballGeo, new THREE.MeshLambertMaterial({ color: c, emissive: c, emissiveIntensity: 0.25 }));
        mesh.position.copy(from);
        scene.add(mesh);
        const dist = from.distanceTo(to);
        // ¿termina en el escenario? (para la mancha de pintura al llegar)
        raycaster.set(from, tmpV.copy(to).sub(from).normalize());
        raycaster.far = dist + 0.7;
        const hit = raycaster.intersectObjects(solids, false)[0];
        raycaster.far = Infinity;
        balls.push({ mesh, start: from, end: hit ? hit.point.clone() : to, t: 0, dur: Math.max(0.06, dist / BALL_SPEED), arc: Math.min(0.35, dist * 0.018), hit: !!hit, color: c, aimFrom: from.clone(), aimAt: from.clone(), remote: true });
        playShot(Math.max(0.08, Math.min(0.7, 9 / (camera.position.distanceTo(from) + 4))));
      },
      /** En línea: otro jugador avisa que te pegó. Devuelve si contó (no, si ya estabas eliminado, recién vuelto o en tu zona) */
      netHit(color) {
        return playerHit(0.5 + (Math.random() - 0.5) * 0.3, 0.5 + (Math.random() - 0.5) * 0.2, color);
      },
      /** En línea: lo que se transmite de vos (10 veces por segundo) */
      myState() {
        return { x: WALK.x, z: WALK.z, yaw: WALK.yaw, pitch: WALK.pitch, crouch: VIEW.crouch, out: team.playerOut, jump: JUMP.y, speed: WALK.speed, vx: WALK.vx, vz: WALK.vz, walking: WALK.active };
      },
      /** En línea: las IA (la anfitriona las mueve) */
      squad,
      /** Espectador de una partida en línea: la cancha con su cinta, sin jugarla; la cámara la maneja follow() */
      spectate(on) {
        if (on === SPEC.on) return;
        SPEC.on = !!on;
        SPEC.target = null;
        SPEC.ready = false;
        squad.showCourse(SPEC.on);
        links.setQuiet(SPEC.on);
        runner.setEnabled(!SPEC.on);
        navLocked = SPEC.on;
        crosshair.classList.remove('visible', 'target', 'enemy');
        setLinkTip(null);
        if (!SPEC.on) { camera.position.copy(HOME_POS); camera.quaternion.copy(homeQ); }
      },
      /** Espectador: a quién sigue la cámara ({ x, z, yaw, y } con yaw hacia donde mira) o null = vista aérea */
      follow(t) {
        SPEC.target = t;
      },
      /** Pausa: los jugadores de la computadora se quedan quietos y no tiran */
      setPaused(on) {
        team.paused = !!on;
      },
      /** Minimapa (minimap.js): lo fijo del campo, en metros (se dibuja una sola vez por partida) */
      mapStatic() {
        return { colliders, field: FIELD, diamond: DIAMOND, bases: BASES, reach: BASE_REACH, refills: REFILLS.map((r) => ({ x: r.x, z: r.z })) };
      },
      /** Minimapa: dónde estás, hacia dónde mirás y dónde están tus compañeros (los rivales no se ven) */
      mapInfo() {
        const allies = [];
        for (const u of squad.playing()) if (u.team === team.side) allies.push({ x: u.x, z: u.z, alive: u.alive });
        for (const p of teamApi.net?.allies?.() || []) allies.push(p);
        return { x: WALK.x, z: WALK.z, yaw: WALK.yaw, side: team.side, out: team.playerOut, allies };
      },
      /** Hacia dónde está tu bandera (para el aviso mientras estás eliminado): metros y ángulo respecto
          de hacia donde mirás (0 = adelante, positivo = a la derecha) */
      flagHint() {
        const p = WALK.active ? { x: WALK.x, z: WALK.z } : camera.position;
        const f = BASES[team.side];
        const v = tmpV.set(f.x - p.x, 0, f.z - p.z).applyQuaternion(tmpQ.copy(camera.quaternion).invert());
        return { dist: Math.hypot(f.x - p.x, f.z - p.z), angle: Math.atan2(v.x, -v.z) };
      },
      /** Ídem hacia el lugar más cercano donde se recargan las bolitas: el mostrador de la Tienda o la mesa de la cabaña
          (dist: metros hasta poder recargar; where: 'tienda' o 'cabaña') */
      shopHint() {
        const p = WALK.active ? { x: WALK.x, z: WALK.z } : camera.position;
        const d = (r) => Math.hypot(r.x - p.x, r.z - p.z);
        const R = d(CABIN) < d(SHOP) ? CABIN : SHOP;
        const v = tmpV.set(R.x - p.x, 0, R.z - p.z).applyQuaternion(tmpQ.copy(camera.quaternion).invert());
        return { dist: Math.max(0, d(R) - 0.6), angle: Math.atan2(v.x, -v.z), where: R === CABIN ? 'cabaña' : 'tienda' };
      },
    }),
    get mode() {
      return mode;
    },
  };
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) Object.assign(window, { __vpScene: api, __vpCamera: camera, __vpWorld: scene, __vpColliders: colliders, __vpWalk: WALK, __vpTeam: team }); // pruebas automáticas en el PC
  return api;
}
