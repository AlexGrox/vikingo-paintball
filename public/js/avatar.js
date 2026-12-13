/* ==========================================================================
   Avatar del jugador: el soldado 3D que cada uno arma en «Mi perfil» (con su cuenta de Google).
   - Se elige el camuflaje (pantalón y chaqueta), el chaleco, la máscara y su visor, los guantes, los
     borceguíes, el arma y la tolva. Se guarda en la planilla (hoja «Jugadores», ver cuenta.js) y en este
     navegador; en el juego se ven el arma, la tolva y los guantes en primera persona (scene.js).
   - Es el mismo modelo de soldier.js: las telas se recolorean en el momento sobre sus propias texturas
     (mapa de degradé según la luz de cada píxel, así se conservan las costuras y los pliegues) y las piezas
     lisas (máscara, rifle, tolva) cambian sus colores de vértice. Nada se descarga de más.
   - avatarViewer(): el soldado en su propio lienzo, que gira al arrastrarlo con el mouse o el dedo.
   - avatarSnapshots(): fotos chicas (busto) de varios avatares con un solo lienzo (ranking del juego).
   ========================================================================== */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { loadSoldier } from './soldier.js';

/* ---------- opciones ---------- */
const C = (id, label, hex) => ({ id, label, hex });
const SOLID = Object.fromEntries([
  C('negro', 'Negro', '#17181b'), C('gris', 'Gris', '#6e7278'), C('blanco', 'Blanco', '#e6e9ec'),
  C('arena', 'Arena', '#c2a473'), C('coyote', 'Coyote', '#86663f'), C('marron', 'Marrón', '#5a3b20'),
  C('oliva', 'Verde oliva', '#4e5d2a'), C('verde', 'Verde', '#35622f'), C('rojo', 'Rojo', '#b3171c'),
  C('azul', 'Azul', '#1f4fcf'), C('celeste', 'Celeste', '#36a3ec'), C('amarillo', 'Amarillo', '#efc11a'),
  C('naranja', 'Naranja', '#ec7615'), C('fucsia', 'Fucsia', '#d91f84'), C('violeta', 'Violeta', '#7337c6'),
].map((c) => [c.id, c]));
const pick = (...ids) => ids.map((id) => SOLID[id]);

/** Camuflajes: cinco tonos de oscuro a claro (el bosque es el original del modelo) */
const CAMOS = [
  { id: 'bosque', label: 'Bosque', stops: ['#29231a', '#413b27', '#504d35', '#625e45', '#817b61'] },
  { id: 'desierto', label: 'Desierto', stops: ['#4a3a27', '#76603f', '#9c855c', '#bfa67b', '#ddcca3'] },
  { id: 'selva', label: 'Selva', stops: ['#10200e', '#203d19', '#355c25', '#557d34', '#86a557'] },
  { id: 'urbano', label: 'Urbano', stops: ['#232528', '#414449', '#62666c', '#8a8e94', '#bcc0c4'] },
  { id: 'nieve', label: 'Nieve', stops: ['#5c636b', '#8b939b', '#b8bfc6', '#dce1e6', '#f6f8fa'] },
  { id: 'noche', label: 'Noche', stops: ['#0c0d0f', '#17191c', '#24272b', '#33363b', '#474b51'] },
  { id: 'marino', label: 'Azul marino', stops: ['#0e1526', '#1c2b49', '#31456d', '#4e6590', '#7d93ba'] },
  { id: 'vikingo', label: 'Rojo vikingo', stops: ['#230807', '#4c110c', '#7a1b13', '#a6311e', '#cf694c'] },
  { id: 'fucsia', label: 'Fucsia', stops: ['#290617', '#560c31', '#8a1852', '#bd3779', '#e77fae'] },
];
/** Visores de la máscara */
const VISORS = [
  { id: 'ahumado', label: 'Ahumado', hex: '#24272c' },
  { id: 'espejo-azul', label: 'Espejado azul', hex: '#2f73ff', metal: true },
  { id: 'espejo-rojo', label: 'Espejado rojo', hex: '#ff4b1f', metal: true },
  { id: 'dorado', label: 'Dorado', hex: '#e6ac1f', metal: true },
  { id: 'espejo-verde', label: 'Espejado verde', hex: '#2fd16a', metal: true },
  { id: 'claro', label: 'Transparente', hex: '#cfe2e8', clear: true },
];

