# Agarre real: dedos cerrados sobre el arma (malla del guante) y, por cuadro,
# rifle con culata al hombro (al apuntar) + brazos llevados al arma (IK de dos huesos, horneado).
# uso: blender -b jugador_anim2.blend --python agarre.py -- salida.blend [solo_manos]
import bpy, sys, math, numpy as np
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree
argv = sys.argv[sys.argv.index('--') + 1:]
out = argv[0]; SOLO_MANOS = 'solo_manos' in argv
def arg(k, d):
    for a in argv:
        if a.startswith(k + '='): return float(a.split('=')[1])
    return d
POLO_FUERA = arg('polo', 0.6); POLO_DER = arg('polo_der', 1.3)
SH_IN, SH_FWD, SH_DN = arg('in', 4.0), arg('fwd', 3.0), arg('dn', 3.0)
sc = bpy.context.scene; A = bpy.data.objects['Jugador']; E = bpy.data.objects['Arma']
pb = A.pose.bones['mixamorig:LeftForeArm']
for c in list(pb.constraints): pb.constraints.remove(c)
if 'ApoyoIzq' in bpy.data.objects: bpy.data.objects.remove(bpy.data.objects['ApoyoIzq'])
G = E.matrix_basis.translation.copy()
rif = [o for o in E.children if o.name.startswith(('Rifle_', 'Marcadora'))]
SC = arg('escala', 1.0)
GB = Vector((-82.6, 5.3, 139.5))   # borde trasero superior de la empuñadura (pliegue pulgar-índice)
if SC != 1.0:
    for o in rif:
        for v in o.data.vertices: v.co = GB + (v.co - GB) * SC
        o.data.update()
def frame(a, b):
    a = a.normalized(); b = (b - a * b.dot(a)).normalized(); return Matrix((a, b, a.cross(b))).transposed()
# ---- geometría del rifle en sus coordenadas (RIF: cañón -Y, arriba +Z, derecha -X)
RP = [v.co.copy() for o in rif if o.name.startswith('Rifle_') for v in o.data.vertices]
g = np.array([tuple(p) for p in RP if abs(p.y - GB.y) < 5 * SC and p.z < GB.z])
c = g.mean(0); _, _, vt = np.linalg.svd(g - c); ax = Vector(vt[0])
if ax.z < 0: ax = -ax
c = Vector(c); GT = c + ax * ((143.5 - c.z) / ax.z)
yb = max(p.y for p in RP); bs = [p for p in RP if p.y > yb - 1.0]
B = Vector((sum(p.x for p in bs) / len(bs), yb, (min(p.z for p in bs) + max(p.z for p in bs)) / 2))
YH = GB.y + (-25 - GB.y) * SC
hs = [p for p in RP if abs(p.y - YH) < 2 * SC]
HG = Vector((sum(p.x for p in hs) / len(hs), YH, (min(p.z for p in hs) + max(p.z for p in hs)) / 2))
HR_RAD = (max(p.z for p in hs) - min(p.z for p in hs)) / 2
print('GRIP eje', ax, 'tope', GT, 'culata', B, 'guardamanos', HG, 'radio', round(HR_RAD, 2))
# ---- guante en pose T (mundo)
GL = bpy.data.objects['Object_5']; gmw = GL.matrix_world
GP = [gmw @ v.co for v in GL.data.vertices]
def palma_z(s, x0, x1, y0, y1):
    return min(p.z for p in GP if x0 < s * p.x < x1 and y0 < p.y < y1)
