"""방 카드 사진: 앱의 3D 방 안 화면을 그대로 찍는다 → assets/rooms/<타입>_<번호>.jpg · python tools/shots.py CB (평면·재질을 바꾸면 다시)"""
import sys, io, http.server, threading, pathlib
from PIL import Image, ImageEnhance
from playwright.sync_api import sync_playwright
R = pathlib.Path(__file__).resolve().parents[1]; O = R / "assets/rooms"; O.mkdir(exist_ok=True)
class Q(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *a, **k): super().__init__(*a, directory=str(R), **k)
    def log_message(s, *a): pass
def grade(im):      # 뿌연 흰 방을 부동산 사진처럼: 밝은 곳은 두고 중간 어둠을 눌러 깊이를 낸다
    im = im.point([round(255 * ((v / 255) ** 1.55 * .97 + .01)) for v in range(256)] * 3); im = ImageEnhance.Contrast(im).enhance(1.12); return ImageEnhance.Color(im).enhance(1.25)
sv = http.server.ThreadingHTTPServer(("127.0.0.1", 8767), Q); threading.Thread(target=sv.serve_forever, daemon=True).start()
JS = """async () => { const { House, PLAN } = await import('./house.js'); document.body.innerHTML = '<div id="h" style="position:fixed;inset:0"></div><style>.roomtag{display:none!important}</style>'; const h = window.H = new House(document.querySelector('#h'), () => {}); await h.ready; await h.warm; return [...new Set(PLAN.map(p => p[0]))]; }"""
with sync_playwright() as p:
    b = p.chromium.launch(channel="chromium", args=["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"]); c = b.new_context(viewport={"width": 720, "height": 600}, device_scale_factor=2, service_workers="block")
    for k in sys.argv[1]:
        g = c.new_page(); g.route("**/app.js", lambda r: r.abort()); g.goto("http://127.0.0.1:8767/"); g.evaluate("k => localStorage.setItem('cheotjip.plan', k)", k); g.reload(); names = g.evaluate(JS)
        for i, n in enumerate(names):
            g.evaluate("n => { H.roomView(n); const [a, b] = H._big(n); H._fov(a * b < 3 ? 104 : a * b < 7 ? 92 : 78); }", n); g.wait_for_timeout(1300); im = Image.open(io.BytesIO(g.screenshot())).convert("RGB").resize((720, 600), Image.LANCZOS); im = grade(im); im.save(O / f"{k}_{i}.jpg", quality=80, optimize=True, progressive=True)
        print(k, names); g.close()
    b.close()