/** Lo que se puede elegir, en el orden del editor. orig: la opción que ya trae el modelo (no se recolorea). */
export const PARTS = [
  { key: 'camo', label: 'Camuflaje', camo: true, choices: CAMOS, def: 'bosque', orig: 'bosque' },
  { key: 'chaleco', label: 'Chaleco', def: 'verde', orig: 'negro',
    choices: pick('verde', 'negro', 'oliva', 'arena', 'coyote', 'gris', 'blanco', 'rojo', 'azul', 'naranja', 'fucsia', 'violeta') },
  { key: 'mascara', label: 'Máscara', def: 'negro', orig: 'negro',
    choices: pick('negro', 'blanco', 'gris', 'rojo', 'azul', 'celeste', 'verde', 'oliva', 'amarillo', 'naranja', 'fucsia', 'violeta') },
  { key: 'visor', label: 'Visor', choices: VISORS, def: 'ahumado', orig: 'ahumado' },
  { key: 'guantes', label: 'Guantes', def: 'original', orig: 'original',
    choices: [C('original', 'Arena y blanco', '#a29a86'), ...pick('negro', 'gris', 'blanco', 'oliva', 'coyote', 'rojo', 'azul', 'fucsia')] },
  { key: 'botas', label: 'Borceguíes', def: 'negro', orig: 'negro',
    choices: pick('negro', 'marron', 'coyote', 'arena', 'oliva', 'gris', 'blanco', 'rojo') },
  { key: 'arma', label: 'Arma', def: 'negro', orig: 'negro',
    choices: pick('negro', 'gris', 'blanco', 'arena', 'oliva', 'verde', 'rojo', 'azul', 'celeste', 'amarillo', 'naranja', 'fucsia', 'violeta') },
  { key: 'tolva', label: 'Tolva', def: 'negro', orig: 'negro',
    choices: pick('negro', 'blanco', 'gris', 'rojo', 'azul', 'celeste', 'verde', 'amarillo', 'naranja', 'fucsia', 'violeta') },
];
const PART = Object.fromEntries(PARTS.map((p) => [p.key, p]));
const choice = (key, id) => PART[key].choices.find((c) => c.id === id) || PART[key].choices.find((c) => c.id === PART[key].def);

/** Deja solo claves y valores conocidos (lo demás vuelve al valor de fábrica) */
export function sanitizeAvatar(a) {
  const out = {};
  for (const p of PARTS) {
    const v = a && typeof a === 'object' ? a[p.key] : null;
    out[p.key] = p.choices.some((c) => c.id === v) ? v : p.def;
  }
  return out;
}
export const DEFAULT_AVATAR = sanitizeAvatar(null);
export const sameAvatar = (a, b) => PARTS.every((p) => a?.[p.key] === b?.[p.key]);

/* ---------- telas: mapa de degradé sobre la textura original ---------- */
const hexRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
/** Tabla de 256 colores que recorre los tonos dados (posiciones opcionales de 0 a 1) */
function lut(stops, pos = stops.map((_, i) => i / (stops.length - 1))) {
  const t = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    let k = 0;
    while (k < stops.length - 2 && x > pos[k + 1]) k++;
    const f = Math.min(1, Math.max(0, (x - pos[k]) / (pos[k + 1] - pos[k])));
    const c = mix(stops[k], stops[k + 1], f);
    t.set(c, i * 3);
  }
  return t;
}
/** Degradé de un color liso: sombra, medio tono, el color y un brillo (poco brillo en los muy oscuros) */
function solidLut(hex) {
  const c = hexRgb(hex);
  const dark = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] < 40;
  return lut([mix([0, 0, 0], c, 0.28), mix([0, 0, 0], c, 0.62), c, mix(c, [255, 255, 255], dark ? 0.14 : 0.35)], [0, 0.3, 0.66, 1]);
}
const camoLut = (id) => lut(CAMOS.find((c) => c.id === id).stops.map(hexRgb));

