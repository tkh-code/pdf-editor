# very goodnote 回帰試験：これ 1 本で全部流す
#   python -X utf8 tests/run_all.py                 … 全部
#   python -X utf8 tests/run_all.py roundtrip perf  … 名前に含む試験だけ
#   python -X utf8 tests/run_all.py --list          … 試験の一覧
# 最後に「合計 N/M」と NG の一覧・原因の見立て・速度を出し（out/result.txt・result.json にも）、NG があれば終了コード 1。
# サーバーは 127.0.0.1:8890 で 1 回だけ起動し（リポジトリをそのまま配信）、ブラウザは headless の Edge（一部 WebKit）。
import asyncio, glob, importlib.util, json, os, socket, subprocess, sys, time, traceback

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import lib  # noqa: E402
import make_samples  # noqa: E402


def cases():
    out = []
    for f in sorted(glob.glob(os.path.join(HERE, 'cases', 'c*.py'))):
        name = os.path.splitext(os.path.basename(f))[0]
        spec = importlib.util.spec_from_file_location('case_' + name, f)
        m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(m)
        out.append((name, m))
    return out


def port_free(p):
    s = socket.socket()
    try:
        s.bind(('127.0.0.1', p))
        return True
    except OSError:
        return False
    finally:
        s.close()


async def main(args):
    from playwright.async_api import async_playwright
    out = os.path.join(HERE, 'out')
    os.makedirs(out, exist_ok=True)
    allc = cases()
    if '--list' in args:
        for n, m in allc:
            print(n, '…', getattr(m, 'TITLE', ''))
        return 0
    sel = [a for a in args if not a.startswith('-')]
    run = [(n, m) for n, m in allc if not sel or any(s in n for s in sel)]
    made = make_samples.ensure()
    if made:
        print('見本 PDF を作成:', ', '.join(made))
    if not port_free(lib.PORT):
        print(f'ポート {lib.PORT} が使用中です。前の試験のサーバーが残っていないか確認してください。')
        return 2
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(lib.PORT), '--bind', '127.0.0.1'], cwd=lib.REPO,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    t_all = time.time()
    try:
        for _ in range(50):
            if not port_free(lib.PORT):
                break
            time.sleep(0.1)
        async with async_playwright() as pw:
            edge = await pw.chromium.launch(channel='msedge', headless=True)
            T = lib.T(pw, edge, out)
            for name, m in run:
                T.case = name
                print(f'\n== {name}：{getattr(m, "TITLE", "")}', flush=True)
                t0 = time.time()
                try:
                    await asyncio.wait_for(m.run(T), timeout=getattr(m, 'TIMEOUT', 300))
                except lib.Skip as e:
                    T.skips.append((name, str(e)))
                    print('  （飛ばす）', e)
                except asyncio.TimeoutError:
                    T.ok(False, f'時間切れ（{getattr(m, "TIMEOUT", 300)} 秒）')
                except Exception as e:
                    T.ok(False, '例外で止まった: ' + type(e).__name__ + ': ' + str(e).splitlines()[0][:200])
                    traceback.print_exc(limit=3)
                finally:
                    await T.close_case()
                print(f'  ({time.time() - t0:.0f} 秒)')
            await edge.close()
            if T._webkit:
                await T._webkit.close()
    finally:
        srv.terminate()
    n = sum(1 for r in T.res if r[1])
    ng = [r for r in T.res if not r[1]]
    L = []
    if T.perfs:
        L.append('速度の目安（合否なし）')
        L += [f'  {k}: {v} {u}' for c, k, v, u in T.perfs]
    if T.skips:
        L.append('飛ばした試験')
        L += [f'  {c}: {r}' for c, r in T.skips]
    if ng:
        L.append('NG の一覧')
        L += [f'  [{c}] {msg}' + ('' if ex in ('', None) else '  ' + lib._short(ex, 200)) for c, _, msg, ex in ng]
        causes = {}
        for c, _, msg, ex in ng:
            k = lib.cause_of(msg, ex) or '（原因未調査）'
            causes[k] = causes.get(k, 0) + 1
        L.append('NG の原因の見立て（件数）')
        L += [f'  {v} 件：{k}' for k, v in causes.items()]
    per = {}
    for c, ok, *_ in T.res:
        a = per.setdefault(c, [0, 0]); a[1] += 1; a[0] += bool(ok)
    L.append('試験ごと')
    L += [f'  {c}: {a[0]}/{a[1]}' for c, a in per.items()]
    L.append(f'合計 {n}/{len(T.res)}（{time.time() - t_all:.0f} 秒）')
    NL = chr(10)
    print(NL + '=' * 60)
    print(NL.join(L))
    open(os.path.join(out, 'result.txt'), 'w', encoding='utf-8').write(time.strftime('%Y-%m-%d %H:%M') + NL + NL.join(L) + NL)
    json.dump({'total': len(T.res), 'ok': n, 'results': [list(r[:3]) + [lib._short(r[3], 500), lib.cause_of(r[2], r[3]) if not r[1] else '']
               for r in T.res], 'perf': T.perfs, 'skips': T.skips}, open(os.path.join(out, 'result.json'), 'w', encoding='utf-8'),
              ensure_ascii=False, indent=1, default=str)
    return 0 if not ng else 1


if __name__ == '__main__':
    sys.exit(asyncio.run(main(sys.argv[1:])))
