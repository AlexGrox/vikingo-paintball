# Cuadros de varias acciones con cámara fija de frente. uso: -- outdir n acc1,acc2,...
import bpy, sys, math
from mathutils import Vector
argv = sys.argv[sys.argv.index('--') + 1:]
OUT, NC, ACTS = argv[0], int(argv[1]), argv[2].split(',')
sc = bpy.context.scene; A = bpy.data.objects['Jugador']
sc.render.engine = 'BLENDER_EEVEE'; sc.render.resolution_x = 300; sc.render.resolution_y = 380; sc.eevee.taa_render_samples = 8
w = bpy.data.worlds.new('w'); w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (0.5, 0.6, 0.72, 1)
sc.world = w; sc.view_settings.view_transform = 'AgX'
sun = bpy.data.objects.new('sol', bpy.data.lights.new('sol', 'SUN')); sun.data.energy = 4; sun.rotation_euler = (math.radians(45), 0, math.radians(-35)); sc.collection.objects.link(sun)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.lens = 35
T = Vector((0, -10, 95)); d = Vector((math.sin(-0.5), -math.cos(-0.5), 0.15)).normalized()
cam.location = T + d * 430; cam.rotation_euler = (T - cam.location).to_track_quat('-Z', 'Y').to_euler()
for n in ACTS:
    act = bpy.data.actions[n]; A.animation_data.action = act; A.animation_data.action_slot = act.slots[0]
    fa, fb = map(int, act.frame_range)
    for i in range(NC):
        f = round(fa + (fb - fa) * i / (NC - 1)); sc.frame_set(f)
        h = A.matrix_world @ A.pose.bones['mixamorig:Hips'].head
        if i in (0, NC - 1): print('CADERA', n, f, tuple(round(x) for x in h))
        sc.render.filepath = f'{OUT}/{n}_{i:02d}.png'; bpy.ops.render.render(write_still=True)