const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
/** Píxeles de la imagen de una textura (una vez por imagen) */
const pixelCache = new WeakMap();
function pixelsOf(image) {
  let d = pixelCache.get(image);
  if (!d) {
    const c = document.createElement('canvas');
    c.width = image.width;
    c.height = image.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(image, 0, 0);
    d = g.getImageData(0, 0, c.width, c.height);
    pixelCache.set(image, d);
  }
  return d;
}
/** Luz mínima y máxima de una zona (percentiles 1 y 99: ignora puntos sueltos) */
function lumRange(d, weight = null, inside = true) {
  const h = new Float64Array(256);
  let n = 0;
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    const w = weight ? (inside ? weight[p] : 1 - weight[p]) : 1;
    if (w < 0.5) continue;
    h[Math.round(lum(d, i))]++;
    n++;
  }
  const at = (q) => { let s = 0; for (let v = 0; v < 256; v++) { s += h[v]; if (s >= q * n) return v; } return 255; };
  const lo = at(0.01), hi = at(0.99);
  return [lo, Math.max(lo + 8, hi)];
}
/** Zona del chaleco dentro de la textura de la chaqueta: donde la versión verde (soldier.js) difiere de la negra */
function vestWeight(jacket, green) {
  const w = new Float32Array(jacket.width * jacket.height);
  const a = jacket.data, b = green.data;
  for (let i = 0, p = 0; i < a.length; i += 4, p++) {
    const diff = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
    w[p] = Math.min(1, Math.max(0, (diff - 12) / 22));
  }
  return w;
}

/** Textura nueva con los píxeles recoloreados (mismas propiedades que la original) */
function textureFrom(base, imageData) {
  const c = document.createElement('canvas');
  c.width = imageData.width;
  c.height = imageData.height;
  c.getContext('2d').putImageData(imageData, 0, 0);
  const t = new THREE.CanvasTexture(c);
  for (const k of ['flipY', 'wrapS', 'wrapT', 'colorSpace', 'anisotropy', 'channel']) t[k] = base[k];
  return t;
}
/** Mapea cada píxel por su luz (de lo a hi) a la tabla */
function paint(src, out, table, [lo, hi], weight = null, inside = true) {
  const s = src.data, o = out.data, k = 255 / (hi - lo);
  for (let i = 0, p = 0; i < s.length; i += 4, p++) {
    const w = weight ? (inside ? weight[p] : 1 - weight[p]) : 1;
    if (w <= 0) continue;
    const j = Math.min(255, Math.max(0, Math.round((lum(s, i) - lo) * k))) * 3;
    o[i] += (table[j] - o[i]) * w;
    o[i + 1] += (table[j + 1] - o[i + 1]) * w;
    o[i + 2] += (table[j + 2] - o[i + 2]) * w;
  }
}

const texCache = new Map(); // «pieza|opción» → textura (se comparte entre visores y jugadores)
const rangeCache = new WeakMap();
function cachedRange(src, key, weight, inside) {
  let r = rangeCache.get(src);
  if (!r) rangeCache.set(src, (r = {}));
  return (r[key] ??= lumRange(src.data, weight, inside));
}
function recolored(key, base, build) {
  if (!texCache.has(key)) {
    const src = pixelsOf(base.image);
    const out = new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
    build(src, out);
    texCache.set(key, textureFrom(base, out));
  }
  return texCache.get(key);
}

let greenPromise = null;
/** La textura del chaleco verde (la misma que usa soldier.js para nuestro equipo), solo para ubicar el chaleco */
function greenVestPixels() {
  greenPromise ||= new THREE.ImageLoader().loadAsync('models/chaleco_verde.jpg').then((img) => pixelsOf(img));
  return greenPromise;
}
let vestW = null;

/* ---------- vestir un soldado ---------- */
const near = (v, x) => Math.abs(v - x) < 0.0006;
const isGray = (r, g, b, x) => near(r, x) && near(g, x) && Math.abs(b - x) < 0.0012;
/** Guarda lo original del modelo la primera vez (materiales y colores propios: no toca a los demás jugadores) */
function prepare(root) {
  if (root.userData.av) return root.userData.av;
  const av = { mats: {}, colored: [] };
  root.traverse((o) => {
    if (!o.isMesh || o.material?.isMeshBasicMaterial) return; // las cápsulas de impacto
    const own = (m) => {
      const n = m.clone();
      n.userData.base = { map: m.origMap || m.map, color: m.color.clone(), metalness: m.metalness, roughness: m.roughness, opacity: m.opacity };
      av.mats[n.name] = n;
      return n;
    };
    o.material = Array.isArray(o.material) ? o.material.map(own) : own(o.material);
    const col = o.geometry.attributes.color;
    if (col) {
      o.geometry = o.geometry.clone();
      const c = o.geometry.attributes.color;
      const orig = new Float32Array(c.count * 3);
      for (let i = 0; i < c.count; i++) orig.set([c.getX(i), c.getY(i), c.getZ(i)], i * 3);
      av.colored.push({ mesh: o, orig, names: [].concat(o.material).map((m) => m.name) });
    }
  });
  root.userData.av = av;
  return av;
}

