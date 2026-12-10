# Mata de pasto alto del cerco del escenario: imagen de «Grass» de Cybertron B-127 (Sketchfab, CC BY 4.0, crédito en legal.js).
#   blender -b --factory-startup --python tools/pasto/preparar_pasto.py -- <pasto_original.glb> <carpeta_salida>
# El modelo original son 58 láminas (116 triángulos) con la misma imagen, que ya muestra una mata entera. Para el cerco
# alcanza con esa imagen en tres láminas cruzadas (6 triángulos, se arman en scene.js como el pasto del suelo): acá solo
# se saca la imagen, se recorta al borde de la mata (con la base abajo de todo) y se guarda en WebP.
import bpy, sys, os
import numpy as np

a = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT = os.path.abspath(a[0]), os.path.abspath(a[1])
os.makedirs(OUT, exist_ok=True)
LADO = 512  # ancho de la imagen final (px)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
img = next(i for i in bpy.data.images if i.size[0] > 0)
w, h = img.size
px = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)  # fila 0 = abajo
ys, xs = np.nonzero(px[:, :, 3] > 0.1)
x0, x1 = max(xs.min() - 2, 0), min(xs.max() + 3, w)
y0, y1 = ys.min(), min(ys.max() + 3, h)  # la base de la mata, justo en el borde de abajo
rec = px[y0:y1, x0:x1].copy()
# sin halo blanco en los bordes: el color de los píxeles transparentes pasa a ser el verde promedio de la mata
lleno = rec[:, :, 3] > 0.5
rec[~lleno, :3] = rec[lleno, :3].mean(0)
rh, rw = rec.shape[:2]
nueva = bpy.data.images.new('pasto', rw, rh, alpha=True)
nueva.pixels[:] = rec.ravel()
alto = round(LADO * rh / rw)
nueva.scale(LADO, alto)
sc = bpy.context.scene
sc.view_settings.view_transform = 'Standard'
st = sc.render.image_settings
st.file_format, st.color_mode, st.quality = 'WEBP', 'RGBA', 88
path = os.path.join(OUT, 'pasto.webp')
nueva.save_render(path, scene=sc)
print('INFO mata', rw, 'x', rh, 'px del original →', LADO, 'x', alto, '; proporción alto/ancho', round(rh / rw, 3),
      ';', os.path.getsize(path), 'bytes')
