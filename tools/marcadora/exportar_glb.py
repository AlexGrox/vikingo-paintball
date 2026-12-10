# Pasa la marcadora de primera persona (JSON de tools/marcadora/marcadora_json.mjs) a archivos .glb para usarla en
# otras aplicaciones:
#   blender -b --factory-startup --python tools/marcadora/exportar_glb.py -- <marcadora.json> <carpeta_salida> [vista]
# Deja marcadora_vikingo.glb (solo la marcadora) y marcadora_vikingo_con_manos.glb (con las manos con guantes).
# Ejes del .glb como en la web: metros, +Y arriba, +Z hacia el cañón (el origen queda cerca del gatillo).
import bpy, json, sys, os, base64, math
from mathutils import Vector, Matrix

a = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT = os.path.abspath(a[0]), os.path.abspath(a[1])
VISTA = 'vista' in a[2:]
CERCA = 'cerca' in a[2:]  # vista de prueba de cerca, sobre el logo
os.makedirs(OUT, exist_ok=True)
CREDITOS = ('Marcadora de Vikingo Paintball Córdoba. Rifle: «Low Poly Colt M4A1» de puresaltt (CC BY 4.0). '
            'Manos: «M4 - FPS Weapon Animations Pack (v.1)» de BarcodeGames (CC BY 4.0), modificadas. '
            'Tolva, codo, manguera, garrafa y logo: Vikingo Paintball Córdoba.')

bpy.ops.wm.read_factory_settings(use_empty=True)
j = json.load(open(SRC, encoding='utf-8'))
texdir = os.path.join(OUT, '_texturas')
os.makedirs(texdir, exist_ok=True)
imgs = []
for i, t in enumerate(j['textures']):
    path = os.path.join(texdir, f'textura_{i}.png')
    open(path, 'wb').write(base64.b64decode(t['png'].split(',', 1)[1]))
    im = bpy.data.images.load(path)
    im.pack()
    imgs.append((im, t['flipY'], t['repeat']))

conv = lambda x, y, z: (x, -z, y)  # web (Y arriba) → Blender (Z arriba); el exportador lo vuelve a poner con Y arriba
lin = lambda h: tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
NOMBRES = {'arma_metal': 'Arma metal', 'arma_plastico': 'Arma plástico', 'logo': 'Logo Vikingo', 'tolva': 'Tolva',
           'manguera': 'Manguera', 'racor': 'Racor', 'garrafa': 'Garrafa', 'mano_piel': 'Mano piel', 'mano_guante': 'Mano guante'}


def material(m, k):
    mat = bpy.data.materials.new(f"{NOMBRES.get(m['name'], m['name'])} {k}")
    mat.use_nodes = True
    nt = mat.node_tree
    b = nt.nodes['Principled BSDF']
    b.inputs['Roughness'].default_value = m['rough']
    b.inputs['Metallic'].default_value = m['metal']
    col = lin(m['color'])
    if m['C']:
        ca = nt.nodes.new('ShaderNodeVertexColor')
        ca.layer_name = 'Color'
        nt.links.new(ca.outputs['Color'], b.inputs['Base Color'])
    elif m['map'] >= 0:
        tx = nt.nodes.new('ShaderNodeTexImage')
        tx.image = imgs[m['map']][0]
        salida = tx.outputs['Color']
        if col != (1.0, 1.0, 1.0):
            mix = nt.nodes.new('ShaderNodeMix')
            mix.data_type = 'RGBA'
            mix.blend_type = 'MULTIPLY'
            mix.inputs['Factor'].default_value = 1
            nt.links.new(salida, mix.inputs['A'])
            mix.inputs['B'].default_value = (*col, 1)
            salida = mix.outputs['Result']
        nt.links.new(salida, b.inputs['Base Color'])
        if m['transparent']:
            nt.links.new(tx.outputs['Alpha'], b.inputs['Alpha'])
            mat.surface_render_method = 'BLENDED'
    else:
        b.inputs['Base Color'].default_value = (*col, 1)
    if m['normalMap'] >= 0:
        tn = nt.nodes.new('ShaderNodeTexImage')
        tn.image = imgs[m['normalMap']][0]
        tn.image.colorspace_settings.name = 'Non-Color'
        nm = nt.nodes.new('ShaderNodeNormalMap')
        nt.links.new(tn.outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs['Normal'], b.inputs['Normal'])
    return mat


