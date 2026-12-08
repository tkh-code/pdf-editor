// 手書きをページごとに 1 枚の絵（canvas）にまとめて表示する（iPad のかくつき対策）
// 線は 1 本ずつ別の要素（SVG）なので、手書きの多いノートでは、スクロール・拡大のたびに数千本を描き直していた
// （WebKit で手書き 600 本のページのスクロールが 1 コマ約 200ms）。
// 要素は当たり判定（指でたたいて選ぶ・投げ縄）のために残し、中の SVG だけ隠す。
// 選んでいる線・投げ縄で選んだ線・動かしている線は絵に入れず、そのまま要素で見せる。
// 絵は少しずつ（1 回 6ms まで）描き、スクロール・拡大・書いている間は止める（指の動きを待たせない）。
'use strict';
(() => {
const MIN = 20;              // これより少ない線のページはまとめない（効果が小さい）
const MAXPX = 4e6;           // 1 枚の canvas の画素数の上限（iPad の canvas メモリ対策）
const SLICE = 6;             // 1 回に描く時間（ms）
const near = new Set();      // 画面の近くにあるページ（離れたページの絵は捨てる）
const BK = window.NBAKE = {on: true, n: 0};
const NB = window.NBX && NBX.NB;
const dpr = () => Math.min(2, window.devicePixelRatio || 1);
let scrollT = 0;
viewer.addEventListener('scroll', () => { scrollT = performance.now(); }, {passive: true});
const moving = () => !!(NB && (NB.stroke || NB.pinch || NB.pan)) || !!window.ZP;   // 書いている・ピンチ中は描かない
const scrolling = () => performance.now() - scrollT < 150;                           // スクロール中は 1 回の時間を短く
const held = pel => pel._bkHold === true || (typeof pel._bkHold === 'number' && performance.now() - pel._bkHold < 2000);

function inkEls(layer){
  const r = [];
  for (const c of layer.children){
    if (!c._ink) continue;
    const l = c.classList;
    if (l.contains('sel') || l.contains('lsel') || l.contains('nx-fut') || l.contains('nx-now')) continue;
    if (c.style.transform || c.style.filter || c.style.opacity) continue;
    r.push(c);
  }
  return r;
}
// 絵の中身は b.ents（要素・見た目の値・点列・描いたときの範囲）。点列を動かすと別の配列になるので、点列そのもので比べる
const ent = c => ({c, k: c._ink.k, p: c._ink.p, box: annBox(c._ink.a)});
const alive = (e, set) => set.has(e.c) && e.c._ink.k === e.k && e.c._ink.p === e.p;
const zero = b => { b.pen.width = b.pen.height = b.hl.width = b.hl.height = 0; };
function unplace(b){ b.pen.remove(); b.hl.remove(); for (const c of b.marked) c.classList.remove('bk'); b.marked = new Set(); }
function free(pel){
  const b = pel._bk; pel._bkTok = (pel._bkTok || 0) + 1; if (!b) return;
  unplace(b); zero(b); pel._bk = null;
}
// 一時的に絵をやめて要素で見せる（部分消し・再生中の薄表示など、要素を直接いじる操作の前に呼ぶ）
BK.off = (pel, keep) => { if (!pel) return; pel._bkHold = keep ? true : performance.now(); free(pel); };
BK.release = pel => { if (pel){ pel._bkHold = 0; schedule(pel); } };

// 絵から一部の線を抜く：抜く線の（描いたときの）範囲だけ消し、その範囲にかかる残りの線を描き直す
// （消しゴム・投げ縄や選択で選んだ線・動かした線。絵をやめて要素に戻すと、その間スクロールが重い）
function cut(b, gone){
  const set = new Set(gone); b.ents = b.ents.filter(e => !set.has(e));
  for (const g of gone){
    const a = g.c._ink.a, m = (+a.width || 2) * 2 + 2, x0 = g.box.x - m, y0 = g.box.y - m, x1 = g.box.x + g.box.w + m, y1 = g.box.y + g.box.h + m;
    for (const [cv, hl] of [[b.pen, false], [b.hl, true]]){
      if (!cv.width) continue;
      const ctx = cv.getContext('2d');
      ctx.save(); ctx.setTransform(cv.width / cv._W, 0, 0, cv.height / cv._H, 0, 0);
      ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip(); ctx.clearRect(x0, y0, x1 - x0, y1 - y0);
      for (const e of b.ents){
        const q = e.c._ink.a; if (!!q.hl !== hl) continue;
        const qb = e.box; if (qb.x > x1 || qb.y > y1 || qb.x + qb.w < x0 || qb.y + qb.h < y0) continue;
        paint(ctx, q);
      }
      ctx.restore(); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    }
  }
}
// 今の要素の並びに絵を合わせる。抜けた・変わった線は絵から抜く（多すぎるときは絵をやめる）。false なら絵は使えない
function sync(b, els){
  const set = new Set(els), gone = b.ents.filter(e => !alive(e, set));
  if (gone.length > 40) return false;
  if (gone.length) cut(b, gone);
  return true;
}
BK.cut = pel => { const b = pel && pel._bk; if (!b) return; const layer = pel.querySelector('.layer'); if (!sync(b, inkEls(layer))){ unplace(b); return; } place(layer, b); };

// 手書きの SVG（inkSVG の結果）を canvas の命令に直す（1 本ずつの SVG と同じ見た目）
const ATTR = /([\w-]+)="([^"]*)"/g;
const memo = new WeakMap();
function cmd(a){
  const s = inkSVG(a), m = memo.get(a);
  if (m && m.s === s) return m.c;
  const tag = (s.match(/^<(\w+)/) || [])[1], at = {};
  for (const x of s.matchAll(ATTR)) at[x[1]] = x[2];
  let d = at.d;
  if (tag === 'polyline'){ const v = (at.points || '').trim().split(/[\s,]+/); d = ''; for (let i = 0; i + 1 < v.length; i += 2) d += (i ? 'L' : 'M') + v[i] + ' ' + v[i + 1]; }
  const c = {path: d ? new Path2D(d) : null, fill: at.fill && at.fill !== 'none' ? at.fill : null, fo: at['fill-opacity'] != null ? +at['fill-opacity'] : 1,
    stroke: at.stroke && at.stroke !== 'none' ? at.stroke : null, so: at['stroke-opacity'] != null ? +at['stroke-opacity'] : 1, sw: +(at['stroke-width'] || 1),
    cap: at['stroke-linecap'] || 'butt', join: at['stroke-linejoin'] || 'miter', dash: at['stroke-dasharray'] ? at['stroke-dasharray'].split(/[\s,]+/).map(Number) : null,
    blend: !!(a.hl && !a.stack)};
  memo.set(a, {s, c}); return c;
}
function paint(ctx, a){
  const c = cmd(a); if (!c.path) return;
  ctx.globalCompositeOperation = c.blend ? 'darken' : 'source-over';
  if (c.fill){ ctx.globalAlpha = c.fo; ctx.fillStyle = c.fill; ctx.fill(c.path); }
  if (c.stroke){ ctx.globalAlpha = c.so; ctx.strokeStyle = c.stroke; ctx.lineWidth = c.sw; ctx.lineCap = c.cap; ctx.lineJoin = c.join; ctx.setLineDash(c.dash || []); ctx.stroke(c.path); }
}
// 少しずつ描く。途中で取り消されたら false
async function drawAll(pel, tok, cv, list){
  const ctx = cv.getContext('2d');
  ctx.setTransform(cv.width / cv._W, 0, 0, cv.height / cv._H, 0, 0);
  let i = 0;
  while (i < list.length){
    if (tok !== pel._bkTok) return false;
    if (moving()){ await new Promise(r => setTimeout(r, 120)); continue; }
    const t0 = performance.now();
    const lim = scrolling() ? SLICE / 2 : SLICE;
    while (i < list.length && performance.now() - t0 < lim) paint(ctx, list[i++]._ink.a);
    if (i < list.length) await new Promise(r => setTimeout(r, 0));
  }
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  return tok === pel._bkTok;
}
// 絵は画素ぴったりの大きさで見せる（ページの幅に合わせて 1 画素未満でも引き伸ばすと、線が細くにじむ）。画素数の上限で小さく作ったときだけ引き伸ばす
function canvas(cw, ch, W, H, cls, fit){
  const c = document.createElement('canvas'); c.width = cw; c.height = ch; c._W = W; c._H = H; c.className = cls;
  if (fit){ c.style.width = cw / dpr() + 'px'; c.style.height = ch / dpr() + 'px'; }
  return c;
}

