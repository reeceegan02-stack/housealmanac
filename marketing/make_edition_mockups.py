"""Listing photos for the newer prints, from the sample artwork in marketing/samples/ (fictional Anita Street / Sam & Alex).
Run from marketing/: python3 make_edition_mockups.py"""
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
rng = np.random.default_rng(3)
OUT = 'mockups/'

def wall(w, h, base=(233, 228, 218), light=(1.04, 0.93)):
    y = np.linspace(0, 1, h)[:, None]; x = np.linspace(0, 1, w)[None, :]
    g = light[0] - (light[0] - light[1]) * (0.6 * y + 0.4 * np.abs(x - 0.35))
    a = np.stack([np.clip(c * g + rng.normal(0, 2.2, (h, w)), 0, 255) for c in base], -1)
    return Image.fromarray(a.astype('uint8'))

def frame(img, ph, moulding=0.055, colour=(28, 26, 24)):
    pw = int(ph * img.width / img.height); p = img.resize((pw, ph), Image.LANCZOS); m = int(ph * moulding)
    W, H = pw + 2 * m, ph + 2 * m
    f = Image.new('RGB', (W, H), colour); d = ImageDraw.Draw(f)
    hi = tuple(min(255, c + 38) for c in colour); lo = tuple(max(0, c - 12) for c in colour)
    d.polygon([(0, 0), (W, 0), (W - m, m), (m, m)], fill=hi)
    d.polygon([(0, 0), (m, m), (m, H - m), (0, H)], fill=tuple(min(255, c + 20) for c in colour))
    d.polygon([(0, H), (m, H - m), (W - m, H - m), (W, H)], fill=lo)
    f.paste(p, (m, m))
    gl = Image.new('L', (W, H), 0)
    ImageDraw.Draw(gl).polygon([(int(W * .55), m), (int(W * .78), m), (int(W * .32), H - m), (int(W * .09), H - m)], fill=16)
    return Image.composite(Image.new('RGB', (W, H), (255, 255, 255)), f, gl.filter(ImageFilter.GaussianBlur(30)))

def shadow(canvas, obj, xy, off=(14, 26), blur=28, alpha=110):
    x, y = xy; w, h = obj.size
    sh = Image.new('L', canvas.size, 0); ImageDraw.Draw(sh).rectangle([x + off[0], y + off[1], x + w + off[0], y + h + off[1]], fill=alpha)
    canvas.paste(Image.new('RGB', canvas.size, (40, 32, 24)), (0, 0), sh.filter(ImageFilter.GaussianBlur(blur)))
    canvas.paste(obj, xy)

def on_wall(src, name, frame_colour=(28, 26, 24), wall_base=(233, 228, 218)):
    W = H = 2000; c = wall(W, H, wall_base); d = ImageDraw.Draw(c); top = 1640
    d.rectangle([0, top, W, H], fill=(176, 134, 92)); d.rectangle([0, top, W, top + 14], fill=(205, 166, 121))
    for k in range(0, W, 6):
        s = int(rng.normal(0, 6)); d.line([(k, top + 16), (k, H)], fill=(176 + s, 134 + s, 92 + s))
    fr = frame(src, 1200, colour=frame_colour); x = (W - fr.width) // 2; y = top - fr.height - 140
    shadow(c, fr, (x, y)); d = ImageDraw.Draw(c)
    d.rectangle([1520, top - 110, 1720, top - 74], fill=(64, 74, 66)); d.rectangle([1530, top - 74, 1710, top - 36], fill=(186, 170, 140)); d.rectangle([1515, top - 36, 1725, top], fill=(120, 58, 44))
    vx = 330; d.ellipse([vx - 78, top - 195, vx + 78, top - 8], fill=(214, 206, 192)); d.rectangle([vx - 38, top - 235, vx + 38, top - 150], fill=(214, 206, 192))
    for a, b, col in [(-30, -500, (96, 112, 80)), (25, -460, (108, 124, 88)), (0, -540, (84, 100, 70))]:
        d.line([(vx, top - 225), (vx + a * 3, top + b)], fill=(90, 80, 60), width=5); d.ellipse([vx + a * 3 - 38, top + b - 26, vx + a * 3 + 38, top + b + 26], fill=col)
    c.filter(ImageFilter.GaussianBlur(0.4)).save(OUT + name, quality=90)

def flat(src, name, base=(214, 205, 190)):
    W, H = 2000, 2000; c = wall(W, H, base, (1.03, 0.95)); ph = 1760; pw = int(ph * src.width / src.height)
    p = src.resize((pw, ph), Image.LANCZOS); shadow(c, p, ((W - pw) // 2, (H - ph) // 2), off=(10, 16), blur=18, alpha=90)
    c.save(OUT + name, quality=90)

def detail(src, box, name):
    w, h = src.size; crop = src.crop((int(box[0] * w), int(box[1] * h), int(box[2] * w), int(box[3] * h)))
    crop = crop.resize((2000, int(2000 * crop.height / crop.width)), Image.LANCZOS); crop.save(OUT + name, quality=90)

S = 'samples/'
for key, file, col, wb in [('grewup', 'grewup-sage.jpg', (242, 240, 234), (222, 226, 216)), ('thennow', 'thennow-modern.jpg', (28, 26, 24), (233, 228, 218)), ('ourstory', 'ourstory-heritage.jpg', (176, 142, 100), (228, 226, 220))]:
    src = Image.open(S + file).convert('RGB')
    on_wall(src, f'{key}_01_framed_on_wall.jpg', frame_colour=col, wall_base=wb)
    flat(src, f'{key}_02_print.jpg')
    detail(src, (0.03, 0.03, 0.97, 0.52), f'{key}_03_detail_top.jpg')
    detail(src, (0.03, 0.50, 0.97, 0.99), f'{key}_04_detail_bottom.jpg')
print('mockups written')
