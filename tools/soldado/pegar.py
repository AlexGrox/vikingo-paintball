# uso: python -I pegar.py py313 salida.png cols img1 img2 ...
import sys; sys.path.insert(0, sys.argv[1])
from PIL import Image
out, cols, ims = sys.argv[2], int(sys.argv[3]), [Image.open(p) for p in sys.argv[4:]]
w, h = ims[0].size; rows = (len(ims) + cols - 1) // cols
H = Image.new('RGB', (cols * w, rows * h), 'white')
for i, im in enumerate(ims): H.paste(im, ((i % cols) * w, (i // cols) * h))
H.save(out)
