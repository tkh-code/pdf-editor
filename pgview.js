'use strict';
// ===== ページ一覧（画面全体にページを並べる。すべて／目次／しおり、しおりの付け外し、… メニュー） v1.0.61 =====
(function(){
  const $ = s => document.querySelector(s);
  const BM_ICO = on => `<svg viewBox="0 0 24 24" fill="${on ? '#e0452b' : 'rgba(255,255,255,.85)'}" stroke="${on ? '#e0452b' : '#777'}" stroke-width="2" stroke-linejoin="round"><path d="M6 3h12v18l-6-4.5L6 21z"/></svg>`;
  const ICO = {
    grid:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>',
    toc:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6h11M9 12h11M9 18h11M4 6h1M4 12h1M4 18h1"/></svg>',
    bm:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M6 3h12v18l-6-4.5L6 21z"/></svg>',
  };
  const ov = document.createElement('div'); ov.id = 'pgv'; ov.hidden = true;
  ov.innerHTML = `<div class="pgvHead">
      <button type="button" class="pgvClose" title="閉じる（ページに戻る）">✕</button>
      <div class="pgvSeg">
        <button type="button" data-v="all" title="すべてのページ">${ICO.grid}<span>すべて</span></button>
        <button type="button" data-v="toc" title="目次（しおりの名前の一覧）">${ICO.toc}<span>目次</span></button>
        <button type="button" data-v="bm" title="しおりを付けたページだけ">${ICO.bm}<span>しおり</span></button>
      </div>
      <span class="pgvInfo"></span>
    </div>
    <div class="pgvBody"></div>
    <div class="pgvMenu" hidden></div>`;
  document.body.appendChild(ov);
  const body = ov.querySelector('.pgvBody'), menu = ov.querySelector('.pgvMenu');
  let view = localStorage.getItem('pgv.view') || 'all', obs = null;

  const sel1 = id => { S.selPages = new Set([id]); S.anchor = id; };
  const idxOf = id => S.pages.findIndex(p => p.id === id);
  function go(id){ close(); sel1(id); renderThumbs(); setTimeout(() => scrollToPage(id), 30); }

  function card(p, i){
    const [w, h] = vis(p), box = 220, sc = Math.min(box / w, box * 1.15 / h);
    const W = Math.round(w * sc), H = Math.round(h * sc);
    const d = document.createElement('div'); d.className = 'pgvCard' + (S.cur === p.id ? ' cur' : ''); d.dataset.pid = p.id;
    d.innerHTML = `<div class="pgvTh" style="width:${W}px;height:${H}px"><img alt="" data-sc="${Math.min(3, sc * (devicePixelRatio || 1))}" style="width:${W}px;height:${H}px"><div class="pgvLy"></div>
        <button type="button" class="pgvBm" title="${p.bookmark ? 'しおりを外す' : 'しおりを付ける'}">${BM_ICO(!!p.bookmark)}</button></div>
      <div class="pgvFoot" style="width:${W}px"><span class="pgvNo">${i + 1}</span><span class="pgvName">${p.bookmark ? esc(p.bookmark) : ''}</span><button type="button" class="pgvMore" title="このページの操作">•••</button></div>`;
    // 書き込みも見えるように、表示中のページの書き込みを縮小して重ねる。手書きは canvas なので写せない：データから描く（v1.0.96）
    const src = typeof pageEl === 'function' ? pageEl(p.id)?.querySelector('.layer') : null;
    const dp = devicePixelRatio || 1, cw = Math.max(1, Math.round(W * dp)), ch = Math.max(1, Math.round(H * dp)), ink = window.INKC && INKC.thumbCanvases ? INKC.thumbCanvases(p, cw, ch, W / w * dp) : [];
    for (const cv of ink) cv.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${H}px;pointer-events:none${cv.classList.contains('hl') ? ';mix-blend-mode:darken' : ''}`;
    if (src && src.firstChild){
      const c = src.cloneNode(true), lz = +src.dataset.z || S.zoom;
      c.removeAttribute('style'); c.className = 'layer';
      c.style.cssText = `position:absolute;left:0;top:0;width:${w * lz}px;height:${h * lz}px;transform:scale(${W / (w * lz)});transform-origin:0 0;pointer-events:none`;
      if (ink.length) c.querySelectorAll('.ann.ink').forEach(e => e.remove());   // 要素で見せている手書きも、データから描いた絵に入っている
      // 手書きの canvas の入れ物（.nb-ink）は、同じ所にデータから描いた絵を入れる（重なりの順を保つ）
      for (const sl of c.querySelectorAll('.nb-ink')){
        sl.replaceChildren(); const cv = ink.find(x => x.dataset.k === sl.dataset.k && !x.isConnected);
        if (cv){ cv.style.cssText = `position:absolute;left:0;top:0;width:100%;height:100%${cv.classList.contains('hl') ? ';mix-blend-mode:darken' : ''}`; sl.appendChild(cv); }
      }
      d.querySelector('.pgvLy').appendChild(c);
      for (const cv of ink) if (!cv.isConnected) d.querySelector('.pgvLy').appendChild(cv);   // canvas の入れ物がないレイヤー（全部選んでいるなど）は上に重ねる
    } else for (const cv of ink) d.querySelector('.pgvLy').appendChild(cv);
    return d;
  }
  function render(first){
    if (ov.hidden) return;
    const keep = body.scrollTop;
    obs?.disconnect();
    obs = new IntersectionObserver(es => es.forEach(e => {
      if (!e.isIntersecting) return; const img = e.target, p = pageById(img.closest('.pgvCard').dataset.pid);
      if (p) loadImg(img, p, +img.dataset.sc); obs.unobserve(img);
    }), {root: body, rootMargin: '600px'});
    ov.querySelectorAll('.pgvSeg button').forEach(b => b.classList.toggle('on', b.dataset.v === view));
    const nb = S.pages.filter(p => p.bookmark).length;
    ov.querySelector('.pgvInfo').textContent = `${S.pages.length} ページ・しおり ${nb}`;
    body.innerHTML = ''; body.className = 'pgvBody ' + (view === 'toc' ? 'list' : 'grid');
    if (view === 'toc'){
      const items = S.pages.map((p, i) => [p, i]).filter(([p]) => p.bookmark);
      if (!items.length){ body.innerHTML = '<p class="pgvEmpty">しおりはまだありません。「すべて」で各ページの右上の印を押すと付きます。</p>'; return; }
      for (const [p, i] of items){
        const r = document.createElement('div'); r.className = 'pgvRow' + (S.cur === p.id ? ' cur' : ''); r.dataset.pid = p.id;
        r.innerHTML = `<span class="pgvRowName">${esc(p.bookmark)}</span><span class="pgvRowNo">${i + 1}</span><button type="button" class="pgvMore" title="このページの操作">•••</button>`;
        body.appendChild(r);
      }
      return;
    }
    const list = S.pages.map((p, i) => [p, i]).filter(([p]) => view !== 'bm' || p.bookmark);
    if (!list.length){ body.innerHTML = `<p class="pgvEmpty">${view === 'bm' ? 'しおりを付けたページはまだありません。' : 'ページがありません。'}</p>`; return; }
    for (const [p, i] of list){ const c = card(p, i); body.appendChild(c); obs.observe(c.querySelector('img')); }
    const cur = body.querySelector('.pgvCard.cur');
    if (first === true){ if (cur) cur.scrollIntoView({block:'center'}); } else body.scrollTop = keep;   // 開いたときだけ今のページへ。しおりの付け外しでは位置を変えない
  }
  function open(){ if (!S.pages.length) return toast('ページがありません'); ov.hidden = false; document.body.classList.add('pgvOpen'); render(true); }
  function close(){ ov.hidden = true; menu.hidden = true; document.body.classList.remove('pgvOpen'); obs?.disconnect(); }
  function setBookmark(p, name){ pushUndo(); p.bookmark = name; renderThumbs(); render(); }

  function showMenu(btn, id){
    const p = pageById(id), i = idxOf(id); if (!p) return;
    menu.innerHTML = `<div class="pgvMt">${i + 1} ページ</div>
      <button type="button" data-a="go">このページを開く</button>
      <button type="button" data-a="name">${p.bookmark ? 'しおりの名前を変える' : 'しおりを付ける（名前）'}</button>
      ${p.bookmark ? '<button type="button" data-a="unbm">しおりを外す</button>' : ''}
      <hr><button type="button" data-a="rotL">左に回転</button><button type="button" data-a="rotR">右に回転</button>
      <button type="button" data-a="dup">複製</button><button type="button" data-a="blank">後ろに白紙を入れる</button>
      <button type="button" data-a="rep">別のファイルのページと差し替え</button>
      <hr><button type="button" data-a="del" class="danger">削除</button>`;
    menu.hidden = false;
    const r = btn.getBoundingClientRect(), mw = 230, mh = menu.offsetHeight;
    menu.style.left = Math.max(8, Math.min(innerWidth - mw - 8, r.right - mw)) + 'px';
    menu.style.top = (r.bottom + mh + 8 < innerHeight ? r.bottom + 4 : Math.max(8, r.top - mh - 4)) + 'px';
    menu.dataset.pid = id;
  }
  menu.addEventListener('click', e => {
    const b = e.target.closest('button[data-a]'); if (!b) return;
    const id = menu.dataset.pid, p = pageById(id), i = idxOf(id); menu.hidden = true; if (!p) return;
    const a = b.dataset.a;
    if (a === 'go') return go(id);
    if (a === 'name'){ const t = prompt(`${i + 1} ページ目のしおり（目次）の名前`, p.bookmark || `${i + 1} ページ`); if (t === null) return; return setBookmark(p, t.trim()); }
    if (a === 'unbm') return setBookmark(p, '');
    sel1(id);
    const click = s => $(s)?.onclick?.();
    if (a === 'rotL') rotatePages(-90); else if (a === 'rotR') rotatePages(90);
    else if (a === 'dup') click('#pDup'); else if (a === 'blank') click('#pBlank');
    else if (a === 'rep') click('#pReplace');
    else if (a === 'del'){ if (!confirm(`${i + 1} ページを削除しますか？（元に戻すで戻せます）`)) return; deletePages(); }
    render();
  });
  ov.addEventListener('click', e => {
    if (!e.target.closest('.pgvMenu') && !e.target.closest('.pgvMore')) menu.hidden = true;
    const seg = e.target.closest('.pgvSeg button'); if (seg){ view = seg.dataset.v; localStorage.setItem('pgv.view', view); return render(); }
    if (e.target.closest('.pgvClose')) return close();
    const more = e.target.closest('.pgvMore'); if (more){ const it = more.closest('[data-pid]'); return showMenu(more, it.dataset.pid); }
    const bm = e.target.closest('.pgvBm'); if (bm){ const p = pageById(bm.closest('[data-pid]').dataset.pid); if (p){ const i = idxOf(p.id); setBookmark(p, p.bookmark ? '' : `${i + 1} ページ`); toast(p.bookmark ? 'しおりを付けました（名前は … で変えられます）' : 'しおりを外しました'); } return; }
    const it = e.target.closest('.pgvCard, .pgvRow'); if (it) go(it.dataset.pid);
  });
  addEventListener('keydown', e => { if (!ov.hidden && e.key === 'Escape'){ e.preventDefault(); close(); } }, true);

  // ツールバーのボタン（一覧の右）
  const home = $('#bHome');
  if (home){
    const b = document.createElement('button'); b.className = 'tb'; b.id = 'bPgv'; b.title = 'ページ一覧（ページを並べて見る・しおり・目次）';
    b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="3" y="3" width="8" height="10" rx="1"/><rect x="13" y="3" width="8" height="10" rx="1"/><path d="M3 17h8M13 17h8M3 21h8M13 21h8"/></svg><span class="lbl">ページ</span>';
    home.after(b); b.onclick = () => ov.hidden ? open() : close();
  }
  window.PGV = {open, close, refresh: () => render(), get isOpen(){ return !ov.hidden; }};
})();
