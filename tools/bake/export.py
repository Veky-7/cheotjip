"""1단계: interior.js 로 만든 집을 GLB 로 꺼낸다 (python tools/bake/export.py C 작업폴더)"""
import sys, base64, json, threading, http.server, pathlib
from playwright.sync_api import sync_playwright
ROOT = str(pathlib.Path(__file__).resolve().parents[2]); keys, out = sys.argv[1], pathlib.Path(sys.argv[2])
class Q(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def log_message(s, *a): pass
sv = http.server.ThreadingHTTPServer(("127.0.0.1", 8766), Q); threading.Thread(target=sv.serve_forever, daemon=True).start()
JS = """async (k) => {
  const THREE = await import('three'); const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js'); const { mergeVertices } = await import('three/addons/utils/BufferGeometryUtils.js');
  const { PLANS } = await import('./plans.js'); const { buildHouse } = await import('./interior.js');
  const { list, lamps } = buildHouse(PLANS[k]); const s = new THREE.Scene(), mats = {}; let tri = 0;
  list.forEach((p, i) => { const g = mergeVertices(p.geo, 1e-4); tri += g.index.count / 3; const m = new THREE.Mesh(g, mats[p.mat] ??= new THREE.MeshStandardMaterial({ name: p.mat })); m.name = 'p' + i; m.userData = { mat: p.mat, ud: JSON.stringify(p.ud), ceil: p.ceil ? 1 : 0 }; s.add(m); });
  const buf = await new GLTFExporter().parseAsync(s, { binary: true }); let t = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 32768) t += String.fromCharCode(...u.subarray(i, i + 32768));
  return { glb: btoa(t), lamps, wins: PLANS[k].wins, n: list.length, tri };
}"""
with sync_playwright() as p:
    b = p.chromium.launch(); g = b.new_context(service_workers="block").new_page(); g.route("**/app.js", lambda r: r.abort()); g.goto("http://127.0.0.1:8766/index.html")
    for k in keys:
        r = g.evaluate(JS, k); (out / f"{k}_raw.glb").write_bytes(base64.b64decode(r["glb"])); (out / f"{k}.json").write_text(json.dumps({"lamps": r["lamps"], "wins": r["wins"]}), encoding="utf-8")
        print(k, "조각", r["n"], "삼각형", int(r["tri"]))
    b.close()
