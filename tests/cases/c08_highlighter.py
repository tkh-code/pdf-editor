TITLE = '蛍光ペン：canvas の中で PDF と比較（暗）で重ねる（v1.0.98）・文字が透ける・消す／隠すで残らない・拡大で PDF と同じコマ'
TIMEOUT = 300
from lib import sample, open_pdf, goto_app

# 黒い文字の上と白い所の上に蛍光ペン、その下のレイヤーに赤いペン
SET = """(()=>{const p=S.pages[0];const L=(x,y,n,c,ly)=>{const P=[];for(let k=0;k<n;k++)P.push([x+k*3,y,0.5]);return {id:nid(),type:'ink',v:3,color:c,width:14,hl:true,opacity:0.4,points:P,layer:ly||''}};
 const a=L(30,40,80,'#ffe600'),b=L(30,140,80,'#ff7eb6');p.anns.push(a,b);
 const P=[];for(let k=0;k<60;k++)P.push([40+k*3,220,0.5]);p.anns.push({id:nid(),type:'ink',v:3,color:'#e00000',width:3,pen:true,pw:1,tol:0.5,points:P,layer:''});
 p.anns.push(L(30,220,80,'#9cf06b','B'));renderAll();return [a.id,b.id]})()"""
# ページの単位 (x, y) の画面の色
PX = """(async ([x,y])=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const el=pageEl(S.pages[0].id),r=el.getBoundingClientRect();return [r.left+x*S.zoom, r.top+y*S.zoom]})"""
PROBE = """(()=>{window.__fr=[];let run=true;window.__stop=()=>{run=false};
const loop=()=>{const el=document.querySelector('.page');if(el){const pc=el.querySelector(':scope > canvas.pgc'),hl=el.querySelector('.nb-ink.hl > canvas:not(.nb-iv)');
__fr.push({t:performance.now(),zp:!!window.ZP,pdf:pc?pc.width:0,hl:hl&&hl.isConnected?hl.width:0});}if(run)requestAnimationFrame(loop)};requestAnimationFrame(loop)})()"""


async def color(pg, x, y):
    sx, sy = await pg.evaluate(PX, [x, y])
    from PIL import Image
    import io
    im = Image.open(io.BytesIO(await pg.screenshot())).convert('RGB')
    return im.getpixel((int(sx), int(sy)))


def changes(fr, k):
    out, prev = [], None
    for f in fr:
        if prev is not None and f[k] != prev and f[k]:
            out.append(round(f['t']))
        prev = f[k]
    return out


