/* ==========================================================================
   Tolva (loader) de la marcadora Bravo One
   La usan la marcadora en primera persona (scene.js) y el fusil de los soldados (soldier.js).
   Ejes: +Z = hacia el cañón, +Y = arriba. Medidas en metros; el grupo va con el origen
   sobre el gatillo de la marcadora: el cuello baja hasta y ≈ 0,065 (arriba del receptor).
   ========================================================================== */
import * as THREE from 'three';

/** Altura donde apoya el cuello (arriba del receptor) y distancia del cuello al origen, a lo largo del cañón */
export const HOPPER_BASE = { y: 0.065, z: 0.09 };

const geoCache = new Map(); // la geometría se arma una sola vez por nivel de detalle y se comparte

/** Cuerpo en forma de huevo inclinado, con la tapa gris cortada arriba y atrás */
function hopperGeometry(wSeg, hSeg) {
  const key = wSeg + 'x' + hSeg;
  if (geoCache.has(key)) return geoCache.get(key);
  // cuerpo: elipsoide alargado que se afina hacia el frente, inclinado con la parte de atrás más alta
  const A = 0.062, B = 0.064, C = 0.1, TAPER = 0.24, TILT = 0.28;
  const X_AXIS = new THREE.Vector3(1, 0, 0);
  const full = new THREE.SphereGeometry(1, wSeg, hSeg);
  const p = full.attributes.position, n = full.attributes.normal, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    n.setXYZ(i, v.x / A, v.y / B, v.z / C); // normal del elipsoide (sin costuras de sombreado)
    const k = 1 - TAPER * ((v.z + 1) / 2);
    p.setXYZ(i, v.x * k * A, v.y * k * B, v.z * C);
  }
  for (let i = 0; i < n.count; i++) v.fromBufferAttribute(n, i).normalize(), n.setXYZ(i, v.x, v.y, v.z);

  /* Tapa: corte plano arriba y atrás, a 45° (visto de costado es una recta inclinada). Cada triángulo se corta justo sobre
     el plano: lo de abajo es el cuerpo negro y lo de arriba, proyectado sobre el plano, es la tapa gris plana (borde liso). */
  const cutN = new THREE.Vector3(0, 1, -1).normalize().applyAxisAngle(X_AXIS, -TILT); // normal del corte, en el espacio de la tolva inclinada
  let reach = -Infinity;
  for (let i = 0; i < p.count; i++) reach = Math.max(reach, v.fromBufferAttribute(p, i).dot(cutN));
  const cut = reach * 0.85; // cuánto se recorta: a mayor valor, tapa más chica
  const src = full.toNonIndexed();
  const sp = src.attributes.position.array, sn = src.attributes.normal.array;
  const bodyP = [], bodyN = [], lidP = [];
  const vert = (i) => ({ p: new THREE.Vector3(sp[i * 3], sp[i * 3 + 1], sp[i * 3 + 2]), n: new THREE.Vector3(sn[i * 3], sn[i * 3 + 1], sn[i * 3 + 2]) });
  const side = (q) => q.p.dot(cutN) - cut;
  const clip = (poly, above) => { // recorta un polígono contra el plano y se queda con un lado
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const da = side(a), db = side(b);
      const ina = above ? da >= 0 : da <= 0, inb = above ? db >= 0 : db <= 0;
      if (ina) out.push(a);
      if (ina !== inb) {
        const t = da / (da - db);
        out.push({ p: a.p.clone().lerp(b.p, t), n: a.n.clone().lerp(b.n, t).normalize() });
      }
    }
    return out;
  };
  for (let t = 0; t < src.attributes.position.count; t += 3) {
    const tri = [vert(t), vert(t + 1), vert(t + 2)];
    const below = clip(tri, false);
    for (let k = 1; k < below.length - 1; k++) {
      for (const q of [below[0], below[k], below[k + 1]]) bodyP.push(q.p.x, q.p.y, q.p.z), bodyN.push(q.n.x, q.n.y, q.n.z);
    }
    const above = clip(tri, true);
    for (let k = 1; k < above.length - 1; k++) {
      for (const q of [above[0], above[k], above[k + 1]]) {
        const d = side(q);
        lidP.push(q.p.x - cutN.x * d, q.p.y - cutN.y * d, q.p.z - cutN.z * d); // proyectado sobre el plano
      }
    }
  }
  const body = new THREE.BufferGeometry();
  body.setAttribute('position', new THREE.Float32BufferAttribute(bodyP, 3));
  body.setAttribute('normal', new THREE.Float32BufferAttribute(bodyN, 3));
  const lid = new THREE.BufferGeometry();
  lid.setAttribute('position', new THREE.Float32BufferAttribute(lidP, 3));
  lid.setAttribute('normal', new THREE.Float32BufferAttribute(Array.from({ length: lidP.length / 3 }, () => [cutN.x, cutN.y, cutN.z]).flat(), 3));
  const g = {
    body, lid, TILT,
    neck: new THREE.CylinderGeometry(0.0155, 0.0155, 0.09, 16),
    clamp: new THREE.CylinderGeometry(0.022, 0.022, 0.016, 16),
    screw: new THREE.BoxGeometry(0.012, 0.012, 0.018),
  };
  geoCache.set(key, g);
  return g;
}

