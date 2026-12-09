// Arma la marcadora de la tienda con el código de la propia web (Bravo One + placas + tolva) y la guarda
// como JSON simple (mallas en coordenadas de mundo, colores y texturas de color) para importarla en Blender.
import fs from 'node:fs';
const OUT = 'C:/Users/RUBEN/AppData/Local/Temp/claude/51fece04518f7792/bf52b052-4626-4eaa-bc9b-3a82d2984f19/scratchpad/tm/marcadora_tienda.json';
export default async function run(page) {
  const code = `
import * as THREE from 'three';
import { loadMarkerTemplate } from '/js/scene.js';
import { buildHopper } from '/js/hopper.js';
(async () => {
  try {
    const tpl = await loadMarkerTemplate();
    const root = new THREE.Group();
    root.add(tpl.inner.clone());
    root.add(buildHopper({ detail: 0.5 }));
    root.updateMatrixWorld(true);
    const texCache = new Map(); const textures = [];
    const texId = (t) => {
      if (!t || !t.image) return -1;
      if (texCache.has(t.image)) return texCache.get(t.image);
      const im = t.image; const c = document.createElement('canvas');
      c.width = im.width; c.height = im.height; c.getContext('2d').drawImage(im, 0, 0);
      textures.push({ png: c.toDataURL('image/png'), flipY: t.flipY, repeat: [t.repeat.x, t.repeat.y] });
      texCache.set(t.image, textures.length - 1); return textures.length - 1;
    };
    const meshes = [];
    root.traverse((o) => {
      if (!o.isMesh || !o.visible) return;
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry;
      const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
      const v = new THREE.Vector3(), nm = new THREE.Matrix3().getNormalMatrix(o.matrixWorld);
      const P = [], N = [], U = [];
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld); P.push(+v.x.toFixed(5), +v.y.toFixed(5), +v.z.toFixed(5));
        if (n) { v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize(); N.push(+v.x.toFixed(4), +v.y.toFixed(4), +v.z.toFixed(4)); }
        if (uv) U.push(+uv.getX(i).toFixed(5), +uv.getY(i).toFixed(5));
      }
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      meshes.push({ name: o.name || 'pieza', P, N, U, color: m.color ? m.color.getHexString() : 'ffffff',
        rough: m.roughness ?? 0.5, metal: m.metalness ?? 0, map: texId(m.map), transparent: !!m.transparent,
        opacity: m.opacity ?? 1, vcol: !!m.vertexColors });
    });
    document.documentElement.setAttribute('data-res', JSON.stringify({ meshes, textures, muzzleZ: tpl.muzzleZ }));
  } catch (e) { document.documentElement.setAttribute('data-err', String(e && e.stack || e)); }
})();`;
  await page.addScriptTag({ type: 'module', content: code });
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-res') || document.documentElement.hasAttribute('data-err'), null, { timeout: 120000 });
  const err = await page.evaluate(() => document.documentElement.getAttribute('data-err'));
  if (err) return { err };
  const s = await page.evaluate(() => document.documentElement.getAttribute('data-res'));
  fs.writeFileSync(OUT, s);
  const j = JSON.parse(s);
  return { piezas: j.meshes.length, texturas: j.textures.length, tris: j.meshes.reduce((a, m) => a + m.P.length / 9, 0), kb: Math.round(s.length / 1024) };
}
