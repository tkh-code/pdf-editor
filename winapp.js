// ===== Windows アプリ（VeryGoodnote.exe 2 版以降）とのつなぎ =====
// exe の中に書いていたスクリプトをここへ移した（v1.0.88）。直すときは公開するだけで、全員のアプリに届く。
// exe が window.VGN_HOST（2 以上）を置いたときだけ index.html が読み込む。1 版（古い exe）は exe の中のスクリプトで動くので、ここは読まない。
// exe が受け持つのは、ファイルの読み書き（/pdf-editor/__vgn_local/<鍵>/read|write）と、閉じるときの確認、二重起動の防止。
(function(){
if (window !== top || !window.chrome || !chrome.webview || window.__vgnBridge) return;
window.__vgnBridge = true;
{
  let q = Promise.resolve();
  const post = m => chrome.webview.postMessage(JSON.stringify(m));
  const ready = async () => { for (let i = 0; i < 300 && !window.LIB_OK; i++) await new Promise(r => setTimeout(r, 100)); };
  // ファイルの読み書きは、この入れ物（アプリ）が受け持つ。開いたファイルごとの合言葉つきの宛先で、外には送られない
  const io = async (url, body) => {
    const r = await fetch(url, {method: 'POST', body, cache: 'no-store', headers: body ? {'X-Size': String(body.byteLength)} : {}});
    if (!r.ok) throw new Error(decodeURIComponent(r.headers.get('X-Why') || '') || ('読み書きできません ' + r.status));
    return r;
  };
  const handleOf = (name, key) => { const base = '/pdf-editor/__vgn_local/' + key; return {kind: 'file', name, vgnKey: key,
    queryPermission: async () => 'granted', requestPermission: async () => 'granted',
    createWritable: async () => { const parts = []; return {
      write: async b => { parts.push(b); },
      close: async () => { await io(base + '/write', await new Blob(parts).arrayBuffer()); }}; }}; };
  // サイトはタブの切り替えや一覧から開き直すたびに保存先を忘れるので、データ（タブ）ごとに覚えておいて戻す
  const H = new Map(), asked = new Set();
  const keep = () => { try {
    const h = S.handle, id = NBX.AS.docId;
    if (!h || !id || !S.pages.length || H.get(id) === h) return;
    H.set(id, h); post(h.vgnKey ? {t: 'bind', doc: id, key: h.vgnKey} : {t: 'unbind', doc: id});
  } catch (err) {} };
  const back = () => { try {
    const id = NBX.AS.docId;
    if (!id || !S.pages.length) return;
    if (S.handle) return keep();
    const h = H.get(id);
    if (h) S.handle = h;
    else if (!asked.has(id)) { asked.add(id); post({t: 'need', doc: id}); }
  } catch (err) {} };
  addEventListener('margin:switch', keep);
  addEventListener('margin:home', keep);
  addEventListener('margin:docopen', back);
  addEventListener('click', e => { if (e.target && e.target.closest && e.target.closest('#bSave')) back(); }, true);
  addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key || '').toLowerCase() === 's') back(); }, true);
  // 書き込み入りの PDF は、サイトが別の仕組み（Python）で読み込んで描くため、線や文字が細く薄く見える。
  // 書き込みはもう取り込んであるので、ページの絵だけ、ふだんの PDF と同じ描き方（PDF.js）に戻す。
  // 書き込み以外の注釈（スタンプ・入力欄など）がある PDF は、見えなくならないよう触らない
  const SAFE = new Set(['Link', 'Popup']);
  const sharpen = async (b) => {
    const srcs = new Set(S.pages.map(p => p.src));
    if (srcs.size !== 1) return;
    const sid = [...srcs][0];
    if (sid === 'blank' || PJ.src.has(sid)) return;
    const L = await pjLoad();
    const doc = await L.getDocument({data: new Uint8Array(b.slice(0)), cMapUrl: new URL('lib/pdfjs/cmaps/', location.href).href, cMapPacked: true,
      standardFontDataUrl: new URL('lib/pdfjs/standard_fonts/', location.href).href, isEvalSupported: false, fontExtraProperties: false}).promise;
    let ok = doc.numPages > 0;
    for (let i = 1; ok && i <= doc.numPages; i++) {
      const an = await (await doc.getPage(i)).getAnnotations({intent: 'display'});
      if (an.some(a => !PJ_IMPORT.has(a.subtype) && !SAFE.has(a.subtype))) ok = false;
    }
    if (!ok || !S.pages.every(p => p.src === sid && (p.index ?? 0) < doc.numPages) || PJ.src.has(sid)) { doc.destroy(); return; }
    PJ.src.set(sid, {doc, blob: new Blob([b], {type: 'application/pdf'}), name: S.fileName, py: Promise.resolve(sid), annMode: L.AnnotationMode.DISABLE});
    for (const k of [...imgCache.keys()]) if (k.startsWith(sid + '|')) imgCache.delete(k);
    renderAll();
  };
  chrome.webview.addEventListener('message', e => {
    const t = e.data && e.data.t;
    if (t === 'handle') {
      const h = handleOf(decodeURIComponent(e.data.name), e.data.key);
      H.set(e.data.doc, h);
      try { if (NBX.AS.docId === e.data.doc && !S.handle) S.handle = h; } catch (err) {}
    } else if (t === 'open') {
      const id = e.data.id, name = decodeURIComponent(e.data.name), base = '/pdf-editor/__vgn_local/' + e.data.key;
      q = q.then(async () => {
        await ready();
        const pdf = /\.pdf$/i.test(name), doc = e.data.doc;
        // このアプリで最後に保存してから変わっていないファイルは、取り込み直さずに前のデータ（タブ）を開く。
        // 取り込み直すと別の描き方になり、文字が細く・薄く見え、蛍光ペンも透けなくなるため
        if (pdf && doc) {
          let rec = null; try { rec = await NBX.IDB.get('doc:' + doc); } catch (err) {}
          if (rec) {
            const h = handleOf(name, e.data.key);
            H.set(doc, h);
            await NBX.LIB.openDoc(doc);
            if (NBX.AS.docId === doc && S.pages.length) { if (!S.handle) S.handle = h; post({t: 'opened', id: '#' + id + '#'}); return; }
          }
        }
        const b = await (await io(base + '/read')).arrayBuffer();
        openHandle = pdf ? handleOf(name, e.data.key) : null;
        await window.openFiles([new File([b], name, pdf ? {type: 'application/pdf'} : {})], 'open');
        if (pdf) { try { await sharpen(b); } catch (err) {} }
        post({t: 'opened', id: '#' + id + '#'});
      }).catch(err => post({t: 'openfail', id: '#' + id + '#', why: err.message}));
    } else if (t === 'updated') {
      try { toast('アプリを新しい版にしました（次に開いたときから）', 4000); } catch (err) {}
    } else if (t === 'closing') {
      (async () => {
        let dirty = false;
        try { dirty = !!(S.pages.length && S.dirty); if (S.pages.length) await NBX.LIB.autosave(true); } catch (err) {}
        post({t: dirty ? 'closedirty' : 'closeok'});
      })();
    }
  });
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', () => post({t: 'ready'})); else post({t: 'ready'});
}
})();
