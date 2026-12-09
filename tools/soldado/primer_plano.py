# uso: blender -b f.blend --python primer_plano.py -- outdir accion frame
import bpy, sys, math
from mathutils import Vector
argv = sys.argv[sys.argv.index('--') + 1:]
outdir, n, fr = argv[0], argv[1], int(argv[2])
sc = bpy.context.scene; A = bpy.data.objects['Jugador']
sc.render.engine = 'BLENDER_EEVEE'; sc.render.resolution_x = 450; sc.render.resolution_y = 450
w = bpy.data.worlds.new('w'); w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = (0.5, 0.6, 0.72, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 0.9
sc.world = w; sc.view_settings.view_transform = 'AgX'
sun = bpy.data.objects.new('sol', bpy.data.lights.new('sol', 'SUN')); sun.data.energy = 3.5; sun.rotation_euler = (math.radians(35), 0, math.radians(-35)); sc.collection.objects.link(sun)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.lens = 50
act = bpy.data.actions[n]; A.animation_data.action = act; A.animation_data.action_slot = act.slots[0]; sc.frame_set(fr)
hide = set(argv[3].split(',')) if len(argv) > 3 else set()
for o in bpy.data.objects:
    if any(o.name.startswith(h) for h in hide if h): o.hide_render = True
pr = A.pose.bones['mixamorig:RightHand']; pl = A.pose.bones['mixamorig:LeftHand']
Tg = A.matrix_world @ ((pr.head + pr.tail + pl.head + pl.tail) / 4)
for nm, d in [('der', (-1, -0.2, 0.15)), ('izq', (1, -0.3, 0.1)), ('abajo', (-0.2, -0.6, -0.8)), ('arriba', (-0.3, -0.3, 1))]:
    d = Vector(d).normalized(); cam.location = Tg + d * 90; cam.rotation_euler = (Tg - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.render.filepath = f'{outdir}/pp_{nm}.png'; bpy.ops.render.render(write_still=True)
