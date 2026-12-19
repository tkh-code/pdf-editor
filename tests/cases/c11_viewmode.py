TITLE = '閲覧モード：開いたら書ける状態・閲覧中は道具箱を隠す・解除で戻る・「開いたら閲覧」なし'
TIMEOUT = 120
from lib import sample, open_pdf


async def run(T):
    pg = await T.page()
    await pg.evaluate("localStorage.setItem('pdfedit.nb.view','true');localStorage.setItem('pdfedit.nb.viewDef','true')")
    await pg.reload()
    await open_pdf(pg, sample('multi12.pdf'))
    vis = "(()=>{const b=document.getElementById('tbox');return !!b&&getComputedStyle(b).display!=='none'})()"
    T.ok(await pg.evaluate("!document.getElementById('viewer').classList.contains('nb-viewonly')"), '開いたら閲覧モードではない（前回オンのままでも）')
    T.ok(await pg.evaluate(vis), '書ける状態では道具箱が出ている')
    T.ok(await pg.evaluate("!document.querySelector('[data-viewdef]')"), '「開いたら閲覧」ボタンがない')
    await pg.click('.nb-viewbtn')
    await pg.wait_for_timeout(300)
    T.ok(await pg.evaluate("document.body.classList.contains('nb-view') && !(" + vis + ")"), '閲覧モードで道具箱が隠れる')
    await pg.screenshot(path=T.out + '/c11_view_on.png')
    await pg.click('.nb-viewbtn')
    await pg.wait_for_timeout(300)
    T.ok(await pg.evaluate("!document.body.classList.contains('nb-view') && " + vis), '閲覧を解除すると道具箱が戻る')
    await pg.screenshot(path=T.out + '/c11_view_off.png')
