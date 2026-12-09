# Junta el jugador con esqueleto de Mixamo, sus movimientos, materiales originales y el rifle en la mano.
# uso: blender -b --python construir_anim.py -- carpeta_fbx jugador_rifle.blend salida.blend
import bpy, sys, os, mathutils
from mathutils import Vector, Matrix
argv = sys.argv[sys.argv.index('--') + 1:]
d, orig, out = argv[0], argv[1], argv[2]
SKIN = 'correr con rifle sin apuntar.fbx'
NOMBRES = {
    'correr con rifle sin apuntar.fbx': 'correr', 'correr y apuntar.fbx': 'correr_apuntando',
    'disparar quieto.fbx': 'disparar', 'disparar corriendo.fbx': 'disparar_corriendo',
    'saltar.fbx': 'saltar', 'agachado.fbx': 'agachado', 'agacharse y avanzar.fbx': 'agacharse_avanzar',
    'caminando agachado con el rifle.fbx': 'caminar_agachado',
    'girar y apuntar hacia la derecha.fbx': 'girar_derecha', 'girar y apuntar hacia la izquierda.fbx': 'girar_izquierda'}
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene

def importar(f):
    antes = set(bpy.data.objects); aa = set(bpy.data.actions)
    bpy.ops.import_scene.fbx(filepath=os.path.join(d, f))
    return [o for o in bpy.data.objects if o not in antes], [a for a in bpy.data.actions if a not in aa]

objs, acts = importar(SKIN)
A = [o for o in objs if o.type == 'ARMATURE'][0]; A.name = 'Jugador'; A.data.name = 'Jugador'
acts[0].name = 'correr'; acts[0].use_fake_user = True
cuerpo = [o for o in objs if o.type == 'MESH']
for f in sorted(os.listdir(d)):
    if f == SKIN or f not in NOMBRES: continue
    o2, a2 = importar(f)
    a2[0].name = NOMBRES[f]; a2[0].use_fake_user = True
    for o in o2: bpy.data.objects.remove(o, do_unlink=True)

# materiales originales
for o in cuerpo: o.name = 'imp_' + o.name
for m in list(bpy.data.materials): m.name = 'imp_' + m.name
nombres = [o.name[4:] for o in cuerpo]
arma = None
with bpy.data.libraries.load(orig, link=False) as (src, dst):
    arma = [n for n in src.objects if n.startswith('Rifle_') or n in ('Marcadora_7', 'Marcadora_8', 'Marcadora_9', 'Marcadora_10', 'Marcadora_11')]
    dst.objects = nombres + arma
for o in cuerpo:
    og = bpy.data.objects[o.name[4:]]
    assert len(og.material_slots) == len(o.material_slots), o.name
    for i, s in enumerate(og.material_slots):
        o.material_slots[i].material = s.material
    bpy.data.objects.remove(og, do_unlink=True)
    o.name = o.name[4:]
for m in list(bpy.data.materials):
    if m.name.startswith('imp_') and m.users == 0: bpy.data.materials.remove(m)

# arma: empty en el punto de agarre (palma derecha en pose T), hijo del hueso RightHand
E = bpy.data.objects.new('Arma', None); sc.collection.objects.link(E)
E.empty_display_size = 5
G = Vector((-82.6, 5.1, 138.8 - 1.5))
E.matrix_world = Matrix.Translation(G)
for n in arma:
    o = bpy.data.objects[n]; sc.collection.objects.link(o)
    if o.data.users > 1: o.data = o.data.copy()
    o.data.transform(o.matrix_basis); o.matrix_basis = Matrix.Identity(4)
    o.parent = E; o.matrix_parent_inverse = Matrix.Translation(-G); o.matrix_basis = Matrix.Identity(4)
A.data.pose_position = 'REST'; bpy.context.view_layer.update()
hb = A.data.bones['mixamorig:RightHand']
print('MANO_REST', (A.matrix_world @ hb.head_local), (A.matrix_world @ hb.tail_local))
E.parent = A; E.parent_type = 'BONE'; E.parent_bone = 'mixamorig:RightHand'
tail = A.matrix_world @ hb.matrix_local @ Matrix.Translation((0, hb.length, 0))
E.matrix_parent_inverse = tail.inverted()
E.matrix_basis = Matrix.Translation(G)
A.data.pose_position = 'POSE'
bpy.ops.wm.save_as_mainfile(filepath=out)
for a in bpy.data.actions:
    hips = [fc for fc in a.layers[0].strips[0].channelbag(a.slots[0]).fcurves if 'Hips' in fc.data_path and fc.data_path.endswith('location')] if hasattr(a, 'layers') and a.layers else []
    rng = []
    for fc in hips:
        v = [k.co[1] for k in fc.keyframe_points]; rng.append(round(max(v) - min(v), 1))
    print('ACT', a.name, tuple(a.frame_range), 'rango_cadera', rng)
