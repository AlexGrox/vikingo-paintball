/* ==========================================================================
   Soldado 3D que cruza corriendo entre los árboles.
   - Un único jugador a la vez (modelo animado: public/js/soldier.js).
   - Cada pasada se genera delante de la cámara actual, a 18-70 m, solo por zonas de árboles.
   - Los troncos que quedan delante lo tapan; la niebla del escenario lo difumina con la distancia.
   - Corre a izquierda o derecha, mirando hacia donde va.
   - Algunos avanzan en diagonal hacia la cámara: crecen al acercarse y disparan bolas
     que revientan en la pantalla (solo en la portada).
   - Si le pegan, queda eliminado: frena, levanta la marcadora, da media vuelta y se va caminando
     con la marcadora en alto (los movimientos están en soldier.js).
   ========================================================================== */
import * as THREE from 'three';
import { playWhoosh } from './audio.js';
import { loadSoldier, SOLDIER_HEIGHT } from './soldier.js';

const SIZE = 1.55; // agrandado respecto del tamaño real (1,90 m) para que se vea bien a lo lejos
const SPEED = [3.8, 4.8]; // m/s (trote táctico)
const PAUSE = [2, 5]; // segundos entre una pasada y la siguiente
// eliminado: los tiempos de frenar y de la media vuelta los da soldier.js (soldier.OUT); se va caminando por donde
// vino hasta dejar de verse, como mucho este tiempo (segundos)
const OUT_MAX = 10;
export const PAINT = ['#ff3b1f', '#ffd60a', '#27e36b', '#1e90ff', '#ff2d92', '#b45cff', '#ff8a00', '#00e5ff'];
const UPV = new THREE.Vector3(0, 1, 0);

/**
 * @param {object} o
 * @param {THREE.Scene} o.scene
 * @param {THREE.PerspectiveCamera} o.camera
 * @param {(x:number, z:number, pad?:number)=>boolean} o.isClear  true en el campo y las estaciones
 * @param {(x:number, z:number)=>number} o.groundHeight
 * @param {THREE.Object3D[]} o.occluders  objetos que pueden taparlo (para elegir recorridos visibles)
 * @param {()=>boolean} [o.canShoot]  si puede disparar a la cámara (solo en la portada)
 * @param {(x:number, y:number, color:string)=>void} [o.onScreenHit]  bola que revienta en pantalla (x, y en 0..1)
 * @param {boolean|'body'} [o.shadows]  si el soldado proyecta sombra ('body': solo el cuerpo, más liviana)
 */
