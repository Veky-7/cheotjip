// 첫집점검 AI — 사진 한 칸을 받아 「하자를 스스로 찾아」 돌려준다. Cloudflare Workers AI 무료 한도(하루 1만 뉴런) 안에서만 돈다
// 12/26 모델 교체: 옛 mistral-small 은 멀쩡한 방 8장에도 전부 「하자 있음」이라고 했다(실제 점검 영상 19장 시험) → gemma-4 + qwen3.8
import { CARDS } from "./cards_min.js";
const MODELS = { g: ["@cf/google/gemma-4-26b-a4b-it", 9], q: ["@cf/qwen/qwen3.8-27b", 42] };   // [모델, 한 번에 드는 뉴런(넉넉히)]
const DAY_CAP = 9000, PER_IP = 8000, MAX_IMG = 900_000;                                         // 뉴런 단위 · 넘으면 멈춘다(0원 유지)
const OK_ORIGINS = ["https://veky-7.github.io", "http://localhost:8765", "http://127.0.0.1:8765"];
const IDS = new Set(CARDS.map(c => c.id));

const SYS = `You are a very experienced Korean new-apartment pre-handover inspector (사전점검). Look at the photo slowly, area by area: skirting-to-floor line, wall corners, wallpaper seams, tile faces and grout, door/window frames, ceiling line, light fixtures, silicone, cabinet gaps, glass.
List every REAL visible workmanship defect: gap, chip, peeled film, scratch, dent, crack, stain, lifted or wrinkled wallpaper, missing silicone, misaligned part, missing part.
NOT defects: shadows, sunlight, reflections, motion blur, normal joints between panels or floor boards, inspection stickers and arrows themselves, protective film, tools, people, furniture, water drops, doors or drawers left open, wall tiles laid with even open joints, parts fitted at move-in (toilet seat, bug screen), text or logos printed on the picture.
If a sticker or arrow points somewhere, look closely at that place.
If nothing is clearly wrong return an empty list. Do not guess.
For "card" choose the best matching id from this list, or "other":
${CARDS.map(c => `${c.id}: ${c.n}`).join("\n")}
Return ONLY JSON: {"defects":[{"what":"한국어로 짧게(무엇이 어떻게)","part":"부위","card":"id","box":[x1,y1,x2,y2],"sure":0-100}]} with box in 0-1000 image coordinates.`;

async function hash(t) { // IP는 그대로 저장하지 않는다
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("cheotjip:" + t));
  return [...new Uint8Array(d)].slice(0, 8).map(b => b.toString(16).padStart(2, "0")).join("");
}
function cors(origin) {
  return { "Access-Control-Allow-Origin": OK_ORIGINS.includes(origin) ? origin : OK_ORIGINS[0], "Access-Control-Allow-Methods": "POST, OPTIONS",
           "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400", "Vary": "Origin" };
}
const json = (obj, status, origin) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...cors(origin) } });

function parse(out, kind) {
  let x = out?.response ?? out?.choices?.[0]?.message?.content ?? out;
  if (typeof x === "string") { const m = x.match(/[\[{][\s\S]*[\]}]/); try { x = JSON.parse(m ? m[0] : "{}"); } catch { x = {}; } }
  const list = Array.isArray(x) ? x : Array.isArray(x?.defects) ? x.defects : [];
  return list.slice(0, 6).map(d => {
    let b = Array.isArray(d.box) && d.box.length === 4 ? d.box.map(v => Math.max(0, Math.min(1, Number(v) / 1000 || 0))) : [0, 0, 1, 1];
    if (kind === "g") b = [b[1], b[0], b[3], b[2]];                       // gemma 는 [위, 왼쪽, 아래, 오른쪽] 순서로 답한다
    b = [Math.min(b[0], b[2]), Math.min(b[1], b[3]), Math.max(b[0], b[2]), Math.max(b[1], b[3])];
    return { what: String(d.what || "").slice(0, 60), part: String(d.part || "").slice(0, 20), card: IDS.has(d.card) ? d.card : "other", box: b.map(v => +v.toFixed(3)), sure: Math.max(0, Math.min(100, Math.round(Number(d.sure) || 0))) };
  }).filter(d => d.what && d.sure >= 60);
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "", url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { headers: cors(origin) });
    if (url.pathname === "/health") return json({ ok: true, v: 2, models: Object.values(MODELS).map(m => m[0]) }, 200, origin);
    if (req.method !== "POST" || !["/find", "/diagnose"].includes(url.pathname)) return json({ error: "not found" }, 404, origin);
    if (!OK_ORIGINS.includes(origin)) return json({ error: "origin" }, 403, origin);
    let body; try { body = await req.json(); } catch { return json({ error: "json" }, 400, origin); }
    const img = String(body.img || ""), kind = body.by === "q" ? "q" : "g", [model, cost] = MODELS[kind];
    if (!img.startsWith("data:image/") || img.length > MAX_IMG) return json({ error: "image" }, 400, origin);

    // 하루 상한 — 한 번에 올리고 값을 돌려받는다(동시에 와도 넘지 않게)
    const day = "u" + new Date().toISOString().slice(0, 10);              // 무료 한도가 세계 표준시 0시(한국 아침 9시)에 다시 찬다
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS cnt (day TEXT PRIMARY KEY, n INTEGER)").run();
    const up = (k, v = cost) => env.DB.prepare("INSERT INTO cnt (day,n) VALUES (?1,?2) ON CONFLICT(day) DO UPDATE SET n=n+?2 RETURNING n").bind(k, v).first("n");
    const full = { error: "cap", message: "오늘 무료 AI 확인량을 다 썼어요. 아침 9시에 다시 채워져요." };
    const ip = day + "|" + await hash(req.headers.get("CF-Connecting-IP") || "?");
    if (await up(ip) > PER_IP || await up(day) > DAY_CAP) return json(full, 429, origin);

    try {
      const out = await env.AI.run(model, { max_tokens: 1200, temperature: 0.1, chat_template_kwargs: { enable_thinking: false },
        messages: [{ role: "system", content: SYS }, { role: "user", content: [{ type: "text", text: "이 사진에서 하자를 찾아줘. JSON만." }, { type: "image_url", image_url: { url: img } }] }] });
      const real = Number(out?.usage?.neurons); if (real > 0) await Promise.all([up(ip, Math.round(real - cost)), up(day, Math.round(real - cost))]).catch(() => {});      // 실제로 쓴 만큼으로 고쳐 센다
      const defects = parse(out, kind);
      if (url.pathname === "/find") return json({ defects, usage: out?.usage }, 200, origin);
      const d = defects.sort((a, b) => b.sure - a.sure)[0];               // 옛 화면이 열려 있는 폰을 위해
      return json(d ? { card: d.card, confidence: d.sure / 100, seen: d.what, where: "", alt: "none" } : { card: "none", confidence: 0, seen: "", where: "", alt: "none" }, 200, origin);
    } catch (e) {
      await Promise.all([up(ip, -cost), up(day, -cost)]).catch(() => {});      // 못 본 것은 한도에서 도로 뺀다
      const t = String(e); return /limit|quota|neuron|429/i.test(t) ? json(full, 429, origin) : json({ error: "ai", message: t.slice(0, 200) }, 502, origin);
    }
  }
};
