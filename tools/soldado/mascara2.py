# Máscara de paintball estilo clásico (visera arriba, visor grande con marco y perillas, puente de nariz,
# cachetes y boca con rejillas, orejeras) + gorro negro. Sin casco.
# Se mide la cara con rayos desde el eje de la cabeza; las formas grandes van en la malla y las ranuras
# y bordes finos en una textura de relieve (mapa de normales) para que pese poco.
import bpy, bmesh, math, sys
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

argv = sys.argv[sys.argv.index('--') + 1:]
out_blend, texdir = argv[0], argv[1]

def by_mat(name):
    return next(o for o in bpy.data.objects if o.type == 'MESH' and o.data.materials and o.data.materials[0].name == name)

body = by_mat('Body')
for n in ('Eyewear', 'material'):  # fuera antiparras y casco (con auriculares y micrófono)
    bpy.data.objects.remove(by_mat(n), do_unlink=True)
dg = bpy.context.evaluated_depsgraph_get()
bm = bmesh.new(); bm.from_object(body, dg); bm.transform(body.matrix_world)
tree = BVHTree.FromBMesh(bm)

CX, CY = 0.0, -2.0                       # eje vertical de la cabeza
T0, T1, Z0, Z1 = -106.0, 106.0, 151.5, 175.0   # zona de la máscara: ángulo (°, 0 = frente) y altura (cm)

# ---------- 1) cara medida con rayos (grilla gruesa) ----------
def face_radius(ths, zs):
    R = np.full((len(zs), len(ths)), np.nan)
    for i, z in enumerate(zs):
        for j, t in enumerate(np.radians(ths)):
            d = Vector((math.sin(t), -math.cos(t), 0))
            hit = tree.ray_cast(Vector((CX, CY, z)) + d * 40, -d, 60)
            if hit[0] is not None:
                R[i, j] = Vector((hit[0].x - CX, hit[0].y - CY, 0)).length
    for j in range(R.shape[1]):  # huecos (debajo del mentón, arriba de la frente): fila válida más cercana
        col = R[:, j]; ok = np.where(~np.isnan(col))[0]
        if len(ok): col[np.isnan(col)] = np.interp(np.where(np.isnan(col))[0], ok, col[ok])
    return np.nan_to_num(R, nan=np.nanmean(R))

def shift_max(a, k):
    p = np.pad(a, k, mode='edge'); out = np.full_like(a, -1e9)
    for di in range(2 * k + 1):
        for dj in range(2 * k + 1): out = np.maximum(out, p[di:di + a.shape[0], dj:dj + a.shape[1]])
    return out

def blur(a, k):
    if k <= 0: return a
    p = np.pad(a, k, mode='edge'); out = np.zeros_like(a); w = 0
    for di in range(2 * k + 1):
        for dj in range(2 * k + 1):
            g = math.exp(-((di - k) ** 2 + (dj - k) ** 2) / (k * k)); out += g * p[di:di + a.shape[0], dj:dj + a.shape[1]]; w += g
    return out / w

CT = np.arange(T0, T1 + 0.01, 4.0); CZ = np.arange(Z0, Z1 + 0.01, 0.5)
R = face_radius(CT, CZ)
BASE = blur(shift_max(R, 3), 4)
BASE = np.maximum(BASE, R + 0.8) + 2.0   # cáscara suave a 2 cm de la cara
BASE = blur(BASE, 2)

def base_at(t, z):  # interpolación bilineal de la cáscara
    x = np.clip((np.asarray(t) - T0) / 4.0, 0, len(CT) - 1.001); y = np.clip((np.asarray(z) - Z0) / 0.5, 0, len(CZ) - 1.001)
    x0 = np.floor(x).astype(int); y0 = np.floor(y).astype(int); fx = x - x0; fy = y - y0
    return (BASE[y0, x0] * (1 - fx) * (1 - fy) + BASE[y0, x0 + 1] * fx * (1 - fy) + BASE[y0 + 1, x0] * (1 - fx) * fy + BASE[y0 + 1, x0 + 1] * fx * fy)