# ---- N: rifle en la mano derecha (pose T). mano: dedos -X, palma -Z, índice hacia -Y
zr = palma_z(-1, 79, 84, 1.5, 6)
# eje de la empuñadura (inclinada ~29°) perpendicular a los dedos: va a lo largo de -Y de la mano;
# derecha del arma (-1,0,0) -> dorso de la mano (0,0,1). Centro de la empuñadura bajo los nudillos, apoyado en la palma.
EJE = Vector((0, -0.48, 0.88)).normalized()
Rn = frame(Vector((0, -1, 0)), Vector((0, 0, 1))) @ frame(EJE, Vector((-1, 0, 0))).transposed()
gp = [p for p in RP if abs(p.y - GB.y) < 5 * SC and GB.z - 7 * SC < p.z < GB.z - 2.5 * SC]
GC = Vector(((min(p.x for p in gp) + max(p.x for p in gp)) / 2, (min(p.y for p in gp) + max(p.y for p in gp)) / 2, (min(p.z for p in gp) + max(p.z for p in gp)) / 2))
GW = (max(p.x for p in gp) - min(p.x for p in gp)) / 2
print('EMPUÑADURA centro', GC, 'medio ancho', round(GW, 2))
PT = Vector((arg('gx', -83.4), arg('gy', 5.5), zr - GW - 0.1))
N = Matrix.Translation(PT) @ Rn.to_4x4() @ Matrix.Translation(-GC)
# ---- NL: guardamanos en la mano izquierda. mano: dedos +X, palma -Z, pulgar -Y
zl = palma_z(1, 80, 86, 2, 8)
cc, ss = math.cos(math.radians(40)), math.sin(math.radians(40)); b = math.radians(15)
ng = Vector((0, 0, 1)) * math.cos(b) + Vector((-1, 0, 0)) * math.sin(b)
Rl = frame(Vector((ss, -cc, 0)), Vector((0, 0, -1))) @ frame(Vector((0, -1, 0)), ng).transposed()
PL = Vector((arg('lx', 83.0), arg('ly', 5.0), zl - HR_RAD - 0.3))
NL = Matrix.Translation(PL) @ Rl.to_4x4() @ Matrix.Translation(-HG)
print('PALMA z', round(zr, 1), round(zl, 1))
# ---- BVH del rifle colocado en cada mano (pose T)
def bvh(M):
    vs = []; fs = []
    for o in rif:
        k = len(vs); vs += [M @ v.co for v in o.data.vertices]; fs += [[k + i for i in p.vertices] for p in o.data.polygons]
    return BVHTree.FromPolygons(vs, fs)
TR, TL = bvh(N), bvh(NL)
def dentro(tree, pts, marg=0.12):
    for p in pts:
        r = tree.find_nearest(p, 4.0)
        if r[0] is None: continue
        loc, nor, _, d = r
        if d < marg or (p - loc).dot(nor) < 0:
            if DBG: print('CHOQUE', tuple(round(x, 1) for x in p), tuple(round(x, 1) for x in loc), round(d, 2), round((p - loc).dot(nor), 2))
            return True
    return False
DBG = 'dbg' in argv
ORDEN_J = [int(c) for c in (next((a.split('=')[1] for a in argv if a.startswith('orden=')), '120'))]
# ---- dedos
def rot_pts(pts, piv, axis, ang):
    R = Matrix.Rotation(ang, 3, axis); return [piv + R @ (p - piv) for p in pts]
def sstep(x):
    x = max(0.0, min(1.0, x)); return x * x * (3 - 2 * x)
def doblar(idx, s, angs, joints, axis, ucoord):
    P0 = {i: GP[i].copy() for i in idx}; P = dict(P0)
    for (uj, piv), a in reversed(list(zip(joints, angs))):
        for i in idx:
            w = sstep((ucoord(P0[i]) - uj + 0.6) / 1.2)
            if w > 0: P[i] = piv + Matrix.Rotation(a * w, 3, axis) @ (P[i] - piv)
    return P
