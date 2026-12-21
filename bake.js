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
// 画面の合成が落ち着いたか（v1.0.103）。WebKit は canvas から写すとき、画面の合成（拡大のあとの描き直し）が終わるまで待つ。
// 拡大縮小・入れ替えの直後に写すと、小さな絵でも 1 回 90〜730ms 止まっていた。コマの間隔が 3 回続けて 50ms 未満になってから写す
const CALM = {n: 0, on: false, q: [], need: 0};
function calmLoop(){
  let last = performance.now(); CALM.on = true; CALM.n = 0;
  const f = () => {
    const t = performance.now(), g = t - last; last = t; CALM.n = g < 50 ? CALM.n + 1 : 0;
    if (CALM.n >= 3 && CALM.q.length){ const fn = CALM.q.shift(); try { fn(); } catch (e){ console.error(e); } }   // 1 コマに 1 つ（まとめて写すと、そのコマが止まる）
    if (CALM.q.length || t - CALM.need < 1500) requestAnimationFrame(f); else CALM.on = false;
  };
  requestAnimationFrame(f);
}
const CALMOK = !/[?&]nocalm/.test(location.search);   // ?nocalm：待たない（見比べ用）
const isCalm = () => !CALMOK || (CALM.on && CALM.n >= 3);
function whenCalm(fn){ CALM.q.push(fn); CALM.need = performance.now(); if (!CALM.on) calmLoop(); }
const calmWait = ms => new Promise(r => { let done = false; const go = () => { if (!done){ done = true; r(); } }; whenCalm(go); setTimeout(go, ms); });
IK.calm = () => isCalm(); IK.calmWait = ms => calmWait(ms);
viewer.addEventListener('scroll', () => { scrollT = performance.now(); if (BR.size && slowCopy()) brVis(); for (const pel of act) for (const s of slotsOf(pel)) if (s.d && !s.d.fit) viewSoon(s); }, {passive: true});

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
// 蛍光ペンの絵（v1.0.98）：前は線だけの canvas を CSS の mix-blend-mode:darken で PDF に重ねていた。iPad の Safari では
// この重ね方の層が PDF と別に描き直され、拡大・入れ替えのたびに蛍光ペンだけ遅れて出ていた。今は線だけの絵（T.cv、画面に出さない）と、
// 下の PDF・白塗り・下のレイヤーの手書きと canvas の中で「比較（暗）」で重ねた絵（T.out、普通の絵）を持ち、T.out を見せる
// 重ね方：いつも canvas の中で重ねる（?hlcss で今までの CSS の重ねにできる、見比べ用）。
// 写す速さは起動後はじめて蛍光ペンを描くときに 1 度だけ測り、?debug=1 に出す（Windows の WebKit は 1 回 25ms）
let HLCV = /[?&]hlcss/.test(location.search) ? false : /[?&]hlcv/.test(location.search) ? true : null;
function hlcv(){
  if (HLCV !== null) return HLCV;
  const a = document.createElement('canvas'), b = document.createElement('canvas'); a.width = a.height = 2000; b.width = b.height = 256;
  const ca = a.getContext('2d'), cb = b.getContext('2d'), r = [];
  for (let i = 0; i < 5; i++){ ca.fillStyle = i % 2 ? '#f00' : '#0f0'; ca.fillRect(i * 30, i * 30, 400, 400); const t0 = performance.now(); cb.globalCompositeOperation = 'darken'; cb.drawImage(a, i * 30, i * 30, 256, 256, 0, 0, 256, 256); r.push(performance.now() - t0); }
  a.width = a.height = b.width = b.height = 0;
  r.sort((x, y) => x - y); IK.st.probe = Math.round(r[2] * 100) / 100;
  return HLCV = true;   // v1.0.99：遅くても canvas で重ねる（CSS の重ねは iPad の Safari で拡大縮小のときに消えることがある）。測った値は ?debug=1 に出すだけ
}
IK.hlcv = () => hlcv();
const dom = T => T.out || T.cv;
const zt = T => { if (T){ zcv(T.cv); if (T.out) zcv(T.out); } };
// 変換（ページの単位 → 画素）。view は見えている範囲だけなので原点をずらす
const tf = T => T.r ? [T.k, 0, 0, T.k, -T.r.x0 * T.k, -T.r.y0 * T.k] : [T.cv.width / T.W, 0, 0, T.cv.height / T.H, 0, 0];
// ---- 蛍光ペンの重ね（下の絵と比較（暗）で合成） ----
const lyiOf = s => (window.layerIndex ? layerIndex(s.ly || '') : 0);
const annHid = a => S.hideLayers.has(a.layer || '') || (a.by && S.hideBy.has(a.by));
// 絵 src（大きさ sw×sh）がページの単位の四角 A に置かれているとき、範囲 r の分だけを写す。
// 元の絵を切り出して渡す（WebKit は切り抜き（clip）だけだと元の絵を丸ごと写すので、小さな範囲でも 13〜33ms かかった）
function part(ctx, src, sw, sh, A, r){
  const i = isect(A, r); if (!i || !sw || !sh) return;
  const kx = sw / (A.x1 - A.x0), ky = sh / (A.y1 - A.y0);
  const sx = Math.max(0, (i.x0 - A.x0) * kx), sy = Math.max(0, (i.y0 - A.y0) * ky), sx1 = Math.min(sw, (i.x1 - A.x0) * kx), sy1 = Math.min(sh, (i.y1 - A.y0) * ky);
  if (sx1 <= sx || sy1 <= sy) return;
  ctx.drawImage(src, sx, sy, sx1 - sx, sy1 - sy, A.x0 + sx / kx, A.y0 + sy / ky, (sx1 - sx) / kx, (sy1 - sy) / ky);
}
// ページの白塗り・墨消し（見えているもの）。重ねる範囲ごとに全部の書き込みから探さない（3000 本のページで重ねる時間の 4 割だった）。
// 同じ流れの間だけ使い回す（WOC は bqRun・brRun の始めに空にする）
const WOC = new Map();
function whiteouts(p){ let L = WOC.get(p); if (!L){ L = p.anns.filter(a => (a.type === 'whiteout' || a.type === 'redact') && !annHid(a)); WOC.set(p, L); } return L; }
// 下の PDF の絵：ページの絵（canvas.pgc）と細かい絵（_dt）。nx：入れ替え待ちの絵があればそちら（v1.0.101：拡大縮小のあと、
// 蛍光ペンを出す前に、これから出る PDF の絵で重ねておく。前は今の絵で重ね、入れ替えたコマから見えている所を重ね直していた）
let NX = false;
// k：重ねる絵の細かさ（ページの単位あたりの画素）。ページの絵がそれより細かければ、細かい絵（_dt）は使わない（写す元を増やさない。
// 描き上がったばかりの絵から写すと、WebKit はその絵を丸ごと写し取る）。入れ替え待ちの絵は、今の絵が細かくても使う
// （細かい絵を縮めると PDF の細い線が薄くなり、蛍光ペンの下だけ線が細く見えた）
function srcCv(pel, p, nx, k){
  let pc = pel.querySelector(':scope > canvas.pgc'), dtc = pel._dt && pel._dt.isConnected && pel._dt.width && pel._dt._z ? pel._dt : null;
  if (pc && !pc.width) pc = null;
  if (nx){
    const n = pel._pgcNext, im = pel.querySelector(':scope > img');
    if (n && n.width && im && n.dataset.key === im.dataset.key) pc = n;
    const d = pel._dtNext; if (d && d.width && d._z === S.zoom) dtc = d;
  }
  if (k && pc && pcRes(pc, p) >= k && slowCopy()) dtc = null;
  if (dtc && dtc._bk) dtc = null;   // 蛍光ペンを描いた細かい絵は下の絵に使わない（v1.0.102）
  return {pc, dtc};
}
function srcOf(pel, p, nx, k){
  const {pc, dtc} = srcCv(pel, p, nx, k), key = pc && !pc._pv ? pc.dataset.key || '' : '';
  return {pc, key, res: pcRes(pc, p), sig: backSig(pel, p), dz: dtc ? [dtc._z, dtc._k, dtc._x0, dtc._y0, dtc._x1, dtc._y1] : null};
}
const kOf = T => Math.abs(tf(T)[0]) * 0.98;
const pcRes = (pc, p) => pc && !pc._pv ? pc.width / (vis(p)[0] || 1) : 0;   // ページの絵の細かさ（ページの単位あたりの画素）
const keyBase = k => String(k || '').split('|').filter((x, i) => i !== 3).join('|');   // 細かさ以外（index.html picBase と同じ）
const sameSrc = (a, b) => !!a && !!b && a.pc === b.pc && a.key === b.key && a.sig === b.sig && String(a.dz) === String(b.dz);
// 下の絵をページの単位で描く（範囲 r だけ）：紙の白 → PDF のページの絵 → 細かい絵 → 白塗り・墨消し → 下のレイヤーの手書き（live：同じレイヤーの蛍光ペンも）
function backdrop(ctx, pel, p, li, live, r){
  const [W, H] = vis(p), A = {x0: 0, y0: 0, x1: W, y1: H};
  ctx.fillStyle = '#fff'; ctx.fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
  const {pc, dtc} = srcCv(pel, p, NX, ctx.getTransform().a * 0.98);
  if (pc) part(ctx, pc, pc.width, pc.height, A, r);
  else { const im = pel.querySelector(':scope > img'); if (im && im.complete && im.naturalWidth && im.getAttribute('src')) try { part(ctx, im, im.naturalWidth, im.naturalHeight, A, r); } catch (e){} }
  const dt = dtc; if (dt) part(ctx, dt, dt.width, dt.height, {x0: dt._x0 / dt._z, y0: dt._y0 / dt._z, x1: dt._x1 / dt._z, y1: dt._y1 / dt._z}, r);
  // レイヤー順に：そのレイヤーの白塗り・墨消し → そのレイヤーの手書き（蛍光ペン → ペン）。自分のレイヤーは白塗りまで（live は同じレイヤーの蛍光ペンも）
  const lyi = window.layerIndex || (() => 0), wo = new Map(), sl = new Map();
  for (const a of whiteouts(p)){ const l = lyi(a.layer); if (l > li) continue; (wo.get(l) || wo.set(l, []).get(l)).push(a); }
  for (const s of slotsOf(pel)){
    const l = lyiOf(s); if (!(l < li || (live && l === li && s.kind === 'hl'))) continue;
    const D = s.d; if (!D || !dom(D).width || dom(D).parentNode !== s.div || !s.div.isConnected) continue;
    (sl.get(l) || sl.set(l, []).get(l)).push(s);
  }
  for (const l of [...new Set([...wo.keys(), ...sl.keys()])].sort((x, y) => x - y)){
    for (const a of wo.get(l) || []){ const b = annBox(a); ctx.fillStyle = a.fill || (a.type === 'redact' ? '#000' : '#fff'); ctx.fillRect(b.x, b.y, b.w, b.h); }
    for (const s of (sl.get(l) || []).sort((x, y) => (y.kind === 'hl') - (x.kind === 'hl'))){ const e = dom(s.d); part(ctx, e, e.width, e.height, A, r); }
  }
}
// 線だけの絵 mk を、下の絵と比較（暗）で重ねて ctx に描く。m：ページの単位 → 画素、r：範囲（ページの単位、null は全体）
function blendInto(ctx, mk, m, r, pel, p, li, live){
  const cw = ctx.canvas.width, ch = ctx.canvas.height;
  let x0 = 0, y0 = 0, x1 = cw, y1 = ch;
  if (r){ x0 = Math.max(0, Math.floor(r.x0 * m[0] + m[4]) - 1); y0 = Math.max(0, Math.floor(r.y0 * m[3] + m[5]) - 1); x1 = Math.min(cw, Math.ceil(r.x1 * m[0] + m[4]) + 1); y1 = Math.min(ch, Math.ceil(r.y1 * m[3] + m[5]) + 1); }
  if (x1 <= x0 || y1 <= y0) return;
  const t0 = performance.now(), w = x1 - x0, h = y1 - y0;
  const pr = {x0: (x0 - m[4]) / m[0], y0: (y0 - m[5]) / m[3], x1: (x1 - m[4]) / m[0], y1: (y1 - m[5]) / m[3]};
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(x0, y0, w, h);
  ctx.beginPath(); ctx.rect(x0, y0, w, h); ctx.clip();
  ctx.setTransform(...m); backdrop(ctx, pel, p, li, live, pr);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'darken'; ctx.drawImage(mk, x0, y0, w, h, x0, y0, w, h);
  ctx.globalCompositeOperation = 'destination-in'; ctx.drawImage(mk, x0, y0, w, h, x0, y0, w, h);
  ctx.restore();
  IK.st.blend = (IK.st.blend || 0) + 1;
  const dt = performance.now() - t0; if (dt > 30){ const L = IK.st.slow || (IK.st.slow = []); if (L.length < 20) L.push([Math.round(dt), live ? 'live' : 'pg', w + 'x' + h, cw + 'x' + ch]); }
}
const isect = (a, b) => { const r = {x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1)}; return r.x1 > r.x0 && r.y1 > r.y0 ? r : null; };
// 描き直した範囲を覚え、同じ流れの最後（コマを出す前）にまとめて重ね直す
const BQ = new Map(), FORCE = new Set(); let bqOn = false;
IK.st.slowNow = 0;
// 重ねるのが遅い端末：CSS で重ねる今までのやり方に切り替える（このページの蛍光ペンを作り直す）
function hlOff(){
  if (HLCV === false) return; HLCV = false; BQ.clear(); BR.clear(); IK.st.hlOff = 1;
  for (const [k, o] of [...STASH]) if (o.T.out){ STASH.delete(k); stashPx -= o.px; zt(o.T); }
  for (const pel of [...act]){
    const m = pel._ik; if (!m) continue; let n = 0;
    for (const sl of [...m.values()]) if (sl.kind === 'hl'){ freeSlot(sl); sl.div.remove(); m.delete(sl.key); n++; }
    const p = n && pageById(pel.dataset.pid); if (p) renderLayer(p, pel);
  }
}
IK.hlOff = () => hlOff();
const shown = T => !!T && !!T.s && (T.s.d === T || T.s.v === T) && dom(T).parentNode === T.s.div;
// r：描き直した範囲（必ず重ね直す）、null：下の絵が変わったかもしれない（変わっていれば全体を重ね直す）
function bqPut(T, r){
  if (!T || !T.out) return;
  let o = BQ.get(T); if (!o) BQ.set(T, o = {r: null, full: false});
  if (!r) o.full = true;
  else o.r = o.r ? {x0: Math.min(o.r.x0, r.x0), y0: Math.min(o.r.y0, r.y0), x1: Math.max(o.r.x1, r.x1), y1: Math.max(o.r.y1, r.y1)} : r;
  if (!bqOn){ bqOn = true; queueMicrotask(bqRun); }
}
function blend1(T, r){
  const s = T.s, t0 = performance.now();
  if (vecOk(T)) vecBlend(T, r); else { cvFill(T); blendInto(T.out.getContext('2d'), T.cv, tf(T), r, s.pel, s.p, lyiOf(s), false); }
  const dt = performance.now() - t0; if (dt > (IK.st.blendMax || 0)) IK.st.blendMax = dt;
}
// 全体を重ね直すときは、そのコマでは画面に見えている範囲（＋まわり）だけを重ね、残りはあとから少しずつ（1 回 6ms まで）
function visPart(T){
  const s = T.s, pr = s.pel.getBoundingClientRect(), vr = viewer.getBoundingClientRect(); if (!pr.width) return null;
  const z = pr.width / s.W, M = 150;
  const l = Math.max(pr.left, vr.left - M), t = Math.max(pr.top, vr.top - M), r = Math.min(pr.right, vr.right + M), b = Math.min(pr.bottom, vr.bottom + M);
  const A = T.r || {x0: 0, y0: 0, x1: s.W, y1: s.H};
  const v = r > l && b > t ? {x0: Math.max(A.x0, (l - pr.left) / z), y0: Math.max(A.y0, (t - pr.top) / z), x1: Math.min(A.x1, (r - pr.left) / z), y1: Math.min(A.y1, (b - pr.top) / z)} : null;
  return {A, v: v && v.x1 > v.x0 && v.y1 > v.y0 ? v : null};
}
const BR = new Map(); let brT = 0;   // 残りの帯：T → [範囲]
function brRun(){
  brT = 0; WOC.clear();
  if (moving() || scrolling()){ brT = setTimeout(brRun, 120); return; }   // 動かしている間は後回し
  if (slowCopy() && !isCalm()){ brT = -1; whenCalm(() => { brT = 0; brRun(); }); return; }   // 画面の合成が落ち着いてから（v1.0.103）
  const t0 = performance.now();
  for (const [T, L] of BR){
    if (!shown(T) || !T.s.p){ BR.delete(T); continue; }
    while (L.length && performance.now() - t0 < 6) blend1(T, L.shift());
    if (!L.length) BR.delete(T);
    if (performance.now() - t0 >= 6) break;
  }
  if (BR.size) brT = setTimeout(brRun, 16);   // 1 コマに 1 回（拡大直後の描き直しと取り合わない）
}
// 動かしている間に画面に入ってきた、まだ重ねていない所は、そのコマで重ねる（v1.0.101：残りは動かしている間は後回しなので、
// 重ね直しの途中のページが画面に入ると、ペンは見えているのに蛍光ペンだけ 1 コマ消えていた。iPad 相当（写すのが遅い端末）だけ）
function brVis(){
  WOC.clear();
  for (const [T, L] of BR){
    if (!shown(T) || !T.s.p) continue;
    const P = visPart(T), v = P && P.v; if (!v) continue;
    for (let i = 0; i < L.length; i++) if (hit(L[i], v)){ blend1(T, L[i]); L.splice(i--, 1); IK.st.brVis = (IK.st.brVis || 0) + 1; }
    if (!L.length) BR.delete(T);
  }
}
// 蛍光ペンの線がある所（格子のます目、画面で約 256 画素角）を、横につながったます目ごとの四角で
function inkCells(T){
  const s = T.s, D = T === s.d ? T : s.d, E = D ? D.ents : []; if (!E.length) return [];
  const m = tf(T), k = Math.abs(m[0]) || 1, G = 256 / k, A = T.r || {x0: 0, y0: 0, x1: s.W, y1: s.H};
  const nx = Math.max(1, Math.ceil((A.x1 - A.x0) / G)), ny = Math.max(1, Math.ceil((A.y1 - A.y0) / G));
  if (nx * ny > 4e5) return [A];
  const on = new Uint8Array(nx * ny); let any = false;
  for (const e of E){
    if (e.x1 < A.x0 || e.y1 < A.y0 || e.x0 > A.x1 || e.y0 > A.y1) continue;
    const cx0 = Math.max(0, Math.floor((e.x0 - A.x0) / G)), cy0 = Math.max(0, Math.floor((e.y0 - A.y0) / G));
    const cx1 = Math.min(nx - 1, Math.floor((e.x1 - A.x0) / G)), cy1 = Math.min(ny - 1, Math.floor((e.y1 - A.y0) / G));
    for (let y = cy0; y <= cy1; y++) for (let x = cx0; x <= cx1; x++) on[y * nx + x] = 1;
    any = true;
  }
  if (!any) return [];
  const out = [];
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++){
    if (!on[y * nx + x]) continue; let x2 = x; while (x2 + 1 < nx && on[y * nx + x2 + 1]) x2++;
    out.push({x0: A.x0 + x * G, y0: A.y0 + y * G, x1: Math.min(A.x1, A.x0 + (x2 + 1) * G), y1: Math.min(A.y1, A.y0 + (y + 1) * G)}); x = x2;
  }
  return out;
}
// 画面に出す前に、線のある所を全部重ねておく（v1.0.99：見えている所だけ重ねて出していたので、縮小・横に動かしたときに
// まだ重ねていない所が空のまま画面に入り、蛍光ペンが消えて見えた）。下の絵は、同じコマで入れ替わる PDF の絵（v1.0.101：前は今の絵で重ね、
// 入れ替えたコマで見えている所を重ね直し、残りもあとから少しずつ重ね直していた。iPad 相当で拡大のたびに 0.5〜1 秒止まった）
async function precompose(T, ok){
  if (!slowCopy()) return precompose0(T, ok);   // 写すのが速い端末（Edge など）は今までどおり
  const pel = T.s.pel;
  // PDF の絵を描いている途中なら、描き上がるのを待つ（最長 1 秒。入れ替えは PDF と同じコマなので、出るのが遅れるだけ）
  for (const t0 = performance.now(); (pel._pgcWait || pel._dtBusy) && performance.now() - t0 < 1000;){ await sleep(30); if (!ok()) return false; }
  if (!isCalm()){ await calmWait(600); if (!ok()) return false; }   // 画面の合成が落ち着いてから写す（v1.0.103）
  for (let tries = 0; ; tries++){
    if (!ok()) return false;
    const S0 = srcOf(pel, T.s.p, true, kOf(T));
    if (fewOk(T, true)){ WOC.clear(); NX = true; try { paintAdd(T, entsOf(T).map(e => e.a)); } finally { NX = false; } IK.st.fewPre = (IK.st.fewPre || 0) + 1; T.src = S0; return ok(); }
    const C = inkCells(T); let i = 0, moved = false;
    while (i < C.length){
      if (!ok()) return false;
      if (moving()){ await sleep(120); continue; }
      if (i && !sameSrc(S0, srcOf(pel, T.s.p, true, kOf(T)))){ moved = true; break; }   // 途中で PDF の絵が変わった：頭から
      WOC.clear(); const t0 = performance.now(), lim = scrolling() ? SLICE / 2 : SLICE;
      NX = true; try { while (i < C.length && performance.now() - t0 < lim) blend1(T, C[i++]); } finally { NX = false; }
      if (i < C.length) await sleep(0);
    }
    if (moved && tries < 3) continue;
    T.src = moved ? null : S0; return ok();
  }
}
// v1.0.100 までのやり方（今の PDF の絵で重ね、入れ替えたら重ね直す）
async function precompose0(T, ok){
  if (fewOk(T, true)){ if (!ok()) return false; WOC.clear(); paintAdd(T, entsOf(T).map(e => e.a)); T.src = null; IK.st.fewPre = (IK.st.fewPre || 0) + 1; return ok(); }
  const C = inkCells(T); let i = 0;
  while (i < C.length){
    if (!ok()) return false;
    if (moving()){ await sleep(120); continue; }
    WOC.clear(); const t0 = performance.now(), lim = scrolling() ? SLICE / 2 : SLICE;
    while (i < C.length && performance.now() - t0 < lim) blend1(T, C[i++]);
    if (i < C.length) await sleep(0);
  }
  T.src = null; return ok();
}
function bqRun(){
  bqOn = false; const q = [...BQ]; BQ.clear(); WOC.clear();
  for (const [T, {r, full}] of q){
    const s = T.s; if (!shown(T) || !s.p) continue;
    if (!full){ if (covered(T, r)) hidPut(T, r); else blend1(T, r); continue; }
    // 前に重ねたときと同じ PDF の絵（戻ってきたページ・同じ絵のはめ直し）なら、今の絵のままでよい
    const pel = s.pel, {pc, dtc} = srcCv(pel, s.p, false, kOf(T));
    // （同じ描き方の絵：同じ canvas・同じ鍵で戻した絵。いま下絵（_pv）や細かい絵がないだけなら、前のくっきりした絵で重ねたものを残す）
    const o = T.src, key = pc && !pc._pv ? pc.dataset.key || '' : '';
    // 重ねる絵より細かい PDF の絵どうしの入れ替え（拡大しても大きさが上限で変わらない絵）は、見た目が変わらないので重ね直さない（v1.0.101）
    const kT = kOf(T), fine = slowCopy() && !!o && o.res >= kT && pcRes(pc, s.p) >= kT && keyBase(key) === keyBase(o.key);
    const pcOk = o && (o.pc === pc || (key && key === o.key) || (pc && pc._pv && o.key) || fine);
    const dtOk = o && (!dtc || fine || (o.dz && dtc._z === o.dz[0] && dtc._k === o.dz[1] && dtc._x0 >= o.dz[2] - 1 && dtc._y0 >= o.dz[3] - 1 && dtc._x1 <= o.dz[4] + 1 && dtc._y1 <= o.dz[5] + 1));
    const sig = backSig(pel, s.p);   // 白塗り・墨消し・レイヤーの並び（置き場から戻した絵は、隠す前のレイヤーで重ねていることがある）
    if (!FORCE.has(T) && pcOk && dtOk && o.sig === sig){ IK.st.blendSkip = (IK.st.blendSkip || 0) + 1; if (r) blend1(T, r); continue; }
    // 下絵（粗い仮の絵）で重ねてあった所に PDF の絵が来たときの重ね直しは、画面の合成が落ち着いてから（v1.0.103：拡大縮小・ページが
    // 入ってきた直後に写すと、合成が終わるまで 100〜700ms 止まった。重ねた絵はあるので消えはしない。蛍光ペンの下が少し粗いだけ）
    if (o && !o.res && !FORCE.has(T) && o.sig === sig && slowCopy() && !T._calmGo && !isCalm()){
      if (r) blend1(T, r);
      if (!T._calmQ){ T._calmQ = true; whenCalm(() => { T._calmQ = false; if (!shown(T)) return; T._calmGo = true; bqPut(T, null); }); }
      IK.st.calmDefer = (IK.st.calmDefer || 0) + 1; continue;
    }
    T._calmGo = false;
    FORCE.delete(T); T.src = srcOf(pel, s.p, false, kT);
    BR.delete(T);
    if (fewOk(T)){ const c = T.out.getContext('2d'); c.clearRect(0, 0, T.out.width, T.out.height); paintAdd(T, entsOf(T).map(e => e.a)); IK.st.fewFull = (IK.st.fewFull || 0) + 1; continue; }
    // 線のない所は見せる絵も空のまま（重ね直さない）。見えている所はこのコマで、残りはあとから少しずつ
    const C = inkCells(T), P = visPart(T), v = P && P.v, now = [], later = [];
    for (const c of C){
      const i = v && isect(c, v);
      if (!i){ later.push(c); continue; }
      now.push(i);
      if (c.y0 < i.y0) later.push({x0: c.x0, y0: c.y0, x1: c.x1, y1: i.y0});
      if (c.y1 > i.y1) later.push({x0: c.x0, y0: i.y1, x1: c.x1, y1: c.y1});
      if (c.x0 < i.x0) later.push({x0: c.x0, y0: i.y0, x1: i.x0, y1: i.y1});
      if (c.x1 > i.x1) later.push({x0: i.x1, y0: i.y0, x1: c.x1, y1: i.y1});
    }
    if (T === s.d && dtBaked(pel)){   // 細かい絵の下に隠れている所は、手が止まってから（v1.0.102）
      const R = dtRect(pel._dt), keep = c => { if (!covers(R, c)) return true; hidPut(T, c); return false; };
      const n2 = now.filter(keep), l2 = later.filter(keep); now.length = 0; now.push(...n2); later.length = 0; later.push(...l2);
    }
    const tn = performance.now();
    for (const c of now) blend1(T, c);
    if (performance.now() - tn > 120) IK.st.slowNow++;
    if (later.length){   // あとから重ねる分は 256 画素角ほどに分ける（1 回 6ms を守る）
      const G = 256 / (Math.abs(tf(T)[0]) || 1), L2 = [];
      for (const c of later) for (let x = c.x0; x < c.x1; x += G) L2.push({x0: x, y0: c.y0, x1: Math.min(c.x1, x + G), y1: c.y1});
      later.length = 0; later.push(...L2);
      if (v){ const cy = (v.y0 + v.y1) / 2; later.sort((a, b) => Math.abs((a.y0 + a.y1) / 2 - cy) - Math.abs((b.y0 + b.y1) / 2 - cy)); }
      BR.set(T, later); if (!brT) brT = setTimeout(brRun, 16);
    }
  }
}
// T に描いた（r：範囲、null は全体）。蛍光ペンなら重ね直し、上のレイヤーの蛍光ペンも重ね直す（self=false：自分は重ね直さない）
function dirty(T, r, self = true){
  if (!T || !T.s) return; const s = T.s;
  if (T.out && self) bqPut(T, r);
  if (!shown(T) || !s.pel._ik) return;
  const li = lyiOf(s);
  for (const s2 of s.pel._ik.values()) if (s2.kind === 'hl' && s2 !== s && lyiOf(s2) > li){ if (s2.d) bqPut(s2.d, r); if (s2.v) bqPut(s2.v, r); }
}
const entsBox = E => { let r = null; for (const e of E) r = r ? {x0: Math.min(r.x0, e.x0), y0: Math.min(r.y0, e.y0), x1: Math.max(r.x1, e.x1), y1: Math.max(r.y1, e.y1)} : {x0: e.x0, y0: e.y0, x1: e.x1, y1: e.y1}; return r; };
// ページの絵（PDF・細かい絵）が入れ替わった：このページの蛍光ペンを全部重ね直す
function pageBack(pel, force){ if (!pel || !pel._ik) return; for (const s of pel._ik.values()) if (s.kind === 'hl') for (const T of [s.d, s.v]) if (T){ if (force) FORCE.add(T); bqPut(T, null); } }
// 白塗り・墨消し・レイヤーの並び（下の絵）が変わったら、蛍光ペンを全部重ね直す
function backSig(pel, p){
  let k = ''; for (const s of slotsOf(pel)) k += s.key + '|';
  for (const a of whiteouts(p)){ const b = annBox(a); k += a.layer + ':' + a.fill + ':' + b.x + ',' + b.y + ',' + b.w + ',' + b.h + ';'; }
  return k;
}
pagesEl.addEventListener('pgc', e => { const pel = e.target && e.target.closest ? e.target.closest('.page') : null; pageBack(pel); dtChanged(pel); dtSyncSoon(pel); }, true);
IK.blendNow = () => { bqRun(); while (BR.size) brRun(); };
IK.blendPend = () => BR.size;
// 書いている途中の蛍光ペン（notebook.js liveCanvas）：線は画面に出さない canvas に描き、見せる canvas には下の絵と重ねた絵を描く
// v1.0.99：線だけの絵を毎コマ写すと、WebKit は描いたばかりの絵を丸ごと写し直す（書いている間 1 コマ 37ms、書き終わりに 1.3 秒止まった）。
// 線の形（端の丸と区間の四角）で切り抜き、その中に下の絵を描いて、線の色を比較（暗）で塗る。写すのは変わらない絵（PDF など）だけ
IK.liveMask = (LC, pel, p, layer, ann) => {
  if (!hlcv()) return LC;
  const cv = LC.cv, vctx = LC.ctx, sink = document.createElement('canvas'); sink.width = sink.height = 1;
  const T0 = vctx.getTransform(), m = [T0.a, T0.b, T0.c, T0.d, T0.e, T0.f];
  const li = window.layerIndex ? layerIndex(layer || '') : 0;
  LC.ctx = sink.getContext('2d');   // notebook.js の線引きはここに描く（使わない）
  // 蛍光ペンを描いた PDF の細かい絵があれば、書いている線もそこへ直接描く（v1.0.102：下の絵を写さない。比較（暗）は同じ所に何度描いても同じ色）
  const ok0 = dtBaked(pel) && bakeOk(pel, p, layer);
  let dl = null;
  if (ok0 && ann) pel._liveA = ann;
  const direct = () => { const d = pel._dt; return ok0 && dtBaked(pel) && d._z === S.zoom ? d : null; };
  const undo = () => { const d = dl; dl = null; if (!d || !d._live) return; const r = d._live; d._live = null; if (d === pel._dt && dtBaked(pel)) dtPatch(pel, p, d, [r], d._bk); };
  if (ok0){
    const clear0 = LC.clear; LC.clear = () => { clear0.call(LC); undo(); };   // 直線にしたとき：それまでの線を消す
    const rm = cv.remove; cv.remove = () => { rm.call(cv); if (pel._liveA === ann) pel._liveA = null;
      queueMicrotask(() => { if (!ann || !p.anns.includes(ann)) undo(); else { if (dl) dl._live = null; dl = null; } }); };   // やめた線は消す（書き終えた線は dtSync が描く）
  }
  LC.shape = (path, color, r) => {
    const d = direct();
    if (d){
      const c = d.getContext('2d'); c.save(); c.setTransform(...dtM(d)); c.clip(path, 'nonzero');
      c.globalCompositeOperation = 'darken'; c.fillStyle = color; c.fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0); c.restore();
      const u = d._live; d._live = u ? {x0: Math.min(u.x0, r.x0), y0: Math.min(u.y0, r.y0), x1: Math.max(u.x1, r.x1), y1: Math.max(u.y1, r.y1)} : {...r};
      if (dl && dl !== d && dl._live){ dl._live = null; } dl = d; IK.st.dtLive = (IK.st.dtLive || 0) + 1; return;
    }
    WOC.clear();
    vctx.save(); vctx.setTransform(...m); vctx.clip(path, 'nonzero');
    backdrop(vctx, pel, p, li, true, r);
    vctx.globalCompositeOperation = 'darken'; vctx.fillStyle = color; vctx.fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
    vctx.restore();
  };
  return LC;
};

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
    if (!T.lazy) for (const e of ents) if (hit(e, pr)) drawOne(ctx, e.a, T);
    reset(ctx); ctx.restore(); ctx._dash = false;
    dirty(T, pr);
  }
}
function drawAdd(T, list){
  if (!T || !T.cv || !T.cv.width) return;
  const ctx = T.cv.getContext('2d'); ctx.setTransform(...tf(T));
  if (!T.lazy) for (const a of list) drawOne(ctx, a, T);
  reset(ctx);
  const r = entsBox(list.map(ent));
  if (T.out && addOk(T, list)){ addPut(T, list); dirty(T, r, false); } else dirty(T, r);
}
// 書き足した蛍光ペン（v1.0.100）：線だけの絵（T.cv）から写さず、線の形で切り抜いて、下の絵と重なる蛍光ペンを描き直す。
// WebKit は描いたばかりの絵を写すとき、前のコマの描画が済むまで待つ（iPad 相当で離すたび 190〜290ms 止まっていた）。
// 書いている間の絵（bake.js liveMask）と同じやり方。下の絵は変わらない絵（PDF など）だけ
const AQ = new Map(); let aqOn = false;
const addOk1 = a => a.v === 3 && a.hl && !a.stack && !a.tape && a.points && a.points.length;
// 描いたばかりの絵を写すのが遅い端末だけ（hlcv の測った値。Windows の WebKit 18〜30ms、Edge 0.3〜0.9ms）。速い端末は今までどおり写す
const slowCopy = () => { hlcv(); return !(IK.st.probe < 4); };
const addOk = (T, list) => !S.byColor && shown(T) && list.every(addOk1) && slowCopy();
function addPut(T, list){
  const L = AQ.get(T); if (L) L.push(...list); else AQ.set(T, [...list]);
  if (!aqOn){ aqOn = true; queueMicrotask(aqRun); }
}
// 線の形（太さ一定・端と角が丸い線＝点ごとの丸＋区間ごとの四角）。向きをそろえる（逆向きが重なると nonzero で穴になる）
function hlShape(a){
  const P = a.points, R = (a.width || 10) / 2, g = new Path2D(), f = v => Math.round(v * 100) / 100;
  for (let i = 0; i < P.length; i++){
    const x = f(P[i][0]), y = f(P[i][1]); g.moveTo(x + R, y); g.arc(x, y, R, 0, Math.PI * 2);
    if (!i) continue;
    const ox = f(P[i - 1][0]), oy = f(P[i - 1][1]), dx = x - ox, dy = y - oy, d = Math.hypot(dx, dy); if (d < 1e-6) continue;
    const nx = -dy / d * R, ny = dx / d * R;
    g.moveTo(ox - nx, oy - ny); g.lineTo(x - nx, y - ny); g.lineTo(x + nx, y + ny); g.lineTo(ox + nx, oy + ny); g.closePath();
  }
  return g;
}
function aqRun(){
  aqOn = false; const q = [...AQ]; AQ.clear(); WOC.clear();
  for (const [T, list] of q){
    const s = T.s; if (!shown(T) || !s.p || !T.out.width) continue;
    const o = BQ.get(T); if (o && (o.full || o.r)){ for (const a of list){ const e = ent(a); bqPut(T, {x0: e.x0, y0: e.y0, x1: e.x1, y1: e.y1}); } continue; }   // 重ね直しが控えていれば、そちらに任せる
    const L2 = list.filter(a => { const e = ent(a); if (!covered(T, e)) return true; hidPut(T, {x0: e.x0, y0: e.y0, x1: e.x1, y1: e.y1}); return false; });
    if (L2.length) paintAdd(T, L2);
  }
}
// list の線を T.out に重ねる（線の形の中だけ：消す → 下の絵 → そこに掛かる同じ slot の蛍光ペンを比較（暗）で）
function paintAdd(T, list){
  const s = T.s, E = entsOf(T), ctx = T.out.getContext('2d'), m = tf(T), li = lyiOf(s), t0 = performance.now();
  const A = T.r || {x0: 0, y0: 0, x1: s.W, y1: s.H};
  for (const a of list){
    const e = ent(a); if (!hit(e, A)) continue;
    const r = {x0: e.x0, y0: e.y0, x1: e.x1, y1: e.y1}, g = hlShape(a);
    ctx.save(); ctx.setTransform(...m); ctx.clip(g, 'nonzero');
    ctx.clearRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
    backdrop(ctx, s.pel, s.p, li, false, r);
    const L = E.some(x => x.a === a) ? E : E.concat([e]);
    for (const x of L) if (hit(x, r)) drawOne(ctx, x.a, T);
    reset(ctx); ctx.restore(); ctx._dash = false;
  }
  IK.st.addBlend = (IK.st.addBlend || 0) + list.length;
  const dt = performance.now() - t0; if (dt > (IK.st.addMax || 0)) IK.st.addMax = Math.round(dt * 10) / 10;
}
// 範囲 r を、線だけの絵（T.cv）から写さずに重ね直す（v1.0.101）。WebKit は描き変えた canvas から写すとき、その canvas を丸ごと写し取る
// （2760×1672 で 1 回 30〜40ms、負荷があると 100〜350ms）。拡大縮小のあとの重ね直し・消しゴム・投げ縄で、iPad 相当で 77〜350ms 止まっていた。
// 範囲を消し、下の絵を描いて、そこに掛かる蛍光ペンを比較（暗）で描き、線の外を destination-in で消す（線の形で切り抜くと、
// WebKit は切り抜きの形を描くたびに作り直して遅い）。写すのは変わらない絵（PDF など）だけ。写すのが速い端末（Edge など）は今までどおり
const VMAXN = 3000;   // これより線の多い slot は今までどおり写す（範囲ごとに全部の線を調べるので）
function vecOk(T){
  if (S.byColor || !slowCopy()) return false;
  const E = entsOf(T), c = T._vk;
  if (c && c[0] === E && c[1] === E.length) return c[2];
  const ok = E.length <= VMAXN && E.every(e => addOk1(e.a)); T._vk = [E, E.length, ok]; return ok;
}
// 線だけの絵（T.cv）を描かずにおく（v1.0.102）：写すのが遅い端末の蛍光ペンは、重ねるとき線だけの絵を使わない（vecBlend・paintAdd）。
// それでも描いていたので、拡大縮小のたびに同じ線を 1 回余分に描いていた（WebKit は 1 本 0.2〜0.3ms、400 本で 100ms ほど画面が止まる）。
// 使うとき（線だけの絵から写す重ね方 blendInto になったとき）に、その時点の線を全部描く
const lazyOk = T => !!T.out && slowCopy() && !S.byColor && T.s.list.length <= VMAXN && T.s.list.every(addOk1);
function cvFill(T){
  if (!T.lazy) return; T.lazy = false;
  const ctx = T.cv.getContext('2d'), r = T.r;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, T.cv.width, T.cv.height); ctx.setTransform(...tf(T));
  for (const e of entsOf(T)) if (!r || hit(e, r)) drawOne(ctx, e.a, T);
  reset(ctx); ctx._dash = false; IK.st.cvFill = (IK.st.cvFill || 0) + 1;
}
const SHP = new WeakMap();
const shapeOf = a => { const o = SHP.get(a); if (o && o.p === a.points && o.n === a.points.length && o.w === a.width) return o.g; const g = hlShape(a); SHP.set(a, {p: a.points, n: a.points.length, w: a.width, g}); return g; };
function vecBlend(T, r){
  const t0 = performance.now(), s = T.s, ctx = T.out.getContext('2d'), m = tf(T), cw = T.out.width, ch = T.out.height;
  let x0 = 0, y0 = 0, x1 = cw, y1 = ch;
  if (r){ x0 = Math.max(0, Math.floor(r.x0 * m[0] + m[4]) - 1); y0 = Math.max(0, Math.floor(r.y0 * m[3] + m[5]) - 1); x1 = Math.min(cw, Math.ceil(r.x1 * m[0] + m[4]) + 1); y1 = Math.min(ch, Math.ceil(r.y1 * m[3] + m[5]) + 1); }
  if (x1 <= x0 || y1 <= y0) return;
  const pr = {x0: (x0 - m[4]) / m[0], y0: (y0 - m[5]) / m[3], x1: (x1 - m[4]) / m[0], y1: (y1 - m[5]) / m[3]};
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(x0, y0, x1 - x0, y1 - y0);
  const L = []; for (const e of entsOf(T)) if (hit(e, pr)) L.push(e.a);
  if (L.length){
    ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip();
    ctx.setTransform(...m);
    backdrop(ctx, s.pel, s.p, lyiOf(s), false, pr);
    for (const a of L) drawOne(ctx, a, T);
    // 線の形の外を消す（1 回で：同じ太さなら線そのもの、違う太さが混じるときは線の形＝点ごとの丸と区間ごとの四角）
    reset(ctx); ctx.globalCompositeOperation = 'destination-in'; ctx.setLineDash([]);
    const w = L[0].width || 10, g = new Path2D();
    if (L.every(a => (a.width || 10) === w)){ for (const a of L) g.addPath(INK.cmd(a).g); ctx.lineWidth = w; ctx.lineCap = ctx.lineJoin = 'round'; ctx.strokeStyle = '#000'; ctx.stroke(g); }
    else { for (const a of L) g.addPath(shapeOf(a)); ctx.fillStyle = '#000'; ctx.fill(g, 'nonzero'); }
    reset(ctx);
  }
  ctx.restore(); ctx._dash = false;
  IK.st.vec = (IK.st.vec || 0) + 1;
  const dt = performance.now() - t0; if (dt > (IK.st.vecMax || 0)) IK.st.vecMax = Math.round(dt * 10) / 10;
}
// 線の少ない slot は、全体を重ね直すときも線の形ごとに重ねる（線だけの絵から写さない。ページで初めての蛍光ペンなど）
// （線の並び：s.d・入れ替え待ちの s.j は自分の ents、細かい絵（view）は s.d の ents）
const FEW = 24;
const entsOf = T => T.ents || (T.s.d ? T.s.d.ents : []);
function fewOk(T, pre){ const E = entsOf(T); return !S.byColor && slowCopy() && E.length <= FEW && (!!T.ents || !!T.s.d) && (T.done || !!pre || T === T.s.d) && E.every(e => addOk1(e.a)); }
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

