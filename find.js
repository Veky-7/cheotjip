// 찍어서 올리면 하자를 찾아 준다 — 사진·동영상 → 선명한 장면 고르기 → 나눠서 확대해 보기 → 같은 하자 합치기
const cv = (w, h) => { const c = document.createElement("canvas"); c.width = Math.round(w); c.height = Math.round(h); return c; };
const jpg = (c, q = 0.86) => new Promise(r => c.toBlob(r, "image/jpeg", q));
const MAX_FRAMES = 30;

// 선명도(이웃 점과의 차이)와 작은 그림 한 장 — 흔들린 장면·겹치는 장면을 거른다
function look(src, w, h) {
  const c = cv(96, 96 * h / w), g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(src, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height).data, n = c.width * c.height, y = new Float32Array(n); for (let i = 0; i < n; i++) y[i] = d[i * 4] * 0.3 + d[i * 4 + 1] * 0.6 + d[i * 4 + 2] * 0.1;
  let s = 0; for (let i = c.width + 1; i < n - c.width - 1; i++) { const l = 4 * y[i] - y[i - 1] - y[i + 1] - y[i - c.width] - y[i + c.width]; s += l * l; }
  return { sharp: s / n, y };
}
const diff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };

async function videoFrames(file, tell, room) {
  const v = document.createElement("video"), u = URL.createObjectURL(file); v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = u;
  const once = (ev, ms) => new Promise((ok, no) => { const t = setTimeout(() => no(new Error("이 동영상을 열 수 없어요")), ms); v.addEventListener(ev, () => { clearTimeout(t); ok(); }, { once: true }); v.addEventListener("error", () => { clearTimeout(t); no(new Error("이 동영상을 열 수 없어요")); }, { once: true }); });
  const c0 = cv(1, 1), c1 = cv(1, 1); let use = c0;      // 그림판 두 장만 번갈아 쓴다(아이폰 메모리)
  try {
    const ready = once("loadeddata", 20000); v.load(); await ready; try { await v.play(); v.pause(); } catch { /* 자동 재생 막힘 — 넘겨 보기는 된다 */ }
    const len = v.duration; if (!isFinite(len) || !len) throw new Error("이 동영상을 열 수 없어요");
    const step = Math.max(1.6, len / Math.min(MAX_FRAMES, room)), out = []; let last = null;
    for (let t = 0; t < len; t += step) {                               // 구간마다 세 번 보고 가장 선명한 장면을 쓴다
      let best = null;
      for (const k of [0.2, 0.5, 0.8]) {
        const at = Math.min(len - 0.05, t + step * k), sk = once("seeked", 8000); v.currentTime = Math.max(0, at); await sk;
        const m = look(v, v.videoWidth, v.videoHeight); if (!best || m.sharp > best.sharp) { const s = Math.min(1, 1920 / Math.max(v.videoWidth, v.videoHeight)), c = use = use === c0 ? c1 : c0; c.width = Math.round(v.videoWidth * s); c.height = Math.round(v.videoHeight * s); c.getContext("2d").drawImage(v, 0, 0, c.width, c.height); best = { ...m, c, at }; }
      }
      tell(`동영상에서 선명한 장면을 고르는 중 · ${Math.min(100, Math.round((t + step) / len * 100))}%`);
      if (last && diff(best.y, last) < 5) continue; last = best.y; out.push({ b: await jpg(best.c, 0.92), at: best.at });
    }
    return out;
  } finally { c0.width = c1.width = 0; v.removeAttribute("src"); v.load(); URL.revokeObjectURL(u); }
}
async function photoFrame(file, loadImg) { const im = await loadImg(file), s = Math.min(1, 2400 / Math.max(im.width, im.height)), c = cv(im.width * s, im.height * s); c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); im.close?.(); const b = await jpg(c, 0.92); c.width = 0; return { b }; }

const cut = async (c, [x, y, w, h]) => { const W = c.width * w, H = c.height * h, s = 1024 / Math.max(W, H), o = cv(W * s, H * s); const g = o.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(c, c.width * x, c.height * y, W, H, 0, 0, o.width, o.height); let u, q = 0.84; do { u = o.toDataURL("image/jpeg", q); q -= 0.14; } while (u.length > 880000 && q > 0.3); o.width = 0; return u; };
const TILES = [[0, 0, 1, 1], [0, 0, .58, .58], [.42, 0, .58, .58], [0, .42, .58, .58], [.42, .42, .58, .58]];

