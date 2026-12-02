/* ==========================================================================
   Soldado 3D que cruza corriendo (lo usa runners.js)
   - Modelo: «Soldier» de KolosStudios (poly.pizza/m/XT8jgwSesV), licencia CC BY 3.0
     (el crédito figura al pie de las páginas). Archivo: public/models/soldado.glb
   - Uniforme camuflado propio (woodland) pintado por código: no hace falta otra textura.
   - El modelo viene quieto, en pose de tiro. La carrera se anima por código: piernas,
     cadera y torso se mueven; brazos y rifle quedan en posición de tiro (trote táctico).
   - Al quedar eliminado levanta la mano izquierda, baja el rifle y se va caminando.
   ========================================================================== */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const SOLDIER_GLB = 'models/soldado.glb';
export const SOLDIER_HEIGHT = 1.9; // altura del soldado con casco (m)
const STRIDE = 2.9; // metros que avanza en un ciclo completo (dos pasos) corriendo
const WALK_STRIDE = 1.75; // ídem caminando

// colores del camuflado (woodland), de fondo a primer plano
const CAMO = { tan: '#8d875b', green: '#4c5d2c', brown: '#5f4429', black: '#1f1d17' };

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

/* Piernas más largas que las del modelo original (proporción más real): [muslo, canilla].
   Se estira cada hueso a lo largo de su eje y se corre hacia abajo la articulación siguiente;
   torso, brazos y pies quedan igual. */
const LEG_STRETCH = [1.18, 1.12];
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

/** Arma el soldado a partir del GLB ya cargado. Devuelve un grupo con los pies en y = 0 que mira hacia +Z. */
export function buildSoldier(gltf, { shadows = false, legStretch = LEG_STRETCH } = {}) {
  const model = gltf.scene;
  stretchLegs(model, legStretch);
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model, true);
  const s = SOLDIER_HEIGHT / (box.max.y - box.min.y);
  const unitsPerMeter = 1 / s;

  // materiales: uniforme camuflado, chaleco/botas/rifle negro mate
  const meshes = [];
  model.traverse((o) => {
    if (!o.isMesh) return;
    meshes.push(o);
    o.castShadow = shadows;
    o.frustumCulled = false; // la pose cambia: la esfera envolvente del reposo no sirve para recortar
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

  // animación propia: se quita la del archivo
  gltf.animations.length = 0;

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
  const parentOf = {
    hips: 'armature', spine: 'hips', chest: 'spine', uplegL: 'hips', legL: 'uplegL', footL: 'legL', uplegR: 'hips', legR: 'uplegR', footR: 'legR',
    shoulderL: 'chest', armL: 'shoulderL', forearmL: 'armL', shoulderR: 'chest', armR: 'shoulderR', forearmR: 'armR',
  };
  let phase = 0, gait = 1, out = 0, outTarget = 0;
  // puntería: el torso gira hacia la cámara para disparar aunque las piernas sigan corriendo en otra dirección
  let aimW = 0, aimOn = false, aimYaw = 0, aimYawTarget = 0;
  const AIM_MAX = 1.75; // giro máximo de la cintura para arriba (~100°)
  const qAim = new THREE.Quaternion();

  /** ph: fase del paso; k: 1 corre, ~0,6 camina, 0 quieto; w: 0 apuntando, 1 eliminado (mano arriba) */
  function pose(ph, k = 1, w = 0, yaw = 0) {
    // cadera: gira con cada paso; el torso compensa y se inclina hacia delante (el rifle sigue apuntando)
    D.hips.copy(q.setFromEuler(e.set(0.05 * k, 0.16 * Math.sin(ph) * k, 0))).multiply(rest.hips);
    D.spine.copy(q.setFromEuler(e.set(0.14 * k, -0.11 * Math.sin(ph) * k, 0.03 * Math.cos(ph) * k))).multiply(rest.spine);
    D.chest.copy(q.setFromEuler(e.set(0.02 * k, -0.04 * Math.sin(ph) * k, 0))).multiply(rest.chest);
    if (yaw) {
      // la columna toma parte del giro y el pecho lo completa: brazos, cabeza y rifle lo acompañan
      D.spine.premultiply(qAim.setFromAxisAngle(UP, yaw * 0.45));
      D.chest.premultiply(qAim.setFromAxisAngle(UP, yaw));
    }
    for (const L of legs) {
      const p = ph + L.phase;
      const swing = Math.max(0, Math.cos(p + 0.25)); // pierna que vuelve hacia delante: rodilla muy flexionada
      const thighA = (0.12 + 0.62 * Math.sin(p)) * k;
      const knee = (0.28 + 1.15 * smooth(swing)) * k + 0.08;
      side.set(1, 0, 0);
      segDir(thighA, dir).x += 0.07 * L.out;
      dir.normalize();
      D[L.up].copy(frame(dir, side, qa)).multiply(L.invThigh).multiply(rest[L.up]);
      segDir(thighA - knee, dir).x += 0.03 * L.out;
      dir.normalize();
      D[L.lo].copy(frame(dir, side, qa)).multiply(L.invShin).multiply(rest[L.lo]);
      // pie: plano al apoyar, punta hacia abajo al despegar y en el aire
      const toe = L.footPitch + (0.2 + 0.55 * swing - 0.25 * Math.max(0, Math.sin(p))) * k;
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
    pose(phase, gait, smooth(out), aimYaw * smooth(aimW) * (1 - out));
  }

  return {
    root, meshes, muzzle, update, pose,
    /** true: queda eliminado (levanta la mano y baja el rifle) */
    setOut(on) { outTarget = on ? 1 : 0; },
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
    start() { out = outTarget = 0; gait = 1; aimW = 0; aimOn = false; aimYaw = aimYawTarget = 0; },
  };
}

let gltfPromise = null;
/** Carga el modelo (una sola vez) y arma el soldado */
export function loadSoldier(opts) {
  gltfPromise ||= new GLTFLoader().loadAsync(SOLDIER_GLB);
  return gltfPromise.then((g) => buildSoldier(g, opts));
}
