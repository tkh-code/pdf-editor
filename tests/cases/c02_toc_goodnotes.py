TITLE = '目次（しおり）を読む・Goodnotes の PDF の文字が出る'
TIMEOUT = 300
import os
import pymupdf
from lib import sample, open_pdf, PRIVATE, Skip, dark_vs_ref

async def run(T):
    pg = await T.page()
    await open_pdf(pg, sample('toc.pdf'), 5)
    t = await pg.evaluate("S.pages.map(p=>(p.toc||[]).map(e=>e.lv+':'+e.t).join(','))")
    T.ok(t == ['1:第1章 概要', '2:1.1 目的,2:1.2 範囲', '', '1:第2章 設計', ''], 'PDF の目次（しおり）をページごとに段つきで読む', t)
    await pg.evaluate("document.getElementById('app').classList.remove('compact'); setSideTab('toc')")
    await pg.wait_for_timeout(300)
    rows = await pg.evaluate("[...document.querySelectorAll('#tocList .toc-row')].map(r=>r.querySelector('.toc-t').textContent)")
    T.ok(rows == ['第1章 概要', '1.1 目的', '1.2 範囲', '第2章 設計'], '左の欄「しおり」に 4 行出る', rows)
    await pg.click('#tocList .toc-row:nth-child(4)')
    await pg.wait_for_timeout(800)
    T.ok(await pg.evaluate("S.pages.findIndex(p=>p.id===S.cur)") == 3, 'しおりを押すとそのページへ')
    await pg.evaluate("setSideTab('pages')")

    gn = os.path.join(PRIVATE, 'goodnotes.pdf')
    if not os.path.exists(gn):
        raise Skip('tests/private/goodnotes.pdf がない（Goodnotes の PDF は公開しないので各自で置く）')
    await open_pdf(pg, gn, timeout=120000, settle=3000)
    T.ok(not any('fetchBuiltInCMap' in l or 'CMap' in l and 'fail' in l.lower() for l in pg.logs),
         'Goodnotes：文字の対応表（CMap）の読み込みに失敗しない', [l for l in pg.logs if 'CMap' in l][:1])
    txt = await pg.evaluate("call('text',{src:S.pages[0].src}).then(x=>String(x)).catch(e=>'ERR '+e.message)")
    want = pymupdf.open(gn)[0].get_text().split('\n')[0].strip()
    T.ok(want and want in txt, 'Goodnotes：1 ページ目の文字が読み出せる（PyMuPDF と同じ見出し）', len(txt))
    r = await dark_vs_ref(pg, gn, 0)
    T.ok(0.75 <= r[2] <= 1.33, 'Goodnotes：1 ページ目の絵の黒い画素が PyMuPDF の描画と同程度（文字が落ちていない）', r)
    T.ok(not pg.errs, 'ページのエラーなし', pg.errs[:3])
