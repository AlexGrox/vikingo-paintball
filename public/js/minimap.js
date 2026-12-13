/* ==========================================================================
   Minimapa de la partida (arriba a la izquierda): el campo visto desde arriba, girado para que lo de adelante quede
   arriba, con vos en el centro (flecha), tus compañeros (puntos), las dos zonas de baja (círculo de cada bandera) y los
   dos frascos de bolitas (Tienda y cabaña).
   Los rivales no se ven. Cuando te eliminan, una flecha amarilla marca hacia dónde está tu zona de baja.
   Los datos los da la escena (scene.js: team.mapStatic() y team.mapInfo()).
   ========================================================================== */
import { el } from './ui.js';

const VIEW_R = 22; // metros del centro al borde del minimapa
const PXM = 8; // píxeles por metro de la capa fija (el campo, dibujado una vez por partida)
const COLOR = { red: '#ff5a48', blue: '#4f93ff' };
const ZONE = { red: 'rgba(230, 70, 55, .38)', blue: 'rgba(70, 130, 240, .38)' };

export function createMinimap() {
  const cv = el('canvas#minimap', { 'aria-hidden': 'true', hidden: true });
  const ctx = cv.getContext('2d');
  let layer = null, box = null, st = null, getInfo = null, raf = 0, last = 0;

  /** El campo (cerco de yuyos), la cinta del rombo, los obstáculos y las zonas de baja, en una imagen aparte */
  function buildLayer() {
    const rx = st.field.r * st.field.sx, rz = st.field.r;
    const x0 = -rx - 8, x1 = rx + 8, z0 = st.field.cz - rz - 8, z1 = st.field.cz + rz + 8;
    box = { x0, z0, w: x1 - x0, h: z1 - z0 };
    const c = document.createElement('canvas');
    c.width = Math.ceil(box.w * PXM);
    c.height = Math.ceil(box.h * PXM);
    const g = c.getContext('2d');
    g.scale(PXM, PXM);
    g.translate(-x0, -z0);
    // el campo y el cerco
    g.beginPath();
    g.ellipse(0, st.field.cz, rx, rz, 0, 0, Math.PI * 2);
    g.fillStyle = 'rgba(92, 128, 60, .6)';
    g.fill();
    g.strokeStyle = 'rgba(28, 58, 18, .95)';
    g.lineWidth = 1.4;
    g.stroke();
    // la cinta del rombo
    const d = st.diamond;
    g.beginPath();
    g.moveTo(d.cx, d.cz - d.hz);
    g.lineTo(d.cx + d.hx, d.cz);
    g.lineTo(d.cx, d.cz + d.hz);
    g.lineTo(d.cx - d.hx, d.cz);
    g.closePath();
    g.setLineDash([0.9, 0.7]);
    g.strokeStyle = 'rgba(255, 255, 255, .5)';
    g.lineWidth = 0.28;
    g.stroke();
    g.setLineDash([]);
    // obstáculos (tachos, tarimas, torre, casa, tienda…)
    g.fillStyle = 'rgba(222, 200, 156, .9)';
    for (const o of st.colliders) {
      g.beginPath();
      g.arc(o.x, o.z, Math.max(o.r, 0.35), 0, Math.PI * 2);
      g.fill();
    }
    // zonas de baja
    for (const t of ['red', 'blue']) {
      const b = st.bases[t];
      g.beginPath();
      g.arc(b.x, b.z, st.reach, 0, Math.PI * 2);
      g.fillStyle = ZONE[t];
      g.fill();
      g.strokeStyle = COLOR[t];
      g.lineWidth = 0.3;
      g.stroke();
    }
    layer = c;
  }

  function resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const css = cv.clientWidth || 160;
    const px = Math.round(css * dpr);
    if (cv.width !== px) cv.width = cv.height = px;
    return dpr;
  }

  function dot(x, y, r, fill, line) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    if (line) {
      ctx.lineWidth = r * 0.45;
      ctx.strokeStyle = line;
      ctx.stroke();
    }
  }

  function draw(now) {
    const info = getInfo?.();
    if (!info || !layer) return;
    const dpr = resize();
    const S = cv.width, R = S / 2, k = R / VIEW_R; // k: píxeles por metro
    const cos = Math.cos(info.yaw), sin = Math.sin(info.yaw);
    // de metros del mundo a píxeles del minimapa (girado: lo que tenés adelante queda arriba)
    const at = (x, z) => {
      const dx = x - info.x, dz = z - info.z;
      return [R + (dx * cos - dz * sin) * k, R + (dx * sin + dz * cos) * k];
    };
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, S, S);
    ctx.save();
    ctx.beginPath();
    ctx.arc(R, R, R - 1.5 * dpr, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = 'rgba(16, 22, 12, .8)';
    ctx.fillRect(0, 0, S, S);
    // el campo
    ctx.translate(R, R);
    ctx.rotate(info.yaw);
    ctx.scale(k, k);
    ctx.translate(-info.x, -info.z);
    ctx.drawImage(layer, box.x0, box.z0, box.w, box.h);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // banderas
    for (const t of ['red', 'blue']) {
      const [x, y] = at(st.bases[t].x, st.bases[t].z);
      dot(x, y, 3.2 * dpr, COLOR[t], '#fff');
    }
    // frascos de bolitas (donde se recarga): vidrio claro con tapa roja
    for (const r of st.refills || []) {
      const [x, y] = at(r.x, r.z);
      const w = 6 * dpr, h = 8 * dpr;
      ctx.fillStyle = 'rgba(0, 0, 0, .75)';
      ctx.fillRect(x - w / 2 - dpr, y - h / 2 - 2.5 * dpr, w + 2 * dpr, h + 3.5 * dpr);
      ctx.fillStyle = '#e8f4ff';
      ctx.fillRect(x - w / 2, y - h / 2, w, h);
      ctx.fillStyle = '#e2301f';
      ctx.fillRect(x - w / 2, y - h / 2 - 1.5 * dpr, w, 2 * dpr);
    }
    // tus compañeros
    for (const a of info.allies) {
      const [x, y] = at(a.x, a.z);
      dot(x, y, 3.6 * dpr, a.alive === false ? 'rgba(150, 150, 150, .9)' : COLOR[info.side], 'rgba(0, 0, 0, .7)');
    }
    // eliminado: flecha hacia tu zona de baja (si queda fuera del minimapa, la flecha llega hasta el borde)
    if (info.out) {
      const b = st.bases[info.side];
      let [tx, ty] = at(b.x, b.z);
      const pulse = 0.5 + 0.5 * Math.sin(now / 180);
      const inside = Math.hypot(tx - R, ty - R) < R - 10 * dpr;
      if (inside) {
        ctx.beginPath();
        ctx.arc(tx, ty, (st.reach * k) + (3 + 4 * pulse) * dpr, 0, Math.PI * 2);
        ctx.lineWidth = 2.5 * dpr;
        ctx.strokeStyle = `rgba(255, 211, 77, ${0.55 + 0.45 * pulse})`;
        ctx.stroke();
      }
      const ang = Math.atan2(ty - R, tx - R);
      const len = Math.max(0, Math.min(Math.hypot(tx - R, ty - R) - (inside ? st.reach * k + 4 * dpr : 0), R - 8 * dpr));
      if (len > 12 * dpr) arrow(R, R, ang, len, dpr);
    }
    // vos: flecha blanca en el centro, hacia adelante
    ctx.beginPath();
    ctx.moveTo(R, R - 8 * dpr);
    ctx.lineTo(R + 5.5 * dpr, R + 6 * dpr);
    ctx.lineTo(R, R + 3 * dpr);
    ctx.lineTo(R - 5.5 * dpr, R + 6 * dpr);
    ctx.closePath();
    ctx.fillStyle = info.out ? '#c9c9c9' : '#fff';
    ctx.fill();
    ctx.lineWidth = 1.5 * dpr;
    ctx.strokeStyle = 'rgba(0, 0, 0, .8)';
    ctx.stroke();
    ctx.restore();
    // borde
    ctx.beginPath();
    ctx.arc(R, R, R - 1.5 * dpr, 0, Math.PI * 2);
    ctx.lineWidth = 2.5 * dpr;
    ctx.strokeStyle = info.out ? '#ffd34d' : 'rgba(232, 177, 58, .85)';
    ctx.stroke();
  }

  /** Flecha amarilla desde (x, y) en el ángulo ang, de largo len (píxeles) */
  function arrow(x, y, ang, len, dpr) {
    const start = 11 * dpr; // empieza afuera de tu flecha
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    const head = 9 * dpr;
    ctx.beginPath();
    ctx.moveTo(start, -2.4 * dpr);
    ctx.lineTo(len - head, -2.4 * dpr);
    ctx.lineTo(len - head, -7 * dpr);
    ctx.lineTo(len, 0);
    ctx.lineTo(len - head, 7 * dpr);
    ctx.lineTo(len - head, 2.4 * dpr);
    ctx.lineTo(start, 2.4 * dpr);
    ctx.closePath();
    ctx.fillStyle = '#ffd34d';
    ctx.fill();
    ctx.lineWidth = 1.5 * dpr;
    ctx.strokeStyle = 'rgba(40, 24, 0, .9)';
    ctx.stroke();
    ctx.restore();
  }

  function loop(now) {
    raf = requestAnimationFrame(loop);
    if (now - last < 33) return; // ~30 veces por segundo alcanza
    last = now;
    draw(now);
  }

  return {
    el: cv,
    /** Empieza a dibujar: mapStatic, lo fijo del campo; info(), lo que cambia (cada cuadro) */
    start(mapStatic, info) {
      st = mapStatic;
      getInfo = info;
      buildLayer();
      cv.hidden = false;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(loop);
    },
    stop() {
      cancelAnimationFrame(raf);
      cv.hidden = true;
      getInfo = null;
    },
  };
}
