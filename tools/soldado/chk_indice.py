import bpy
from mathutils import Vector
sc = bpy.context.scene; A = bpy.data.objects['Jugador']; E = bpy.data.objects['Arma']; GL = bpy.data.objects['Object_5']
print('SHAPEKEYS', GL.data.shape_keys, [m.type for m in GL.modifiers], [(m.name, getattr(m, 'use_deform_preserve_volume', None)) for m in GL.modifiers])
A.data.pose_position = 'REST'; bpy.context.view_layer.update()
rest = [GL.matrix_world @ v.co for v in GL.data.vertices]
idx = [i for i, p in enumerate(rest) if p.x < -88 and 0.5 <= p.y < 3.65 and abs(p.z - 139) < 6]
tip = min(idx, key=lambda i: rest[i].x)
def medir(tag):
    dg = bpy.context.evaluated_depsgraph_get(); ob = GL.evaluated_get(dg); me = ob.to_mesh()
    P = [ob.matrix_world @ v.co for v in me.vertices]
    R = (E.matrix_world).to_3x3().normalized()
    base = sum((P[i] for i in idx), Vector()) / len(idx)
    d = (P[tip] - base).normalized(); g = R.inverted() @ d
    pal = sum((P[i] for i, p in enumerate(rest) if -84 < p.x < -78 and 2 < p.y < 8), Vector()) / max(1, len([1 for p in rest if -84 < p.x < -78 and 2 < p.y < 8]))
    gl = E.matrix_world.inverted() @ pal
    print(tag, 'indice adelante', round(-g.y, 2), 'arriba', round(g.z, 2), '| palma en coords del arma', tuple(round(x, 1) for x in gl))
    ob.to_mesh_clear()
medir('REST')
A.data.pose_position = 'POSE'
act = bpy.data.actions['disparar']; A.animation_data.action = act; A.animation_data.action_slot = act.slots[0]; sc.frame_set(10); bpy.context.view_layer.update()
medir('POSE')
