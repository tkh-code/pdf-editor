TITLE = '往復：書き込み→「平らに保存」「注釈として保存」→開き直し（通常・/Rotate 90・270・CropBox ずれ）'
TIMEOUT = 600
import os, math
import pymupdf
from lib import sample, open_pdf, export_pdf, page_box, Pen

TOL = 0.5   # 位置の許容（pt）

# 見た目（画面）の座標で置く書き込み。小数 2 桁。色は種類ごとに変えて、平らに保存した PDF の図形から探せるようにする
ANNS = [
    {'type': 'ink', 'v': 3, 'pen': False, 'points': [[80.25, 60.5, 0.5], [120.5, 90.25, 0.5], [160.75, 70, 0.5], [200, 100.5, 0.5]],
     'color': '#0033cc', 'width': 2.5},
    {'type': 'ink', 'hl': True, 'points': [[80, 150], [250.5, 150]], 'color': '#ffe600', 'width': 10, 'opacity': 0.4},
    {'type': 'text', 'text': '往復の文字', 'font': 'gothic', 'size': 14, 'color': '#e00000', 'x': 80.5, 'y': 200.25},
    {'type': 'note', 'text': '付箋', 'font': 'gothic', 'size': 12, 'color': '#000000', 'fill': '#fff59d', 'x': 300.5, 'y': 200, 'w': 0, 'h': 0},
    {'type': 'rect', 'x': 80.5, 'y': 260.25, 'w': 120.5, 'h': 60.75, 'color': '#008800', 'width': 1.5, 'fill': ''},
    {'type': 'ellipse', 'x': 250, 'y': 260, 'w': 100.5, 'h': 50, 'color': '#aa00aa', 'width': 2, 'fill': ''},
    {'type': 'line', 'x1': 80, 'y1': 360.5, 'x2': 220.25, 'y2': 380, 'color': '#ff6600', 'width': 1.25},
    {'type': 'arrow', 'x1': 250, 'y1': 360, 'x2': 380.5, 'y2': 400.25, 'color': '#006699', 'width': 2},
    {'type': 'highlight', 'x': 80, 'y': 420, 'w': 150.5, 'h': 14.25, 'color': '#66ff66', 'opacity': 0.35},
]
PUT = """(arg=>{const [i,list]=arg;const p=S.pages[i];for(const a of list){const o={id:nid(),layer:'',...JSON.parse(JSON.stringify(a))};if(o.type==='note')fitStamp(o);p.anns.push(o)}
  renderAll();return p.anns.length})"""
GET = "(i=>JSON.parse(JSON.stringify(S.pages[i].anns)))"


def rgb(h):
    h = h.lstrip('#')
    return tuple(int(h[k:k + 2], 16) / 255 for k in (0, 2, 4))


def near(a, b, t=0.02):
    return a is not None and b is not None and all(abs(x - y) <= t for x, y in zip(a, b))


def d(a, b):
    return max(abs(x - y) for x, y in zip(a, b))


def key(a):
    if a['type'] == 'ink':
        return 'hl' if a.get('hl') else ('pen' if a.get('pen') else 'ink')
    return a['type']


def pos(a):
    """比べる位置（pt）"""
    t = a['type']
    if t == 'ink':
        P = a['points']
        return [P[0][0], P[0][1], P[-1][0], P[-1][1]]
    if t in ('line', 'arrow'):
        return [a['x1'], a['y1'], a['x2'], a['y2']]
    return [a['x'], a['y']] + ([a['w'], a['h']] if t in ('rect', 'ellipse', 'highlight') else [])