async function bake(pel){
  if (!BK.on || !pel.isConnected || !near.has(pel)) return;
  if (held(pel)){ schedule(pel, 300); return; }
  if (moving()){ schedule(pel, 150); return; }
  const p = pageById(pel.dataset.pid), layer = pel.querySelector('.layer'); if (!p || !layer) return;
  const els = inkEls(layer), old = pel._bk;
  if (els.length < MIN){ if (old) free(pel); return; }
  const z = S.zoom, [W, H] = vis(p);
  const k = Math.min(z * dpr(), Math.sqrt(MAXPX / (W * H)));
  const cw = Math.max(1, Math.round(W * k)), ch = Math.max(1, Math.round(H * k)), size = cw + 'x' + ch;
  const tok = pel._bkTok = (pel._bkTok || 0) + 1;
  let b;
  if (old && old.size === size && sync(old, els)){
    const inB = new Set(old.ents.map(e => e.c)), fresh = els.filter(c => !inB.has(c));
    if (!fresh.length){ place(layer, old); return; }
    // 書き足しただけ（増えた線がすべて絵の線より後ろ・普通のペン）なら、増えた線だけ描き足す
    const last = old.ents.length ? els.indexOf(old.ents[old.ents.length - 1].c) : -1;
    if (fresh.every(c => !c._ink.a.hl && els.indexOf(c) > last)){
      if (!await drawAll(pel, tok, old.pen, fresh)) return;
      if (!pel.isConnected || pel._bk !== old) return;
      old.ents.push(...fresh.map(ent)); b = old;
    }
  }
  if (!b){
    const hl = els.filter(c => c._ink.a.hl), pen = els.filter(c => !c._ink.a.hl);
    const fit = k >= z * dpr() - 1e-9;
    b = {pen: canvas(cw, ch, W, H, 'nb-bake', fit), hl: hl.length ? canvas(cw, ch, W, H, 'nb-bake hl', fit) : canvas(0, 0, W, H, 'nb-bake hl'), size, ents: els.map(ent), marked: new Set(), hasHl: hl.length > 0};   // 蛍光ペンがなければ絵を持たない（メモリ）
    const ok = await drawAll(pel, tok, b.hl, hl) && await drawAll(pel, tok, b.pen, pen);
    if (!ok){ zero(b); return; }
  }
  // 描いている間に書き換わっていたら、合わせられる分だけ合わせる（増えた線は次の描き直しで）
  if (!pel.isConnected || held(pel)){ if (b !== old) zero(b); return; }
  const now = inkEls(layer);
  if (!sync(b, now)){ if (b !== old) zero(b); schedule(pel); return; }
  if (old && old !== b){ unplace(old); zero(old); }
  pel._bk = b; place(layer, b); BK.n++;
  if (now.length !== b.ents.length) schedule(pel);
}
// 絵を層に入れ、絵に入った線の SVG を隠す。蛍光ペンの絵は白塗り・紙の上、ほかの書き込みの下。ペンの絵はいちばん上
function place(layer, b){
  if (b.hasHl){
    let ref = layer.firstChild;
    while (ref && ref.classList && (ref.classList.contains('nb-paper') || ref.classList.contains('mask') || ref.classList.contains('whiteout') || ref.classList.contains('redact'))) ref = ref.nextSibling;
    if (b.hl.parentNode !== layer || b.hl.nextSibling !== ref) layer.insertBefore(b.hl, ref);
  } else b.hl.remove();
  if (b.pen.parentNode !== layer) layer.appendChild(b.pen);
  const set = new Set(b.ents.map(e => e.c));
  for (const c of b.marked) if (!set.has(c)) c.classList.remove('bk');
  for (const c of set) if (!c.classList.contains('bk')) c.classList.add('bk');
  b.marked = set;
}
function schedule(pel, ms){
  clearTimeout(pel._bkT);
  pel._bkT = setTimeout(() => { pel._bkT = 0; bake(pel); }, ms ?? 120);
}
BK.schedule = schedule;

