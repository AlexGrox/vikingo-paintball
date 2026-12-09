# Cambia la textura del chaleco y agrega un brazalete en el brazo derecho (lado -X: el modelo mira hacia -Y).
import bpy, bmesh, math, sys
from mathutils import Vector
from mathutils.bvhtree import BVHTree
a = sys.argv[sys.argv.index('--') + 1:]
tex, color, out = a[0], a[1], a[2]
for im in bpy.data.images:
    if im.filepath.replace(chr(92), '/').endswith('material_6__Image_24.png'):
        im.filepath = tex; im.reload(); print('INFO textura', im.name)
o = next(o for o in bpy.data.objects if o.type == 'MESH' and o.data.materials and o.data.materials[0].name == 'material_6')
bm = bmesh.new(); bm.from_mesh(o.data); bm.transform(o.matrix_world); tree = BVHTree.FromBMesh(bm)
X0, X1, N = -33.5, -28.5, 32              # brazo superior, a mitad entre hombro y codo
def centro(x):
    vs = [v.co for v in bm.verts if abs(v.co.x - x) < 4.0 and v.co.z > 125]
    return Vector((x, sum(v.y for v in vs) / len(vs), sum(v.z for v in vs) / len(vs)))
bb = bmesh.new(); N = 64
cm = centro((X0 + X1) / 2)                     # un solo centro para todo el brazalete
def dir_k(k):
    t = 2 * math.pi * k / N; return Vector((0, math.cos(t), math.sin(t)))
need = [0.0] * N
# 1) rayos en varios cortes a lo ancho del brazalete (un poco más allá de cada borde)
for j in range(9):
    x = X0 - 0.4 + (X1 - X0 + 0.8) * j / 8
    c = Vector((x, cm.y, cm.z))
    for k in range(N):
        d = dir_k(k); h = tree.ray_cast(c + d * 25, -d, 25)
        if h[0] is not None: need[k] = max(need[k], (h[0] - c).length)
# 2) cualquier vértice de la manga en esa franja (bolsillos, solapas) también cuenta
for v in bm.verts:
    if X0 - 0.6 <= v.co.x <= X1 + 0.6:
        q = Vector((0, v.co.y - cm.y, v.co.z - cm.z)); r = q.length
        if r > 14: continue
        k = int(round(math.atan2(q.z, q.y) / (2 * math.pi) * N)) % N
        need[k] = max(need[k], r)
need = [max(need[(k + dk) % N] for dk in (-1, 0, 1)) + 0.4 for k in range(N)]
R = [(need[k - 1] + 2 * need[k] + need[(k + 1) % N]) / 4 for k in range(N)]
R = [max(R[k], need[k]) for k in range(N)]
vs = [[bb.verts.new(Vector((x, cm.y, cm.z)) + dir_k(k) * R[k]) for k in range(N)] for x in (X0, X1)]
rings = [[(cm, None, None)]] * 3
for k in range(N):
    bb.faces.new((vs[0][k], vs[0][(k + 1) % N], vs[1][(k + 1) % N], vs[1][k]))
bb.normal_update()
for f in bb.faces:
    if f.normal.dot(f.calc_center_median() - Vector((f.calc_center_median().x, rings[1][0][0].y, rings[1][0][0].z))) < 0: f.normal_flip()
    f.smooth = True
me = bpy.data.meshes.new('brazalete'); bb.to_mesh(me); bb.free()
ob = bpy.data.objects.new('Brazalete', me); bpy.context.scene.collection.objects.link(ob)
sol = ob.modifiers.new('grosor', 'SOLIDIFY'); sol.thickness = 0.25; sol.offset = 1
mat = bpy.data.materials.new('Brazalete'); mat.use_nodes = True; b = mat.node_tree.nodes['Principled BSDF']
col = tuple(int(color[i:i + 2], 16) / 255 for i in (1, 3, 5))
b.inputs['Base Color'].default_value = (*[c ** 2.2 for c in col], 1); b.inputs['Roughness'].default_value = 0.8
b.inputs['Specular IOR Level'].default_value = 0.2
me.materials.append(mat)
print('INFO brazalete radio medio', round(sum(R) / N, 2))
bpy.ops.wm.save_as_mainfile(filepath=out)
