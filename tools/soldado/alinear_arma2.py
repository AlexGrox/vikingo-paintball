# Ajuste del arma para todos los movimientos + IK del brazo izquierdo al guardamanos.
# uso: blender -b jugador_anim.blend --python alinear_arma2.py -- salida.blend
import bpy, sys, numpy as np
from mathutils import Vector, Matrix
argv = sys.argv[sys.argv.index('--') + 1:]
out = argv[0]
EXCL = {'agacharse_avanzar'}
sc = bpy.context.scene; A = bpy.data.objects['Jugador']; E = bpy.data.objects['Arma']
G = E.matrix_basis.translation.copy()
if A.animation_data is None: A.animation_data_create()
def poner(act, f):
    A.animation_data.action = act; A.animation_data.action_slot = act.slots[0]
    sc.frame_set(f); bpy.context.view_layer.update()
def hueso(n, tail=False):
    pb = A.pose.bones[n]; return A.matrix_world @ (pb.tail if tail else pb.head)
def frame(a, b):
    a = a.normalized(); b = (b - a * b.dot(a)).normalized(); return Matrix((a, b, a.cross(b))).transposed()
rif = [o for o in E.children if o.name.startswith('Rifle_')]
pts = [(E.matrix_basis @ o.matrix_parent_inverse @ o.matrix_basis) @ v.co for o in rif for v in o.data.vertices]
def eje_rest(dist):
    y = G.y - dist; s = [p for p in pts if abs(p.y - y) < 1.5]
    return Vector(((min(p.x for p in s) + max(p.x for p in s)) / 2, y, (min(p.z for p in s) + max(p.z for p in s)) / 2))
H = eje_rest(32.0); h = (H - G).normalized()
# 1) referencia de giro (arriba) con 'disparar'
E.matrix_basis = Matrix.Translation(G); bpy.context.view_layer.update()
poner(bpy.data.actions['disparar'], 10)
Rp = (E.matrix_world @ E.matrix_basis.inverted()).to_3x3().normalized()
Gw = E.matrix_world.translation
palmL = (hueso('mixamorig:LeftHand') + hueso('mixamorig:LeftHand', True)) / 2
Qref = Rp.inverted() @ frame(palmL - Gw, Vector((0, 0, 1))) @ frame(h, Vector((0, 0, 1))).transposed()
up_ref = Qref @ Vector((0, 0, 1))
# 2) nube de posiciones de la palma y muñeca izquierdas en el marco del arma (Q = I)
X = []; W = []; RS = []; NM = []
for act in bpy.data.actions:
    if act.name in EXCL: continue
    for f in range(int(act.frame_range[0]), int(act.frame_range[1]) + 1, 2):
        poner(act, f)
        Minv = (E.matrix_world @ Matrix.Translation(-G)).inverted()
        X.append(Minv @ ((hueso('mixamorig:LeftHand') + hueso('mixamorig:LeftHand', True)) / 2) - G)
        W.append(Minv @ hueso('mixamorig:LeftHand') - G)
        NM.append(act.name); RS.append((E.matrix_world @ E.matrix_basis.inverted()).to_3x3().normalized())
Xa = np.array([tuple(x) for x in X]); C = Xa.T @ Xa
val, vec = np.linalg.eigh(C); u = Vector(vec[:, -1])
if u.dot(Qref @ h) < 0: u = -u
import math
b0 = (up_ref - u * up_ref.dot(u)).normalized(); c0 = u.cross(b0)
sb = sum((R @ b0).z for R in RS); scc = sum((R @ c0).z for R in RS)
th = math.atan2(scc, sb); up_fit = b0 * math.cos(th) + c0 * math.sin(th)
print('ROLL corregido', round(math.degrees(th), 1))
Q = frame(u, up_fit) @ frame(h, Vector((0, 0, 1))).transposed()
APUNTA = {'disparar', 'correr_apuntando', 'disparar_corriendo', 'agachado', 'caminar_agachado', 'girar_derecha', 'girar_izquierda'}
PIT = float(argv[1]) if len(argv) > 1 else 0.0
ps = [math.asin((R @ Q @ Vector((0, -1, 0))).z) for R, nmb in zip(RS, NM) if nmb in APUNTA]
pm_ = sum(ps) / len(ps); print('PITCH medio', round(math.degrees(pm_), 1))
Q = Q @ Matrix.Rotation(pm_ + math.radians(PIT), 3, 'X')
E.matrix_basis = Matrix.Translation(G) @ Q.to_4x4(); bpy.context.view_layer.update()
# puntos en el marco nuevo del arma (coordenadas de pose T)
Qi = Q.inverted()
Xn = [Qi @ x + G for x in X]; Wn = [Qi @ w + G for w in W]
def a_eje(p):
    t = (p - G).dot(h); return G + h * t, t
res = [(p - a_eje(p)[0]) for p in Xn]
print('RESIDUO palma-eje medio', round(sum(r.length for r in res) / len(res), 1), 'max', round(max(r.length for r in res), 1))
tm = sum(a_eje(p)[1] for p in Xn) / len(Xn)
# objetivo de la muñeca: muñeca media, con la palma a ~3.5 cm del eje
off = sum(res, Vector()) / len(res)
wm = sum(Wn, Vector()) / len(Wn); pm = sum(Xn, Vector()) / len(Xn)
pal_obj = a_eje(pm)[0] + Vector((0.35, 0, -1)).normalized() * 3.5
wr_obj = wm + (pal_obj - pm)
print('t medio', round(tm, 1), 'off', off, 'objetivo muñeca', wr_obj)
T = bpy.data.objects.new('ApoyoIzq', None); sc.collection.objects.link(T); T.empty_display_size = 3
T.parent = E; T.matrix_parent_inverse = Matrix.Translation(-G); T.location = wr_obj
c = A.pose.bones['mixamorig:LeftForeArm'].constraints.new('IK')
c.target = T; c.chain_count = 2; c.use_tail = True; c.use_stretch = False
# mano: mantener su giro relativo (ya lo hace por jerarquía)
bpy.context.view_layer.update()
for act in bpy.data.actions:
    errs = []
    for f in range(int(act.frame_range[0]), int(act.frame_range[1]) + 1, 3):
        poner(act, f)
        M = E.matrix_world @ Matrix.Translation(-G)
        g = M @ G; hh = (M @ H - g).normalized()
        L = (hueso('mixamorig:LeftHand') + hueso('mixamorig:LeftHand', True)) / 2
        t = (L - g).dot(hh); errs.append((L - (g + hh * t)).length)
    print('ERR_IK', act.name, round(sum(errs) / len(errs), 1), round(max(errs), 1))
for act in bpy.data.actions:
    cs = []
    for f in range(int(act.frame_range[0]), int(act.frame_range[1]) + 1, 3):
        poner(act, f); M = E.matrix_world.to_3x3().normalized()
        bar = M @ h; up = M @ (Vector((0, 0, 1)) - h * h.z).normalized(); side = bar.cross(Vector((0, 0, 1))).normalized()
        cs.append(math.degrees(math.asin(max(-1, min(1, up.dot(side))))))
    pp = []
    for f in range(int(act.frame_range[0]), int(act.frame_range[1]) + 1, 3):
        poner(act, f); pp.append(math.degrees(math.asin((E.matrix_world.to_3x3().normalized() @ Vector((0, -1, 0))).z)))
    print('CANT', act.name, round(sum(cs) / len(cs), 1), 'PITCH', round(sum(pp) / len(pp), 1))
bpy.ops.wm.save_as_mainfile(filepath=out)
