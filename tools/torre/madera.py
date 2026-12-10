# Torre y carteles más realistas (pedido del usuario, 9/12/2026): texturas de madera y modelos para la web.
#   blender -b --factory-startup --python tools/torre/madera.py -- <carpeta de salida> [solo_texturas]
# Genera en la carpeta:
#   tronco_color.webp / tronco_normal.webp / tronco_rug.webp  tronco de pino pelado, curtido (se repite sin cortes)
#   tabla_color.webp / tabla_normal.webp                       frente del cartel: 3 tablas aserradas con clavos
#   torre.glb                                                  «tronco» (tronco irregular de 1 × 1 × 1, eje Y)
#                                                              y «cartel» (3 tablas con listones atrás)
# Todo sale de este archivo (ruido con FFT de numpy y mallas con bmesh): no usa nada descargado.
import bpy, bmesh, sys, os, math
import numpy as np

args = sys.argv[sys.argv.index('--') + 1:]
OUT = os.path.abspath(args[0])
SOLO_TEX = len(args) > 1 and args[1] == 'solo_texturas'
os.makedirs(OUT, exist_ok=True)

BOARD_RATIO = 2.56          # ancho / alto del cartel (igual que scene.js)
BOARD_H = 1 / BOARD_RATIO
GAP = 0.006                 # separación entre tablas (en anchos de cartel)
PLANK_H = (BOARD_H - 2 * GAP) / 3


# ---------------------------------------------------------------- ruido
def field(h, w, seed, fx, fy, beta=1.8, kmin=1.0):
    """Ruido que se repite sin cortes (síntesis espectral). fx/fy: frecuencia típica en cada eje
    (alta = detalle fino en ese eje). Media 0, desvío 1."""
    r = np.random.default_rng(seed)
    F = np.fft.fft2(r.standard_normal((h, w)))
    ky = np.fft.fftfreq(h)[:, None] * h
    kx = np.fft.fftfreq(w)[None, :] * w
    k = np.sqrt((kx / fx) ** 2 + (ky / fy) ** 2)
    amp = 1.0 / (1.0 + k ** 2) ** (beta / 2)
    amp[np.sqrt(kx ** 2 + ky ** 2) < kmin] = 0
    f = np.real(np.fft.ifft2(F * amp))
    return (f - f.mean()) / (f.std() + 1e-9)


