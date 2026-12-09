# Primer plano de la mano derecha con el rifle, sin torso ni brazos (para ver el agarre).
# uso: blender -b f.blend --python pp_mano_der.py -- out.png accion frame
import bpy, sys, math
from mathutils import Vector
argv = sys.argv[sys.argv.index('--') + 1:]
out, n, fr = argv[0], argv[1], int(argv[2])
sc = bpy.context.scene; A = bpy.data.objects['Jugador']
sc.render.engine = 'BLENDER_EEVEE'; sc.render.resolution_x = 450; sc.render.resolution_y = 450
w = bpy.data.worlds.new('w'); w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = (0.6, 0.65, 0.7, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 1.0
sc.world = w; sc.view_settings.view_transform = 'AgX'
sun = bpy.data.objects.new('sol', bpy.data.lights.new('sol', 'SUN')); sun.data.energy = 3; sun.rotation_euler = (math.radians(35), 0, math.radians(-35)); sc.collection.objects.link(sun)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.lens = 50
for o in bpy.data.objects:
    if o.type == 'MESH' and o.parent == A and o.name not in ('Object_5',): o.hide_render = True
act = bpy.data.actions[n]; A.animation_data.action = act; A.animation_data.action_slot = act.slots[0]; sc.frame_set(fr)
E = bpy.data.objects['Arma']; R = E.matrix_world.to_3x3().normalized()
pb = A.pose.bones['mixamorig:RightHand']; Tg = A.matrix_world @ ((pb.head + pb.tail) / 2)
lado = R @ Vector((-1, 0, 0))  # derecha del arma
outs = []
for nm, d in [('der', lado + Vector((0, 0, 0.2))), ('izq', -lado + Vector((0, 0, 0.2))), ('abajo', -(R @ Vector((0, 0, 1))) + lado * 0.3)]:
    d = d.normalized(); cam.location = Tg + d * 50; cam.rotation_euler = (Tg - cam.location).to_track_quat('-Z', 'Y').to_euler()
    p = out.replace('.png', f'_{nm}.png'); sc.render.filepath = p; bpy.ops.render.render(write_still=True)
