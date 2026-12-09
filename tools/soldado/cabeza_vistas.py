import bpy, sys, math, mathutils
argv = sys.argv[sys.argv.index('--') + 1:]
outdir, tag = argv[0], argv[1]
sc = bpy.context.scene
sc.render.engine = 'BLENDER_EEVEE'; sc.render.resolution_x = 600; sc.render.resolution_y = 600
w = bpy.data.worlds.new('w'); w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = (0.5, 0.6, 0.72, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 0.45
sc.world = w; sc.view_settings.view_transform = 'AgX'
sun = bpy.data.objects.new('sol', bpy.data.lights.new('sol', 'SUN')); sun.data.energy = 4.5; sun.rotation_euler = (math.radians(45), 0, math.radians(-35)); sc.collection.objects.link(sun)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.lens = 85
T = mathutils.Vector((0, -2, 164))
for name, az, el in [('frente', 0, 0.05), ('tres_cuartos', -0.75, 0.12), ('perfil', -1.5707, 0.0)]:
    d = mathutils.Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
    cam.location = T + d * 95; cam.rotation_euler = (T - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.render.filepath = f'{outdir}/{tag}_c_{name}.png'; bpy.ops.render.render(write_still=True)
