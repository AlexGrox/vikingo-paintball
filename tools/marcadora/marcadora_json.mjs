// Arma la marcadora de primera persona con el código de la propia web (rifle M4 negro con brillo, logo, tolva sobre
// el codo, manguera trenzada, garrafa y manos con guantes) y la guarda como JSON simple para pasarla a .glb con Blender
// (tools/marcadora/exportar_glb.py). Se corre con la herramienta browser-automation sobre el servidor local:
//   OUT_JSON=<archivo.json> node <browser-automation>/browser.mjs http://localhost:3000/ --script tools/marcadora/marcadora_json.mjs
// Ejes y medidas como en la web: metros, +Z hacia el cañón, +Y arriba, +X a la izquierda del tirador.
import fs from 'node:fs';

export default async function run(page) {
  const OUT = process.env.OUT_JSON;
  if (!OUT) return { err: 'falta OUT_JSON' };
  const code = `
import * as THREE from 'three';
import { loadRifleTemplate, rifleFromTemplate } from '/js/scene.js';
(async () => {
  try {
    const tpl = await loadRifleTemplate();
    const { root } = rifleFromTemplate(tpl);
    root.updateMatrixWorld(true);
    const handMats = new Set((tpl.hands || []).map((p) => p.mat));
    const texCache = new Map(); const textures = [];
    const texId = (t) => {
      if (!t || !t.image) return -1;
      if (texCache.has(t.image)) return texCache.get(t.image);
      const im = t.image; const c = document.createElement('canvas');
      c.width = im.width; c.height = im.height; c.getContext('2d').drawImage(im, 0, 0);
      textures.push({ png: c.toDataURL('image/png'), flipY: t.flipY, repeat: [t.repeat.x, t.repeat.y] });
      texCache.set(t.image, textures.length - 1); return textures.length - 1;
    };
    // nombre de cada pieza en el archivo
    const label = (o) => {
      const m = o.material;
      if (handMats.has(m)) return 'mano_' + (m.name || 'piel');
      if (m.vertexColors) return m.metalness >= 0.95 ? 'arma_metal' : 'arma_plastico';
      if (m.map && m.transparent) return 'logo';
      if (o.geometry.type === 'TubeGeometry' && m.normalMap) return 'manguera';
      for (let a = o.parent; a; a = a.parent) {
        if (a.name === 'tolva') return 'tolva';
        if (a.children.some((c) => c.geometry && c.geometry.type === 'CapsuleGeometry')) return 'garrafa';
      }
      return 'racor';
    };
    const meshes = [];
    root.traverse((o) => {
      if (!o.isMesh || !o.visible) return;
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry;
      const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv, col = g.attributes.color;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      const v = new THREE.Vector3(), w = new THREE.Vector3(), nm = new THREE.Matrix3().getNormalMatrix(o.matrixWorld);
      // el logo va pegado justo sobre el arma: en la web se dibuja delante con polygonOffset, que el .glb no tiene;
      // se lo separa 0,4 mm hacia afuera para que no se mezcle con la superficie
      const lift = label(o) === 'logo' ? 0.0004 : 0;
      const P = [], N = [], U = [], C = [];
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
        if (lift && n) v.addScaledVector(w.fromBufferAttribute(n, i).applyMatrix3(nm).normalize(), lift);
        P.push(+v.x.toFixed(5), +v.y.toFixed(5), +v.z.toFixed(5));
        if (n) { v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize(); N.push(+v.x.toFixed(4), +v.y.toFixed(4), +v.z.toFixed(4)); }
        if (uv) U.push(+uv.getX(i).toFixed(5), +uv.getY(i).toFixed(5));
        if (col && m.vertexColors) C.push(+col.getX(i).toFixed(4), +col.getY(i).toFixed(4), +col.getZ(i).toFixed(4));
      }
      meshes.push({
        name: label(o), hand: handMats.has(o.material),
        P, N, U, C, color: m.color ? m.color.getHexString(THREE.LinearSRGBColorSpace) : 'ffffff',
        rough: m.roughness ?? 0.5, metal: m.metalness ?? 0, map: texId(m.map), normalMap: texId(m.normalMap),
        transparent: !!m.transparent, matName: m.name || '',
      });
    });
    document.documentElement.setAttribute('data-res', JSON.stringify({ meshes, textures }));
  } catch (e) { document.documentElement.setAttribute('data-err', String(e && e.stack || e)); }
})();`;
  await page.addScriptTag({ type: 'module', content: code });
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-res') || document.documentElement.hasAttribute('data-err'), null, { timeout: 120000 });
  const err = await page.evaluate(() => document.documentElement.getAttribute('data-err'));
  if (err) return { err };
  const s = await page.evaluate(() => document.documentElement.getAttribute('data-res'));
  fs.writeFileSync(OUT, s);
  const j = JSON.parse(s);
  return {
    piezas: j.meshes.map((m) => m.name + (m.hand ? ' (mano)' : '') + ': ' + m.P.length / 9),
    texturas: j.textures.length, kb: Math.round(s.length / 1024),
  };
}