export function createRunner({ scene, camera, isClear, groundHeight, occluders, canShoot = () => false, onScreenHit, spawnTries = 10, shadows = false }) {
  const R = (a, b) => a + (b - a) * Math.random();

  // el soldado aparece recién cuando termina de cargar el modelo
  let soldier = null;
  const holder = new THREE.Group();
  holder.name = 'corredor';
  holder.visible = false;
  scene.add(holder);

  // flecha verde sobre la cabeza para ubicarlo apenas aparece (se va cuando queda eliminado)
  const arrow = new THREE.Group();
  {
    const mat = new THREE.MeshBasicMaterial({ color: 0x22e05a, fog: false, toneMapped: false });
    const edge = new THREE.MeshBasicMaterial({ color: 0x0b5a22, fog: false, toneMapped: false, side: THREE.BackSide });
    const head = new THREE.ConeGeometry(0.34, 0.5, 4).rotateX(Math.PI); // punta abajo (queda en y = 0)
    const shaft = new THREE.BoxGeometry(0.2, 0.42, 0.2);
    for (const [g, y] of [[head, 0.25], [shaft, 0.7]]) {
      const m = new THREE.Mesh(g, mat);
      const o = new THREE.Mesh(g, edge); // borde oscuro: se distingue sobre el cielo y el pasto
      m.position.y = o.position.y = y;
      o.scale.setScalar(1.14);
      arrow.add(m, o);
    }
  }
  arrow.visible = false;
  scene.add(arrow);
  loadSoldier({ shadows }).then((s) => {
    soldier = s;
    holder.add(s.root);
  }).catch((err) => console.warn('No se pudo cargar el soldado 3D', err));

  let wait = R(1, 2.5); // primera aparición poco después de cargar
  let run = null;
  const f = new THREE.Vector3(), r = new THREE.Vector3(), p = new THREE.Vector3();

  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector3();
  const body = new THREE.Vector3();

  /** ¿Se ve el torso de un jugador en (x, z)? (no tapado por empalizada, neumáticos, terreno...) */
  function visibleAt(x, z, maxDist = Infinity) {
    body.set(x, groundHeight(x, z) + 1.1, z);
    ndc.copy(body).project(camera);
    if (ndc.z > 1 || Math.abs(ndc.x) > 1 || Math.abs(ndc.y) > 1) return false;
    const dist = camera.position.distanceTo(body);
    if (dist > maxDist) return false;
    ray.set(camera.position, body.clone().sub(camera.position).normalize());
    ray.far = dist - 0.8;
    return ray.intersectObjects(occluders, false).length === 0;
  }
  /** ¿El punto ya no se ve (fuera de pantalla o perdido en la niebla)? */
  function goneAt(x, z) {
    body.set(x, groundHeight(x, z) + 1, z);
    if (camera.position.distanceTo(body) > 100) return true;
    ndc.copy(body).project(camera);
    return ndc.z > 1 || Math.abs(ndc.x) > 1.12;
  }

  /** No se ve: fuera de pantalla, perdido en la niebla o tapado (empalizada, terreno...) */
  const unseen = (x, z) => goneAt(x, z) || !visibleAt(x, z);

  /**
   * Alarga el recorrido desde P en un sentido hasta que el jugador deje de verse.
   * Si pisa el campo o una estación estando a la vista, el recorrido no vale.
   */
  function extend(P, dir, sgn) {
    let s = 0, hidden = 0;
    while (s < 80) {
      s += 1.5;
      p.copy(P).addScaledVector(dir, s * sgn);
      if (isClear(p.x, p.z, 1.5)) return hidden >= 2 ? P.clone().addScaledVector(dir, (s - 1.5) * sgn) : null;
      if (goneAt(p.x, p.z)) return P.clone().addScaledVector(dir, (s + 2) * sgn);
      hidden = !visibleAt(p.x, p.z) ? hidden + 1 : 0;
      if (hidden >= 3) return p.clone(); // tapado varios metros seguidos (detrás de la empalizada)
    }
    return null;
  }

  /** Busca un recorrido entre árboles que la cámara vea al menos en parte.
   *  Tipos: "cruce" (de lado) y "avance" (en diagonal hacia la cámara: crece y dispara). */
  function spawn() {
    if (!soldier) return false;
    camera.getWorldDirection(f);
    f.y = 0;
    if (f.lengthSq() < 1e-4) return false;
    f.normalize();
    r.set(-f.z, 0, f.x); // derecha en pantalla
    const tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
    const wantApproach = Math.random() < 0.55;
    // pocos intentos por fotograma (cada uno hace muchas comprobaciones de visibilidad): sin tirones
    for (let k = 0; k < spawnTries; k++) {
      // punto de paso: dentro del encuadre, en el bosque y visible
      const a = Math.atan(R(-0.95, 0.95) * tanH);
      const d = R(18, 70);
      const P = camera.position.clone().addScaledVector(f, Math.cos(a) * d).addScaledVector(r, Math.sin(a) * d);
      P.y = 0;
      if (isClear(P.x, P.z, 2) || !visibleAt(P.x, P.z)) continue;
      const toCam = camera.position.clone().sub(P).setY(0).normalize();
      // si se insiste mucho sin éxito, se acepta el otro tipo de recorrido
      const approach = Math.random() < 0.7 ? wantApproach : !wantApproach;
      let dir;
      if (approach) {
        // hacia la cámara, desviado 15°-45° a un lado
        dir = toCam.clone().applyAxisAngle(UPV, (Math.random() < 0.5 ? -1 : 1) * R(0.26, 0.78));
      } else {
        dir = new THREE.Vector3(-toCam.z, 0, toCam.x).applyAxisAngle(UPV, R(-0.8, 0.8));
        if (Math.random() < 0.5) dir.negate();
      }
      const start = extend(P, dir, -1);
      const end = start && extend(P, dir, 1);
      if (!end) continue;
      // que se vea al menos unos metros de carrera a una distancia legible
      let seen = 0;
      const len = start.distanceTo(end);
      const steps = Math.ceil(len / 2);
      for (let i = 0; i <= steps; i++) {
        p.lerpVectors(start, end, i / steps);
        if (visibleAt(p.x, p.z, 65)) seen++;
      }
      if (seen * 2 < 8) continue;
      run = {
        start, end, len, s: 0,
        speed: R(SPEED[0], SPEED[1]),
        approach,
        nextBurst: R(0.4, 1.2), // segundos hasta la primera ráfaga
        burstLeft: 0,
      };
      run.heading = Math.atan2(end.x - start.x, end.z - start.z);
      holder.rotation.y = run.heading; // mira hacia donde corre
      holder.visible = true;
      soldier.start();
      return true;
    }
    return false;
  }

  /* ---------------- disparos hacia la cámara ---------------- */
  const BALL_SPEED = 34;
  const ballGeo = new THREE.SphereGeometry(0.045, 8, 6); // calidad baja: se ven un instante
  const balls = [];

  function fire() {
    // sale de la boca del rifle
    const muzzle = soldier.muzzle.getWorldPosition(new THREE.Vector3());
    // objetivo: un punto de la pantalla; algunas bolas fallan y pasan de largo
    const hit = Math.random() < 0.6;
    const nx = hit ? R(-0.75, 0.75) : (Math.random() < 0.5 ? -1 : 1) * R(1.15, 1.6);
    const ny = hit ? R(-0.6, 0.7) : R(-0.9, 0.9);
    const target = new THREE.Vector3(nx, ny, 0.5).unproject(camera).sub(camera.position).normalize()
      .multiplyScalar(hit ? 0.35 : 3).add(camera.position);
    const color = new THREE.Color(PAINT[Math.floor(Math.random() * PAINT.length)]);
    const mesh = new THREE.Mesh(ballGeo, new THREE.MeshBasicMaterial({ color }));
    mesh.position.copy(muzzle);
    mesh.renderOrder = 4;
    scene.add(mesh);
    const dist = muzzle.distanceTo(target);
    balls.push({ mesh, from: muzzle, to: target, t: 0, dur: dist / BALL_SPEED, arc: Math.min(0.9, dist * 0.012), hit, nx, ny, color });
  }

  function updateBalls(dt) {
    for (let i = balls.length - 1; i >= 0; i--) {
      const b = balls[i];
      b.t += dt / b.dur;
      if (b.t >= 1) {
        scene.remove(b.mesh);
        b.mesh.material.dispose();
        balls.splice(i, 1);
        if (b.hit && onScreenHit && canShoot()) onScreenHit((b.nx + 1) / 2, (1 - b.ny) / 2, '#' + b.color.getHexString());
        continue;
      }
      b.mesh.position.lerpVectors(b.from, b.to, b.t);
      b.mesh.position.y += Math.sin(Math.PI * b.t) * b.arc;
      // bola que falla: zumbido al pasar rozando, por el lado por el que pasa
      if (!b.hit && !b.whoosh && b.mesh.position.distanceTo(camera.position) < 9 && canShoot()) {
        b.whoosh = true;
        playWhoosh(Math.sign(b.nx), R(0.75, 1));
      }
    }
  }

  /** ¿El rayo toca al soldado? Sin margen: solo cuenta si pasa por su cuerpo.
      Con far se limita a un tramo (el recorrido de una bola en un cuadro). */
  const axisA = new THREE.Vector3(), axisB = new THREE.Vector3();
  function hitTest(raycaster) {
    if (!run || run.hit || !holder.visible || !soldier) return null;
    // descarte rápido: si el rayo pasa lejos del cuerpo no hace falta revisar la malla
    // (se llama en cada cuadro para pintar la mira de rojo y por cada bola en vuelo)
    const k = holder.scale.y;
    axisA.copy(holder.position).addScaledVector(UPV, 0.25 * k);
    axisB.copy(holder.position).addScaledVector(UPV, 1.8 * k);
    if (raycaster.ray.distanceSqToSegment(axisA, axisB) > (1.4 * k) ** 2) return null; // con margen para la punta del rifle
    holder.updateMatrixWorld(true); // cápsulas atadas a los huesos y piezas del rifle: siguen la pose solas
    const h = raycaster.intersectObjects(soldier.meshes, false)[0];
    if (!h) return null;
    return { point: h.point.clone(), distance: h.distance };
  }

  /** ¿Una bola que va de `from` a `to` (en línea recta) atraviesa al soldado en este cuadro? */
  const segRay = new THREE.Raycaster(), segDir = new THREE.Vector3();
  function segmentHit(from, to) {
    const len = segDir.copy(to).sub(from).length();
    if (len < 1e-6) return null;
    segRay.set(from, segDir.divideScalar(len));
    segRay.far = len;
    return hitTest(segRay);
  }

  let enabled = true;
  return {
    hitTest,
    segmentHit,
    /** Durante el juego en equipo no cruza nadie: se va el que está y no aparece otro hasta volver a activarlo */
    setEnabled(on) {
      enabled = !!on;
      if (enabled) return;
      run = null;
      holder.visible = false;
      arrow.visible = false;
      wait = R(1, 2.5);
    },
    /** Alcanzado: queda eliminado (ya no dispara, levanta la marcadora, da media vuelta y se va caminando).
     *  Devuelve true solo la primera vez en cada pasada (una baja por pasada). */
    markHit() {
      if (!run || run.hit) return false;
      run.hit = true;
      run.outT = 0;
      // gira hacia el lado de la cámara: a mitad del giro queda de frente (1 = hacia su izquierda)
      const toCam = camera.position.clone().sub(holder.position);
      const a = run.heading + Math.PI / 2;
      run.turn = Math.sin(a) * toCam.x + Math.cos(a) * toCam.z >= 0 ? 1 : -1;
      soldier.setOut(true, run.turn);
      return true;
    },
    update(dt) {
      updateBalls(dt);
      if (!enabled) return;
      if (!run) {
        wait -= dt;
        if (wait <= 0 && !spawn()) wait = 0.12; // sin recorrido válido aún: seguir buscando en los próximos fotogramas
        return;
      }
      let pace = run.speed; // ritmo de las piernas (m/s)
      let done = false;
      if (!run.hit) {
        run.s += run.speed * dt;
        done = run.s >= run.len;
      } else {
        const t = (run.outT += dt);
        const O = soldier.OUT;
        if (t < O.stop) {
          // frena de golpe en un par de pasos
          pace = run.speed * (1 - t / O.stop);
          run.s += pace * dt;
        } else if (t < O.turned) {
          // levanta la marcadora y da media vuelta en el lugar (el giro lo hace la animación)
          pace = 0;
        } else {
          // ya mira para atrás: se va caminando por donde vino, al paso de la animación
          pace = soldier.walkSpeed();
          holder.rotation.y = run.heading + Math.PI;
          run.s -= pace * dt;
          // termina al volver al inicio, al dejar de verse (tapado o fuera de cuadro) o por tiempo
          run.checkT = (run.checkT || 0) + dt;
          if (run.s <= 0 || t > OUT_MAX) done = true;
          else if (run.checkT > 0.3) {
            run.checkT = 0;
            done = unseen(holder.position.x, holder.position.z);
          }
        }
      }
      if (done) {
        run = null;
        holder.visible = false;
        arrow.visible = false;
        wait = R(PAUSE[0], PAUSE[1]);
        return;
      }
      holder.position.lerpVectors(run.start, run.end, run.s / run.len);
      holder.position.y = groundHeight(holder.position.x, holder.position.z) - 0.03;
      // la perspectiva ya lo agranda al acercarse; se refuerza un poco para que se note más
      const dist = camera.position.distanceTo(holder.position);
      holder.scale.setScalar(SIZE * THREE.MathUtils.clamp(1 + (48 - dist) * 0.007, 0.88, 1.22));
      // flecha: sube y baja sobre la cabeza y gira
      arrow.visible = !run.hit;
      if (arrow.visible) {
        const t = performance.now() / 1000;
        // alto de la flecha ≈ 4 % del alto de la pantalla, esté cerca o lejos (en PC y en el celular)
        arrow.scale.setScalar(Math.max(1, (0.08 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / 0.95));
        arrow.position.copy(holder.position);
        arrow.position.y += SOLDIER_HEIGHT * holder.scale.y + 0.25 * arrow.scale.y + Math.abs(Math.sin(t * 4)) * 0.3 * arrow.scale.y;
        arrow.rotation.y = t * 2;
      }
      soldier.update(dt, pace);

      // los que avanzan hacia la cámara disparan ráfagas (solo en la portada y si se le ve).
      // Un instante antes giran el torso hacia la cámara y recién disparan cuando el rifle apunta;
      // las piernas siguen corriendo hacia donde iban.
      if (run.approach && !run.hit && canShoot() && dist < 70) {
        run.nextBurst -= dt;
        soldier.aimAt(camera.position, run.burstLeft > 0 || run.nextBurst < 0.35);
        if (run.nextBurst <= 0) {
          if (run.burstLeft === 0) {
            const vis = visibleAt(holder.position.x, holder.position.z);
            run.burstLeft = vis ? Math.floor(R(2, 4.99)) : 0;
            if (!vis) run.nextBurst = 0.4;
          }
          if (run.burstLeft > 0 && soldier.aimReady()) {
            fire();
            run.burstLeft--;
            run.nextBurst = run.burstLeft > 0 ? R(0.12, 0.2) : R(1.0, 2.0);
          }
        }
      } else soldier.aimAt(null, false);
    },
  };
}
