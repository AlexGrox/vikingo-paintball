# Árbol del escenario: «Realistic Jungletree» de Garecra (Sketchfab, CC BY 4.0, crédito en legal.js), aligerado para la web.
#   blender -b --factory-startup --python tools/arbol/optimizar_arbol.py -- <arbol_original.glb> <carpeta_salida> [vista]
# El original pesa 185 MB: 1.040.000 triángulos (unas 21.000 hojas curvas de 18 a 92 triángulos cada una) y 9 texturas
# de 4096 px. Acá:
# - cada hoja (o grupito de hojas) pasa a ser una lámina plana de 2 triángulos con la misma imagen (plano que mejor
#   ajusta la hoja según sus coordenadas de textura); se deja una parte de las hojas, agrandadas para que la copa
#   siga igual de tupida;
# - tronco y ramas: se sacan los tallitos de menos de 2 cm y cada tramo (tapado en las puntas) se simplifica por separado;
# - texturas: corteza 512 px (color y relieve), hojas 1024 px (con transparencia), en WebP; sin mapas de rugosidad/oclusión.
# El árbol queda con la base del tronco en el origen, en metros, con +Y arriba (como lo usa three.js).
import bpy, bmesh, sys, os, math, random
import numpy as np
from mathutils import Vector, Matrix

a = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT = os.path.abspath(a[0]), os.path.abspath(a[1])
VISTA = 'vista' in a[2:]
os.makedirs(OUT, exist_ok=True)
# por material de hojas: (fracción de hojas que se dejan, cuánto se agranda cada una)
HOJAS = {'Fiddle_Leaf': (0.16, 2.3), 'Chestnut': (0.25, 1.9)}
CORTEZA_RATIO = 0.07  # cuánto se deja de cada tramo grueso de tronco o rama (los finos, un poco menos)
TRAMO_MIN = 6  # triángulos mínimos por tramo
RAMITA = 0.03  # m de radio: más finas se sacan
GRUESO = 0.08  # m de radio: desde acá el tramo cuenta como grueso
random.seed(20261210)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
sc = bpy.context.scene
mallas = [o for o in sc.objects if o.type == 'MESH']


def clase(o):
    n = o.data.materials[0].name
    for k in HOJAS:
        if n.startswith(k):
            return k
    return 'corteza'


# todo a coordenadas de mundo
for o in mallas:
    o.data.transform(o.matrix_world)
    o.parent = None
    o.matrix_world = Matrix.Identity(4)
for o in [o for o in sc.objects if o.type != 'MESH']:
    bpy.data.objects.remove(o, do_unlink=True)

# base del tronco: el punto más bajo de la corteza; el árbol se centra ahí
cort = [o for o in mallas if clase(o) == 'corteza']
pts = [v.co for o in cort for v in o.data.vertices]
zmin = min(p.z for p in pts)
pie = [p for p in pts if p.z < zmin + 0.5]
base = Vector((sum(p.x for p in pie) / len(pie), sum(p.y for p in pie) / len(pie), zmin))
print('INFO base del tronco', [round(x, 2) for x in base])
for o in mallas:
    o.data.transform(Matrix.Translation(-base))


def islas(bm):
    seen, out = set(), []
    for f in bm.faces:
        if f in seen:
            continue
        grupo, pila = [], [f]
        seen.add(f)
        while pila:
            x = pila.pop()
            grupo.append(x)
            for v in x.verts:
                for y in v.link_faces:
                    if y not in seen:
                        seen.add(y)
                        pila.append(y)
        out.append(grupo)
    return out