// ---- 拡大した所の PDF の細かい絵（detail.js の dt）に蛍光ペンを直接描く（v1.0.102、写すのが遅い端末だけ） ----
// 前は、細かい絵の範囲に蛍光ペンの細かい絵（view）を作り、描き上がったばかりの PDF の細かい絵を写して比較（暗）で重ねていた。
// WebKit は描き上がったばかりの canvas を写すとき丸ごと写し取り（600 万画素で 60〜90ms）、重ねる絵も線を 2 回描くので、
// iPad 相当で拡大のたびに 0.5〜0.9 秒止まっていた。今は PDF の細かい絵を描き上げたら、画面に出す前にその上へ蛍光ペンを
// 比較（暗）で直接描く（写さない・線は 1 回）。蛍光ペンより下に何もないページだけ（白塗り・墨消し・下のレイヤーの書き込みがあれば今までどおり）。
// 消した・動かした所は、ページの絵（変わらない絵）から描き直して蛍光ペンを描き足し、あとで PDF の細かい絵を描き直す（くっきり戻す）
const DTB = !/[?&]nodtb/.test(location.search);   // ?nodtb：今までのやり方（見比べ用）
// 蛍光ペン（重ねない）が、ページの書き込みのいちばん下か。plus：これから書く蛍光ペンのレイヤー
function bakeOk(pel, p, plus){
  if (!DTB || !p || !hlcv() || !slowCopy() || S.byColor) return false;
  let hmax = plus === undefined ? -1 : (window.layerIndex ? layerIndex(plus || '') : 0) * 4 + 1, omin = Infinity;
  for (const a of p.anns){
    if (annHid(a)) continue;
    if (a.type === 'highlight') continue;   // 文字の蛍光（比較（暗）で重なるので順は関係ない）
    const z = IK.zkey(a);
    if (a.type === 'ink' && a.hl && !a.stack){ if (!addOk1(a)) return false; if (z > hmax) hmax = z; }
    else if (z < omin) omin = z;
  }
  return hmax <= omin;
}
// このページで描く蛍光ペン（slot の並び：レイヤー順）
function hlList(pel){
  const L = [], ss = [...slotsOf(pel)].filter(s => s.kind === 'hl').sort((x, y) => lyiOf(x) - lyiOf(y));
  for (const s of ss) for (const a of s.list) L.push(a);
  return L;
}
const dtM = c => { const k = c._z * c._k; return [k, 0, 0, k, -c._x0 * c._k, -c._y0 * c._k]; };
const dtBaked = pel => { const d = pel && pel._dt; return !!(d && d._bk && d.isConnected && d.width); };
const dtRect = d => ({x0: d._x0 / d._z, y0: d._y0 / d._z, x1: d._x1 / d._z, y1: d._y1 / d._z});
// このページの蛍光ペンは、細かい絵に描くか（描いてある・これから描く）。そのときは蛍光ペンの細かい絵（view）を作らない
function dtOwn(pel){
  if (dtBaked(pel) && pel._dt._z === S.zoom) return true;
  const p = pageById(pel.dataset.pid);
  return !!(p && bakeOk(pel, p) && window.DETAIL && DETAIL.will && DETAIL.will(pel, p));
}
function bakeDraw(c, list){
  if (!list.length) return;
  const ctx = c.getContext('2d'); ctx.save(); ctx.setTransform(...dtM(c));
  for (const a of list) INK.draw(ctx, a);
  reset(ctx); ctx.restore(); ctx._dash = false;
  IK.st.dtAdd = (IK.st.dtAdd || 0) + list.length;
}
// detail.js から：描き上がった PDF の細かい絵（まだ画面に出していない）に、蛍光ペンを描いておく
IK.dtBake = (pel, c) => {
  c._bk = null;
  const p = pageById(pel.dataset.pid); if (!p || !bakeOk(pel, p)) return;
  const t0 = performance.now(), L = hlList(pel);
  bakeDraw(c, L); c._bk = L.map(ent);
  const la = pel._liveA; if (la && !L.includes(la) && la.points.length){ bakeDraw(c, [la]); const e = ent(la); c._live = {x0: e.x0, y0: e.y0, x1: e.x1, y1: e.y1}; }   // 書いている途中の線
  IK.st.dtBake = (IK.st.dtBake || 0) + 1; const dt = performance.now() - t0; if (dt > (IK.st.dtBakeMax || 0)) IK.st.dtBakeMax = Math.round(dt * 10) / 10;
};
// 範囲 rects（ページの単位）を、ページの絵から描き直して蛍光ペンを描き足す。あとで PDF の細かい絵を描き直す
function dtPatch(pel, p, c, rects, ents){
  const ctx = c.getContext('2d'), m = dtM(c), [W, H] = vis(p), A = {x0: 0, y0: 0, x1: W, y1: H};
  const pc0 = pel.querySelector(':scope > canvas.pgc'), pc = pc0 && pc0.width ? pc0 : null, im = pel.querySelector(':scope > img');
  for (const r of rects){
    const x0 = Math.max(0, Math.floor(r.x0 * m[0] + m[4]) - 1), y0 = Math.max(0, Math.floor(r.y0 * m[3] + m[5]) - 1);
    const x1 = Math.min(c.width, Math.ceil(r.x1 * m[0] + m[4]) + 1), y1 = Math.min(c.height, Math.ceil(r.y1 * m[3] + m[5]) + 1);
    if (x1 <= x0 || y1 <= y0) continue;
    const pr = {x0: (x0 - m[4]) / m[0], y0: (y0 - m[5]) / m[3], x1: (x1 - m[4]) / m[0], y1: (y1 - m[5]) / m[3]};
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip();
    ctx.fillStyle = '#fff'; ctx.fillRect(x0, y0, x1 - x0, y1 - y0); ctx.setTransform(...m);
    if (pc) part(ctx, pc, pc.width, pc.height, A, pr);
    else if (im && im.complete && im.naturalWidth && im.getAttribute('src')) try { part(ctx, im, im.naturalWidth, im.naturalHeight, A, pr); } catch (e){}
    for (const e of ents) if (hit(e, pr)) INK.draw(ctx, e.a);
    reset(ctx); ctx.restore(); ctx._dash = false;
  }
  c._soft = true; c._sv = (c._sv || 0) + 1; IK.st.dtPatch = (IK.st.dtPatch || 0) + rects.length;
  if (window.DETAIL && DETAIL.fix) DETAIL.fix(pel, rects);   // その範囲だけ PDF の細かい絵を描き直す（v1.0.103）
  if (window.DETAIL && DETAIL.redo) DETAIL.redo(pel);        // うまくいかなかったときの控え（全体を描き直す）
}
// detail.js から：範囲 pr（ページの単位）を PDF の細かい絵で描き直したので、そこに掛かる蛍光ペンを描き足す（v1.0.103）
IK.dtHl = (pel, c, pr) => {
  const E = c._bk; if (!E) return;
  const m = dtM(c), ctx = c.getContext('2d');
  const x0 = Math.max(0, Math.floor(pr.x0 * m[0] + m[4])), y0 = Math.max(0, Math.floor(pr.y0 * m[3] + m[5]));
  const x1 = Math.min(c.width, Math.ceil(pr.x1 * m[0] + m[4])), y1 = Math.min(c.height, Math.ceil(pr.y1 * m[3] + m[5]));
  if (x1 <= x0 || y1 <= y0) return;
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip(); ctx.setTransform(...m);
  for (const e of E) if (hit(e, pr)) INK.draw(ctx, e.a);
  reset(ctx); ctx.restore(); ctx._dash = false;
  IK.st.dtFix = (IK.st.dtFix || 0) + 1;
};
// 蛍光ペンが変わった：細かい絵に描いてある線と今の線を比べて、足す・描き直す
function dtSync(pel){
  if (!dtBaked(pel)) return;
  const c = pel._dt, p = pageById(pel.dataset.pid); if (!p) return;
  if (!bakeOk(pel, p)){ c._bk = null; if (window.DETAIL && DETAIL.unbake) DETAIL.unbake(pel); IK.st.dtUnbake = (IK.st.dtUnbake || 0) + 1; return; }
  const L = hlList(pel), r = diff(c._bk, L);
  if (r.full){ const E = L.map(ent); dtPatch(pel, p, c, [dtRect(c)], E); c._bk = E; return; }
  if (r.rects.length) dtPatch(pel, p, c, r.rects, r.ents);
  if (r.add.length) bakeDraw(c, r.add);
  c._bk = r.ents;
}
const DQ = new Set(); let dqOn = false;
function dtSyncSoon(pel){ if (!dtBaked(pel)) return; DQ.add(pel); if (!dqOn){ dqOn = true; queueMicrotask(() => { dqOn = false; const q = [...DQ]; DQ.clear(); for (const el of q) dtSync(el); }); } }
// 細かい絵が入れ替わった・なくなった：蛍光ペンの細かい絵（view）を作る・やめる、ページ全体の蛍光ペンの絵の切り抜きを合わせる
function dtChanged(pel){
  if (!pel || !pel._ik || !DTB || !slowCopy()) return;   // 写すのが速い端末（Edge など）は今までどおり
  for (const s of slotsOf(pel)){
    if (s.kind !== 'hl') continue;
    if (dtOwn(pel)){ if (s.v) dropView(s); else hole(s); hidFlush(pel); }
    else { hole(s); hidFlush(pel); if (s.d && s.d.done && !s.d.fit && !s.v && !s.vT && s.vb !== s.vtok && s.vr !== s.vtok) viewSoon(s, 0); }   // 作っている途中・出番待ちなら作り直さない
  }
}
// ページ全体の蛍光ペンの絵（T.out）のうち、細かい絵の下に隠れている所の重ね直しは、手が止まってから（写す待ちを操作中に出さない）
const HID = new Map(); let hidT = 0, actT = 0;
for (const ev of ['pointerdown', 'pointermove', 'wheel', 'scroll', 'touchstart', 'touchmove']) viewer.addEventListener(ev, () => { actT = performance.now(); }, {passive: true, capture: true});
const covered = (T, r) => { const pel = T.s.pel; return T === T.s.d && dtBaked(pel) && covers(dtRect(pel._dt), r); };
function hidPut(T, r){ let L = HID.get(T); if (!L) HID.set(T, L = []); L.push(r); if (!hidT) hidT = setTimeout(hidRun, 700); }
function hidRun(){
  hidT = 0; if (!HID.size) return;
  if (moving() || scrolling() || NB().stroke || performance.now() - actT < 600){ hidT = setTimeout(hidRun, 300); return; }
  const t0 = performance.now(); WOC.clear();
  for (const [T, L] of HID){
    if (!shown(T) || !T.s.p){ HID.delete(T); continue; }
    while (L.length && performance.now() - t0 < SLICE) blend1(T, L.shift());
    if (!L.length) HID.delete(T);
    if (performance.now() - t0 >= SLICE) break;
  }
  if (HID.size) hidT = setTimeout(hidRun, 16);
}
// 細かい絵が入れ替わった・なくなった：隠れなくなった所の残りは、すぐ重ねる
function hidFlush(pel){
  WOC.clear();
  for (const [T, L] of HID){
    if (T.s.pel !== pel) continue;
    const keep = L.filter(r => { if (covered(T, r)) return true; if (shown(T)) blend1(T, r); return false; });
    if (keep.length) HID.set(T, keep); else HID.delete(T);
  }
}
IK.hidPend = () => HID.size;

