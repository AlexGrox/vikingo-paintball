# Manos de primera persona sacadas del paquete «M4 - FPS Weapon Animations Pack (v.1)» de BarcodeGames
# (CC BY 4.0, https://sketchfab.com/3d-models/m4-fps-weapon-animations-pack-v1-662fc74dda2646cfb48fc610705768ef).
# Pedido del usuario (10/12/2026): usar sus manos con guante sobre nuestro rifle (rifle_m4.glb de puresaltt).
#   blender -b --factory-startup --python tools/manos/extraer_manos.py -- <paquete.glb> <rifle_m4.glb> <salida> [vistas]
# - Pone el esqueleto en la pose de arma lista (último cuadro de la acción «Draw») y congela las mallas de la mano y el guante.
# - Las lleva de los ejes del M4 del paquete a los del archivo de nuestro rifle (en metros, +X hacia la boca del
#   cañón, +Y arriba, +Z a la derecha del tirador), haciendo coincidir el gatillo y el eje del cañón.
# - Achica las texturas a 1024 y las guarda en WebP dentro de manos.glb.
import bpy, sys, os, math
from mathutils import Vector, Matrix

args = sys.argv[sys.argv.index('--') + 1:]
PACK, RIFLE, OUT = (os.path.abspath(a) for a in args[:3])
VISTAS = 'vistas' in args[3:]
ESCALA_ARMA = 1.15  # el arma se agranda en la web (RIFLE_GROW en scene.js, alrededor del gatillo); las manos no
ACCION, CUADRO = 'Draw', 239  # final de «Draw»: el arma lista (en «Fire» las manos quedan fuera de lugar)
os.makedirs(OUT, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene


def verts_mundo(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    e = ob.evaluated_get(dg)
    me = e.to_mesh()
    vs = [e.matrix_world @ v.co for v in me.vertices]
    e.to_mesh_clear()
    return vs


# ---------------------------------------------------------------- nuestro rifle: gatillo y eje del cañón
bpy.ops.import_scene.gltf(filepath=RIFLE)
R3 = Matrix.Rotation(-math.pi / 2, 4, 'X')  # ejes de Blender → three: (x, y, z) → (x, z, -y)
nuestro = []
for o in [o for o in sc.objects if o.type == 'MESH']:
    nuestro += [R3 @ v for v in verts_mundo(o)]
x_boca = max(v.x for v in nuestro)
boca = [v for v in nuestro if v.x > x_boca - 0.02]
eje_y = (min(v.y for v in boca) + max(v.y for v in boca)) / 2
eje_z = (min(v.z for v in boca) + max(v.z for v in boca)) / 2
# gatillo: la pieza dentro del guardamonte, en el plano del medio
gat = [v for v in nuestro if -0.545 < v.x < -0.495 and -0.08 < v.y < -0.047 and abs(v.z - eje_z) < 0.006]
gat_x = sum(v.x for v in gat) / len(gat)
gat_y = sum(v.y for v in gat) / len(gat)
T = Vector((gat_x, gat_y, eje_z))
print('INFO nuestro rifle: boca', round(x_boca, 3), 'eje', round(eje_y, 4), round(eje_z, 4), 'gatillo', round(gat_x, 4), round(gat_y, 4), len(gat))
rifle_objs = [o for o in sc.objects if o.type == 'MESH']
# centro de la empuñadura (pieza de plástico gris) a la altura de la palma
emp = [R3 @ v for o in rifle_objs if any(m and m.name == 'Grey_Plastic' for m in o.data.materials) for v in verts_mundo(o)]
emp = [v for v in emp if -0.115 < v.y < -0.085]
G = sum(emp, Vector()) / len(emp)
print('INFO empuñadura a la altura de la palma', [round(x, 3) for x in G])
for o in [o for o in sc.objects if o.type != 'MESH']:
    bpy.data.objects.remove(o, do_unlink=True)
for o in rifle_objs:
    mw = o.matrix_world.copy()
    o.parent = None
    o.data.transform(R3 @ mw)
    o.matrix_world = Matrix.Identity(4)
    o.name = 'rifle_' + o.name

# ---------------------------------------------------------------- paquete en la pose elegida
antes = set(sc.objects)
bpy.ops.import_scene.gltf(filepath=PACK)
pack = [o for o in sc.objects if o not in antes]
arm = [o for o in pack if o.type == 'ARMATURE'][0]
act = bpy.data.actions[ACCION]
for t in arm.animation_data.nla_tracks:  # el importador deja cada animación en una pista NLA: se apagan todas
    t.mute = True
arm.animation_data.action = act
if hasattr(arm.animation_data, 'action_slot') and len(getattr(act, 'slots', [])):
    arm.animation_data.action_slot = act.slots[0]
sc.frame_set(CUADRO)
bpy.context.view_layer.update()

main = bpy.data.objects['Main_M4_D_0']
inv = main.matrix_world.inverted()
m4 = [inv @ v for v in verts_mundo(main)]  # M4 del paquete en sus propios ejes (cm): -Y hacia la boca, +Z arriba
y_boca = min(v.y for v in m4)
bp = [v for v in m4 if v.y < y_boca + 2.0]
p_eje_z = (min(v.z for v in bp) + max(v.z for v in bp)) / 2
p_eje_x = (min(v.x for v in bp) + max(v.x for v in bp)) / 2
pg = [inv @ v for v in verts_mundo(bpy.data.objects['Trigger_M4_D_0'])]
p_gat_y = sum(v.y for v in pg) / len(pg)
# ¿hacia qué lado del arma queda la mano derecha? (define el signo del eje lateral)
der = inv @ (arm.matrix_world @ arm.pose.bones['RightForeArm_04'].head)
lado = 1 if der.x > p_eje_x else -1
print('INFO paquete: boca y', round(y_boca, 2), 'eje', round(p_eje_x, 2), round(p_eje_z, 2), 'gatillo y', round(p_gat_y, 2),
      'antebrazo derecho x', round(der.x, 2), 'lado', lado)
print('INFO gatillo-boca: paquete', round((p_gat_y - y_boca) / 100, 3), 'm; nuestro', round(x_boca - gat_x, 3), 'm')


def a_nuestro(p):
    """Del M4 del paquete (cm) al archivo de nuestro rifle (m): el gatillo y el eje del cañón coinciden."""
    return Vector((
        gat_x - (p.y - p_gat_y) * 0.01,
        eje_y + (p.z - p_eje_z) * 0.01,
        eje_z + lado * (p.x - p_eje_x) * 0.01,
    ))


# ---------------------------------------------------------------- mallas congeladas de la mano y el guante
MOVER = {}  # corrimiento de cada mano (se calcula con la piel y se repite en el guante)


def seguir_arma(ob, me):
    """El arma se agranda ESCALA_ARMA veces alrededor del gatillo: cada mano (y su brazo) se corre con la parte del arma
    que agarra (la derecha con la empuñadura, la izquierda con el guardamanos) y se aleja del eje lo que engorda el arma."""
    k = ESCALA_ARMA - 1
    nombres = {g.index: g.name for g in ob.vertex_groups}
    izq = []
    for v in ob.data.vertices:
        wl = sum(g.weight for g in v.groups if nombres.get(g.group, '').startswith('Left'))
        wr = sum(g.weight for g in v.groups if nombres.get(g.group, '').startswith('Right'))
        izq.append(wl > wr)
    for es_izq in (True, False):
        vs = [me.vertices[i] for i, l in enumerate(izq) if l == es_izq]
        if not vs:
            continue
        if es_izq in MOVER:  # el guante se corre igual que la mano (si no, se separarían)
            for v in vs:
                v.co += MOVER[es_izq]
            continue
        # la parte de la mano que toca el arma: lo que está a menos de 9 cm del gatillo (derecha) o del guardamanos
        if es_izq:
            cerca = [v.co for v in vs if abs(v.co.y - eje_y) < 0.07 and -0.40 < v.co.x < -0.20]
            c = sum(cerca, Vector()) / len(cerca)
            ancla = Vector((c.x, eje_y, eje_z))  # punto del eje del guardamanos frente a la mano
            radio = 0.033
        else:
            cerca = [v.co for v in vs if (v.co - G).length < 0.07]
            c = sum(cerca, Vector()) / len(cerca)
            ancla = G
            radio = 0.02
        fuera = c - ancla
        fuera.x = 0 if es_izq else fuera.x
        fuera = fuera.normalized() if fuera.length > 1e-6 else Vector()
        mover = (ancla - T) * k + fuera * radio * k
        MOVER[es_izq] = mover
        for v in vs:
            v.co += mover
        print('INFO', 'izquierda' if es_izq else 'derecha', ob.name, 'se corre', [round(x, 4) for x in mover])


def congelar(nombre, nuevo):
    ob = bpy.data.objects[nombre]
    dg = bpy.context.evaluated_depsgraph_get()
    e = ob.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(e, preserve_all_data_layers=True, depsgraph=dg)
    M = e.matrix_world
    for v in me.vertices:
        v.co = a_nuestro(inv @ (M @ v.co))
    if lado > 0:  # con +X del paquete a la derecha el cambio de ejes espeja: se dan vuelta las caras
        me.flip_normals()
    if ESCALA_ARMA != 1 and nombre in ('Object_7', 'Object_8'):
        seguir_arma(ob, me)
    me.update()
    o = bpy.data.objects.new(nuevo, me)
    sc.collection.objects.link(o)
    return o


print('INFO acción', arm.animation_data.action.name, getattr(arm.animation_data, 'action_slot', None),
      'pistas NLA', [(t.name, [st.action.name for st in t.strips]) for t in arm.animation_data.nla_tracks])
if 'debug' in args[3:]:  # el M4 del paquete pasado a nuestros ejes, para ver si coincide con nuestro rifle
    m4c = congelar('Main_M4_D_0', 'm4_paquete')
    rojo = bpy.data.materials.new('rojo'); rojo.diffuse_color = (0.8, 0.1, 0.1, 1)
    m4c.data.materials.clear(); m4c.data.materials.append(rojo)
mano = congelar('Object_7', 'mano')
guante = congelar('Object_8', 'guante')


def alargar(ob, tramos=((0.06, 1.04), (0.14, 1.10), (0.24, 1.16), (0.36, 1.20), (0.52, 1.23), (0.70, 1.25)),
            paso=0.025, pliegue=0.09):
    """El brazo del paquete termina cortado antes del codo y el corte se veía al apuntar hacia abajo: cada borde abierto
    grande (el corte de cada antebrazo) se prolonga con anillos (cada `paso` m) que se van ensanchando un poco hacia el
    codo. tramos: (distancia desde el corte en m, escala del anillo).
    Textura: si los anillos repetían la del borde, la piel se veía estirada en rayas. Ahora cada punto nuevo toma la piel
    del antebrazo real como en un espejo (a d cm del corte hacia afuera, la de d cm hacia la muñeca), yendo y viniendo
    cada `pliegue` m para no llegar a la mano. Cada cara se pinta desde un solo triángulo del brazo original (así nunca
    cruza una costura de la textura)."""
    import bmesh
    from mathutils.bvhtree import BVHTree
    from mathutils.geometry import barycentric_transform
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    uvl = bm.loops.layers.uv.active
    # el glTF separa los vértices en las costuras de la textura: se unen para que solo queden abiertos los cortes reales
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-5)
    bm.faces.ensure_lookup_table()
    caras = list(bm.faces)  # el brazo original (los índices del árbol son de esta lista)
    arbol = BVHTree.FromBMesh(bm)
    escalas = [(0.0, 1.0)] + list(tramos)

    def escala(x):
        for (d0, k0), (d1, k1) in zip(escalas, escalas[1:]):
            if x <= d1:
                return k0 + (k1 - k0) * (x - d0) / (d1 - d0)
        return escalas[-1][1]

    def ida_y_vuelta(x):
        x %= 2 * pliegue
        return x if x <= pliegue else 2 * pliegue - x

    distancias = [paso * i for i in range(1, int(round(escalas[-1][0] / paso)) + 1)]

    def uv_en(p, desde=None):
        """Coordenada de textura del brazo original en p (con desde: usando el triángulo más cercano a ese otro punto,
        extendido sobre su plano)."""
        _, _, idx, _ = arbol.find_nearest(desde if desde is not None else p)
        tri = caras[idx].loops
        co = [l.vert.co for l in tri]
        uv = [Vector((l[uvl].uv.x, l[uvl].uv.y, 0)) for l in tri]
        q = barycentric_transform(p if desde is not None else arbol.find_nearest(p)[0], co[0], co[1], co[2], uv[0], uv[1], uv[2])
        return Vector((q.x, q.y))
    libres = {e for e in bm.edges if e.is_boundary}
    lazos = []
    while libres:  # bordes abiertos agrupados en lazos
        e = libres.pop()
        lazo, pila = {e}, [e]
        while pila:
            x = pila.pop()
            for v in x.verts:
                for y in v.link_edges:
                    if y in libres:
                        libres.discard(y); lazo.add(y); pila.append(y)
        lazos.append(lazo)
    for lazo in lazos:
        vs = list({v for e in lazo for v in e.verts})
        largo = sum(e.calc_length() for e in lazo)
        c = sum((v.co for v in vs), Vector()) / len(vs)
        print('INFO borde abierto', round(largo, 3), 'm en', [round(x, 3) for x in c])
        # solo el corte de cada antebrazo: lejos de las manos (los otros bordes quedan bajo el guante)
        if largo < 0.15 or (c - Vector((gat_x, eje_y, eje_z))).length < 0.3:
            continue
        # hacia dónde sigue el brazo: desde la piel cercana hacia el centro del corte
        cerca = [v.co for v in bm.verts if (v.co - c).length < 0.09 and v not in vs]
        d = (c - sum(cerca, Vector()) / len(cerca)).normalized()
        # orden del lazo
        orden = [vs[0]]
        while len(orden) < len(vs):
            ult = orden[-1]
            sig = [e.other_vert(ult) for e in ult.link_edges if e in lazo and e.other_vert(ult) not in orden]
            if not sig:
                break
            orden.append(sig[0])
        n = len(orden)
        base = [v.co.copy() for v in orden]
        # de cada vértice (nuevo o del borde): su punto espejo sobre el antebrazo original
        espejo = {v: base[i] for i, v in enumerate(orden)}
        prev = orden
        for dist in distancias:
            k = escala(dist)
            nuevo = [bm.verts.new(c + d * dist + (base[i] - c) * k) for i in range(n)]
            s = ida_y_vuelta(dist)
            for i in range(n):
                espejo[nuevo[i]] = base[i] - d * s
            for i in range(n):
                f = bm.faces.new((prev[i], prev[(i + 1) % n], nuevo[(i + 1) % n], nuevo[i]))
                f.smooth = True  # sombreado suave (si no, el tramo nuevo se ve en cuadraditos)
                f.material_index = caras[0].material_index
                pts = [espejo[l.vert] for l in f.loops]
                # cada esquina toma la piel del punto espejo (continuo entre caras vecinas)
                uvs = [uv_en(p) for p in pts]
                if max((a - b).length for a in uvs for b in uvs) > 0.05:
                    # la cara cae sobre una costura de la textura: se pinta entera desde un solo triángulo
                    uvs = [uv_en(p, sum(pts, Vector()) / 4) for p in pts]
                for l, q in zip(f.loops, uvs):
                    l[uvl].uv = q
            prev = nuevo
        bm.faces.new(prev[::-1])
        print('INFO brazo alargado: corte de', round(largo, 3), 'm en', [round(x, 3) for x in c], 'hacia', [round(x, 2) for x in d])
    bm.normal_update()
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()


alargar(mano)
for o in pack:
    bpy.data.objects.remove(o, do_unlink=True)

# materiales simples para la web: color + mapa de normales (a 1024) y una rugosidad fija. Se descartan los mapas de
# «specular» del original (three no los necesita y uno de ellos, de un solo canal, no se puede guardar en WebP)
RUGOSIDAD = {'Hand_D': 0.55, 'Glove_D': 0.82}
for o in (mano, guante):
    for i, m in enumerate(o.data.materials):
        imgs = {(nd.label or nd.name): nd.image for nd in m.node_tree.nodes if nd.type == 'TEX_IMAGE' and nd.image}
        # el color del brazo es la textura multiplicada por un gris (nodo «Mix» en «Multiply»): se conserva ese factor
        tono = None
        for nd in m.node_tree.nodes:
            if nd.type == 'MIX' and nd.blend_type == 'MULTIPLY':
                tono = tuple(nd.inputs['B'].default_value) if not nd.inputs['B'].is_linked else None
        nm = bpy.data.materials.new('piel' if m.name == 'Hand_D' else 'guante')
        nt = nm.node_tree
        bsdf = nt.nodes['Principled BSDF']
        bsdf.inputs['Roughness'].default_value = RUGOSIDAD.get(m.name, 0.7)
        bsdf.inputs['Metallic'].default_value = 0.0
        for clave, conectar in (('DIFFUSE', 'color'), ('NORMAL MAP', 'normal')):
            img = imgs.get(clave)
            if not img:
                continue
            if img.size[0] > 1024:
                img.scale(1024, 1024)
            tx = nt.nodes.new('ShaderNodeTexImage')
            tx.image = img
            if conectar == 'color' and tono:
                mix = nt.nodes.new('ShaderNodeMix')
                mix.data_type = 'RGBA'
                mix.blend_type = 'MULTIPLY'
                mix.inputs['Factor'].default_value = 1.0
                mix.inputs['B'].default_value = tono
                nt.links.new(tx.outputs['Color'], mix.inputs['A'])
                nt.links.new(mix.outputs['Result'], bsdf.inputs['Base Color'])
            elif conectar == 'color':
                nt.links.new(tx.outputs['Color'], bsdf.inputs['Base Color'])
            else:
                img.colorspace_settings.name = 'Non-Color'
                nmap = nt.nodes.new('ShaderNodeNormalMap')
                nt.links.new(tx.outputs['Color'], nmap.inputs['Color'])
                nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])
        o.data.materials[i] = nm
        print('INFO material', m.name, '→', nm.name, sorted(imgs), 'tono', tono)