const linear = (hex, k = 1) => new THREE.Color(hex).multiplyScalar(k);

/* ---------- mangas arremangadas: tu soldado con los brazos descubiertos, como en primera persona ---------- */
// El modelo no tiene brazos debajo de la chaqueta, pero la textura del cuerpo («Body») todavía trae la piel de los dos
// brazos (franjas horizontales, la mano hacia la derecha). La manga, desde un poco arriba del codo hasta la muñeca,
// pasa a usar esa piel (mapeada como un cilindro alrededor de los huesos); el antebrazo además se afina un poco.
// Posición a lo largo del brazo (t): −1 en el hombro, 0 en el codo, 1 en la muñeca.
const SLEEVE = {
  from: -0.3, // la manga arremangada termina acá (un poco arriba del codo)
  thin: 0.84, // cuánto se afina el antebrazo (radio)
  u: [0.71, 0.86], // codo → muñeca en la textura de la piel
  uUpper: 0.11, // hombro → codo en la textura (hacia la izquierda)
  v: { Left: 0.605, Right: 0.785 }, // centro de cada brazo (la franja más oscura es el dorso, con vello)
  around: 0.18, // alto de cada franja: una vuelta completa al brazo
};
function rollSleeves(root) {
  if (root.userData.sleeves) return;
  let jacket = null, body = null;
  root.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const names = [].concat(o.material).map((m) => m.name);
    if (names.includes('material_6')) jacket = o;
    if (names.includes('Body')) body = o;
  });
  if (!jacket || !body || Array.isArray(jacket.material)) return;
  root.userData.sleeves = true;
  const bones = jacket.skeleton.bones;
  const idx = (n) => bones.findIndex((b) => b.name === 'mixamorig' + n);
  const inv = new THREE.Matrix4();
  const bindPos = (i) => new THREE.Vector3().setFromMatrixPosition(inv.copy(jacket.skeleton.boneInverses[i]).invert());
  // un tramo del brazo (del hueso a hacia b): eje, largo y referencias para medir el ángulo alrededor
  const segment = (a, b) => {
    const axis = b.clone().sub(a), len = axis.length();
    axis.divideScalar(len);
    const up = new THREE.Vector3(0, 1, 0).projectOnPlane(axis).normalize(); // en la pose de T: el dorso mira para arriba
    return { a, axis, len, up, across: new THREE.Vector3().crossVectors(axis, up) };
  };
  const sides = ['Left', 'Right'].map((side) => {
    const arm = idx(side + 'Arm'), fore = idx(side + 'ForeArm'), hand = idx(side + 'Hand');
    if (arm < 0 || fore < 0 || hand < 0) return null;
    const shoulder = bindPos(arm), elbow = bindPos(fore), wrist = bindPos(hand);
    return { side, arm, fore, hand, lower: segment(elbow, wrist), upper: segment(shoulder, elbow) };
  }).filter(Boolean);
  if (!sides.length) return;

  const geo = jacket.geometry.index ? jacket.geometry.toNonIndexed() : jacket.geometry.clone();
  const pos = geo.attributes.position, uv = geo.attributes.uv;
  const si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight;
  const n = pos.count;
  const p = new THREE.Vector3(), q = new THREE.Vector3(), r = new THREE.Vector3();
  // (bindMatrixInverse no sirve: en modo «attached» three.js la pisa con la inversa de la posición actual en el mundo)
  const bind = jacket.bindMatrix, unbind = bind.clone().invert();
  // cada vértice: ¿de qué brazo es (peso del brazo, el antebrazo y la mano)? y dónde queda a lo largo y alrededor
  const info = new Array(n);
  for (let i = 0; i < n; i++) {
    let best = null, bw = 0.5, lowerW = 0, upperW = 0;
    for (const s of sides) {
      let lw = 0, uw = 0;
      for (let k = 0; k < 4; k++) {
        const j = si.getComponent(i, k), w = sw.getComponent(i, k);
        if (j === s.fore || j === s.hand) lw += w;
        else if (j === s.arm) uw += w;
      }
      if (lw + uw > bw) { bw = lw + uw; best = s; lowerW = lw; upperW = uw; }
    }
    if (!best) { info[i] = null; continue; }
    p.fromBufferAttribute(pos, i).applyMatrix4(bind);
    const seg = lowerW >= upperW ? best.lower : best.upper;
    const along = q.copy(p).sub(seg.a).dot(seg.axis) / seg.len;
    r.copy(p).sub(seg.a).addScaledVector(seg.axis, -along * seg.len); // del eje hacia afuera
    const t = seg === best.lower ? along : along - 1;
    info[i] = { s: best, t, ang: Math.atan2(r.dot(seg.across), r.dot(seg.up)), r: r.clone() };
  }
  // el antebrazo se afina en el medio (todos los vértices del brazo, manga incluida: no se abren huecos en el borde)
  for (let i = 0; i < n; i++) {
    const f = info[i];
    if (!f) continue;
    // (en la muñeca vuelve al grosor original: si no, asoma el borde interno del guante)
    const k = 1 - (1 - SLEEVE.thin) * THREE.MathUtils.smoothstep(f.t, 0.05, 0.5) * (1 - THREE.MathUtils.smoothstep(f.t, 0.7, 0.92));
    p.fromBufferAttribute(pos, i).applyMatrix4(bind).addScaledVector(f.r, k - 1).applyMatrix4(unbind);
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  // triángulos de piel: los tres vértices en el mismo brazo, pasando la manga arremangada
  const tris = n / 3, skin = [];
  for (let t = 0; t < tris; t++) {
    const fs = [info[t * 3], info[t * 3 + 1], info[t * 3 + 2]];
    if (fs.every((f) => f && f.s === fs[0].s && f.t > SLEEVE.from)) skin.push(t);
  }
  if (!skin.length) return;
  for (const t of skin) {
    const fs = [info[t * 3], info[t * 3 + 1], info[t * 3 + 2]];
    // la costura queda debajo del brazo: un triángulo que la cruza se arma del mismo lado
    const angs = fs.map((f) => f.ang);
    if (Math.max(...angs) - Math.min(...angs) > Math.PI) for (let k = 0; k < 3; k++) if (angs[k] < 0) angs[k] += Math.PI * 2;
    for (let k = 0; k < 3; k++) {
      const f = fs[k];
      const u = f.t >= 0 ? THREE.MathUtils.lerp(SLEEVE.u[0], SLEEVE.u[1], f.t) : SLEEVE.u[0] + f.t * SLEEVE.uUpper;
      uv.setXY(t * 3 + k, u, SLEEVE.v[f.s.side] + (angs[k] / (Math.PI * 2)) * SLEEVE.around);
    }
  }
  // reordena: primero la chaqueta, después la piel (un grupo por material)
  const isSkin = new Uint8Array(tris);
  for (const t of skin) isSkin[t] = 1;
  const order = [];
  for (let t = 0; t < tris; t++) if (!isSkin[t]) order.push(t);
  const nJacket = order.length;
  for (const t of skin) order.push(t);
  for (const name in geo.attributes) {
    const at = geo.attributes[name], size = at.itemSize, src = at.array, dst = new src.constructor(src.length);
    order.forEach((t, j) => dst.set(src.subarray(t * 3 * size, (t + 1) * 3 * size), j * 3 * size));
    geo.setAttribute(name, new THREE.BufferAttribute(dst, size, at.normalized));
  }
  geo.clearGroups();
  geo.addGroup(0, nJacket * 3, 0);
  geo.addGroup(nJacket * 3, skin.length * 3, 1);
  geo.computeBoundingSphere();
  jacket.geometry = geo;
  const skinMat = [].concat(body.material).find((m) => m.name === 'Body');
  jacket.material = [jacket.material, skinMat];
}

