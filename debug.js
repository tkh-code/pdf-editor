// 計測パネル（URL に ?debug=1 を付けたときだけ読み込む。通常は読み込まれないので負荷なし）
// move：pointermove の処理＋そのフレームの描画にかかった時間と、書いている間の FPS
// up  ：ペンを離したときの処理時間（同期部分）と、次の画面が出るまで
// save：自動保存（IndexedDB）・ドライブ同期・共有の送信にかかった時間
// canvas：メモリ上の canvas の枚数と合計画素数（画面にないものも、まだ捨てられていなければ数える）
'use strict';
(() => {
const now = () => performance.now();
const D = window.NBDBG = {mvAcc: 0, frames: [], move: 0, moveMax: 0, up: 0, upPaint: 0, save: 0, drive: 0, sync: 0, canvases: []};
// canvas を作るたびに覚える（WeakRef なので捨てられたら数えない）
const ce = document.createElement.bind(document);
document.createElement = function(tag, o){ const el = ce(tag, o); if (String(tag).toLowerCase() === 'canvas') D.canvases.push(new WeakRef(el)); return el; };
if (window.OffscreenCanvas){ const OC = OffscreenCanvas; window.OffscreenCanvas = function(w, h){ const c = new OC(w, h); D.canvases.push(new WeakRef(c)); return c; }; window.OffscreenCanvas.prototype = OC.prototype; }

D.mv = ms => { D.mvAcc += ms; };                     // pointermove の処理時間（コマの間にたまる）
D.frame = ms => {                                    // 書いている途中の 1 フレームの描画
  const t = ms + D.mvAcc; D.mvAcc = 0; D.move = t; if (t > D.moveMax) D.moveMax = t;
  const n = now(); D.frames.push(n); while (D.frames.length && n - D.frames[0] > 1000) D.frames.shift();
};
D.strokeStart = () => { D.moveMax = 0; D.frames = []; D.mvAcc = 0; };
D.upDone = ms => { D.up = ms; const t0 = now() - ms; requestAnimationFrame(() => setTimeout(() => { D.upPaint = now() - t0; }, 0)); };
D.time = (k, ms) => { D[k] = ms; };
D.wrap = (k, f) => async function(...a){ const t0 = now(); try { return await f.apply(this, a); } finally { D[k] = now() - t0; } };

const f1 = v => v < 10 ? v.toFixed(1) : Math.round(v);
const px = v => v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? Math.round(v / 1e3) + 'K' : v;
function canvasInfo(){
  const all = new Set(document.querySelectorAll('canvas'));
  D.canvases = D.canvases.filter(r => { const c = r.deref(); if (c) all.add(c); return !!c; });
  let n = 0, sum = 0;
  for (const c of all){ const s = (c.width || 0) * (c.height || 0); if (!s) continue; n++; sum += s; }
  return [n, sum];
}
// 蛍光ペンの重ね方（v1.0.98）：canvas で重ねる／CSS で重ねる（写すのが遅い端末）、測った時間
function hlInfo(){
  const K = window.INKC; if (!K || !K.st) return '-';
  const st = K.st, mode = st.probe === undefined && !/hlc/.test(location.search) ? 'まだ測っていない' : (K.hlcv && K.hlcv() ? 'canvas で重ねる' : 'CSS で重ねる');
  return `${mode}（測定 ${st.probe ?? '-'} ms・重ね最大 ${f1(st.blendMax || 0)} ms${st.hlOff ? '・遅いので切り替えた' : ''}）`;
}
// 作り置き（v1.0.106、?pz=1）：作った数／全数・Blob の MB・かかった秒・止めた回数、白いコマ・戻すのが間に合わなかった数
D.white = 0;
{ const L = () => { try { const v = document.getElementById('viewer'), vr = v.getBoundingClientRect();
    for (const el of document.querySelectorAll('#pages > .page')){ const r = el.getBoundingClientRect(); if (r.bottom < vr.top + 4 || r.top > vr.bottom - 4) continue;
      const c = el.querySelector(':scope > canvas.pgc'), im = el.querySelector(':scope > img'); if (!((c && c.width) || (im && im.getAttribute('src') && im.complete))){ D.white++; break; } } } catch (e){}
  requestAnimationFrame(L); }; requestAnimationFrame(L); }
function pzInfo(){
  const P = window.PIC, st = P && P.st; if (!st) return '';
  const n = (window.S && S.pages) ? S.pages.length : 0, pz = st.pzDone !== undefined;
  return `
白いコマ ${D.white}` + (pz ? ` / 間に合わず ${st.pzLate}
作り置き ${st.pzDone}/${n} 枚 ${(P.pzB / 1e6).toFixed(1)} MB ${(st.pzMs / 1000).toFixed(1)} 秒 止め ${st.pzStop}` : '');
}
function mount(){
  const el = document.createElement('div');
  el.id = 'nbDebug';
  Object.assign(el.style, {position:'fixed', left:'6px', bottom:'6px', zIndex:99999, font:'11px/1.35 ui-monospace,Consolas,monospace', color:'#fff',
    background:'rgba(0,0,0,.72)', padding:'5px 7px', borderRadius:'5px', pointerEvents:'none', whiteSpace:'pre'});
  document.body.appendChild(el);
  setInterval(() => {
    const [n, sum] = canvasInfo(), fps = D.frames.length;
    el.textContent =
      `move  ${f1(D.move)} ms（最大 ${f1(D.moveMax)}）/ ${fps} FPS\n` +
      `up    ${f1(D.up)} ms（画面まで ${f1(D.upPaint)}）\n` +
      `save  ${f1(D.save)} ms / ドライブ ${f1(D.drive)} / 共有 ${f1(D.sync)}\n` +
      `canvas ${n} 枚 / ${px(sum)} px
` +
      `蛍光ペン ${hlInfo()}` + pzInfo();
  }, 250);
}
if (document.body) mount(); else addEventListener('DOMContentLoaded', mount);
})();
