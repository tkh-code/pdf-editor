# -*- coding: utf-8 -*-
"""very goodnote のアイコン（favicon.ico・icon.png・icon_192.png）を作る。py -3.12 make_icon.py

形（2026-12-01）：藍から空色へのグラデーションの角丸に、紙を 2 枚（後ろは半透明＝相手、前は白＝自分）。
前の紙に手書きの線を書き、その先に琥珀色の万年筆のペン先。2 倍で描いて縮小し、縁をなめらかにする。
"""
import math
import os

from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
N = 2048
C0, C1 = (43, 93, 155), (43, 93, 155)   # v1.0.87：グラデーションをやめて強調色 1 色（#2B5D9B）
NAVY = (34, 38, 92)
AMBER, AMBER2 = (255, 186, 72), (236, 140, 40)


def grad(c0, c1, k=(0.55, 0.45)):
    import numpy as np
    yy, xx = np.mgrid[0:N, 0:N] / N
    g = Image.fromarray((np.clip(xx * k[0] + yy * k[1], 0, 1) * 255).astype("uint8"), "L")
    a = Image.new("RGB", (N, N), c0)
    b = Image.new("RGB", (N, N), c1)
    return Image.composite(b, a, g).convert("RGBA")


def rounded_mask(r):
    m = Image.new("L", (N, N), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, N - 1, N - 1], radius=int(N * r), fill=255)
    return m


def sheet(cx, cy, w, h, ang, fill, shadow=0):
    """回転した角丸の紙を 1 枚、透明レイヤに描く"""
    lay = Image.new("RGBA", (N, N))
    d = ImageDraw.Draw(lay)
    d.rounded_rectangle([cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2], radius=int(N * 0.035), fill=fill)
    lay = lay.rotate(ang, center=(cx, cy), resample=Image.BICUBIC)
    if shadow:
        a = lay.split()[3].point(lambda v: int(v * shadow))
        sh = Image.new("RGBA", (N, N), (20, 24, 80, 0))
        sh.putalpha(a)
        sh = sh.transform((N, N), Image.AFFINE, (1, 0, 0, 0, 1, -N * 0.018)).filter(ImageFilter.GaussianBlur(N * 0.02))
        return sh, lay
    return None, lay


def rot(pts, ang, o):
    c, s = math.cos(ang), math.sin(ang)
    return [(o[0] + x * c - y * s, o[1] + x * s + y * c) for x, y in pts]


def make():
    im = Image.new("RGBA", (N, N))
    im.paste(grad(C0, C1), (0, 0), rounded_mask(0.225))
    # 後ろの紙（相手）
    _, back = sheet(N * 0.44, N * 0.47, N * 0.44, N * 0.56, 11, (255, 255, 255, 95))
    im.alpha_composite(back)
    # 前の紙（自分）
    sh, front = sheet(N * 0.50, N * 0.52, N * 0.44, N * 0.56, -6, (255, 255, 255, 255), shadow=0.35)
    im.alpha_composite(sh)
    im.alpha_composite(front)
    d = ImageDraw.Draw(im)
    # 手書きの線（なめらかな波）
    pts = []
    x0, x1, yb = N * 0.34, N * 0.555, N * 0.665
    for i in range(1201):
        t = i / 1200
        x = x0 + (x1 - x0) * t
        y = yb - N * 0.035 * math.sin(t * math.pi * 2.5) - N * 0.02 * t
        pts.append((x, y))
    w = int(N * 0.028)
    for p in pts:
        d.ellipse([p[0] - w / 2, p[1] - w / 2, p[0] + w / 2, p[1] + w / 2], fill=C0 + (255,))
    # 万年筆のペン先（先端が線の終わり、右上へ伸びる）
    tip = pts[-1]
    L, W = N * 0.34, N * 0.16
    ang = math.radians(45)  # ローカルの上（-y）を右上へ
    body = [(0, 0), (0.16 * W, -0.12 * L), (0.40 * W, -0.40 * L), (0.50 * W, -0.58 * L), (0.44 * W, -0.74 * L),
            (0.44 * W, -0.86 * L), (-0.44 * W, -0.86 * L), (-0.44 * W, -0.74 * L), (-0.50 * W, -0.58 * L),
            (-0.40 * W, -0.40 * L), (-0.16 * W, -0.12 * L)]
    collar = [(0.46 * W, -0.86 * L), (0.46 * W, -1.0 * L), (-0.46 * W, -1.0 * L), (-0.46 * W, -0.86 * L)]
    # 白い縁取り（紙の外でも背景から浮くように）
    e = N * 0.022
    outline = [(0, e * 1.4)] + [(x + math.copysign(e, x) if x else x, y) for x, y in body[1:6]] + \
              [(0.46 * W + e, -1.0 * L - e), (-0.46 * W - e, -1.0 * L - e)] + \
              [(x + math.copysign(e, x) if x else x, y) for x, y in body[6:]]
    d.polygon(rot(outline, ang, tip), fill=(255, 255, 255, 255))
    d.polygon(rot(body, ang, tip), fill=AMBER + (255,))
    # 右半分を少し濃くして立体感
    d.polygon(rot([(0, 0), (0.16 * W, -0.12 * L), (0.40 * W, -0.40 * L), (0.50 * W, -0.58 * L), (0.44 * W, -0.74 * L),
                   (0.44 * W, -0.86 * L), (0, -0.86 * L)], ang, tip), fill=AMBER2 + (255,))
    d.polygon(rot(collar, ang, tip), fill=NAVY + (255,))
    # スリットと空気穴
    sw = N * 0.012
    d.polygon(rot([(-sw / 2, -0.06 * L), (sw / 2, -0.06 * L), (sw / 2, -0.50 * L), (-sw / 2, -0.50 * L)], ang, tip), fill=NAVY + (255,))
    hc = rot([(0, -0.55 * L)], ang, tip)[0]
    r = W * 0.085
    d.ellipse([hc[0] - r, hc[1] - r, hc[0] + r, hc[1] + r], fill=NAVY + (255,))
    # 角丸の外を切る
    im.putalpha(Image.composite(im.split()[3], Image.new("L", (N, N), 0), rounded_mask(0.225)))
    return im


def main():
    im = make()
    im.resize((512, 512), Image.LANCZOS).save(os.path.join(HERE, "icon.png"))
    im.resize((192, 192), Image.LANCZOS).save(os.path.join(HERE, "icon_192.png"))
    im.resize((256, 256), Image.LANCZOS).save(os.path.join(HERE, "favicon.ico"), sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (256, 256)])
    print("ok")


if __name__ == "__main__":
    main()
