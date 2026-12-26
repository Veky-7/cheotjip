// 첫집점검 오프라인 — 지하·현장에서 통신이 끊겨도 열리게
const V = "cheotjip-v12";
const FILES = ["./", "index.html", "style.css", "app.js", "house.js", "interior.js", "plans.js", "find.js", "db.js", "cards.js", "checklist.js", "guide.js", "manifest.webmanifest", "assets/icon.svg", "assets/icon-180.png", "assets/tex/oak_floor.jpg", "assets/tex/bath_wall.jpg", "assets/tex/bath_floor.jpg", "assets/tex/entry_floor.jpg", "assets/tex/laminate_floor_02_nor_gl_1k.jpg", "assets/tex/white_plaster_02_nor_gl_1k.jpg"];
// 빛을 구운 집(타입마다 약 3MB) — 못 받아도 설치는 끝나고, 앱은 그 자리에서 집을 만들어 보여 준다
const BAKE = ["C", "B"].flatMap(k => [`assets/bake/${k}.glb`, `assets/bake/${k}.jpg`, ...Array.from({ length: k === "C" ? 14 : 16 }, (_, i) => `assets/rooms/${k}_${i}.jpg`)]);
const CDN = ["https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js", "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/controls/OrbitControls.js", "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/loaders/GLTFLoader.js", "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/utils/BufferGeometryUtils.js", "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/renderers/CSS2DRenderer.js", "https://cdn.jsdelivr.net/gh/sun-typeface/SUIT@2/fonts/variable/woff2/SUIT-Variable.css", "https://cdn.jsdelivr.net/gh/sun-typeface/SUIT@2/fonts/variable/woff2/SUIT-Variable.woff2"];
self.addEventListener("install", e => e.waitUntil(caches.open(V).then(c => Promise.all([c.addAll(FILES), ...[...BAKE, ...CDN].map(u => c.add(u).catch(() => {}))])).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.hostname.endsWith("workers.dev")) return;      // AI 확인은 담지 않는다
  const appFile = u.origin === location.origin;
  e.respondWith((async () => {
    const c = await caches.open(V);
    if (appFile) { try { const old = await c.match(e.request), r = await fetch(e.request, old ? { signal: AbortSignal.timeout(5000) } : {}); if (r.ok) c.put(e.request, r.clone()); return r; } catch { return (await c.match(e.request)) || (await c.match("index.html")); } }
    const hit = await c.match(e.request); if (hit) return hit;
    const r = await fetch(e.request); if (r.ok && (u.hostname === "cdn.jsdelivr.net")) c.put(e.request, r.clone()); return r;
  })());
});
