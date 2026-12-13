/* ==========================================================================
   Jugador de paintball 3D: el que cruza corriendo (runners.js) y los del juego en equipo (squad.js;
   los compañeros llevan chaleco verde y brazalete rojo: opción ally de loadSoldier)
   - Modelo: «Character (Type Tactical Man 1)» de LokitoBlu, máscara «Paintball Mask» de Lud985 y
     rifle «Low Poly Colt M4A1» de puresaltt (Sketchfab, CC BY 4.0; los créditos figuran al pie de las páginas).
     Armado en Blender con los scripts de tools/soldado/ (chaleco negro, brazalete azul, tolva de la tienda,
     manos que empuñan el rifle con la culata al hombro). Archivo: public/models/jugador.glb
   - Movimientos de Mixamo horneados en el archivo: «correr» (rifle cruzado, sin apuntar) y
     «disparar_corriendo» (corre apuntando). Las dos animaciones van sincronizadas por la fase del paso y
     se mezclan al apuntar; el ritmo de las piernas sigue a la velocidad real para que los pies no patinen.
   - Para apuntar a la cámara, la columna gira sobre las piernas (que siguen corriendo hacia donde iban).
   - Al quedar eliminado: frena y levanta la marcadora con la mano derecha («baja»), da media vuelta
     («vuelta180», o espejada «vuelta180_izq», para mostrar el frente a la cámara al girar) y se va caminando
     («caminar», en el lugar). Mientras gira y camina, el brazo derecho queda fijo en alto (pose de «baja»).
   - Para los impactos se usan cápsulas invisibles atadas a los huesos (rápidas) y las piezas del rifle.
   ========================================================================== */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const SOLDIER_GLB = 'models/jugador.glb';
export const SOLDIER_HEIGHT = 1.9; // altura del jugador parado, con gorro y máscara (m)

/* Medido en Blender sobre las animaciones (tools/soldado/exportar_web.py y fase_pie.py), en cm del modelo:
   cuánto avanza el pie apoyado en un ciclo completo (dos pasos). Las dos pisan con el pie izquierdo en la misma
   fase del ciclo (0,20 y 0,21), así que se pueden mezclar con la misma fase. */
const CLIPS = {
  run: { name: 'correr', stride: 267.1, cycle: 20 / 30 }, // cycle: segundos de un ciclo (sin el cuadro repetido)
  shoot: { name: 'disparar_corriendo', stride: 183.7, cycle: 28 / 30 },
  walk: { name: 'caminar', stride: 172.7, cycle: 31 / 30, body: true }, // body: sin el brazo derecho
  baja: { name: 'baja' },
  turnR: { name: 'vuelta180', body: true }, // gira hacia su derecha
  turnL: { name: 'vuelta180_izq', body: true }, // gira hacia su izquierda
  arm: { name: 'baja', arm: true }, // solo el brazo derecho, quieto en alto
  crouch: { name: 'agachado', cycle: 63 / 30 }, // arrodillado apuntando (detrás de un tacho)
  // para atrás: las piernas (y la cadera) de «correr_atras» (Mixamo, tools/soldado/correr_atras.py) y, de la cintura
  // para arriba, «disparar_corriendo», que tiene el agarre del arma (el de Mixamo sostiene el rifle de otra forma)
  back: { name: 'correr_atras', stride: 132.4, cycle: 16 / 30, legs: true },
  backUp: { name: 'disparar_corriendo', upper: true },
  jump: { name: 'saltar' }, // en el aire con las piernas recogidas (0–0,07 s), las estira, toca el piso (0,3 s) y amortigua
};
/** Tiempos de «saltar» (s): arriba con las piernas recogidas, empieza a estirarlas, toca el piso, termina de amortiguar */
export const JUMP_CLIP = { top: 0.07, fall: 0.07, land: 0.3, end: 0.667 };
const CROUCH_OFFSET = 0.56;
const JUMP_TURN = 0.8; // en «saltar» todo el cuerpo está girado 46° a su derecha: se lo endereza (como al correr) // en «agachado» el cañón apunta 32° a la izquierda de hacia donde mira el cuerpo
const CROUCH_TIME = 0.4; // segundos para agacharse o levantarse
const BACK_TIME = 0.2; // segundos para pasar de correr hacia adelante a correr hacia atrás (y al revés)
const LEGS = /^mixamorig(Hips|(Left|Right)(UpLeg|Leg|Foot|ToeBase|Toe_End))\./;
// eliminado (segundos desde el impacto): frena, sostiene la mano arriba, gira y camina
const OUT_RAISE = 0.35; // pasa de la carrera a la baja
const ARM_UP = 1.0; // en «baja» la mano queda arriba a este tiempo (se sostiene ahí)
const TURN_AT = 0.9; // empieza la media vuelta
const TURN_DUR = 1.0; // dura la media vuelta (termina mirando para atrás)
const RIGHT_ARM = new Set(['Shoulder', 'Arm', 'ForeArm', 'Hand', 'HandIndex1', 'HandIndex2', 'HandIndex3', 'HandIndex4'].map((n) => 'mixamorigRight' + n));
// en «disparar_corriendo» el cañón apunta 22,6° a la izquierda de hacia donde corre
const AIM_OFFSET = 0.394;
// corriendo para atrás (torso de «disparar_corriendo» sobre la cadera de «correr_atras») el cañón queda 15,6° a la derecha
const BACK_OFFSET = 0.273;
const AIM_MAX = 1.75; // giro máximo de la cintura para arriba (~100°)
const SPINE = ['mixamorigSpine', 'mixamorigSpine1', 'mixamorigSpine2']; // reparten el giro para apuntar