# ---------- 2) diseño en una grilla fina (ángulo x altura) ----------
W, H = 1024, 512
TT, ZZ = np.meshgrid(np.linspace(T0, T1, W), np.linspace(Z0, Z1, H))
CM_T = 11.0 * math.radians((T1 - T0) / (W - 1))   # cm por píxel a lo ancho (radio ~11 cm)
CM_Z = (Z1 - Z0) / (H - 1)
LZC, LHZ, LHT = 168.3, 4.9, 74.0                   # visor: centro, media altura (cm), medio ancho (°)
def lens_inside(t, z):
    f = (np.abs(t) / LHT) ** 4 + (np.abs(z - LZC) / LHZ) ** 4
    notch = z > LZC - LHZ + 2.4 * np.exp(-(t / 12.0) ** 2)     # puente de nariz: el visor sube en el centro
    return (f < 1) & notch
LENS = lens_inside(TT, ZZ)
# distancia al visor (cm) por dilatación sucesiva
dist = np.where(LENS, 0.0, 9.0); cur = LENS.copy()
for k in range(1, 60):
    nb = cur.copy()
    nb[1:, :] |= cur[:-1, :]; nb[:-1, :] |= cur[1:, :]; nb[:, 1:] |= cur[:, :-1]; nb[:, :-1] |= cur[:, 1:]
    new = nb & ~cur; dist[new] = k * 0.5 * (CM_T + CM_Z); cur = nb
g = lambda x, s: np.exp(-(x / s) ** 2)
shape = np.zeros_like(TT)
shape += np.where(LENS, -0.1, 0.75 * g(dist - 0.45, 0.55))                          # marco levantado alrededor del visor
lens_bottom = LZC - LHZ + 2.4 * np.exp(-(TT / 12.0) ** 2)
shape += 0.55 * g(TT, 8.0) * ((ZZ > 156.5) & (ZZ < lens_bottom)) * np.clip((ZZ - 156.5) / 1.5, 0, 1)   # puente de nariz
for s in (-1, 1):
    shape += 1.1 * g(TT - s * 36, 15.0) * g(ZZ - 158.3, 3.3)                         # cachetes abultados
shape += 2.1 * g(TT, 19.0) * np.clip((160.5 - ZZ) / 5.0, 0, 1)                       # boca en punta hacia adelante
shape += 0.45 * np.clip((np.abs(TT) - 84) / 6, 0, 1) * g(ZZ - 164.5, 5.0)            # orejeras
# ranuras (solo en la textura de relieve)
groove = np.zeros_like(TT)
frac = lambda x: x - np.floor(x)
at = np.abs(TT)
cheek = (at > 22) & (at < 50) & (ZZ > 155.6) & (ZZ < 161.4) & ~LENS
groove += cheek * (frac((at - 22) / 3.4) < 0.4)
mouth = (at < 11.5) & (ZZ > 153.8) & (ZZ < 159.0)
groove += mouth * (frac((TT + 11.5) / 2.5) < 0.45)
ear = (at > 86) & (at < 101) & (ZZ > 159.5) & (ZZ < 168.5)
groove += ear * (frac((ZZ - 159.5) / 1.3) < 0.45)
groove = np.clip(groove, 0, 1)
detail = shape - blur(shape[::4, ::4], 2).repeat(4, 0).repeat(4, 1)[:H, :W] - 0.35 * blur(groove, 1)
# mapa de normales (espacio tangente: u = ángulo, v = altura)
dhdu = np.gradient(detail, axis=1) / CM_T; dhdv = np.gradient(detail, axis=0) / CM_Z
nrm = np.stack([-dhdu, -dhdv, np.ones_like(detail)], -1); nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)
col = np.full(TT.shape + (3,), 0.010); col *= (1 - 0.7 * groove)[..., None]       # plástico negro, ranuras más oscuras
def save_img(name, arr, noncolor):
    img = bpy.data.images.new(name, W, H, alpha=False)
    rgba = np.concatenate([arr, np.ones(arr.shape[:2] + (1,))], -1).astype(np.float32)
    img.pixels.foreach_set(rgba.ravel())
    img.filepath_raw = f'{texdir}/{name}.png'; img.file_format = 'PNG'; img.save()
    if noncolor: img.colorspace_settings.name = 'Non-Color'
    return img
