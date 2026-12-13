# Suma al jugador «correr_atras» (correr hacia atrás de Mixamo, «correr hacia atrás.fbx»), en el lugar: el avance de la
# cadera se quita (lo pone el juego, como en las demás carreras).
# uso: blender -b jugador_opt.blend --python correr_atras.py -- salida.blend correr_atras.fbx
import bpy, sys
argv = sys.argv[sys.argv.index('--') + 1:]
OUT, FBX = argv[0], argv[1]
sc = bpy.context.scene; A = bpy.data.objects['Jugador']
HIPS = 'mixamorig:Hips'
if 'correr_atras' in bpy.data.actions: bpy.data.actions.remove(bpy.data.actions['correr_atras'])
antes = set(bpy.data.objects); acts0 = set(bpy.data.actions)
bpy.ops.import_scene.fbx(filepath=FBX)
for o in [o for o in bpy.data.objects if o not in antes]: bpy.data.objects.remove(o, do_unlink=True)
src = [a for a in bpy.data.actions if a not in acts0][0]


def usar(act):
    A.animation_data.action = act
    if act.slots: A.animation_data.action_slot = act.slots[0]


bpy.context.view_layer.objects.active = A
for o in bpy.context.selected_objects: o.select_set(False)
A.select_set(True); bpy.ops.object.mode_set(mode='POSE')
BONES = [b.name for b in A.data.bones]  # de padres a hijos
usar(src); fa, fb = map(int, src.frame_range)
sc.frame_set(fa); h0 = A.pose.bones[HIPS].matrix.translation.copy()
sc.frame_set(fb); h1 = A.pose.bones[HIPS].matrix.translation.copy()
R = A.matrix_world.to_3x3().normalized(); dw = R @ (h1 - h0); dw.z = 0; drift = R.inverted() @ dw  # solo lo horizontal
print('ATRAS avance por ciclo (mundo cm)', round(dw.length, 1), 'cuadros', fb - fa)
poses = {}
for f in range(fa, fb + 1):
    sc.frame_set(f); poses[f] = {n: A.pose.bones[n].matrix.copy() for n in BONES}
dst = bpy.data.actions.new('correr_atras'); dst.use_fake_user = True
usar(dst)
for f in range(fa, fb + 1):
    for n in BONES:
        M = poses[f][n].copy()
        if n == HIPS: M.translation = M.translation - drift * ((f - fa) / (fb - fa))
        pb = A.pose.bones[n]; pb.matrix = M; bpy.context.view_layer.update()
        pb.keyframe_insert('rotation_quaternion', frame=f)
        if n == HIPS: pb.keyframe_insert('location', frame=f)
bpy.data.actions.remove(src)
bpy.ops.object.mode_set(mode='OBJECT')
for a in bpy.data.actions: print('ACT', a.name, tuple(a.frame_range))
bpy.ops.wm.save_as_mainfile(filepath=OUT)