def smooth(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def blur_wrap(a, r):
    """Desenfoque gaussiano que respeta la repetición (por FFT)."""
    h, w = a.shape
    ky = np.fft.fftfreq(h)[:, None]
    kx = np.fft.fftfreq(w)[None, :]
    g = np.exp(-2 * (math.pi * r) ** 2 * (kx ** 2 + ky ** 2))
    return np.real(np.fft.ifft2(np.fft.fft2(a) * g))


def normal_from_height(hgt, strength, wrap=True):
    if wrap:
        dx = (np.roll(hgt, -1, 1) - np.roll(hgt, 1, 1)) * 0.5
        dy = (np.roll(hgt, -1, 0) - np.roll(hgt, 1, 0)) * 0.5
    else:
        dx = np.gradient(hgt, axis=1)
        dy = np.gradient(hgt, axis=0)
    # filas de arriba hacia abajo: +y de la textura es hacia arriba (-fila)
    nx, ny, nz = -dx * strength, dy * strength, np.ones_like(hgt)
    l = np.sqrt(nx * nx + ny * ny + nz * nz)
    return np.stack([nx / l * 0.5 + 0.5, ny / l * 0.5 + 0.5, nz / l * 0.5 + 0.5], -1)


def save(name, rgb, quality=88, data=False):
    """rgb: alto × ancho × 3 (o alto × ancho) en 0..1, fila 0 = arriba. Se guarda en WebP."""
    if rgb.ndim == 2:
        rgb = np.repeat(rgb[..., None], 3, -1)
    h, w, _ = rgb.shape
    img = bpy.data.images.new(name, w, h, alpha=False)
    if data:
        img.colorspace_settings.name = 'Non-Color'
    px = np.concatenate([np.clip(rgb[::-1], 0, 1), np.ones((h, w, 1))], -1).astype(np.float32)
    img.pixels.foreach_set(px.ravel())
    img.file_format = 'WEBP'
    path = os.path.join(OUT, name + '.webp')
    img.filepath_raw = path
    img.save(filepath=path, quality=quality)
    print('INFO guardado', path, w, h)


def srgb(*c):
    return np.array(c, dtype=np.float64) / 255.0


def mix(a, b, t):
    t = t[..., None] if np.ndim(t) else t
    return a * (1 - t) + b * t


# ---------------------------------------------------------------- tronco pelado
def tronco():
    """Ancho = una vuelta del tronco; alto = 2 vueltas de largo (así lo repite scene.js).
    Una distancia en el tronco ocupa en vertical la mitad de píxeles que en horizontal."""
    S = 1024
    seed = 11
    # vetas finas a lo largo (muy estiradas en vertical)
    grain = field(S, S, seed + 1, fx=260, fy=9)
    grain2 = field(S, S, seed + 2, fx=90, fy=4)
    # facetas de la cuchilla al pelar: bandas anchas a lo largo
    facets = field(S, S, seed + 3, fx=7, fy=1.6, beta=2.6)
    # manchas grandes: curtido plateado / madera más fresca y dorada
    patches = field(S, S, seed + 4, fx=4, fy=0.9, beta=2.2)
    stains = field(S, S, seed + 5, fx=10, fy=4, beta=2.0)
    # grietas: líneas finas y largas donde el ruido cruza cero, solo en algunas zonas
    cr = field(S, S, seed + 6, fx=24, fy=2.2, beta=2.2)
    crack_mask = smooth(0.2, 0.9, field(S, S, seed + 7, fx=3, fy=2, beta=2))
    crack = np.exp(-(cr / 0.05) ** 2) * crack_mask
    crack_halo = np.exp(-(cr / 0.16) ** 2) * crack_mask
    # restos de corteza interna (marrón oscuro) en los huecos de las facetas
    strips = field(S, S, seed + 8, fx=30, fy=1.2, beta=2.0)
    bark = smooth(1.5, 2.3, -facets - 0.5 * stains + 0.35 * strips) * smooth(0.6, 1.4, strips)

    # nudos: elipses (redondas en el tronco: el doble de anchas que de altas en la imagen) con anillos
    r = np.random.default_rng(seed + 9)
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float64)
    knot = np.zeros((S, S)); knot_ring = np.zeros((S, S)); knot_swirl_x = np.zeros((S, S))
    for _ in range(5):
        cx, cy = r.uniform(0, S), r.uniform(0, S)
        rad = r.uniform(16, 34)
        dx = (xx - cx + S / 2) % S - S / 2
        dy = ((yy - cy + S / 2) % S - S / 2) * 2.0  # en la imagen, la vertical está comprimida a la mitad
        d = np.sqrt(dx * dx + dy * dy) / rad
        knot = np.maximum(knot, 1 - smooth(0.7, 1.0, d))
        knot_ring = np.maximum(knot_ring, np.exp(-((d - 1.0) / 0.18) ** 2))
        # las vetas se desvían alrededor del nudo
        knot_swirl_x += np.exp(-(d / 2.6) ** 2) * np.sign(dx) * rad * 1.2
    grain_k = np.roll(grain, 0, 1)
    # desvío de vetas: se recalcula el patrón de vetas desplazado alrededor de los nudos
    ix = (xx + knot_swirl_x).astype(int) % S
    grain_k = grain[yy.astype(int), ix]

    pale = srgb(198, 182, 156)     # curtido, casi plateado
    honey = srgb(201, 152, 98)     # madera de pino pelada más fresca
    dark = srgb(122, 88, 58)
    col = mix(honey, pale, 0.25 + 0.55 * smooth(-1.2, 1.4, patches))
    col = col * (1 + 0.07 * grain_k[..., None] + 0.05 * grain2[..., None])
    col = mix(col, dark, 0.22 * smooth(0.4, 1.6, stains))
    col = col * (1 - 0.1 * smooth(-1.0, 1.4, -facets))[..., None]  # el fondo de las facetas, más oscuro
    col = mix(col, srgb(96, 64, 40), 0.75 * bark)
    col = mix(col, srgb(120, 78, 44), 0.6 * knot_ring)
    col = mix(col, srgb(84, 52, 28), 0.9 * knot)
    col = col * (1 - 0.35 * crack_halo)[..., None]
    col = mix(col, srgb(34, 24, 16), 0.9 * crack)

    hgt = 0.9 * facets + 0.12 * grain_k + 0.05 * grain2 - 2.4 * crack - 0.4 * crack_halo + 0.5 * knot - 0.25 * bark
    nrm = normal_from_height(hgt, 2.2)
    rough = 0.82 + 0.08 * smooth(-0.6, 0.9, patches) + 0.08 * crack - 0.06 * knot
    save('tronco_color', col)
    save('tronco_normal', nrm, quality=92, data=True)
    save('tronco_rug', rough[::2, ::2], quality=85, data=True)