img_n = save_img('mascara_normal', nrm * 0.5 + 0.5, True)
img_c = save_img('mascara_color', col ** (1 / 2.2), False)

def shape_at(t, z):
    x = np.clip((np.asarray(t) - T0) / (T1 - T0) * (W - 1), 0, W - 1).astype(int)
    y = np.clip((np.asarray(z) - Z0) / (Z1 - Z0) * (H - 1), 0, H - 1).astype(int)
    return shape[y, x]

# ---------- 3) malla de la máscara ----------
MT = np.arange(T0, T1 + 0.01, 3.5); MZ = np.arange(Z0, Z1 + 0.01, 0.6)
def zfix(z, t):  # borde de abajo en curva (más alto a los costados)
    zb = Z0 + 1.1 + 4.5 * min(1.0, abs(t) / 70.0) ** 2
    return zb + (z - Z0) * (Z1 - zb) / (Z1 - Z0)
def tfix(t, z):  # costados con borde redondeado: el ancho se achica arriba y abajo
    u = min(1.0, abs(z - 163.5) / 11.5)
    return t * (106.0 - 20.0 * u ** 2) / 106.0
def surf(t, z, extra=0.0):
    r = base_at(t, z) + shape_at(t, z) + extra; a = math.radians(t)
    return Vector((CX + r * math.sin(a), CY - r * math.cos(a), z))
mesh = bpy.data.meshes.new('mascara'); bmm = bmesh.new()
uv = bmm.loops.layers.uv.new('UVMap')
grid = [[None] * len(MT) for _ in MZ]
for i, z in enumerate(MZ):
    for j, t in enumerate(MT):
        zz = zfix(z, t); tt = tfix(t, zz); grid[i][j] = (bmm.verts.new(surf(tt, zz)), ((tt - T0) / (T1 - T0), (zz - Z0) / (Z1 - Z0)), tt, zz)
for i in range(len(MZ) - 1):
    for j in range(len(MT) - 1):
        q = [grid[i][j], grid[i][j + 1], grid[i + 1][j + 1], grid[i + 1][j]]
        f = bmm.faces.new([e[0] for e in q]); f.smooth = True
        # detrás del visor: interior oscuro (el visor ahumado va por delante)
        f.material_index = 1 if sum(lens_inside(np.array(e[2]), np.array(e[3])) for e in q) >= 3 else 0
        for loop, e in zip(f.loops, q): loop[uv].uv = e[1]
PLAIN = (0.5, 0.97)  # zona lisa de la textura (frente) para las piezas sin dibujo
def add_part(verts_fn):
    return verts_fn
# visera de arriba: sale del borde superior hacia adelante y un poco hacia arriba
BT = np.arange(-78, 78.01, 6.0)
rows = []
for k, (out, up) in enumerate([(-0.4, -0.6), (1.6, 0.4), (3.4, 1.1), (4.3, 1.3)]):
    row = []
    for t in BT:
        reach = out * (0.35 + 0.65 * math.cos(math.radians(t) * 1.1) ** 2)
        p = surf(t, LZC + LHZ + 0.9); a = math.radians(t)
        p += Vector((math.sin(a), -math.cos(a), 0)) * reach + Vector((0, 0, up * (0.5 + 0.5 * math.cos(math.radians(t)))))
        row.append(bmm.verts.new(p))
    rows.append(row)
for k in range(len(rows) - 1):
    for j in range(len(BT) - 1):
        f = bmm.faces.new((rows[k][j], rows[k][j + 1], rows[k + 1][j + 1], rows[k + 1][j])); f.smooth = True
        for loop in f.loops: loop[uv].uv = PLAIN
