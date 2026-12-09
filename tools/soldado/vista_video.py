# Cuadros con la cámara del video pero más cerca. uso: -- outdir accion:frame ...
import bpy, sys, math
from mathutils import Vector
argv = sys.argv[sys.argv.index('--') + 1:]
outdir = argv[0]
sc = bpy.context.scene; A = bpy.data.objects['Jugador']
sc.render.engine = 'BLENDER_EEVEE'; sc.render.resolution_x = 500; sc.render.resolution_y = 500
w = bpy.data.worlds.new('w'); w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = (0.5, 0.6, 0.72, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 0.8
sc.world = w; sc.view_settings.view_transform = 'AgX'
sun = bpy.data.objects.new('sol', bpy.data.lights.new('sol', 'SUN')); sun.data.energy = 4; sun.rotation_euler = (math.radians(45), 0, math.radians(-35)); sc.collection.objects.link(sun)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.lens = 50
for it in argv[1:]:
    n, fr = it.split(':'); act = bpy.data.actions[n]
    A.animation_data.action = act; A.animation_data.action_slot = act.slots[0]; sc.frame_set(int(fr))
    T = A.matrix_world @ A.pose.bones['mixamorig:Spine2'].head
    for tag, az in (('v', -0.6), ('f', 0.25)):
        d = Vector((math.sin(az) * math.cos(0.1), -math.cos(az) * math.cos(0.1), math.sin(0.1)))
        cam.location = T + d * 170; cam.rotation_euler = (T - cam.location).to_track_quat('-Z', 'Y').to_euler()
        sc.render.filepath = f'{outdir}/vv_{n}_{tag}.png'; bpy.ops.render.render(write_still=True)
