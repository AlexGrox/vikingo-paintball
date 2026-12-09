# Suma al jugador los movimientos de la baja: baja, vuelta180 (a la derecha), vuelta180_izq (espejada) y caminar en el lugar.
# uso: blender -b jugador_anim3.blend --python movs_baja.py -- salida.blend baja.fbx vuelta180.fbx caminar.fbx
import bpy, sys
from mathutils import Matrix, Vector
argv = sys.argv[sys.argv.index('--') + 1:]
OUT, FBX = argv[0], {'baja': argv[1], 'vuelta180': argv[2], 'caminar': argv[3]}
sc = bpy.context.scene; A = bpy.data.objects['Jugador']
def usar(act):
    A.animation_data.action = act
    if act.slots: A.animation_data.action_slot = act.slots[0]
for nom, path in FBX.items():
    antes = set(bpy.data.objects); acts0 = set(bpy.data.actions)
    bpy.ops.import_scene.fbx(filepath=path)
    for o in [o for o in bpy.data.objects if o not in antes]: bpy.data.objects.remove(o, do_unlink=True)
    act = [a for a in bpy.data.actions if a not in acts0][0]; act.name = nom; act.use_fake_user = True
bpy.context.view_layer.objects.active = A
for o in bpy.context.selected_objects: o.select_set(False)
A.select_set(True); bpy.ops.object.mode_set(mode='POSE')
BONES = [b.name for b in A.data.bones]  # orden de padres a hijos
HIPS = 'mixamorig:Hips'
def grabar(act_src, act_dst, fn):
    """Lee la pose de cada cuadro de act_src (espacio del esqueleto), la transforma con fn y la guarda en act_dst."""
    usar(act_src); fa, fb = map(int, act_src.frame_range); poses = {}
    for f in range(fa, fb + 1):
        sc.frame_set(f); poses[f] = {n: A.pose.bones[n].matrix.copy() for n in BONES}
    usar(act_dst)
    for f in range(fa, fb + 1):
        P = fn(f, poses[f])
        for n in BONES:
            pb = A.pose.bones[n]; pb.matrix = P[n]; bpy.context.view_layer.update()
            pb.keyframe_insert('rotation_quaternion', frame=f)
            if n == HIPS: pb.keyframe_insert('location', frame=f)
    if act_dst.slots: A.animation_data.action_slot = act_dst.slots[0]
    return fa, fb
# 1) caminar en el lugar: se quita el avance de la cadera (lineal de punta a punta del ciclo)
cam = bpy.data.actions['caminar']; fa, fb = map(int, cam.frame_range)
usar(cam); sc.frame_set(fa); h0 = A.pose.bones[HIPS].matrix.translation.copy(); sc.frame_set(fb); h1 = A.pose.bones[HIPS].matrix.translation.copy()
R = A.matrix_world.to_3x3().normalized(); dw = R @ (h1 - h0); dw.z = 0; drift = R.inverted() @ dw  # solo lo horizontal del mundo
print('CAMINAR avance por ciclo (esqueleto)', tuple(round(x, 1) for x in drift), 'mundo cm', round((A.matrix_world.to_3x3() @ drift).length, 1), 'cuadros', fb - fa)
inplace = bpy.data.actions.new('caminar_lugar')
def sin_avance(f, P):
    Q = dict(P); M = P[HIPS].copy(); M.translation = M.translation - drift * ((f - fa) / (fb - fa)); Q[HIPS] = M; return Q
grabar(cam, inplace, sin_avance)
bpy.data.actions.remove(cam); inplace.name = 'caminar'; inplace.use_fake_user = True
# 2) media vuelta espejada (hacia la izquierda): cada hueso toma la pose espejada de su par
S = Matrix.Diagonal((-1, 1, 1, 1))
par = lambda n: n.replace('Left', '#').replace('Right', 'Left').replace('#', 'Right')
izq = bpy.data.actions.new('vuelta180_izq'); izq.use_fake_user = True
grabar(bpy.data.actions['vuelta180'], izq, lambda f, P: {n: S @ P[par(n)] @ S for n in BONES})
bpy.ops.object.mode_set(mode='OBJECT')
for a in bpy.data.actions: print('ACT', a.name, tuple(a.frame_range))
bpy.ops.wm.save_as_mainfile(filepath=OUT)
