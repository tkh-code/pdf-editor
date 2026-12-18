TITLE = '開いている間に「開く」（#fOpen）で別の PDF を開く'
TIMEOUT = 120
from lib import sample, open_pdf


async def run(T):
    pg = await T.page()
    await open_pdf(pg, sample('jp_text.pdf'), 3)
    # 利用者と同じ経路：#fOpen にファイルを入れる（iPad の Safari など showOpenFilePicker がない端末はこの経路）
    await pg.set_input_files('#fOpen', sample('scan.pdf'))
    ok = True
    try:
        await pg.wait_for_function("(S.fileName||'').startsWith('scan')", timeout=20000)
    except Exception:
        ok = False
    T.ok(ok, '開いている間に #fOpen で 2 つ目の PDF が開く',
         '開かない：index.html の #fOpen.onchange が openFiles(e.target.files) の直後に value="" で FileList を空にし、'
         'notebook.js の openFiles の包みが autosave を await してから files を使うため、空のまま開こうとする' if not ok else '')
