/* ==========================================================================
   Soldado 3D que cruza corriendo (lo usa runners.js)
   - Modelo: «Soldier» de KolosStudios (poly.pizza/m/XT8jgwSesV), licencia CC BY 3.0
     (el crédito figura al pie de las páginas). Archivo: public/models/soldado.glb
   - Uniforme camuflado propio (woodland) pintado por código: no hace falta otra textura.
   - Opcional: tolva de paintball (la misma de la marcadora Bravo One, hopper.js) sobre el fusil.
   - Equipo (opcional): brazalete rojo o azul en la parte de arriba del brazo derecho.
   - El modelo viene quieto, en pose de tiro. Todo se anima por código: carrera (piernas,
     cadera y torso; brazos y fusil en posición de tiro), arrodillarse para cubrirse,
     asomarse para disparar y, al quedar eliminado, mano izquierda arriba y fusil bajo.
   - Cada llamada a loadSoldier() arma un soldado independiente (el archivo se baja una sola vez).
   ========================================================================== */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { buildHopper, HOPPER_BASE } from './hopper.js';

export const SOLDIER_GLB = 'models/soldado.glb';
export const SOLDIER_HEIGHT = 1.9; // altura del soldado con casco (m)
const STRIDE = 2.5; // metros que avanza en un ciclo completo (dos pasos) corriendo (con la carrera y las piernas del video el pie apoyado barre ~2,5 m por ciclo: no patina)
const WALK_STRIDE = 1.75; // ídem caminando

/* Carrera medida en video (corredor de costado con pasos largos, 171 pasos/min, 5 ciclos promediados con
   detección de postura): ángulos absolutos desde la vertical, en radianes y positivos hacia delante, como serie
   de Fourier de la fase p del paso [a0, cos p, sen p, cos 2p, sen 2p, …]. Muslo y canilla de una pierna (la otra
   va media vuelta corrida); pie: inclinación de talón a punta (+ = punta arriba); tronco: inclinación adelante. */
const RUN = {
  thigh: [0.1303, -0.3911, 0.5235, -0.0617, 0.1239, -0.048, -0.0489, -0.0117, -0.0067],
  shin: [-0.8936, -1.0086, -0.0602, -0.0343, -0.3071, -0.0461, 0.0297, 0.01, 0.0056],
  foot: [-1.1131, -1.3856, -0.173, -0.0551, -0.2046, 0.0042, -0.0202, -0.0032, -0.1],
  trunk: [0.1056, 0, 0, -0.026, 0.0402, 0, 0, -0.0029, -0.0027],
};
const fourier = (c, p) => {
  let v = c[0];
  for (let n = 1; 2 * n < c.length; n++) v += c[2 * n - 1] * Math.cos(n * p) + c[2 * n] * Math.sin(n * p);
  return v;
};

// colores del camuflado (woodland), de fondo a primer plano
const CAMO = { tan: '#8d875b', green: '#4c5d2c', brown: '#5f4429', black: '#1f1d17' };
/** Colores de equipo: van en un brazalete en la parte de arriba del brazo derecho */
export const TEAMS = { rojo: '#c62828', azul: '#1f5bd1' };
const ARMBAND = { at: 0.5, width: 0.055, gap: 0.004 }; // posición (fracción de la manga, del hombro al codo), ancho y holgura (m)
const armbandMats = {};

/** Copia independiente del modelo animado (huesos propios; la geometría se comparte) */
function cloneSkinned(source) {
  const clone = source.clone(true);
  const src = [], dst = [];
  source.traverse((o) => src.push(o));
  clone.traverse((o) => dst.push(o));
  const map = new Map(src.map((o, i) => [o, dst[i]]));
  dst.forEach((o, i) => {
    if (!o.isSkinnedMesh) return;
    const sk = src[i].skeleton;
    // matrices propias: stretchLegs las modifica y no debe afectar a los otros soldados
    o.bind(new THREE.Skeleton(sk.bones.map((b) => map.get(b)), sk.boneInverses.map((m) => m.clone())), o.bindMatrix);
  });
  return clone;
}

/** Uniforme camuflado: manchas 3D fijas al cuerpo (se mueven con él al correr) */
function camoMaterial(src, unitScale, shade) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0, flatShading: src.flatShading });
  m.name = 'camuflado';
  const u = {
    camoScale: { value: unitScale },
    camoTan: { value: new THREE.Color(CAMO.tan) },
    camoGreen: { value: new THREE.Color(CAMO.green) },
    camoBrown: { value: new THREE.Color(CAMO.brown) },
    camoBlack: { value: new THREE.Color(CAMO.black) },
    camoShade: { value: shade },
  };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec3 camoScale;\nvarying vec3 vCamo;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCamo = position * camoScale;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vCamo;
