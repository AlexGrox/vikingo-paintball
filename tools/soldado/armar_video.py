# Pone el nombre de cada movimiento sobre sus cuadros y junta todo en un mp4.
# uso: python -I armar_video.py carpeta_py313 carpeta_vid salida.mp4
import sys, os, subprocess
sys.path.insert(0, sys.argv[1])
from PIL import Image, ImageDraw, ImageFont
vid, out = sys.argv[2], sys.argv[3]
TIT = [('correr', 'Correr con el rifle'), ('correr_apuntando', 'Correr apuntando'), ('disparar', 'Disparar quieto'),
       ('disparar_corriendo', 'Disparar corriendo'), ('saltar', 'Saltar'), ('agachado', 'Agachado'),
       ('agacharse_avanzar', 'Agacharse y avanzar'), ('caminar_agachado', 'Caminar agachado'),
       ('girar_derecha', 'Girar y apuntar a la derecha'), ('girar_izquierda', 'Girar y apuntar a la izquierda')]
font = ImageFont.truetype('C:/Windows/Fonts/arialbd.ttf', 34)
dst = os.path.join(vid, '_todo'); os.makedirs(dst, exist_ok=True)
k = 0
for i, (n, t) in enumerate(TIT):
    d = os.path.join(vid, n)
    if not os.path.isdir(d): continue
    for f in sorted(os.listdir(d)):
        im = Image.open(os.path.join(d, f)).convert('RGB'); dr = ImageDraw.Draw(im)
        txt = f'{i + 1}. {t}'
        dr.rectangle((0, 0, im.width, 56), fill=(20, 20, 20))
        dr.text((18, 10), txt, font=font, fill=(255, 255, 255))
        im.save(os.path.join(dst, f'{k:05d}.png')); k += 1
subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-framerate', '30', '-i', os.path.join(dst, '%05d.png'),
                '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', out], check=True)
print('VIDEO', out, k)