/** Viste el soldado (el grupo que devuelve loadSoldier) con el avatar. Asíncrona la primera vez (zona del chaleco). */
export async function dressAvatar(root, avatar) {
  const a = sanitizeAvatar(avatar);
  const av = prepare(root);
  rollSleeves(root);
  const M = av.mats;
  // telas
  const jacket = M.material_6;
  const needVest = jacket && (a.camo !== 'bosque' || a.chaleco !== 'negro');
  if (needVest && !vestW) {
    const green = await greenVestPixels();
    const base = pixelsOf(jacket.userData.base.map.image);
    vestW = green.width === base.width && green.height === base.height ? vestWeight(base, green) : null;
  }
  if (M.Bottom) {
    const b = M.Bottom.userData.base.map;
    M.Bottom.map = a.camo === 'bosque' ? b : recolored(`pantalon|${a.camo}`, b, (src, out) => paint(src, out, camoLut(a.camo), cachedRange(src, 'all')));
  }
  if (jacket) {
    const b = jacket.userData.base.map;
    jacket.map = !needVest || !vestW ? b : recolored(`chaqueta|${a.camo}|${a.chaleco}`, b, (src, out) => {
      if (a.camo !== 'bosque') paint(src, out, camoLut(a.camo), cachedRange(src, 'camo', vestW, false), vestW, false);
      if (a.chaleco !== 'negro') paint(src, out, solidLut(choice('chaleco', a.chaleco).hex), cachedRange(src, 'vest', vestW, true), vestW, true);
    });
  }
  for (const [name, key] of [['Glove', 'guantes'], ['Shoes', 'botas']]) {
    const m = M[name];
    if (!m) continue;
    const b = m.userData.base.map;
    const id = a[key];
    m.map = id === PART[key].orig ? b : recolored(`${name}|${id}`, b, (src, out) => paint(src, out, solidLut(choice(key, id).hex), cachedRange(src, 'all')));
  }
  // visor
  const visor = M['MascaraVisor.001'];
  if (visor) {
    const v = choice('visor', a.visor), base = visor.userData.base;
    if (v.id === 'ahumado') {
      visor.color.copy(base.color);
      visor.metalness = base.metalness;
      visor.roughness = base.roughness;
      visor.opacity = base.opacity;
    } else {
      visor.color.copy(linear(v.hex, v.clear ? 1 : 0.9));
      visor.metalness = v.metal ? 0.85 : 0;
      visor.roughness = v.metal ? 0.12 : 0.05;
      visor.opacity = v.clear ? 0.35 : 0.92;
    }
  }
  // piezas lisas: máscara (equipo) y rifle y tolva (arma)
  const mask = a.mascara === 'negro' ? null : linear(choice('mascara', a.mascara).hex, 0.8);
  const gun = a.arma === 'negro' ? null : linear(choice('arma', a.arma).hex, 0.75);
  const hopper = a.tolva === 'negro' ? null : linear(choice('tolva', a.tolva).hex, 0.8);
  for (const { mesh, orig, names } of av.colored) {
    const c = mesh.geometry.attributes.color;
    const equipo = names.includes('Liso'), arma = names.includes('ArmaLiso');
    for (let i = 0; i < c.count; i++) {
      const r = orig[i * 3], g = orig[i * 3 + 1], bl = orig[i * 3 + 2];
      let out = null;
      if (equipo && mask && isGray(r, g, bl, 0.003)) out = mask; // la máscara (el gorro, el forro y el brazalete quedan)
      else if (arma && gun && (isGray(r, g, bl, 0.022) || isGray(r, g, bl, 0.018))) {
        const k = r / 0.022; // metal y plástico conservan su diferencia de tono
        c.setXYZ(i, gun.r * k, gun.g * k, gun.b * k);
        continue;
      } else if (arma && hopper && isGray(r, g, bl, 0.003)) out = hopper; // cuerpo de la tolva
      if (out) c.setXYZ(i, out.r, out.g, out.b);
      else c.setXYZ(i, r, g, bl);
    }
    c.needsUpdate = true;
  }
  return root;
}

