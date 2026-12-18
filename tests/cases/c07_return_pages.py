TITLE = '遠くへ行って戻る：PDF・書き込みが消えない・ぼやけない（置き場・控え・下絵、v1.0.97）'
TIMEOUT = 300
from lib import sample, open_pdf

# 1 コマごとに、画面に見えているページの「PDF の絵がない(none)／細かさが足りない(blur)／書き込みの絵がない(inknone)」を記録する
PROBE = """(()=>{window.__fr=[];window.__act='';let run=true;window.__stop=()=>{run=false};
const loop=()=>{const n=performance.now();const vr=viewer.getBoundingClientRect();const want=Math.min(4,S.zoom*(devicePixelRatio||1));const bad=[];
for(const el of pagesEl.querySelectorAll(':scope > .page')){const r=el.getBoundingClientRect();if(r.bottom<vr.top||r.top>vr.bottom||r.right<vr.left||r.left>vr.right)continue;
 const c=el.querySelector(':scope > canvas.pgc');const w=c&&c.isConnected?c.width:0;const need=el.clientWidth*want/S.zoom*0.95*0.9;
 if(!w)bad.push('none');else if(w<need)bad.push('blur');
 const p=pageById(el.dataset.pid);if(p&&p.anns.length){const ik=el.querySelector('.nb-ink > canvas:not(.nb-iv)');if(!ik||!ik.width)bad.push('inknone');}}
 __fr.push({t:n,a:window.__act,bad});if(run)requestAnimationFrame(loop)};requestAnimationFrame(loop)})()"""
INK = """(()=>{for(const p of S.pages){for(let i=0;i<60;i++){const P=[];let x=40+(i%10)*40,y=60+Math.floor(i/10)*60;for(let k=0;k<20;k++)P.push([x+k,y+Math.sin(k/3)*6,0.5]);
p.anns.push({id:nid(),type:'ink',v:3,color:'#e00000',width:1.5,pen:true,pw:1,tol:0.5,points:P,layer:''});}}renderAll();})()"""


def count(fr, act):
    c = {'none': 0, 'blur': 0, 'inknone': 0}
    for f in fr:
        if f['a'] == act:
            for b in f['bad']:
                c[b] += 1
    return c


async def trip(pg, tag, smooth_steps):
    H = await pg.evaluate('viewer.scrollHeight')
    async def scroll(dy, n):
        for i in range(n):
            await pg.evaluate(f'viewer.scrollTop+={dy}')
            await pg.wait_for_timeout(16)
    await pg.evaluate(f"window.__act='{tag}go'"); await scroll(H // smooth_steps, smooth_steps); await pg.wait_for_timeout(2500)
    await pg.evaluate(f"window.__act='{tag}ret'"); await scroll(-(H // smooth_steps), smooth_steps); await pg.wait_for_timeout(2500)
    await pg.evaluate(f"window.__act='{tag}jgo'; viewer.scrollTop=viewer.scrollHeight"); await pg.wait_for_timeout(2500)
    await pg.evaluate(f"window.__act='{tag}jret'; viewer.scrollTop=0"); await pg.wait_for_timeout(2500)
    await pg.evaluate("window.__act=''")


async def run(T):
    pg = await T.page(width=1280, height=850)
    await open_pdf(pg, sample('multi12.pdf'))
    await pg.evaluate(INK)
    await pg.wait_for_timeout(1500)
    for i in range(6):
        await pg.evaluate("viewer.dispatchEvent(new WheelEvent('wheel',{deltaY:-50,ctrlKey:true,clientX:640,clientY:400,bubbles:true,cancelable:true}))")
        await pg.wait_for_timeout(30)
    await pg.wait_for_timeout(2500)
    await pg.evaluate(PROBE)
    await trip(pg, 'a', 40)            # 置き場に入っている
    await pg.evaluate('PIC.cap=10e6; picTrim()')  # 置き場を小さくして、PNG の控えから戻す・下絵を出す道を通す
    await trip(pg, 'b', 150)
    fr = await pg.evaluate('(__stop(),__fr)')
    st = await pg.evaluate('JSON.stringify(PIC.st)')
    for tag, name in (('aret', 'ゆっくり戻る'), ('ajret', '一気に戻る')):
        c = count(fr, tag)
        T.ok(c['none'] == 0 and c['blur'] == 0, f'{name}：PDF が白くもぼやけもしない（置き場から）', c)
        T.ok(c['inknone'] == 0, f'{name}：書き込みが消えない', c)
    c = count(fr, 'bret')
    T.ok(c['none'] == 0 and c['blur'] == 0 and c['inknone'] == 0, 'ゆっくり戻る：控えから戻しても白くもぼやけもしない', c)
    c = count(fr, 'bjret')
    T.ok(c['none'] == 0 and c['inknone'] == 0, '一気に戻る：控えから戻す間も白くならない（下絵を出す）', c)
    T.ok('"dec":' in st and '"dec":0,' not in st, '控えから戻した', st)
    bad = [f['bad'] for f in fr[-30:] if f['bad']]
    T.ok(not bad, '止まったあとに問題が残らない', bad[:3])
    # v1.0.96 の不具合：同じページの絵を描いている間に、もう一度同じ絵を頼むと、出した絵を自分で消して PDF が見えなくなった
    r = await pg.evaluate("""(async()=>{PIC.cap=200e6;const el=pagesEl.querySelector('.page'),p=pageById(el.dataset.pid),img=el.querySelector(':scope > img');
      const sc=2.345;loadPage(el,p,sc);img.dataset.key='';loadPage(el,p,sc);
      await new Promise(r=>setTimeout(r,3000));const c=el.querySelector(':scope > canvas.pgc');return c?c.width:0})()""")
    T.ok(r > 0, '同じ絵を 2 回頼んでも PDF が消えない', r)
    T.ok(not pg.errs, 'ページのエラーなし', pg.errs[:3])
