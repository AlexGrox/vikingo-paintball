# uso: blender -b f.blend --python vistas_pose.py -- outdir accion frame
import bpy, sys, math
from mathutils import Vector
argv = sys.argv[sys.argv.index('--') + 1:]
outdir, n, fr = argv[0], argv[1], int(argv[2])
sc = bpy.context.scene; A = bpy.data.objects['Jugador']
sc.render.engine = 'BLENDER_EEVEE'; sc.render.resolution_x = 500; sc.render.resolution_y = 500
w = bpy.data.worlds.new('w'); w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = (0.5, 0.6, 0.72, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 0.8
sc.world = w; sc.view_settings.view_transform = 'AgX'
sun = bpy.data.objects.new('sol', bpy.data.lights.new('sol', 'SUN')); sun.data.energy = 4; sun.rotation_euler = (math.radians(30), 0, math.radians(-35)); sc.collection.objects.link(sun)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.lens = 50; cam.data.clip_end = 10000
act = bpy.data.actions[n]; A.animation_data.action = act; A.animation_data.action_slot = act.slots[0]; sc.frame_set(fr)
hd = A.matrix_world @ A.pose.bones['mixamorig:Head'].head
for nm, d in [('frente', (0, -1, 0.05)), ('derecha', (-1, 0, 0.05)), ('arriba', (0.001, -0.001, 1)), ('atras', (0.25, 1, 0.3))]:
    d = Vector(d).normalized(); cam.location = hd + d * 220 - Vector((0, 0, 20)); cam.rotation_euler = (hd - Vector((0, 0, 20)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.render.filepath = f'{outdir}/{n}_{nm}.png'; bpy.ops.render.render(write_still=True)