async def run(T):
    pg = await T.page(width=1100, height=850)
    await open_pdf(pg, sample('multi12.pdf'))
    ids = await pg.evaluate(SET)
    await pg.wait_for_timeout(1500)
    mode = await pg.evaluate("INKC.hlcv()")
    T.ok(mode, 'Edge は canvas で重ねる（写す速さを測って決める）', await pg.evaluate('INKC.st.probe'))
    css = await pg.evaluate("getComputedStyle(document.querySelector('.nb-ink.hl')).mixBlendMode")
    T.ok(css == 'normal', '蛍光ペンの入れ物に CSS の重ね（mix-blend-mode）を使わない', css)
    # 白い所は蛍光ペンの色、文字（「横長 1」の線）の上は暗いまま
    c_blank = await color(pg, 200, 140)
    T.ok(c_blank[0] > 230 and 150 < c_blank[1] < 230 and c_blank[2] > 170, '白い所の上：蛍光ペンの色（ピンクを 40%）', c_blank)
    c_pen = await color(pg, 100, 220)
    T.ok(c_pen[0] > 150 and c_pen[1] < 80 and c_pen[2] < 80, '下のレイヤーの赤いペンが蛍光ペンの下から透ける', c_pen)
    # 消すと残らない
    await pg.evaluate(f"(()=>{{const p=S.pages[0];p.anns=p.anns.filter(a=>a.id!=={ids[1]!r});renderLayer(p);}})()")
    await pg.wait_for_timeout(500)
    c = await color(pg, 200, 140)
    T.ok(min(c) > 240, '消した蛍光ペンが残らない', c)
    # 下のレイヤーを隠すと、蛍光ペンの中の赤いペンも消える
    await pg.evaluate("(()=>{S.hideLayers.add('');renderAll();})()")
    await pg.wait_for_timeout(800)
    c = await color(pg, 100, 220)
    T.ok(c[0] > 180 and c[1] > 200, '隠したレイヤーのペンが蛍光ペンの中に残らない', c)
    await pg.evaluate("(()=>{S.hideLayers.delete('');renderAll();})()")
    await pg.wait_for_timeout(800)
    # 蛍光ペンと同じレイヤー（B）に白塗りを足す：下のレイヤーの赤いペンは隠れ、蛍光ペンは白の上の色になる（重なりの順：レイヤー → 白塗り → 蛍光ペン）
    await pg.evaluate("(()=>{const p=S.pages[0];p.anns.unshift({id:nid(),type:'whiteout',x:20,y:205,w:250,h:30,layer:'B'});renderLayer(p);})()")
    await pg.wait_for_timeout(800)
    c = await color(pg, 100, 220)
    T.ok(c[0] > 180 and c[1] > 200, '同じレイヤーの白塗りを足すと、下のレイヤーの赤いペンが蛍光ペンの中でも隠れる', c)
    # 同じレイヤー（''）の白塗りは赤いペンより下（ペンは見えたまま）
    await pg.evaluate("(()=>{const p=S.pages[0];p.anns=p.anns.filter(a=>a.type!=='whiteout');p.anns.unshift({id:nid(),type:'whiteout',x:20,y:205,w:250,h:30,layer:''});renderLayer(p);})()")
    await pg.wait_for_timeout(800)
    c = await color(pg, 100, 220)
    T.ok(c[0] > 150 and c[1] < 80, '赤いペンと同じレイヤーの白塗りでは、ペンは見えたまま', c)
    # 拡大：PDF と蛍光ペンの絵が同じコマで入れ替わる
    cdp = await pg.ctx.new_cdp_session(pg)
    await cdp.send('Emulation.setCPUThrottlingRate', {'rate': 4})
    await pg.evaluate(PROBE)
    for i in range(10):
        await pg.evaluate("viewer.dispatchEvent(new WheelEvent('wheel',{deltaY:-50,ctrlKey:true,clientX:400,clientY:300,bubbles:true,cancelable:true}))")
        await pg.wait_for_timeout(30)
    await pg.wait_for_timeout(3000)
    fr = await pg.evaluate('(__stop(),__fr)')
    await cdp.send('Emulation.setCPUThrottlingRate', {'rate': 1})
    tz = max(f['t'] for f in fr if f['zp'])
    after = [f for f in fr if f['t'] > tz]
    cp, ch = changes(after, 'pdf'), changes(after, 'hl')
    T.ok(cp and ch and cp[0] == ch[0], '拡大のあと PDF と蛍光ペンが同じコマで入れ替わる', {'PDF': [t - round(tz) for t in cp], '蛍光ペン': [t - round(tz) for t in ch]})
    T.perf('蛍光ペンを重ねる 1 回の最大', round(await pg.evaluate('INKC.st.blendMax||0'), 1), 'ms')
    T.ok(not pg.errs, 'ページのエラーなし', pg.errs[:3])
    # ?hlcss：今までの CSS の重ね
    pg2 = await T.page(width=900, height=700, goto=False)
    await goto_app(pg2, '?hlcss')
    await open_pdf(pg2, sample('multi12.pdf'))
    await pg2.evaluate(SET)
    await pg2.wait_for_timeout(1000)
    css2 = await pg2.evaluate("getComputedStyle(document.querySelector('.nb-ink.hl')).mixBlendMode")
    T.ok(css2 == 'darken', '?hlcss（写すのが遅い端末と同じ）：CSS の比較（暗）で重ねる', css2)
    T.ok(not pg2.errs, 'ページのエラーなし（?hlcss）', pg2.errs[:3])
