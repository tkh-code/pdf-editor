TITLE = '速さ：100 ページの初回表示・3000 本のページで 1 本書き終わるまで（CPU 1/4）・拡大 10 回'
TIMEOUT = 400
import statistics
from lib import sample, open_pdf, now

# 3000 本の手書き（v:3・筆圧つき）を白紙ページに置く（perf96.py と同じ作り方）
GEN = """(N=>{let s=12345;const R=()=>{s=(s*1103515245+12345)&0x7fffffff;return s/0x7fffffff};
const mk=()=>{const a=[];for(let i=0;i<N;i++){const r=Math.floor(i/100),c=i%100;let x=30+c*5.4+R()*2,y=40+r*15.5+R()*3;const P=[];let dx=R()*1.5,dy=(R()-.5)*1.5;
for(let k=0;k<24;k++){P.push([Math.round(x*100)/100,Math.round(y*100)/100,Math.round((0.4+R()*0.3)*1000)/1000]);dx+=(R()-.5)*0.9;dy+=(R()-.5)*0.9;dx=Math.max(-1.6,Math.min(1.6,dx));dy=Math.max(-1.6,Math.min(1.6,dy));x+=dx;y+=dy;}
a.push({id:nid(),type:'ink',v:3,color:i%7?'#1a1a1a':'#0033cc',width:1.2,pen:true,pw:1,tol:0.5,points:P,layer:''});}return a};
const pg=n=>({id:nid(),src:'blank',index:0,bw:595.28,bh:841.89,rot:0,anns:n?mk():[],name:'ノート',paper:'plain'});
S.pages=[pg(1),pg(0)];S.undo=[];S.redo=[];S.sel=null;S.fileName='perf.pdf';setZoom(1.4);renderAll();setTool('ink');return S.pages[0].anns.length})"""
# 1 本書く：押してから 24 回動かし、離してから「線が確定して描き終わる」までの時間（perf96.py と同じ）
STROKE = """(async(k)=>{const el=document.querySelector('.page');const r=el.getBoundingClientRect();const x0=r.left+120+k*37,y0=r.top+300+k*23;
const raf=()=>new Promise(f=>requestAnimationFrame(f));
const o={bubbles:true,cancelable:true,pointerId:7,pointerType:'mouse',isPrimary:true,button:0};
const tDown=performance.now();
el.dispatchEvent(new PointerEvent('pointerdown',{...o,buttons:1,clientX:x0,clientY:y0}));
for(let i=1;i<=24;i++){await raf();window.dispatchEvent(new PointerEvent('pointermove',{...o,buttons:1,clientX:x0+i*4,clientY:y0+Math.sin(i/3)*8}));}
await raf();
const gaps=[];let last=performance.now(),run=true;const loop=t=>{const n=performance.now();gaps.push(n-last);last=n;if(run)requestAnimationFrame(loop)};
const n0=S.pages[0].anns.length;
const t0=performance.now();window.dispatchEvent(new PointerEvent('pointerup',{...o,buttons:0,clientX:x0+100,clientY:y0}));const tUp=performance.now()-t0;
requestAnimationFrame(loop);
let tDone=-1;const chk=()=>{if(tDone<0&&!document.querySelector('.nb-livec')&&S.pages[0].anns.length===n0+1)tDone=performance.now()-t0;};
const iv=setInterval(chk,1);
await new Promise(f=>setTimeout(f,1500));run=false;clearInterval(iv);
return {tUp,tDone,maxGap:Math.max(...gaps),whole:t0-tDown+tDone}})"""
# 拡大を 1 回：setZoom してから、見えているページの絵が最後に描き替わるまで（2.5 秒動きがなければ終わり）
ZOOM = """(async z=>{const el=pageEl(S.pages[curIndex()].id);let last=0;const t0=performance.now();
const mo=new MutationObserver(()=>{last=performance.now()-t0});mo.observe(el,{subtree:true,childList:true,attributes:true,attributeFilter:['src']});
setZoom(z);const tSync=performance.now()-t0;
for(;;){await new Promise(r=>setTimeout(r,100));const im=el.querySelector('img');
  if(performance.now()-t0-last>2500&&im&&im.complete&&im.naturalWidth)break;if(performance.now()-t0>15000)break;}
mo.disconnect();const im=el.querySelector('img');return {tSync,tDone:last,w:im?im.naturalWidth:0}})"""