const elbowCache = new Map();
const ELBOW_TOP = 0.135; // altura donde termina el codo (la tolva va sobre él)
// tolva de modelo 3D: dónde queda la boca de su cuello (adentro de la abrazadera) y corrimiento hacia el cañón
const HOPPER_MODEL_Y = 0.112, HOPPER_MODEL_Z = 0.01;
/** Codo de alimentación: sale derecho del receptor, se dobla hacia el costado y vuelve a subir derecho hasta la tolva
 *  (curva en «S», como los codos de las marcadoras). side: corrimiento lateral de la tolva (+X = izquierda del tirador). */
function elbowGeometry(side) {
  if (elbowCache.has(side)) return elbowCache.get(side);
  const curve = new THREE.CubicBezierCurve3(
    new THREE.Vector3(0, HOPPER_BASE.y, 0),
    new THREE.Vector3(0, 0.112, 0),
    new THREE.Vector3(side, 0.085, 0),
    new THREE.Vector3(side, ELBOW_TOP, 0),
  );
  const g = new THREE.TubeGeometry(curve, 32, 0.0155, 16, false);
  elbowCache.set(side, g);
  return g;
}

/** Tolva negra opaca en forma de huevo inclinado hacia delante, con tapa gris arriba y atrás,
 *  montada sobre el receptor mediante un cuello corto (como la de la foto de referencia).
 *  detail: 1 = la de primera persona (muy lisa); valores menores, menos polígonos (para los soldados, que se ven chicos).
 *  side: si no es 0, la tolva va corrida hacia el costado sobre un codo (la de primera persona, para que se vean las miras).
 *  model: tolva de un modelo 3D (con la boca del cuello en su origen) que va en lugar del huevo dibujado; se monta en
 *  la abrazadera de arriba del codo. */
export function buildHopper({ detail = 1, side = 0, model = null } = {}) {
  const geo = hopperGeometry(Math.max(12, Math.round(96 * detail)), Math.max(8, Math.round(64 * detail)));
  const poly = new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.62, metalness: 0.15 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x232427, roughness: 0.36, metalness: 0.65 });
  const h = new THREE.Group();
  h.name = 'tolva';
  h.position.set(0, 0, HOPPER_BASE.z);
  const add = (g, mat, x, y, z, parent = h) => {
    const m = new THREE.Mesh(g, mat);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  };
  // cuello de alimentación (recto o con codo) + abrazadera, que salen de la base de la tolva
  if (side) {
    add(elbowGeometry(side), metal, 0, 0, 0);
    add(geo.clamp, poly, 0, HOPPER_BASE.y + 0.006, 0); // collar donde el codo entra al receptor
  } else {
    add(geo.neck, metal, 0, 0.11, 0);
  }
  const lift = side ? ELBOW_TOP - 0.143 : 0; // con codo, la tolva queda a la altura donde termina el codo
  add(geo.clamp, poly, side, 0.13 + lift, 0);
  add(geo.screw, metal, side + 0.026, 0.13 + lift, 0);

  if (model) {
    const m = model.clone(); // (comparte geometría y material: avatar.js le pone el color del perfil a «tolvaCuerpo»)
    m.position.set(side, HOPPER_MODEL_Y + lift, HOPPER_MODEL_Z);
    h.add(m);
    h.traverse((o) => o.isMesh && (o.castShadow = true));
    return h;
  }
  const tilt = new THREE.Group();
  tilt.position.set(side, 0.2 + lift, -0.005);
  tilt.rotation.x = geo.TILT; // + = el frente baja
  h.add(tilt);
  add(geo.body, new THREE.MeshStandardMaterial({ name: 'tolvaCuerpo', color: 0x121315, roughness: 0.42, metalness: 0.12 }), 0, 0, 0, tilt); // name: avatar.js le pone el color del perfil
  add(geo.lid, new THREE.MeshStandardMaterial({ color: 0x575a60, roughness: 0.55, metalness: 0.05 }), 0, 0, 0, tilt);

  h.traverse((o) => o.isMesh && (o.castShadow = true));
  return h;
}
