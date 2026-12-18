// 手書きをページ・レイヤーごとの canvas に描く（v1.0.96）
// 前は線 1 本ごとに要素（SVG）を作り、多いページでは絵（canvas）に焼いて SVG を隠していた。要素が数千あるだけで、
// 1 本書くたび・スクロールのたびに重かった（5000 本のページで 1 本書き終わると 0.3〜0.7 秒止まる）。
// 今は p.anns から直接 canvas に描く。要素を作るのは、選んでいる線・投げ縄で選んだ線・再生中の線（index.html の renderLayer）だけ。
// ・canvas は「レイヤー × 種類」ごと：蛍光ペン（比較（暗）で重ねる）と、ペン（重ね塗りの蛍光ペン・テープ・ペンの順）。
//   置く場所は renderLayer が決める（レイヤー順、同じレイヤーでは 白塗り → 蛍光ペン → ペン → ほかの書き込み）
// ・変わった線だけ描き直す：後ろに足した線は上に描き足し、消えた・変わった線は、その範囲だけ消して描き直す
// ・全部描き直すとき（開いた・拡大した）は少しずつ（1 回 6ms まで）描き、書いている間・ピンチ中は止める。拡大のあとは、描き終わるまで前の絵を引き伸ばして見せる
// ・拡大して canvas の画素の上限に当たったら、見えている範囲だけ画面と同じ細かさで描いた絵（view）を上に重ねる
// ・当たり判定（たたいて選ぶ）は、格子の索引＋線の中心からの距離
'use strict';
(() => {
const MAXPX = 4e6;           // 1 枚の canvas の画素数の上限（iPad の canvas メモリ対策）
const VMAX = 6e6, VM = 300;  // 細かい絵（view）の画素数の上限・まわりの余白（画面の画素）
const SLICE = 6;             // 1 回に描く時間（ms）
const MANY = 60;             // 変わった線がこれより多いときは、範囲を 1 つの四角にまとめて描き直す
const HUGE = 800;            // これより多いときは、頭から少しずつ描き直す
const IK = window.NBAKE = window.INKC = {on: true, n: 0, nv: 0, st: {slice: 0, slices: 0, full: 0, part: 0, add: 0}};
const NB = () => (window.NBX && NBX.NB) || {};
const dpr = () => Math.min(2, window.devicePixelRatio || 1);
let scrollT = 0;
const act = new Set();       // 画面の近くで canvas を持っているページ
const moving = () => { const n = NB(); return !!(n.stroke || n.pinch || n.pan) || !!window.ZP; };
const scrolling = () => performance.now() - scrollT < 150;
const sleep = ms => new Promise(r => setTimeout(r, ms));
viewer.addEventListener('scroll', () => { scrollT = performance.now(); for (const pel of act) for (const s of slotsOf(pel)) if (s.d && !s.d.fit) viewSoon(s); }, {passive: true});

// ---- 描いた線の記録（同じ線かを、見た目に関わる値で比べる） ----
const byc = a => (S.byColor && a.by) ? a.by : '';
function ent(a){
  const b = annBox(a), m = 2 + (S.byColor ? 4 : 0) / (S.zoom || 1);
  return {a, p: a.points, n: a.points.length, c: a.color, w: a.width, o: a.opacity, d: a.dash, op: a.open, st: a.stack, hl: a.hl, by: byc(a),
    x0: b.x - m, y0: b.y - m, x1: b.x + b.w + m, y1: b.y + b.h + m};
}
const same = (e, a, bc) => e.a === a && e.p === a.points && e.n === a.points.length && e.c === a.color && e.w === a.width && e.o === a.opacity &&
  e.d === a.dash && e.op === a.open && e.st === a.stack && e.hl === a.hl && e.by === (bc && a.by ? a.by : '');
const hit = (e, r) => !(e.x0 > r.x1 || e.y0 > r.y1 || e.x1 < r.x0 || e.y1 < r.y0);

// ---- canvas ----
const zcv = c => { if (c){ c.remove(); c.width = c.height = 0; } };
// 変換（ページの単位 → 画素）。view は見えている範囲だけなので原点をずらす
const tf = T => T.r ? [T.k, 0, 0, T.k, -T.r.x0 * T.k, -T.r.y0 * T.k] : [T.cv.width / T.W, 0, 0, T.cv.height / T.H, 0, 0];
function drawOne(ctx, a, T){
  if (S.byColor && a.by){ ctx.shadowColor = authorColor(a.by); ctx.shadowBlur = 2 * T.k / S.zoom; }   // 書いた人の色の縁取り（前は要素の drop-shadow）
  INK.draw(ctx, a);
  if (S.byColor && a.by){ ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; }
}
const reset = ctx => { ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; };
// 決まった範囲（ページの単位の四角の並び）だけ消して描き直す。四角は画素の境目に合わせる（つなぎ目が出ないように）
function redrawRects(T, ents, rects){
  if (!T || !T.cv || !T.cv.width) return;
  const ctx = T.cv.getContext('2d'), m = tf(T), cw = T.cv.width, ch = T.cv.height;
  for (const r of rects){
    const x0 = Math.max(0, Math.floor(r.x0 * m[0] + m[4])), y0 = Math.max(0, Math.floor(r.y0 * m[3] + m[5]));
    const x1 = Math.min(cw, Math.ceil(r.x1 * m[0] + m[4])), y1 = Math.min(ch, Math.ceil(r.y1 * m[3] + m[5]));
    if (x1 <= x0 || y1 <= y0) continue;
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(x0, y0, x1 - x0, y1 - y0);
    ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip(); ctx.setTransform(...m);
    const pr = {x0: (x0 - m[4]) / m[0], y0: (y0 - m[5]) / m[3], x1: (x1 - m[4]) / m[0], y1: (y1 - m[5]) / m[3]};
    for (const e of ents) if (hit(e, pr)) drawOne(ctx, e.a, T);
    reset(ctx); ctx.restore(); ctx._dash = false;
  }
}
function drawAdd(T, list){
  if (!T || !T.cv || !T.cv.width) return;
  const ctx = T.cv.getContext('2d'); ctx.setTransform(...tf(T));
  for (const a of list) drawOne(ctx, a, T);
  reset(ctx);
}
// 重なる四角をまとめる（少ない回数で描き直す）
function merge(rs){
  const out = [];
  for (const r of rs){
    let c = {...r};
    for (let i = 0; i < out.length; i++){ const o = out[i]; if (hit(o, c)){ c = {x0: Math.min(o.x0, c.x0), y0: Math.min(o.y0, c.y0), x1: Math.max(o.x1, c.x1), y1: Math.max(o.y1, c.y1)}; out.splice(i, 1); i = -1; } }
    out.push(c);
  }
  return out;
}

// ---- ページの slot（レイヤー × 種類の canvas の入れ物） ----
const slotsOf = pel => pel._ik ? pel._ik.values() : [];
IK.slot = (pel, key, kind) => {
  const m = pel._ik || (pel._ik = new Map());
  let s = m.get(key);
  if (!s){
    const div = document.createElement('div'); div.className = 'nb-ink' + (kind === 'hl' ? ' hl' : ''); div.dataset.k = key;
    s = {key, kind, div, pel, d: null, j: null, v: null, list: [], tok: 0, vtok: 0, W: 0, H: 0, byc: false};
    m.set(key, s); act.add(pel); unstash(s);
  }
  return s;
};
function freeSlot(s){
  s.tok++; s.vtok++; clearTimeout(s.vT);
  if (s.d){ zcv(s.d.cv); s.d = null; } if (s.j){ zcv(s.j.cv); s.j = null; } dropView(s);
}
// 手放したページの書き込みの絵は、置き場に残しておき、戻ったらそのまま使う（v1.0.97：前は描き直していて、戻ったページの書き込みが一瞬消えていた）。
// 置き場はページ id × slot の鍵。線の並び（ents）も残すので、離れている間に変わった線だけ描き直せる
const STASH = new Map(); let stashPx = 0;
const STASH_CAP = matchMedia('(pointer:coarse)').matches ? 24e6 : 120e6;
IK.stash = STASH;
function stashSlot(s){
  const D = s.d; if (!D || !D.done || !D.cv.width || !s.pel.dataset.pid) return false;
  const k = s.pel.dataset.pid + '' + s.key, o = STASH.get(k);
  if (o){ stashPx -= o.px; zcv(o.T.cv); STASH.delete(k); }
  D.cv.remove(); const px = D.cv.width * D.cv.height;
  STASH.set(k, {T: D, byc: s.byc, px}); stashPx += px; s.d = null;
  while (stashPx > STASH_CAP && STASH.size){ const [k0, o0] = STASH.entries().next().value; STASH.delete(k0); stashPx -= o0.px; zcv(o0.T.cv); }
  return true;
}
function unstash(s){
  const k = s.pel.dataset.pid + '' + s.key, o = STASH.get(k); if (!o) return;
  STASH.delete(k); stashPx -= o.px;
  if (!o.T.cv.width) return;
  s.d = o.T; s.byc = o.byc; s.div.insertBefore(o.T.cv, s.div.firstChild);
}
function freePage(pel){ if (!pel._ik) return; for (const s of pel._ik.values()){ stashSlot(s); freeSlot(s); s.div.remove(); } pel._ik = null; act.delete(pel); pel._ldirty = true; }
// 大きさ：画面と同じ細かさ（上限を超えるときは小さく作って引き伸ばし、上に view を重ねる）
function sizeFor(W, H){
  const z = S.zoom, k = Math.min(z * dpr(), Math.sqrt(MAXPX / (W * H)));
  const cw = Math.max(1, Math.round(W * k)), ch = Math.max(1, Math.round(H * k));
  const fit = k >= z * dpr() - 1e-9;   // 引き伸ばして見せる絵（上限に当たった）は、拡大率が変わっても同じ大きさならそのまま使える
  return {k, cw, ch, size: cw + 'x' + ch + (fit ? '@' + z : ''), fit, z};
}
function newTarget(s, sz){
  const cv = document.createElement('canvas'); cv.width = sz.cw; cv.height = sz.ch;
  // 絵は画素ぴったりの大きさで見せる（1 画素未満でも引き伸ばすと線が細くにじむ）。上限で小さく作ったときだけ引き伸ばす
  if (sz.fit){ cv.style.width = sz.cw / dpr() + 'px'; cv.style.height = sz.ch / dpr() + 'px'; }
  return {cv, W: s.W, H: s.H, k: sz.k, fit: sz.fit, size: sz.size, z: sz.z, ents: [], done: false};
}
function show(s, T){
  if (s.d && s.d !== T) zcv(s.d.cv);
  s.d = T; if (T.cv.parentNode !== s.div) s.div.insertBefore(T.cv, s.div.firstChild);
  hole(s);
}

// renderLayer から：この slot に描く線（描く順）を渡す
IK.update = (pel, p, used) => {
  const m = pel._ik;
  if (m) for (const s of [...m.values()]) if (!used.includes(s)){ freeSlot(s); m.delete(s.key); }
  if (!used.length){ act.delete(pel); return; }
  act.add(pel);
  for (const s of used) syncSlot(s, p);
  HIT.dirty(p);
};
function syncSlot(s, p){
  const [W, H] = vis(p); s.W = W; s.H = H; s.p = p;
  const sz = sizeFor(W, H), L = s.list;
  if (s.byc !== S.byColor){ s.byc = S.byColor; if (s.d){ zcv(s.d.cv); s.d = null; } }
  if (!s.d || !s.d.cv.width || s.d.W !== W || s.d.H !== H){   // まだ絵がない：見えている canvas にそのまま少しずつ描く
    if (s.j){ zcv(s.j.cv); s.j = null; }
    const T = newTarget(s, sz); show(s, T); dropView(s); start(s, T); return;
  }
  // 今の絵（と view）を今の線に合わせる
  const D = s.d;
  if (D.size === sz.size && D.z !== sz.z){ D.z = sz.z; dropView(s); }
  if (!D.done){   // 少しずつ描いている途中：描いた分が今の並びの頭と同じなら続ける。違えば・大きさが変わったら描き直し
    if (D.size !== sz.size || !prefix(D.ents, L)){ s.tok++; const T = newTarget(s, D.size === sz.size ? sz : sizeFor(W, H)); show(s, T); dropView(s); start(s, T); }
    return;
  }
  const r = diff(D.ents, L);
  if (r.full){   // 変わった線がとても多い・並びが変わった：今の canvas を消して頭から少しずつ描く
    if (s.j){ zcv(s.j.cv); s.j = null; }
    const T = newTarget(s, sz); show(s, T); dropView(s); start(s, T); return;
  }
  if (r.add.length){ drawAdd(D, r.add); s.v && s.v.done && drawAdd(s.v, r.add); IK.st.add += r.add.length; }
  if (r.rects.length){ redrawRects(D, r.ents, r.rects); s.v && s.v.done && redrawRects(s.v, r.ents, r.rects); IK.st.part++; }
  D.ents = r.ents;
  if (s.v && !s.v.done){ s.vtok++; viewSoon(s, 0); }
  if (D.size !== sz.size){   // 拡大縮小した：今の絵は引き伸ばして見せたまま、新しい大きさで描き直す
    D.cv.style.width = D.cv.style.height = '100%'; dropView(s);
    if (!s.j || s.j.size !== sz.size) startOff(s, newTarget(s, sz));
    else if (!prefix(s.j.ents, L)) startOff(s, newTarget(s, sz));
  } else if (s.j){ zcv(s.j.cv); s.j = null; s.tok++; }
  if (D.fit && s.v) dropView(s);
  if (!D.fit && !s.v && !s.j) viewSoon(s, 0);
}
const prefix = (E, L) => { if (E.length > L.length) return false; const bc = S.byColor; for (let i = 0; i < E.length; i++) if (!same(E[i], L[i], bc)) return false; return true; };
// 前に描いた並び E と今の並び L の違い。{add：後ろに足しただけの線} か {rects：描き直す範囲} か {full}
function diff(E, L){
  let i = 0; const n = Math.min(E.length, L.length), bc = S.byColor;
  while (i < n && same(E[i], L[i], bc)) i++;
  if (i === E.length){ const add = L.slice(i); return {add, rects: [], ents: add.length ? E.concat(add.map(ent)) : E}; }
  const pos = new Map(); for (let k = i; k < E.length; k++) pos.set(E[k].a, k);
  const ents = E.slice(0, i), rects = []; let last = -1, ch = 0;
  for (let k = i; k < L.length; k++){
    const a = L[k], j = pos.get(a);
    if (j !== undefined && same(E[j], a, bc)){
      if (j < last) return {full: true};   // 並びが変わった
      last = j; pos.delete(a); ents.push(E[j]);
    } else { const e = ent(a); ents.push(e); rects.push(e); ch++; }
  }
  for (const k of pos.values()){ rects.push(E[k]); ch++; }
  if (ch > HUGE) return {full: true};
  // 多いときは 1 つの四角にまとめる（四角どうしをまとめる手間の方が大きい）
  const rs = ch > MANY ? [rects.reduce((u, r) => ({x0: Math.min(u.x0, r.x0), y0: Math.min(u.y0, r.y0), x1: Math.max(u.x1, r.x1), y1: Math.max(u.y1, r.y1)}), {x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity})] : merge(rects);
  return {add: [], rects: rs, ents};
}
// 全部を少しずつ描く（T が見えている canvas のときはそのまま、そうでなければ描き終わってから入れ替える）
function start(s, T){ const tok = ++s.tok; IK.st.full++; run(s, T, tok, false); }
function startOff(s, T){ if (s.j) zcv(s.j.cv); s.j = T; const tok = ++s.tok; IK.st.full++; window.PAGEEXP?.(s.pel, 'ink'); run(s, T, tok, true); }
async function run(s, T, tok, off){
  const ctx = T.cv.getContext('2d');
  for (;;){
    if (tok !== s.tok) { if (off){ if (s.j === T){ zcv(T.cv); s.j = null; } window.PAGECANCEL?.(s.pel, 'ink'); } return; }
    if (moving()){ await sleep(120); continue; }
    const L = s.list;   // 並びが変わったときは syncSlot が描き直しを始め直す（ここでは足された分を続けて描く）
    let i = T.ents.length; if (i >= L.length) break;
    const t0 = performance.now(), lim = scrolling() ? SLICE / 2 : SLICE;
    ctx.setTransform(...tf(T));
    while (i < L.length && performance.now() - t0 < lim){ const a = L[i++]; drawOne(ctx, a, T); T.ents.push(ent(a)); }
    reset(ctx);
    const dt = performance.now() - t0; IK.st.slices++; if (dt > IK.st.slice) IK.st.slice = dt;
    if (i < L.length) await sleep(0);
  }
  T.done = true; IK.n++;
  const after = () => {
    if (s.p && T.size !== sizeFor(s.W, s.H).size){ syncSlot(s, s.p); return; }   // 描いている間に拡大縮小した
    if (!T.fit) viewSoon(s, 0);
  };
  if (!off){ after(); return; }
  // 描き終わった絵は、PDF のページの絵と同じコマで入れ替える（index.html の PAGESWAP）。それまで s.j に置いておく（描き直しを重ねて始めない）
  const put = () => {
    if (s.j !== T){ zcv(T.cv); return; }
    s.j = null;
    if (!s.div.isConnected && !s.pel.isConnected){ zcv(T.cv); return; }
    show(s, T); dropView(s); after();
  };
  window.PAGESWAP ? PAGESWAP(s.pel, 'ink', put) : put();
}

// ---- 拡大したときの細かい絵（view） ----
function dropView(s){ s.vtok++; if (s.v){ zcv(s.v.cv); s.v = null; } hole(s); }
// 細かい絵の下では全体の絵を切り抜く（粗い絵の縁のにじみが、細かい線のまわりに見えないように）
function hole(s){
  const D = s.d; if (!D) return;
  const r = s.v && s.v.done && s.v.r, z = D.z;
  D.cv.style.clipPath = r ? `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${r.x0 * z}px ${r.y0 * z}px, ${r.x1 * z}px ${r.y0 * z}px, ${r.x1 * z}px ${r.y1 * z}px, ${r.x0 * z}px ${r.y1 * z}px, ${r.x0 * z}px ${r.y0 * z}px)` : '';
}
function viewRect(pel, z, m0){
  const pr = pel.getBoundingClientRect(), vr = viewer.getBoundingClientRect(), d = dpr();
  for (let m = m0; ; m = Math.max(0, m - 100)){
    const l = Math.max(pr.left, vr.left - m), t = Math.max(pr.top, vr.top - m), r = Math.min(pr.right, vr.right + m), bt = Math.min(pr.bottom, vr.bottom + m);
    if (r <= l || bt <= t) return null;
    if ((r - l) * (bt - t) * d * d <= VMAX || m === 0) return {x0: (l - pr.left) / z, y0: (t - pr.top) / z, x1: (r - pr.left) / z, y1: (bt - pr.top) / z};
  }
}
const covers = (v, r) => !!v && r.x0 >= v.x0 - 1e-6 && r.y0 >= v.y0 - 1e-6 && r.x1 <= v.x1 + 1e-6 && r.y1 <= v.y1 + 1e-6;
async function makeView(s){
  const D = s.d, pel = s.pel; if (!D || !D.done || D.fit || !pel.isConnected || s.div.parentNode == null) return;
  if (moving() || scrolling()){ viewSoon(s, 150); return; }
  const layer = s.div.parentNode, z = D.z;
  if (S.zoom !== z || +layer.dataset.z !== z || layer.style.transform) return;
  const inner = viewRect(pel, z, 0);
  if (!inner){ dropView(s); return; }
  if (s.v && s.v.done && covers(s.v.r, inner)) return;   // 見えている範囲を覆っていれば描き直さない
  const r = viewRect(pel, z, VM), k = z * dpr(), tok = ++s.vtok;
  window.PAGEEXP?.(pel, 'iv'); const cancel = () => { zcv(cv); window.PAGECANCEL?.(pel, 'iv'); };
  const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round((r.x1 - r.x0) * k)); cv.height = Math.max(1, Math.round((r.y1 - r.y0) * k)); cv.className = 'nb-iv';
  Object.assign(cv.style, {left: r.x0 * z + 'px', top: r.y0 * z + 'px', width: cv.width / dpr() + 'px', height: cv.height / dpr() + 'px'});
  const V = {cv, r, k, W: s.W, H: s.H, done: false}, ctx = cv.getContext('2d');
  let i = 0;
  for (;;){
    if (tok !== s.vtok || s.d !== D){ cancel(); return; }
    if (moving()){ await sleep(120); continue; }
    const E = D.ents; if (i >= E.length) break;
    const t0 = performance.now(), lim = scrolling() ? SLICE / 2 : SLICE;
    ctx.setTransform(...tf(V));
    while (i < E.length && performance.now() - t0 < lim){ const e = E[i++]; if (hit(e, r)) drawOne(ctx, e.a, V); }
    reset(ctx);
    const dt = performance.now() - t0; if (dt > IK.st.slice) IK.st.slice = dt;
    if (i < E.length) await sleep(0);
  }
  if (tok !== s.vtok || s.d !== D || S.zoom !== z){ cancel(); return; }
  s.vr = tok;   // 描き上がって出番待ち（detail.js が PDF の細かい絵を待たせるのをやめる合図）
  const put = () => {   // PDF の細かい絵（detail.js）と同じコマで出す
    if (tok !== s.vtok || s.d !== D || S.zoom !== z){ zcv(cv); return; }
    if (s.v) zcv(s.v.cv);
    V.done = true; s.v = V; s.div.appendChild(cv); hole(s); IK.nv++;
  };
  window.PAGESWAP ? PAGESWAP(pel, 'iv', put) : put();
}
function viewSoon(s, ms){ clearTimeout(s.vT); s.vT = setTimeout(() => { s.vT = 0; makeView(s); }, ms ?? 200); }
IK.view = pel => { for (const s of slotsOf(pel)) makeView(s); };
// このページで、書き込みの細かい絵がまだ出ていない（これから出る）か（v1.0.97）。detail.js は PDF の細かい絵を出す前にこれを待つ
// （前は PDF の細かい絵が先に出て、書き込みの細かい絵が 0.1〜0.5 秒遅れて出ることがあった）
IK.ivPending = pel => {
  for (const s of slotsOf(pel)){
    if (!s.list.length || !s.d || !s.div.parentNode) continue;
    if (sizeFor(s.W, s.H).fit) continue;
    if (s.v && s.v.done) continue;
    if (s.vr === s.vtok) continue;
    return true;
  }
  return false;
};

// ---- 書き足した 1 本（renderLayer の近道）：いちばん上に来る線なら、その slot に描き足すだけ ----
IK.addOne = (p, pel, a, key) => {
  const s = pel._ik && pel._ik.get(key); if (!s || !s.d || !s.div.parentNode) return false;
  const L = s.list.slice(); L.push(a); s.list = L;
  if (s.d.done && !s.j && s.d.size === sizeFor(s.W, s.H).size){
    drawAdd(s.d, [a]); s.d.ents.push(ent(a)); if (s.v && s.v.done) drawAdd(s.v, [a]); else if (s.v) viewSoon(s, 0);
    IK.st.add++;
  } else syncSlot(s, p);
  HIT.add(p, a);
  return true;
};
// 投げ縄・消しゴムのあと：要素は作り直さず、canvas だけ今の書き込みに合わせる（renderLayer の一部）
IK.cut = pel => { const p = pel && pageById(pel.dataset.pid); if (p && typeof inkResync === 'function' && !inkResync(p, pel)) renderLayer(p, pel); };
// 一時的に、このページの手書きを全部要素で見せる（要素を直接いじる操作の前）。戻すときは release
IK.off = (pel, keep) => { if (!pel || pel._inkDom) return; pel._inkDom = true; const p = pageById(pel.dataset.pid); p && renderLayer(p, pel); if (!keep) setTimeout(() => IK.release(pel), 2000); };
IK.release = pel => { if (!pel || !pel._inkDom) return; pel._inkDom = false; const p = pageById(pel.dataset.pid); p && renderLayer(p, pel); };
IK.schedule = () => {};

// ---- データから描く（ページ一覧・サムネイル）。sc：ページの単位 → 画素 ----
// list：描く線（描く順）。flat：蛍光ペン（比較（暗））を別に重ねられないときは、同じ canvas に比較（暗）で描く
IK.paintList = (ctx, list, sc, ox, oy) => {
  ctx.save(); ctx.setTransform(sc, 0, 0, sc, ox || 0, oy || 0);
  for (const a of list) INK.draw(ctx, a);
  reset(ctx); ctx.restore(); ctx._dash = false;
};
// ページの手書き（隠したレイヤー・人を除く）を、canvas と同じ分け方・順で：[{key, hl, list}]（レイヤー順、同じレイヤーでは 蛍光ペン → ペン）
IK.pageLists = p => {
  const m = new Map(), lyi = window.layerIndex || (() => 0);
  for (const a of p.anns){
    if (a.type !== 'ink' || !a.points || S.hideLayers.has(a.layer || '') || (a.by && S.hideBy.has(a.by))) continue;
    const hl = !!(a.hl && !a.stack), k = (a.layer || '') + '' + (hl ? 'hl' : 'pen');
    let o = m.get(k); if (!o) m.set(k, o = {key: k, hl, li: lyi(a.layer), u: [], p: []});
    (a.hl ? o.u : o.p).push(a);
  }
  return [...m.values()].sort((x, y) => x.li - y.li || (y.hl - x.hl)).map(o => ({key: o.key, hl: o.hl, list: o.u.concat(o.p)}));
};
// 縮小した手書きの絵（ページ一覧）：蛍光ペンとペンの 2 枚（蛍光ペンは比較（暗）で重ねる）。ss：ページの単位 → 画素
IK.thumbCanvases = (p, cw, ch, ss) => {
  const out = [];
  for (const o of IK.pageLists(p)){
    const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch; cv.className = 'pgvInk' + (o.hl ? ' hl' : ''); cv.dataset.k = o.key; out.push(cv);
    IK.paintList(cv.getContext('2d'), o.list, ss);
  }
  return out;
};

// ---- 当たり判定：格子の索引（ページごと）＋線の中心からの距離 ----
const HIT = (() => {
  const CS = 48, X = new WeakMap();
  const key = (cx, cy) => cx * 100003 + cy;
  function build(p){
    const h = {anns: p.anns, n: p.anns.length, dirty: false, cells: new Map(), ord: new Map()};
    p.anns.forEach((a, i) => put(h, a, i));
    X.set(p, h); return h;
  }
  function put(h, a, i){
    if (a.type !== 'ink' || !a.points || !a.points.length) return;
    const b = annBox(a), x0 = Math.floor(b.x / CS), y0 = Math.floor(b.y / CS), x1 = Math.floor((b.x + b.w) / CS), y1 = Math.floor((b.y + b.h) / CS);
    h.ord.set(a, i);
    for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++){ const k = key(cx, cy); let c = h.cells.get(k); if (!c) h.cells.set(k, c = []); c.push(a); }
  }
  const get = p => { const h = X.get(p); return h && !h.dirty && h.anns === p.anns && h.n === p.anns.length ? h : build(p); };
  function seg(px, py, a, b){
    const vx = b[0] - a[0], vy = b[1] - a[1], L = vx * vx + vy * vy, t = L ? Math.max(0, Math.min(1, ((px - a[0]) * vx + (py - a[1]) * vy) / L)) : 0;
    const dx = px - a[0] - t * vx, dy = py - a[1] - t * vy; return Math.sqrt(dx * dx + dy * dy);
  }
  return {
    dirty(p){ const h = X.get(p); if (h) h.dirty = true; },
    add(p, a){ const h = X.get(p); if (h && !h.dirty && h.anns === p.anns && h.n === p.anns.length - 1){ put(h, a, p.anns.length - 1); h.n++; } else if (h) h.dirty = true; },
    // (x, y) の近く（中心線から 線の半分の太さ＋tol 以内）にある、いちばん上の手書き
    at(p, x, y, tol, ok){
      const h = get(p), seen = new Set(); let best = null, bk = -1;
      const lyi = window.layerIndex || (() => 0);
      for (let cx = Math.floor((x - tol) / CS); cx <= Math.floor((x + tol) / CS); cx++) for (let cy = Math.floor((y - tol) / CS); cy <= Math.floor((y + tol) / CS); cy++){
        const c = h.cells.get(key(cx, cy)); if (!c) continue;
        for (const a of c){
          if (seen.has(a)) continue; seen.add(a);
          if (ok && !ok(a)) continue;
          const P = a.points, lim = (a.width || 2) / 2 * (a.pen ? 1.2 : 1) + tol;
          const b = annBox(a); if (x < b.x - tol || x > b.x + b.w + tol || y < b.y - tol || y > b.y + b.h + tol) continue;
          let d = P.length === 1 ? Math.hypot(P[0][0] - x, P[0][1] - y) : Infinity;
          for (let i = 1; i < P.length && d > lim; i++) d = Math.min(d, seg(x, y, P[i - 1], P[i]));
          if (d > lim) continue;
          const k = (lyi(a.layer) * 4 + (a.hl ? 1 : 2)) * 1e7 + h.ord.get(a);   // 上にあるもの：後ろのレイヤー → ペン（蛍光ペンより上）→ 後ろに書いたもの
          if (k > bk){ bk = k; best = a; }
        }
      }
      return best;
    },
  };
})();
IK.hit = (p, x, y, tol) => HIT.at(p, x, y, tol, a => !(S.hideLayers.has(a.layer || '') || (a.by && S.hideBy.has(a.by))));
IK.dirty = p => HIT.dirty(p);
// 重なりの順（大きいほど上）：レイヤー → 白塗り・墨消し(0) → 蛍光ペン(1) → ペン(2) → ほかの書き込み(3)
IK.rank = a => (a.type === 'whiteout' || a.type === 'redact') ? 0 : (a.type === 'highlight' || (a.type === 'ink' && a.hl)) ? 1 : a.type === 'ink' ? 2 : 3;
IK.zkey = a => (window.layerIndex ? layerIndex(a.layer) : 0) * 4 + IK.rank(a);

