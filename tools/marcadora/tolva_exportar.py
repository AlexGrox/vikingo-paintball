# Saca la tolva de «Paintball Marker Spyder MR 100» (olgasardykova, CC BY 4.0) y la exporta liviana para la web:
# une sus piezas (cuerpo y tapa blanca), hornea color y relieve a texturas nuevas de 1024 px y deja la boca del cuello en el origen
# (+Z del glTF = hacia el cañón, +Y = arriba).
# Uso: blender -b -P tools/marcadora/tolva_exportar.py -- marcadora.glb public/models/tolva.glb carpeta_temporal
import bpy, sys, mathutils
src, out_glb, tmp = sys.argv[sys.argv.index('--') + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
def loose(name):
    o = bpy.data.objects[name]
    for x in bpy.context.scene.objects: x.select_set(False)
    bpy.context.view_layer.objects.active = o; o.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.separate(type='LOOSE'); bpy.ops.object.mode_set(mode='OBJECT')
loose('LP_BG_02_SET01_0'); loose('LP_BG_03_SET01_0')
# cuerpo de la tolva (se pinta con el color del perfil) y tapa blanca de atrás (queda siempre igual)
body = ['LP_BG_02_SET01_0.014', 'LP_BG_02_SET01_0.015', 'LP_BG_02_SET01_0.016', 'LP_BG_02_SET01_0.033', 'LP_BG_02_SET01_0.034']
lid = [f'LP_BG_03_SET01_0.00{i}' for i in range(1, 9)]
src_mat = bpy.data.objects[body[0]].active_material
lid_src = src_mat.copy(); lid_src.name = 'fuente_tapa'
for k in lid: bpy.data.objects[k].data.materials.clear(); bpy.data.objects[k].data.materials.append(lid_src)
for x in bpy.context.scene.objects: x.select_set(False)
for k in body + lid: bpy.data.objects[k].select_set(True)
bpy.context.view_layer.objects.active = bpy.data.objects[body[0]]
bpy.ops.object.join()
t = bpy.context.view_layer.objects.active
t.name = 'tolva'
bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
# borra todo lo demás
for x in list(bpy.context.scene.objects):
    if x != t: bpy.data.objects.remove(x, do_unlink=True)
# boca del cuello: centro de los vértices más bajos
me = t.data
zmin = min(v.co.z for v in me.vertices)
low = [v.co for v in me.vertices if v.co.z < zmin + 0.003]
c = sum(low, mathutils.Vector()) / len(low)
print('BOCA', [round(v, 4) for v in c], 'n', len(low))
for v in me.vertices: v.co -= c
print('MEDIDAS', [round(v, 3) for v in t.dimensions])
# UV nuevo para hornear (el original queda para leer las texturas)
src_uv = me.uv_layers[0].name
mats = [m for m in me.materials]
for mat in mats:
    nt = mat.node_tree
    uvn = nt.nodes.new('ShaderNodeUVMap'); uvn.uv_map = src_uv
    for n in nt.nodes:
        if n.type == 'TEX_IMAGE': nt.links.new(uvn.outputs['UV'], n.inputs['Vector'])
new_uv = me.uv_layers.new(name='horneado')
me.uv_layers.active = new_uv
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.01)
bpy.ops.object.mode_set(mode='OBJECT')
scene = bpy.context.scene
scene.render.engine = 'CYCLES'; scene.cycles.samples = 16; scene.cycles.device = 'CPU'
def bake(kind, name, size, **kw):
    img = bpy.data.images.new(name, size, size, alpha=False)
    if kind == 'NORMAL': img.colorspace_settings.name = 'Non-Color'
    added = []
    for mat in mats:
        nt = mat.node_tree
        node = nt.nodes.new('ShaderNodeTexImage'); node.image = img
        for n in nt.nodes: n.select = False
        node.select = True; nt.nodes.active = node
        added.append((nt, node))
    bpy.ops.object.bake(type=kind, margin=8, **kw)
    img.filepath_raw = f'{tmp}/{name}.png'; img.file_format = 'PNG'; img.save()
    for nt, node in added: nt.nodes.remove(node)
    return img
col = bake('DIFFUSE', 'tolva_color', 1024, pass_filter={'COLOR'})
nor = bake('NORMAL', 'tolva_normal', 1024)
# materiales nuevos y simples con el color y el relieve horneados: «tolvaCuerpo» (avatar.js lo pinta con el color
# del perfil) y «tolvaTapa» (la tapa blanca, siempre igual)
def simple(name):
    m2 = bpy.data.materials.new(name); m2.use_nodes = True
    n2 = m2.node_tree; b = n2.nodes['Principled BSDF']
    b.inputs['Roughness'].default_value = 0.5; b.inputs['Metallic'].default_value = 0.1
    ic = n2.nodes.new('ShaderNodeTexImage'); ic.image = col; n2.links.new(ic.outputs['Color'], b.inputs['Base Color'])
    inn = n2.nodes.new('ShaderNodeTexImage'); inn.image = nor; nor.colorspace_settings.name = 'Non-Color'
    nm = n2.nodes.new('ShaderNodeNormalMap'); n2.links.new(inn.outputs['Color'], nm.inputs['Color']); n2.links.new(nm.outputs['Normal'], b.inputs['Normal'])
    return m2
print('MATERIALES', [m.name for m in me.materials], 'caras de la tapa', sum(1 for f in me.polygons if me.materials[f.material_index].name == 'fuente_tapa'))
for i, m in enumerate(list(me.materials)):
    me.materials[i] = simple('tolvaTapa' if m.name == 'fuente_tapa' else 'tolvaCuerpo')
me.uv_layers.remove(me.uv_layers[src_uv])
me.uv_layers[0].active_render = True
for f in me.polygons: f.use_smooth = True
bpy.ops.export_scene.gltf(filepath=out_glb, export_format='GLB', export_image_format='WEBP', export_image_quality=85,
                          export_normals=True, export_tangents=False, use_selection=False, export_yup=True)
print('LISTO')
