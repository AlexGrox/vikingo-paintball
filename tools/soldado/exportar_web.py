# Exporta el jugador animado a GLB para la web. uso: -- salida.glb acciones(coma) [ratio_mascara]
import bpy, sys, math, statistics
from mathutils import Vector, Matrix
argv = sys.argv[sys.argv.index('--') + 1:]
OUT, KEEP = argv[0], argv[1].split(',')
RATIO = float(argv[2]) if len(argv) > 2 else 0.35
# recortes opcionales: nombre=desde-hasta (p. ej. baja=1-36)
RECORTE = {k: tuple(map(int, v.split('-'))) for k, v in (a.split('=') for a in argv[3:])}
sc = bpy.context.scene; A = bpy.data.objects['Jugador']; E = bpy.data.objects['Arma']
for act in list(bpy.data.actions):
    if act.name not in KEEP: bpy.data.actions.remove(act)
fps = sc.render.fps / sc.render.fps_base
for n, (a, b) in RECORTE.items():
    act = bpy.data.actions[n]; act.use_frame_range = True; act.frame_start = a; act.frame_end = b
def usar(act):
    A.animation_data.action = act; A.animation_data.action_slot = act.slots[0]
# altura del modelo (cm del mundo) en la primera acción
usar(bpy.data.actions[KEEP[0]]); sc.frame_set(1)
dg = bpy.context.evaluated_depsgraph_get()
zs = []
for o in bpy.data.objects:
    if o.type == 'MESH' and not o.name.startswith(('Rifle_', 'Marcadora_')):
        e = o.evaluated_get(dg); zs += [(e.matrix_world @ v.co).z for v in e.data.vertices]
H = max(zs) - min(zs); print('ALTURA', round(H, 2))
# velocidad del pie apoyado (para que no patine) y dirección del cañón
for n in KEEP:
    act = bpy.data.actions[n]; usar(act); fa, fb = map(int, act.frame_range)
    P = {}
    for f in range(fa, fb + 1):
        sc.frame_set(f)
        P[f] = {s: A.matrix_world @ A.pose.bones[f'mixamorig:{s}ToeBase'].head for s in ('Left', 'Right')}
    vel = []
    for f in range(fa, fb):
        s = min(('Left', 'Right'), key=lambda s: P[f][s].z)
        vel.append((P[f + 1][s].y - P[f][s].y) * fps)
    v = statistics.median(vel)
    yaws = []
    for f in range(fa, fb + 1):
        sc.frame_set(f); b = E.matrix_world.to_3x3() @ Vector((0, -1, 0))
        yaws.append(math.atan2(b.x, -b.y))
    print('ANIM', n, 'cuadros', fb - fa, 'duracion', round((fb - fa) / fps, 3), 'vel_pie_cm_s', round(v, 1),
          'alturas_por_s', round(v / H, 4), 'yaw_canon', round(statistics.mean(yaws), 3), round(min(yaws), 3), round(max(yaws), 3))
# boca del cañón: un nodo hijo del arma en la punta
usar(bpy.data.actions[KEEP[0]]); sc.frame_set(1); dg = bpy.context.evaluated_depsgraph_get()
b = (E.matrix_world.to_3x3() @ Vector((0, -1, 0))).normalized()
pts = []
for o in bpy.data.objects:
    if o.type == 'MESH' and o.name.startswith('Rifle_'):
        pts += [o.matrix_world @ v.co for v in o.data.vertices]
mx = max(p.dot(b) for p in pts); tip = [p for p in pts if p.dot(b) > mx - 1.5]
c = sum(tip, Vector()) / len(tip)
boca = bpy.data.objects.new('Boca', None); sc.collection.objects.link(boca)
boca.parent = E; boca.matrix_world = Matrix.Translation(c)
# máscara más liviana (a la distancia no se nota) y modificadores que no son el esqueleto, aplicados
bpy.context.view_layer.objects.active = None
for o in bpy.data.objects:
    if o.type != 'MESH': continue
    if o.name == 'MascaraPB' and RATIO < 1:
        m = o.modifiers.new('dec', 'DECIMATE'); m.ratio = RATIO
        bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
        bpy.ops.object.modifier_move_to_index(modifier='dec', index=0); bpy.ops.object.modifier_apply(modifier='dec')
    for m in list(o.modifiers):
        if m.type != 'ARMATURE':
            print('MOD aplicado', o.name, m.type)
            bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
            bpy.ops.object.modifier_apply(modifier=m.name)
tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in bpy.data.objects if o.type == 'MESH')
print('TRIS', tris)
# texturas: 2048 -> 1024, 1024 -> 512
for im in bpy.data.images:
    if im.size[0] >= 1024:
        im.scale(im.size[0] // 2, im.size[1] // 2)
bpy.ops.object.select_all(action='DESELECT')
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_image_format='JPEG', export_jpeg_quality=82,
    export_animations=True, export_animation_mode='ACTIONS', export_force_sampling=True, export_frame_step=1,
    export_optimize_animation_size=True, export_skins=True, export_def_bones=False, export_reset_pose_bones=True,
    export_cameras=False, export_lights=False, export_extras=False, export_yup=True, export_apply=False)
print('EXPORTADO', OUT)