# ---------------------------------------------------------------- tablas del cartel
def tabla():
    W, H = 1024, 400
    seed = 23
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float64)
    v = 1 - (yy + 0.5) / H           # 0 abajo … 1 arriba (como la v de la malla)
    y_board = v * BOARD_H            # en unidades de cartel
    # a qué tabla pertenece cada fila (de arriba hacia abajo: 0, 1, 2) y posición dentro de la tabla
    edges = [BOARD_H - k * (PLANK_H + GAP) for k in range(3)]
    plank = np.full((H, W), -1)
    local = np.zeros((H, W))
    for k, top in enumerate(edges):
        inside = (y_board <= top) & (y_board >= top - PLANK_H)
        plank[inside] = k
        local[inside] = ((top - y_board) / PLANK_H)[inside]
    col = np.zeros((H, W, 3)); hgt = np.zeros((H, W))
    base_cols = [srgb(180, 140, 96), srgb(158, 118, 80), srgb(188, 152, 110)]
    for k in range(3):
        m = plank == k
        g1 = field(H, W, seed + 10 * k, fx=3, fy=70)          # vetas a lo largo (horizontal)
        g2 = field(H, W, seed + 10 * k + 1, fx=12, fy=160)
        warp = field(H, W, seed + 10 * k + 2, fx=0.7, fy=2.5, beta=2.6)
        # anillos de crecimiento (dibujo en «catedral» del pino aserrado): bandas anchas, alargadas a lo largo,
        # con el borde de la madera de verano más marcado de un lado
        cx0 = 0.25 + 0.25 * k
        ring_phase = (local * 3.2 + 0.7 * warp + 2.2 * np.abs((xx / W) - cx0) ** 1.5) % 1.0
        rings = smooth(0.55, 0.88, ring_phase) * (1 - smooth(0.88, 0.97, ring_phase))
        weather = smooth(-0.5, 1.4, field(H, W, seed + 10 * k + 3, fx=4, fy=3, beta=2.2))
        c = base_cols[k] * (1 + 0.06 * g1[..., None] + 0.04 * g2[..., None])
        c = mix(c, srgb(128, 88, 54), 0.32 * rings)
        c = mix(c, srgb(168, 158, 140), 0.35 * weather)     # gris del sol
        # bordes de cada tabla más oscuros y gastados
        edge = np.maximum(smooth(0.12, 0.0, local), smooth(0.88, 1.0, local))
        ends = np.maximum(smooth(0.035, 0.0, xx / W), smooth(0.965, 1.0, xx / W))
        c = c * (1 - 0.15 * np.maximum(edge, ends))[..., None]
        col[m] = c[m]
        bevel = -0.8 * np.maximum(smooth(0.06, 0.0, local), smooth(0.94, 1.0, local)) ** 2
        hh = 0.25 * g1 + 0.08 * g2 - 0.2 * rings + bevel
        hgt[m] = hh[m]
    gap = plank < 0
    col[gap] = srgb(30, 20, 12)
    hgt[gap] = -1.5
    # clavos sobre los listones de atrás (x = ±0,3 del cartel) con chorrito de óxido hacia abajo
    for k, top in enumerate(edges):
        cy_board = top - PLANK_H / 2
        cy = (1 - cy_board / BOARD_H) * H
        for xb in (-0.3, 0.3):
            for dyn in (-0.22, 0.22):
                cx = (xb + 0.5) * W
                py = cy + dyn * PLANK_H / BOARD_H * H
                d = np.sqrt((xx - cx) ** 2 + (yy - py) ** 2)
                head = 1 - smooth(4.5, 6.0, d)
                halo = np.exp(-(d / 11) ** 2)
                drip = np.exp(-((xx - cx) / 2.6) ** 2) * smooth(0, 4, yy - py) * np.exp(-np.clip(yy - py, 0, None) / 26)
                rust = np.clip(0.45 * halo + 0.5 * drip, 0, 1)
                col = mix(col, srgb(110, 58, 28), rust * (plank >= 0))
                col = mix(col, srgb(48, 44, 42), head)
                hgt += 0.9 * head - 0.3 * halo * (1 - head)
    nrm = normal_from_height(hgt, 2.4, wrap=False)
    save('tabla_color', col, quality=90)
    save('tabla_normal', nrm, quality=92, data=True)


