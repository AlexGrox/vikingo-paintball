# Renderiza un .blend desde varios ángulos (frente, costado, atrás, diagonal, cabeza, torso)
import bpy, sys, math, mathutils
argv = sys.argv[sys.argv.index('--') + 1:]
outdir, tag = argv[0], argv[1]
meshes = [o for o in bpy.data.objects if o.type == 'MESH' and o.visible_get()]
bpy.context.view_layer.update()
mins = mathutils.Vector((1e9,)*3); maxs = mathutils.Vector((-1e9,)*3)
for o in meshes:
    for c in o.bound_box:
        w = o.matrix_world @ mathutils.Vector(c)
        mins = mathutils.Vector(map(min, mins, w)); maxs = mathutils.Vector(map(max, maxs, w))
ctr = (mins + maxs) / 2; H = maxs.z - mins.z
sc = bpy.context.scene
sc.render.engine = 'BLENDER_EEVEE'; sc.render.resolution_x = 700; sc.render.resolution_y = 900
w = bpy.data.worlds.new('w'); w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = (0.55, 0.65, 0.78, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 0.9
sc.world = w; sc.view_settings.view_transform = 'AgX'
sun = bpy.data.objects.new('sol', bpy.data.lights.new('sol', 'SUN')); sun.data.energy = 3.5; sun.rotation_euler = (math.radians(50), 0, math.radians(-30)); sc.collection.objects.link(sun)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.lens = 70
def shot(name, az, el, target, dist):
    d = mathutils.Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
    cam.location = target + d * dist
    cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.render.filepath = f'{outdir}/{tag}_{name}.png'; bpy.ops.render.render(write_still=True)
shot('frente', 0, 0.05, ctr, H * 3.2); shot('costado', math.pi / 2, 0.05, ctr, H * 3.2)
shot('atras', math.pi, 0.05, ctr, H * 3.2); shot('diag', -0.6, 0.15, ctr, H * 3.2)
shot('cabeza', -0.4, 0.1, mathutils.Vector((ctr.x, ctr.y, maxs.z - H * 0.1)), H * 0.9)
shot('torso', -0.3, 0.05, mathutils.Vector((ctr.x, ctr.y, maxs.z - H * 0.35)), H * 1.4)
