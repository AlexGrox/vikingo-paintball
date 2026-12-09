/* ==========================================================================
   Enlaces dentro del escenario: placas redondas que se activan disparándoles,
   clavadas en la caja de palés (izquierda): WhatsApp, Instagram, Facebook y TikTok
   (si están configurados) y la ubicación del campo (abre el mapa).
   En pantallas verticales la caja queda fuera de cámara: las placas van sobre una tabla en el encuadre.
   ========================================================================== */
import * as THREE from 'three';
import { drawBadgeCanvas } from './badges.js';

export const NETWORKS = ['whatsapp', 'instagram', 'facebook', 'tiktok'];

export function createLinks3D({ scene, solids, crate, crateFrontZ, maxAniso = 8 }) {
  const metal = new THREE.MeshStandardMaterial({ color: 0x8a8580, metalness: 0.85, roughness: 0.4 });
  const nailMat = new THREE.MeshStandardMaterial({ color: 0x3a3632, metalness: 0.8, roughness: 0.5 });
  const addSolid = (m) => { solids.push(m); return m; };
  const removeSolid = (m) => { const i = solids.indexOf(m); if (i >= 0) solids.splice(i, 1); };

  /* ---------------- placas (redes sociales y ubicación) ---------------- */
  const badgeRoot = new THREE.Group(); // se cuelga de la caja (horizontal) o de la escena (vertical)
  const backing = new THREE.Mesh(new THREE.BoxGeometry(1, 0.46, 0.04), crate ? crate.children[0].material : metal);
  backing.castShadow = true;
  backing.position.z = -0.03; // detrás de las placas
  badgeRoot.add(backing);
  // estacas que clavan la tabla en el césped (solo en pantallas verticales)
  const legs = [0, 1].map(() => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1, 0.05), backing.material);
    m.castShadow = true;
    m.position.z = -0.06;
    badgeRoot.add(m);
    return m;
  });
  const texCache = {};
  let badges = [];
  let current = '';
  const R = 0.15;
  const circle = new THREE.CircleGeometry(R, 40);
  const rim = new THREE.CylinderGeometry(R + 0.012, R + 0.012, 0.025, 40, 1, true).rotateX(Math.PI / 2);
  const nail = new THREE.SphereGeometry(0.014, 8, 6);
  // aro dorado que se agranda y se achica alrededor de cada placa: invita a dispararle
  // (empieza pegado al borde metálico y crece como máximo un 10 %: así los aros vecinos, a 0,4 m, no se pisan)
  const halo = new THREE.RingGeometry(R + 0.015, R + 0.041, 48);
  const HALO_PULSE = 0.1, HALO_SPEED = 4.4;

  function badgeTex(kind) {
    if (!texCache[kind]) {
      const t = new THREE.CanvasTexture(drawBadgeCanvas(kind, 256));
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = maxAniso;
      texCache[kind] = t;
    }
    return texCache[kind];
  }

  // en una fila; con más de 3 placas, en dos (no entrarían en la caja)
  const perRowFor = (count) => (count > 3 ? Math.ceil(count / 2) : count);
  const perRow = () => perRowFor(badges.length);

  let quiet = false; // en silencio: sin aros dorados (ver setQuiet)
  function buildBadges(list) {
    for (const b of badges) { removeSolid(b.face); b.group.removeFromParent(); b.halo.material.dispose(); }
    badges = list.map((kind, i) => {
      const group = new THREE.Group();
      const face = new THREE.Mesh(circle, new THREE.MeshStandardMaterial({ map: badgeTex(kind), roughness: 0.45, metalness: 0.2 }));
      face.position.z = 0.013;
      face.userData = { link: kind, dynamic: true };
      const ringM = new THREE.Mesh(rim, metal);
      const haloM = new THREE.Mesh(halo, new THREE.MeshBasicMaterial({ color: 0xffc83d, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false }));
      haloM.position.z = 0.018; // por delante de la placa; no es un blanco (no está en `solids`)
      haloM.visible = !quiet;
      group.add(face, ringM, haloM);
      for (const y of [R * 0.72, -R * 0.72]) {
        const n = new THREE.Mesh(nail, nailMat);
        n.position.set(0, y, 0.022);
        group.add(n);
      }
      group.traverse((o) => o.isMesh && (o.castShadow = true));
      const per = perRowFor(list.length);
      const row = Math.floor(i / per), col = i % per;
      const inRow = Math.min(per, list.length - row * per);
      group.position.x = (col - (inRow - 1) / 2) * 0.4;
      group.position.y = list.length > per ? (row ? -0.2 : 0.2) : 0;
      group.rotation.z = (i % 2 ? 1 : -1) * 0.06; // clavadas a mano, algo torcidas
      group.userData.phase = i * 1.7;
      badgeRoot.add(group);
      addSolid(face);
      return { kind, group, face, halo: haloM, phase: i * Math.PI, wobble: 0, wobbleV: 0 }; // aros vecinos en contrafase
    });
    const per = perRowFor(list.length);
    backing.scale.set(per * 0.4 + 0.12, list.length > per ? 1.87 : 1, 1);
  }

  return {
    /** En silencio (durante el juego en equipo): los aros dorados no invitan a dispararles */
    setQuiet(on) {
      quiet = !!on;
      for (const b of badges) b.halo.visible = !quiet;
    },
    /** Objeto 3D sobre el que se coloca el texto de ayuda de cada enlace */
    anchor(kind) {
      return badges.find((b) => b.kind === kind)?.face || null;
    },
    /** Rehace las placas según las redes configuradas (la ubicación va siempre, al final) */
    refresh(site) {
      const list = ['whatsapp', 'instagram'];
      if (site.facebook) list.push('facebook');
      if (site.tiktok) list.push('tiktok');
      list.push('map');
      const key = list.join(',');
      if (key !== current) { current = key; buildBadges(list); }
    },
    /** Coloca las placas según el encuadre */
    layout(camera, homeY, homePitch = 0) {
      const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      if (camera.aspect >= 1.1) {
        // placas clavadas en la cara frontal de la caja
        if (crate && badgeRoot.parent !== crate) crate.add(badgeRoot);
        // la caja queda cortada por el borde izquierdo de la pantalla: con 3 placas se corren a la derecha y se achican un poco
        const three = perRow() === 3;
        badgeRoot.position.set(three ? 0.25 : 0.1, 0.6, crateFrontZ + 0.035);
        badgeRoot.rotation.set(0, 0, 0);
        backing.visible = false;
        legs.forEach((l) => (l.visible = false));
        badgeRoot.scale.setScalar(three ? 0.9 : 1);
      } else {
        // vertical: tabla clavada en el césped, abajo a la izquierda (deja libre el horizonte,
        // por donde cruza el soldado, y no tapa la marcadora de la derecha)
        const d = 5, halfW = d * tan * camera.aspect;
        if (badgeRoot.parent !== scene) scene.add(badgeRoot);
        const sc = perRow() > 2 ? 1 : 1.5;
        const halfBack = 0.23 * backing.scale.y, legH = 0.32;
        badgeRoot.scale.setScalar(sc);
        badgeRoot.position.set(-halfW * 0.56, (legH + halfBack) * sc, -d); // el suelo está en y = 0
        badgeRoot.rotation.set(0, 0.2, 0);
        backing.visible = true;
        legs.forEach((l, i) => {
          l.visible = true;
          l.scale.y = legH + 0.1; // se hunden un poco en el pasto
          l.position.set((i ? 1 : -1) * (backing.scale.x / 2 - 0.14), -halfBack - (legH + 0.1) / 2, -0.06);
        });
      }
    },
    /** Animación: los aros dorados laten y las placas se balancean al recibir un disparo */
    update(t, dt) {
      for (const b of badges) {
        b.wobbleV += (-b.wobble * 60 - b.wobbleV * 5) * dt;
        b.wobble += b.wobbleV * dt;
        b.group.rotation.x = b.wobble;
        const k = 0.5 + 0.5 * Math.sin(t * HALO_SPEED + b.phase); // 0 → 1 → 0
        b.halo.scale.setScalar(1 + HALO_PULSE * k);
        b.halo.material.opacity = 0.6 + 0.4 * k;
      }
    },
    /** Reacción al impacto */
    hit(kind) {
      const b = badges.find((x) => x.kind === kind);
      if (b) b.wobbleV += 3.5;
    },
  };
}