def dedo(s, y0, y1, maxang, tree, fijo=None):
    u = lambda p: s * p.x
    idx = [i for i, p in enumerate(GP) if s * p.x > 85 and y0 <= p.y < y1 and abs(p.z - 139) < 6]
    tip = max(u(GP[i]) for i in idx); mcp = 86.5; L = tip - mcp
    joints = []
    for f in (0.0, 0.42, 0.72):
        uj = mcp + f * L
        sl = [GP[i] for i in idx if abs(u(GP[i]) - uj) < 0.8] or [GP[i] for i in idx]
        zlo = min(p.z for p in sl); zhi = max(p.z for p in sl); yc = sum(p.y for p in sl) / len(sl)
        joints.append((uj, Vector((s * uj, yc, zlo + 0.25 * (zhi - zlo)))))
    axis = Vector((0, -1 if s < 0 else 1, 0))
    if fijo is not None:
        P = doblar(idx, s, [math.radians(a) for a in fijo], joints, axis, u)
        ab = math.radians(arg('abd', 25))   # índice levantado hacia el cajón (a lo largo del gatillo)
        ab2 = math.radians(arg('abd2', 0))  # y enderezado desde la mitad (queda alto y horizontal)
        if ab2:
            piv2 = joints[1][1]
            for i in idx:
                w = sstep((u(GP[i]) - joints[1][0] + 0.6) / 1.2)
                if w > 0: P[i] = piv2 + Matrix.Rotation(-ab2 * w, 3, Vector((0, 0, 1))) @ (P[i] - piv2)
        piv = joints[0][1]
        for i in idx:
            w = sstep((u(GP[i]) - joints[0][0] + 0.6) / 1.2)
            if w > 0: P[i] = piv + Matrix.Rotation(ab * w, 3, Vector((0, 0, 1))) @ (P[i] - piv)
        ti = max(idx, key=lambda i: u(GP[i])); dv = (P[ti] - piv)
        dr = (N.inverted().to_3x3() @ dv).normalized()
        print('INDICE en el arma: adelante', round(-dr.y, 2), 'arriba', round(dr.z, 2), 'costado', round(-dr.x, 2))
        return P, None
    return buscar(idx, s, maxang, joints, axis, u, tree)
def pulgar(s, tree, maxang=(110, 60)):
    idx = [i for i, p in enumerate(GP) if s * p.x > 77.5 and p.y < 0.5 and abs(p.z - 137) < 7]
    base = Vector((s * 77.5, 0.8, 0)); tipi = max(idx, key=lambda i: (GP[i] - Vector((s * 77.5, 0.8, GP[i].z))).length)
    zc = sum(GP[i].z for i in idx) / len(idx); base.z = zc
    d = (GP[tipi] - base); d.z = 0; d.normalize(); L = max((GP[i] - base).dot(d) for i in idx)
    axis = d.cross(Vector((0, 0, -1))).normalized()
    u = lambda p: (p - base).dot(d)
    joints = [(0.0, base.copy()), (0.45 * L, base + d * 0.45 * L + Vector((0, 0, -0.5)))]
    if s < 0 and arg('pflex', 0):
        # pulgar derecho rodeando la empuñadura por el lado izquierdo (ángulo fijo)
        return doblar(idx, s, [math.radians(arg('pflex', 0)), math.radians(arg('pflex2', 30))], joints, axis, u), 'fijo'
    if s < 0 and arg('pabd', 0):
        # pulgar derecho apoyado de costado en el cajón, hacia arriba (no hacia adelante)
        ab = math.radians(arg('pabd', 0)); GPo = {i: GP[i].copy() for i in idx}
        for i in idx:
            w = sstep(((GP[i] - base).dot(d) + 0.5) / 1.5)
            GP[i] = base + Matrix.Rotation(ab * w, 3, Vector((0, 0, 1))) @ (GP[i] - base)
        P, t = buscar(idx, s, maxang, joints, axis, u, tree)
        for i in idx: GP[i] = GPo[i]
        return P, t
    return buscar(idx, s, maxang, joints, axis, u, tree)
def buscar(idx, s, maxang, joints, axis, u, tree, pasos=30):
    # cierre articulación por articulación (nudillo, medio, punta) hasta tocar el arma;
    # si arranca metido en el arma, busca el giro más chico (hacia un lado u otro) que lo saque
    n = len(maxang); angs = [0.0] * n
    P = doblar(idx, s, angs, joints, axis, u)
    if dentro(tree, list(P.values())):
        for sg in (1, -1):
            for k in range(1, 41):
                a2 = [sg * math.radians(a) * k / 40 for a in maxang]
                Q = doblar(idx, s, a2, joints, axis, u)
                if not dentro(tree, list(Q.values())): return Q, round(sg * k / 40, 2)
        return P, -9
    # se evalúa solo la pose final: la más cerrada que no atraviese el arma
    import itertools
    grids = [list(range(0, int(m) + 1, 10)) for m in maxang]
    best = (-1, None, None)
    for combo in itertools.product(*grids):
        sc_ = sum(combo) + 0.3 * combo[0]
        if sc_ <= best[0]: continue
        Q = doblar(idx, s, [math.radians(a) for a in combo], joints, axis, u)
        if dentro(tree, list(Q.values())): continue
        best = (sc_, Q, combo)
    return best[1], list(best[2])