# perillas del visor a los costados
for s in (-1, 1):
    t = s * 79.0; c = surf(t, LZC, 0.15); a = math.radians(t); n = Vector((math.sin(a), -math.cos(a), 0))
    side_a = Vector((math.cos(a), math.sin(a), 0)); upv = Vector((0, 0, 1))
    ring0, ring1 = [], []
    for k in range(14):
        ang = 2 * math.pi * k / 14
        off = (side_a * math.cos(ang) + upv * math.sin(ang)) * 1.35
        ring0.append(bmm.verts.new(c + off)); ring1.append(bmm.verts.new(c + off * 0.92 + n * 0.9))
    for k in range(14):
        f = bmm.faces.new((ring0[k], ring0[(k + 1) % 14], ring1[(k + 1) % 14], ring1[k])); f.smooth = True
        for loop in f.loops: loop[uv].uv = PLAIN
    f = bmm.faces.new(ring1 if s > 0 else list(reversed(ring1)))
    for loop in f.loops: loop[uv].uv = PLAIN
bmm.normal_update()
bmm.to_mesh(mesh); bmm.free()
mask = bpy.data.objects.new('Mascara', mesh); bpy.context.scene.collection.objects.link(mask)
sol = mask.modifiers.new('grosor', 'SOLIDIFY'); sol.thickness = 0.3; sol.offset = -1

# ---------- 4) visor (pieza aparte, borde suave, ahumado) ----------
lm = bpy.data.meshes.new('visor'); bl = bmesh.new()
NA, NR = 56, 6
def lens_edge(psi):  # radio del borde del visor en la dirección psi (en el plano ángulo/altura, normalizado)
    lo, hi = 0.0, 1.2
    for _ in range(30):
        mid = (lo + hi) / 2
        t = mid * LHT * math.cos(psi); z = LZC + mid * LHZ * math.sin(psi)
        if lens_inside(np.array(t), np.array(z)): lo = mid
        else: hi = mid
    return lo
center = bl.verts.new(surf(0, LZC, 0.25))
rings = []
edges = [lens_edge(2 * math.pi * k / NA) * (1.03 - 0.10 * math.cos(2 * math.pi * k / NA) ** 8) for k in range(NA)]   # se mete un poco bajo el marco
for r in range(1, NR + 1):
    s = r / NR; ring = []
    for k in range(NA):
        psi = 2 * math.pi * k / NA; e = edges[k] * s
        t = e * LHT * math.cos(psi); z = LZC + e * LHZ * math.sin(psi)
        ring.append(bl.verts.new(surf(t, z, 0.25 + 0.3 * s ** 6)))
    rings.append(ring)
for k in range(NA):
    bl.faces.new((center, rings[0][(k + 1) % NA], rings[0][k]) if False else (center, rings[0][k], rings[0][(k + 1) % NA]))
for r in range(NR - 1):
    for k in range(NA):
        bl.faces.new((rings[r][k], rings[r + 1][k], rings[r + 1][(k + 1) % NA], rings[r][(k + 1) % NA]))
bl.normal_update(); bl.faces.ensure_lookup_table()
# orientar hacia afuera (normal del centro hacia -Y)
if bl.faces[0].normal.y > 0:
    for f in bl.faces: f.normal_flip()
for f in bl.faces: f.smooth = True
bl.to_mesh(lm); bl.free()
lens = bpy.data.objects.new('Visor', lm); bpy.context.scene.collection.objects.link(lens)

# ---------- 5) gorro negro y correa ----------
C = Vector((0.0, -1.5, 163.5))
# el cráneo del modelo está abierto arriba (lo tapaba el casco): cúpula elipsoidal con las medidas de la cabeza
EA, EB, EC = 9.6, 11.2, 11.6
GROW = float(argv[2]) if len(argv) > 2 else 1.0     # tamaño general del gorro
ZUP = float(argv[3]) if len(argv) > 3 else 1.0      # cuánto más alto (solo hacia arriba)
PZ = 2.6                                            # arriba más lleno (menos ovalado)
def ell2(d):  # forma final: igual de ancha, más alta y con la parte de arriba redondeada-llena
    hn = math.sqrt((d.x / EA) ** 2 + (d.y / EB) ** 2)
    if d.z <= 0: return 1.0 / math.sqrt(hn * hn + (d.z / EC) ** 2)
    return 1.0 / (hn ** PZ + (d.z / (EC * ZUP)) ** PZ) ** (1.0 / PZ)
