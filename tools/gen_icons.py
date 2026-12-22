"""Crta ikone aplikacije. Upotreba:
  python3 tools/gen_icons.py web                 -> icon-192.png, icon-512.png, icon-maskable-512.png
  python3 tools/gen_icons.py <mapa> --launcher   -> ic_launcher.png (192) za Android
"""
import math, os, sys
from PIL import Image, ImageDraw


def icon(size, maskable):
    img = Image.new("RGB", (size, size), (11, 15, 23))
    d = ImageDraw.Draw(img)
    for y in range(size):
        t = y / size
        d.line([(0, y), (size, y)], fill=(int(24 + 20 * t), int(34 + 10 * t), int(60 + 40 * t)))
    s = size * (0.62 if maskable else 0.8)
    o = (size - s) / 2
    d.rounded_rectangle([o, o, o + s, o + s], radius=s * 0.24, fill=(56, 189, 248))
    cx = size / 2
    top = o + s * 0.2
    bot = o + s * 0.8
    w = s * 0.26
    d.line([(cx - w, bot), (cx, top), (cx + w, bot)], fill=(11, 15, 23), width=int(s * 0.11), joint="curve")
    d.line([(cx - w * 0.55, o + s * 0.62), (cx + w * 0.55, o + s * 0.62)], fill=(11, 15, 23), width=int(s * 0.09))
    r = s * 0.07
    px = o + s * 0.82
    py = o + s * 0.2
    d.ellipse([px - r, py - r, px + r, py + r], fill=(250, 204, 21))
    return img


def icon_v2(size):
    """V2: bijeli četverokraki bljesak na plavoj podlozi (unutar sigurne zone za maskable)."""
    big = size * 4
    img = Image.new("RGB", (big, big), (59, 91, 219))
    d = ImageDraw.Draw(img)
    def star(cx, cy, r):
        pts = []
        for i in range(400):
            a = 2 * math.pi * i / 400
            c, s = math.cos(a), math.sin(a)
            pts.append((cx + r * math.copysign(abs(c) ** 3, c), cy + r * math.copysign(abs(s) ** 3, s)))
        d.polygon(pts, fill=(255, 255, 255))
    star(big * 0.47, big * 0.53, big * 0.30)
    star(big * 0.69, big * 0.31, big * 0.11)
    return img.resize((size, size), Image.LANCZOS)


out = sys.argv[1]
os.makedirs(out, exist_ok=True)
if "--v2" in sys.argv:
    if "--launcher" in sys.argv:
        icon_v2(192).save(os.path.join(out, "ic_launcher.png"))
    else:
        icon_v2(192).save(os.path.join(out, "icon-192.png"))
        icon_v2(512).save(os.path.join(out, "icon-512.png"))
elif "--launcher" in sys.argv:
    icon(192, False).save(os.path.join(out, "ic_launcher.png"))
else:
    icon(192, False).save(os.path.join(out, "icon-192.png"))
    icon(512, False).save(os.path.join(out, "icon-512.png"))
    icon(512, True).save(os.path.join(out, "icon-maskable-512.png"))
