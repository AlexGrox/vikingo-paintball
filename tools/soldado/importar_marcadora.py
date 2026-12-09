# Importa la marcadora de la tienda (JSON exportado desde la web) y la pone en la mano derecha del jugador.
# three.js: +Z = cañón, +Y = arriba, metros  ->  Blender: -Y = adelante, +Z = arriba, cm.
import bpy, bmesh, json, sys, base64, math
from mathutils import Vector, Matrix
a = sys.argv[sys.argv.index('--') + 1:]
src, texdir, out = a[0], a[1], a[2]
j = json.load(open(src))
imgs = []
for i, t in enumerate(j['textures']):
    path = f'{texdir}/marcadora_{i}.png'
    open(path, 'wb').write(base64.b64decode(t['png'].split(',', 1)[1]))
    im = bpy.data.images.load(path); imgs.append((im, t['flipY']))
conv = lambda x, y, z: Vector((x * 100, -z * 100, y * 100))
objs = []
for k, m in enumerate(j['meshes']):
    P, N, U = m['P'], m['N'], m['U']
    me = bpy.data.meshes.new(f'marc_{k}'); bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap') if U else None
    vs = [bm.verts.new(conv(P[i], P[i + 1], P[i + 2])) for i in range(0, len(P), 3)]
    flip = m['map'] >= 0 and not imgs[m['map']][1]
    for t in range(0, len(vs), 3):
        try: f = bm.faces.new((vs[t], vs[t + 1], vs[t + 2]))
        except ValueError: continue
        f.smooth = True
        if uvl:
            for l, idx in zip(f.loops, (t, t + 1, t + 2)):
                u, v = U[idx * 2], U[idx * 2 + 1]; l[uvl].uv = (u, 1 - v if flip else v)
    bm.to_mesh(me); bm.free()
    if N:  # normales de la web (bordes duros donde corresponde)
        me.normals_split_custom_set_from_vertices([conv(N[i], N[i + 1], N[i + 2]).normalized() for i in range(0, len(N), 3)]) if False else None
    mat = bpy.data.materials.new(f'Marcadora_{k}'); mat.use_nodes = True; b = mat.node_tree.nodes['Principled BSDF']
    c = m['color']; col = [int(c[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    b.inputs['Base Color'].default_value = (*[x ** 2.2 for x in col], 1)
    b.inputs['Roughness'].default_value = m['rough']; b.inputs['Metallic'].default_value = m['metal']
    if m['map'] >= 0:
        tx = mat.node_tree.nodes.new('ShaderNodeTexImage'); tx.image = imgs[m['map']][0]
        if col != [1, 1, 1]:
            mix = mat.node_tree.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'; mix.inputs['Factor'].default_value = 1
            mat.node_tree.links.new(tx.outputs['Color'], mix.inputs[6]); mix.inputs[7].default_value = (*[x ** 2.2 for x in col], 1)
            mat.node_tree.links.new(mix.outputs[2], b.inputs['Base Color'])
        else:
            mat.node_tree.links.new(tx.outputs['Color'], b.inputs['Base Color'])
        if m['transparent']: mat.node_tree.links.new(tx.outputs['Alpha'], b.inputs['Alpha'])
    me.materials.append(mat)
    ob = bpy.data.objects.new(f'Marcadora_{k}', me); bpy.context.scene.collection.objects.link(ob); objs.append(ob)
root = bpy.data.objects.new('Marcadora', None); bpy.context.scene.collection.objects.link(root)
for ob in objs: ob.parent = root
# mano derecha (lado -X): centro de la palma del guante
glove = next(o for o in bpy.data.objects if o.type == 'MESH' and o.data.materials and o.data.materials[0].name == 'Glove')
pts = [glove.matrix_world @ v.co for v in glove.data.vertices]
pts = [p for p in pts if p.x < -55]
palma = sum(pts, Vector()) / len(pts)
print('INFO palma', tuple(round(x, 1) for x in palma), 'rango x', round(min(p.x for p in pts), 1), round(max(p.x for p in pts), 1))
# empuñadura de la marcadora (debajo del gatillo, en cm del modelo convertido)
grip = conv(0, -0.075, -0.035)
root.location = palma - grip + Vector((0, 0, -1.5))
tri = sum(len(p.vertices) - 2 for o in objs for p in o.data.polygons)
print('INFO marcadora triangulos', tri)
bpy.ops.wm.save_as_mainfile(filepath=out)
