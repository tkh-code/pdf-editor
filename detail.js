// 拡大したときの細かい絵（v1.0.95）
// ページの絵は 1 枚の画像で、大きさに上限（4 倍・1,200 万画素）があるので、それより拡大すると PDF の線や文字がぼやける。
// 拡大・スクロールが止まったら、画面に見えている範囲（＋まわり）だけを画面と同じ細かさで描いて、ページの絵の上に重ねる。
// 位置と大きさはページに対する割合で持つので、次に拡大しても位置はずれない（描き直すまで少しぼやけるだけ）。
'use strict';
(() => {
const MARGIN = 0.25;         // 見えている範囲のまわりに足す割合（少しスクロールしても描き直さずに済む）
const MAXPX = 8e6;           // 1 枚の画素数の上限
const D = window.DETAIL = {n: 0, job: 0, t: 0, tasks: new Set()};
const dprOf = () => window.devicePixelRatio || 1;
const busy = () => { const N = (window.NBX && NBX.NB) || {}; return !!(N.pinch || N.pan || N.stroke || window.ZP); };

function drop(el){ const c = el && el._dt; if (!c) return; c.remove(); c.width = c.height = 0; el._dt = null; el.dispatchEvent(new Event('pgc')); }
function dropAll(){ for (const c of document.querySelectorAll('#pages .page > canvas.dt')){ const el = c.parentElement; if (el._dt === c) el._dt = null; c.remove(); c.width = c.height = 0; el.dispatchEvent(new Event('pgc')); } }
// ページの絵の細かさ（画面の 1 画素あたりの画像の画素）
function baseRes(el){ const c = el.querySelector(':scope > canvas.pgc'), img = el.querySelector(':scope > img'), w = c ? c.width : img && img.naturalWidth; return w && el.clientWidth ? w / el.clientWidth : 0; }

async function paint(el, p, job){
  const o = PJ.src.get(p.src); if (!o) return drop(el);
  const dpr = dprOf(), W = el.clientWidth, H = el.clientHeight, z0 = S.zoom;   // 描き始めの拡大率とページの大きさを控える（v1.0.107）
  if (!W || !H) return;
  const vr = viewer.getBoundingClientRect(), r = el.getBoundingClientRect();
  const mx = vr.width * MARGIN, my = vr.height * MARGIN;
  let x0 = Math.max(0, vr.left - mx - r.left), y0 = Math.max(0, vr.top - my - r.top);
  let x1 = Math.min(W, vr.right + mx - r.left), y1 = Math.min(H, vr.bottom + my - r.top);
  if (x1 <= x0 || y1 <= y0) return drop(el);
  let k = dpr; if ((x1 - x0) * (y1 - y0) * k * k > MAXPX) k = Math.sqrt(MAXPX / ((x1 - x0) * (y1 - y0)));
  if (baseRes(el) >= k * 0.9) return drop(el);   // ページの絵で足りている
  const c0 = el._dt;
  if (c0 && !c0._soft && c0._z === S.zoom && c0._k === k && c0._x0 <= x0 + 1 && c0._y0 <= y0 + 1 && c0._x1 >= x1 - 1 && c0._y1 >= y1 - 1) return;   // 今の絵で覆えている
  x0 = Math.floor(x0); y0 = Math.floor(y0); x1 = Math.ceil(x1); y1 = Math.ceil(y1);
  if (el._dtpre === S.zoom) el._dtpre = 0; else window.PAGEEXP?.(el, 'dt');
  const gate0 = el._gate && el._gate.b;   // 待ちを数えた組（index.html gateOf。拡大率が変わると新しい組になる）
  const busy0 = el._dtBusy = {};   // 描いている間（蛍光ペンの細かい絵は、描き上がった絵で重ねる。bake.js precompose）
  const idle = () => { if (el._dtBusy === busy0) el._dtBusy = null; };
  // やめたときは、待ちを数えた組から外す（v1.0.107：拡大率が変わったあとに PAGECANCEL を呼ぶと、新しい拡大率の組を数え違えた。
  // 組が入れ替わっていれば、古い組は入れ替わった時点で流れているので何もしない）
  const cancel = () => { idle(); if (el._dtNext === cv0) el._dtNext = null;
    if (S.zoom === z0) window.PAGECANCEL?.(el, 'dt');
    else if (gate0 && el._gate && el._gate.b === gate0){ gate0.pend--; window.gateCheck?.(gate0); } };
  // 描き始めから拡大率かページの大きさが変わった（v1.0.107：前は描き上がったときの拡大率の印を付けて、前の拡大率の位置・大きさのまま出し、
  // 蛍光ペンの所が数コマ白く・ずれて見えた）
  const moved = () => S.zoom !== z0 || el.clientWidth !== W || el.clientHeight !== H;
  let cv0 = null;
  const pg = await o.doc.getPage((p.index ?? 0) + 1); if (job !== D.job) return cancel();
  const v = pg.getViewport({scale: z0 * k, rotation: (pg.rotate + (p.rot || 0)) % 360});
  const cw = Math.ceil((x1 - x0) * k), ch = Math.ceil((y1 - y0) * k);
  const cv = document.createElement('canvas'); cv.className = 'dt'; cv.width = cw; cv.height = ch;
  const c = cv.getContext('2d', {alpha: false}); c.fillStyle = '#fff'; c.fillRect(0, 0, cw, ch);
  const task = pg.render({canvasContext: c, viewport: v, transform: [1, 0, 0, 1, -x0 * k, -y0 * k], annotationMode: o.annMode, background: '#ffffff'});
  task.__cv = cv; D.tasks.add(task); const tR = performance.now();
  try { await task.promise; cv._ms = performance.now() - tR; } catch (e){ cv.width = cv.height = 0; cancel(); return; } finally { D.tasks.delete(task); }
  if (job !== D.job || !el.isConnected){ cv.width = cv.height = 0; cancel(); return; }
  if (moved()){ cv.width = cv.height = 0; cancel(); D.nMoved = (D.nMoved || 0) + 1; soon(); return; }   // 捨てて、今の拡大率で描き直す
  Object.assign(cv.style, {left: x0 / W * 100 + '%', top: y0 / H * 100 + '%', width: (x1 - x0) / W * 100 + '%', height: (y1 - y0) / H * 100 + '%'});
  Object.assign(cv, {_z: z0, _k: k, _x0: x0, _y0: y0, _x1: x1, _y1: y1});
  window.NBAKE?.dtBake?.(el, cv);   // 写すのが遅い端末：蛍光ペンを画面に出す前にこの絵に直接描く（bake.js、v1.0.102）
  const z = z0;
  cv0 = cv; el._dtNext = cv; idle();
  const put = () => {   // 書き込みの細かい絵（bake.js の view）と同じコマで出す
    if (el._dtNext === cv) el._dtNext = null;
    if (!el.isConnected || moved()){ cv.width = cv.height = 0; return; }
    el.insertBefore(cv, el.querySelector(':scope > .layer'));
    drop(el); el._dt = cv; D.n++; el.dispatchEvent(new Event('pgc'));   // 蛍光ペンを新しい細かい絵と重ね直す（bake.js）
  };
  // 書き込みの細かい絵がこれから出るなら、描き上がるまで待ってから入れ替えに出す（同じコマで出すため。待つのは最長 1.2 秒）
  const t0 = performance.now();
  while (window.NBAKE && NBAKE.ivPending && NBAKE.ivPending(el) && performance.now() - t0 < 1200){
    await new Promise(r => requestAnimationFrame(r));
    if (job !== D.job || !el.isConnected || moved()){ cv.width = cv.height = 0; cancel(); return; }
  }
  window.PAGESWAP ? PAGESWAP(el, 'dt', put) : put();
}

// 描いている途中の PDF をやめる。先に絵の大きさを 0 にする（v1.0.103：PDF.js はやめるときに途中の絵（透明の重なりなど）を
// 描き先へ写し戻し、重い PDF では 1 回 300〜770ms 止まっていた。描き先は捨てるので写さなくてよい）
function stop(t){ try { if (t.__cv){ t.__cv.width = t.__cv.height = 0; } t.cancel(); } catch (e){} }
async function now(){
  if (busy()){ soon(); return; }
  const job = ++D.job; for (const t of D.tasks) stop(t);
  const vr = viewer.getBoundingClientRect(), keep = new Set();
  for (const el of pagesEl.querySelectorAll(':scope > .page')){
    const r = el.getBoundingClientRect();
    if (r.bottom < vr.top || r.top > vr.bottom || r.right < vr.left || r.left > vr.right) continue;
    const p = pageById(el.dataset.pid); if (!p || p.src === 'blank') continue;
    keep.add(el);
    try { await paint(el, p, job); } catch (e){}
    if (el._dtpre){ el._dtpre = 0; window.PAGECANCEL?.(el, 'dt'); }   // 描かなかった（足りていた・覆えていた）
    if (job !== D.job) return;
  }
  for (const c of [...document.querySelectorAll('#pages .page > canvas.dt')]) if (!keep.has(c.parentElement)) drop(c.parentElement);
}
function soon(ms){ clearTimeout(D.t); pre(); D.t = setTimeout(now, ms ?? 220); }
// 細かい絵が要りそうなページを先に知らせる（書き込みの細かい絵が先にできても、PDF の細かい絵を待って同じコマで出すため）
function need(p){
  const [w, h] = vis(p), z = S.zoom, d = dprOf(), sc = Math.min(4, z * d), kc = Math.min(1, Math.sqrt(PJ_MAXPX / (w * h * sc * sc)));
  return sc * kc / z < d * 0.9;
}
function pre(){
  if (busy() || typeof window.PAGEEXP !== 'function') return;
  const vr = viewer.getBoundingClientRect();
  for (const el of pagesEl.querySelectorAll(':scope > .page')){
    const r = el.getBoundingClientRect();
    if (r.bottom < vr.top || r.top > vr.bottom || r.right < vr.left || r.left > vr.right) continue;
    const p = pageById(el.dataset.pid); if (!p || p.src === 'blank' || !PJ.src.get(p.src)) continue;
    if (el._dtpre !== S.zoom && need(p)){ el._dtpre = S.zoom; PAGEEXP(el, 'dt'); }
  }
}
D.soon = soon; D.now = now; D.dropAll = dropAll;
// このページに細かい絵を描くか（paint と同じ決め方、描きはしない）。bake.js が蛍光ペンの細かい絵を作るか決めるのに使う（v1.0.102）
D.will = (el, p) => {
  if (!p || p.src === 'blank' || !PJ.src.get(p.src)) return false;
  const dpr = dprOf(), W = el.clientWidth, H = el.clientHeight; if (!W || !H) return false;
  const vr = viewer.getBoundingClientRect(), r = el.getBoundingClientRect(), mx = vr.width * MARGIN, my = vr.height * MARGIN;
  const x0 = Math.max(0, vr.left - mx - r.left), y0 = Math.max(0, vr.top - my - r.top), x1 = Math.min(W, vr.right + mx - r.left), y1 = Math.min(H, vr.bottom + my - r.top);
  if (x1 <= x0 || y1 <= y0) return false;
  let k = dpr; if ((x1 - x0) * (y1 - y0) * k * k > MAXPX) k = Math.sqrt(MAXPX / ((x1 - x0) * (y1 - y0)));
  return !(baseRes(el) >= k * 0.9);
};
// 蛍光ペンを消した所をページの絵で描き直した（少しぼやける）：あとで描き直してくっきり戻す（_soft は bake.js が付ける）
// 続けて消している間は描き直さない（手が止まって 0.8 秒たってから 1 回）
let redoT = 0, actT = 0;
for (const ev of ['pointerdown', 'pointermove', 'wheel', 'touchstart', 'touchmove']) viewer.addEventListener(ev, () => { actT = performance.now(); }, {passive: true, capture: true});
// v1.0.103：範囲だけ描き直す（D.fix）ので、これは控え（描くのに時間がかかる PDF は範囲の描き直しをせず、これで描き直す）
D.redo = el => { const W = 800;
  D.redoAt = performance.now(); clearTimeout(redoT); redoT = setTimeout(function chk(){
  const t = performance.now(); if (busy() || t - actT < W || t - D.redoAt < W){ redoT = setTimeout(chk, 100); return; }
  redoT = 0; soon(0); }, W); };
// 消した・動かした所だけ、PDF の細かい絵を描き直す（v1.0.103）。前はページの絵（粗い）で埋めて、手が止まって 0.8 秒たってから
// 細かい絵を全部描き直していた（重い PDF では 1.5 秒ほどぼやけたまま）。範囲だけ小さな canvas に描き、細かい絵に写して蛍光ペンを描き足す
const FX = new Map(); let fxT = 0, fxRun = false;
const SLOW = 300;   // 細かい絵を描くのにこれより長くかかった PDF は、範囲だけの描き直しをしない（ms）
const uni = (a, b) => ({x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1)});
// 範囲は重なるものだけまとめる（離れた所を 1 つの四角にすると、描いて写す画素が増える）
const area = r => (r.x1 - r.x0) * (r.y1 - r.y0);
D.fix = (el, rects) => {
  const d = el._dt; if (d && d._ms > SLOW) return;   // 描くのに時間がかかる PDF：範囲でもほぼ同じだけかかるので、手が止まってから全体を描き直す（D.redo）
  const L = FX.get(el) || [];
  for (const q of rects){
    let c = {...q};
    for (let i = 0; i < L.length; i++){ const u = uni(L[i], c); if (area(u) <= (area(L[i]) + area(c)) * 1.3){ c = u; L.splice(i, 1); i = -1; } }
    L.push(c);
  }
  FX.set(el, L); clearTimeout(fxT); fxT = setTimeout(fixRun, 100);   // 続けて消しているときは、止まって 0.1 秒たってから（v1.0.104：50ms では消す合間に描き直しが始まり、続けて消す間の止まりが増えた）
  for (const t of D.fxTasks) if (t.__el === el) stop(t);   // 描いている途中の描き直しはやめる（続けて消している間、画面の合成の手間を増やさない。v1.0.104）
};
async function fixRun(){
  fxT = 0; if (fxRun) return;
  if (busy()){ fxT = setTimeout(fixRun, 60); return; }   // 書いている・ピンチの間は待つ
  fxRun = true;
  try {
    for (const [el, L] of [...FX]){
      FX.delete(el);
      const c = el._dt, p = el.isConnected && pageById(el.dataset.pid), o = p && PJ.src.get(p.src);
      if (!c || !c.isConnected || !c._soft || !o || c._z !== S.zoom) continue;
      const sv = c._sv;
      if (await fix1(el, c, p, o, L) && c._sv === sv && el._dt === c) c._soft = false;   // 描いている間にほかの所を消していなければ、もうくっきり
    }
  } finally { fxRun = false; }
  if (FX.size && !fxT) fxT = setTimeout(fixRun, 30);
}
// 範囲の並び L を囲む四角を 1 回で描き（PDF.js は範囲が小さくても描く手間はあまり変わらない）、範囲ごとに写す
async function fix1(el, c, p, o, L){
  const sv = c._sv;
  const k = c._k, z = c._z;
  const R = L.map(r => {
    const x0 = Math.max(0, Math.floor(r.x0 * z * k - c._x0 * k) - 2), y0 = Math.max(0, Math.floor(r.y0 * z * k - c._y0 * k) - 2);
    const x1 = Math.min(c.width, Math.ceil(r.x1 * z * k - c._x0 * k) + 2), y1 = Math.min(c.height, Math.ceil(r.y1 * z * k - c._y0 * k) + 2);
    return {x0, y0, x1, y1};
  }).filter(r => r.x1 > r.x0 && r.y1 > r.y0);
  if (!R.length) return true;
  const U = R.reduce(uni);
  const pg = await o.doc.getPage((p.index ?? 0) + 1);
  const v = pg.getViewport({scale: z * k, rotation: (pg.rotate + (p.rot || 0)) % 360});
  const cv = document.createElement('canvas'); cv.width = U.x1 - U.x0; cv.height = U.y1 - U.y0;
  const g = cv.getContext('2d', {alpha: false}); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  const task = pg.render({canvasContext: g, viewport: v, transform: [1, 0, 0, 1, -(c._x0 * k + U.x0), -(c._y0 * k + U.y0)], annotationMode: o.annMode, background: '#ffffff'});
  // 書き始めたら、区切りで待つ（書いている間に PDF を描いて線が引っかからないように）
  task.onContinue = cont => { const go = () => { if (busy()) setTimeout(go, 60); else cont(); }; go(); };
  task.__cv = cv; task.__el = el; D.fxTasks.add(task);
  let ok = true;
  try { await task.promise; } catch (e){ ok = false; } finally { D.fxTasks.delete(task); }
  if (!ok || el._dt !== c || !c.isConnected || c._z !== S.zoom || !c.width){ cv.width = cv.height = 0; if (!ok && el._dt === c && c.isConnected && c._z === S.zoom) D.fix(el, L); return false; }   // やめた：範囲は次にまとめる
  if (busy()){ cv.width = cv.height = 0; D.fix(el, L); return false; }   // 描いている間に書き始めた：あとでもう一度
  // 描いている間にまた消した（続けて消している）：写さずに、次の描き直しにまとめる（v1.0.104：続けて消すと、消すたびに写して止まっていた）
  if (c._sv !== sv){ cv.width = cv.height = 0; D.fix(el, L); return false; }
  // 写すのは画面の合成が落ち着いてから（消した直後は、合成が終わるまで写す側が待たされて 20〜170ms 止まった。bake.js）。待つのは最長 120ms
  if (window.NBAKE && NBAKE.calmWait && !NBAKE.calm()){
    await NBAKE.calmWait(120);
    if (el._dt !== c || !c.isConnected || c._z !== S.zoom || !c.width || busy() || c._sv !== sv){ cv.width = cv.height = 0; if (el._dt === c) D.fix(el, L); return false; }
  }
  const ctx = c.getContext('2d');
  for (const r of R){
    ctx.drawImage(cv, r.x0 - U.x0, r.y0 - U.y0, r.x1 - r.x0, r.y1 - r.y0, r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
    // 蛍光ペンを描き足す（bake.js）。範囲はページの単位
    window.NBAKE?.dtHl?.(el, c, {x0: (r.x0 / k + c._x0) / z, y0: (r.y0 / k + c._y0) / z, x1: (r.x1 / k + c._x0) / z, y1: (r.y1 / k + c._y0) / z});
  }
  cv.width = cv.height = 0;
  D.nfix = (D.nfix || 0) + 1;
  return true;
}
D.fxTasks = new Set();
// 蛍光ペンを直接描けなくなった（白塗りを足したなど）：細かい絵を捨てて描き直す
D.unbake = el => { drop(el); soon(); };
viewer.addEventListener('scroll', () => soon(), {passive: true});
addEventListener('resize', () => soon());
// ページの絵が描き上がったとき（細かさが足りているかが変わる）
document.addEventListener('load', e => { if (e.target.tagName === 'IMG' && e.target.parentElement?.classList.contains('page')) soon(); }, true);
})();