/* ---------- primera persona: arma, tolva y guantes del juego (scene.js pone los nombres) ---------- */
/** materiales «armaMetal», «armaPlastico» (color de vértice ×0,05 aprox.), «tolvaCuerpo» y «guante» (textura) */
export function dressFirstPerson(root, avatar) {
  const a = sanitizeAvatar(avatar);
  root.traverse((o) => {
    if (!o.isMesh) return;
    const m = o.material;
    if (!m || Array.isArray(m)) return;
    const base = (m.userData.fpBase ??= { color: m.color.clone(), map: m.map });
    if (m.name === 'armaMetal' || m.name === 'armaPlastico') {
      // el arma es metálica (casi sin color propio): el color del avatar entra como un anodizado
      if (a.arma === 'negro') m.color.copy(base.color);
      else m.color.copy(linear(choice('arma', a.arma).hex, m.name === 'armaMetal' ? 9 : 11));
    } else if (m.name === 'tolvaCuerpo' && base.map) {
      // tolva con textura (la del modelo 3D): se pinta la textura, como los guantes
      m.map = a.tolva === 'negro' ? base.map
        : recolored(`fpTolva|${a.tolva}`, base.map, (src, out) => paint(src, out, solidLut(choice('tolva', a.tolva).hex), cachedRange(src, 'all')));
    } else if (m.name === 'tolvaCuerpo') {
      m.color.copy(a.tolva === 'negro' ? base.color : linear(choice('tolva', a.tolva).hex, 0.8));
    } else if (m.name === 'guante' && base.map) {
      m.map = a.guantes === 'original' ? base.map
        : recolored(`fpGuante|${a.guantes}`, base.map, (src, out) => paint(src, out, solidLut(choice('guantes', a.guantes).hex), cachedRange(src, 'all')));
    }
  });
}

