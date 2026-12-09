# Exporta el jugador (sin rifle ni tolva) en FBX con texturas incluidas, para subirlo a Mixamo.
import bpy, sys
out = sys.argv[sys.argv.index('--') + 1]
# primero: cada malla conserva su posición real (las del modelo original cuelgan de nodos vacíos)
for o in bpy.data.objects:
    if o.type == 'MESH':
        mw = o.matrix_world.copy(); o.parent = None; o.matrix_world = mw
        if o.data.users > 1: o.data = o.data.copy()
        o.data.transform(mw); o.matrix_world = mw.Identity(4)
for o in list(bpy.data.objects):
    if o.name.startswith(('Rifle_', 'Marcadora')) or o.type not in ('MESH',):
        bpy.data.objects.remove(o, do_unlink=True)
for o in bpy.data.objects:
    for m in o.modifiers: pass
bpy.ops.object.select_all(action='SELECT')
bpy.context.view_layer.objects.active = bpy.data.objects[0]
# aplicar modificadores (grosor del brazalete, etc.)
for o in bpy.data.objects:
    bpy.context.view_layer.objects.active = o
    for m in list(o.modifiers):
        try: bpy.ops.object.modifier_apply(modifier=m.name)
        except Exception as e: print('INFO no se aplicó', o.name, m.name, e)
# la máscara toma el color de los vértices (el FBX no lo lleva): color negro fijo para que se vea bien
for m in bpy.data.materials:
    if not m.use_nodes: continue
    b = m.node_tree.nodes.get('Principled BSDF')
    if not b: continue
    for l in list(b.inputs['Base Color'].links):
        if l.from_node.type != 'TEX_IMAGE':
            m.node_tree.links.remove(l); b.inputs['Base Color'].default_value = (0.02, 0.02, 0.022, 1)
tris = sum(len(p.vertices) - 2 for o in bpy.data.objects for p in o.data.polygons)
vs = [o.matrix_world @ v.co for o in bpy.data.objects for v in o.data.vertices]
print('INFO objetos', [o.name for o in bpy.data.objects])
print('INFO triangulos', tris, 'alto', round(max(v.z for v in vs) - min(v.z for v in vs), 1))
for im in bpy.data.images:
    if im.source == 'FILE' and not im.packed_file:
        try: im.pack()
        except Exception as e: print('INFO sin imagen', im.name, e)
bpy.ops.export_scene.fbx(filepath=out, use_selection=False, global_scale=1.0, apply_unit_scale=True,
                         path_mode='COPY', embed_textures=True, object_types={'MESH'}, use_mesh_modifiers=True,
                         mesh_smooth_type='FACE', axis_forward='-Z', axis_up='Y')
print('INFO exportado', out)