BANDAS = [('indice', 0.5, 3.65), ('medio', 3.65, 6.3), ('anular', 6.3, 8.6), ('menique', 8.6, 13)]
nuevo = {}
for s, tree in ((-1, TR), (1, TL)):
    for nm, y0, y1 in BANDAS:
        if s < 0 and nm == 'indice':
            P, t = dedo(s, y0, y1, None, tree, fijo=(6, 10, 5))
        else:
            P, t = dedo(s, y0, y1, (90, 100, 70), tree)
        nuevo.update(P); print('DEDO', 'der' if s < 0 else 'izq', nm, t)
    P, t = pulgar(s, tree); nuevo.update(P); print('PULGAR', 'der' if s < 0 else 'izq', t)
gi = gmw.inverted()
for i, p in nuevo.items(): GL.data.vertices[i].co = gi @ p
GL.data.update()
# pesos: dedos rígidos con la mano
vg = {g.index: g.name for g in GL.vertex_groups}
for side in ('Right', 'Left'):
    hand = GL.vertex_groups[f'mixamorig:{side}Hand']
    for v in GL.data.vertices:
        names = [vg[g.group] for g in v.groups]
        if any(n.startswith(f'mixamorig:{side}HandIndex') for n in names):
            for n in names:
                if n.startswith(f'mixamorig:{side}HandIndex'): GL.vertex_groups[n].remove([v.index])
            hand.add([v.index], 1.0, 'REPLACE')
HR = A.matrix_world @ A.data.bones['mixamorig:RightHand'].matrix_local
HL = A.matrix_world @ A.data.bones['mixamorig:LeftHand'].matrix_local
if SOLO_MANOS:
    # rifle en la mano derecha en pose T, y una copia en la izquierda para ver el agarre
    A.data.pose_position = 'REST'
    E.parent = None; E.matrix_parent_inverse = Matrix.Identity(4); E.matrix_basis = N @ Matrix.Translation(G)
    E2 = bpy.data.objects.new('Arma2', None); sc.collection.objects.link(E2); E2.matrix_basis = NL @ Matrix.Translation(G)
    for o in rif:
        o2 = o.copy(); sc.collection.objects.link(o2); o2.parent = E2; o2.matrix_parent_inverse = Matrix.Translation(-G)
    bpy.ops.wm.save_as_mainfile(filepath=out); sys.exit(0)
# ---- animación
APUNTA = {'disparar', 'correr_apuntando', 'disparar_corriendo', 'agachado', 'caminar_agachado', 'girar_derecha', 'girar_izquierda'}
AMW = A.matrix_world; AMWi = AMW.inverted()
def wm(n): return AMW @ A.pose.bones[n].matrix
def setw(n, M):
    A.pose.bones[n].matrix = AMWi @ M; bpy.context.view_layer.update()