bpy.ops.object.select_all(action='DESELECT')
for o in (mano, guante):
    o.select_set(True)
bpy.context.view_layer.objects.active = mano
path = os.path.join(OUT, 'manos.glb')
bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_yup=False, export_apply=True,
                          export_image_format='WEBP', export_image_quality=82, export_animations=False, export_skins=False,
                          export_morph=False)
print('INFO exportado', path, os.path.getsize(path))


# ---------------------------------------------------------------- vistas de prueba
def mirar(cam, pos, objetivo, up=Vector((0, 1, 0))):
    f = (Vector(objetivo) - Vector(pos)).normalized()
    r = f.cross(up).normalized()
    u = r.cross(f)
    cam.matrix_world = Matrix.Translation(pos) @ Matrix((r, u, -f)).transposed().to_4x4()


if VISTAS:
    sc.render.engine = 'BLENDER_EEVEE'
    sc.render.resolution_x, sc.render.resolution_y = 1000, 640
    w = bpy.data.worlds.new('w')
    sc.world = w
    w.color = (0.35, 0.36, 0.4)
    sol = bpy.data.objects.new('sol', bpy.data.lights.new('sol', 'SUN'))
    sc.collection.objects.link(sol)
    mirar(sol, Vector((-0.5, 2, -1)), Vector((0, 0, 0)))
    sol.data.energy = 3.5
    gris = bpy.data.materials.new('arma')
    gris.diffuse_color = (0.05, 0.05, 0.055, 1)
    for o in rifle_objs:
        o.data.materials.clear()
        o.data.materials.append(gris)
        o.data.transform(Matrix.Translation(T) @ Matrix.Scale(ESCALA_ARMA, 4) @ Matrix.Translation(-T))
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.lens_unit = 'FOV'
    cam.data.angle = math.radians(50)
    cam.data.clip_start = 0.01
    for nombre, pos, obj in (
        ('juego', (-1.30, 0.24, -0.34), (-0.42, -0.04, 0.02)),
        ('izq', (-0.45, -0.02, -0.85), (-0.45, -0.04, 0.0)),
        ('der', (-0.45, -0.02, 0.85), (-0.45, -0.04, 0.0)),
        ('abajo', (-0.5, -0.7, -0.25), (-0.45, -0.04, 0.0)),
    ):
        mirar(cam, Vector(pos), Vector(obj))
        sc.render.filepath = os.path.join(OUT, 'vista_' + nombre + '.png')
        bpy.ops.render.render(write_still=True)
