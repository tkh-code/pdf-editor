# 回帰試験用の見本 PDF を作る（他社の図面・個人の PDF は使わない。すべてこのスクリプトで生成）
#   python -X utf8 tests/make_samples.py        … 足りないものだけ作る
#   python -X utf8 tests/make_samples.py --all  … 全部作り直す
import os, sys, io, math, random
import pymupdf

HERE = os.path.dirname(os.path.abspath(__file__))
SAMPLES = os.path.join(HERE, 'samples')
FONT = os.path.join(HERE, '..', 'fonts', 'BIZUDGothic-Regular.ttf')   # リポジトリ同梱（OFL）
A4 = (595, 842)
A3L = (1190.55, 841.89)


def jp(page, pt, text, size=12, color=(0, 0, 0)):
    page.insert_text(pt, text, fontsize=size, fontname='bizud', fontfile=FONT, color=color)


def save(doc, name):
    p = os.path.join(SAMPLES, name)
    doc.subset_fonts()
    doc.save(p, garbage=3, deflate=True)
    doc.close()
    return p


def jp_text():
    """日本語フォント（埋め込み）の 3 ページ。文字の道具・Goodnotes 代わりの日本語確認に使う。"""
    d = pymupdf.open()
    for k in range(3):
        p = d.new_page(width=A4[0], height=A4[1])
        jp(p, (60, 80), f'見本 {k + 1} ページ目：構造計算書', 18)
        for i in range(12):
            jp(p, (60, 130 + i * 24), f'{i + 1:02d} 柱 C1 の断面算定 σ=123.4N/mm²　検定比 0.{50 + i}', 11)
        p.draw_rect(pymupdf.Rect(60, 450, 535, 750), color=(0, 0, 0), width=0.8)
        for i in range(6):
            p.draw_line((60, 450 + i * 50), (535, 450 + i * 50), color=(0.4, 0.4, 0.4), width=0.4)
    return save(d, 'jp_text.pdf')


def scan():
    """スキャン風：文字のない画像だけのページ（2 ページ）。"""
    from PIL import Image, ImageDraw, ImageFilter
    d = pymupdf.open()
    rnd = random.Random(3)
    for k in range(2):
        W, H = 1240, 1754   # A4 150dpi
        im = Image.new('L', (W, H), 245)
        dr = ImageDraw.Draw(im)
        for i in range(40):
            y = 150 + i * 36
            dr.line((120, y, 1120 - rnd.randint(0, 400), y), fill=60, width=3)
        dr.rectangle((150, 1300, 1100, 1650), outline=30, width=4)
        im = im.rotate(0.6, fillcolor=245).filter(ImageFilter.GaussianBlur(0.8))
        px = im.load()
        for _ in range(20000):
            x, y = rnd.randrange(W), rnd.randrange(H)
            px[x, y] = rnd.randint(150, 235)
        b = io.BytesIO(); im.save(b, 'JPEG', quality=55)
        p = d.new_page(width=A4[0], height=A4[1])
        p.insert_image(p.rect, stream=b.getvalue())
    return save(d, 'scan.pdf')


def many(n, name):
    d = pymupdf.open()
    for k in range(n):
        p = d.new_page(width=A4[0], height=A4[1])
        jp(p, (60, 80), f'{k + 1} / {n} ページ', 24)
        p.draw_rect(pymupdf.Rect(60, 120, 535, 780), color=(0.2, 0.2, 0.2), width=0.6)
        for i in range(8):
            p.draw_line((60, 160 + i * 70), (535, 160 + i * 70), color=(0.6, 0.6, 0.6), width=0.3)
    return save(d, name)


def rotate90():
    """/Rotate 90 のページ（1 ページ目 90 度、2 ページ目 270 度、3 ページ目回転なし）。中身は横長に見える。"""
    d = pymupdf.open()
    for rot in (90, 270, 0):
        p = d.new_page(width=A4[0], height=A4[1])
        p.set_rotation(rot)
        jp(p, (80, 100), f'回転 {rot} 度のページ', 20)
        p.draw_rect(pymupdf.Rect(50, 50, 300, 200), color=(0, 0, 1), width=1)
    return save(d, 'rotate90.pdf')


def cropbox():
    """CropBox が MediaBox からずれたページ（左下が原点でない）。"""
    d = pymupdf.open()
    for k in range(2):
        p = d.new_page(width=700, height=950)
        jp(p, (90, 140), f'CropBox がずれたページ {k + 1}', 18)
        p.draw_rect(pymupdf.Rect(80, 160, 400, 400), color=(0, 0.5, 0), width=1)
        p.set_cropbox(pymupdf.Rect(40, 55, 640, 905))   # 画面座標（上が 0）で指定。PDF では [40 45 640 895]
    return save(d, 'cropbox.pdf')


def a3_landscape():
    """A3 横の図面風（線 2 万本）。拡大・線の絵（bake）の試験に使う。"""
    d = pymupdf.open()
    p = d.new_page(width=A3L[0], height=A3L[1])
    rnd = random.Random(7)
    sh = p.new_shape()
    for i in range(20000):
        x, y = rnd.uniform(30, 1160), rnd.uniform(30, 810)
        a = rnd.uniform(0, math.pi)
        L = rnd.uniform(3, 40)
        sh.draw_line((x, y), (x + L * math.cos(a), y + L * math.sin(a)))
    sh.finish(color=(0.15, 0.15, 0.15), width=0.25)
    sh.commit()
    p.draw_rect(pymupdf.Rect(20, 20, A3L[0] - 20, A3L[1] - 20), color=(0, 0, 0), width=1.5)
    jp(p, (A3L[0] - 300, A3L[1] - 40), '見本図面 A3 横 S=1/100', 14)
    return save(d, 'a3_landscape.pdf')


def toc():
    """目次つき 5 ページ（段 2 まで）。"""
    d = pymupdf.open()
    for k in range(5):
        p = d.new_page(width=A4[0], height=A4[1])
        jp(p, (60, 80), f'目次の見本 {k + 1}', 18)
    d.set_toc([[1, '第1章 概要', 1], [2, '1.1 目的', 2], [2, '1.2 範囲', 2], [1, '第2章 設計', 4]])
    return save(d, 'toc.pdf')


def multi12():
    """A4 横 12 ページ（ほかのページへ貼る・タブ切替の試験用）。"""
    d = pymupdf.open()
    for k in range(12):
        p = d.new_page(width=842, height=595)
        jp(p, (60, 80), f'横長 {k + 1}', 18)
        p.draw_line((60, 100), (780, 100), color=(0, 0, 0), width=0.5)
    return save(d, 'multi12.pdf')


MAKERS = {'jp_text.pdf': jp_text, 'scan.pdf': scan, 'p500.pdf': lambda: many(500, 'p500.pdf'),
          'p100.pdf': lambda: many(100, 'p100.pdf'), 'rotate90.pdf': rotate90, 'cropbox.pdf': cropbox,
          'a3_landscape.pdf': a3_landscape, 'toc.pdf': toc, 'multi12.pdf': multi12}


def ensure(force=False):
    os.makedirs(SAMPLES, exist_ok=True)
    made = []
    for name, fn in MAKERS.items():
        if force or not os.path.exists(os.path.join(SAMPLES, name)):
            fn(); made.append(name)
    return made


if __name__ == '__main__':
    m = ensure('--all' in sys.argv)
    for n in MAKERS:
        p = os.path.join(SAMPLES, n)
        print(f'{n:18s} {os.path.getsize(p) // 1024:6d} KB', '（作成）' if n in m else '')