/* ---------- visor 3D que gira al arrastrarlo ---------- */
/** Escena con la luz del visor (ambiente suave, sol y contraluz) */
function studio(renderer) {
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.6;
  scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x4a3f2c, 1.1));
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.4);
  sun.position.set(2.5, 4, 3.5);
  const rim = new THREE.DirectionalLight(0xbcd4ff, 1.4);
  rim.position.set(-3, 2.5, -3);
  scene.add(sun, rim);
  return { scene, pmrem };
}
/** Pose del visor: corriendo con el rifle cruzado, a un cuarto de la zancada (start() elige la fase al azar: se fija) */
function posed(s) {
  const rnd = Math.random;
  Math.random = () => 0.25;
  try { s.start(); } finally { Math.random = rnd; }
  s.update(0.05, 0);
  return s;
}

/** Fotos (data URL, cuadradas de size px) del busto del soldado con cada avatar, en el mismo orden.
 *  Un solo lienzo para todas; los avatares repetidos se fotografían una vez. Las llamadas van en fila. */
let snapQueue = Promise.resolve();
export function avatarSnapshots(avatars, size = 88, view = SNAP_VIEW) {
  const job = snapQueue.then(() => snapAll(avatars, size, view));
  snapQueue = job.catch(() => {});
  return job;
}
// encuadre del busto: la cámara mira a la cabeza (el soldado corre inclinado), desde adelante y un poco de costado
const SNAP_VIEW = { yaw: 0.5, dist: 2.2, up: 0.12, below: 0.1, fov: 24 };
async function snapAll(avatars, size, view) {
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  try {
    renderer.setPixelRatio(1);
    renderer.setSize(size, size, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const { scene, pmrem } = studio(renderer);
    const camera = new THREE.PerspectiveCamera(view.fov, 1, 0.1, 30);
    const s = posed(await loadSoldier({ ally: true }));
    s.root.rotation.y = view.yaw;
    scene.add(s.root);
    s.root.updateMatrixWorld(true);
    let head = null;
    s.root.traverse((o) => { if (!head && o.isBone && /head/i.test(o.name)) head = o; });
    const h = head ? head.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(0, 1.5, 0);
    const look = new THREE.Vector3(h.x, h.y - view.below, h.z);
    camera.position.set(h.x, h.y + view.up, h.z + view.dist);
    camera.lookAt(look);
    const done = new Map();
    const out = [];
    for (const a of avatars) {
      const av = sanitizeAvatar(a);
      const key = JSON.stringify(av);
      if (!done.has(key)) {
        await dressAvatar(s.root, av);
        renderer.render(scene, camera);
        done.set(key, canvas.toDataURL('image/png'));
      }
      out.push(done.get(key));
    }
    pmrem.dispose();
    return out;
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

/** Devuelve { el, set(avatar), dispose() }. El lienzo se libera solo cuando sale de la página. */
export function avatarViewer(avatar = DEFAULT_AVATAR) {
  const wrap = document.createElement('div');
  wrap.className = 'avatar-view';
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-label', 'Tu soldado en 3D. Arrastrá para girarlo.');
  canvas.setAttribute('role', 'img');
  const hint = document.createElement('p');
  hint.className = 'avatar-hint';
  hint.textContent = 'Cargando tu soldado…';
  wrap.append(canvas, hint);

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  } catch {
    hint.textContent = 'Tu navegador no puede mostrar el soldado en 3D.';
    return { el: wrap, set() {}, dispose() {} };
  }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const { scene, pmrem } = studio(renderer);
  // piso: un disco suave debajo de los pies
  const g = document.createElement('canvas');
  g.width = g.height = 128;
  const gx = g.getContext('2d');
  const grad = gx.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(0,0,0,.45)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  gx.fillStyle = grad;
  gx.fillRect(0, 0, 128, 128);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.6), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(g), transparent: true, depthWrite: false }));
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const camera = new THREE.PerspectiveCamera(26, 3 / 4, 0.1, 30);
  camera.position.set(0, 1.05, 5.1);
  camera.lookAt(0, 0.92, 0);
  const turn = new THREE.Group();
  scene.add(turn);

  let soldier = null, current = sanitizeAvatar(avatar), yaw = -0.5, vel = 0, dragging = false, lastX = 0, raf = 0, alive = true;
  const draw = () => {
    raf = 0;
    if (!alive) return;
    if (!dragging && Math.abs(vel) > 0.0005) { yaw += vel; vel *= 0.92; request(); }
    turn.rotation.y = yaw;
    renderer.render(scene, camera);
  };
  const request = () => { if (!raf && alive) raf = requestAnimationFrame(draw); };
  const resize = () => {
    const w = wrap.clientWidth || 300, h = canvas.clientHeight || Math.round(w * 4 / 3);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    request();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(wrap);

  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    lastX = e.clientX;
    vel = 0;
    canvas.setPointerCapture(e.pointerId);
    wrap.classList.add('dragging');
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    lastX = e.clientX;
    vel = dx * 0.012;
    yaw += vel;
    request();
  });
  const up = () => { if (!dragging) return; dragging = false; wrap.classList.remove('dragging'); request(); };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  // con el teclado: flechas para girar
  canvas.tabIndex = 0;
  canvas.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    yaw += e.key === 'ArrowLeft' ? -0.3 : 0.3;
    request();
  });

  const apply = async () => {
    if (!soldier) return;
    const want = current;
    await dressAvatar(soldier.root, want);
    if (want === current) request();
  };

  loadSoldier({ ally: true }).then((s) => {
    if (!alive) return;
    soldier = posed(s); // se ven la máscara, el arma y la tolva
    turn.add(s.root);
    hint.textContent = 'Arrastrá para girarlo';
    return apply();
  }).catch((e) => {
    console.warn('Avatar no disponible', e);
    hint.textContent = 'No se pudo cargar el soldado. Probá de nuevo en unos minutos.';
  });

  // se libera solo al salir de la página (el panel de la sección se rearma entero)
  let shown = false;
  const watch = setInterval(() => {
    if (wrap.isConnected) shown = true;
    else if (shown) dispose();
  }, 1500);
  function dispose() {
    if (!alive) return;
    alive = false;
    clearInterval(watch);
    ro.disconnect();
    cancelAnimationFrame(raf);
    pmrem.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
  return {
    el: wrap,
    set(a) { current = sanitizeAvatar(a); apply(); },
    dispose,
  };
}

/* ---------- muestras para los botones del editor ---------- */
/** Fondo CSS de la muestra de una opción */
export function swatchStyle(part, c) {
  if (part.camo) {
    const s = c.stops;
    return `conic-gradient(from 30deg, ${s[1]} 0 20%, ${s[3]} 0 38%, ${s[0]} 0 55%, ${s[2]} 0 72%, ${s[4]} 0 86%, ${s[1]} 0)`;
  }
  if (part.key === 'guantes' && c.id === 'original') return 'linear-gradient(135deg, #a29a86 0 60%, #eceae4 0)';
  if (c.metal) return `linear-gradient(135deg, ${c.hex}, #ffffff 45%, ${c.hex} 70%)`;
  return c.hex;
}
