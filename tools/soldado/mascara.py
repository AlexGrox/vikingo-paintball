# Máscara de paintball a medida: se mide la cara con rayos desde el eje de la cabeza y se arma una cáscara suave encima
import bpy, bmesh, math, sys, os
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
argv = sys.argv[sys.argv.index('--') + 1:]
out_blend = argv[0]
def by_mat(name): return next(o for o in bpy.data.objects if o.type == 'MESH' and o.data.materials and o.data.materials[0].name == name)
body = by_mat('Body')
bpy.data.objects.remove(by_mat('Eyewear'), do_unlink=True)  # fuera las antiparras
# fuera el micrófono de los auriculares (queda delante de la boca, dentro de la máscara)
helm = by_mat('material'); hb = bmesh.new(); hb.from_mesh(helm.data)
HM = helm.matrix_world
gone = [v for v in hb.verts if (HM @ v.co).z < 164.5 and (HM @ v.co).y < -6 and abs((HM @ v.co).x) < 13]
bmesh.ops.delete(hb, geom=gone, context='VERTS'); hb.to_mesh(helm.data); hb.free()
print('INFO microfono vertices quitados', len(gone))
dg = bpy.context.evaluated_depsgraph_get()
bm = bmesh.new(); bm.from_object(body, dg); bm.transform(body.matrix_world)
tree = BVHTree.FromBMesh(bm)
CX, CY = 0.0, -2.0                         # eje vertical de la cabeza
TH = np.radians(np.arange(-104, 104.1, 4))  # ángulo alrededor de la cabeza (0 = frente, hacia -Y)
Z = np.arange(152.0, 172.01, 0.5)
R = np.full((len(Z), len(TH)), np.nan)
for i, z in enumerate(Z):
    for j, t in enumerate(TH):
        d = Vector((math.sin(t), -math.cos(t), 0))
        o = Vector((CX, CY, z)) + d * 40
        hit = tree.ray_cast(o, -d, 60)
        if hit[0] is not None:
            R[i, j] = (Vector((hit[0].x - CX, hit[0].y - CY, 0))).length
# rellenar huecos (debajo del mentón): copiar la fila válida más cercana
for j in range(len(TH)):
    col = R[:, j]; ok = np.where(~np.isnan(col))[0]
    if len(ok): col[np.isnan(col)] = np.interp(np.where(np.isnan(col))[0], ok, col[ok]); R[:, j] = col
R = np.nan_to_num(R, nan=np.nanmean(R))
# cáscara suave: máximo local (no se mete en la nariz) y luego suavizado
from math import exp
def maxf(a, k):
    p = np.pad(a, k, mode='edge'); out = np.full_like(a, -1e9)
    for di in range(2 * k + 1):
        for dj in range(2 * k + 1): out = np.maximum(out, p[di:di + a.shape[0], dj:dj + a.shape[1]])
    return out
def blur(a, k):
    p = np.pad(a, k, mode='edge'); out = np.zeros_like(a); w = 0
    for di in range(2 * k + 1):
        for dj in range(2 * k + 1):
            g = exp(-((di - k) ** 2 + (dj - k) ** 2) / (k * k)); out += g * p[di:di + a.shape[0], dj:dj + a.shape[1]]; w += g
    return out / w
