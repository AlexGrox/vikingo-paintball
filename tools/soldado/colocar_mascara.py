# Coloca la máscara descargada (Paintball Mask, Lud985, CC-BY 4.0) sobre el jugador, en lugar de la máscara generada.
# Uso: blender -b mascara2.blend --python colocar_mascara.py -- mascara.glb salida.blend [ancho_cm] [dy] [dz] [ratio]
import bpy, sys, math
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree
import bmesh
a = sys.argv[sys.argv.index('--') + 1:]
glb, out = a[0], a[1]
ANCHO = float(a[2]) if len(a) > 2 else 25.0
DY = float(a[3]) if len(a) > 3 else 0.0
DZ = float(a[4]) if len(a) > 4 else 0.0
RATIO = float(a[5]) if len(a) > 5 else 0.03
for n in ('Mascara', 'Visor'):
    if n in bpy.data.objects: bpy.data.objects.remove(bpy.data.objects[n], do_unlink=True)
# la correa de la máscara descargada está hecha para una cabeza sin gorro: se usa la correa del gorro
antes = set(bpy.data.objects)
bpy.ops.import_scene.gltf(filepath=glb)
nuevos = [o for o in bpy.data.objects if o not in antes and o.type == 'MESH']
for o in bpy.data.objects:
    o.select_set(False)
# aplicar transformaciones y aligerar cada pieza
CORREA = {'material_0', 'material_1', 'material_2', 'material_3', 'material_4'}
for o in [o for o in nuevos if o.data.materials[0].name in CORREA]:
    nuevos.remove(o); bpy.data.objects.remove(o, do_unlink=True)
for o in nuevos:
    o.data = o.data.copy() if o.data.users > 1 else o.data
    o.data.transform(o.matrix_world); o.parent = None; o.matrix_world = Matrix.Identity(4)
    t = sum(len(p.vertices) - 2 for p in o.data.polygons)
    r = RATIO * (0.35 if o.data.materials[0].name == 'material_5' else 1.0)
    r = max(r, min(1.0, 300.0 / max(t, 1)))
    m = o.modifiers.new('dec', 'DECIMATE'); m.ratio = r
    bpy.context.view_layer.objects.active = o; o.select_set(True)
    bpy.ops.object.modifier_apply(modifier='dec'); o.select_set(False)
for o in list(bpy.data.objects):
    if o not in antes and o.type != 'MESH': bpy.data.objects.remove(o, do_unlink=True)
for o in nuevos: o.select_set(True)
bpy.context.view_layer.objects.active = nuevos[0]; bpy.ops.object.join()
mk = bpy.context.view_layer.objects.active; mk.name = 'MascaraPB'
CUERPO = {'material_5', 'material_6', 'material_7'}
idx = {i for i, m in enumerate(mk.data.materials) if m.name in CUERPO}
lens_i = {i for i, m in enumerate(mk.data.materials) if m.name == 'material_5'}
def bbox(sel):
    vs = [mk.data.vertices[v].co for p in mk.data.polygons if p.material_index in sel for v in p.vertices]
    lo = Vector((min(v.x for v in vs), min(v.y for v in vs), min(v.z for v in vs)))
    hi = Vector((max(v.x for v in vs), max(v.y for v in vs), max(v.z for v in vs)))
    return lo, hi
