# Render de un cuadro por movimiento (o un video si se pide).
# uso: blender -b jugador_anim2.blend --python hoja_anim.py -- outdir [video]
import bpy, sys, math
from mathutils import Vector
argv = sys.argv[sys.argv.index('--') + 1:]
outdir = argv[0]; video = len(argv) > 1 and argv[1] == 'video'
sc = bpy.context.scene; A = bpy.data.objects['Jugador']
sc.render.engine = 'BLENDER_EEVEE'; sc.render.resolution_x = 720; sc.render.resolution_y = 720
w = bpy.data.worlds.new('w'); w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = (0.5, 0.6, 0.72, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 0.6
sc.world = w; sc.view_settings.view_transform = 'AgX'
sun = bpy.data.objects.new('sol', bpy.data.lights.new('sol', 'SUN')); sun.data.energy = 4; sun.rotation_euler = (math.radians(45), 0, math.radians(-35)); sc.collection.objects.link(sun)
bpy.ops.mesh.primitive_plane_add(size=3000); piso = bpy.context.object
mp = bpy.data.materials.new('piso'); mp.diffuse_color = (0.35, 0.4, 0.3, 1); piso.data.materials.append(mp)
mp.use_nodes = True; mp.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.3, 0.36, 0.25, 1)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.lens = 50
cam.data.clip_end = 10000
if A.animation_data is None: A.animation_data_create()
def apuntar(T, az, el, dist):
    d = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
    cam.location = T + d * dist; cam.rotation_euler = (T - cam.location).to_track_quat('-Z', 'Y').to_euler()
ORDEN = ['correr', 'correr_apuntando', 'disparar', 'disparar_corriendo', 'saltar', 'agachado', 'agacharse_avanzar', 'caminar_agachado', 'girar_derecha', 'girar_izquierda']
for n in ORDEN:
    act = bpy.data.actions[n]
    A.animation_data.action = act; A.animation_data.action_slot = act.slots[0]
    f0, f1 = int(act.frame_range[0]), int(act.frame_range[1])
    if not video:
        sc.frame_set((f0 + f1) // 2)
        hp = A.matrix_world @ A.pose.bones["mixamorig:Hips"].head; tz = Vector((hp.x, hp.y, hp.z + 10))
        apuntar(tz, -0.6, 0.12, 300)
        sc.render.filepath = f'{outdir}/{n}.png'; bpy.ops.render.render(write_still=True)