const MAX_ALL = 60;
// files → { found:[{ what, part, card, sure, box(0~1), frame }], left } · left = 연결이 끊기거나 한도가 차서 못 본 것(그대로 다시 넘기면 이어서 본다)
// tell(글, 0~1) 진행 알림 · stop() 이 참이면 그만
export async function findDefects(files, { url, loadImg, tell, stop, left }) {
  let st = left;
  if (!st) {
    const frames = []; let bad = 0, src = 0, over = 0;
    for (const f of files) { src++; if (frames.length >= MAX_ALL) { over++; continue; } try { if (f.type.startsWith("video/") || /\.(mov|mp4|m4v|webm)$/i.test(f.name)) frames.push(...(await videoFrames(f, tell, MAX_ALL - frames.length)).map((x, n) => ({ ...x, src, video: 1, n }))); else frames.push({ ...await photoFrame(f, loadImg), src, n: 0 }); } catch { bad++; } }
    if (!frames.length) throw new Error("사진이나 동영상을 열 수 없어요. 다른 파일로 해 보세요");
    // 두 번째 AI 는 한 번에 약 68뉴런(첫째의 7배) — 동영상은 세 장에 한 번, 사진이 9장을 넘으면 두 장에 한 번만 본다
    st = { frames, bad, over, raw: [], seen: new Array(frames.length).fill(0), jobs: frames.flatMap((f, i) => [...TILES.map(t => ({ i, t, by: "g" })), ...((f.video ? f.n % 3 : frames.length > 9 && i % 2) ? [] : [{ i, t: TILES[0], by: "q" }])]) };
  }
  const { frames, raw, seen, jobs } = st, all = jobs.length, miss = []; let done = 0, cap = "";
  const work = async () => {
    while (jobs.length && !cap && !stop()) {
      const j = jobs.shift(), f = frames[j.i]; let ok = false;
      for (let n = 0; n < 2 && !ok && !cap; n++) {
        try {
          const im = await loadImg(f.b), img = await cut(im, j.t); im.close?.();
          const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ img, by: j.by }), signal: AbortSignal.timeout(45000) }), d = await r.json();
          if (r.status === 429) { cap = d.message; break; } if (!r.ok) throw new Error(d.message);
          for (const x of d.defects) raw.push({ ...x, i: j.i, src: f.src, box: [j.t[0] + x.box[0] * j.t[2], j.t[1] + x.box[1] * j.t[3], j.t[0] + x.box[2] * j.t[2], j.t[1] + x.box[3] * j.t[3]] }); seen[j.i]++; ok = true;
        } catch { if (!n) await new Promise(r => setTimeout(r, 1500)); }
      }
      if (!ok) miss.push(j); done++; tell(`AI가 살펴보는 중 · ${Math.min(frames.length, Math.ceil(done / all * frames.length))}/${frames.length}장 · 하자 후보 ${merge(raw).length}곳`, done / all);
      if (miss.length >= 12 && miss.length === done) break;                 // 전파가 아예 없으면 끝까지 매달리지 않는다
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  jobs.push(...miss);
  return { found: merge(raw).map(d => ({ ...d, frame: frames[d.i].b })), frames: frames.length, looked: seen.filter(n => n > 0).length, left: jobs.length ? st : null, bad: st.bad, over: st.over, cap };
}
// 같은 장면의 겹치는 자리, 한 동영상에서 이어진 장면의 같은 종류는 하나로(따로 올린 사진끼리는 합치지 않는다)
function merge(raw) {
  const out = [], mid = b => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], size = b => (b[2] - b[0]) * (b[3] - b[1]);
  for (const d of [...raw].sort((a, b) => b.sure - a.sure || size(a.box) - size(b.box))) {
    const same = out.find(o => { const [x, y] = mid(d.box), [X, Y] = mid(o.box), near = Math.hypot(x - X, y - Y), ix = Math.min(d.box[2], o.box[2]) - Math.max(d.box[0], o.box[0]), iy = Math.min(d.box[3], o.box[3]) - Math.max(d.box[1], o.box[1]);
      return o.i === d.i ? near < 0.14 || (ix > 0 && iy > 0 && ix * iy > 0.35 * Math.min(size(d.box), size(o.box))) : o.src === d.src && Math.abs(o.i - d.i) <= 6 && o.card === d.card && d.card !== "other"; });
    if (same) same.votes++; else out.push({ ...d, votes: 1 });
  }
  return out;
}
export async function cropOf(d, loadImg) { const c = await loadImg(d.frame), [a, b, e, f] = d.box, w = Math.max(e - a, .22) * 1.5, h = Math.max(f - b, .22) * 1.5, W = Math.min(1, w), H = Math.min(1, h), x = Math.min(1 - W, Math.max(0, (a + e) / 2 - W / 2)), y = Math.min(1 - H, Math.max(0, (b + f) / 2 - H / 2));
  const o = cv(c.width * W, c.height * H); o.getContext("2d").drawImage(c, c.width * x, c.height * y, c.width * W, c.height * H, 0, 0, o.width, o.height);
  c.close?.(); const near = await jpg(o); o.width = 0;
  return { near, far: d.frame, nearBox: [(a - x) / W, (b - y) / H, (e - x) / W, (f - y) / H].map(v => Math.max(0, Math.min(1, v))) }; }