def compare_app(T, tag, orig, back):
    """開き直した書き込みを元と比べる（位置 ±0.5pt・色・太さ・透明度・種類）"""
    ob = {}
    for a in back:
        ob.setdefault(key(a), []).append(a)
    for a in orig:
        k = key(a)
        lst = ob.get(k) or []
        if not lst and k == 'pen':
            lst = ob.get('ink') or []   # 筆圧が落ちてふつうの手書きで戻ったときは、位置・色はそちらで比べる（筆圧は最後に NG）
        if not lst:
            T.ok(False, f'{tag} {k}：開き直すと戻る（種類）', [x['type'] for x in back])
            continue
        b = lst.pop(0)
        dp = d(pos(a), pos(b)) if len(pos(a)) == len(pos(b)) else 99
        T.ok(dp <= TOL, f'{tag} {k}：位置 ±{TOL}pt', {'元': [round(v, 2) for v in pos(a)], '戻り': [round(v, 2) for v in pos(b)]})
        if a['type'] == 'ink' and len(a['points']) == len(b['points']):
            dm = max(d(p[:2], q[:2]) for p, q in zip(a['points'], b['points']))
            T.ok(dm <= TOL, f'{tag} {k}：途中の点もすべて ±{TOL}pt（{len(a["points"])} 点）', round(dm, 3))
        elif a['type'] == 'ink':
            T.ok(k == 'hl', f'{tag} {k}：点の数が同じ', [len(a['points']), len(b['points'])])
        T.ok(str(a.get('color', '')).lower() == str(b.get('color', '')).lower(), f'{tag} {k}：色', [a.get('color'), b.get('color')])
        if 'width' in a and a['type'] not in ('text', 'note', 'highlight'):
            T.ok(abs(float(a['width']) - float(b.get('width') or 0)) <= 0.05, f'{tag} {k}：太さ', [a['width'], b.get('width')])
        if a.get('opacity') is not None:
            T.ok(abs(float(a['opacity']) - float(b.get('opacity') or 1)) <= 0.02, f'{tag} {k}：透明度', [a['opacity'], b.get('opacity')])
        if a['type'] in ('text', 'note'):
            T.ok(a['text'] == b.get('text') and abs(a['size'] - float(b.get('size') or 0)) <= 0.1, f'{tag} {k}：文字と大きさ', [b.get('text'), b.get('size')])
        if a['type'] == 'note':
            T.ok(str(a['fill']).lower() == str(b.get('fill', '')).lower(), f'{tag} note：付箋の色', [a['fill'], b.get('fill')])
        if k == 'pen':
            pb = [len(q) for q in b['points'][:3]]
            T.ok(b.get('pen') and pb and pb[0] == 3, f'{tag} 手書き（筆圧）：筆圧つきで戻る', {'pen': b.get('pen'), '点の要素数': pb})


def check_annot_file(T, tag, path, pi, orig):
    """注釈として保存した PDF を PyMuPDF で直接見る（見た目の座標 = 注釈の座標 × rotation_matrix）"""
    page = pymupdf.open(path)[pi]
    m = page.rotation_matrix
    by = {}
    for an in page.annots():
        by.setdefault(an.type[1], []).append(an)
    want = {'Ink': 2 + any(key(x) == 'pen' for x in orig), 'FreeText': 2, 'Square': 1, 'Circle': 1, 'Line': 2, 'Highlight': 1}
    got = {k: len(by.get(k, [])) for k in want}
    T.ok(got == want, f'{tag} 注釈の種類と数（PDF の中）', got)
    sq = (by.get('Square') or [None])[0]
    if sq:
        a = [x for x in orig if x['type'] == 'rect'][0]
        w = float(sq.border.get('width', 0))
        r = sq.rect * m
        r = [r.x0 + w / 2, r.y0 + w / 2, r.width - w, r.height - w]
        T.ok(d(r, pos(a)) <= TOL, f'{tag} 四角の注釈の位置が見た目の座標と合う（PDF の中）', [[round(v, 2) for v in r], pos(a)])
    ln = by.get('Line') or []
    if ln:
        a = [x for x in orig if x['type'] == 'line'][0]
        v = [pymupdf.Point(p) * m for p in ln[0].vertices]
        T.ok(d([v[0].x, v[0].y, v[-1].x, v[-1].y], pos(a)) <= TOL, f'{tag} 線の注釈の端点（PDF の中）', [[round(q.x, 2), round(q.y, 2)] for q in v])
    pen = [x for x in orig if key(x) == 'pen']
    ink = [an for an in by.get('Ink', []) if an.opacity is None or an.opacity >= 0.95 or an.opacity < 0]
    if pen and ink:
        ok = any(an.info.get('subject', '').startswith('vgn') or 'pressure' in an.info.get('subject', '') for an in ink)
        T.ok(ok, f'{tag} 筆圧の手書きに「このソフト用の印」がある（docs §4）', [an.info.get('subject') for an in ink])


