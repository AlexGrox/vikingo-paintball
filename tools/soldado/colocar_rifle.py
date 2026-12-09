# Cambia la Bravo One por el rifle M4A1 descargado (Low Poly Colt M4A1, puresaltt, CC-BY 4.0),
# conservando la tolva (con su cuello) montada arriba del rifle, y lo pone en la mano derecha.
import bpy, sys, math
from mathutils import Vector, Matrix
a = sys.argv[sys.argv.index('--') + 1:]
glb, out = a[0], a[1]
NX = float(a[2]) if len(a) > 2 else -0.40       # dónde va el cuello de la tolva a lo largo del rifle (m, en el archivo)
root = bpy.data.objects['Marcadora']
L = root.matrix_world.translation.copy()
TOLVA = {f'Marcadora_{k}' for k in range(7, 12)}   # cuello, abrazadera, tornillo, cuerpo y tapa
cuello_base = L + Vector((0, -9.0, 6.5))            # (0, 0.065, 0.09) de la web, convertido
tolva = []
for o in list(bpy.data.objects):
    if o.name.startswith('Marcadora_'):
        if o.name in TOLVA:
            mw = o.matrix_world.copy(); o.parent = None; o.matrix_world = mw; tolva.append(o)
        else:
            bpy.data.objects.remove(o, do_unlink=True)
bpy.data.objects.remove(root, do_unlink=True)
antes = set(bpy.data.objects)
bpy.ops.import_scene.gltf(filepath=glb)
nuevos = [o for o in bpy.data.objects if o not in antes]
piezas = [o for o in nuevos if o.type == 'MESH' and len(o.data.vertices)]
# archivo: cañón hacia +X, arriba +Z, metros -> adelante -Y, cm
conv = lambda p: Vector((p.y * 100, -p.x * 100, p.z * 100))
glove = next(o for o in bpy.data.objects if o.type == 'MESH' and o.data.materials and o.data.materials[0].name == 'Glove')
pts = [glove.matrix_world @ v.co for v in glove.data.vertices]; pts = [p for p in pts if p.x < -55]
palma = sum(pts, Vector()) / len(pts)
R = palma + Vector((0, 0, -1.5)) - conv(Vector((-0.585, 0, -0.10)))   # empuñadura en la palma
M = Matrix.Translation(R) @ Matrix.Rotation(-math.pi / 2, 4, 'Z') @ Matrix.Scale(100, 4)
rifle = []
for o in piezas:
    me = o.data.copy(); me.transform(o.matrix_world); me.transform(M)
    ob = bpy.data.objects.new('Rifle_' + o.data.materials[0].name, me); bpy.context.scene.collection.objects.link(ob); rifle.append(ob)
for o in nuevos: bpy.data.objects.remove(o, do_unlink=True)
COL = {'Black_Metal': (0.022, 0.45, 0.35), 'Black_Plastic': (0.018, 0.55, 0.0), 'Grey_Metal': (0.045, 0.4, 0.4), 'Grey_Plastic': (0.035, 0.55, 0.0)}
for ob in rifle:
    m = ob.data.materials[0]; b = m.node_tree.nodes.get('Principled BSDF')
    c, r, mt = COL.get(m.name, (0.03, 0.5, 0.0))
    if b:
        b.inputs['Base Color'].default_value = (c, c, c * 1.05, 1); b.inputs['Roughness'].default_value = r; b.inputs['Metallic'].default_value = mt
    for p in ob.data.polygons: p.use_smooth = True
# tolva: el cuello apoya arriba del cajón del rifle, adelante de la manija
z_top = 0.031
destino = M @ Vector((NX, 0, z_top))
d = destino - cuello_base
for o in tolva: o.location += d
print('INFO rifle triangulos', sum(len(p.vertices) - 2 for o in rifle for p in o.data.polygons), 'tolva', sum(len(p.vertices) - 2 for o in tolva for p in o.data.polygons))
bpy.ops.wm.save_as_mainfile(filepath=out)
