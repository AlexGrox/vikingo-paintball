# Pinta el chaleco (paneles, faja, tirantes, hebillas) de un color, dejando la chaqueta en camuflaje.
# Uso: python pintar_chaleco.py original.png camuflado.png islas_uv.json salida.png [negro|verde] [mascara_debug.png]
import sys, json
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
src, cam, islas, out = sys.argv[1:5]
pal = sys.argv[5] if len(sys.argv) > 5 else 'negro'
W = H = 1024
m = Image.new('L', (W, H), 0); d = ImageDraw.Draw(m)
# zonas del chaleco en la imagen del torso (px; y crece hacia el cuello)
# borde de abajo de la faja: la costura oscura entre y 132 y 165, columna por columna (suavizado)
_o = np.asarray(Image.open(src).convert('L'), np.float32)
_cols = list(range(42, 829, 5)); _ys = []    # la faja va de x 42 a 828 (afuera es chaqueta)
for x in _cols:
    seg = _o[132:166, max(0, x - 2):x + 3].mean(1)
    _ys.append(132 + int(np.argmin(seg)))
_ys = np.convolve(np.pad(_ys, 4, mode='edge'), np.ones(9) / 9, mode='valid')
BORDE = [(x, float(y) - 2.5) for x, y in zip(_cols, _ys)]
POLIS = [
    BORDE + [(828, 300), (42, 300)],                                                   # faja de la cintura
    [(98, 192), (342, 192), (334, 430), (352, 545), (300, 548), (268, 470), (150, 470), (118, 548), (58, 545), (104, 430)],   # panel de adelante + tirantes
    [(476, 200), (750, 200), (748, 470), (742, 525), (692, 528), (672, 445), (556, 445), (530, 528), (482, 525), (476, 470)],  # panel de atrás + tirantes
]
for p in POLIS: d.polygon(p, fill=255)
for t in json.load(open(islas)):
    d.polygon([(u * W, (1 - v) * H) for u, v in t], fill=255)
m = m.filter(ImageFilter.GaussianBlur(0.8))
if len(sys.argv) > 6: m.save(sys.argv[6])
a = np.asarray(m, np.float32)[..., None] / 255
o = np.asarray(Image.open(src).convert('RGB'), np.float32) / 255
c = np.asarray(Image.open(cam).convert('RGB'), np.float32) / 255
lum = (0.2126 * o[..., 0] + 0.7152 * o[..., 1] + 0.0722 * o[..., 2])
PALS = {
    'negro': [(0.00, '#050506'), (0.25, '#0e0e10'), (0.45, '#18181a'), (0.65, '#242426'), (0.85, '#333336'), (1.00, '#47474a')],
    'verde': [(0.00, '#061c0a'), (0.25, '#0b3011'), (0.45, '#114717'), (0.65, '#195f20'), (0.85, '#22772b'), (1.00, '#36913f')],
}
st = PALS[pal]
xs = [s for s, _ in st]; cols = np.array([[int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)] for _, h in st])
lo, hi = np.percentile(lum, 2), np.percentile(lum, 98); ln = np.clip((lum - lo) / (hi - lo), 0, 1)
rec = np.stack([np.interp(ln, xs, cols[:, k]) for k in range(3)], -1)
res = c * (1 - a) + rec * a
Image.fromarray((np.clip(res, 0, 1) * 255).astype(np.uint8)).save(out)
print('ok')