def check_flat_file(T, tag, path, pi, orig):
    """平らに保存した PDF：注釈は無く、ページの図形・文字として正しい位置・色・太さ・透明度で入っている"""
    page = pymupdf.open(path)[pi]
    m = page.rotation_matrix
    T.ok(len(list(page.annots())) == 0, f'{tag} 注釈が残っていない（焼き込み）')
    drs = page.get_drawings()

    def find(col, fill=False):
        c = rgb(col)
        return [x for x in drs if near(x.get('fill' if fill else 'color'), c)]

    def find_any(col):
        return find(col) or find(col, True)

    def vr(r):
        r = pymupdf.Rect(r) * m
        return [r.x0, r.y0, r.x1, r.y1]

    for a in orig:
        k = key(a)
        t = a['type']
        if t in ('text', 'note'):
            continue
        if k == 'pen':
            L = find(a['color'], True)
            if not L:
                T.ok(False, f'{tag} 平ら {k}：図形がある')
                continue
            r = vr(L[0]['rect'])
            xs = [p[0] for p in a['points']]
            ys = [p[1] for p in a['points']]
            T.ok(r[0] <= min(xs) + TOL and r[1] <= min(ys) + TOL and r[2] >= max(xs) - TOL and r[3] >= max(ys) - TOL
                 and d(r, [min(xs), min(ys), max(xs), max(ys)]) <= 6, f'{tag} 平ら 手書き（筆圧）：輪郭が線の点を囲む', [[round(v, 2) for v in r]])
            continue
        fill = t in ('highlight',)
        L = find(a['color'], fill)
        if not L and t == 'ink':   # v:3 の手書きは筆圧なしでも輪郭の塗りで焼く
            L = find(a['color'], True)
            if L:
                r = vr(L[0]['rect'])
                xs = [p[0] for p in a['points']]
                ys = [p[1] for p in a['points']]
                exp = [min(xs) - a['width'] / 2, min(ys) - a['width'] / 2, max(xs) + a['width'] / 2, max(ys) + a['width'] / 2]
                T.ok(d(r, exp) <= TOL + 0.3, f'{tag} 平ら {k}：輪郭（線の点±太さ/2）の位置 ±{TOL}pt（＋丸めの 0.3）', {'元': [round(v, 2) for v in exp], 'PDF': [round(v, 2) for v in r]})
                continue
        if not L:
            T.ok(False, f'{tag} 平ら {k}：その色の図形がある', a['color'])
            continue
        g = L[0]
        r = vr(g['rect'])
        if t == 'ink':
            xs = [p[0] for p in a['points']]
            ys = [p[1] for p in a['points']]
            exp = [min(xs), min(ys), max(xs), max(ys)]
        elif t in ('line', 'arrow'):
            it = g['items'][0]
            p, q = it[1] * m, it[2] * m
            r = [p.x, p.y, q.x, q.y]
            exp = pos(a)
        else:
            exp = [a['x'], a['y'], a['x'] + a['w'], a['y'] + a['h']]
        T.ok(d(r, exp) <= TOL, f'{tag} 平ら {k}：位置 ±{TOL}pt', {'元': [round(v, 2) for v in exp], 'PDF': [round(v, 2) for v in r]})
        if t != 'highlight':
            T.ok(abs((g.get('width') or 0) - a['width']) <= 0.05, f'{tag} 平ら {k}：太さ', [a['width'], g.get('width')])
        if a.get('opacity') is not None:
            op = g.get('fill_opacity') if fill else g.get('stroke_opacity')
            T.ok(op is not None and abs(op - a['opacity']) <= 0.02, f'{tag} 平ら {k}：透明度', [a['opacity'], op])
    # 文字・付箋
    spans = [s for b in page.get_text('dict')['blocks'] for l in b.get('lines', []) for s in l['spans']]
    for a in [x for x in orig if x['type'] in ('text', 'note')]:
        s = [x for x in spans if a['text'] in x['text']]
        if not s:
            T.ok(False, f'{tag} 平ら {a["type"]}：文字が入っている', a['text'])
            continue
        s = s[0]
        o = pymupdf.Point(s['origin']) * m
        T.ok(abs(s['size'] - a['size']) <= 0.1 and '%06x' % s['color'] == a['color'][1:].lower(), f'{tag} 平ら {a["type"]}：文字の大きさと色', [s['size'], '%06x' % s['color']])
        # 左端は置いた x ＋ 余白、基準線は y から 1 行の中
        pad = a['size'] * 0.35 if a['type'] == 'note' else 0
        dx, dy = o.x - a['x'] - pad, o.y - a['y'] - pad
        T.ok(-TOL <= dx <= 2 + TOL and 0 < dy <= a['size'] * 1.25 + TOL, f'{tag} 平ら {a["type"]}：文字の位置（左端・基準線）', [round(dx, 2), round(dy, 2)])
    if [x for x in orig if x['type'] == 'note']:
        a = [x for x in orig if x['type'] == 'note'][0]
        L = find(a['fill'], True)
        T.ok(L and d(vr(L[0]['rect']), [a['x'], a['y'], a['x'] + a['w'], a['y'] + a['h']]) <= TOL, f'{tag} 平ら 付箋：台紙の位置', [vr(L[0]['rect']) if L else None])


