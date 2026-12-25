// 첫집점검 AI 진단 중계 — Cloudflare Workers AI(무료 한도) · 하루 상한으로 0원 유지
import { CARDS } from "./cards_min.js";
const MODEL = "@cf/mistralai/mistral-small-3.1-24b-instruct"; // Apache-2.0
const DAY_CAP = 150;           // 하루 최대 진단 수(무료 한도 안)
const PER_IP = 40;             // 한 사람(IP) 하루 최대
const MAX_IMG = 900_000;        // dataURL 최대 길이(약 650KB)
const OK_ORIGINS = ["https://veky-7.github.io", "http://localhost:8765", "http://127.0.0.1:8765"];

async function hash(t) { // IP는 그대로 저장하지 않는다
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("cheotjip:" + t));
  return [...new Uint8Array(d)].slice(0, 8).map(b => b.toString(16).padStart(2, "0")).join("");
}
function cors(origin) {
  const o = OK_ORIGINS.includes(origin) ? origin : OK_ORIGINS[0];
  return { "Access-Control-Allow-Origin": o, "Access-Control-Allow-Methods": "POST, OPTIONS",
           "Access-Control-Allow-Headers": "Content-Type", "Vary": "Origin" };
}
function json(obj, status, origin) {
  return new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...cors(origin) } });
}
const SYS = `너는 한국 신축 아파트 입주자 사전점검을 돕는 하자 점검 보조원이다. 사진 한 장을 보고 아래 「하자 카드」 중 가장 맞는 것 하나를 고른다.
법적 판정을 하지 않는다. 보이는 것만 말한다. 확실하지 않으면 확신도를 낮춘다. 사진에 하자가 안 보이면 card를 "none"으로 한다.
하자 카드(id: 이름 — 보이는 모습):
${CARDS.map(c => `${c.id}: ${c.n} — ${c.s}`).join("\n")}
반드시 JSON 한 개만 출력한다(설명·코드블록 금지):
{"card":"<id 또는 none>","confidence":0.0~1.0,"seen":"사진에서 실제로 보이는 것 한 문장(한국어, 존댓말 아님, 40자 안팎)","where":"사진 속 하자 위치(예: 가운데 아래, 왼쪽 위)","alt":"두 번째 후보 id 또는 none"}`;

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    if (req.method === "OPTIONS") return new Response(null, { headers: cors(origin) });
    const url = new URL(req.url);
    if (url.pathname === "/health") return json({ ok: true, model: MODEL }, 200, origin);
    if (req.method !== "POST" || url.pathname !== "/diagnose") return json({ error: "not found" }, 404, origin);
    if (!OK_ORIGINS.includes(origin)) return json({ error: "origin" }, 403, origin);
    let body; try { body = await req.json(); } catch { return json({ error: "json" }, 400, origin); }
    const img = String(body.img || "");
    if (!img.startsWith("data:image/") || img.length > MAX_IMG) return json({ error: "image" }, 400, origin);
    const room = String(body.room || "").slice(0, 20);

    // 하루 상한
    const day = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    // 한 번에 올리고 값을 돌려받는다(동시 요청에도 넘지 않게) · 사람(IP)마다도 하루 상한
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS cnt (day TEXT PRIMARY KEY, n INTEGER)").run();
    const ipKey = day + "|" + await hash(req.headers.get("CF-Connecting-IP") || "?");
    const up = (k) => env.DB.prepare("INSERT INTO cnt (day,n) VALUES (?,1) ON CONFLICT(day) DO UPDATE SET n=n+1 RETURNING n").bind(k).first("n");
    const mine = await up(ipKey);
    if (mine > PER_IP) return json({ error: "cap", message: "오늘 이 기기의 AI 확인 횟수를 다 썼어요. 카드에서 직접 골라 주세요." }, 429, origin);
    const all = await up(day);
    if (all > DAY_CAP) return json({ error: "cap", message: "오늘 AI 진단 한도를 다 썼어요. 카드에서 직접 골라 주세요." }, 429, origin);

    try {
      const out = await env.AI.run(MODEL, {
        messages: [
          { role: "system", content: SYS },
          { role: "user", content: [
            { type: "text", text: `공간: ${room || "모름"}. 이 사진의 하자를 카드에서 골라 JSON으로만 답해.` },
            { type: "image_url", image_url: { url: img } } ] }
        ],
        max_tokens: 300, temperature: 0.1
      });
      const text = typeof out === "string" ? out : (out.response ?? JSON.stringify(out));
      const m = String(text).match(/\{[\s\S]*\}/);
      let r = {}; try { r = JSON.parse(m ? m[0] : "{}"); } catch {}
      const ids = new Set(CARDS.map(c => c.id));
      const card = ids.has(r.card) ? r.card : (r.card === "none" ? "none" : "other");
      const conf = Math.max(0, Math.min(1, Number(r.confidence) || 0));
      return json({ card, confidence: conf, seen: String(r.seen || "").slice(0, 120), where: String(r.where || "").slice(0, 40),
                    alt: ids.has(r.alt) ? r.alt : "none", model: MODEL }, 200, origin);
    } catch (e) {
      return json({ error: "ai", message: String(e).slice(0, 200) }, 502, origin);
    }
  }
};