def ell(d):
    return 1.0 / math.sqrt((d.x / EA) ** 2 + (d.y / EB) ** 2 + (d.z / EC) ** 2)
AL = np.arange(0, 360, 6.0); PH = np.arange(-45, 90.1, 3.75)   # baja hasta el cuello por los costados y atrás (tapa orejas y nuca)
gm = bpy.data.meshes.new('gorro'); bg = bmesh.new(); top = None
cap = []
def dirv(al, phi):
    a, p = math.radians(al), math.radians(phi)
    return Vector((math.cos(p) * math.sin(a), -math.cos(p) * math.cos(a), math.sin(p)))
RC = np.zeros((len(PH), len(AL)))
for i, phi in enumerate(PH):
    for j, al in enumerate(AL):
        d = dirv(al, phi); hit = tree.ray_cast(C + d * 40, -d, 60)
        RC[i, j] = max((hit[0] - C).length + 0.6 if hit[0] is not None else 0.0, ell(d))
# forma lisa: elipsoide escalado para tapar la cabeza (se ignoran los picos sueltos del pelo)
EL = np.array([[ell(dirv(al, phi)) for al in AL] for phi in PH])
k = np.percentile((RC / EL)[PH >= -15], 90) * GROW   # GROW: cabeza más grande (pedido del usuario)
print('INFO gorro escala', round(float(k), 3), 'max', round(float((RC / EL).max()), 3))
RH = RC.copy(); RC = np.array([[ell2(dirv(al, phi)) for al in AL] for phi in PH]) * k
# abajo el gorro se cierra sobre la nuca (como tela), no termina en un borde recto
for i, phi in enumerate(PH):
    tt = min(1.0, max(0.0, (phi + 15.0) / 22.0)); tt = tt * tt * (3 - 2 * tt)
    RC[i] = np.maximum(RH[i], RC[i] * tt + np.minimum(RH[i], RC[i]) * (1 - tt))
# pelos sueltos que asoman por el gorro: se meten adentro
mw = body.matrix_world; mi = mw.inverted(); moved = 0
for v in body.data.vertices:
    p = mw @ v.co; d = p - C
    if p.z < 158 or d.length < 1e-3 or p.y < C.y - 6: continue
    lim = ell2(d.normalized()) * k - 0.5
    if d.length > lim:
        v.co = mi @ (C + d.normalized() * lim); moved += 1
print('INFO vertices de pelo metidos', moved)
def cap_r(al, zc):  # radio del gorro a esa altura (para apoyar la correa encima)
    phi = math.degrees(math.asin(max(-1, min(1, (zc - C.z) / 10.5))))
    i = np.interp(phi, PH, np.arange(len(PH))); j = (al % 360) / 6.0
    i0, j0 = int(i), int(j) % len(AL); fi, fj = i - int(i), j - int(j); j1 = (j0 + 1) % len(AL)
    return (RC[i0, j0] * (1 - fi) * (1 - fj) + RC[i0 + 1, j0] * fi * (1 - fj) + RC[i0, j1] * (1 - fi) * fj + RC[i0 + 1, j1] * fi * fj) * math.cos(math.radians(phi))
def under_mask(p):  # adelante el gorro queda por dentro de la máscara (no la atraviesa)
    x, y = p.x - CX, p.y - CY; rh = math.hypot(x, y)
    if rh < 1e-3: return p
    th = math.degrees(math.atan2(x, -y)); z = min(max(p.z, Z0), Z1)
    tmax = 106.0 - 20.0 * min(1.0, abs(z - 163.5) / 11.5) ** 2
    w = min(1.0, max(0.0, (tmax - abs(th)) / 10.0))
    if w <= 0: return p
    lim = float(base_at(th, z)) + float(shape_at(th, z)) - 0.6
    if rh <= lim: return p
    rn = w * lim + (1 - w) * rh
    return Vector((CX + x / rh * rn, CY + y / rh * rn, p.z))
