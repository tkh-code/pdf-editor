// toolbox.js — 上の帯を細くし、道具は図面の上に浮かぶ道具箱にまとめる（v1.0.62、D 案）
// ・#tools をそのまま道具箱へ移すので、'#tools [data-tool]' を使う処理・ショートカットはそのまま効く
// ・よく使う道具だけを並べ、残りは「図形」「チェック」「その他」の中に入れる（押すと横に出る）
// ・上の帯のファイル・ページ・確認の操作は「…」の中へ（ボタンは移すだけなので動きは同じ）
(function(){
  const $ = s => document.querySelector(s);
  const tools = $('#tools'), bar1 = $('.bar1'), bar2 = $('.bar2');
  if (!tools || !bar1 || $('#tbox')) return;
  const LS = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch(e){ return d; } };
  const LSset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch(e){} };
  const byTool = k => tools.querySelector(`[data-tool="${k}"]`) || document.getElementById(k);

  // ===== 1. 道具箱 =====
  const box = document.createElement('div'); box.id = 'tbox';
  box.innerHTML = '<div class="tbx-grip" title="つまんで好きな場所へ（ダブルクリックで元の位置）"><i></i></div>';
  document.body.appendChild(box);
  const all = [...tools.children];
  box.appendChild(tools);
  if (bar2) bar2.style.display = 'none';

  const MAIN = ['select', 'ink', 'hlpen', 'eraser', 'lasso', 'text'];
  const GROUPS = [
    {k:'shape', name:'図形', items:['rect', 'ellipse', 'line', 'arrow', 'highlight']},
    {k:'check', name:'チェック', items:['cloud', 'issue', 'callout', 'dim', 'area', 'angle']},
    {k:'more', name:'その他', items:['tape', 'note', 'laser', 'bSeal', 'bImage', 'bStamp'], dots:true},
  ];
  const DOTS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/></svg>';
  const used = new Set();
  const frag = document.createDocumentFragment();
  MAIN.forEach(k => { const b = byTool(k); if (b){ frag.appendChild(b); used.add(b); } });
  const sepEl = () => { const s = document.createElement('span'); s.className = 'tbx-sep'; return s; };
  frag.appendChild(sepEl());
  const G = GROUPS.map(g => {
    const w = document.createElement('div'); w.className = 'tbx-g'; w.dataset.g = g.k;
    const gb = document.createElement('button'); gb.className = 'tb tbx-gb'; gb.type = 'button';
    gb.title = g.name + '（押すと道具が出ます）';
    const fly = document.createElement('div'); fly.className = 'tbx-fly';
    fly.innerHTML = `<div class="hd">${g.name}</div>`;
    const items = g.items.map(byTool).filter(Boolean);
    // 決めていない道具（今後増えたもの）は「その他」へ
    if (g.k === 'more') all.forEach(b => { if (!used.has(b) && !items.includes(b) && !GROUPS.some(x => x.items.map(byTool).includes(b)) && b.tagName === 'BUTTON') items.push(b); });
    items.forEach(b => { fly.appendChild(b); used.add(b); });
    w.append(gb, fly); frag.appendChild(w);
    return {g, w, gb, fly, items};
  });
  tools.innerHTML = ''; tools.appendChild(frag);

  function iconOf(b){ const s = b && b.querySelector('svg'); return s ? s.outerHTML : DOTS; }
  function setGroupIcon(o, b){
    o.gb.innerHTML = (o.g.dots ? DOTS : iconOf(b)) + `<span class="lbl">${o.g.name}</span>`;
  }
  function syncGroups(){
    const t = typeof S !== 'undefined' && S.tool;
    G.forEach(o => {
      const hit = o.items.find(b => b.dataset.tool && b.dataset.tool === t);
      o.gb.classList.toggle('on', !!hit);
      if (hit){ LSset('tbox.last.' + o.g.k, hit.dataset.tool); setGroupIcon(o, hit); }
    });
  }
  G.forEach(o => setGroupIcon(o, byTool(LS('tbox.last.' + o.g.k, o.g.items[0])) || o.items[0]));

  function closeFly(){ G.forEach(o => o.w.classList.remove('open')); }
  G.forEach(o => {
    o.gb.addEventListener('click', e => {
      e.stopPropagation();
      const was = o.w.classList.contains('open'); closeFly(); closeMore();
      if (was) return;
      // 道具箱が画面の右半分にあれば左へ、左半分なら右へ出す
      const r = box.getBoundingClientRect();
      o.fly.classList.toggle('r', r.left + r.width / 2 < innerWidth / 2);
      o.w.classList.add('open');
      // 下にはみ出すときは上へずらす
      o.fly.style.top = '';
      const fr = o.fly.getBoundingClientRect();
      if (fr.bottom > innerHeight - 8) o.fly.style.top = (parseFloat(getComputedStyle(o.fly).top) - (fr.bottom - innerHeight + 8)) + 'px';
    });
    // 道具を選んだら閉じる（ボタン自身の処理が先に動く）
    o.fly.addEventListener('click', e => { if (e.target.closest('button')) setTimeout(closeFly, 0); });
  });
  addEventListener('pointerdown', e => { if (!e.target.closest('.tbx-g')) closeFly(); if (!e.target.closest('#moreMenu,#bMore')) closeMore(); }, true);
  addEventListener('keydown', e => { if (e.key === 'Escape'){ closeFly(); closeMore(); } });

  // 置き場所：既定は図面の右上。つまみで動かすと端末に残す
  let pos = LS('tbox.pos', null);
  function place(){
    const viewer = $('#viewer'); if (!viewer) return;
    const r = box.getBoundingClientRect(), vr = viewer.getBoundingClientRect();
    let x, y;
    if (pos){ x = pos.x; y = pos.y; }
    else { x = vr.right - r.width - 22; y = vr.top + 14; }
    x = Math.min(Math.max(4, x), innerWidth - r.width - 4);
    y = Math.min(Math.max(4, y), Math.max(4, innerHeight - Math.min(r.height, 120)));
    box.style.left = x + 'px'; box.style.top = y + 'px';
  }
  const grip = box.querySelector('.tbx-grip');
  grip.addEventListener('pointerdown', e => {
    e.preventDefault(); e.stopPropagation(); closeFly();
    const r = box.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    grip.setPointerCapture(e.pointerId); box.classList.add('dragging');
    const mv = ev => { pos = {x:ev.clientX - dx, y:ev.clientY - dy}; place(); };
    const up = () => { grip.removeEventListener('pointermove', mv); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); box.classList.remove('dragging'); if (pos) LSset('tbox.pos', pos); };
    grip.addEventListener('pointermove', mv); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
  });
  grip.addEventListener('dblclick', () => { pos = null; LSset('tbox.pos', null); place(); });
  addEventListener('resize', place);
  if (window.ResizeObserver && $('#viewer')) new ResizeObserver(place).observe($('#viewer'));

  // ===== 2. 上の帯を細く =====
  const id = s => document.getElementById(s);
  const keep = document.createElement('div'); keep.className = 'grp tbx-keep';
  ['bSave', 'bFind'].forEach(k => id(k) && keep.appendChild(id(k)));
  const MORE = [
    ['ファイル', ['bOpen', 'bInsert', 'bSaveAs', 'bPrint']],
    ['ページ', ['bRotL', 'bRotR', 'bSplit', 'bNumber']],
    ['確認・変換', ['bCompare', 'bIssues', 'bConvert']],
    ['表示', ['bPanels']],
  ];
  const menu = document.createElement('div'); menu.id = 'moreMenu';
  MORE.forEach(([h, ids]) => {
    const sec = document.createElement('div'); sec.className = 'mm-sec';
    sec.innerHTML = `<div class="hd">${h}</div>`;
    ids.forEach(k => id(k) && sec.appendChild(id(k)));
    menu.appendChild(sec);
  });
  document.body.appendChild(menu);
  // 空になったグループを消して、保存・検索を「一覧」「ページ」の後ろに
  bar1.querySelectorAll('.grp').forEach(g => { if (!g.children.length) g.remove(); });
  const anchor = id('bPgv') || id('bHome');
  if (anchor) anchor.after(keep); else bar1.prepend(keep);
  const more = document.createElement('button'); more.className = 'tb'; more.id = 'bMore'; more.type = 'button';
  more.title = 'ファイル・ページ・確認・変換などの操作';
  more.innerHTML = DOTS + '<span class="lbl">メニュー</span>';
  const zoom = bar1.querySelector('.grp.zoom');
  (zoom || bar1).appendChild(more);
  function closeMore(){ menu.classList.remove('open'); more.classList.remove('on'); }
  more.addEventListener('click', e => {
    e.stopPropagation(); closeFly();
    if (menu.classList.contains('open')) return closeMore();
    menu.classList.add('open'); more.classList.add('on');
    const r = more.getBoundingClientRect(), mw = menu.getBoundingClientRect().width;
    menu.style.top = (r.bottom + 6) + 'px';
    menu.style.left = Math.max(6, Math.min(r.right - mw, innerWidth - mw - 6)) + 'px';
  });
  menu.addEventListener('click', e => { if (e.target.closest('button')) setTimeout(closeMore, 0); });

  // ===== 3. 道具の切り替え・データの有無に合わせる =====
  if (typeof window.setTool === 'function'){
    const st0 = window.setTool;
    window.setTool = function(){ const r = st0.apply(this, arguments); syncGroups(); return r; };
  }
  function syncDoc(){
    const has = !!(typeof S !== 'undefined' && S.pages && S.pages.length);
    document.body.classList.toggle('vg-doc', has);
    if (has) requestAnimationFrame(place);
  }
  if (typeof window.updateButtons === 'function'){
    const ub0 = window.updateButtons;
    window.updateButtons = function(){ const r = ub0.apply(this, arguments); syncDoc(); return r; };
  }
  syncGroups(); syncDoc(); setTimeout(place, 300);
  window.TBOX = {place, syncGroups, syncDoc};
})();
