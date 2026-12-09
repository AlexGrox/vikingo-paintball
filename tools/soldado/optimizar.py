# Aliviana el jugador para la web: simplifica mallas y junta las piezas de color liso (menos llamadas de dibujo).
# uso: blender -b jugador_anim5c.blend --python optimizar.py -- salida.blend [factor]
#   factor (opcional, 1 = lo previsto) multiplica todas las proporciones de simplificación
import bpy, sys
argv = sys.argv[sys.argv.index('--') + 1:]
OUT = argv[0]; F = float(argv[1]) if len(argv) > 1 else 1.0
O = bpy.data.objects
tris = lambda o: sum(len(p.vertices) - 2 for p in o.data.polygons)
total = lambda: sum(tris(o) for o in O if o.type == 'MESH')
print('ANTES', total())
def activo(o):
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
def simplificar(o, ratio):
    ratio = min(1.0, ratio * F)
    if ratio >= 1: return
    activo(o); n0 = tris(o)
    m = o.modifiers.new('dec', 'DECIMATE'); m.ratio = ratio; m.use_collapse_triangulate = True
    bpy.ops.object.modifier_move_to_index(modifier='dec', index=0); bpy.ops.object.modifier_apply(modifier='dec')
    print('SIMPL', o.name, n0, '->', tris(o))
# 1) simplificar (proporción sobre lo que tiene cada pieza)
RATIOS = {'Object_8': 0.5, 'Object_4': 0.6, 'Object_5': 0.75, 'Object_2': 0.6, 'Object_7': 0.65,
          'MascaraPB': 0.18, 'Gorro': 0.4, 'ForroMascara': 0.5, 'Brazalete': 0.6,
          'Rifle_Black_Metal': 0.4, 'Rifle_Black_Plastic': 0.4, 'Rifle_Grey_Metal.001': 0.45, 'Marcadora_11': 0.6}
for n, r in RATIOS.items():
    if n in O: simplificar(O[n], r)
# 2) color de cada cara en un atributo de color (lineal): el color del material, o el color de vértice oscurecido de la máscara
TINTE = {'material_6.001': 0.05, 'material_7': 0.03}
def color_mat(mat):
    P = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    return tuple(P.inputs['Base Color'].default_value)
def pintar(o):
    me = o.data
    vieja = me.color_attributes[0] if len(me.color_attributes) else None
    viejos = None
    if vieja is not None:
        viejos = [tuple(d.color) for d in vieja.data]; dom = vieja.domain
    col = me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
    for p in me.polygons:
        mat = me.materials[p.material_index]
        for li in p.loop_indices:
            if mat.name in TINTE and viejos is not None:
                c = viejos[li] if dom == 'CORNER' else viejos[me.loops[li].vertex_index]
                k = TINTE[mat.name]; col.data[li].color = (c[0] * k, c[1] * k, c[2] * k, 1)
            else:
                col.data[li].color = color_mat(mat)
    for a in [a for a in me.color_attributes if a.name != 'Col']: me.color_attributes.remove(a)
    me.color_attributes.active_color = me.color_attributes['Col']
def material_liso(nombre, rough, metal):
    m = bpy.data.materials.new(nombre); m.use_nodes = True; nt = m.node_tree
    P = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    vc = nt.nodes.new('ShaderNodeVertexColor'); vc.layer_name = 'Col'
    nt.links.new(vc.outputs['Color'], P.inputs['Base Color'])
    P.inputs['Roughness'].default_value = rough; P.inputs['Metallic'].default_value = metal
    return m
def juntar(nombres, nombre, mat, dejar=()):
    objs = [O[n] for n in nombres if n in O]
    for o in objs: pintar(o)
    activo(objs[0])
    for o in objs[1:]: o.select_set(True)
    bpy.ops.object.join(); o = bpy.context.view_layer.objects.active; o.name = nombre
    # todas las caras al material liso, salvo las que se dejan aparte (el visor transparente)
    viejos = list(o.data.materials); idx = [p.material_index for p in o.data.polygons]  # antes de vaciar la lista
    o.data.materials.clear(); o.data.materials.append(mat)
    for d in dejar:
        if any(m.name == d for m in viejos): o.data.materials.append(bpy.data.materials[d])
    for p, i in zip(o.data.polygons, idx):
        nm = viejos[i].name if i < len(viejos) else ''
        p.material_index = 1 if nm in dejar else 0
    print('JUNTO', nombre, tris(o), [m.name for m in o.data.materials])
    return o
juntar(['MascaraPB', 'Gorro', 'ForroMascara', 'Brazalete'], 'Equipo', material_liso('Liso', 0.8, 0.0), dejar=('MascaraVisor.001',))
juntar(['Rifle_Black_Metal', 'Rifle_Black_Plastic', 'Rifle_Grey_Metal', 'Rifle_Grey_Metal.001', 'Rifle_Grey_Plastic',
        'Marcadora_7', 'Marcadora_8', 'Marcadora_9', 'Marcadora_10', 'Marcadora_11'], 'Rifle', material_liso('ArmaLiso', 0.5, 0.2))
print('DESPUES', total())
bpy.ops.wm.save_as_mainfile(filepath=OUT)
