# -*- coding: utf-8 -*-
"""Margin のアイコン（favicon.ico・icon.png・icon_192.png）を作る。py -3.12 make_icon.py

形（2026-12-01）：藍から空色へのグラデーションの角丸に、白い紙（右上を折った形）と、紙の左の余白線（Margin）、
余白に書き込む斜めのペン。16px でも紙とペンが読めるよう太めにする。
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
    W = (255, 255, 255, 255)
    # 紙（右上を折る）
    x0, y0, x1, y1, f = N * 0.25, N * 0.20, N * 0.70, N * 0.80, N * 0.12
    d.rounded_rectangle([x0, y0, x1, y1], radius=int(N * 0.04), fill=W)
    # 折った角を背景色で抜き、折り返しを薄い色で
    bg = base()
    mask = Image.new("L", (N, N), 0)
    ImageDraw.Draw(mask).polygon([(x1 - f, y0 - 4), (x1 + 4, y0 - 4), (x1 + 4, y0 + f)], fill=255)
    im.paste(bg, (0, 0), mask)
    d = ImageDraw.Draw(im)
    d.polygon([(x1 - f, y0), (x1 - f, y0 + f), (x1, y0 + f)], fill=(206, 216, 250, 255))
    # 余白線
    mx = x0 + N * 0.11
    d.line([(mx, y0 + N * 0.07), (mx, y1 - N * 0.07)], fill=C0 + (255,), width=int(N * 0.028))
    # 本文の行
    for k in range(4):
        yy = y0 + N * (0.22 + 0.10 * k)
        d.line([(mx + N * 0.07, yy), (x1 - N * (0.07 if k % 2 == 0 else 0.15), yy)], fill=(196, 204, 236, 255), width=int(N * 0.026))
    # ペン（右下から左上へ、余白に向けて）
    a = math.radians(-135)
    ux, uy = math.cos(a), math.sin(a)
    vx, vy = -uy, ux
    tip = (N * 0.47, N * 0.62)
    L, w = N * 0.40, N * 0.055
    back = (tip[0] - ux * L, tip[1] - uy * L)
    cone = (tip[0] - ux * N * 0.10, tip[1] - uy * N * 0.10)
    body = [(cone[0] + vx * w, cone[1] + vy * w), (back[0] + vx * w, back[1] + vy * w),
            (back[0] - vx * w, back[1] - vy * w), (cone[0] - vx * w, cone[1] - vy * w)]
    # 白い縁取り
    e = N * 0.03
    d.polygon([(tip[0] + ux * e * 1.6, tip[1] + uy * e * 1.6),
               (cone[0] + vx * (w + e), cone[1] + vy * (w + e)), (back[0] + vx * (w + e) - ux * e, back[1] + vy * (w + e) - uy * e),
               (back[0] - vx * (w + e) - ux * e, back[1] - vy * (w + e) - uy * e), (cone[0] - vx * (w + e), cone[1] - vy * (w + e))], fill=W)
    d.polygon(body, fill=C1 + (255,))
    d.polygon([tip, (cone[0] + vx * w, cone[1] + vy * w), (cone[0] - vx * w, cone[1] - vy * w)], fill=(40, 44, 70, 255))
    return im


def main():
    im = make()
    im.resize((512, 512), Image.LANCZOS).save(os.path.join(HERE, "icon.png"))
    im.resize((192, 192), Image.LANCZOS).save(os.path.join(HERE, "icon_192.png"))
    im.resize((256, 256), Image.LANCZOS).save(os.path.join(HERE, "favicon.ico"), sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (256, 256)])
    print("ok")


if __name__ == "__main__":
    main()
