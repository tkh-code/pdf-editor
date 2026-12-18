TITLE = '拡大縮小：PDF と書き込みの絵が同じコマで入れ替わる・止まりが短い（Edge CPU 1/4、A3 図面）'
TIMEOUT = 240
from lib import sample, open_pdf

# 1 コマごとに、ページの絵（canvas.pgc）・書き込みの絵（.nb-ink canvas）・細かい絵（dt / nb-iv）の画素の幅を記録する
PROBE = """(()=>{window.__fr=[];let run=true;window.__stop=()=>{run=false};let last=performance.now();
const loop=()=>{const n=performance.now();const el=document.querySelector('.page');if(el){const pc=el.querySelector(':scope > canvas.pgc');
const ink=el.querySelector('.nb-ink > canvas:not(.nb-iv)'),iv=el.querySelector('canvas.nb-iv'),dt=el.querySelector(':scope > canvas.dt');
__fr.push({t:n,gap:n-last,zp:!!window.ZP,pdf:pc?pc.width:0,ink:ink?ink.width:0,iv:iv?iv.width+'x'+iv.style.left:'',dt:dt?dt.width+'x'+dt.style.left:''});}
last=n;if(run)requestAnimationFrame(loop)};requestAnimationFrame(loop)})()"""
INK = """(()=>{const p=S.pages[0];for(let i=0;i<300;i++){const P=[];let x=40+(i%20)*25,y=60+Math.floor(i/20)*45;for(let k=0;k<20;k++)P.push([x+k,y+Math.sin(k/3)*6,0.5]);
p.anns.push({id:nid(),type:'ink',v:3,color:'#e00000',width:1.5,pen:true,pw:1,tol:0.5,points:P,layer:''});}renderAll();return p.anns.length})()"""


def changes(fr, k):
    """拡大の確定後に、その絵が入れ替わったコマの時刻（最初の値から変わったコマ）"""
    out, prev = [], None
    for f in fr:
        if prev is not None and f[k] != prev and f[k]:
            out.append(round(f['t']))
        prev = f[k]
    return out


async def run(T):
    pg = await T.page()
    await open_pdf(pg, sample('a3_landscape.pdf'))
    await pg.evaluate(INK)
    await pg.wait_for_timeout(1500)
    cdp = await pg.ctx.new_cdp_session(pg)
    await cdp.send('Emulation.setCPUThrottlingRate', {'rate': 4})
    await pg.evaluate(PROBE)
    for i in range(12):   # Ctrl+ホイールで 166%→1600% 付近まで
        await pg.evaluate("viewer.dispatchEvent(new WheelEvent('wheel',{deltaY:-50,ctrlKey:true,clientX:500,clientY:400,bubbles:true,cancelable:true}))")
        await pg.wait_for_timeout(30)
    await pg.wait_for_timeout(3000)
    fr = await pg.evaluate('(__stop(),__fr)')
    await cdp.send('Emulation.setCPUThrottlingRate', {'rate': 1})
    tz = max(f['t'] for f in fr if f['zp'])
    after = [f for f in fr if f['t'] > tz]
    cp, ci = changes(after, 'pdf'), changes(after, 'ink')
    T.ok(cp and ci and cp[0] == ci[0], 'ページの絵：PDF と書き込みが同じコマで入れ替わる', {'PDF': [t - round(tz) for t in cp], '書き込み': [t - round(tz) for t in ci]})
    cd, cv = changes(after, 'dt'), changes(after, 'iv')
    T.ok(cd and cv and cd[0] == cv[0], '細かい絵：PDF と書き込みが同じコマで出る', {'PDF': [t - round(tz) for t in cd], '書き込み': [t - round(tz) for t in cv]})
    mg = max(f['gap'] for f in after)
    zg = [f['gap'] for f in fr if f['zp']]
    T.perf('拡大中のコマ間隔（平均）', round(sum(zg) / len(zg), 1), 'ms')
    T.perf('止めてから PDF がくっきりするまで', cp[0] - round(tz) if cp else -1, 'ms')
    T.perf('止めたあとの最大のコマ間隔', round(mg), 'ms')
    T.ok(mg < 250, '止めたあとに画面が 0.25 秒以上止まらない', round(mg))
    T.ok(not pg.errs, 'ページのエラーなし', pg.errs[:3])
