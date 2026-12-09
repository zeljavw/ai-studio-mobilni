"""Crta ikone aplikacije. Upotreba:
  python3 tools/gen_icons.py web                 -> icon-192.png, icon-512.png, icon-maskable-512.png
  python3 tools/gen_icons.py <mapa> --launcher   -> ic_launcher.png (192) za Android
"""
import os, sys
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


out = sys.argv[1]
os.makedirs(out, exist_ok=True)
if "--launcher" in sys.argv:
    icon(192, False).save(os.path.join(out, "ic_launcher.png"))
else:
    icon(192, False).save(os.path.join(out, "icon-192.png"))
    icon(512, False).save(os.path.join(out, "icon-512.png"))
    icon(512, True).save(os.path.join(out, "icon-maskable-512.png"))
