# uso: blender -b manos_rest.blend --python vista_manos_arma.py -- out.png
import bpy, sys, math
from mathutils import Vector
argv = sys.argv[sys.argv.index('--') + 1:]
sc = bpy.context.scene
sc.render.engine = 'BLENDER_EEVEE'; sc.render.resolution_x = 400; sc.render.resolution_y = 400
w = bpy.data.worlds.new('w'); w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = (0.5, 0.6, 0.72, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 1.0
sc.world = w; sc.view_settings.view_transform = 'AgX'
sun = bpy.data.objects.new('sol', bpy.data.lights.new('sol', 'SUN')); sun.data.energy = 3; sun.rotation_euler = (math.radians(30), 0, math.radians(-35)); sc.collection.objects.link(sun)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.type = 'ORTHO'; cam.data.ortho_scale = 26
import os; tmp = os.path.dirname(argv[0]); outs = []
for s, side in ((-1, 'der'), (1, 'izq')):
    T = Vector((s * 84, 3, 137))
    for nm, d in [('arriba', (0, 0.001, 1)), ('abajo', (0, 0.001, -1)), ('frente', (0, -1, 0.2)), ('atras', (0, 1, 0.2)), ('punta', (s, 0, 0.2))]:
        d = Vector(d).normalized(); cam.location = T + d * 60; cam.rotation_euler = (T - cam.location).to_track_quat('-Z', 'Y').to_euler()
        p = f'{tmp}/_m_{side}_{nm}.png'; sc.render.filepath = p; bpy.ops.render.render(write_still=True); outs.append(p)
print('OUTS', ';'.join(outs))