// ---- ページの slot（レイヤー × 種類の canvas の入れ物） ----
const slotsOf = pel => pel._ik ? pel._ik.values() : [];
IK.slot = (pel, key, kind) => {
  const m = pel._ik || (pel._ik = new Map());
  let s = m.get(key);
  if (!s){
    const div = document.createElement('div'); div.className = 'nb-ink' + (kind === 'hl' ? ' hl' + (hlcv() ? '' : ' hlcss') : ''); div.dataset.k = key;
    s = {key, kind, div, pel, d: null, j: null, v: null, list: [], tok: 0, vtok: 0, W: 0, H: 0, byc: false};
    m.set(key, s); act.add(pel); unstash(s);
  }
  return s;
};
function freeSlot(s){
  s.tok++; s.vtok++; clearTimeout(s.vT);
  if (s.d){ zt(s.d); s.d = null; } if (s.j){ zt(s.j); s.j = null; } dropView(s);
}
// 手放したページの書き込みの絵は、置き場に残しておき、戻ったらそのまま使う（v1.0.97：前は描き直していて、戻ったページの書き込みが一瞬消えていた）。
// 置き場はページ id × slot の鍵。線の並び（ents）も残すので、離れている間に変わった線だけ描き直せる
const STASH = new Map(); let stashPx = 0;
const STASH_CAP = matchMedia('(pointer:coarse)').matches ? 24e6 : 120e6;
IK.stash = STASH;
function stashSlot(s){
  const D = s.d; if (!D || !D.done || !D.cv.width || !s.pel.dataset.pid) return false;
  const k = s.pel.dataset.pid + '' + s.key, o = STASH.get(k);
  if (o){ stashPx -= o.px; zt(o.T); STASH.delete(k); }
  dom(D).remove(); const px = D.cv.width * D.cv.height * (D.out ? 2 : 1);
  STASH.set(k, {T: D, byc: s.byc, px}); stashPx += px; s.d = null;
  while (stashPx > STASH_CAP && STASH.size){ const [k0, o0] = STASH.entries().next().value; STASH.delete(k0); stashPx -= o0.px; zt(o0.T); }
  return true;
}
function unstash(s){
  const k = s.pel.dataset.pid + '' + s.key, o = STASH.get(k); if (!o) return;
  STASH.delete(k); stashPx -= o.px;
  if (!o.T.cv.width) return;
  s.d = o.T; o.T.s = s; s.byc = o.byc; s.div.insertBefore(dom(o.T), s.div.firstChild); dirty(o.T, null);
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
  let out = null;
  if (s.kind === 'hl' && hlcv()){ out = document.createElement('canvas'); out.width = sz.cw; out.height = sz.ch; }
  const e = out || cv;
  if (sz.fit){ e.style.width = sz.cw / dpr() + 'px'; e.style.height = sz.ch / dpr() + 'px'; }
  const T = {cv, out, s, W: s.W, H: s.H, k: sz.k, fit: sz.fit, size: sz.size, z: sz.z, ents: [], done: false};
  T.lazy = lazyOk(T); return T;
}
function show(s, T){
  if (s.d && s.d !== T) zt(s.d);
  s.d = T; if (dom(T).parentNode !== s.div) s.div.insertBefore(dom(T), s.div.firstChild);
  hole(s); dirty(T, null);
}