for i, phi in enumerate(PH):
    cap.append([bg.verts.new(under_mask(C + dirv(al, phi) * RC[i, j])) if phi < 89 else None for j, al in enumerate(AL)])
top = bg.verts.new(C + Vector((0, 0, 1)) * ell(Vector((0, 0, 1))))
for i in range(len(PH) - 1):
    for j in range(len(AL)):
        a, b = cap[i][j], cap[i][(j + 1) % len(AL)]
        al = AL[j]; front = (al < 60 or al > 300)   # el resto lo tapa el gorro (por dentro de la máscara)
        if front and PH[i] < 8: continue       # la cara queda libre (ahí va la máscara)
        if cap[i + 1][j] is None:
            bg.faces.new((a, b, top))
        else:
            bg.faces.new((a, b, cap[i + 1][(j + 1) % len(AL)], cap[i + 1][j]))
bg.normal_update()
for f in bg.faces:
    if (f.calc_center_median() - C).dot(f.normal) < 0: f.normal_flip()
    f.smooth = True
# correa de la máscara: por detrás de la cabeza, sobre el gorro
strap = []
for zc in (165.0, 168.2):
    row = []
    for al in np.arange(96, 264.1, 8.0):
        a = math.radians(al); d = Vector((math.sin(a), -math.cos(a), 0)); o = Vector((C.x, C.y, zc))
        r = cap_r(al, zc) + 0.3
        row.append(bg.verts.new(o + d * r))
    strap.append(row)
for j in range(len(strap[0]) - 1):
    f = bg.faces.new((strap[0][j], strap[0][j + 1], strap[1][j + 1], strap[1][j])); f.smooth = True
    f.material_index = 1
bg.normal_update()
bg.to_mesh(gm); bg.free()
cap_ob = bpy.data.objects.new('Gorro', gm); bpy.context.scene.collection.objects.link(cap_ob)

# ---------- 6) materiales ----------
def principled(name, color, rough, spec=0.5, alpha=1.0):
    m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = 0; b.inputs['Specular IOR Level'].default_value = spec
    if alpha < 1:
        b.inputs['Alpha'].default_value = alpha
        b.inputs['Coat Weight'].default_value = 1.0; b.inputs['Coat Roughness'].default_value = 0.03
    return m, b
plast, b = principled('MascaraPlastico', (0.01, 0.01, 0.01), 0.55, spec=0.18)
nt = plast.node_tree
tc = nt.nodes.new('ShaderNodeTexImage'); tc.image = img_c; nt.links.new(tc.outputs[0], b.inputs['Base Color'])
tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = img_n
nm = nt.nodes.new('ShaderNodeNormalMap'); nt.links.new(tn.outputs[0], nm.inputs['Color']); nt.links.new(nm.outputs[0], b.inputs['Normal'])
mask.data.materials.append(plast)
interior, _ = principled('MascaraInterior', (0.003, 0.003, 0.003), 0.9, spec=0.05)
mask.data.materials.append(interior)
visor, _ = principled('MascaraVisor', (0.004, 0.005, 0.006), 0.05, alpha=0.8)
lens.data.materials.append(visor)
tela, _ = principled('Gorro', (0.012, 0.012, 0.013), 0.95, spec=0.1)
cap_ob.data.materials.append(tela)
correa, _ = principled('Correa', (0.008, 0.008, 0.009), 0.7, spec=0.2)
cap_ob.data.materials.append(correa)
tri = lambda o: sum(len(p.vertices) - 2 for p in o.data.polygons)
print('INFO triangulos mascara', tri(mask) * 2, 'visor', tri(lens), 'gorro+correa', tri(cap_ob))
bpy.ops.wm.save_as_mainfile(filepath=out_blend)
