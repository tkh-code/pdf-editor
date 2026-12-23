TITLE = 'PC の機能を取り込んだあとの iPad の守り（PC の判定・ボタン・pc.js を読まない・トースト・後からの取り込みの最中の操作・PC の書き込みを消さない・外部の注釈）'
TIMEOUT = 400
import os
import pymupdf
import lib
from lib import sample

IPAD_UA = ('Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) '
           'Version/17.5 Mobile/15E148 Safari/604.1')
OUT = os.path.join(os.path.dirname(os.path.abspath(lib.__file__)), 'out')


def ext_pdf():
    """外部の注釈（下線・取消線・多角形・折れ線・雲の多角形）と、取り込む種類（四角）の入った PDF"""
    path = os.path.join(OUT, 'pcguard_ext.pdf')
    d = pymupdf.open(sample('p100.pdf'))
    p = d[0]
    p.add_underline_annot(pymupdf.Rect(60, 100, 300, 114)).update()
    p.add_strikeout_annot(pymupdf.Rect(60, 130, 300, 144)).update()
    a = p.add_polygon_annot([(100, 300), (200, 300), (150, 380)]); a.set_colors(stroke=(1, 0, 0)); a.update()
    a = p.add_polyline_annot([(250, 300), (300, 340), (350, 300)]); a.set_colors(stroke=(0, 0, 1)); a.update()
    a = p.add_rect_annot(pymupdf.Rect(300, 400, 400, 450)); a.set_colors(stroke=(0, 0, 1)); a.update()
    d.save(path)
    return path


EXT = lambda d: sorted(a.type[1] for a in d[0].annots() if a.type[0] in (pymupdf.PDF_ANNOT_UNDERLINE, pymupdf.PDF_ANNOT_STRIKE_OUT, pymupdf.PDF_ANNOT_POLYGON, pymupdf.PDF_ANNOT_POLY_LINE))


async def ipad_ctx(T, init=None, ua=IPAD_UA, touch=True):
    wk = await T.webkit()
    ctx = await wk.new_context(viewport={'width': 1024, 'height': 1300}, device_scale_factor=2, has_touch=touch, is_mobile=touch, user_agent=ua)
    T._ctxs.append(ctx)
    if init:
        await ctx.add_init_script(init)
    pg = await ctx.new_page(); pg.errs = []; pg.got = []; pg.toasts = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    pg.on('response', lambda r: pg.got.append(r.url))
    return pg


TOAST = "(()=>{window.__toasts=[];const f=window.toast;window.toast=function(m){__toasts.push(String(m));return f.apply(this,arguments)}})()"