// renderLayer から：この slot に描く線（描く順）を渡す
IK.update = (pel, p, used) => {
  const m = pel._ik;
  if (m) for (const s of [...m.values()]) if (!used.includes(s)){ freeSlot(s); m.delete(s.key); }
  if (!used.length){ act.delete(pel); dtSyncSoon(pel); return; }
  act.add(pel);
  for (const s of used) syncSlot(s, p);
  if (used.some(s => s.kind === 'hl')) pageBack(pel);   // 白塗り・レイヤーが変わっていれば重ね直す（同じなら bqRun で何もしない）
  HIT.dirty(p); dtSyncSoon(pel);
};
function syncSlot(s, p){
  const [W, H] = vis(p); s.W = W; s.H = H; s.p = p; if (s.list.length) s.ly = s.list[0].layer || '';
  const sz = sizeFor(W, H), L = s.list;
  if (s.byc !== S.byColor){ s.byc = S.byColor; if (s.d){ zt(s.d); s.d = null; } }
  if (!s.d || !s.d.cv.width || s.d.W !== W || s.d.H !== H){   // まだ絵がない：見えている canvas にそのまま少しずつ描く
    if (s.j){ zt(s.j); s.j = null; }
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
    if (s.j){ zt(s.j); s.j = null; }
    const T = newTarget(s, sz); show(s, T); dropView(s); start(s, T); return;
  }
  if (r.add.length){ drawAdd(D, r.add); s.v && s.v.done && drawAdd(s.v, r.add); IK.st.add += r.add.length; }
  if (r.rects.length){ redrawRects(D, r.ents, r.rects); s.v && s.v.done && redrawRects(s.v, r.ents, r.rects); IK.st.part++; }
  D.ents = r.ents;
  if (s.v && !s.v.done){ s.vtok++; viewSoon(s, 0); }
  if (D.size !== sz.size){   // 拡大縮小した：今の絵は引き伸ばして見せたまま、新しい大きさで描き直す
    dom(D).style.width = dom(D).style.height = '100%'; dropView(s);
    if (!s.j || s.j.size !== sz.size) startOff(s, newTarget(s, sz));
    else if (!prefix(s.j.ents, L)) startOff(s, newTarget(s, sz));
  } else if (s.j){ zt(s.j); s.j = null; s.tok++; }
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
function startOff(s, T){ if (s.j) zt(s.j); s.j = T; const tok = ++s.tok; IK.st.full++; window.PAGEEXP?.(s.pel, 'ink'); run(s, T, tok, true); }
async function run(s, T, tok, off){
  const ctx = T.cv.getContext('2d');
  for (;;){
    if (tok !== s.tok) { if (off){ if (s.j === T){ zt(T); s.j = null; } window.PAGECANCEL?.(s.pel, 'ink'); } return; }
    // 動かしている間は止める。ただし見えている絵がまだ空のとき（縮めている途中に入ってきたページ）は、書いている間でなければ少しずつ描く（v1.0.99）
    if (moving() && (off || NB().stroke)){ await sleep(120); continue; }
    const L = s.list;   // 並びが変わったときは syncSlot が描き直しを始め直す（ここでは足された分を続けて描く）
    let i = T.ents.length; if (i >= L.length) break;
    const t0 = performance.now(), lim = scrolling() || moving() ? SLICE / 2 : SLICE;
    ctx.setTransform(...tf(T));
    const i0 = T.ents.length;
    while (i < L.length && performance.now() - t0 < lim){ const a = L[i++]; if (!T.lazy) drawOne(ctx, a, T); T.ents.push(ent(a)); }
    reset(ctx);
    if (T.out && !off) dirty(T, entsBox(T.ents.slice(i0)));
    const dt = performance.now() - t0; IK.st.slices++; if (dt > IK.st.slice) IK.st.slice = dt;
    if (i < L.length) await sleep(0);
  }
  if (off && T.out && !(await precompose(T, () => tok === s.tok && s.j === T))){ if (s.j === T){ zt(T); s.j = null; } window.PAGECANCEL?.(s.pel, 'ink'); return; }
  T.done = true; IK.n++;
  const after = () => {
    if (s.p && T.size !== sizeFor(s.W, s.H).size){ syncSlot(s, s.p); return; }   // 描いている間に拡大縮小した
    if (!T.fit) viewSoon(s, 0);
  };
  if (!off){ after(); return; }
  // 描き終わった絵は、PDF のページの絵と同じコマで入れ替える（index.html の PAGESWAP）。それまで s.j に置いておく（描き直しを重ねて始めない）
  const put = () => {
    if (s.j !== T){ zt(T); return; }
    s.j = null;
    if (!s.div.isConnected && !s.pel.isConnected){ zt(T); return; }
    show(s, T); dropView(s); after();
  };
  window.PAGESWAP ? PAGESWAP(s.pel, 'ink', put) : put();
}

// ---- 拡大したときの細かい絵（view） ----
function dropView(s){ s.vtok++; if (s.v){ zt(s.v); s.v = null; } hole(s); }
// 細かい絵の下では全体の絵を切り抜く（粗い絵の縁のにじみが、細かい線のまわりに見えないように）
function hole(s){
  const D = s.d; if (!D) return;
  let r = s.v && s.v.done && s.v.r; const z = D.z;
  if (!r && s.kind === 'hl' && dtBaked(s.pel)) r = dtRect(s.pel._dt);   // 蛍光ペンを描いた細かい絵の下（v1.0.102）
  dom(D).style.clipPath = r ? `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${r.x0 * z}px ${r.y0 * z}px, ${r.x1 * z}px ${r.y0 * z}px, ${r.x1 * z}px ${r.y1 * z}px, ${r.x0 * z}px ${r.y1 * z}px, ${r.x0 * z}px ${r.y0 * z}px)` : '';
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
  if (s.kind === 'hl' && dtOwn(pel)){ if (s.v) dropView(s); return; }   // 蛍光ペンは PDF の細かい絵に描く（v1.0.102）
  if (moving() || scrolling()){ viewSoon(s, 150); return; }
  const layer = s.div.parentNode, z = D.z;
  if (S.zoom !== z || +layer.dataset.z !== z || layer.style.transform) return;
  const inner = viewRect(pel, z, 0);
  if (!inner){ dropView(s); return; }
  if (s.v && s.v.done && covers(s.v.r, inner)) return;   // 見えている範囲を覆っていれば描き直さない
  const r = viewRect(pel, z, VM), k = z * dpr(), tok = ++s.vtok; s.vb = tok;
  window.PAGEEXP?.(pel, 'iv'); const cancel = () => { zt(V); window.PAGECANCEL?.(pel, 'iv'); };
  const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round((r.x1 - r.x0) * k)); cv.height = Math.max(1, Math.round((r.y1 - r.y0) * k));
  let out = null; if (s.kind === 'hl' && hlcv()){ out = document.createElement('canvas'); out.width = cv.width; out.height = cv.height; }
  const ve = out || cv; ve.className = 'nb-iv';
  Object.assign(ve.style, {left: r.x0 * z + 'px', top: r.y0 * z + 'px', width: cv.width / dpr() + 'px', height: cv.height / dpr() + 'px'});
  const V = {cv, out, s, r, k, W: s.W, H: s.H, done: false}, ctx = cv.getContext('2d');
  V.lazy = lazyOk(V);
  let i = 0;
  for (;;){
    if (tok !== s.vtok || s.d !== D){ cancel(); return; }
    if (moving()){ await sleep(120); continue; }
    const E = D.ents; if (i >= E.length) break;
    const t0 = performance.now(), lim = scrolling() ? SLICE / 2 : SLICE;
    ctx.setTransform(...tf(V));
    while (i < E.length && performance.now() - t0 < lim){ const e = E[i++]; if (!V.lazy && hit(e, r)) drawOne(ctx, e.a, V); }
    reset(ctx);
    const dt = performance.now() - t0; if (dt > IK.st.slice) IK.st.slice = dt;
    if (i < E.length) await sleep(0);
  }
  if (tok !== s.vtok || s.d !== D || S.zoom !== z){ cancel(); return; }
  if (V.out && !(await precompose(V, () => tok === s.vtok && s.d === D && S.zoom === z))){ cancel(); return; }
  s.vr = tok;   // 描き上がって出番待ち（detail.js が PDF の細かい絵を待たせるのをやめる合図）
  const put = () => {   // PDF の細かい絵（detail.js）と同じコマで出す
    if (tok !== s.vtok || s.d !== D || S.zoom !== z){ zt(V); return; }
    if (s.v) zt(s.v);
    V.done = true; s.v = V; s.div.appendChild(ve); hole(s); IK.nv++; dirty(V, null);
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
    if (s.kind === 'hl' && dtOwn(pel)) continue;   // 細かい絵に描く蛍光ペン（v1.0.102）
    return true;
  }
  return false;
};

// ---- 書き足した 1 本（renderLayer の近道）：いちばん上に来る線なら、その slot に描き足すだけ ----
IK.addOne = (p, pel, a, key) => {
  const s = pel._ik && pel._ik.get(key); if (!s || !s.d || !s.div.parentNode) return false;
  const L = s.list.slice(); L.push(a); s.list = L; s.p = p;
  if (s.d.done && !s.j && s.d.size === sizeFor(s.W, s.H).size){
    drawAdd(s.d, [a]); s.d.ents.push(ent(a)); if (s.v && s.v.done) drawAdd(s.v, [a]); else if (s.v) viewSoon(s, 0);
    IK.st.add++;
  } else syncSlot(s, p);
  HIT.add(p, a); dtSyncSoon(pel);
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
