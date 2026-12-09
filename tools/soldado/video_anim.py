# Renderiza cada movimiento (en bucle) a carpetas de cuadros.
# uso: blender -b jugador_anim2.blend --python video_anim.py -- outdir [nombre...]
import bpy, sys, math, os
from mathutils import Vector
argv = sys.argv[sys.argv.index('--') + 1:]
outdir = argv[0]; solo = argv[1:]
sc = bpy.context.scene; A = bpy.data.objects['Jugador']
sc.render.engine = 'BLENDER_EEVEE'; sc.render.resolution_x = 720; sc.render.resolution_y = 720
sc.eevee.taa_render_samples = 16
w = bpy.data.worlds.new('w'); w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = (0.5, 0.6, 0.72, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 0.6
sc.world = w; sc.view_settings.view_transform = 'AgX'
sun = bpy.data.objects.new('sol', bpy.data.lights.new('sol', 'SUN')); sun.data.energy = 4; sun.rotation_euler = (math.radians(45), 0, math.radians(-35)); sc.collection.objects.link(sun)
bpy.ops.mesh.primitive_plane_add(size=5000); piso = bpy.context.object
mp = bpy.data.materials.new('piso'); mp.use_nodes = True
mp.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.3, 0.36, 0.25, 1); piso.data.materials.append(mp)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.lens = 50; cam.data.clip_end = 20000
ORDEN = ['correr', 'correr_apuntando', 'disparar', 'disparar_corriendo', 'saltar', 'agachado', 'agacharse_avanzar', 'caminar_agachado', 'girar_derecha', 'girar_izquierda']
for n in ORDEN:
    if solo and n not in solo: continue
    act = bpy.data.actions[n]
    A.animation_data.action = act; A.animation_data.action_slot = act.slots[0]
    f0, f1 = int(act.frame_range[0]), int(act.frame_range[1])
    L = f1 - f0; loops = max(2, math.ceil(60 / L))
    os.makedirs(f'{outdir}/{n}', exist_ok=True)
    k = 0
    for _ in range(loops):
        for f in range(f0, f1):
            sc.frame_set(f)
            hp = A.matrix_world @ A.pose.bones['mixamorig:Hips'].head
            T = Vector((hp.x, hp.y, 95))
            az, el = -0.6, 0.12
            d = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
            cam.location = T + d * 380; cam.rotation_euler = (T - cam.location).to_track_quat('-Z', 'Y').to_euler()
            sc.render.filepath = f'{outdir}/{n}/{k:04d}.png'; bpy.ops.render.render(write_still=True); k += 1
    print('LISTO', n, k)