lo, hi = bbox(idx); llo, lhi = bbox(lens_i)
s = ANCHO / (hi.x - lo.x)
lc = (llo + lhi) / 2
# visor a la altura de los ojos, centrado; el borde de atrás de la máscara a la altura de la oreja (DY)
target = Vector((0.0, DY, 167.5 + DZ))
mk.data.transform(Matrix.Translation(target) @ Matrix.Scale(s, 4) @ Matrix.Translation(-Vector((lc.x, hi.y, lc.z))))
mk.data.update()
lo, hi = bbox(idx)
print('INFO escala', round(s, 3), 'cuerpo mascara', tuple(round(x, 1) for x in lo), tuple(round(x, 1) for x in hi))
# se corre hacia atrás hasta que la nariz quede a ~1.2 cm del interior
body = next(o for o in bpy.data.objects if o.type == 'MESH' and o.data.materials and o.data.materials[0].name == 'Body')
bmk = bmesh.new(); bmk.from_mesh(mk.data); tree = BVHTree.FromBMesh(bmk)
cara = [body.matrix_world @ v.co for v in body.data.vertices]
cara = [p for p in cara if abs(p.x) < 8 and 150 < p.z < 173 and p.y < -6]
dmin = min((h[3] for h in (tree.ray_cast(p, Vector((0, -1, 0)), 30) for p in cara) if h[0] is not None), default=0)
corr = dmin - 1.2
mk.data.transform(Matrix.Translation((0, corr, 0))); mk.data.update(); bmk.free()
print('INFO distancia minima cara-mascara', round(dmin, 2), 'corrida', round(corr, 2))
lo, hi = bbox(idx); print('INFO cuerpo mascara', tuple(round(x, 1) for x in lo), tuple(round(x, 1) for x in hi))
# chequeo: puntos de la cara que quedan por delante de la máscara
body = next(o for o in bpy.data.objects if o.type == 'MESH' and o.data.materials and o.data.materials[0].name == 'Body')
dg = bpy.context.evaluated_depsgraph_get()
bmk = bmesh.new(); bmk.from_mesh(mk.data); tree = BVHTree.FromBMesh(bmk)
fuera = 0; tot = 0
for v in body.data.vertices:
    p = body.matrix_world @ v.co
    if abs(p.x) < 8 and 150 < p.z < 173 and p.y < -6:
        tot += 1
        h = tree.ray_cast(p, Vector((0, -1, 0)), 30)
        if h[0] is None: fuera += 1
print('INFO cara fuera de la mascara', fuera, 'de', tot)
# materiales: negro con el detalle del color de vértices, visor ahumado, correa gris oscuro
for m in mk.data.materials:
    nt = m.node_tree; b = nt.nodes['Principled BSDF']
    for l in list(b.inputs['Base Color'].links) + list(b.inputs['Alpha'].links) + list(b.inputs['Transmission Weight'].links): nt.links.remove(l)
    b.inputs['Metallic'].default_value = 0; b.inputs['Transmission Weight'].default_value = 0
    if m.name == 'material_5':
        b.inputs['Base Color'].default_value = (0.004, 0.005, 0.006, 1); b.inputs['Roughness'].default_value = 0.05
        b.inputs['Alpha'].default_value = 0.85; b.inputs['Coat Weight'].default_value = 1.0; b.inputs['Coat Roughness'].default_value = 0.03
        m.name = 'MascaraVisor'
    else:
        at = next((n for n in nt.nodes if n.type == 'ATTRIBUTE'), None)
        k = 0.03 if m.name in CUERPO else 0.05
        if at:
            mul = nt.nodes.new('ShaderNodeVectorMath'); mul.operation = 'SCALE'; mul.inputs['Scale'].default_value = k
            nt.links.new(at.outputs['Color'], mul.inputs[0]); nt.links.new(mul.outputs[0], b.inputs['Base Color'])
        b.inputs['Roughness'].default_value = 0.5 if m.name in CUERPO else 0.85
        b.inputs['Specular IOR Level'].default_value = 0.25
for p in mk.data.polygons: p.use_smooth = True
# forro negro detrás de la rejilla de la boca (para que no se vea la piel por las ranuras)
bf = bmesh.new(); bf.from_mesh(body.data); bf.transform(body.matrix_world)
quitar = [f for f in bf.faces if not (abs(f.calc_center_median().x) < 7.5 and 148 < f.calc_center_median().z < 163.5 and f.calc_center_median().y < -7)]
bmesh.ops.delete(bf, geom=quitar, context='FACES')
for v in bf.verts: v.co += v.normal * 0.5
forro_me = bpy.data.meshes.new('forro'); bf.to_mesh(forro_me); bf.free()
for p in forro_me.polygons: p.use_smooth = True
forro = bpy.data.objects.new('ForroMascara', forro_me); bpy.context.scene.collection.objects.link(forro)
dm = forro.modifiers.new('dec', 'DECIMATE'); dm.ratio = 0.2
bpy.context.view_layer.objects.active = forro; forro.select_set(True); bpy.ops.object.modifier_apply(modifier='dec'); forro.select_set(False)
fm = bpy.data.materials.new('ForroMascara'); fm.use_nodes = True; fb = fm.node_tree.nodes['Principled BSDF']
fb.inputs['Base Color'].default_value = (0.004, 0.004, 0.004, 1); fb.inputs['Roughness'].default_value = 0.95
forro_me.materials.append(fm)
print('INFO forro triangulos', sum(len(p.vertices) - 2 for p in forro_me.polygons))
tri = sum(len(p.vertices) - 2 for p in mk.data.polygons)
print('INFO triangulos mascara nueva', tri)
bpy.ops.wm.save_as_mainfile(filepath=out)