async def run(T):
    # 1) 100 ページの初回表示
    pg = await T.page()
    t0 = now()
    await pg.set_input_files('#fOpen', sample('p100.pdf'))
    await pg.wait_for_function("S.pages.length===100", timeout=120000)
    t1 = now()
    await pg.wait_for_function("(()=>{const im=pageEl(S.pages[0].id)?.querySelector('img');return !!(im&&im.complete&&im.naturalWidth)})()", timeout=120000, polling=20)
    t2 = now()
    T.perf('100 ページ：ページの枠が並ぶまで', round((t1 - t0) * 1000), 'ms')
    T.perf('100 ページ：1 ページ目の絵が出るまで（初回表示）', round((t2 - t0) * 1000), 'ms')
    T.ok(t2 - t0 < 20, '100 ページの初回表示が 20 秒以内（目安）', round(t2 - t0, 2))

    # 3) 拡大 10 回（A3 横・線 2 万本の図面）
    await open_pdf(pg, sample('a3_landscape.pdf'), 1, settle=2500)
    zs = [1.25, 1.5, 2, 2.5, 3, 2, 1.5, 1, 0.75, 1]
    res = []
    for z in zs:
        res.append(await pg.evaluate(ZOOM, z))
    tot = sum(r['tDone'] for r in res)
    T.perf('A3 図面 拡大 10 回：描き直し終わるまでの合計', round(tot), 'ms')
    T.perf('A3 図面 拡大 1 回：描き直し終わるまでの最大', round(max(r['tDone'] for r in res)), 'ms')
    T.perf('A3 図面 拡大 1 回：setZoom 自体（画面が止まる時間）の最大', round(max(r['tSync'] for r in res), 1), 'ms')
    T.ok(all(r['w'] > 0 for r in res), '拡大のたびに絵が出ている', [r['w'] for r in res])
    T.ok(not pg.errs, 'ページのエラーなし（初回表示・拡大）', pg.errs[:3])

    # 2) 3000 本のページで 1 本（CPU 1/4）
    pg2 = await T.page()
    n = await pg2.evaluate(GEN, 3000)
    T.ok(n == 3000, '3000 本の手書きを置いた', n)
    await pg2.wait_for_timeout(8000)
    cdp = await pg2.ctx.new_cdp_session(pg2)
    await cdp.send('Emulation.setCPUThrottlingRate', {'rate': 4})
    await pg2.wait_for_timeout(2000)
    st = []
    for k in range(5):
        st.append(await pg2.evaluate(STROKE, k))
        await pg2.wait_for_timeout(800)
    await cdp.send('Emulation.setCPUThrottlingRate', {'rate': 1})
    done = [r['tDone'] for r in st]
    T.ok(all(v >= 0 for v in done) and await pg2.evaluate("S.pages[0].anns.length") == 3005, '3000 本のページに 5 本書けた', done)
    T.perf('3000 本・CPU 1/4：離してから線が確定するまで（中央値）', round(statistics.median(done)), 'ms')
    T.perf('3000 本・CPU 1/4：離してから線が確定するまで（最大）', round(max(done)), 'ms')
    T.perf('3000 本・CPU 1/4：離した直後の画面の止まり（最大フレーム間隔の中央値）', round(statistics.median(r['maxGap'] for r in st)), 'ms')
    T.perf('3000 本・CPU 1/4：押してから書き終わるまで（24 フレーム動かす時間を含む、中央値）', round(statistics.median(r['whole'] for r in st)), 'ms')
    T.ok(not pg2.errs, 'ページのエラーなし（3000 本）', pg2.errs[:3])