S = blur(maxf(R, 3), 4)
S = np.maximum(S, R + 0.8)
TT, ZZ = np.meshgrid(TH, Z)
front = np.exp(-(TT / math.radians(32)) ** 2)
# el protector de boca sobresale en punta hacia adelante y abajo
off = 1.7 + 1.4 * front * np.clip((162.5 - ZZ) / 5, 0, 1) + 2.0 * front ** 2 * np.clip((159.5 - ZZ) / 6, 0, 1)
S = blur(S + off, 2)
# marco del visor: borde levantado alrededor del vidrio
dv = np.maximum(np.maximum(162.5 - ZZ, ZZ - 170.0), np.degrees(np.abs(TT)) - 72)
rim = (dv > 0) & (dv < 1.6) | ((ZZ > 170.0) & (ZZ < 171.6))
S = S + 0.55 * rim
# material por zona: 0 plástico, 1 visor, 2 rejilla
VIS = (ZZ >= 162.5) & (ZZ <= 170.0) & (np.abs(TT) <= math.radians(72))
VENT = (ZZ >= 154.5) & (ZZ <= 160.5) & (np.abs(TT) <= math.radians(26))
# ranuras horizontales de la rejilla: hundidas
slot = VENT & ((np.round((ZZ - 154.5) / 0.5) % 3) == 0)
S = S - 0.35 * slot
mesh = bpy.data.meshes.new('mascara'); bmm = bmesh.new()
# borde de abajo en curva suave: más alto a los costados (mentonera en punta); las filas se reparten hasta ese borde
Z0, Z1 = Z[0], Z[-1]
def zfix(z, t):
    zb = 152.6 + 4.5 * min(1.0, abs(t) / math.radians(70)) ** 2
    return zb + (z - Z0) * (Z1 - zb) / (Z1 - Z0) if z < 170 else z
verts = [[bmm.verts.new((CX + S[i, j] * math.sin(TH[j]), CY - S[i, j] * math.cos(TH[j]), zfix(Z[i], TH[j]))) for j in range(len(TH))] for i in range(len(Z))]
def keep(zc, tc):
    # borde de abajo más alto a los costados (mentonera en punta) y sin tapar atrás de las orejas abajo
    return zc >= 152.6 + 4.5 * (tc / math.radians(70)) ** 2
for i in range(len(Z) - 1):
    for j in range(len(TH) - 1):
        f = bmm.faces.new((verts[i][j], verts[i][j + 1], verts[i + 1][j + 1], verts[i + 1][j]))
        zc, tc = (Z[i] + Z[i + 1]) / 2, abs((TH[j] + TH[j + 1]) / 2)
        f.material_index = 1 if (162.5 <= zc <= 170.0 and tc <= math.radians(72)) else (2 if slot[i, j] or slot[i + 1, j] else 0)
        f.smooth = True
# correa por detrás de la cabeza
ring = []
for k, t in enumerate(np.radians(np.arange(100, 261, 8))):
    r = 11.5
    ring.append([bmm.verts.new((CX + r * math.sin(t), CY - r * math.cos(t), z)) for z in (165.0, 167.6)])
for k in range(len(ring) - 1):
    f = bmm.faces.new((ring[k][0], ring[k + 1][0], ring[k + 1][1], ring[k][1])); f.material_index = 0; f.smooth = True
bmm.to_mesh(mesh); bmm.free()
ob = bpy.data.objects.new('Mascara', mesh); bpy.context.scene.collection.objects.link(ob)
sol = ob.modifiers.new('grosor', 'SOLIDIFY'); sol.thickness = 0.35; sol.offset = -1; sol.material_offset_rim = 0
def mat(name, color, rough, alpha=1.0, spec=0.5):
    m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Specular IOR Level'].default_value = spec  # menos reflejo del cielo: el negro se ve negro
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Roughness'].default_value = rough; b.inputs['Metallic'].default_value = 0
    if alpha < 1:
        b.inputs['Alpha'].default_value = alpha; m.surface_render_method = 'BLENDED' if hasattr(m, 'surface_render_method') else m.surface_render_method
        b.inputs['Coat Weight'].default_value = 1.0; b.inputs['Coat Roughness'].default_value = 0.03
    return m
ob.data.materials.append(mat('MascaraPlastico', (0.004, 0.004, 0.0045), 0.55, spec=0.18))
ob.data.materials.append(mat('MascaraVisor', (0.004, 0.005, 0.006), 0.05, 0.8))
ob.data.materials.append(mat('MascaraRejilla', (0.002, 0.002, 0.0025), 0.85, spec=0.1))
print('INFO mascara caras', len(mesh.polygons), 'R min/max', round(float(R.min()), 1), round(float(R.max()), 1))
bpy.ops.wm.save_as_mainfile(filepath=out_blend)
