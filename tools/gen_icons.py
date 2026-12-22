"""Crta ikone aplikacije. Upotreba:
  python3 tools/gen_icons.py web                 -> icon-192.png, icon-512.png, icon-maskable-512.png
  python3 tools/gen_icons.py <mapa> --launcher   -> ic_launcher.png (192) za Android
"""
import math, os, sys
from PIL import Image, ImageDraw, ImageFilter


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


# ---- ikona za V2: neonski šesterokut sa znakom "ΛI" na tamnoj podlozi
N = 1024                       # radna veličina; znak stane unutar sigurne zone Androidove prilagodljive ikone
CYAN, VIOLET = (34, 231, 255), (168, 85, 247)


def v2_background():
    near, far = (30, 27, 75), (5, 6, 18)
    mask = Image.radial_gradient("L").resize((N, N))           # 0 u sredini, raste prema rubu
    mask = mask.point(lambda v: min(255, int(v * 1.5)))
    return Image.composite(Image.new("RGB", (N, N), far), Image.new("RGB", (N, N), near), mask).convert("RGBA")


def v2_gradient():
    """Prijelaz cijan -> ljubičasta po dijagonali."""
    ramp = Image.linear_gradient("L").resize((N * 2, N * 2)).rotate(45).crop((N // 2, N // 2, N // 2 + N, N // 2 + N))
    ramp = ramp.point(lambda v: max(0, min(255, int((v - 128) * 2.1 + 128))))
    return Image.composite(Image.new("RGB", (N, N), VIOLET), Image.new("RGB", (N, N), CYAN), ramp)


def v2_mark():
    """Prozirni sloj sa znakom i sjajem."""
    mask = Image.new("L", (N, N), 0)
    d = ImageDraw.Draw(mask)
    c = N / 2

    def line(points, width):
        d.line(points, fill=255, width=width, joint="curve")
        for x, y in (points[0], points[-1]):
            d.ellipse([x - width / 2, y - width / 2, x + width / 2, y + width / 2], fill=255)

    hexagon = [(c + 290 * math.cos(math.radians(a)), c + 290 * math.sin(math.radians(a))) for a in range(-90, 271, 60)]
    line(hexagon + [hexagon[1]], 20)
    for x, y in hexagon[:6]:                                   # čvorovi na vrhovima
        d.ellipse([x - 27, y - 27, x + 27, y + 27], fill=255)
    line([(c - 150, c + 115), (c - 45, c - 120), (c + 60, c + 115)], 54)     # Λ
    line([(c + 140, c - 25), (c + 140, c + 115)], 54)                        # I
    d.ellipse([c + 108, c - 128, c + 172, c - 64], fill=255)

    color = v2_gradient()
    out = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    for radius, strength in ((46, 1.5), (16, 0.9)):            # široki i uski sjaj
        glow = color.convert("RGBA")
        glow.putalpha(mask.filter(ImageFilter.GaussianBlur(radius)).point(lambda v: min(255, int(v * strength))))
        out.alpha_composite(glow)
    core = Image.blend(color, Image.new("RGB", (N, N), (255, 255, 255)), 0.45).convert("RGBA")
    core.putalpha(mask)
    out.alpha_composite(core)
    framed = Image.new("RGBA", (N, N), (0, 0, 0, 0))            # malo zraka oko znaka u okrugloj ikoni
    k = int(N * 0.9)
    framed.alpha_composite(out.resize((k, k), Image.LANCZOS), ((N - k) // 2, (N - k) // 2))
    return framed


def icon_v2(size):
    """Puna kvadratna ikona (web i stariji Android)."""
    img = v2_background()
    img.alpha_composite(v2_mark())
    return img.convert("RGB").resize((size, size), Image.LANCZOS)


out = sys.argv[1]
os.makedirs(out, exist_ok=True)
if "--v2" in sys.argv:
    if "--launcher" in sys.argv:
        icon_v2(192).save(os.path.join(out, "ic_launcher.png"))
        # slojevi prilagodljive ikone (Android 8+), 108 dp = 432 px
        v2_background().resize((432, 432), Image.LANCZOS).save(os.path.join(out, "ic_launcher_background.png"))
        v2_mark().resize((432, 432), Image.LANCZOS).save(os.path.join(out, "ic_launcher_foreground.png"))
    else:
        icon_v2(192).save(os.path.join(out, "icon-192.png"))
        icon_v2(512).save(os.path.join(out, "icon-512.png"))
elif "--launcher" in sys.argv:
    icon(192, False).save(os.path.join(out, "ic_launcher.png"))
else:
    icon(192, False).save(os.path.join(out, "icon-192.png"))
    icon(512, False).save(os.path.join(out, "icon-512.png"))
    icon(512, True).save(os.path.join(out, "icon-maskable-512.png"))