/* Cápsulas para los impactos: [hueso, hueso hasta donde llega, radio (m)] */
const HIT = [
  ['Hips', 'Spine2', 0.17], ['Spine2', 'Neck', 0.18], ['Neck', 'HeadTop_End', 0.13],
  ['LeftArm', 'LeftForeArm', 0.065], ['LeftForeArm', 'LeftHand', 0.055],
  ['RightArm', 'RightForeArm', 0.065], ['RightForeArm', 'RightHand', 0.055],
  ['LeftUpLeg', 'LeftLeg', 0.09], ['LeftLeg', 'LeftFoot', 0.065], ['LeftFoot', 'LeftToe_End', 0.06],
  ['RightUpLeg', 'RightLeg', 0.09], ['RightLeg', 'RightFoot', 0.065], ['RightFoot', 'RightToe_End', 0.06],
];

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
    o.bind(new THREE.Skeleton(sk.bones.map((b) => map.get(b)), sk.boneInverses.map((m) => m.clone())), o.bindMatrix);
  });
  return clone;
}

/* Lo que el formato web no transporta de los materiales de Blender: en la ropa, el guante y las botas la aspereza
   sale de un cálculo sobre la textura: se deja mate. Las piezas de color liso (gorro, máscara, forro, brazalete en
   «Liso»; rifle y tolva en «ArmaLiso») traen el color en los vértices (tools/soldado/optimizar.py); el visor
   comparte esa malla pero usa su propio color. */
const MATTE = new Set(['Body', 'Bottom', 'Glove', 'Shoes', 'material_6']);
const OWN_COLOR = new Set(['MascaraVisor.001']);

/** Material estándar (más liviano que el «físico» que arma el cargador por las extensiones de Blender) */
function lighten(m) {
  let n = m;
  if (m.isMeshPhysicalMaterial) {
    n = new THREE.MeshStandardMaterial();
    for (const k of ['name', 'color', 'map', 'normalMap', 'normalScale', 'roughness', 'roughnessMap', 'metalness', 'metalnessMap',
      'aoMap', 'emissive', 'emissiveMap', 'emissiveIntensity', 'transparent', 'opacity', 'alphaTest', 'side', 'vertexColors', 'depthWrite']) {
      const v = m[k];
      if (v === undefined) continue;
      n[k] = v && typeof v.clone === 'function' && !v.isTexture ? v.clone() : v;
    }
  }
  if (OWN_COLOR.has(n.name)) n.vertexColors = false;
  if (MATTE.has(n.name)) {
    n.roughness = 0.88;
    n.roughnessMap = n.metalnessMap = null;
    n.metalness = 0;
  }
  return n;
}

