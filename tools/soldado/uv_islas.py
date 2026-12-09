# Exporta los triángulos UV de las piezas chicas del chaleco (hebillas, correas) para pintarlas enteras
import bpy, bmesh, json, sys
out = sys.argv[sys.argv.index('--') + 1]
o = next(o for o in bpy.data.objects if o.type == 'MESH' and o.data.materials and o.data.materials[0].name == 'material_6')
bm = bmesh.new(); bm.from_mesh(o.data); bm.faces.ensure_lookup_table(); uv = bm.loops.layers.uv.active
seen = set(); tris = []
for f in bm.faces:
    if f.index in seen: continue
    st = [f]; seen.add(f.index); fs = []
    while st:
        x = st.pop(); fs.append(x)
        for e in x.edges:
            for g in e.link_faces:
                if g.index not in seen: seen.add(g.index); st.append(g)
    if len(fs) >= 200: continue      # torso y mangas
    zs = [(o.matrix_world @ v.co).z for x in fs for v in x.verts]
    if max(zs) > 145 or max(zs) < 106: continue     # cuello y ruedo de la chaqueta: no son del chaleco
    for x in fs:
        tris.append([[l[uv].uv.x, l[uv].uv.y] for l in x.loops])
json.dump(tris, open(out, 'w')); print('INFO poligonos', len(tris))
