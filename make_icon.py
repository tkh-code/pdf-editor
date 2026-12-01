# -*- coding: utf-8 -*-
"""INKLINK のアイコン（favicon.ico・icon.png・icon_192.png）を作る。py -3.12 make_icon.py

形（2026-12-01）：藍から空色へのグラデーションの角丸の四角に、白いインクの線で描いた 2 つの輪（つながる＝LINK）と、
線の終わりに置いたペン先（INK）。16px でも輪とペン先が読めるよう線を太めにする。
"""
import math
import os

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
N = 1024
C0, C1 = (74, 80, 216), (47, 155, 214)


def base():
    im = Image.new("RGBA", (N, N))
    g = Image.new("RGBA", (N, N))
    px = g.load()
    for y in range(N):
        for x in range(N):
            t = min(max((x * 0.55 + y * 0.45) / N, 0), 1)
            px[x, y] = tuple(int(C0[i] + (C1[i] - C0[i]) * t) for i in range(3)) + (255,)
    m = Image.new("L", (N, N), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, N - 1, N - 1], radius=int(N * 0.23), fill=255)
    im.paste(g, (0, 0), m)
    return im


def stroke(d, pts, w):
    for a, b in zip(pts, pts[1:]):
        d.line([a, b], fill=(255, 255, 255, 255), width=w)
    for p in pts:
        d.ellipse([p[0] - w / 2, p[1] - w / 2, p[0] + w / 2, p[1] + w / 2], fill=(255, 255, 255, 255))


def stadium(cx, cy, length, r, ang):
    pts = []
    ca, sa = math.cos(ang), math.sin(ang)
    for k, (ox, t0) in enumerate([(length / 2, -90), (-length / 2, 90)]):
        for i in range(91):
            t = math.radians(t0 + 180 * i / 90)
            x, y = ox + r * math.cos(t), r * math.sin(t)
            pts.append((cx + x * ca - y * sa, cy + x * sa + y * ca))
    return pts + pts[:1]


def make():
    im = base()
    d = ImageDraw.Draw(im)
    w = int(N * 0.072)
    ang = math.radians(-45)
    # つながった 2 つの輪（LINK）
    stroke(d, stadium(N * 0.385, N * 0.615, N * 0.20, N * 0.125, ang), w)
    stroke(d, stadium(N * 0.615, N * 0.385, N * 0.20, N * 0.125, ang), w)
    # 右下のペン先（INK）：左下へ向けたペン先と、インクの点
    tip = (N * 0.70, N * 0.80)
    a = math.radians(135)
    ux, uy = math.cos(a), math.sin(a)
    vx, vy = -uy, ux
    L, W2 = N * 0.17, N * 0.07
    bx, by = tip[0] - ux * L, tip[1] - uy * L
    back = (bx - ux * N * 0.035, by - uy * N * 0.035)
    nib = [tip, (bx + vx * W2, by + vy * W2), back, (bx - vx * W2, by - vy * W2)]
    d.polygon(nib, fill=(255, 255, 255, 255))
    d.line([tip, (bx, by)], fill=C1 + (255,), width=int(N * 0.014))
    r = N * 0.02
    d.ellipse([bx - r, by - r, bx + r, by + r], fill=C1 + (255,))
    return im


def main():
    im = make()
    im.resize((512, 512), Image.LANCZOS).save(os.path.join(HERE, "icon.png"))
    im.resize((192, 192), Image.LANCZOS).save(os.path.join(HERE, "icon_192.png"))
    im.resize((256, 256), Image.LANCZOS).save(os.path.join(HERE, "favicon.ico"), sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (256, 256)])
    print("ok")


if __name__ == "__main__":
    main()