const smooth = (v) => v * v * (3 - 2 * v);

/* Equipo del jugador (juego en equipo): chaleco verde y brazalete rojo. El modelo trae el del equipo azul
   (chaleco negro y brazalete azul). El chaleco está pintado dentro de la textura de la chaqueta: la versión verde
   es otra imagen (tools/soldado/pintar_chaleco.py … verde). El brazalete está en los colores de vértice de «Liso». */
const VEST_GREEN = 'models/chaleco_verde.jpg';
const ARMBAND_RED = [0.45, 0.006, 0.006]; // lineal (≈ #b30f0f)
let vestPromise = null;
function loadVest() {
  vestPromise ||= new THREE.TextureLoader().loadAsync(VEST_GREEN).then((t) => {
    t.flipY = false; // como las texturas del GLB
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  });
  return vestPromise;
}
/** Viste al jugador con los colores de nuestro equipo (copia materiales y colores: no toca a los demás) */
function dressAlly(model, vest) {
  model.traverse((o) => {
    if (!o.isMesh) return;
    const mats = [].concat(o.material);
    const vestMat = mats.find((m) => m.name === 'material_6');
    if (vestMat) {
      const m = vestMat.clone();
      m.map = vest;
      m.origMap = vestMat.map; // la chaqueta con el chaleco negro (avatar.js la usa para ubicar y pintar el chaleco)
      o.material = Array.isArray(o.material) ? o.material.map((x) => (x === vestMat ? m : x)) : m;
    }
    const col = o.geometry.attributes.color;
    if (col && mats.some((m) => m.name === 'Liso')) {
      // brazalete: los únicos vértices azules (los demás son negros o grises casi negros)
      const g = o.geometry.clone();
      const c = g.attributes.color;
      for (let i = 0; i < c.count; i++) {
        if (c.getZ(i) > 0.06 && c.getZ(i) > 4 * c.getX(i)) c.setXYZ(i, ...ARMBAND_RED);
      }
      o.geometry = g;
    }
  });
}

/** Arma el jugador a partir del GLB ya cargado. Devuelve un grupo con los pies en y = 0 que mira hacia +Z.
 *  vest: textura del chaleco verde (jugador de nuestro equipo); sin ella, equipo azul. */