# ---------------------------------------------------------------- hojas → láminas
def laminas(objs, keep, grow, nombre):
    P, UV = [], []
    for o in objs:
        bm = bmesh.new()
        bm.from_mesh(o.data)
        uvl = bm.loops.layers.uv.active
        bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-6)
        for grupo in islas(bm):
            if random.random() > keep:
                continue
            X, U = [], []
            for f in grupo:
                for l in f.loops:
                    X.append(tuple(l.vert.co))
                    U.append((l[uvl].uv.x, l[uvl].uv.y))
            X, U = np.array(X), np.array(U)
            u0, v0 = U.min(0)
            u1, v1 = U.max(0)
            if u1 - u0 < 1e-5 or v1 - v0 < 1e-5:
                continue
            # plano que mejor ajusta la hoja: P = A·(u, v, 1)
            A, *_ = np.linalg.lstsq(np.c_[U, np.ones(len(U))], X, rcond=None)
            esq = np.array([[u0, v0, 1], [u1, v0, 1], [u1, v1, 1], [u0, v1, 1]]) @ A
            c = X.mean(0)
            esq = c + (esq - c) * grow
            P.append(esq)
            UV.append([(u0, v0), (u1, v0), (u1, v1), (u0, v1)])
        bm.free()
    me = bpy.data.meshes.new(nombre)
    verts = [tuple(p) for q in P for p in q]
    me.from_pydata(verts, [], [(4 * i, 4 * i + 1, 4 * i + 2, 4 * i + 3) for i in range(len(P))])
    uvl = me.uv_layers.new(name='UVMap')
    for i, poly in enumerate(me.polygons):
        for k, li in enumerate(poly.loop_indices):
            uvl.data[li].uv = UV[i][k]
    # normales de copa: entre la de la lámina y la que sale del centro de la copa (luz pareja, como un follaje)
    cen = Vector(np.array(verts).mean(0))
    normales = []
    for poly in me.polygons:
        nf = poly.normal.copy()
        hacia = (poly.center - cen).normalized()
        if nf.dot(hacia) < 0:
            nf = -nf
        n = (nf * 0.35 + hacia * 0.65).normalized()
        normales += [n] * len(poly.loop_indices)
    for p in me.polygons:
        p.use_smooth = True
    me.normals_split_custom_set(normales)
    ob = bpy.data.objects.new(nombre, me)
    sc.collection.objects.link(ob)
    print('INFO', nombre, len(P), 'láminas =', 2 * len(P), 'triángulos')
    return ob


nuevos = {}
clases = [(o, clase(o)) for o in mallas]  # antes de borrar las mallas originales
for k, (keep, grow) in HOJAS.items():
    objs = [o for o, c in clases if c == k]
    mat = objs[0].data.materials[0]
    ob = laminas(objs, keep, grow, 'hojas_' + k.lower())
    ob.data.materials.append(mat)
    nuevos[k] = ob
    for o in objs:
        bpy.data.objects.remove(o, do_unlink=True)

# ---------------------------------------------------------------- corteza
bpy.ops.object.select_all(action='DESELECT')
for o in cort:
    o.select_set(True)
bpy.context.view_layer.objects.active = cort[0]
bpy.ops.object.join()
tronco = bpy.context.view_layer.objects.active
tronco.name = tronco.data.name = 'corteza'
bm = bmesh.new()
bm.from_mesh(tronco.data)
bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-5)


def radio_de(grupo):
    # radio de la rama: distancia mediana de sus vértices al eje principal de la pieza
    X = np.array([tuple(v.co) for v in {v for f in grupo for v in f.verts}])
    d = X - X.mean(0)
    eje = np.linalg.svd(d, full_matrices=False)[2][0]
    return np.median(np.linalg.norm(d - np.outer(d @ eje, eje), axis=1))


# ramitas finas y tallitos: quedan entre las hojas y de lejos no se ven
bmesh.ops.delete(bm, geom=[f for g in islas(bm) if radio_de(g) < RAMITA for f in g], context='FACES')
# tapas en las puntas de cada tramo: un tubo abierto no baja de unos 30 triángulos (Blender cuida los bordes)
bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary], sides=0)
bm.to_mesh(tronco.data)
bm.free()
antes = len(tronco.data.polygons)
# El árbol viene hecho de tramos sueltos (tubos de 100 a 1150 triángulos). Simplificados todos juntos, Blender aplasta
# los tramos gruesos; uno por uno quedan parejos: cada tramo conserva una parte según su grosor, con un mínimo.
bpy.ops.object.select_all(action='DESELECT')
tronco.select_set(True)
bpy.context.view_layer.objects.active = tronco
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.mesh.separate(type='LOOSE')
bpy.ops.object.mode_set(mode='OBJECT')
tramos = [o for o in sc.objects if o.type == 'MESH' and o.name.startswith('corteza')]
for o in tramos:
    bm = bmesh.new()
    bm.from_mesh(o.data)
    r = radio_de(bm.faces[:])
    bm.free()
    n = len(o.data.polygons)
    dec = o.modifiers.new('simplificar', 'DECIMATE')
    dec.ratio = min(1.0, max(CORTEZA_RATIO if r >= GRUESO else CORTEZA_RATIO * 0.6, TRAMO_MIN / max(n, 1)))
bpy.ops.object.select_all(action='DESELECT')
for o in tramos:
    o.select_set(True)
bpy.context.view_layer.objects.active = tramos[0]
bpy.ops.object.convert(target='MESH')  # aplica la simplificación de todos
bpy.ops.object.join()
tronco = bpy.context.view_layer.objects.active
tronco.name = tronco.data.name = 'corteza'
# sombreado suave: comparte los vértices entre triángulos vecinos (facetado, cada triángulo lleva los suyos y pesa el triple)
if tronco.data.has_custom_normals:
    bpy.ops.mesh.customdata_custom_splitnormals_clear()