def ik(side, Ht):
    up, fo, ha = (f'mixamorig:{side}{k}' for k in ('Arm', 'ForeArm', 'Hand'))
    S0 = wm(up).translation; E0 = wm(fo).translation; W0 = wm(ha).translation
    l1 = (E0 - S0).length; l2 = (W0 - E0).length
    Wt = Ht.translation; dv = Wt - S0; d = min(max(dv.length, abs(l1 - l2) + 0.1), l1 + l2 - 0.05)
    a = dv.normalized(); ca = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d); sa = math.sqrt(max(0, 1 - ca * ca))
    nk = wm('mixamorig:Neck').translation; fuera = S0 - nk; fuera.z = 0; fuera.normalize()
    p = Vector((0, 0, -1)) + fuera * (POLO_DER if side == 'Right' else POLO_FUERA)
    p = p - a * p.dot(a); p.normalize()
    E1 = S0 + a * l1 * ca + p * l1 * sa
    M = wm(up); R = (E0 - S0).rotation_difference(E1 - S0).to_matrix().to_4x4()
    setw(up, Matrix.Translation(S0) @ R @ Matrix.Translation(-S0) @ M)
    M = wm(fo); Wc = wm(ha).translation; R = (Wc - E1).rotation_difference(Wt - E1).to_matrix().to_4x4()
    setw(fo, Matrix.Translation(E1) @ R @ Matrix.Translation(-E1) @ M)
    Hn = Ht.copy(); Hn.translation = wm(ha).translation; setw(ha, Hn)
    return (dv.length - (l1 + l2)) if dv.length > l1 + l2 - 0.05 else 0.0
KEYB = [f'mixamorig:{s}{k}' for s in ('Right', 'Left') for k in ('Arm', 'ForeArm', 'Hand')]
prev = {}
for act in bpy.data.actions:
    A.animation_data.action = act; A.animation_data.action_slot = act.slots[0]
    f0, f1 = int(act.frame_range[0]), int(act.frame_range[1]); falta = []
    for f in range(f0, f1 + 1):
        sc.frame_set(f); bpy.context.view_layer.update()
        Wold = E.matrix_world @ Matrix.Translation(-G); Rf = Wold.to_3x3().normalized()
        if act.name in APUNTA:
            sh = wm('mixamorig:RightArm').translation; nk = wm('mixamorig:Neck').translation
            fw = Rf @ Vector((0, -1, 0)); fw.z = 0; fw.normalize()
            inn = nk - sh; inn.z = 0; inn.normalize()
            S = sh + inn * SH_IN + fw * SH_FWD - Vector((0, 0, SH_DN))
            Wf = Matrix.Translation(S) @ Rf.to_4x4() @ Matrix.Translation(-B)
        elif act.name == 'correr' and arg('cadel', 0):
            # correr sin apuntar: culata más cerca del cuerpo (a «cadel» cm por delante del hombro derecho, en vez
            # de ~32) y el cañón girado «cyaw» grados hacia adelante para que no cruce por dentro del pecho.
            # Se conserva el vaivén de lado y de altura de la animación.
            sh = wm('mixamorig:RightArm').translation
            cul = Wold @ B
            atras = (-(cul - sh).y) - arg('cadel', 0)  # adelante = -Y del mundo
            R2 = Matrix.Rotation(math.radians(arg('cyaw', 0)), 3, 'Z') @ Rf
            Wf = Matrix.Translation(cul + Vector((0, atras, 0))) @ R2.to_4x4() @ Matrix.Translation(-B)
        else:
            Wf = Matrix.Translation(Wold.translation) @ Rf.to_4x4()
        fr = ik('Right', Wf @ N.inverted() @ HR)
        fl = ik('Left', Wf @ NL.inverted() @ HL)
        falta.append(max(fr, fl))
        for n in KEYB:
            pbn = A.pose.bones[n]
            if pbn.rotation_mode == 'QUATERNION':
                q = pbn.rotation_quaternion
                if n in prev and q.dot(prev[n]) < 0: pbn.rotation_quaternion = -q
                prev[n] = pbn.rotation_quaternion.copy(); pbn.keyframe_insert('rotation_quaternion', frame=f, group=n)
            else:
                pbn.keyframe_insert('rotation_euler', frame=f, group=n)
    print('ANIM', act.name, 'no_llega_max', round(max(falta), 1))
# rifle: hijo fijo de la mano derecha con el agarre nuevo
hb = A.data.bones['mixamorig:RightHand']
E.matrix_parent_inverse = Matrix.Translation((0, -hb.length, 0)) @ HR.inverted() @ N @ Matrix.Translation(G)
E.matrix_basis = Matrix.Identity(4)
bpy.ops.wm.save_as_mainfile(filepath=out)