async def run(T):
    path = ext_pdf()
    # 1) PC かどうかの判定（3 つの経路）：pc.js を受け取らない・「PC の機能」ボタンが無い
    MAC = "Object.defineProperty(navigator,'platform',{get:()=>'MacIntel'});Object.defineProperty(navigator,'maxTouchPoints',{get:()=>5});"
    MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15'
    for tag, kw in (('iPad の UA', {}), ('MacIntel＋タッチ点', {'init': MAC, 'ua': MAC_UA, 'touch': False}), ('pointer:coarse', {'ua': MAC_UA, 'touch': True})):
        pg = await ipad_ctx(T, **kw)
        await lib.goto_app(pg); await pg.wait_for_timeout(1500)
        st = await pg.evaluate("({pc:!!window.VGN_PC, pcx:!!window.PCX, btn:!!document.getElementById('bPcMode'), grp:!!document.querySelector('.pcx-bar, #tbox [data-g=pdfedit], [data-pcx]')})")
        js = [u for u in pg.got if '/pc.js' in u or 'pdfgray' in u]
        T.ok(not st['pc'] and not st['pcx'] and not st['btn'] and not st['grp'] and not js, f'{tag}：PC と見なさない（pc.js を受け取らない・ボタン・PDF 編集の欄なし）', [st, js])
    # 2) 「PC の機能」ボタン：?pc=1・vgn.pcmode=on で出る、切では pc.js を読まない
    pg = await ipad_ctx(T)
    await lib.goto_app(pg, '?pc=1'); await pg.wait_for_timeout(2500)
    st = await pg.evaluate("({pc:!!window.VGN_PC, pcx:!!window.PCX, btn:!!document.getElementById('bPcMode')})")
    T.ok(st['pc'] and st['btn'], 'iPad 相当：?pc=1 で PC の機能とボタンが出る', st)
    pg = await ipad_ctx(T, init="try{localStorage.setItem('vgn.pcmode','on')}catch(e){}")
    await lib.goto_app(pg); await pg.wait_for_timeout(2500)
    st = await pg.evaluate("({pc:!!window.VGN_PC, btn:!!document.getElementById('bPcMode')})")
    T.ok(st['pc'] and st['btn'], 'iPad 相当：vgn.pcmode=入 で出る', st)
    pc_off = await T.page(goto=False)
    await pc_off.ctx.add_init_script("try{localStorage.setItem('vgn.pcmode','off')}catch(e){}")
    got = []; pc_off.on('response', lambda r: got.append(r.url))
    await lib.goto_app(pc_off); await pc_off.wait_for_timeout(2500)
    st = await pc_off.evaluate("({pc:!!window.VGN_PC, pcx:!!window.PCX, btn:!!document.getElementById('bPcMode')})")
    T.ok(not st['pc'] and not st['pcx'] and st['btn'] and not [u for u in got if '/pc.js' in u], 'PC：切にすると pc.js を読まない（ボタンは残る）', st)
    # 3) トースト：iPad 相当では出ない、PC では出る（取り込む注釈のある PDF）
    ip = await ipad_ctx(T)
    await lib.goto_app(ip); await ip.evaluate(TOAST)
    await lib.open_pdf(ip, path)
    tt = await ip.evaluate("__toasts.filter(m=>/書き込みとして取り込みました/.test(m))")
    T.ok(not tt, 'iPad 相当：新しい取り込みのトーストが出ない（v1.0.104 と同じ案内だけ）', [tt, await ip.evaluate("__toasts")])
    T.ok(await ip.evaluate("!PJ.src.has(S.pages[0].src) && !(window.PJ_PENDING>0)"), 'iPad 相当：注釈のある PDF は v1.0.104 と同じく Python で開く（後から取り込む開き方を使わない）')
    T.ok(await ip.evaluate("S.pages[0].anns.length") == 1, 'iPad 相当：取り込むのは四角だけ（外部の注釈は PDF のまま）', await ip.evaluate("S.pages[0].anns.map(a=>a.type)"))
    d = pymupdf.open(stream=await lib.export_pdf(ip, 'annot'), filetype='pdf')
    T.ok(EXT(d) == ['PolyLine', 'Polygon', 'StrikeOut', 'Underline'], 'iPad 相当：保存しても外部の注釈は数も種類もそのまま', EXT(d))
    pc = await T.page()
    await pc.evaluate(TOAST)
    await lib.open_pdf(pc, path)
    tt = await pc.evaluate("__toasts.filter(m=>/書き込みとして取り込みました/.test(m))")
    T.ok(len(tt) == 1, 'PC：取り込みのトーストが出る', tt)
    d = pymupdf.open(stream=await lib.export_pdf(pc, 'annot'), filetype='pdf')
    T.ok(EXT(d) == ['PolyLine', 'Polygon', 'StrikeOut', 'Underline'], 'PC：保存しても外部の注釈は数も種類もそのまま', EXT(d))
    # 4) 後からの取り込みの最中（PJ_PENDING>0）に、保存・元に戻す：取り込み後の書き込みは 1 倍、白いページなし
    pc2 = await T.page()
    await pc2.set_input_files('#fOpen', path)
    await pc2.wait_for_function("S.pages.length>0 && window.PJ_PENDING>0", timeout=120000, polling=20)
    mid = await pc2.evaluate("""(async()=>{const r={};try{pushUndo();undo();r.undo=1}catch(e){r.undo=String(e)}
      try{const b=await exportPDF(S.pages,{annotMode:'annot'});r.save=b.size}catch(e){r.save=String(e)}r.pend=window.PJ_PENDING;return r})()""")
    await pc2.wait_for_function("!(window.PJ_PENDING > 0)", timeout=120000)
    await pc2.wait_for_timeout(1500)
    n = await pc2.evaluate("S.pages.reduce((n,p)=>n+p.anns.length,0)")
    white = await pc2.evaluate("(()=>{const vr=viewer.getBoundingClientRect();let w=0;for(const el of pagesEl.querySelectorAll(':scope > .page')){const r=el.getBoundingClientRect();if(r.bottom<vr.top||r.top>vr.bottom)continue;const c=el.querySelector(':scope > canvas.pgc'),im=el.querySelector(':scope > img');if(!((c&&c.width)||(im&&im.getAttribute('src'))))w++}return w})()")
    T.ok(mid.get('undo') == 1 and isinstance(mid.get('save'), int) and n == 1 and white == 0, '取り込みの最中に元に戻す・保存しても、書き込みは 1 倍・白いページなし', [mid, n, white])
    # 5) iPad 相当で PC の書き込みを守る（投げ縄・消しゴム・レイヤを隠す）
    ip2 = await ipad_ctx(T)
    await lib.goto_app(ip2)
    await lib.open_pdf(ip2, sample('p100.pdf'), 100)
    await ip2.evaluate("""(()=>{const p=S.pages[0];p.anns.push({id:'pcA',type:'tmark',pc:1,kind:'ul',q:[[80,200,200,12]],color:'#e00000',x:80,y:200,w:200,h:12,prims:[{k:'poly',pts:[[80,212],[280,212]],color:'#e00000',width:1.2}],layer:''});
      p.anns.push({id:'pcB',type:'pbg',pc:1,fill:'#fff8e0',x:0,y:0,w:10,h:10,layer:''});renderLayer(p)})()""")
    L0, T0, z = await lib.page_box(ip2, 0)
    x0, y0 = L0 + 60 * z, T0 + 180 * z
    await ip2.evaluate("setTool('lasso')")
    await ip2.mouse.move(x0, y0); await ip2.mouse.down()
    for dx, dy in ((280 * z, 0), (280 * z, 60 * z), (0, 60 * z), (0, 0)): await ip2.mouse.move(x0 + dx, y0 + dy, steps=6)
    await ip2.mouse.up(); await ip2.wait_for_timeout(500)
    lids = await ip2.evaluate("NBX.lassoIds(S.pages[0])||[]")
    await ip2.keyboard.press('Delete'); await ip2.wait_for_timeout(500)
    await ip2.evaluate("setTool('eraser')")
    await ip2.mouse.move(x0, y0 + 30 * z); await ip2.mouse.down()
    for i in range(1, 20): await ip2.mouse.move(x0 + i * 14 * z, y0 + 30 * z, steps=1)
    await ip2.mouse.up(); await ip2.wait_for_timeout(500)
    ids = await ip2.evaluate("S.pages[0].anns.filter(a=>a.pc).map(a=>a.id).sort()")
    T.ok('pcA' not in lids and 'pcB' not in lids and ids == ['pcA', 'pcB'], 'iPad 相当：投げ縄・消しゴムで PC の書き込みが消えない', [lids, ids])
    await ip2.evaluate("S.hideLayers.add('');renderLayer(S.pages[0])")
    hid = await ip2.evaluate("[...document.querySelectorAll('.ann.tmark,.ann.pbg')].length")
    await ip2.evaluate("S.hideLayers.delete('');renderLayer(S.pages[0])")
    back = await ip2.evaluate("[...document.querySelectorAll('.ann.tmark,.ann.pbg')].length")
    T.ok(hid == 0 and back == 2, 'iPad 相当：レイヤを隠すと見えず、戻すと出る', [hid, back])
    for p in (ip, pc, pc2, ip2):
        T.ok(not p.errs, 'エラーなし', p.errs[:3])