for p in tronco.data.polygons:
    p.use_smooth = True
print('INFO corteza', len(tramos), 'tramos,', antes, '→', sum(len(p.vertices) - 2 for p in tronco.data.polygons), 'triángulos')

# ---------------------------------------------------------------- materiales y texturas livianas
def imagen(nodo_entrada):
    for l in nodo_entrada.links:
        n = l.from_node
        while n.type != 'TEX_IMAGE' and n.inputs and any(i.is_linked for i in n.inputs):
            n = next(i for i in n.inputs if i.is_linked).links[0].from_node
        if n.type == 'TEX_IMAGE':
            return n.image
    return None


def material_liviano(ob, nombre, lado, rug, hojas):
    vieja = ob.data.materials[0]
    b0 = vieja.node_tree.nodes['Principled BSDF']
    col = imagen(b0.inputs['Base Color'])
    nor = None
    for n in vieja.node_tree.nodes:
        if n.type == 'NORMAL_MAP':
            nor = imagen(n.inputs['Color'])
    m = bpy.data.materials.new(nombre)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    b.inputs['Roughness'].default_value = rug
    b.inputs['Metallic'].default_value = 0
    c = col.copy()
    c.scale(lado, lado)
    tx = nt.nodes.new('ShaderNodeTexImage')
    tx.image = c
    nt.links.new(tx.outputs['Color'], b.inputs['Base Color'])
    if hojas:
        nt.links.new(tx.outputs['Alpha'], b.inputs['Alpha'])
        m.surface_render_method = 'DITHERED'  # el exportador lo guarda como recorte (MASK) con el valor de abajo
        m.use_backface_culling = False
    if nor and not hojas:
        nc = nor.copy()
        nc.colorspace_settings.name = 'Non-Color'  # antes de achicarla (cambiar esto la vuelve a leer del archivo)
        nc.scale(lado, lado)
        tn = nt.nodes.new('ShaderNodeTexImage')
        tn.image = nc
        nm = nt.nodes.new('ShaderNodeNormalMap')
        nt.links.new(tn.outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs['Normal'], b.inputs['Normal'])
    ob.data.materials.clear()
    ob.data.materials.append(m)


for o in (tronco, nuevos['Fiddle_Leaf'], nuevos['Chestnut']):
    while len(o.data.uv_layers) > 1:
        o.data.uv_layers.remove(o.data.uv_layers[-1])
material_liviano(tronco, 'corteza', 512, 0.92, False)
material_liviano(nuevos['Fiddle_Leaf'], 'hojas', 1024, 0.75, True)
material_liviano(nuevos['Chestnut'], 'hojas_chicas', 1024, 0.75, True)

bpy.ops.object.select_all(action='DESELECT')
piezas = [tronco, nuevos['Fiddle_Leaf'], nuevos['Chestnut']]
for o in piezas:
    o.select_set(True)
path = os.path.join(OUT, 'arbol.glb')
bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_yup=True,
                          export_image_format='WEBP', export_image_quality=80, export_animations=False,
                          export_copyright='«Realistic Jungletree» de Garecra (Sketchfab), CC BY 4.0, aligerado por Vikingo Paintball')
tris = sum(len(p.vertices) - 2 for o in piezas for p in o.data.polygons)
print('INFO exportado', path, os.path.getsize(path), 'bytes,', tris, 'triángulos; alto',
      round(max(v.co.z for o in piezas for v in o.data.vertices), 2), 'm')

if VISTA:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    sc = bpy.context.scene
    ms = [o for o in sc.objects if o.type == 'MESH']
    pts = [o.matrix_world @ Vector(c) for o in ms for c in o.bound_box]
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    c = (lo + hi) / 2
    size = (hi - lo).length
    sc.render.engine = 'BLENDER_EEVEE'
    sc.render.resolution_x, sc.render.resolution_y = 900, 1000
    w = bpy.data.worlds.new('w')
    sc.world = w
    w.use_nodes = True
    w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.6, 0.72, 0.85, 1)
    sol = bpy.data.objects.new('sol', bpy.data.lights.new('sol', 'SUN'))
    sc.collection.objects.link(sol)
    sol.rotation_euler = (math.radians(40), 0, math.radians(30))
    sol.data.energy = 3
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    sc.collection.objects.link(cam)
    sc.camera = cam
    pos = c + Vector((0, -size * 1.25, size * 0.15))
    f = (c - pos).normalized()
    r = f.cross(Vector((0, 0, 1))).normalized()
    u = r.cross(f)
    cam.matrix_world = Matrix.Translation(pos) @ Matrix((r, u, -f)).transposed().to_4x4()
    sc.render.filepath = os.path.join(OUT, 'vista_arbol.png')
    bpy.ops.render.render(write_still=True)