// マウスで選ぶ道具のとき、線の上では移動の形の矢印にする（前は線を囲む四角の中で出ていた）
{ let raf = 0, last = null;
  pagesEl.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || e.buttons || S.tool !== 'select') return;
    last = e; if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; const ev = last, pel = ev.target.closest && ev.target.closest('.page'); if (!pel) return;
      const p = pageById(pel.dataset.pid); if (!p || !p.anns.length || ev.target.closest('.ann')){ pel.classList.remove('nb-inkhov'); return; }
      const [x, y] = ptFromEvent(ev, pel); pel.classList.toggle('nb-inkhov', !!IK.hit(p, x, y, 4 / S.zoom)); });
  }, {passive: true});
}

// 画面から十分離れたページの canvas は捨てる（行ったり来たりで描き直さないよう、捨てる範囲は広め）
const io = new IntersectionObserver(es => { for (const e of es) if (!e.isIntersecting) freePage(e.target); }, {root: viewer, rootMargin: '5000px'});
const watch = () => { for (const el of pagesEl.children) if (el.classList.contains('page') && !el._ikObs){ el._ikObs = true; io.observe(el); } };
new MutationObserver(ms => {
  for (const m of ms) for (const n of m.removedNodes) if (n._ikObs){ io.unobserve(n); n._ikObs = false; freePage(n); }
  watch();
}).observe(pagesEl, {childList: true});
watch();
// このファイルより前に描いたページ（読み込み直後）は要素で描いてあるので、canvas で描き直す
for (const p of S.pages || []){ const el = pageEl(p.id); if (el && el.querySelector('.layer > .ann.ink')) renderLayer(p, el); }
})();
