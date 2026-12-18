TITLE = '書き込みの道具：手書き・蛍光ペン・文字・図形・付箋・消しゴム・投げ縄・元に戻す'
TIMEOUT = 300
import math
from lib import sample, open_pdf, page_box, drag, Pen, wave

ANNS = "S.pages[0].anns.map(a=>({type:a.type,hl:!!a.hl,pen:!!a.pen,n:(a.points||[]).length,x:a.x,y:a.y,w:a.w,h:a.h,text:a.text,color:a.color,width:a.width,opacity:a.opacity,p0:(a.points||[])[0]}))"


async def anns(pg):
    return await pg.evaluate(ANNS)


async def run(T):
    pg = await T.page()
    await open_pdf(pg, sample('jp_text.pdf'), 3)
    await pg.evaluate('setZoom(1.25)')
    await pg.wait_for_timeout(500)
    await pg.evaluate("scrollToPage(S.pages[0].id)")
    await pg.wait_for_timeout(500)
    L, T_, Z = await page_box(pg)
    if T_ < 60:
        await pg.evaluate("viewer.scrollTop-=80"); await pg.wait_for_timeout(300); L, T_, Z = await page_box(pg)
    print('  ページの左上', L, T_, Z)
    pen = await Pen.make(pg)

    # 手書き（ペン・筆圧つき）
    await pg.evaluate("setTool('ink')")
    await pen.stroke(wave(L, T_, 100, 140, n=40))
    a = await anns(pg)
    ink = [x for x in a if x['type'] == 'ink' and not x['hl']]
    ok = len(ink) == 1 and ink[0]['n'] >= 10
    T.ok(ok, '手書き：ペンで 1 本書ける', [len(ink), ink[0]['n'] if ink else 0])
    if ink:
        p0 = ink[0]['p0']
        T.ok(abs(p0[0] - 100 / Z) < 1.5 and abs(p0[1] - 140 / Z) < 1.5, '手書き：始点の座標が PDF pt（画面 px ÷ 倍率）', [p0, Z])
        T.ok(ink[0]['pen'] and len(p0) == 3, '手書き：筆圧つき（点が [x, y, 筆圧]）', p0)

    # 蛍光ペン
    await pg.evaluate("setTool('hlpen')")
    await pen.stroke([(L + 100 + i * 6, T_ + 250, 0.5) for i in range(30)])
    hl = [x for x in await anns(pg) if x['type'] == 'ink' and x['hl']]
    T.ok(len(hl) == 1 and hl[0]['opacity'] and hl[0]['opacity'] < 1, '蛍光ペン：半透明の線が 1 本', hl[:1])

    # 文字
    await pg.evaluate("setTool('text')")
    await pg.mouse.click(L + 400, T_ + 150)
    await pg.wait_for_timeout(300)
    await pg.keyboard.insert_text('試験の文字ABC')
    await pg.keyboard.press('Escape')
    await pg.wait_for_timeout(300)
    tx = [x for x in await anns(pg) if x['type'] == 'text']
    T.ok(len(tx) == 1 and tx[0]['text'] == '試験の文字ABC', '文字：クリックして入力した文字が入る', tx[:1])
    if tx:
        T.ok(abs(tx[0]['x'] - 400 / Z) < 1, '文字：左端がクリックした位置（pt）', [tx[0]['x'], 400 / Z])

    # 図形（四角・楕円・線・矢印）
    for tool, (x0, y0, x1, y1) in (('rect', (100, 300, 250, 370)), ('ellipse', (300, 300, 450, 370)),
                                   ('line', (100, 400, 250, 440)), ('arrow', (300, 400, 450, 440))):
        await pg.evaluate(f"setTool('{tool}')")
        await drag(pg, [(x0, y0), (x1, y1)])
        r = await pg.evaluate(f"(()=>{{const a=S.pages[0].anns.filter(a=>a.type==='{tool}').pop();return a?[a.x??a.x1,a.y??a.y1,a.w??a.x2,a.h??a.y2]:null}})()")
        if tool in ('rect', 'ellipse'):
            exp = [x0 / Z, y0 / Z, (x1 - x0) / Z, (y1 - y0) / Z]
        else:
            exp = [x0 / Z, y0 / Z, x1 / Z, y1 / Z]
        T.ok(r and all(abs(u - v) < 1 for u, v in zip(r, exp)), f'図形 {tool}：ドラッグした位置と大きさ（pt）', [r, [round(v, 2) for v in exp]])

    # 付箋
    await pg.evaluate("setTool('note')")
    await pg.mouse.click(L + 520, T_ + 200)
    await pg.wait_for_timeout(900)
    await pg.keyboard.insert_text('付箋のメモ')
    await pg.keyboard.press('Escape')
    await pg.wait_for_timeout(300)
    nt = [x for x in await anns(pg) if x['type'] == 'note']
    T.ok(len(nt) == 1 and nt[0]['text'] == '付箋のメモ', '付箋：置いて文字が入る', nt[:1])

    # 元に戻す・やり直し
    n0 = len(await anns(pg))
    await pg.click('#bUndo')
    await pg.wait_for_timeout(300)
    n1 = len(await anns(pg))
    await pg.click('#bRedo')
    await pg.wait_for_timeout(300)
    n2 = len(await anns(pg))
    T.ok(n1 == n0 - 1 and n2 == n0, '元に戻す（ボタン）で 1 つ減り、やり直しで戻る', [n0, n1, n2])

    # 消しゴム（線ごと）：手書きの上をなぞる
    await pg.evaluate("setTool('ink')")
    await pen.stroke([(L + 100 + i * 6, T_ + 520, 0.5) for i in range(30)])
    nb = len([x for x in await anns(pg) if x['type'] == 'ink' and not x['hl']])
    await pg.evaluate("S.styles.eraser.mode='stroke'; setTool('eraser')")
    await pen.stroke([(L + 190, T_ + 490 + i * 4, 0.5) for i in range(16)])
    na = len([x for x in await anns(pg) if x['type'] == 'ink' and not x['hl']])
    T.ok(nb == 2 and na == 1, '消しゴム：なぞった手書きが 1 本消える', [nb, na])
    await pg.keyboard.press('Control+z')
    await pg.wait_for_timeout(300)
    nu = len([x for x in await anns(pg) if x['type'] == 'ink' and not x['hl']])
    T.ok(nu == 2, '元に戻す（Ctrl+Z）で消した線が戻る', nu)

    # 投げ縄：最初の手書きを囲んで移動・削除
    await pg.evaluate("setTool('lasso')")
    cx, cy, R = 178, 140, 90
    await pen.stroke([(L + cx + R * math.cos(t / 40 * 2 * math.pi), T_ + cy + R * math.sin(t / 40 * 2 * math.pi), 0.5) for t in range(41)], wait=500)
    nsel = await pg.evaluate("document.querySelectorAll('.layer > .ann.lsel').length")
    menu = await pg.evaluate("!!document.querySelector('.nb-lmenu [data-act=del]')")
    T.ok(nsel >= 1 and menu, '投げ縄：囲んだ線が選ばれ、メニューが出る', [nsel, menu])
    before = await pg.evaluate("S.pages[0].anns.filter(a=>a.type==='ink'&&!a.hl).map(a=>a.points[0][0])")
    # 選んだ線を中から 60px 右へ動かす
    await pen.stroke([(L + cx + i * 6, T_ + cy, 0.5) for i in range(11)], wait=400)
    after = await pg.evaluate("S.pages[0].anns.filter(a=>a.type==='ink'&&!a.hl).map(a=>a.points[0][0])")
    moved = [round(b - a, 2) for a, b in zip(before, after)]
    T.ok(any(abs(m - 60 / Z) < 1.5 for m in moved), '投げ縄：選んだ線を引きずって動かせる（pt）', [moved, round(60 / Z, 2)])
    if await pg.evaluate("!!document.querySelector('.nb-lmenu [data-act=del]')"):
        nb = len(await anns(pg))
        await pg.click('.nb-lmenu [data-act=del]')
        await pg.wait_for_timeout(300)
        T.ok(len(await anns(pg)) == nb - nsel, '投げ縄：メニューの「削除」で消える', [nb, len(await anns(pg))])
    else:
        T.ok(False, '投げ縄：動かしたあともメニューが残る')
    await pg.keyboard.press('Control+z')
    await pg.wait_for_timeout(300)
    T.ok(len(await anns(pg)) == nb, '元に戻すで投げ縄の削除が戻る')
    T.ok(not pg.errs, 'ページのエラーなし', pg.errs[:3])
