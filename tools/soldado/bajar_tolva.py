# Baja la tolva (cuello incluido) DZ cm sobre el rifle; el cuello se mete en el cajón.
import bpy, sys
a = sys.argv[sys.argv.index('--') + 1:]
dz, out = float(a[0]), a[1]
for k in range(7, 12):
    bpy.data.objects[f'Marcadora_{k}'].location.z -= dz
bpy.ops.wm.save_as_mainfile(filepath=out)
