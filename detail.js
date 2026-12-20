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
  const dpr = dprOf(), W = el.clientWidth, H = el.clientHeight;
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
  const busy0 = el._dtBusy = {};   // 描いている間（蛍光ペンの細かい絵は、描き上がった絵で重ねる。bake.js precompose）
  const idle = () => { if (el._dtBusy === busy0) el._dtBusy = null; };
  const cancel = () => { idle(); if (el._dtNext === cv0) el._dtNext = null; window.PAGECANCEL?.(el, 'dt'); };
  let cv0 = null;
  const pg = await o.doc.getPage((p.index ?? 0) + 1); if (job !== D.job) return cancel();
  const v = pg.getViewport({scale: S.zoom * k, rotation: (pg.rotate + (p.rot || 0)) % 360});
  const cw = Math.ceil((x1 - x0) * k), ch = Math.ceil((y1 - y0) * k);
  const cv = document.createElement('canvas'); cv.className = 'dt'; cv.width = cw; cv.height = ch;
  const c = cv.getContext('2d', {alpha: false}); c.fillStyle = '#fff'; c.fillRect(0, 0, cw, ch);
  const task = pg.render({canvasContext: c, viewport: v, transform: [1, 0, 0, 1, -x0 * k, -y0 * k], annotationMode: o.annMode, background: '#ffffff'});
  D.tasks.add(task);
  try { await task.promise; } catch (e){ cv.width = cv.height = 0; cancel(); return; } finally { D.tasks.delete(task); }
  if (job !== D.job || !el.isConnected){ cv.width = cv.height = 0; cancel(); return; }
  Object.assign(cv.style, {left: x0 / W * 100 + '%', top: y0 / H * 100 + '%', width: (x1 - x0) / W * 100 + '%', height: (y1 - y0) / H * 100 + '%'});
  Object.assign(cv, {_z: S.zoom, _k: k, _x0: x0, _y0: y0, _x1: x1, _y1: y1});
  window.NBAKE?.dtBake?.(el, cv);   // 写すのが遅い端末：蛍光ペンを画面に出す前にこの絵に直接描く（bake.js、v1.0.102）
  const z = S.zoom;
  cv0 = cv; el._dtNext = cv; idle();
  const put = () => {   // 書き込みの細かい絵（bake.js の view）と同じコマで出す
    if (el._dtNext === cv) el._dtNext = null;
    if (!el.isConnected || S.zoom !== z){ cv.width = cv.height = 0; return; }
    el.insertBefore(cv, el.querySelector(':scope > .layer'));
    drop(el); el._dt = cv; D.n++; el.dispatchEvent(new Event('pgc'));   // 蛍光ペンを新しい細かい絵と重ね直す（bake.js）
  };
  // 書き込みの細かい絵がこれから出るなら、描き上がるまで待ってから入れ替えに出す（同じコマで出すため。待つのは最長 1.2 秒）
  const t0 = performance.now();
  while (window.NBAKE && NBAKE.ivPending && NBAKE.ivPending(el) && performance.now() - t0 < 1200){
    await new Promise(r => requestAnimationFrame(r));
    if (job !== D.job || !el.isConnected || S.zoom !== z){ cv.width = cv.height = 0; cancel(); return; }
  }
  window.PAGESWAP ? PAGESWAP(el, 'dt', put) : put();
}

async function now(){
  if (busy()){ soon(); return; }
  const job = ++D.job; for (const t of D.tasks) try { t.cancel(); } catch (e){}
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
D.redo = el => { D.redoAt = performance.now(); clearTimeout(redoT); redoT = setTimeout(function chk(){
  const t = performance.now(); if (busy() || t - actT < 800 || t - D.redoAt < 800){ redoT = setTimeout(chk, 250); return; }
  redoT = 0; soon(0); }, 800); };
// 蛍光ペンを直接描けなくなった（白塗りを足したなど）：細かい絵を捨てて描き直す
D.unbake = el => { drop(el); soon(); };
viewer.addEventListener('scroll', () => soon(), {passive: true});
addEventListener('resize', () => soon());
// ページの絵が描き上がったとき（細かさが足りているかが変わる）
document.addEventListener('load', e => { if (e.target.tagName === 'IMG' && e.target.parentElement?.classList.contains('page')) soon(); }, true);
})();