// renderLayer のあと：層を作り直すと絵が外れるので、すぐ戻す。抜けた・選んだ線は絵から抜き、増えた線は要素で見せて少しあとで描き足す
// （拡大縮小のあとは引き伸ばした絵を見せたまま、細かく描き直す）
const _renderLayer = window.renderLayer;
window.renderLayer = function(p, el){
  const r = _renderLayer.apply(this, arguments);
  const pel = el || pageEl(p.id);
  if (pel && pel._bk){
    const layer = pel.querySelector('.layer'), b = pel._bk;
    if (pel._bkHold !== true && sync(b, inkEls(layer))) place(layer, b);
    else unplace(b);
  }
  if (pel) schedule(pel);
  return r;
};

// 画面の近くのページだけ絵を持つ。近づいたら描き、十分離れたら捨てる（行ったり来たりで描き直さないよう、捨てる範囲は広め）
const io = new IntersectionObserver(es => {
  for (const e of es){ const pel = e.target; if (e.isIntersecting){ near.add(pel); schedule(pel, 60); } }
}, {root: viewer, rootMargin: '2000px'});
const io2 = new IntersectionObserver(es => {
  for (const e of es){ const pel = e.target; if (!e.isIntersecting){ near.delete(pel); clearTimeout(pel._bkT); free(pel); } }
}, {root: viewer, rootMargin: '5000px'});
const watch = () => { for (const el of pagesEl.children) if (el.classList.contains('page') && !el._bkObs){ el._bkObs = true; io.observe(el); io2.observe(el); } };
new MutationObserver(ms => {
  for (const m of ms) for (const n of m.removedNodes) if (n._bkObs){ io.unobserve(n); io2.unobserve(n); near.delete(n); n._bkObs = false; free(n); }
  watch();
}).observe(pagesEl, {childList: true});
watch();
})();
