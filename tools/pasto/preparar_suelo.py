# Césped del suelo del escenario: foto «Grass texture» de Konstantin Savusia en Vecteezy (n.º 47488900, licencia gratuita,
# crédito en legal.js), convertida en un mosaico que se repite sin costuras.
#   blender -b --factory-startup --python tools/pasto/preparar_suelo.py -- <foto.jpg> <carpeta_salida>
# 1) Se emparejan las zonas grandes más secas o más verdes de la foto (si no, esas manchas se repetirían como
#    cuadros); la variación grande la pone el escenario con los colores del terreno.
# 2) Se recorta un cuadrado y se funde cada borde con la parte de la foto que sigue más allá del otro borde, con un
#    corte ondulado: así el borde derecho empalma con el izquierdo y el de abajo con el de arriba.
# 3) Se guarda en WebP en dos tamaños (PC y celular).
import bpy, sys, os
import numpy as np

a = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT = os.path.abspath(a[0]), os.path.abspath(a[1])
os.makedirs(OUT, exist_ok=True)
N = 768          # lado del mosaico en píxeles de la foto
OV = 200         # franja que se funde en cada borde
APLANAR = 0.85   # cuánto se emparejan las manchas grandes (0 = nada, 1 = todo)
RADIO = 60       # tamaño de esas manchas (px)

img = bpy.data.images.load(SRC)
w, h = img.size
px = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)[:, :, :3]


def desenfoque(x, r):
    """Promedio en una caja de lado 2r+1 (tres pasadas ≈ gaussiano), con los bordes reflejados."""
    for _ in range(3):
        for eje in (0, 1):
            p = np.pad(x, [((r + 1, r) if e == eje else (0, 0)) for e in range(2)] + [(0, 0)], mode='reflect')
            c = np.cumsum(p, axis=eje)
            x = (np.take(c, range(2 * r + 1, c.shape[eje]), axis=eje) - np.take(c, range(0, c.shape[eje] - 2 * r - 1), axis=eje)) / (2 * r + 1)
    return x


# 1) emparejar las manchas grandes (en luz lineal, color por color)
lin = np.where(px <= 0.04045, px / 12.92, ((px + 0.055) / 1.055) ** 2.4)
fondo = desenfoque(lin, RADIO)
media = lin.reshape(-1, 3).mean(0)
lin = lin * (media / np.maximum(fondo, 1e-4)) ** APLANAR

# 2) mosaico sin costuras
x0, y0 = (w - N - OV) // 2, (h - N - OV) // 2
reg = lin[y0:y0 + N + OV, x0:x0 + N + OV]
rng = np.random.default_rng(7)


def onda(n):
    """Desplazamiento suave a lo largo del borde (para que el corte no sea una línea recta)."""
    v = np.zeros(n)
    for k in (2, 3, 5, 8):
        v += np.sin(np.arange(n) / n * 2 * np.pi * k + rng.uniform(0, 6.3)) / k
    return v / np.abs(v).max()


def fundir(r, eje):
    """Funde la franja inicial (sobre el eje) con lo que sigue después de N: el borde final empalma con el inicial."""
    if eje == 1:
        return np.swapaxes(fundir(np.swapaxes(r, 0, 1), 0), 0, 1)
    largo = r.shape[1]
    t = np.arange(OV)[:, None] / (OV - 1) + onda(largo)[None, :] * 0.35   # 0 al empezar la franja, 1 al terminar
    t = np.clip((t - 0.5) * 1.6 + 0.5, 0, 1)
    t = t * t * (3 - 2 * t)
    sal = r[:N].copy()
    sal[:OV] = r[N:N + OV] * (1 - t[..., None]) + r[:OV] * t[..., None]
    return sal


tile = fundir(fundir(reg, 1), 0)   # primero izquierda-derecha, después arriba-abajo
srgb = np.where(tile <= 0.0031308, tile * 12.92, 1.055 * np.clip(tile, 0, None) ** (1 / 2.4) - 0.055)
srgb = np.clip(srgb, 0, 1)
print('INFO color medio sRGB', np.round(srgb.reshape(-1, 3).mean(0) * 255).astype(int))

for nombre, lado in (('suelo.webp', 768), ('suelo_movil.webp', 384)):
    rgba = np.concatenate([srgb, np.ones((N, N, 1), np.float32)], axis=2)
    im = bpy.data.images.new(nombre, N, N, alpha=False)
    im.pixels[:] = rgba.ravel()
    if lado != N:
        im.scale(lado, lado)
    path = os.path.join(OUT, nombre)
    im.filepath_raw = path
    im.file_format = 'WEBP'
    im.save(quality=80)
    print('INFO', nombre, lado, 'px,', os.path.getsize(path), 'bytes')

# vista de prueba: el mosaico repetido 3×3, para ver si se notan los cuadros
rep = np.tile(srgb, (3, 3, 1))
im = bpy.data.images.new('prueba', rep.shape[1], rep.shape[0], alpha=False)
im.pixels[:] = np.concatenate([rep, np.ones(rep.shape[:2] + (1,), np.float32)], axis=2).ravel()
im.scale(rep.shape[1] // 2, rep.shape[0] // 2)
im.filepath_raw = os.path.join(OUT, 'prueba_3x3.jpg')
im.file_format = 'JPEG'
im.save(quality=85)
