TITLE = 'PDF を開く・ページ移動・拡大縮小（見本 PDF 一式）'
TIMEOUT = 400
from lib import sample, open_pdf, dark_vs_ref

IMG_OK = """(async i=>{const el=pageEl(S.pages[i].id);el.scrollIntoView();
  for(let k=0;k<100;k++){const im=el.querySelector('img');if(im&&im.complete&&im.naturalWidth>0)break;await new Promise(r=>setTimeout(r,100));}
  const im=el.querySelector('img');if(!im||!im.naturalWidth)return null;
  const c=document.createElement('canvas');c.width=200;c.height=Math.round(200*im.naturalHeight/im.naturalWidth);
  const g=c.getContext('2d');g.drawImage(im,0,0,c.width,c.height);const d=g.getImageData(0,0,c.width,c.height).data;let n=0;
  for(let k=0;k<d.length;k+=4)if(d[k]+d[k+1]+d[k+2]<450)n++;return [im.naturalWidth,im.naturalHeight,n]})"""


async def run(T):
    pg = await T.page()
    # 日本語フォントの PDF
    await open_pdf(pg, sample('jp_text.pdf'), 3)
    r = await pg.evaluate(IMG_OK, 0)
    T.ok(r and r[2] > 200, '日本語フォントの PDF を開き、1 ページ目の絵が出る（黒い画素あり）', r)
    t = await pg.evaluate("call('text',{src:S.pages[0].src}).then(x=>JSON.stringify(x).slice(0,400)).catch(e=>'ERR '+e.message)")
    T.ok('構造計算書' in t and '柱 C1' in t, '日本語の文字が読み出せる（検索・コピー用）', t[:80])
    # ページ移動
    await pg.click('#navNext'); await pg.wait_for_timeout(500)
    T.ok(await pg.evaluate('curIndex()') == 1, '「次のページ」で 2 ページ目へ')
    await pg.fill('#navPage', '3'); await pg.press('#navPage', 'Enter'); await pg.wait_for_timeout(600)
    T.ok(await pg.evaluate('curIndex()') == 2, 'ページ番号を入れて Enter でそのページへ')
    await pg.click('#navPrev'); await pg.wait_for_timeout(500)
    T.ok(await pg.evaluate('curIndex()') == 1, '「前のページ」で戻る')
    # 拡大縮小
    await pg.evaluate('setZoom(1)'); await pg.wait_for_timeout(300)
    w1 = await pg.evaluate("pageEl(S.pages[0].id).getBoundingClientRect().width")
    await pg.evaluate('setZoom(2)'); await pg.wait_for_timeout(600)
    w2 = await pg.evaluate("pageEl(S.pages[0].id).getBoundingClientRect().width")
    T.ok(abs(w1 - 595) < 1 and abs(w2 - 1190) < 2, '拡大 100%→200% でページの幅が倍になる', [w1, w2])
    z0 = await pg.evaluate('S.zoom')
    await pg.click('#bZoomOut'); await pg.wait_for_timeout(800)
    z1 = await pg.evaluate('S.zoom')
    T.ok(z1 < z0, '縮小ボタンで小さくなる', [z0, z1])
    await pg.click('#bFit'); await pg.wait_for_timeout(800)
    r = await pg.evaluate("[pageEl(S.pages[0].id).getBoundingClientRect().width, viewer.clientWidth]")
    T.ok(r[1] - 80 <= r[0] <= r[1], '「幅に合わせる」で画面の幅に収まる', r)
    await pg.wait_for_timeout(1500)
    r = await pg.evaluate(IMG_OK, 0)
    T.ok(r and r[0] >= 595 * 0.9 * (await pg.evaluate('S.zoom')), '拡大後に細かい絵に描き直される', r)
    # スキャン風（画像だけ）
    await open_pdf(pg, sample('scan.pdf'), 2)
    r = await pg.evaluate(IMG_OK, 0)
    T.ok(r and r[2] > 1000, 'スキャン風（画像だけ）のページが出る', r)
    # 回転ページ
    await open_pdf(pg, sample('rotate90.pdf'), 3)
    v = await pg.evaluate("S.pages.map(p=>vis(p).map(Math.round))")
    T.ok(v == [[842, 595], [842, 595], [595, 842]], '/Rotate 90・270 のページは横長で見える', v)
    r = await pg.evaluate(IMG_OK, 0)
    T.ok(r and r[0] > r[1], '回転ページの絵も横長', r)
    # CropBox がずれたページ
    await open_pdf(pg, sample('cropbox.pdf'), 2)
    v = await pg.evaluate("S.pages.map(p=>vis(p).map(Math.round))")
    T.ok(v == [[600, 850], [600, 850]], 'CropBox がずれたページは CropBox の大きさ（600×850）', v)
    # A3 横
    await open_pdf(pg, sample('a3_landscape.pdf'), 1)
    v = await pg.evaluate("vis(S.pages[0]).map(Math.round)")
    T.ok(v == [1191, 842], 'A3 横の大きさ', v)
    # 500 ページ
    await open_pdf(pg, sample('p500.pdf'), 500, timeout=180000)
    T.ok(await pg.evaluate("document.querySelectorAll('#pages .page').length") == 500, '500 ページの PDF を開ける（ページの枠 500 個）')
    await pg.click('#navLast'); await pg.wait_for_timeout(1500)
    T.ok(await pg.evaluate('curIndex()') == 499, '「最後のページ」で 500 ページ目へ')
    r = await dark_vs_ref(pg, sample('p500.pdf'), 499)
    T.ok(0.75 <= r[2] <= 1.33, '500 ページ目の絵が出る（黒い画素が PyMuPDF の描画と同程度）', r)
    n = await pg.evaluate("[...document.querySelectorAll('#pages .page img')].filter(i=>i.getAttribute('src')).length")
    T.ok(n < 60, '遠いページの絵は手放している（絵のあるページ数）', n)
    T.ok(not pg.errs, 'ページのエラーなし', pg.errs[:3])