# ---------------------------------------------------------------- mallas
def tronco_malla():
    """Tronco de 1 de largo (eje Y, de -0,5 a 0,5) y 1 de diámetro, irregular: abultamientos, leve curva
    y la punta más fina. u = vuelta, v = largo (como CylinderGeometry)."""
    r = np.random.default_rng(5)
    M, N = 22, 16  # vueltas y tramos
    bump = r.normal(0, 1, (N + 1, M))
    for _ in range(2):  # suavizado
        bump = (bump + np.roll(bump, 1, 1) + np.roll(bump, -1, 1) + np.roll(bump, 1, 0) * 0.5 + np.roll(bump, -1, 0) * 0.5) / 4
    bump /= np.abs(bump).max()
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new('UVMap')
    rings = []
    for j in range(N + 1):
        y = j / N - 0.5
        taper = 1 - 0.05 * (j / N)
        bend = 0.012 * math.sin(math.pi * j / N)
        row = []
        for i in range(M):
            a = 2 * math.pi * i / M
            rad = 0.5 * taper * (1 + 0.035 * bump[j, i]) - 0.02
            row.append(bm.verts.new((math.sin(a) * rad + bend, y, math.cos(a) * rad)))
        rings.append(row)
    for j in range(N):
        for i in range(M):
            i2 = (i + 1) % M
            f = bm.faces.new((rings[j][i], rings[j][i2], rings[j + 1][i2], rings[j + 1][i]))
            us = (i / M, (i + 1) / M)
            for lp, (uu, vv) in zip(f.loops, ((us[0], j / N), (us[1], j / N), (us[1], (j + 1) / N), (us[0], (j + 1) / N))):
                lp[uv].uv = (uu, vv)
            f.smooth = True
    # tapas (corte de sierra): plano con un centro
    for j, sgn in ((0, -1), (N, 1)):
        ring = rings[j] if sgn > 0 else rings[j][::-1]
        cy = sum(vv.co.y for vv in ring) / M
        cx = sum(vv.co.x for vv in ring) / M
        c = bm.verts.new((cx, cy, 0))
        for i in range(M):
            a0, a1 = ring[i], ring[(i + 1) % M]
            f = bm.faces.new((c, a0, a1))
            for lp in f.loops:
                p = lp.vert.co
                lp[uv].uv = (0.5 + (p.x - cx) * 0.25, 0.5 + p.z * 0.25 * 0.5)
            f.smooth = False
    me = bpy.data.meshes.new('tronco')
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new('tronco', me)
    bpy.context.scene.collection.objects.link(ob)
    mat = bpy.data.materials.new('tronco')
    me.materials.append(mat)
    return ob


