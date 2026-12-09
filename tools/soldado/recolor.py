# Cambia el camuflaje gris digital por verde/marrón: cada luminosidad va a un color (mapa de degradé)
import sys
from PIL import Image
import numpy as np
src, dst = sys.argv[1], sys.argv[2]
paleta = sys.argv[3] if len(sys.argv) > 3 else 'camuflaje'
im = np.asarray(Image.open(src).convert('RGB')).astype(np.float32) / 255
L = im @ np.array([0.299, 0.587, 0.114], np.float32)
stops = [  # luminosidad (sRGB) -> color: oliva, caqui y marrón apagados (como el video)
    (0.00, '#13110b'), (0.16, '#241f15'), (0.27, '#352c1f'), (0.36, '#463a29'),
    (0.43, '#474a31'), (0.50, '#55583b'), (0.57, '#666448'), (0.64, '#7d7458'),
    (0.72, '#918468'), (1.00, '#c2b598'),
]
if paleta == 'negro':  # casco y borceguíes negros: se conserva el relieve con grises muy oscuros
    stops = [(0.00, '#050506'), (0.25, '#0e0e10'), (0.45, '#18181a'), (0.65, '#242426'), (0.85, '#333336'), (1.00, '#47474a')]
xs = np.array([s[0] for s in stops], np.float32)
cols = np.array([[int(c[i:i + 2], 16) / 255 for i in (1, 3, 5)] for _, c in stops], np.float32)
out = np.stack([np.interp(L, xs, cols[:, k]) for k in range(3)], -1)
Image.fromarray((np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8)).save(dst)
