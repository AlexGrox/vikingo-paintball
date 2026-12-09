# Gira la máscara hacia abajo y la mete hacia la cara; lo que quede de la cara o del gorro por fuera se mete adentro
# (bajo la máscara no se ve). Uso: blender -b pb5.blend --python aplicar_ajuste.py -- giro dy dz salida.blend
import bpy, bmesh, math, sys
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree
a, dy, dz = (float(x) for x in sys.argv[sys.argv.index('--') + 1:][:3]); out = sys.argv[-1]
mk = bpy.data.objects['MascaraPB']
PIV = Vector((0, -2, 165))
M = Matrix.Translation((0, dy, dz)) @ Matrix.Translation(PIV) @ Matrix.Rotation(math.radians(a), 4, 'X') @ Matrix.Translation(-PIV)
mk.data.transform(M); mk.data.update()
bm = bmesh.new(); bm.from_mesh(mk.data); tree = BVHTree.FromBMesh(bm)
YR = max(v.co.y for v in mk.data.vertices)
def meter(obj, marg, zmin):
    mw = obj.matrix_world; mi = mw.inverted(); n = 0
    for v in obj.data.vertices:
        p = mw @ v.co
        if p.z < zmin or p.y > YR + 0.5: continue
        h = Vector((p.x, p.y + 2, 0))
        if h.length < 0.5: continue
        out_d = h.normalized()
        back = tree.ray_cast(p, -out_d, 5.0)
        if back[0] is not None:                       # está por fuera de la máscara
            q = back[0] - out_d * marg
        else:
            hit = tree.ray_cast(p, out_d, marg)
            if hit[0] is None: continue
            q = hit[0] - out_d * marg                 # muy pegado: se mete un poco
        if (Vector((q.x, q.y + 2, 0))).dot(out_d) < 1.0: continue
        v.co = mi @ Vector((q.x, q.y, p.z)); n += 1
    obj.data.update(); return n
body = next(o for o in bpy.data.objects if o.type == 'MESH' and o.data.materials and o.data.materials[0].name == 'Body')
print('INFO cara metida', meter(body, 0.6, 147.0))
# gorro: donde lo cubre la máscara se hunde por dentro de ella, con transición suave (sin dientes)
import numpy as np
g = bpy.data.objects['Gorro']; C = Vector((0.0, -1.5, 163.5)); NA = 60
NG = (len(g.data.vertices) - 1 - 44) // NA * NA
red = np.zeros(NG); rr = np.zeros(NG); dirs = []
for i in range(NG):
    p = g.matrix_world @ g.data.vertices[i].co; d = (p - C); r = d.length; d.normalize(); dirs.append(d); rr[i] = r
    h = tree.ray_cast(C, d, 40)
    if h[0] is not None and h[3] < r + 0.4: red[i] = r - (h[3] - 0.45)
R = red.reshape(-1, NA); need = R.copy()
D = need.copy()
for _ in range(3):   # transición suave alrededor del borde de la máscara (sin dientes ni escalones)
    D = (2 * D + np.roll(D, 1, 1) + np.roll(D, -1, 1)) / 4
    D[:-1] = (2 * D[:-1] + D[1:]) / 3     # solo hacia abajo: arriba de la máscara el gorro queda lleno
    D = np.maximum(D, need)
D = D.ravel()
mi = g.matrix_world.inverted()
for i in range(NG):
    if D[i] > 0: g.data.vertices[i].co = mi @ (C + dirs[i] * (rr[i] - D[i]))
# correa: cada punto por dentro si la máscara lo tapa
for i in range(NG + 1, len(g.data.vertices)):
    p = g.matrix_world @ g.data.vertices[i].co; d = Vector((p.x, p.y - C.y, 0)); r = d.length; d.normalize()
    o = Vector((C.x, C.y, p.z)); h = tree.ray_cast(o, d, 40)
    if h[0] is not None and h[3] < r + 0.4: g.data.vertices[i].co = mi @ (o + d * (h[3] - 0.45))
g.data.update()
# la piel que quede por fuera del gorro se mete por debajo (no se ve)
bg2 = bmesh.new(); bg2.from_mesh(g.data); bg2.transform(g.matrix_world); tg = BVHTree.FromBMesh(bg2)
bw = body.matrix_world; bi = bw.inverted(); nb = 0
for v in body.data.vertices:
    p = bw @ v.co
    if p.z < 148: continue
    d = p - C; r = d.length
    if r < 1: continue
    d.normalize(); h = tg.ray_cast(C, d, r)
    if h[0] is not None and h[3] < r + 0.5:
        v.co = bi @ (C + d * (h[3] - 0.4)); nb += 1
body.data.update(); print('INFO piel metida bajo el gorro', nb)
print('INFO gorro: vertices hundidos', int((D > 0).sum()), 'de', NG)
# forro de la boca rehecho sobre la cara nueva
if 'ForroMascara' in bpy.data.objects:
    fo = bpy.data.objects['ForroMascara']; fmat = fo.data.materials[0]; bpy.data.objects.remove(fo, do_unlink=True)
    bf = bmesh.new(); bf.from_mesh(body.data); bf.transform(body.matrix_world)
    bmesh.ops.delete(bf, geom=[f for f in bf.faces if not (abs(f.calc_center_median().x) < 7.5 and 146 < f.calc_center_median().z < 163.5 and f.calc_center_median().y < -5)], context='FACES')
    bf.normal_update()
    for v in bf.verts: v.co += v.normal * 0.4
    me = bpy.data.meshes.new('forro'); bf.to_mesh(me); bf.free(); me.materials.append(fmat)
    for p in me.polygons: p.use_smooth = True
    fo = bpy.data.objects.new('ForroMascara', me); bpy.context.scene.collection.objects.link(fo)
    dm = fo.modifiers.new('dec', 'DECIMATE'); dm.ratio = 0.2
    bpy.context.view_layer.objects.active = fo; fo.select_set(True); bpy.ops.object.modifier_apply(modifier='dec')
bpy.ops.wm.save_as_mainfile(filepath=out)