def cartel_malla():
    """Tres tablas con cantos redondeados y dos listones atrás. Frente en z = +0,025 (como la caja de antes);
    el frente de cada tabla usa la textura del cartel con u = x + 0,5 y v = y / alto + 0,5."""
    r = np.random.default_rng(9)
    T = 0.03  # espesor de tabla
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new('UVMap')
    front_faces = []

    def box(cx, cy, cz, sx, sy, sz, rot=0.0, bevel=0.0):
        res = bmesh.ops.create_cube(bm, size=1.0)
        vs = res['verts']
        for vv in vs:
            x, y, z = vv.co.x * sx, vv.co.y * sy, vv.co.z * sz
            c, s = math.cos(rot), math.sin(rot)
            vv.co = (cx + x * c - y * s, cy + x * s + y * c, cz + z)
        faces = list({f for vv in vs for f in vv.link_faces})
        if bevel > 0:
            edges = list({e for f in faces for e in f.edges})
            res2 = bmesh.ops.bevel(bm, geom=edges + vs, offset=bevel, segments=2, affect='EDGES', profile=0.5)
            faces = list(set(faces) | set(res2['faces']))
            faces = [f for f in faces if f.is_valid]
        return faces

    plank_faces = []
    for k in range(3):
        top = BOARD_H / 2 - k * (PLANK_H + GAP)
        cy = top - PLANK_H / 2
        L = 1.0 + r.uniform(-0.004, 0.01)
        plank_faces += box(r.uniform(-0.004, 0.004), cy, 0.025 - T / 2, L, PLANK_H, T, rot=r.uniform(-0.003, 0.003), bevel=0.0045)
    cleat_faces = []
    for xb in (-0.3, 0.3):
        cleat_faces += box(xb, 0, 0.025 - T - 0.01, 0.07, BOARD_H * 0.94, 0.02, bevel=0.003)
    bm.normal_update()
    for f in bm.faces:
        is_front = f.normal.z > 0.95 and f.calc_center_median().z > 0.02  # cara de adelante de las tablas
        f.material_index = 0 if is_front else 1
        f.smooth = False
        for lp in f.loops:
            p = lp.vert.co
            n = f.normal
            # el exportador glTF invierte la v (v' = 1 - v): se escribe 1 - v para que en three quede como en BoxGeometry
            if is_front or abs(n.z) > 0.7:
                lp[uv].uv = (p.x + 0.5, 0.5 - p.y / BOARD_H)
            elif abs(n.y) > 0.7:          # cantos de arriba y abajo: vetas a lo largo
                lp[uv].uv = (p.x + 0.5, 0.5 - p.z * 2)
            else:                          # puntas
                lp[uv].uv = (0.5 + p.z * 2, 0.5 - p.y / BOARD_H)
    me = bpy.data.meshes.new('cartel')
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new('cartel', me)
    bpy.context.scene.collection.objects.link(ob)
    me.materials.append(bpy.data.materials.new('frente'))
    me.materials.append(bpy.data.materials.new('madera'))
    return ob


def exportar(objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    path = os.path.join(OUT, 'torre.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_materials='EXPORT',
                              export_normals=True, export_texcoords=True, export_yup=False, export_apply=True)
    print('INFO exportado', path, os.path.getsize(path))


for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)
tronco()
tabla()
if not SOLO_TEX:
    exportar([tronco_malla(), cartel_malla()])