uniform vec3 camoTan, camoGreen, camoBrown, camoBlack;
uniform float camoShade;
float camoHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float camoNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(camoHash(i), camoHash(i + vec3(1, 0, 0)), f.x), mix(camoHash(i + vec3(0, 1, 0)), camoHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(camoHash(i + vec3(0, 0, 1)), camoHash(i + vec3(1, 0, 1)), f.x), mix(camoHash(i + vec3(0, 1, 1)), camoHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float camoFbm(vec3 p) { return camoNoise(p) * 0.65 + camoNoise(p * 2.3 + 5.1) * 0.35; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec3 p = vCamo * vec3(5.0, 3.2, 5.0); // manchas algo alargadas a lo largo del cuerpo
  vec3 c = camoTan;
  if (camoFbm(p) > 0.5) c = camoGreen;
  if (camoFbm(p * 1.25 + 17.0) > 0.58) c = camoBrown;
  if (camoFbm(p * 1.6 + 41.0) > 0.66) c = camoBlack;
  diffuseColor.rgb = c * camoShade;
}`);
  };
  m.customProgramCacheKey = () => 'camuflado-vikingo';
  return m;
}

/* ---------- utilidades de orientación (todo en el espacio del modelo) ---------- */
const _m = new THREE.Matrix4();
const _x = new THREE.Vector3(), _z = new THREE.Vector3();
/** Orientación con el eje Y del hueso en «dir» y su eje lateral lo más cerca posible de «side» */
function frame(dir, side, out) {
  _x.copy(side).addScaledVector(dir, -side.dot(dir)).normalize();
  _z.crossVectors(_x, dir);
  return out.setFromRotationMatrix(_m.makeBasis(_x, dir, _z));
}
const UP = new THREE.Vector3(0, 1, 0);
const segDir = (a, out) => out.set(0, -Math.cos(a), Math.sin(a)); // ángulo hacia delante desde la vertical
const smooth = (v) => v * v * (3 - 2 * v);
const _palm = new THREE.Vector3();
// arrodillado (ángulos hacia delante desde la vertical): muslo, canilla y pie de cada pierna
const KNEEL = { L: { thigh: 1.35, shin: -0.02, toe: null }, R: { thigh: -0.12, shin: -1.85, toe: 2.0 } };

/* Piernas más largas que las del modelo original: [muslo, canilla]. Medido con detección de postura igual que
   el corredor del video de referencia (pierna/tronco 1,50, muslo ≈ canilla); el soldado queda en 1,48.
   Se estira cada hueso a lo largo de su eje y se corre hacia abajo la articulación siguiente;
   torso, brazos y pies quedan igual. */
const LEG_STRETCH = [1.3, 1.28];
// inclinación lateral de muslo y canilla al correr (negativa = hacia adentro)
const RUN_NARROW = { thigh: -0.062, shin: 0.0, heel: 0.06 };
function stretchLegs(model, [thigh, shin]) {
  if (thigh === 1 && shin === 1) return;
  const done = new Set();
  model.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const { bones, boneInverses } = o.skeleton;
    bones.forEach((b, i) => {
      const k = /^upleg[LR]$/.test(b.name) ? thigh : /^leg[LR]$/.test(b.name) ? shin : 1;
      if (k === 1 || done.has(boneInverses[i])) return;
      done.add(boneInverses[i]);
      boneInverses[i].premultiply(new THREE.Matrix4().makeScale(1, k, 1)); // la malla se estira a lo largo del hueso
    });
  });
  for (const side of ['L', 'R']) {
    model.getObjectByName('leg' + side).position.y *= thigh; // rodilla más abajo
    model.getObjectByName('foot' + side).position.y *= shin; // tobillo más abajo
  }
}

/** Eje del cañón del fusil del modelo (en reposo): dirección principal de sus vértices y punta delantera */
function rifleAxis(parts) {
  const pts = [];
  const v = new THREE.Vector3();
  for (const o of parts) {
    const n = o.geometry.attributes.position.count;
    for (let i = 0; i < n; i++) pts.push(o.getVertexPosition(i, v).applyMatrix4(o.matrixWorld).clone());
  }
  if (!pts.length) return { dir: new THREE.Vector3(0, 0, 1), tip: new THREE.Vector3() };
  const c = pts.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(pts.length);
  // dirección principal (iteración de potencia sobre la covarianza)
  let dir = new THREE.Vector3(0, 0, 1);
  for (let it = 0; it < 12; it++) {
    const nd = new THREE.Vector3();
    for (const p of pts) { const d = v.copy(p).sub(c); nd.addScaledVector(d, d.dot(dir)); }
    dir = nd.normalize();
  }
  if (dir.z < 0) dir.negate(); // el soldado mira hacia +Z
  // punta: promedio de los vértices más adelantados (la boca del cañón)
  let max = -Infinity;
  for (const p of pts) max = Math.max(max, v.copy(p).sub(c).dot(dir));
  const tip = new THREE.Vector3();
  let k = 0;
  for (const p of pts) if (v.copy(p).sub(c).dot(dir) > max - 0.6) { tip.add(p); k++; }
  return { dir, tip: tip.divideScalar(k) };
}

/** Arma el soldado a partir del GLB ya cargado. Devuelve un grupo con los pies en y = 0 que mira hacia +Z. */
export function buildSoldier(gltf, { shadows = false, legStretch = LEG_STRETCH, team = null, hopper = false } = {}) {
  const model = cloneSkinned(gltf.scene);
  stretchLegs(model, legStretch);
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model, true);
  const s = SOLDIER_HEIGHT / (box.max.y - box.min.y);
  const unitsPerMeter = 1 / s;

  // materiales: uniforme camuflado, chaleco/botas negro mate
  const meshes = [];
  const rifle = [];
  model.traverse((o) => {
    if (!o.isMesh) return;
    if (/^M4/.test(o.name)) rifle.push(o);
    meshes.push(o);
    o.castShadow = shadows;
    o.frustumCulled = false; // la pose cambia: la esfera envolvente del reposo no sirve para recortar
    o.userData.mat = o.material.name; // material original (la camisa se usa para ubicar el brazalete)
    const unitScale = o.getWorldScale(new THREE.Vector3()).divideScalar(unitsPerMeter); // posición cruda → metros
    const swap = (mat) => {
      if (mat.name === 'Material.003') return camoMaterial(mat, unitScale, 1);
      if (mat.name === 'Material.002') return camoMaterial(mat, unitScale, 0.78);
      const n = mat.clone();
      n.metalness = Math.min(n.metalness, 0.15);
      n.roughness = Math.max(n.roughness, 0.7);
      return n;
    };
    o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
  });

  const bone = (n) => model.getObjectByName(n); // el cargador quita los puntos de los nombres: «upleg.L» → «uplegL»
  const B = {
    armature: bone('Armature'), hips: bone('hips'), spine: bone('spine'), chest: bone('chest'),
    uplegL: bone('uplegL'), legL: bone('legL'), footL: bone('footL'),
    uplegR: bone('uplegR'), legR: bone('legR'), footR: bone('footR'),
    shoulderL: bone('shoulderL'), armL: bone('armL'), forearmL: bone('forearmL'),
    shoulderR: bone('shoulderR'), armR: bone('armR'), forearmR: bone('forearmR'),
  };
  const feet = ['footL', 'toeL', 'toeL_end', 'footR', 'toeR', 'toeR_end'].map(bone).filter(Boolean);

  // orientación de reposo de cada hueso en el espacio del modelo
  const rest = {};
  for (const k in B) rest[k] = B[k].getWorldQuaternion(new THREE.Quaternion());
  const restLocal = {};
  for (const k in B) restLocal[k] = B[k].quaternion.clone();
  const restHips = B.hips.position.clone();
  const dirOf = (k) => new THREE.Vector3(0, 1, 0).applyQuaternion(rest[k]);
  const posOf = (o) => o.getWorldPosition(new THREE.Vector3());

  // marco de reposo de cada tramo de pierna (eje del hueso + eje de la rodilla)
  const legs = ['L', 'R'].map((side, i) => {
    const thigh = dirOf('upleg' + side), shin = dirOf('leg' + side), foot = dirOf('foot' + side);
    const hinge = new THREE.Vector3().crossVectors(thigh, shin).normalize();
    if (hinge.x < 0) hinge.negate();
    const inv = (d) => frame(d, hinge, new THREE.Quaternion()).invert();
    return {
      side, phase: i * Math.PI, out: side === 'L' ? 1 : -1,
      up: 'upleg' + side, lo: 'leg' + side, ft: 'foot' + side,
      invThigh: inv(thigh), invShin: inv(shin), invFoot: inv(foot),
      footPitch: Math.asin(THREE.MathUtils.clamp(-foot.y, -1, 1)),
    };
  });
  // brazos: marco de reposo (eje del hueso + eje del codo) y destino al quedar eliminado:
  // la mano izquierda arriba (la señal de «eliminado» del paintball) y el rifle bajo en la derecha
  const arms = ['L', 'R'].map((side) => {
    const up = dirOf('arm' + side), lo = dirOf('forearm' + side);
    const hinge = new THREE.Vector3().crossVectors(up, lo).normalize();
    const inv = (d) => frame(d, hinge, new THREE.Quaternion()).invert();
    const L = side === 'L';
    const upT = (L ? new THREE.Vector3(0.3, 0.93, 0.1) : new THREE.Vector3(-0.2, -0.93, 0.28)).normalize();
    const loT = (L ? new THREE.Vector3(0.06, 0.97, 0.26) : new THREE.Vector3(-0.08, -0.45, 0.9)).normalize();
    const hingeT = new THREE.Vector3().crossVectors(upT, loT).normalize();
    return {
      sh: 'shoulder' + side, up: 'arm' + side, lo: 'forearm' + side,
      shLocal: rest.chest.clone().invert().multiply(rest['shoulder' + side]),
      outUp: frame(upT, hingeT, new THREE.Quaternion()).multiply(inv(up)).multiply(rest['arm' + side]),
      outLo: frame(loT, hingeT, new THREE.Quaternion()).multiply(inv(lo)).multiply(rest['forearm' + side]),
    };
  });

  // mano izquierda abierta al quedar eliminado: dedos estirados (apenas abiertos en abanico), pulgar hacia afuera,
  // muñeca derecha y la palma mirando hacia adelante. El eje del hueso de la mano no apunta a los nudillos:
  // la dirección de la palma se toma de la muñeca al centro de los nudillos.
  const handL = bone('handL');
  const openHand = (() => {
    const base = ['thumbL', 'indexL', 'middleL', 'ringL', 'pinkyL'].map(bone);
    if (!handL || base.some((b) => !b) || !bone('middle_endL')) return null;
    const Y = new THREE.Vector3(0, 1, 0);
    const knMid = base.slice(1).reduce((acc, b) => acc.add(b.position), new THREE.Vector3()).divideScalar(4);
    const along = knMid.clone().normalize(); // muñeca → nudillos (espacio de la mano)
    // los dedos se cierran hacia la palma: la falange del medio (cerrada) marca de qué lado está
    const tip = handL.worldToLocal(bone('middle_endL').getWorldPosition(new THREE.Vector3())).sub(knMid);
    const palm = tip.addScaledVector(along, -tip.dot(along)).normalize();
    const flat = (p) => p.addScaledVector(along, -p.dot(along)).addScaledVector(palm, -p.dot(palm)); // a lo ancho de la palma
    const half = Math.max(...base.slice(1).map((b) => flat(b.position.clone().sub(knMid)).length())) || 1;
    const fingers = [];
    const add = (b, target) => {
      const restQ = b.quaternion.clone();
      const y = Y.clone().applyQuaternion(restQ);
      fingers.push({ b, rest: restQ, open: new THREE.Quaternion().setFromUnitVectors(y, target.normalize()).multiply(restQ) });
    };
    base.forEach((b, i) => {
      const side = flat(b.position.clone().sub(knMid)).divideScalar(half);
      add(b, i === 0 ? along.clone().multiplyScalar(0.65).add(side.setLength(0.75)) : along.clone().addScaledVector(side, 0.22));
      for (const c of b.children) if (c.isBone) add(c, Y.clone()); // segunda falange: sigue derecha
    });
    const basis = new THREE.Matrix4().makeBasis(along, palm, new THREE.Vector3().crossVectors(along, palm));
    return { fingers, rest: handL.quaternion.clone(), localT: basis.transpose() };
  })();

  // altura del pie más bajo, en coordenadas del grupo (antes de armarlo: del modelo)
  let toLocal = (v) => v;
  const minFootY = () => feet.reduce((m, b) => Math.min(m, toLocal(posOf(b)).y), Infinity);
  const soleOffset = box.min.y - minFootY(); // de los huesos del pie a la suela (unidades del modelo)

  // boca del rifle: punto más adelantado del M4, colgado del pecho para que acompañe al torso
  const muzzle = new THREE.Object3D();
  const gun = model.getObjectByName('M4');
  if (gun) {
    const g = new THREE.Box3().setFromObject(gun, true);
    muzzle.position.set((g.min.x + g.max.x) / 2, (g.min.y + g.max.y) / 2 + (g.max.y - g.min.y) * 0.15, g.max.z);
  } else muzzle.position.set(-0.2 * unitsPerMeter, 1.5 * unitsPerMeter, 1 * unitsPerMeter);
  B.chest.worldToLocal(muzzle.position);
  B.chest.add(muzzle);

  // tolva: sobre el fusil, a la altura del cargador (lejos de la cara); acompaña a la mano
  if (hopper && rifle.length) {
    const ax = rifleAxis(rifle);
    const hand = bone('handR').getWorldPosition(new THREE.Vector3());
    const at = ax.tip.clone().addScaledVector(ax.dir, hand.clone().sub(ax.tip).dot(ax.dir) + 0.24 * unitsPerMeter);
    const upv = new THREE.Vector3(0, 1, 0);
    const xv = new THREE.Vector3().crossVectors(upv, ax.dir).normalize();
    const yv = new THREE.Vector3().crossVectors(ax.dir, xv);
    // altura de la parte de arriba del fusil en ese tramo
    let top = 0;
    const v = new THREE.Vector3();
    for (const o of rifle) {
      const n = o.geometry.attributes.position.count;
      for (let i = 0; i < n; i++) {
        o.getVertexPosition(i, v).applyMatrix4(o.matrixWorld).sub(at);
        if (Math.abs(v.dot(ax.dir)) < 0.06 * unitsPerMeter) top = Math.max(top, v.dot(yv));
      }
    }
    const h = new THREE.Group();
    const loader = buildHopper({ detail: 0.4 });
    loader.position.set(0, -HOPPER_BASE.y, 0); // el cuello apoya en el origen del grupo
    h.add(loader);
    h.position.copy(at).addScaledVector(yv, top * 0.9);
    h.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xv, yv, ax.dir));
    h.scale.setScalar(unitsPerMeter);
    h.traverse((o) => o.isMesh && (o.castShadow = shadows));
    bone('handR').attach(h);
  }

  /* Brazalete del equipo: anillo que abraza la manga derecha, a mitad de camino entre el chaleco y el codo.
     La manga del modelo es un tubo con un aro de vértices en el hombro y otro en el codo: el brazalete
     sigue el eje de ese tubo y, en cada dirección, se apoya sobre la tela. */
  const shirt = meshes.find((o) => o.userData.mat === 'Material.003' && o.isSkinnedMesh);
  if (TEAMS[team] && shirt) {
    const A = posOf(B.armR), E = posOf(B.forearmR);
    const bd = E.clone().sub(A);
    const len = bd.length();
    bd.divideScalar(len);
    const bi = shirt.skeleton.bones.indexOf(B.armR);
    const { skinIndex, skinWeight } = shirt.geometry.attributes;
    const ends = [[new THREE.Vector3(), 0], [new THREE.Vector3(), 0]]; // centro de cada aro y cantidad de vértices
    const v = new THREE.Vector3();
    for (let i = 0; i < skinIndex.count; i++) {
      let w = 0;
      for (let c = 0; c < 4; c++) if (skinIndex.getComponent(i, c) === bi) w += skinWeight.getComponent(i, c);
      if (w < 0.5) continue;
      shirt.getVertexPosition(i, v).applyMatrix4(shirt.matrixWorld);
      const end = ends[+(v.clone().sub(A).dot(bd) / len > 0.4)];
      end[0].add(v);
      end[1]++;
    }
  if (ends[0][1] && ends[1][1]) {
    const c0 = ends[0][0].divideScalar(ends[0][1]), c1 = ends[1][0].divideScalar(ends[1][1]);
    const d = c1.clone().sub(c0).normalize();
    const e1 = new THREE.Vector3(0, 0, 1).addScaledVector(d, -d.z).normalize();
    const e2 = new THREE.Vector3().crossVectors(e1, d);
    const center = c0.clone().lerp(c1, ARMBAND.at);
    /* Contorno de la manga a esa altura: rayos desde el eje hacia afuera, en 24 direcciones y en tres cortes
       a lo ancho del brazalete; en cada dirección vale el corte donde la tela está más afuera. */
    const N = 24;
    const side0 = shirt.material.side;
    shirt.material.side = THREE.DoubleSide; // los rayos salen desde adentro
    const ray = new THREE.Raycaster();
    ray.far = 0.12 * unitsPerMeter;
    const radius = [];
    const dirj = new THREE.Vector3(), from = new THREE.Vector3();
    for (let j = 0; j <= N; j++) {
      const phi = (j / N) * Math.PI * 2;
      dirj.copy(e1).multiplyScalar(Math.sin(phi)).addScaledVector(e2, Math.cos(phi));
      let r = 0;
      for (const off of [-0.5, 0, 0.5]) {
        from.copy(center).addScaledVector(d, off * ARMBAND.width * unitsPerMeter);
        ray.set(from, dirj);
        const hit = shirt.raycast ? ray.intersectObject(shirt, false)[0] : null;
        if (hit) r = Math.max(r, hit.distance);
      }
      radius.push(r);
    }
    shirt.material.side = side0;
    const found = radius.filter((r) => r > 0);
    if (found.length > N / 2) {
      const avg = found.reduce((x, y) => x + y, 0) / found.length;
      for (let j = 0; j <= N; j++) radius[j] ||= avg; // dirección sin superficie: radio promedio
      radius[N] = radius[0];
      // anillo con algo de espesor y bordes redondeados (perfil girado alrededor del eje del brazo),
      // estirado en cada dirección hasta el contorno medido
      const gap = ARMBAND.gap * unitsPerMeter, th = 0.004 * unitsPerMeter;
      const ring = new THREE.LatheGeometry([
        [-0.5, -0.5], [0.5, -0.47], [1, -0.38], [1, 0.38], [0.5, 0.47], [-0.5, 0.5],
      ].map(([x, y]) => new THREE.Vector2(1 + x, y)), N);
      const p = ring.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i), rr = Math.hypot(x, z);
        let phi = Math.atan2(x, z);
        if (phi < -1e-6) phi += Math.PI * 2;
        const j = Math.min(N, Math.round((phi / (Math.PI * 2)) * N));
        const R = radius[j] + gap + (rr - 1) * th;
        p.setXYZ(i, (x / rr) * R, p.getY(i) * ARMBAND.width * unitsPerMeter, (z / rr) * R);
      }
      ring.computeVertexNormals();
      armbandMats[team] ||= new THREE.MeshStandardMaterial({ color: TEAMS[team], roughness: 0.75, metalness: 0 });
      const band = new THREE.Mesh(ring, armbandMats[team]);
      band.name = 'brazalete';
      band.castShadow = shadows;
      band.position.copy(center);
      band.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(e1, d, e2));
      B.armR.attach(band);
    }
  }
  }

  const root = new THREE.Group();
  root.name = 'soldado';
  model.scale.setScalar(s);
  model.position.y = -box.min.y * s; // en reposo, con los pies en el suelo (al correr lo ajusta pose())
  root.add(model);
  toLocal = (v) => root.worldToLocal(v);

  /* ---------- pose de carrera ---------- */
  const D = {}; // orientación deseada de cada hueso (espacio del modelo)
  for (const k in B) D[k] = rest[k].clone();
  const q = new THREE.Quaternion(), qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), e = new THREE.Euler();
  const X = new THREE.Vector3(1, 0, 0), dir = new THREE.Vector3(), side = new THREE.Vector3();
  const palmDir = new THREE.Vector3(0, 0, 1); // hacia dónde mira la palma levantada (espacio del soldado)
  const hq = new THREE.Quaternion(), ha = new THREE.Vector3(), hn = new THREE.Vector3(), hc = new THREE.Vector3(), hm = new THREE.Matrix4();
  const parentOf = {
    hips: 'armature', spine: 'hips', chest: 'spine', uplegL: 'hips', legL: 'uplegL', footL: 'legL', uplegR: 'hips', legR: 'uplegR', footR: 'legR',
    shoulderL: 'chest', armL: 'shoulderL', forearmL: 'armL', shoulderR: 'chest', armR: 'shoulderR', forearmR: 'armR',
  };
  let phase = 0, gait = 1, out = 0, outTarget = 0;
  // agachado: 0 de pie, 1 arrodillado (rodilla derecha en el suelo); ~0,45 se asoma por encima de una tarima
  let crouch = 0, crouchTarget = 0;
  // puntería: el torso gira hacia la cámara para disparar aunque las piernas sigan corriendo en otra dirección
  let aimW = 0, aimOn = false, aimYaw = 0, aimYawTarget = 0;
  const AIM_MAX = 1.75; // giro máximo de la cintura para arriba (~100°)
  const qAim = new THREE.Quaternion();

  /** ph: fase del paso; k: 1 corre, ~0,6 camina, 0 quieto; w: 0 apuntando, 1 eliminado (mano arriba);
      yaw: giro del torso para apuntar; c: 0 de pie, 1 arrodillado */
  function pose(ph, k = 1, w = 0, yaw = 0, c = 0) {
    // cadera: gira con cada paso; el torso compensa y se inclina hacia delante (el rifle sigue apuntando)
    D.hips.copy(q.setFromEuler(e.set(0.05 * k, 0.16 * Math.sin(ph) * k, 0))).multiply(rest.hips);
    D.spine.copy(q.setFromEuler(e.set(0.14 * k + 0.1 * c, -0.11 * Math.sin(ph) * k, 0.03 * Math.cos(ph) * k))).multiply(rest.spine);
    D.chest.copy(q.setFromEuler(e.set(0.02 * k, -0.04 * Math.sin(ph) * k, 0))).multiply(rest.chest);
    if (yaw) {
      // la columna toma parte del giro y el pecho lo completa: brazos, cabeza y rifle lo acompañan
      D.spine.premultiply(qAim.setFromAxisAngle(UP, yaw * 0.45));
      D.chest.premultiply(qAim.setFromAxisAngle(UP, yaw));
    }
    // carrera medida en video (r = 1) o paso más corto por fórmula (caminando, quieto)
    const r = smooth(THREE.MathUtils.clamp((k - 0.7) / 0.3, 0, 1));
    if (r > 0) D.spine.premultiply(q.setFromAxisAngle(X, (fourier(RUN.trunk, ph) - RUN.trunk[0]) * r)); // cabeceo del tronco en cada paso
    for (const L of legs) {
      const p = ph + L.phase;
      const swing = Math.max(0, Math.cos(p + 0.25)); // pierna que vuelve hacia delante: rodilla muy flexionada
      let thighA = (0.12 + 0.62 * Math.sin(p)) * k;
      const knee = (0.28 + 1.15 * smooth(swing)) * k + 0.08;
      let shinA = thighA - knee;
      // pie: plano al apoyar, punta hacia abajo al despegar y en el aire
      let toe = L.footPitch + (0.2 + 0.55 * swing - 0.25 * Math.max(0, Math.sin(p))) * k;
      if (r > 0) {
        thighA += (fourier(RUN.thigh, p) - thighA) * r;
        shinA += (fourier(RUN.shin, p) - shinA) * r;
        toe += (L.footPitch - fourier(RUN.foot, p) - toe) * r;
      }
      if (c > 0) {
        // arrodillado: pierna izquierda adelante (muslo horizontal, canilla vertical), rodilla derecha al suelo
        const K = KNEEL[L.side];
        thighA += (K.thigh - thighA) * c;
        shinA += (K.shin - shinA) * c;
        toe += ((K.toe ?? L.footPitch) - toe) * c;
      }
      side.set(1, 0, 0);
      // apertura lateral: caminando las piernas se abren un poco; corriendo se cierran y los pies pisan casi en línea
      // bajo el cuerpo, como en el video (cadera a ±10 cm del centro, pies a ±7 cm, sin que se rocen al cruzarse)
      segDir(thighA, dir).x += THREE.MathUtils.lerp(0.07, RUN_NARROW.thigh, r) * L.out;
      dir.normalize();
      D[L.up].copy(frame(dir, side, qa)).multiply(L.invThigh).multiply(rest[L.up]);
      // corriendo, el talón que sube por detrás se abre un poco para no rozar la canilla de la otra pierna
      segDir(shinA, dir).x += THREE.MathUtils.lerp(0.03, RUN_NARROW.shin + RUN_NARROW.heel * THREE.MathUtils.clamp((thighA - shinA - 0.8) / 1.2, 0, 1), r) * L.out;
      dir.normalize();
      D[L.lo].copy(frame(dir, side, qa)).multiply(L.invShin).multiply(rest[L.lo]);
      dir.set(0, -Math.sin(toe), Math.cos(toe));
      D[L.ft].copy(frame(dir, side, qa)).multiply(L.invFoot).multiply(rest[L.ft]);
    }
    for (const A of arms) {
      D[A.sh].copy(D.chest).multiply(A.shLocal);
      D[A.up].copy(D[A.sh]).multiply(restLocal[A.up]);
      D[A.lo].copy(D[A.up]).multiply(restLocal[A.lo]);
      if (w > 0) {
        D[A.lo].slerp(A.outLo, w);
        D[A.up].slerp(A.outUp, w);
      }
    }
    if (openHand) {
      for (const f of openHand.fingers) f.b.quaternion.slerpQuaternions(f.rest, f.open, w);
      // mano: de su posición en el fusil a muñeca derecha (palma en la línea del antebrazo) mirando hacia palmDir
      // (la cámara si se indicó con palmAt; si no, hacia adelante)
      hq.copy(D.forearmL).multiply(openHand.rest);
      ha.set(0, 1, 0).applyQuaternion(D.forearmL);
      hn.copy(palmDir).addScaledVector(ha, -palmDir.dot(ha)).normalize();
      hm.makeBasis(ha, hn, hc.crossVectors(ha, hn)).multiply(openHand.localT);
      hq.slerp(qa.setFromRotationMatrix(hm), w);
      handL.quaternion.copy(D.forearmL).invert().multiply(hq);
    }
    // orientación local = (orientación del padre)^-1 · deseada
    for (const k2 in parentOf) {
      const par = parentOf[k2];
      qb.copy(par === 'armature' ? rest.armature : D[par]).invert();
      B[k2].quaternion.copy(qb.multiply(D[k2]));
    }
    // pies en el suelo: el que apoya toca el piso; la cadera rebota sola
    B.hips.position.copy(restHips);
    model.position.y = 0;
    root.updateMatrixWorld(true);
    model.position.y = -(minFootY() + soleOffset * s);
  }

  /** Avanza la animación. speed en m/s: el paso pasa solo de carrera a caminata según la velocidad. */
  function update(dt, speed) {
    gait += (THREE.MathUtils.clamp(speed / 2.7, 0, 1) - gait) * Math.min(1, dt * 6);
    const stride = THREE.MathUtils.lerp(WALK_STRIDE, STRIDE, THREE.MathUtils.clamp((speed - 1.6) / 2.2, 0, 1));
    phase = (phase + (dt * speed / stride) * Math.PI * 2) % (Math.PI * 2);
    out = THREE.MathUtils.clamp(out + Math.sign(outTarget - out) * dt * 2.2, 0, 1); // ~0,45 s para levantar la mano
    aimW = THREE.MathUtils.clamp(aimW + (aimOn ? 1 : -1) * dt * 4, 0, 1); // ~0,25 s para girar y apuntar
    aimYaw += (aimYawTarget - aimYaw) * Math.min(1, dt * 10);
    crouch = THREE.MathUtils.clamp(crouch + Math.sign(crouchTarget - crouch) * Math.min(Math.abs(crouchTarget - crouch), dt * 2.6), 0, 1); // ~0,4 s
    pose(phase, gait, smooth(out), aimYaw * smooth(aimW) * (1 - out), smooth(crouch));
  }

  return {
    root, meshes, muzzle, update, pose,
    /** true: queda eliminado (levanta la mano y baja el fusil) */
    setOut(on) { outTarget = on ? 1 : 0; },
    /** Eliminado: la palma levantada mira hacia este punto del mundo (la cámara); null = hacia adelante */
    palmAt(point) {
      const l = point ? root.worldToLocal(_palm.copy(point)).setY(0) : _palm.set(0, 0, 0);
      if (l.lengthSq() > 1e-4) palmDir.copy(l.normalize()); else palmDir.set(0, 0, 1);
    },
    /** Agacharse: 0 de pie, 1 arrodillado detrás de una cobertura, ~0,45 asomado para disparar */
    setCrouch(v) { crouchTarget = THREE.MathUtils.clamp(v, 0, 1); },
    /** Cuánto está agachado ahora (0 a 1) */
    crouched: () => crouch,
    /** Apuntar hacia un punto del mundo (la cámara) girando el torso; on = false vuelve a mirar al frente */
    aimAt(point, on) {
      aimOn = on;
      if (!on) return;
      const local = root.worldToLocal(point.clone());
      aimYawTarget = THREE.MathUtils.clamp(Math.atan2(local.x, local.z), -AIM_MAX, AIM_MAX);
    },
    /** ¿Ya terminó de girar hacia el blanco? */
    aimReady: () => aimOn && aimW > 0.9 && Math.abs(aimYaw - aimYawTarget) < 0.12,
    /** Nueva pasada: corriendo y apuntando desde el primer cuadro */
    start() { out = outTarget = 0; gait = 1; aimW = 0; aimOn = false; aimYaw = aimYawTarget = 0; crouch = crouchTarget = 0; },
  };
}

/* ---------- retoques de la malla: piernas musculosas y puntera redonda de las botas ----------
   La malla original es muy simple: el muslo es un tubo recto (un anillo en la cadera y otro en la rodilla) y la
   punta de la bota una caja con el frente plano. Se subdividen solo los triángulos que cambian de forma y se
   mueven sus puntos. Todo se calcula en la pose en que está guardada la malla (de pie y simétrica), que no es
   la del esqueleto al cargar (en pose de tiro, con la pierna izquierda adelante y el pie derecho girado). */

/* Piernas: glúteo/isquiotibiales atrás y cuádriceps adelante en el muslo; pantorrilla atrás en la canilla (hasta
   la bota). Medidas como fracción del radio de la pierna en ese punto; t va de 0 (articulación de arriba) a 1. */
const MUSCLE = {
  thigh: { all: 0.14, back: 0.24, backAt: 0.35, front: 0.13, frontAt: 0.5 },
  calf: { back: 0.42, at: 0.28, end: 0.58, side: 0.06 },
};
/* Bota (dibujos del usuario sobre la vista de costado): más larga hacia adelante, con la punta redondeada (el centro
   del frente avanza, las esquinas casi no) y levantada como la suela curva de un borceguí real (si se baja la
   puntera parece un calcetín). Medidas en largos L (del tobillo al metatarso, en planta): talón en -0,37 L; la caja
   de los dedos va de 1 L a 1,72 L, con 0,37 L de medio ancho y 0,54 L de alto. stretch: cuánto se alarga desde el
   empeine (stretchFrom); spring: cuánto sube la punta, solo en el tramo final (desde springFrom) para que la suela
   quede apoyada en el piso casi todo el largo (si la curva empieza antes, el pie parece una banana); cap: cuánto
   más alta queda la parte de arriba de la puntera adelante (para que suba sin afinarse). */
const TOE = { start: 1, front: 1.72, halfWidth: 0.37, height: 0.54, nose: 0.22, stretchFrom: 0.6, stretch: 0.4, springFrom: 1.3, spring: 0.32, cap: 0.12 };
const bump = (t, a, b) => (t <= a || t >= b ? 0 : Math.sin(Math.PI * (t - a) / (b - a)));

/** Posición de una articulación en la pose en que está guardada la malla (la inversa de su matriz de enlace) */
function bindJoint(o, name) {
  const i = o.skeleton.bones.findIndex((b) => b.name === name);
  return i < 0 ? null : new THREE.Vector3().setFromMatrixPosition(o.skeleton.boneInverses[i].clone().invert());
}

/** Músculos de las piernas: devuelve los huesos que toca y la función que suma el desplazamiento de un punto */
function legMuscles(o) {
  const bones = o.skeleton.bones;
  // tramos: índice del hueso → [arriba, abajo, tipo, adelante]; «adelante» sale de hacia dónde apunta el pie
  const segs = new Map();
  for (const s of ['L', 'R']) {
    const [hip, knee, ankle, toe] = ['upleg', 'leg', 'foot', 'toe'].map((n) => bindJoint(o, n + s));
    if (!hip || !knee || !ankle || !toe) continue;
    const fwd = toe.clone().sub(ankle);
    segs.set(bones.findIndex((b) => b.name === 'upleg' + s), [hip, knee, 'thigh', fwd]);
    segs.set(bones.findIndex((b) => b.name === 'leg' + s), [knee, ankle, 'calf', fwd]);
  }
  const d = new THREE.Vector3(), rad = new THREE.Vector3(), side = new THREE.Vector3();
  return {
    bones: segs,
    add(p, bi, w, move) {
      const [a, b, kind, fwd] = segs.get(bi);
      d.copy(b).sub(a);
      const len = d.length();
      d.divideScalar(len);
      rad.copy(p).sub(a);
      const t = rad.dot(d) / len;
      rad.addScaledVector(d, -rad.dot(d));
      const r = rad.length();
      // solo la carne alrededor de ese hueso (con la rodilla flexionada, la pantorrilla queda lejos del eje del muslo)
      if (r < 1e-6 || t < -0.05 || t > 1.05 || r > (kind === 'thigh' ? 0.4 : 0.3) * len) return;
      rad.divideScalar(r);
      const f = side.copy(fwd).addScaledVector(d, -fwd.dot(d)).normalize().dot(rad); // 1 adelante, -1 atrás
      const back = Math.max(0, -f), front = Math.max(0, f), lat = 1 - Math.abs(f);
      let k;
      if (kind === 'thigh') {
        const M = MUSCLE.thigh;
        k = M.all * bump(t, 0.05, 0.95) + M.back * back * bump(t, M.backAt - 0.35, M.backAt + 0.5) + M.front * front * bump(t, M.frontAt - 0.4, M.frontAt + 0.4);
      } else {
        const M = MUSCLE.calf;
        k = (M.back * back ** 1.5 + M.side * lat) * (t < M.at ? bump(t, 0.02, 2 * M.at - 0.02) : bump(t, 2 * M.at - M.end, M.end));
      }
      move.addScaledVector(rad, r * k * w);
    },
  };
}

/** Puntera redonda de las botas (huesos del pie y de los dedos) */
function bootToes(o) {
  const bones = o.skeleton.bones;
  const feet = new Map();
  const g = o.geometry.attributes;
  for (const s of ['L', 'R']) {
    const [hip, ankle, toe] = ['upleg', 'foot', 'toe'].map((n) => bindJoint(o, n + s));
    if (!hip || !ankle || !toe) continue;
    const up = hip.clone().sub(ankle).normalize();
    const fwd = toe.clone().sub(ankle);
    fwd.addScaledVector(up, -fwd.dot(up));
    const L = fwd.length();
    fwd.divideScalar(L);
    const lat = new THREE.Vector3().crossVectors(up, fwd);
    const ids = ['foot', 'toe'].map((n) => bones.findIndex((b) => b.name === n + s));
    // suela: el punto más bajo de lo que mueven el pie y los dedos
    let sole = Infinity;
    const v = new THREE.Vector3();
    for (let i = 0; i < g.position.count; i++) {
      for (let c = 0; c < 4; c++) {
        if (ids.includes(g.skinIndex.getComponent(i, c)) && g.skinWeight.getComponent(i, c) > 0.5) sole = Math.min(sole, v.fromBufferAttribute(g.position, i).dot(up));
      }
    }
    const foot = { ankle, up, fwd, lat, L, sole };
    for (const i of ids) feet.set(i, foot);
  }
  const q = new THREE.Vector3();
  return {
    bones: feet,
    add(p, bi, w, move) {
      const F = feet.get(bi), T = TOE;
      q.copy(p).sub(F.ankle);
      const u = q.dot(F.fwd) / F.L, x = q.dot(F.lat) / F.L, h = (p.dot(F.up) - F.sole) / F.L;
      if (u <= T.stretchFrom || h < -0.05) return;
      const ramp = (a) => THREE.MathUtils.clamp((u - a) / (T.front - a), 0, 1);
      // más larga: todo lo que está delante del empeine avanza en proporción (la suela también)
      let du = T.stretch * ramp(T.stretchFrom);
      // punta levantada: solo el tramo final sube (curva suave) y la parte de arriba de la puntera un poco más
      const dh = T.spring * ramp(T.springFrom) ** 2 + T.cap * ramp(T.start) * THREE.MathUtils.clamp(h / T.height, 0, 1);
      // nariz redondeada: el centro del frente avanza más que las esquinas, sobre todo a media altura
      if (u > T.start) {
        const nose = Math.max(0, 1 - (x / T.halfWidth) ** 2);
        const vert = Math.max(0.1, 1 - ((h - 0.35 * T.height) / (0.75 * T.height)) ** 2);
        du += T.nose * ramp(T.start) ** 2 * nose * vert;
      }
      move.addScaledVector(F.fwd, du * F.L * w);
      move.addScaledVector(F.up, dh * F.L * w);
    },
  };
}

/** Subdivide los triángulos que cambian de forma y aplica los desplazamientos (la geometría queda propia de la malla) */
function reshapeMesh(o, movers, minMoveM) {
  const SUB = 3; // cada triángulo que cambia se parte en 3×3
  // menos que esto no se subdivide (en unidades del modelo armado; la malla tiene su propia escala)
  const minMove = minMoveM / o.matrixWorld.getMaxScaleOnAxis();
  const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
  const A = g.attributes, n = A.position.count;
  const names = Object.keys(A).filter((k) => !['position', 'normal', 'skinIndex', 'skinWeight'].includes(k));
  const touched = (i) => { for (let c = 0; c < 4; c++) if (A.skinWeight.getComponent(i, c) > 0.05 && movers.some((m) => m.bones.has(A.skinIndex.getComponent(i, c)))) return true; return false; };
  const out = { position: [], skinIndex: [], skinWeight: [] };
  names.forEach((k) => (out[k] = []));
  const p = new THREE.Vector3(), tmp = new THREE.Vector3();
  // punto con coordenadas baricéntricas bw del triángulo ids: interpola posición y pesos y calcula el desplazamiento
  const sample = (ids, bw) => {
    p.set(0, 0, 0);
    const wmap = new Map();
    ids.forEach((id, j) => {
      p.addScaledVector(tmp.fromBufferAttribute(A.position, id), bw[j]);
      for (let c = 0; c < 4; c++) {
        const w = A.skinWeight.getComponent(id, c) * bw[j];
        if (w > 0) wmap.set(A.skinIndex.getComponent(id, c), (wmap.get(A.skinIndex.getComponent(id, c)) || 0) + w);
      }
    });
    const top = [...wmap].sort((x, y) => y[1] - x[1]).slice(0, 4);
    const sum = top.reduce((s, x) => s + x[1], 0) || 1;
    const move = new THREE.Vector3();
    // suma por hueso, pesada por cuánto mueve ese hueso al punto
    for (const [bi, w] of top) for (const m of movers) if (m.bones.has(bi)) m.add(p, bi, w / sum, move);
    return { top, sum, move };
  };
  const emit = (ids, bw) => {
    const { top, sum, move } = sample(ids, bw);
    p.add(move);
    out.position.push(p.x, p.y, p.z);
    for (let c = 0; c < 4; c++) { out.skinIndex.push(top[c]?.[0] ?? 0); out.skinWeight.push((top[c]?.[1] ?? 0) / sum); }
    for (const k of names) {
      const it = A[k].itemSize;
      for (let c = 0; c < it; c++) out[k].push(ids.reduce((s, id, j) => s + A[k].array[id * it + c] * bw[j], 0));
    }
  };
  for (let t = 0; t < n; t += 3) {
    const ids = [t, t + 1, t + 2];
    // solo se subdivide donde cambia la forma (medido en el centro y en el medio de cada lado)
    const flat = !ids.some(touched) ||
      [[1 / 3, 1 / 3, 1 / 3], [0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5]].every((bw) => sample(ids, bw).move.length() < minMove);
    if (flat) {
      for (const i of ids) emit([i], [1]);
      continue;
    }
    const pt = (i, j) => [(SUB - i - j) / SUB, i / SUB, j / SUB]; // grilla baricéntrica: SUB² triangulitos
    for (let i = 0; i < SUB; i++) {
      for (let j = 0; j < SUB - i; j++) {
        for (const q of [pt(i, j), pt(i + 1, j), pt(i, j + 1)]) emit(ids, q);
        if (i + j < SUB - 1) for (const q of [pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1)]) emit(ids, q);
      }
    }
  }
  const ng = new THREE.BufferGeometry();
  ng.setAttribute('position', new THREE.Float32BufferAttribute(out.position, 3));
  ng.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(out.skinIndex, 4));
  ng.setAttribute('skinWeight', new THREE.Float32BufferAttribute(out.skinWeight, 4));
  for (const k of names) ng.setAttribute(k, new THREE.Float32BufferAttribute(out[k], A[k].itemSize));
  ng.computeVertexNormals(); // caras planas, como el resto del modelo
  o.geometry = ng;
}

/** Retoques de la malla (una sola vez: la geometría la comparten todos los soldados) */
/* Dedos redondeados: en el modelo cada dedo (la parte amarilla) es una cajita larga que abarca las dos falanges.
   Se quita la cajita y en su lugar van dos cápsulas de sección ovalada del mismo ancho y alto, una por falange,
   que se superponen en el nudillo (así el dedo se puede doblar sin abrirse). Van dentro de la misma malla (sin piezas
   extra que dibujar). Todo en el espacio de enlace: la inversa de boneInverses da cada hueso en la pose guardada. */
const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];
function roundFingers(o) {
  const bones = o.skeleton.bones, inv = o.skeleton.boneInverses;
  const idx = (n) => bones.findIndex((b) => b.name === n);
  const chains = [];
  for (const side of ['L', 'R']) for (const f of FINGERS) {
    const b0 = idx(f + side), b1 = idx(f + '_end' + side);
    if (b0 >= 0 && b1 >= 0) chains.push({ b0, b1, verts: [] });
  }
  if (!chains.length) return;
  const src = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry;
  const pos = src.attributes.position, si = src.attributes.skinIndex, sw = src.attributes.skinWeight;
  const main = (j) => { let b = -1, bw = 0; for (let k = 0; k < 4; k++) { const w = sw.getComponent(j, k); if (w > bw) { bw = w; b = si.getComponent(j, k); } } return b; };
  const chainOf = new Map();
  for (const c of chains) { chainOf.set(c.b0, c); chainOf.set(c.b1, c); }
  for (let j = 0; j < pos.count; j++) chainOf.get(main(j))?.verts.push(j);
  // se quedan los triángulos que no son de los dedos
  const names = Object.keys(src.attributes), out = {};
  for (const n of names) out[n] = [];
  const push = (n, j) => { const at = src.attributes[n]; for (let k = 0; k < at.itemSize; k++) out[n].push(at.array[j * at.itemSize + k]); };
  for (let t = 0; t < pos.count; t += 3) {
    if ([t, t + 1, t + 2].every((j) => chainOf.has(main(j)))) continue;
    for (let j = t; j < t + 3; j++) for (const n of names) push(n, j);
  }
  const v = new THREE.Vector3(), nrm = new THREE.Vector3(), m = new THREE.Matrix4(), nm = new THREE.Matrix3();
  const capsule = (bone, rx, rz, y0, y1, first) => {
    const r = Math.min(rx, rz), len = Math.max(0, y1 - y0 - 2 * r);
    // cápsula liviana: perfil de 6 puntos (punta, 45°, ecuador, ecuador, 45°, punta) girado en 6 lados
    const c45 = Math.SQRT1_2 * r, h = len / 2;
    const cap = new THREE.LatheGeometry([[0, -h - r], [c45, -h - c45], [r, -h], [r, h], [c45, h + c45], [0, h + r]].map(([x, y]) => new THREE.Vector2(x, y)), 6).toNonIndexed();
    cap.scale(rx / r, 1, rz / r);
    cap.translate(0, (y0 + y1) / 2, 0);
    cap.computeVertexNormals();
    m.copy(inv[bone]).invert(); // hueso → espacio de enlace
    nm.getNormalMatrix(m);
    const cp = cap.attributes.position, cn = cap.attributes.normal;
    for (let j = 0; j < cp.count; j++) {
      v.fromBufferAttribute(cp, j).applyMatrix4(m);
      nrm.fromBufferAttribute(cn, j).applyMatrix3(nm).normalize();
      for (const n of names) {
        if (n === 'position') out[n].push(v.x, v.y, v.z);
        else if (n === 'normal') out[n].push(nrm.x, nrm.y, nrm.z);
        else if (n === 'skinIndex') out[n].push(bone, 0, 0, 0);
        else if (n === 'skinWeight') out[n].push(1, 0, 0, 0);
        else push(n, first); // uv/color: los del dedo original (mismo color)
      }
    }
  };
  for (const c of chains) {
    if (c.verts.length < 4) continue;
    // la cajita entera en el espacio de la primera falange: sección (x, z) y largo (y)
    const box = new THREE.Box3();
    for (const j of c.verts) box.expandByPoint(v.fromBufferAttribute(pos, j).applyMatrix4(inv[c.b0]));
    const joint = v.setFromMatrixPosition(m.copy(inv[c.b1]).invert()).applyMatrix4(inv[c.b0]).y; // nudillo
    const tip = box.max.y - joint; // largo de la segunda falange
    const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
    const rx = (box.max.x - box.min.x) / 2, rz = (box.max.z - box.min.z) / 2, r = Math.min(rx, rz);
    const n0 = out.position.length;
    capsule(c.b0, rx, rz, box.min.y, joint + r, c.verts[0]);
    capsule(c.b1, rx, rz, -r, tip, c.verts[0]);
    // centrar la sección donde estaba la cajita (mismo corrimiento para las dos falanges, que en reposo están en línea)
    const toBind = m.copy(inv[c.b0]).invert();
    const d = new THREE.Vector3(cx, 0, cz).applyMatrix4(toBind).sub(new THREE.Vector3().applyMatrix4(toBind));
    for (let k = n0; k < out.position.length; k += 3) { out.position[k] += d.x; out.position[k + 1] += d.y; out.position[k + 2] += d.z; }
  }
  const geo = new THREE.BufferGeometry();
  for (const n of names) {
    const a = src.attributes[n];
    geo.setAttribute(n, new THREE.BufferAttribute(new a.array.constructor(out[n]), a.itemSize, a.normalized));
  }
  geo.computeBoundingBox(); geo.computeBoundingSphere();
  o.geometry = geo;
}

function reshapeSoldier(scene) {
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const name = o.material.name;
    if (/lambert/.test(name)) roundFingers(o); // las puntas amarillas de los dedos
    if (name === 'Material.002' || name === 'Material.003') reshapeMesh(o, [legMuscles(o)], 0.08); // pantalón y camisa (≈5 mm)
    else if (name === 'Material.001' && !/^M4/.test(o.name)) reshapeMesh(o, [bootToes(o)], 0.01); // botas (≈0,6 mm: con más, quedan grietas visibles en la puntera)
  });
}

let gltfPromise = null;
/** Carga el modelo (una sola vez) y arma el soldado */
export function loadSoldier(opts) {
  gltfPromise ||= new GLTFLoader().loadAsync(SOLDIER_GLB).then((g) => {
    reshapeSoldier(g.scene); // piernas musculosas y puntera redonda (una sola vez para todos)
    g.animations.length = 0; // animación propia (por código)
    return g;
  });
  return gltfPromise.then((g) => buildSoldier(g, opts));
}