async def one(T, pg, name, n, targets):
    """name の PDF で targets（ページ番号の列）に書き込み、2 通りに保存して確かめる"""
    out = T.out
    stem = os.path.splitext(name)[0]
    await open_pdf(pg, sample(name), n)
    await pg.evaluate('setZoom(1)')
    await pg.evaluate("scrollToPage(S.pages[0].id)")
    await pg.wait_for_timeout(600)
    # 1 ページ目には本当のペン入力（筆圧つき）を 1 本
    L, T_, Z = await page_box(pg)
    if T_ < 60:
        await pg.evaluate("viewer.scrollTop-=80")
        await pg.wait_for_timeout(300)
        L, T_, Z = await page_box(pg)
    await pg.evaluate("S.styles.ink.color='#1a1a1a'; setTool('ink')")   # ほかの書き込みと色を分ける
    pen = await Pen.make(pg)
    await pen.stroke([(L + 420 + i * 4, T_ + 80 + 20 * math.sin(i / 5), 0.2 + 0.6 * abs(math.sin(i / 8))) for i in range(30)], wait=400)
    await pg.evaluate("setTool('select')")
    for i in targets:
        await pg.evaluate(PUT, [i, ANNS])
    await pg.wait_for_timeout(500)
    orig = {i: await pg.evaluate(GET, i) for i in targets}
    T.ok(any(key(a) == 'pen' for a in orig[targets[0]]), f'{stem}：ペンで書いた線が筆圧つきで入った')
    vis = await pg.evaluate("S.pages.map(p=>vis(p))")
    for mode in ('annot', 'flat'):
        data = await export_pdf(pg, mode)
        path = os.path.join(out, f'rt_{stem}_{mode}.pdf')
        open(path, 'wb').write(data)
        for i in targets:
            tag = f'[{stem} p{i + 1} {"注釈" if mode == "annot" else "平ら"}]'
            pr = pymupdf.open(path)[i].rect
            T.ok(d([pr.width, pr.height], vis[i]) <= 0.5, f'{tag} 保存したページの見た目の大きさが同じ', [[pr.width, pr.height], vis[i]])
            if mode == 'annot':
                check_annot_file(T, tag, path, i, orig[i])
            else:
                check_flat_file(T, tag, path, i, orig[i])
        # アプリで開き直す
        await open_pdf(pg, path, n)
        for i in targets:
            tag = f'[{stem} p{i + 1} {"注釈" if mode == "annot" else "平ら"}・開き直し]'
            back = await pg.evaluate(GET, i)
            if mode == 'annot':
                compare_app(T, tag, orig[i], back)
            else:
                T.ok(len(back) == 0, f'{tag} 平らに保存したものは書き込みとしては戻らない（docs §4）', len(back))
        if mode == 'annot':
            # もう一度「注釈として保存」→開き直し：2 回目でずれが増えないか
            data2 = await export_pdf(pg, 'annot')
            p2 = os.path.join(out, f'rt_{stem}_annot2.pdf')
            open(p2, 'wb').write(data2)
            b1 = {i: await pg.evaluate(GET, i) for i in targets}
            await open_pdf(pg, p2, n)
            for i in targets:
                b2 = await pg.evaluate(GET, i)
                tx1 = [a for a in b1[i] if a['type'] == 'text']
                tx2 = [a for a in b2 if a['type'] == 'text']
                if tx1 and tx2:
                    T.ok(d(pos(tx1[0]), pos(tx2[0])) <= TOL, f'[{stem} p{i + 1} 注釈を 2 回往復] 文字の位置が動かない', [pos(tx1[0]), pos(tx2[0])])
            await open_pdf(pg, sample(name), n)   # 次の保存のために元に戻す
            for i in targets:
                await pg.evaluate("(arg=>{const [i,l]=arg;S.pages[i].anns=l;renderAll()})", [i, orig[i]])
            await pg.wait_for_timeout(300)


async def run(T):
    pg = await T.page()
    await one(T, pg, 'jp_text.pdf', 3, [0])
    await one(T, pg, 'rotate90.pdf', 3, [0, 1])
    await one(T, pg, 'cropbox.pdf', 2, [0])
    T.ok(not pg.errs, 'ページのエラーなし', pg.errs[:3])