/** shadows: true (todo proyecta sombra), 'body' (solo el cuerpo, sin la marcadora: sombra liviana para el celular) o false */
export function buildSoldier(gltf, { shadows = false, vest = null } = {}) {
  const model = cloneSkinned(gltf.scene);
  model.updateMatrixWorld(true);
  const bone = (n) => model.getObjectByName('mixamorig' + n);

  // altura en la pose de reposo (solo el cuerpo, sin el rifle): unidades del archivo → metros
  const skinned = [];
  model.traverse((o) => o.isSkinnedMesh && skinned.push(o));
  const box = new THREE.Box3();
  for (const o of skinned) box.union(new THREE.Box3().setFromObject(o, true));
  const s = SOLDIER_HEIGHT / (box.max.y - box.min.y);

  const rifle = [];
  model.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = shadows === true || (shadows === 'body' && o.isSkinnedMesh);
    o.frustumCulled = false; // la pose cambia: la envolvente del reposo no sirve para recortar
    o.material = Array.isArray(o.material) ? o.material.map(lighten) : lighten(o.material);
    if (!o.isSkinnedMesh) rifle.push(o); // rifle y tolva (cuelgan de la mano derecha)
  });
  if (vest) dressAlly(model, vest);

  const muzzle = model.getObjectByName('Boca') || new THREE.Object3D();

  // cápsulas invisibles para los impactos, en metros, atadas a cada hueso
  const hitMat = new THREE.MeshBasicMaterial();
  const hitboxes = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), q = new THREE.Quaternion();
  for (const [from, to, r] of HIT) {
    const A = bone(from), B = bone(to);
    if (!A || !B) continue;
    A.getWorldPosition(a);
    B.getWorldPosition(b);
    const len = a.distanceTo(b) * s;
    const cap = new THREE.Mesh(new THREE.CapsuleGeometry(r, Math.max(0.01, len - r), 3, 8), hitMat);
    cap.visible = false;
    cap.position.copy(a).add(b).multiplyScalar(0.5);
    cap.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    cap.scale.setScalar(1 / s); // la geometría está en metros; el modelo, en sus unidades
    model.add(cap);
    model.updateMatrixWorld(true);
    A.attach(cap);
    hitboxes.push(cap);
  }

  const root = new THREE.Group();
  root.name = 'jugador';
  model.scale.setScalar(s);
  model.position.y = -box.min.y * s; // pies en el suelo
  root.add(model);

  // animaciones: todas suenan siempre (en pausa) y se mezclan con pesos; el tiempo de cada una lo pone el código
  const mixer = new THREE.AnimationMixer(model);
  const act = {};
  const isArm = (t) => RIGHT_ARM.has(t.name.split('.')[0]);
  for (const k in CLIPS) {
    const C = CLIPS[k];
    let clip = gltf.animations.find((c) => c.name === C.name);
    if (!clip) continue;
    // las animaciones exportadas empiezan en el cuadro 1 (0,033 s): se corren a 0 para que el ciclo empalme sin congelarse
    // un instante y saltar en cada vuelta (se veía «cuadro por cuadro»); copia, porque el modelo cargado se comparte
    const t0 = Math.min(...clip.tracks.map((t) => t.times[0]));
    if (t0 > 0) {
      clip = clip.clone();
      for (const t of clip.tracks) t.shift(-t0);
      clip.resetDuration();
    }
    if (C.arm) clip = new THREE.AnimationClip(C.name + '_brazo', -1, clip.tracks.filter(isArm));
    else if (C.body) clip = new THREE.AnimationClip(C.name + '_cuerpo', -1, clip.tracks.filter((t) => !isArm(t)));
    else if (C.legs) clip = new THREE.AnimationClip(C.name + '_piernas', -1, clip.tracks.filter((t) => LEGS.test(t.name)));
    else if (C.upper) clip = new THREE.AnimationClip(C.name + '_torso', -1, clip.tracks.filter((t) => !LEGS.test(t.name)));
    const ac = mixer.clipAction(clip);
    ac.play();
    ac.paused = true;
    ac.setEffectiveWeight(0);
    act[k] = ac;
  }
  const spine = SPINE.map((n) => model.getObjectByName(n)).filter(Boolean);
  const hips = model.getObjectByName('mixamorigHips');

  let phase = 0, walkPhase = 0, backPhase = 0; // 0..1 del ciclo de dos pasos (corriendo / caminando / para atrás)
  let backOn = false, backW = 0;
  let aimW = 0, aimOn = false, aimYaw = 0, aimYawTarget = 0;
  let out = false, outT = 0, turnDir = -1;
  let crouchOn = false, crouchW = 0, crouchT = 0;
  let jumpW = 0, jumpT = 0; // salto: lo maneja quien lo usa (peso y tiempo del clip, cuadro a cuadro)
  const ws = new THREE.Vector3(), pq = new THREE.Quaternion(), axis = new THREE.Vector3(), tq = new THREE.Quaternion();
  const UP = new THREE.Vector3(0, 1, 0);

  // Los giros se suman a la pose de la animación. Si la animación no avanzó (quieto, o en pausa con dt = 0) three.js no
  // vuelve a escribir los huesos, y el giro del cuadro anterior seguía ahí: se acumulaba y el torso daba vueltas sin
  // parar. Por eso se guarda la pose de la animación de cada hueso girado y se repone antes de girar de nuevo.
  const twisted = new Map(); // hueso → { pose: de la animación, done: como quedó girado }
  function untwist() {
    for (const [bn, t] of twisted) if (bn.quaternion.equals(t.done)) bn.quaternion.copy(t.pose);
    twisted.clear();
  }
  /** Gira la columna alrededor de la vertical del mundo (repartido entre las vértebras) */
  function twist(yaw, bones = spine) {
    if (Math.abs(yaw) < 1e-4) return;
    for (const bn of bones) {
      if (!twisted.has(bn)) twisted.set(bn, { pose: bn.quaternion.clone(), done: new THREE.Quaternion() });
      bn.parent.getWorldQuaternion(pq).invert();
      axis.copy(UP).applyQuaternion(pq);
      bn.quaternion.premultiply(tq.setFromAxisAngle(axis, yaw / bones.length));
      twisted.get(bn).done.copy(bn.quaternion);
      bn.updateMatrixWorld(true);
    }
  }

  const set = (k, w, time) => {
    const a = act[k];
    if (!a) return;
    a.setEffectiveWeight(w);
    if (w > 0) a.time = time;
  };
  const scaleNow = () => s * root.getWorldScale(ws).y; // cm del modelo → metros del mundo

  /** Avanza la animación. speed: velocidad del jugador en el mundo (m/s), para que el paso acompañe.
   *  stand (opcional, 0..1): quieto, la zancada se acomoda de a poco en esa fase (tu soldado, cuando no caminás). */
  function update(dt, speed, stand = null) {
    if (out) outT += dt;
    aimW = THREE.MathUtils.clamp(aimW + (aimOn && !out ? 1 : -1) * dt * 4, 0, 1); // ~0,25 s para apuntar
    aimYaw += (aimYawTarget - aimYaw) * Math.min(1, dt * 10);
    crouchW = THREE.MathUtils.clamp(crouchW + (crouchOn && !out ? 1 : -1) * (dt / CROUCH_TIME), 0, 1);
    backW = THREE.MathUtils.clamp(backW + (backOn && !out && act.back ? 1 : -1) * (dt / BACK_TIME), 0, 1);
    const w = smooth(aimW), k = scaleNow(), cw = smooth(crouchW), jw = out || !act.jump ? 0 : jumpW, rw = smooth(backW);
    for (const key in act) act[key].setEffectiveWeight(0); // cada cuadro arranca sin mezcla: abajo se pone lo que suena
    // carrera (también mientras frena al quedar eliminado)
    const bw = out ? smooth(Math.min(1, outT / OUT_RAISE)) : 0;
    if (bw < 1) {
      const stride = THREE.MathUtils.lerp(CLIPS.run.stride, CLIPS.shoot.stride, w) * k;
      if (stand != null && speed < 0.05) phase = (phase + (((stand - phase + 1.5) % 1) - 0.5) * Math.min(1, dt * 5) + 1) % 1;
      else phase = (phase + (dt * Math.max(0, speed)) / stride) % 1;
      const fw = (1 - bw) * (1 - cw) * (1 - jw); // de pie (ni agachado ni en el aire)
      set('run', fw * (1 - rw) * (1 - w), phase * CLIPS.run.cycle);
      set('shoot', fw * (1 - rw) * w, phase * CLIPS.shoot.cycle);
      // para atrás: piernas de «correr_atras» y torso apuntando, con el paso en la misma fase
      if (rw > 0) {
        if (stand != null && speed < 0.05) backPhase = (backPhase + (((stand - backPhase + 1.5) % 1) - 0.5) * Math.min(1, dt * 5) + 1) % 1;
        else backPhase = (backPhase + (dt * Math.max(0, speed)) / (CLIPS.back.stride * k)) % 1;
        set('back', fw * rw, backPhase * CLIPS.back.cycle);
        set('backUp', fw * rw, backPhase * CLIPS.shoot.cycle);
      } else backPhase = phase;
      // agachado detrás de un tacho (apuntando con el torso)
      if (cw > 0) {
        crouchT = (crouchT + dt) % CLIPS.crouch.cycle;
        set('crouch', (1 - bw) * cw * (1 - jw), crouchT);
      }
      if (jw > 0) set('jump', (1 - bw) * jw, jumpT);
    }
    if (out) {
      const turn = turnDir > 0 ? 'turnL' : 'turnR';
      if (outT < TURN_AT + TURN_DUR) {
        // levanta la marcadora y la sostiene; después gira con el brazo quieto arriba
        const tw = smooth(THREE.MathUtils.clamp((outT - TURN_AT) / 0.2, 0, 1));
        set('baja', bw * (1 - tw), Math.min(outT, ARM_UP));
        set(turn, bw * tw, THREE.MathUtils.clamp(outT - TURN_AT, 0, TURN_DUR));
        set('arm', bw * tw, ARM_UP);
      } else {
        // ya mira para atrás (runners.js gira el grupo media vuelta): camina con la mano en alto
        walkPhase = (walkPhase + (dt * Math.max(0, speed)) / (CLIPS.walk.stride * k)) % 1;
        set('walk', 1, walkPhase * CLIPS.walk.cycle);
        set('arm', 1, ARM_UP);
      }
    }
    mixer.update(0);
    untwist();
    root.updateMatrixWorld(true);
    // el torso gira hacia el blanco; agachado, además corrige el desvío del cañón de esa pose (sin blanco, mira al frente)
    if (jw > 0 && hips) twist(JUMP_TURN * jw * (1 - bw), [hips]);
    twist((aimYaw * w - AIM_OFFSET * w * (1 - cw) + BACK_OFFSET * rw * w * (1 - cw) - CROUCH_OFFSET * cw) * (1 - jw) * (1 - bw));
  }

  return {
    root,
    meshes: [...hitboxes, ...rifle],
    muzzle,
    update,
    /** Eliminado: levanta la marcadora, da media vuelta hacia dir (1 hacia su izquierda, -1 hacia su derecha)
        y se va caminando con la mano en alto */
    setOut(on, dir = -1) { out = on; outT = 0; turnDir = dir; walkPhase = 0; if (on) crouchOn = false; },
    /** Agacharse (detrás de un tacho) o levantarse; tarda CROUCH_TIME */
    crouch(on) { if (on && !crouchOn) crouchT = Math.random() * CLIPS.crouch.cycle; crouchOn = !!on; },
    /** Salto: tiempo del clip «saltar» y cuánto se mezcla (0 = nada); se llama en cada cuadro antes de update */
    jump(time, weight) { jumpT = time; jumpW = weight; },
    /** Correr hacia atrás (mirando al frente) o volver a correr hacia adelante; tarda BACK_TIME */
    back(on) { backOn = !!on; },
    /** 0 parado … 1 agachado */
    get crouched() { return smooth(crouchW); },
    /** Tiempos del eliminado (segundos desde el impacto): deja de avanzar, termina de girar */
    OUT: { stop: OUT_RAISE, turned: TURN_AT + TURN_DUR },
    /** Velocidad a la que camina sin que los pies patinen (m/s, con el tamaño actual) */
    walkSpeed: () => (CLIPS.walk.stride * scaleNow()) / CLIPS.walk.cycle,
    /** Velocidad natural de cada paso ('run', 'shoot' o 'walk'): más rápido, las piernas se ven aceleradas */
    paceOf: (clip) => (CLIPS[clip].stride * scaleNow()) / CLIPS[clip].cycle,
    /** Apuntar hacia un punto del mundo (la cámara) girando el torso; on = false vuelve a mirar al frente */
    aimAt(point, on) {
      aimOn = on;
      if (!on) return;
      const local = root.worldToLocal(point.clone());
      aimYawTarget = THREE.MathUtils.clamp(Math.atan2(local.x, local.z), -AIM_MAX, AIM_MAX);
    },
    /** ¿Ya terminó de girar hacia el blanco? */
    aimReady: () => aimOn && !out && aimW > 0.9 && Math.abs(aimYaw - aimYawTarget) < 0.12,
    /** Nueva pasada: corriendo, sin apuntar */
    start() { out = false; outT = 0; aimW = 0; aimOn = false; aimYaw = aimYawTarget = 0; phase = Math.random(); crouchOn = false; crouchW = 0; backOn = false; backW = 0; },
  };
}

let gltfPromise = null;
/** Carga el modelo (una sola vez) y arma el jugador. ally: con los colores de nuestro equipo. */
export function loadSoldier({ ally = false, ...opts } = {}) {
  gltfPromise ||= new GLTFLoader().loadAsync(SOLDIER_GLB);
  return Promise.all([gltfPromise, ally ? loadVest() : null]).then(([g, vest]) => buildSoldier(g, { ...opts, vest }));
}