objs = {}
for k, m in enumerate(j['meshes']):
    P, N, U, C = m['P'], m['N'], m['U'], m['C']
    n = len(P) // 3
    verts = [conv(P[i], P[i + 1], P[i + 2]) for i in range(0, len(P), 3)]
    me = bpy.data.meshes.new(m['name'])
    me.from_pydata(verts, [], [(i, i + 1, i + 2) for i in range(0, n, 3)])
    # coordenadas de textura (en three, con flipY falso la v está invertida respecto de Blender)
    tex = m['map'] if m['map'] >= 0 else m['normalMap']
    if U:
        flip = tex >= 0 and not imgs[tex][1]
        rep = imgs[tex][2] if tex >= 0 else (1, 1)
        uvl = me.uv_layers.new(name='UVMap')
        for i in range(n):
            u, v = U[2 * i], U[2 * i + 1]
            uvl.data[i].uv = (u * rep[0], (1 - v if flip else v) * rep[1])
    if C:
        ca = me.color_attributes.new('Color', 'FLOAT_COLOR', 'CORNER')
        for i in range(n):
            ca.data[i].color = (C[3 * i], C[3 * i + 1], C[3 * i + 2], 1)
    for p in me.polygons:
        p.use_smooth = True
    if N:  # las normales de la web (bordes duros y suaves como se ven en la página)
        me.normals_split_custom_set([Vector(conv(N[3 * i], N[3 * i + 1], N[3 * i + 2])).normalized() for i in range(n)])
    me.materials.append(material(m, k))
    ob = bpy.data.objects.new(m['name'], me)
    bpy.context.scene.collection.objects.link(ob)
    objs.setdefault(m['name'], []).append(ob)

# una pieza por nombre (arma, tolva, manguera, garrafa...)
piezas = []
for nombre, lista in objs.items():
    bpy.ops.object.select_all(action='DESELECT')
    for o in lista:
        o.select_set(True)
    bpy.context.view_layer.objects.active = lista[0]
    if len(lista) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = ob.data.name = NOMBRES.get(nombre, nombre)
    piezas.append((nombre, ob))
    print('INFO pieza', ob.name, sum(len(p.vertices) - 2 for p in ob.data.polygons), 'triángulos')


def exportar(archivo, con_manos):
    bpy.ops.object.select_all(action='DESELECT')
    for nombre, ob in piezas:
        ob.select_set(con_manos or not nombre.startswith('mano'))
    path = os.path.join(OUT, archivo)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_yup=True,
                              export_image_format='AUTO', export_animations=False, export_copyright=CREDITOS)
    print('INFO exportado', path, os.path.getsize(path))


exportar('marcadora_vikingo.glb', False)
exportar('marcadora_vikingo_con_manos.glb', True)

if VISTA:  # prueba: se vuelve a abrir cada .glb en una escena vacía y se dibuja desde la izquierda
  for archivo in ('marcadora_vikingo.glb', 'marcadora_vikingo_con_manos.glb'):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=os.path.join(OUT, archivo))
    piezas = [(o.name, o) for o in bpy.context.scene.objects if o.type == 'MESH']
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_EEVEE'
    sc.render.resolution_x, sc.render.resolution_y = 1400, 800
    sc.render.film_transparent = False
    w = bpy.data.worlds.new('w')
    sc.world = w
    w.use_nodes = True
    w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.55, 0.6, 0.66, 1)
    w.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.9
    sol = bpy.data.objects.new('sol', bpy.data.lights.new('sol', 'SUN'))
    sc.collection.objects.link(sol)
    sol.rotation_euler = (math.radians(50), math.radians(-20), math.radians(-30))
    sol.data.energy = 3
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.lens = 50
    cam.data.clip_start = 0.01
    # centro de la marcadora y cámara desde el costado izquierdo (+X de la web)
    pts = [o.matrix_world @ v.co for n_, o in piezas if not n_.lower().startswith('mano') for v in o.data.vertices]
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    c = (lo + hi) / 2
    pos = c + Vector((1.75, 0.3, 0.2))
    if CERCA:  # de cerca, sobre el logo
        lg = [o for n_, o in piezas if n_.lower().startswith('logo')][0]
        c = sum((lg.matrix_world @ v.co for v in lg.data.vertices), Vector()) / len(lg.data.vertices)
        pos = c + Vector((0.2, 0.02, 0.03))
    f = (c - pos).normalized()
    r = f.cross(Vector((0, 0, 1))).normalized()
    u = r.cross(f)
    cam.matrix_world = Matrix.Translation(pos) @ Matrix((r, u, -f)).transposed().to_4x4()
    sc.render.filepath = os.path.join(OUT, 'vista_' + archivo.replace('.glb', '.png'))
    bpy.ops.render.render(write_still=True)
