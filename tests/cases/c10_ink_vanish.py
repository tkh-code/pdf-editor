TITLE = '拡大縮小で書き込みが消えない：毎コマ、見えている蛍光ペン・ペンの線の上の画素を読む（Edge CPU 1/4、ホイール・指・一気に縮める、v1.0.99）'
TIMEOUT = 420
from lib import sample, open_pdf

ADD = """(N=>{for(const p of S.pages){for(let i=0;i<N;i++){const P=[];let x=30+(i%8)*60,y=40+Math.floor(i/8)*70;for(let k=0;k<16;k++)P.push([x+k*3,y+Math.sin(k/3)*3,0.5]);
 p.anns.push({id:nid(),type:'ink',v:3,color:['#ffe600','#ff7eb6','#6fd3ff'][i%3],width:10,hl:true,opacity:0.4,points:P,layer:''});
 if(i%4===0){const Q=P.map(q=>[q[0],q[1]+3,0.5]);p.anns.push({id:nid(),type:'ink',v:3,color:'#e00000',width:1.5,pen:true,pw:1,tol:0.5,points:Q,layer:''});}}}renderAll();})"""
PROBE = """(()=>{window.__fr=[];window.__act='';let run=true;window.__stop=()=>{run=false};let last=performance.now();
const rd=(cv,sx,sy)=>{const r=cv.getBoundingClientRect();if(sx<r.left||sx>=r.right||sy<r.top||sy>=r.bottom)return -1;
 const x=Math.floor((sx-r.left)/r.width*cv.width),y=Math.floor((sy-r.top)/r.height*cv.height);try{return cv.getContext('2d').getImageData(x,y,1,1).data[3]}catch(e){return -2}};
const loop=()=>{const n=performance.now();const vr=viewer.getBoundingClientRect();let miss=0,chk=0;const why=[];
 for(const el of pagesEl.querySelectorAll(':scope > .page')){const pr=el.getBoundingClientRect();if(pr.bottom<vr.top||pr.top>vr.bottom||pr.right<vr.left||pr.left>vr.right)continue;
  const p=pageById(el.dataset.pid);if(!p)continue;const [W]=vis(p),k=pr.width/W;
  const hs=p.anns.filter(a=>a.type==='ink'&&a.hl&&!a.stack);if(!hs.length)continue;
  const box=el.querySelector('.nb-ink.hl');
  for(let i=0;i<hs.length&&chk<10;i++){const a=hs[i],m=a.points[8];const sx=pr.left+m[0]*k,sy=pr.top+m[1]*k;
   if(sx<vr.left+2||sx>vr.right-2||sy<vr.top+2||sy>vr.bottom-2)continue;chk++;
   if(!box){miss++;why.push('nobox');continue;}
   const iv=box.querySelector('canvas.nb-iv'),base=[...box.querySelectorAll('canvas')].find(c=>!c.classList.contains('nb-iv'));
   let v=-1;if(iv&&iv.width)v=rd(iv,sx,sy);
   if(v<0){if(!base||!base.width){miss++;why.push('nobase');continue;}v=rd(base,sx,sy);}
   if(v<=10){miss++;why.push((iv?'iv':'')+'a'+v);}}
  const ps=p.anns.filter(a=>a.type==='ink'&&!a.hl);const pb=el.querySelector('.nb-ink:not(.hl)');
  for(let i=0;i<ps.length&&chk<16;i++){const a=ps[i],m=a.points[8];const sx=pr.left+m[0]*k,sy=pr.top+m[1]*k;
   if(sx<vr.left+2||sx>vr.right-2||sy<vr.top+2||sy>vr.bottom-2)continue;chk++;
   if(!pb){miss++;why.push('pen-nobox');continue;}
   const iv=pb.querySelector('canvas.nb-iv'),base=[...pb.querySelectorAll('canvas')].find(c=>!c.classList.contains('nb-iv'));
   let v=-1;if(iv&&iv.width)v=rd(iv,sx,sy);if(v<0){if(!base||!base.width){miss++;why.push('pen-nobase');continue;}v=rd(base,sx,sy);}
   if(v<=10){miss++;why.push('pen-a'+v);}}}
 __fr.push({t:n,g:n-last,a:window.__act,zp:!!(window.ZP||(window.NBX&&NBX.NB&&NBX.NB.pinch)),miss,chk,why:why.slice(0,3)});last=n;if(run)requestAnimationFrame(loop)};requestAnimationFrame(loop)})()"""


async def run(T):
    pg = await T.page(width=1280, height=850, touch=True)
    await open_pdf(pg, sample('p100.pdf'))
    await pg.evaluate(ADD + "(24)")
    await pg.wait_for_timeout(2500)
    cdp = await pg.ctx.new_cdp_session(pg)
    await cdp.send('Emulation.setCPUThrottlingRate', {'rate': 4})
    await pg.evaluate(PROBE)
    async def act(n): await pg.evaluate(f"window.__act={n!r}")
    async def wheel(n, d, ms=30):
        for i in range(n):
            await pg.evaluate(f"viewer.dispatchEvent(new WheelEvent('wheel',{{deltaY:{d},ctrlKey:true,clientX:500,clientY:350,bubbles:true,cancelable:true}}))"); await pg.wait_for_timeout(ms)
    async def pinch(f, steps=12, cx=500, cy=400):
        for s in range(steps + 1):
            d = 80 * (1 + (f - 1) * s / steps)
            await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart' if s == 0 else 'touchMove', 'touchPoints': [{'x': cx - d, 'y': cy, 'id': 1}, {'x': cx + d, 'y': cy, 'id': 2}]}); await pg.wait_for_timeout(16)
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
    for c in range(2):
        await act(f'in{c}'); await wheel(10, -50); await pg.wait_for_timeout(400 if c else 2500)
        await act(f'out{c}'); await wheel(10, 50); await pg.wait_for_timeout(400 if c else 2500)
    await act('deep'); await wheel(16, -50); await pg.wait_for_timeout(2000)
    await act('pan')
    for i in range(20): await pg.evaluate("viewer.scrollLeft+=60;viewer.scrollTop+=40"); await pg.wait_for_timeout(16)
    await pg.wait_for_timeout(1000)
    await act('farout'); await wheel(30, 50, ms=10); await pg.wait_for_timeout(2500)
    await act('pin'); await pinch(3.0); await pg.wait_for_timeout(2000)
    await act('pout'); await pinch(0.15, 20); await pg.wait_for_timeout(2500)
    fr = await pg.evaluate('(__stop(),__fr)')
    await cdp.send('Emulation.setCPUThrottlingRate', {'rate': 1})
    chk = sum(f['chk'] for f in fr); miss = [f for f in fr if f['miss']]
    why = {}
    for f in miss:
        for w in f['why']: why[f['a'] + ':' + w] = why.get(f['a'] + ':' + w, 0) + 1
    T.ok(chk > 3000, '線の上の点を十分に調べた', chk)
    T.ok(not miss, '拡大・縮小・指・一気に縮める・横に動かす：蛍光ペンもペンも消えるコマがない', {'コマ': len(miss), '内訳': why})
    T.perf('調べたコマ', len(fr), '')
    T.ok(not pg.errs, 'ページのエラーなし', pg.errs[:3])
