import sys
from PIL import Image
d, tag, out = sys.argv[1:4]
a = [Image.open(f'{d}/{tag}_{n}.png').convert('RGB') for n in ['frente', 'costado', 'atras', 'diag']]
b = [Image.open(f'{d}/{tag}_{n}.png').convert('RGB') for n in ['cabeza', 'torso']]
g = Image.new('RGB', (2800, 900)); [g.paste(i, (k * 700, 0)) for k, i in enumerate(a)]
g = g.resize((1400, 450)); h = Image.new('RGB', (1400, 450 + 450)); h.paste(g, (0, 0))
h.paste(b[0].resize((350, 450)), (0, 450)); h.paste(b[1].resize((350, 450)), (350, 450))
h.paste(b[0].crop((100, 50, 600, 550)).resize((450, 450)), (700, 450)); h.save(out, quality=88)
