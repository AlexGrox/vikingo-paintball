import bpy
A = bpy.data.objects['Jugador']; sc = bpy.context.scene
for n in ('correr', 'disparar_corriendo'):
    act = bpy.data.actions[n]; A.animation_data.action = act; A.animation_data.action_slot = act.slots[0]
    fa, fb = map(int, act.frame_range); rows = []
    for f in range(fa, fb):
        sc.frame_set(f); L = A.matrix_world @ A.pose.bones['mixamorig:LeftToeBase'].head; R = A.matrix_world @ A.pose.bones['mixamorig:RightToeBase'].head
        rows.append((f, round(L.y, 1), round(L.z, 1), round(R.y, 1), round(R.z, 1)))
    fl = min(rows, key=lambda r: r[1])[0]
    print('FASE', n, 'izq_mas_adelante_en', round((fl - fa) / (fb - fa), 3))
    for r in rows: print('  ', r)
