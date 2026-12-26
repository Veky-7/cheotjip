// 첫집점검 — 화면·기록·AI
import { House, PLAN } from "./house.js";
import { PLANS, PLAN_ORDER, PLAN_KEY, setPlan } from "./plans.js";
import { findDefects, cropOf } from "./find.js";
import { DB, persist, usage } from "./db.js";

const AI_URL = "https://cheotjip-ai.ys-jung86.workers.dev/find";
const CARDS = window.CARDS, CARD = Object.fromEntries(CARDS.map(c => [c.id, c]));
const NAMES = [...new Set(PLAN.map(p => p[0]))], ORDER = ["거실", "주방", "안방", "침실2", "침실3", "알파룸", "베타룸", "드레스룸", "부부욕실", "가족욕실", "현관", "복도", "팬트리", "현관창고", "다용도실", "발코니·실외기실"];
const ROOMS = ORDER.filter(r => NAMES.includes(r));
const $ = (s) => document.querySelector(s);
const short = r => r === "발코니·실외기실" ? "발코니" : r, shotOf = r => `assets/rooms/${PLAN_KEY}_${NAMES.indexOf(r)}.jpg`;      // 방 사진 = 우리 집 3D 에서 찍은 것(tools/shots.py)
let items = [], who = "A", house, cur = null, photoUrls = [], listUrls = [], filter = "전체", home = {}, checks = {};
const STATUS_OK = ["미접수", "접수완료", "처리중", "처리완료", "오접수"];
// 3D를 못 그리는 폰: 방 목록으로 대신 고른다
function no3d() {
  $("#stage").innerHTML = `<div class="no3d"><p>이 폰에서는 3D를 그릴 수 없어요. 방을 골라 기록하세요.</p>${ROOMS.map(r => `<button data-r="${esc(r)}">${esc(r)}</button>`).join("")}</div>`;
  $("#stage").onclick = e => { const r = e.target.dataset.r; if (r) onPick({ room: r, surf: "", part: "", where: "", pos: null }); };
  house = { setPins() {}, resize() {}, dollView() {}, roomView() {}, dollSnapshot: () => "" };
}

function toast(t) { const el = $("#toast"); el.textContent = t; el.classList.add("on"); clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.remove("on"), 2200); }
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function nextNo() {
  const n = items.filter(i => i.no.startsWith(who + "-")).map(i => parseInt(i.no.split("-")[1]) || 0);
  return `${who}-${String((n.length ? Math.max(...n) : 0) + 1).padStart(2, "0")}`;
}

// ── 사진: 폰에서 줄이고 위치정보(GPS 등)를 지운 사본만 저장 · 촬영 시각은 기록에 남김
async function loadImg(file) {
  try { return await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch { // 일부 아이폰·HEIC: <img> 로 다시
    const u = URL.createObjectURL(file);
    try { const im = new Image(); im.src = u; await im.decode(); return im; } finally { setTimeout(() => URL.revokeObjectURL(u), 1000); }
  }
}
async function shrink(file, max = 1600, q = 0.85) {
  const bmp = await loadImg(file);
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas"); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise(r => c.toBlob(r, "image/jpeg", q));
}
// ── 사진 위 표시: 원본은 그대로 두고 표시(0~1 비율 좌표)만 따로 저장 → 보여 줄 때 겹쳐 그린다
function drawMarks(g, w, h, marks) {
  const lw = Math.max(w, h) * 0.008; g.lineCap = g.lineJoin = "round";
  for (const [t, x1, y1, x2, y2] of marks) {
    const a = x1 * w, b = y1 * h, c = x2 * w, d = y2 * h;
    for (const [col, k] of [["#ffffff", 2], ["#e5484d", 1]]) {              // 흰 테두리 → 빨강: 어두운 사진에서도 보이게
      g.strokeStyle = col; g.lineWidth = lw * k; g.beginPath();
      if (t === "o") g.ellipse((a + c) / 2, (b + d) / 2, Math.abs(c - a) / 2, Math.abs(d - b) / 2, 0, 0, 7);
      else { const an = Math.atan2(d - b, c - a), n = Math.min(Math.hypot(c - a, d - b) * 0.45, lw * 6);
        g.moveTo(a, b); g.lineTo(c, d); g.moveTo(c - n * Math.cos(an - 0.5), d - n * Math.sin(an - 0.5)); g.lineTo(c, d); g.lineTo(c - n * Math.cos(an + 0.5), d - n * Math.sin(an + 0.5)); }
      g.stroke();
    }
  }
}
async function marked(blob, marks) {
  if (!blob || !marks?.length) return blob;
  try {
    const im = await loadImg(blob), c = document.createElement("canvas"); c.width = im.width; c.height = im.height;
    const g = c.getContext("2d"); g.drawImage(im, 0, 0); drawMarks(g, c.width, c.height, marks);
    return await new Promise(r => c.toBlob(b => r(b || blob), "image/jpeg", 0.88));
  } catch { return blob; }
}
// 기록의 사진 한 장(표시 포함)
async function photoOf(it, slot) { const k = it.photos?.[slot]; return k ? marked(await DB.photo(k), it.marks?.[slot]) : null; }
async function openMark(slot) {
  const it = cur, key = it.photos[slot], blob = it._newPhotos[key] || await DB.photo(key); if (!blob) return;
  let im; try { im = await loadImg(blob); } catch { return toast("이 사진을 열 수 없어요"); }
  const c = $("#mk-c"), g = c.getContext("2d"); c.width = im.width; c.height = im.height;
  let marks = [...(it.marks?.[slot] || [])], tool = "o", from = null, live = null;
  const draw = () => { g.drawImage(im, 0, 0, c.width, c.height); drawMarks(g, c.width, c.height, live ? [...marks, live] : marks); };
  const at = e => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height].map(v => +Math.min(1, Math.max(0, v)).toFixed(4)); };
  const seg = () => [...$("#mkSeg").children].forEach(b => b.classList.toggle("on", b.dataset.t === tool));
  c.onpointerdown = e => { c.setPointerCapture(e.pointerId); from = at(e); };
  c.onpointermove = e => { if (from) { live = [tool, ...from, ...at(e)]; draw(); } };
  c.onpointercancel = () => { from = live = null; draw(); };
  c.onpointerup = e => {
    if (!from) return; const [x, y] = from, [u, v] = at(e), q = c.width / c.height;
    if (Math.hypot(u - x, v - y) < 0.03) { const r = 0.09; marks.push(tool === "o" ? ["o", x - r, y - r * q, x + r, y + r * q] : ["a", Math.min(1, x + 0.2), Math.max(0, y - 0.2 * q), x, y]); }   // 톡: 기본 크기
    else marks.push([tool, x, y, u, v]);
    from = live = null; draw();
  };
  $("#mkSeg").onclick = e => { if (e.target.dataset.t) { tool = e.target.dataset.t; seg(); } };
  $("#mk-undo").onclick = () => { marks.pop(); draw(); };
  $("#mk-cancel").onclick = () => { $("#mk").hidden = true; };
  $("#mk-ok").onclick = async () => {
    it.marks = { ...it.marks, [slot]: marks.slice(0, 20) }; $("#mk").hidden = true;
    if (cur === it) { await setThumb(document.querySelector(`.ph[data-k="${slot}"]`), blob); drawRe(); }
  };
  seg(); draw(); $("#mk").hidden = false;
}

// ── 시작
async function boot() {
  if (/KAKAOTALK|NAVER|Instagram|FBAN|FBAV|Line\//i.test(navigator.userAgent)) toast("카톡·네이버 안에서 열면 기록이 지워질 수 있어요. 사파리·크롬으로 열어 주세요");
  // 3D를 그리는 동안 눌러도 방이 제대로 잡히게, 목록·버튼을 먼저 채운다
  $("#rooms").innerHTML = ROOMS.map(r => `<button data-r="${r}"><img src="${shotOf(r)}" alt="" loading="lazy"><b>${short(r)}</b><i></i></button>`).join("");
  $("#f-room").innerHTML = ROOMS.map(r => `<option>${r}</option>`).join("");
  $("#cardGrid").innerHTML = CARDS.map(c => `<button data-c="${c.id}">${c.이름}</button>`).join("");
  bind();
  who = (await DB.meta("who")) || "A"; [...$("#whoSeg").children].forEach(x => x.classList.toggle("on", x.dataset.w === who));
  items = (await DB.all()) || [];
  persist().then(async ok => { if (ok === false && !(await DB.meta("persistWarned"))) { await DB.setMeta("persistWarned", 1); setTimeout(() => toast("기록은 이 폰에만 있어요 — 설정에서 백업 파일을 가끔 받아 두세요"), 1500); } });
  try {
    if (!document.createElement("canvas").getContext("webgl2") && !document.createElement("canvas").getContext("webgl")) throw new Error("webgl");
    house = new House($("#stage"), onPick, onMode);
    house.renderer.domElement.addEventListener("webglcontextlost", (e) => { e.preventDefault(); no3d(); });
  } catch { no3d(); }
  house.setPins(pinsHere());
  home = (await DB.meta("home")) || {}; await fromLink(); checks = (await DB.meta("checks")) || {};
  for (const k of ["apt", "unit", "date", "with"]) { const el = $("#h-" + k); if (el) { el.value = home[k] || ""; el.onchange = async () => { home[k] = el.value.trim(); await DB.setMeta("home", home); drawUnit(); }; } }
  const pp = $("#planPick"); pp.innerHTML = PLAN_ORDER.map(k => `<option value="${k}"${k === PLAN_KEY ? " selected" : ""}>84㎡ ${k}</option>`).join("");
  pp.onchange = () => { setPlan(pp.value); location.reload(); };
  $("#tempnote").textContent = `${PLANS[PLAN_KEY].label} · 치수는 추정값`;
  drawUnit(); refresh(); pad(); addEventListener("resize", pad);
  Promise.race([house.ready, new Promise(r => setTimeout(r, 6000))]).finally(() => { $("#splash").classList.add("off"); setTimeout(() => $("#splash").remove(), 700); });
}
// 동·호는 이 폰에만 있다. 주소 끝 #home=동-호-타입 으로 열면 한 번 채워 넣고 주소에서 지운다(# 뒤는 서버로 가지 않는다)
async function fromLink() {
  const m = location.hash.match(/^#home=(\d{1,4})-(\d{1,4})(?:-([A-Z]))?(?:-([AB]))?$/); if (!m) return; history.replaceState(null, "", location.pathname);
  home.unit = `${m[1]}동 ${m[2]}호`; await DB.setMeta("home", home); if (m[4]) { who = m[4]; await DB.setMeta("who", who); [...$("#whoSeg").children].forEach(x => x.classList.toggle("on", x.dataset.w === who)); } if (m[3] && PLAN_ORDER.includes(m[3]) && m[3] !== PLAN_KEY) { setPlan(m[3]); location.reload(); }
}
function drawUnit() { $("#unitName").textContent = home.unit || "우리 집 동·호 넣기"; $("#h-unit").value = home.unit || ""; }
function pad() { house.pad?.($("#hero").offsetHeight + 16, $(".dock").offsetHeight); }

function bind() {
  $("#setBtn").onclick = () => show("set");
  $("#unitBtn").onclick = () => { const m = (home.unit || "").match(/\d+/g) || []; $("#un-d").value = m[0] || ""; $("#un-h").value = m[1] || ""; $("#un").hidden = false; };
  $("#un-close").onclick = () => { $("#un").hidden = true; };
  $("#un-ok").onclick = async () => { const d = $("#un-d").value.replace(/\D/g, ""), h = $("#un-h").value.replace(/\D/g, ""); home.unit = [d && d + "동", h && h + "호"].filter(Boolean).join(" "); await DB.setMeta("home", home); drawUnit(); $("#un").hidden = true; };
  document.querySelectorAll(".tabs [data-v]").forEach(b => b.onclick = () => show(b.dataset.v));
  $("#findBtn").onclick = openFind; $("#fd-close").onclick = () => { $("#fd").hidden = true; if (fdBusy) toast("계속 찾고 있어요 — 다 되면 알려 드릴게요"); };
  $("#fd-file").onchange = e => { const f = [...e.target.files]; e.target.value = ""; if (f.length) runFind(f); };
  $("#fd-rooms").onclick = e => { if (e.target.dataset.r) { fdRoom = e.target.dataset.r; drawFdRooms(); } };
  $("#fd-next").onclick = nextRoom;
  $("#fd-guide").onchange = async e => { const k = e.target.dataset.k; if (!k) return; checks[k] = e.target.checked; await DB.setMeta("checks", checks); e.target.closest(".ckrow").classList.toggle("done", e.target.checked); };
  $("#fd-more").onclick = () => { if (!fdLeft) return; fdRoom = fdLeft.room; drawFdRooms(); runFind([], fdLeft); };
  $("#fd-list").onclick = e => { const b = e.target.closest("[data-i]"); if (b) keepFound(+b.dataset.i, b.dataset.ok === "1"); };
  $("#fd-all").onclick = async () => { for (let i = 0; i < fdFound.length; i++) if (!fdFound[i].done) await keepFound(i, true, true); toast("모두 저장했어요 — 하자 목록에서 볼 수 있어요"); };
  $("#rooms").onclick = e => { const r = e.target.closest("[data-r]")?.dataset.r; if (r) house.roomView(r); };
  $("#back").onclick = () => house.dollView();
  $("#zin").onclick = () => house.zoom(1.25); $("#zout").onclick = () => house.zoom(0.8);
  $("#spotNo").onclick = clearSpot; $("#spotOk").onclick = () => { const p = spot; clearSpot(); if (p) newItem(p); };
  const setWho = async (w) => { who = w; await DB.setMeta("who", w); [...$("#whoSeg").children].forEach(x => x.classList.toggle("on", x.dataset.w === w)); };
  $("#whoSeg").onclick = e => e.target.dataset.w && setWho(e.target.dataset.w);
  
  $("#sh-close").onclick = () => { const v = id => $(id).value.trim(); if (cur && (!cur._isNew || cur.card || v("#f-memo") || v("#f-measure") || Object.keys(cur.photos).length)) save(); else closeSheet(); }; $("#sh-save").onclick = save; $("#sh-del").onclick = del;
  $("#ai").onclick = runAI;
  $("#cardGrid").onclick = e => { const c = e.target.dataset.c; if (c) { cur.card = c; cur.ai = cur.ai && cur.ai.card === c ? cur.ai : null; drawCard(); e.target.closest("details").open = false; } };
  document.querySelectorAll(".ph").forEach(ph => {
    ph.querySelector("input").onchange = async (e) => {
      const f = e.target.files[0], it0 = cur; if (!f || !it0) return;
      let blob; try { blob = await shrink(f); } catch { e.target.value = ""; return toast("이 사진을 열 수 없어요. 카메라 설정을 「호환성 우선(JPG)」으로 바꾸거나 다시 찍어 주세요"); }
      const key = `${it0.id}_${ph.dataset.k}`;
      it0._newPhotos[key] = blob; it0.photos[ph.dataset.k] = key; it0.shot = it0.shot || {}; it0.shot[ph.dataset.k] = f.lastModified || Date.now();
      if (it0.marks) delete it0.marks[ph.dataset.k];                       // 새 사진이면 옛 표시는 버린다
      if (cur === it0) { setThumb(ph, blob); drawRe(); } e.target.value = ""; await stash(it0);
    };
  });
  $("#f-status").onchange = () => { cur.status = $("#f-status").value; if (cur.status === "미접수" || cur.status === "오접수") delete cur.re; drawRe(); };
  $("#reSeg").onclick = e => { const r = e.target.dataset.r; if (!r) return; cur.re = r; cur.reAt = Date.now(); cur.status = $("#f-status").value = r === "고쳐짐" ? "처리완료" : "처리중"; drawRe(); drawCard(); };
  $("#zip").onclick = makeZip;
  $("#filter").onclick = e => { if (e.target.dataset.f) { filter = e.target.dataset.f; drawList(); } };
  $("#list").onclick = e => { const id = e.target.closest("[data-id]")?.dataset.id; if (id) openSheet(items.find(i => i.id === id)); };
  $("#toXi").onclick = openXi; $("#xi-close").onclick = () => $("#xi").hidden = true;
  $("#print").onclick = () => window.print();
  $("#bk").onclick = backup; $("#imp").onchange = importFile; $("#ics").onclick = makeIcs;
  $("#wipe").onclick = async () => {
    if (!confirm("이 폰의 모든 하자 기록과 사진을 지울까요? 지우기 전에 백업 파일을 먼저 받아요.")) return;
    if (items.length) await backup();
    if (prompt("정말 지우려면 「지우기」라고 적어 주세요") !== "지우기") return toast("지우지 않았어요");
    await DB.clear(); items = []; refresh(); toast("지웠어요");
  };
  $("#checkBtn").onclick = openCheck; $("#ck-close").onclick = () => $("#ck").hidden = true;
}

function show(v) {
  document.querySelectorAll(".view").forEach(x => x.classList.toggle("on", x.id === "v-" + v));
  document.querySelectorAll(".tabs button").forEach(b => b.classList.toggle("on", b.dataset.v === v));
  document.body.dataset.view = v; $("#setBtn").classList.toggle("on", v === "set");
  if (v === "house") house.resize();
  if (v === "report") drawReport();
  if (v === "set") usage().then(u => { if (u) $("#usage").textContent = `저장 사용량 ${(u.usage / 1048576).toFixed(1)}MB`; });
}

function refresh() { $("#cnt").textContent = pinsHere().length || ""; house.setPins(pinsHere()); drawList(); drawHero(); }
// 첫 화면 머리글 = 지금 상태 한 줄 · 방 사진에는 그 방 하자 수
function drawHero() {
  const items = pinsHere(), n = items.length, wait = items.filter(i => i.status === "미접수").length, done = items.filter(i => i.status === "처리완료").length;
  $("#heroT").textContent = !n ? "입주 전, 꼼꼼히 살펴볼까요" : wait ? `접수할 하자 ${wait}건` : done === n ? "모두 고쳐졌어요" : `처리 기다리는 하자 ${n - done}건`;
  $("#heroS").textContent = n ? `기록 ${n}건 · 처리완료 ${done}건` : "방을 누르면 안으로 들어가요";
  for (const b of $("#rooms").children) b.querySelector("i").textContent = items.filter(i => i.room === b.dataset.r && i.status !== "처리완료").length || "";
}
// 핀은 지금 고른 평면에서 찍은 것만(타입을 바꾸면 위치가 달라진다)
const pinsHere = () => items.filter(i => !i.plan || i.plan === PLAN_KEY);

const NOSAVE = "저장하지 못했어요. 폰 저장 공간을 확인하고 다시 눌러 주세요";

// ── 찍어서 올리면 AI 가 하자를 찾는다
let fdRoom = "거실", fdFound = [], fdRun = 0, fdLeft = null, fdBusy = false;
const DONE = r => "방|" + r, ROUTE = window.ROUTE.filter(r => ROOMS.includes(r));
// 이 방에서 가까이 찍을 곳 · 하자가 아닌 것 · 다음 방
function drawGuide() {
  const left = ROUTE.filter(r => !checks[DONE(r)]), next = ROUTE.slice(ROUTE.indexOf(fdRoom) + 1).concat(ROUTE).find(r => !checks[DONE(r)] && r !== fdRoom);
  $("#fd-guide").innerHTML = `<h4>${esc(short(fdRoom))}에서 가까이 찍을 곳</h4>` + window.SHOTS(fdRoom).map(([n, h], j) => { const k = `촬영|${fdRoom}|${j}`; return `<div class="ckrow ${checks[k] ? "done" : ""}"><label><input type="checkbox" data-k="${esc(k)}" ${checks[k] ? "checked" : ""}><span><b>${esc(n)}</b><small>${esc(h)}</small></span></label></div>`; }).join("")
    + `<details class="more"><summary>이건 하자가 아니에요</summary>${window.NOT_DEFECT.map(([q, a]) => `<div class="nd"><b>${esc(q)}</b><small>${esc(a)}</small></div>`).join("")}<p class="fine">헷갈리면 적어 두세요. 하자인지는 시공사가 와서 확인해요.</p></details>`;
  $("#fd-next").hidden = fdBusy; $("#fd-next").textContent = next ? `${short(fdRoom)} 끝 · 다음은 ${short(next)}` : left.length ? `${short(fdRoom)} 끝` : "모든 방을 다 봤어요"; $("#fd-next").dataset.r = next || "";
}
async function nextRoom() {
  if (fdFound.some(d => !d.done)) return toast("찾은 하자 후보를 먼저 골라 주세요");
  if (Object.keys(checks).some(k => checks[k] && k.startsWith(`촬영|${fdRoom}|`))) { checks[DONE(fdRoom)] = true; await DB.setMeta("checks", checks); }      // 찍거나 확인한 방만 ✓
  else toast(`${short(fdRoom)}은 아직 안 봤어요. 나중에 다시 들르세요`);
  const r = $("#fd-next").dataset.r; if (r) fdRoom = r;
  fdFound = []; fdLeft = null; $("#fd-list").innerHTML = ""; $("#fd-more").hidden = $("#fd-all").hidden = true; $("#fd-shot").hidden = false; $("#fd-word").textContent = "사진·동영상 찍기 또는 올리기";
  $("#fd-msg").innerHTML = `<b>${esc(short(fdRoom))} 차례예요</b><p class="muted">아래 자리를 한 뼘에서 두 뼘 거리로 가까이 찍으세요. ${ROUTE.filter(x => checks[DONE(x)]).length}/${ROUTE.length}곳을 봤어요.</p>`; drawFdRooms(); $("#fd .sheet-body").scrollTop = 0;
}
function drawFdRooms() { drawGuide(); $("#fd-rooms").innerHTML = ROOMS.map(r => `<button data-r="${r}" class="${r === fdRoom ? "on" : ""}">${checks[DONE(r)] ? "✓ " : ""}${short(r)}</button>`).join(""); $("#fd-shot").src = shotOf(fdRoom); $("#fd-rooms .on")?.scrollIntoView({ block: "nearest", inline: "center" }); }
function openFind() { if (house._room) fdRoom = house._room; $("#fd").hidden = false; $("#fd-shot").hidden = !!$("#fd-list").children.length || $("#fd-pick").hidden; drawFdRooms(); }
async function runFind(files, more) {
  if (fdBusy) return;
  if (!more && fdFound.some(d => !d.done) && !confirm("아직 고르지 않은 하자 후보가 있어요. 버리고 새로 찾을까요?")) return;
  const run = ++fdRun, room = more ? more.room : fdRoom, before = more ? fdFound : []; fdBusy = true; fdLeft = null; fdFound = before; if (!more) $("#fd-list").innerHTML = ""; $("#fd-more").hidden = true; $("#fd-all").hidden = true; $("#fd-pick").hidden = true; $("#fd-rooms").hidden = true; $("#fd-shot").hidden = true;
  const tell = (t, p = 0) => { if (run !== fdRun) return; $("#fd-msg").innerHTML = `<div class="bar"><i style="width:${Math.round(p * 100)}%"></i></div>${esc(t)}`; }; tell("사진을 여는 중");
  try {
    const r = await findDefects(files, { url: AI_URL, loadImg, tell, stop: () => run !== fdRun, left: more }); if (run !== fdRun) return;
    if (r.left) { r.left.room = room; fdLeft = r.left; }
    const had = d => before.find(o => o.done && o.i === d.i && o.what === d.what);
    r.found = r.found.map(d => had(d) || d);
    for (const d of r.found) { if (d.url) continue; Object.assign(d, await cropOf(d, loadImg), { room }); const u = URL.createObjectURL(await marked(d.near, [["o", ...d.nearBox]])); photoUrls.push(u); d.url = u; } fdFound = r.found;
    if (r.looked) { checks[`촬영|${room}|찾기`] = true; DB.setMeta("checks", checks); }
    const head = r.found.length ? `<b>${esc(room)}에서 하자 후보 ${r.found.length}곳을 찾았어요</b>` : `<b>눈에 띄는 하자를 찾지 못했어요</b>`;
    const notes = [`장면 ${r.looked}장을 봤어요.`, r.left ? (r.cap ? "" : "연결이 끊겨 다 보지 못했어요. 전파가 잡히면 아래 「이어서 찾기」를 누르세요.") : "", r.over ? `한 번에 60장까지만 봐요. 파일 ${r.over}개는 다시 올려 주세요.` : "", r.bad ? `파일 ${r.bad}개는 못 열었어요.` : "", r.cap, "AI가 놓치는 하자도 있으니 의심 가는 곳은 가까이서 한 번 더 찍어 주세요."];
    $("#fd-msg").innerHTML = head + `<p class="muted">${notes.filter(Boolean).map(esc).join(" ")}</p>`; drawFound(); if ($("#fd").hidden) toast(r.found.length ? `${short(room)}에서 하자 후보 ${r.found.length}곳을 찾았어요` : `${short(room)}은 다 살펴봤어요`);
  } catch (e) { if (run === fdRun) $("#fd-msg").innerHTML = `<b>살펴보지 못했어요</b><p class="muted">${esc(e.message)}</p>`; }
  finally { fdBusy = false; if (run === fdRun) { $("#fd-more").hidden = !fdLeft; $("#fd-pick").hidden = false; $("#fd-rooms").hidden = false; $("#fd-word").textContent = "더 찍거나 올리기"; drawGuide(); } }
}
function drawFound() {
  $("#fd-all").hidden = fdFound.filter(d => !d.done).length < 2;
  $("#fd-list").innerHTML = fdFound.map((d, i) => `<div class="fdc ${d.done || ""}"><img src="${d.url}" alt=""><div><b>${esc(d.what)}</b><small>${esc([d.part, CARD[d.card] && CARD[d.card].법[0] + " 기준", d.votes > 1 || d.sure >= 90 ? "뚜렷함" : "확인 필요"].filter(Boolean).join(" · "))}</small>${d.done ? `<em>${d.done === "ok" ? "저장했어요" : "뺐어요"}</em>` : `<span><button class="primary" data-i="${i}" data-ok="1">하자 맞아요</button><button data-i="${i}" data-ok="0">아니에요</button></span>`}</div></div>`).join("");
}
async function keepFound(i, ok, quiet) {
  const d = fdFound[i]; if (!d || d.done) return; d.done = ok ? "ok" : "no"; if (!ok) return drawFound();
  const id = uid(), c = CARD[d.card], n = items.filter(x => x.room === d.room && x.ai?.found).length, r = PLAN.filter(p => p[0] === d.room).sort((a, b) => (b[3] - b[1]) * (b[4] - b[2]) - (a[3] - a[1]) * (a[4] - a[2]))[0];
  const pos = r ? [+((r[1] + r[3]) / 2 + ((n % 3) - 1) * 0.45).toFixed(2), 0.05, +((r[2] + r[4]) / 2 + (Math.floor(n / 3) % 3 - 1) * 0.45).toFixed(2)] : null;      // 정확한 자리는 모른다 → 방 가운데에 차례로
  const it = { id, no: nextNo(), plan: PLAN_KEY, sticker: "", room: d.room, surf: "", part: d.part, where: "사진에 표시한 자리", pos, photos: { far: id + "_far", near: id + "_near" }, shot: { far: Date.now(), near: Date.now() },
    marks: { near: [["o", ...d.nearBox]], far: [["o", ...d.box]] }, card: c ? d.card : null, ai: { card: d.card, confidence: d.sure / 100, seen: d.what, where: "", alt: "none", found: 1, at: Date.now() }, kind: d.votes > 1 || d.sure >= 90 ? "지적" : "확인 필요", status: "미접수", memo: c ? "" : d.what, by: who, at: Date.now(), upd: Date.now() };
  try { await DB.saveItem(it, { [id + "_far"]: d.far, [id + "_near"]: d.near }); } catch { d.done = ""; drawFound(); return toast(NOSAVE); }
  items.push(it); refresh(); drawFound(); if (!quiet) toast(`${it.no} 저장했어요`);
}

// ── 3D에서 톡
function onPick(p) {
  if (p.pinId) return openSheet(items.find(i => i.id === p.pinId));
  spot = p; $("#spotText").textContent = `${p.room} · ${p.where}`; $("#spot").hidden = false; $("#hint").hidden = true;      // 잘못 눌러도 되게 한 번 보여 주고 묻는다
}
let spot = null, mode = "doll";
function clearSpot() { spot = null; $("#spot").hidden = true; $("#hint").hidden = mode !== "room"; house.clearMark?.(); }
// 화면이 바뀔 때마다: 위에서 보는 중이면 방 고르기, 방 안이면 하자 자리 고르기
function onMode(m, room) {
  mode = m; document.body.dataset.mode = m; $("#hud").hidden = m === "doll"; $("#hero").hidden = m !== "doll"; $("#where").textContent = m === "top" ? `${short(room)} — 누르면 들어가요` : room ? short(room) : ""; $("#tempnote").hidden = m === "room";
  [...$("#rooms").children].forEach(b => { const on = b.dataset.r === room; b.classList.toggle("on", on); if (on) b.scrollIntoView({ block: "nearest", inline: "center" }); });
  spot = null; $("#spot").hidden = true; $("#hint").hidden = m !== "room"; if (house?.pins) house.setPins(pinsHere());
}
function newItem(p) {
  const it = { id: uid(), no: nextNo(), plan: PLAN_KEY, sticker: "", room: p.room, surf: p.surf, part: p.part, where: p.where, pos: p.pos,
               photos: {}, card: null, ai: null, kind: "지적", status: "미접수", memo: "", by: who, at: Date.now() };
  openSheet(it, true);
}

async function openSheet(it, isNew = false) {
  cur = JSON.parse(JSON.stringify(it)); cur._newPhotos = {}; cur._isNew = isNew;
  $("#sh-title").textContent = isNew ? "새 하자 기록" : `하자 ${cur.no}`;
  $("#f-no").value = cur.no; $("#f-sticker").value = cur.sticker || ""; $("#f-room").value = cur.room;
  $("#f-where").textContent = [cur.where, cur.part].filter((v, i, a) => v && a.indexOf(v) === i).join(" · ");
  $("#f-measure").value = cur.measure || ""; $("#f-kind").value = cur.kind; $("#f-status").value = cur.status; $("#f-memo").value = cur.memo || "";
  $("#aiOut").innerHTML = ""; $("#sh-del").hidden = isNew; $("#more").open = !isNew;
  photoUrls.forEach(u => URL.revokeObjectURL(u)); photoUrls = [];
  for (const ph of document.querySelectorAll(".ph")) {
    ph.style.backgroundImage = ""; ph.classList.remove("has"); ph.querySelector(".mkb")?.remove();
    const k = cur.photos[ph.dataset.k]; if (k) { const b = await DB.photo(k); if (b) setThumb(ph, b); }
  }
  drawRe(); drawCard(); $("#sheet").hidden = false;
}
async function setThumb(ph, blob) {
  const slot = ph.dataset.k, u = URL.createObjectURL(await marked(blob, cur?.marks?.[slot])); photoUrls.push(u);
  ph.style.backgroundImage = `url(${u})`; ph.classList.add("has");
  if (!ph.querySelector(".mkb")) { const b = document.createElement("button"); b.className = "mkb"; b.textContent = "표시"; b.onclick = () => openMark(slot); ph.append(b); }
}
// 재점검 칸: 접수한 뒤에만 보인다 · 처음 사진과 보수 후 사진을 나란히
async function drawRe() {
  const it = cur, on = !["미접수", "오접수"].includes(it.status) || !!it.photos.after; $("#re").hidden = !on; if (!on) return;
  $("#re-tag").textContent = it.re ? `${it.re} · ${new Date(it.reAt).toLocaleDateString("ko-KR")}` : "아직 확인 전";
  [...$("#reSeg").children].forEach(b => b.classList.toggle("on", b.dataset.r === it.re));
  const slot = it.photos.near ? "near" : "far", key = it.photos[slot];
  const b = key && await marked(it._newPhotos[key] || await DB.photo(key), it.marks?.[slot]); if (cur !== it) return;
  if (b) { const u = URL.createObjectURL(b); photoUrls.push(u); $("#re-before").style.backgroundImage = `url(${u})`; } else $("#re-before").style.backgroundImage = "";
}
function closeSheet() { $("#sheet").hidden = true; cur = null; }

async function runAI() {
  const key = cur.photos.near || cur.photos.far;
  const blob = cur._newPhotos[key] || (key && await DB.photo(key));
  if (!blob) return toast("먼저 「가까이」 사진을 찍어 주세요");
  const it = cur; $("#ai").disabled = true; $("#aiOut").innerHTML = `<div class="ai wait">AI가 사진을 보고 있어요…</div>`;
  try {
    const r = await findDefects([blob], { url: AI_URL, loadImg, tell: t => { if (cur === it) $("#aiOut").innerHTML = `<div class="ai wait">${esc(t)}</div>`; }, stop: () => cur !== it }); if (cur !== it) return;
    if (r.cap && !r.looked) throw new Error(r.cap); if (!r.looked) throw new Error("연결이 안 돼요");
    const d = r.found.find(x => CARD[x.card]) || r.found[0];
    if (!d) $("#aiOut").innerHTML = `<div class="ai">이 사진에서는 하자가 뚜렷하게 보이지 않아요.<br><small>가까이·밝게 다시 찍거나, 아래에서 하자 종류를 직접 골라 주세요.</small></div>`;
    else { cur.ai = { card: d.card, confidence: d.sure / 100, seen: d.what, where: "", alt: r.found.find(x => x.card !== d.card && CARD[x.card])?.card || "none", at: Date.now() };
      if (CARD[d.card]) { cur.card = d.card; drawCard(); $("#aiOut").innerHTML = ""; } else $("#aiOut").innerHTML = `<div class="ai">AI 의견: ${esc(d.what)}<br><small>맞는 하자 종류를 아래에서 골라 주세요.</small></div>`; }
  } catch (e) {
    if (cur === it) $("#aiOut").innerHTML = `<div class="ai">AI 확인을 못 했어요(${esc(String(e.message || e))}). 아래에서 카드를 직접 골라 주세요.</div>`;
  } finally { $("#ai").disabled = false; }
}

function confWord(c) { return c >= 0.8 ? "높음" : c >= 0.55 ? "보통" : "낮음"; }
function drawCard() {
  const c = CARD[cur.card]; const box = $("#cardBox");
  if (!c) { box.innerHTML = ""; return; }
  const ai = cur.ai && cur.ai.card === cur.card ? cur.ai : null;
  const room = $("#f-room").value;
  const fields = xiFields(cur, c, room);
  box.innerHTML = `
  <div class="dcard">
    <div class="dhead"><b>${c.이름}</b>${ai ? `<span class="tag">AI 의견 · 확신도 ${confWord(ai.confidence)}</span>` : `<span class="tag ghost">직접 고름</span>`}</div>
    ${ai ? `<p class="seen">${esc(ai.seen)}${ai.where ? ` <small>(${esc(ai.where)})</small>` : ""}</p>` : ""}
    <dl>
      <dt>법 기준</dt><dd><b>${c.법[0]}</b> ${c.법[1]}</dd>
      ${c.참고 ? `<dt>참고</dt><dd>${c.참고}</dd>` : ""}
      <dt>확인 방법</dt><dd><b>${c.확인[0]}</b> ${c.확인[1]}</dd>
      <dt>조치사항</dt><dd><b>${c.조치[0]}</b> ${c.조치[1]}</dd>
    </dl>
    <div class="xi">
      <div class="xi-h">자이홈 접수 칸 (눌러서 복사)</div>
      ${fields.map(([k, v]) => `<button class="copy" data-v="${esc(v)}"><small>${k}</small>${esc(v)}</button>`).join("")}
    </div>
    ${ai && ai.alt && ai.alt !== "none" && CARD[ai.alt] ? `<button class="link" data-alt="${ai.alt}">다른 후보: ${CARD[ai.alt].이름}</button>` : ""}
    <p class="fine">AI 의견은 참고용이에요. 하자 여부는 현장 확인과 시공사가 최종 판단해요.</p>
  </div>`;
  box.querySelectorAll(".copy").forEach(b => b.onclick = () => copy(b.dataset.v));
  const alt = box.querySelector("[data-alt]"); if (alt) alt.onclick = () => { cur.card = alt.dataset.alt; drawCard(); };
}
function xiFields(it, c, room) {
  const req = `${it.re === "안 고쳐짐" ? "[재점검] 보수 후에도 남아 있어 다시 요청합니다. " : ""}${c.요청}${it.sticker ? ` (스티커 ${it.sticker}번)` : ""} · 위치: ${it.where || ""}`;
  return [["방", room], ["부위", c.부위 !== "기타" ? c.부위 : (it.part || "기타")], ["하자 유형", c.유형], ["요청 내용", req]];
}
async function copy(v) { try { await navigator.clipboard.writeText(v); toast("복사했어요 — 자이홈 칸에 붙여 넣으세요"); } catch { prompt("복사해서 쓰세요", v); } }
function esc(s) { return String(s ?? "").replace(/[&<>"]/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[m])); }

// 사진을 찍는 즉시 폰에 담는다 — 저장을 안 누르고 꺼져도 남게
let line = Promise.resolve();                                         // 저장·삭제는 누른 차례대로 하나씩
const inLine = f => (line = line.then(f, f));
const stash = (c = cur) => inLine(() => stashNow(c)), save = () => inLine(saveNow);
async function stashNow(c) {
  if (!c || c._gone) return;
  const it = { ...c, upd: Date.now() }, ph = { ...c._newPhotos }; delete it._newPhotos; delete it._isNew; delete it._gone;
  try { await DB.saveItem(it, ph); } catch { return toast(NOSAVE); }
  for (const k of Object.keys(ph)) if (c._newPhotos[k] === ph[k]) delete c._newPhotos[k];
  const i = items.findIndex(x => x.id === it.id); if (i >= 0) items[i] = it; else items.push(it); c._isNew = false; if (cur === c) $("#sh-del").hidden = false; refresh();
}
async function saveNow() {
  if (!cur) return;
  Object.assign(cur, { no: $("#f-no").value.trim() || cur.no, sticker: $("#f-sticker").value.trim(), room: $("#f-room").value,
    kind: $("#f-kind").value, status: $("#f-status").value, memo: $("#f-memo").value.trim() });
  cur.measure = $("#f-measure").value.trim(); cur.upd = Date.now();
  const it = { ...cur }; const photos = cur._newPhotos; delete it._newPhotos; delete it._isNew;
  try { await DB.saveItem(it, photos); } catch (e) { return toast(NOSAVE); }
  const i = items.findIndex(x => x.id === it.id); if (i >= 0) items[i] = it; else items.push(it);
  closeSheet(); refresh(); toast(`${it.no} 저장했어요`);
  if (items.length % 10 === 0) toast("10건 넘었어요 — 설정에서 백업 파일을 받아 두세요");
}
async function del() {
  if (!confirm(`${cur.no} 기록을 지울까요?`)) return;
  const c = cur; c._gone = true; await inLine(() => DB.deleteItem(c)); items = items.filter(i => i.id !== c.id); if (cur === c) closeSheet(); refresh();
}

// ── 목록
const STATUSES = ["전체", "재점검할 것", "안 고쳐짐", "미접수", "접수완료", "처리중", "처리완료", "오접수"];
const inFilter = (i, f) => f === "전체" || (f === "재점검할 것" ? ["접수완료", "처리중"].includes(i.status) && !i.re : f === "안 고쳐짐" ? i.re === f : i.status === f);
async function drawList() {
  const items = pinsHere();
  const by = s => items.filter(i => i.status === s).length;
  $("#stat").innerHTML = `<b>${items.length}</b>건 · 미접수 ${by("미접수")} · 처리완료 ${by("처리완료")} · 안 고쳐짐 ${items.filter(i => i.re === "안 고쳐짐").length}`;
  $("#filter").innerHTML = STATUSES.map(s => `<button data-f="${s}" class="${s === filter ? "on" : ""}">${s}</button>`).join("");
  const shown = items.filter(i => inFilter(i, filter));
  const groups = ROOMS.map(r => [r, shown.filter(i => i.room === r)]).filter(g => g[1].length);
  $("#list").innerHTML = groups.length ? groups.map(([r, arr]) => `<h4>${esc(r)} <small>${arr.length}</small></h4>` + arr.sort((a, b) => a.no.localeCompare(b.no)).map(i => `
    <div class="li" data-id="${esc(i.id)}"><div class="th" data-ph="${esc(i.id)}"></div>
      <div class="lt"><b>${esc(i.no)}${i.sticker ? ` · 스티커 ${esc(i.sticker)}` : ""}</b><span>${CARD[i.card]?.이름 || "카드 미선택"} · ${esc(i.where || "")}</span></div>
      <span class="st s-${i.re === "안 고쳐짐" ? "미접수" : st(i)}">${i.re === "안 고쳐짐" ? i.re : st(i)}</span></div>`).join("")).join("")
    : items.length ? `<div class="empty">「${filter}」에 해당하는 기록이 없어요.</div>` : `<div class="empty">아직 기록이 없어요. 「우리 집」에서 사진·동영상으로 하자를 찾아보세요.</div>`;
  listUrls.forEach(u => URL.revokeObjectURL(u)); listUrls = [];
  for (const th of document.querySelectorAll("#list .th")) { const k = th.dataset.ph; const it = items.find(x => x.id === k); if (it) { const b = await photoOf(it, it.photos.near ? "near" : "far"); if (b) { const u = URL.createObjectURL(b); listUrls.push(u); th.style.backgroundImage = `url(${u})`; } } }
}

// ── 자이홈 옮겨 적기: 미접수만 한 건씩
function openXi() {
  const todo = pinsHere().filter(i => i.status === "미접수" && i.card).sort((a, b) => a.no.localeCompare(b.no));
  let k = 0;
  const draw = () => {
    if (k >= todo.length) { $("#xi-body").innerHTML = `<div class="empty">옮길 건이 없어요. (카드를 고른 「미접수」 건만 나와요)</div>`; return; }
    const it = todo[k], c = CARD[it.card];
    $("#xi-body").innerHTML = `<p class="muted">${k + 1} / ${todo.length} · 자이홈에서 「하자 접수」를 열고 아래 순서대로 넣으세요. 사진은 멀리 1장 + 가까이 1장이 필수예요.</p>
      <div class="dcard"><div class="dhead"><b>${esc(it.no)} ${c.이름}</b></div>
      <div class="xi">${xiFields(it, c, it.room).map(([a, v]) => `<button class="copy" data-v="${esc(v)}"><small>${a}</small>${esc(v)}</button>`).join("")}</div></div>
      <div class="row" style="margin-top:12px">${Object.keys(SLOT).filter(s => it.photos[s]).map(s => `<button data-s="${s}">${SLOT[s]} 사진 저장</button>`).join("")}</div>
      <div class="row end"><button id="xi-skip">다음에</button><button id="xi-done" class="primary">자이홈에 넣었어요 (접수완료)</button></div>`;
    $("#xi-body").querySelectorAll(".copy").forEach(b => b.onclick = () => copy(b.dataset.v));
    $("#xi-body").querySelectorAll("[data-s]").forEach(b => b.onclick = async () => { const f = await photoOf(it, b.dataset.s); if (f) savePhoto(f, fileName(it, b.dataset.s)); });
    $("#xi-skip").onclick = () => { k++; draw(); };
    $("#xi-done").onclick = async () => { it.status = "접수완료"; it.upd = Date.now(); await DB.put(it); k++; refresh(); draw(); };
  };
  draw(); $("#xi").hidden = false;
}

// ── 보고서
async function drawReport() {
  const items = pinsHere();
  const shot = house.dollSnapshot(); house.setPins(pinsHere());
  listUrls.forEach(u => URL.revokeObjectURL(u)); listUrls = [];
  const rows = await Promise.all([...items].sort((a, b) => a.no.localeCompare(b.no)).map(async i => {
    const imgs = [];
    for (const k of ["far", "near", "after"]) { const b = await photoOf(i, k); if (b) { const u = URL.createObjectURL(b); listUrls.push(u); imgs.push([u, SLOT[k]]); } }
    const c = CARD[i.card];
    return `<div class="rp"><div class="rp-h"><b>${esc(i.no)}</b>${i.sticker ? ` · 스티커 ${esc(i.sticker)}` : ""} · ${esc(i.room)} · ${c?.이름 || "카드 미선택"} <span class="st s-${st(i)}">${st(i)}</span></div>
      <div class="rp-b"><div class="rp-i">${imgs.map(([u, n]) => `<figure><img src="${u}"><figcaption>${n}</figcaption></figure>`).join("")}</div>
      <div class="rp-t"><p>위치: ${esc(i.where || "")}</p>${c ? `<p>법 기준: ${c.법[0]} ${c.법[1]}</p><p>조치: ${c.조치[0]} ${c.조치[1]}</p>` : ""}${i.measure ? `<p>실측: ${esc(i.measure)}</p>` : ""}${i.memo ? `<p>메모: ${esc(i.memo)}</p>` : ""}${i.re ? `<p>재점검: <b>${esc(i.re)}</b> (${new Date(+i.reAt || 0).toLocaleDateString("ko-KR")})</p>` : ""}<p class="fine">${esc(i.kind)} · 기록 ${new Date(+i.at || 0).toLocaleString("ko-KR")}${i.ai ? " · AI 의견 참고" : ""}</p></div></div></div>`;
  }));
  const cnt = s => items.filter(i => i.status === s).length;
  $("#report").innerHTML = `<div class="rcover">${shot ? `<img src="${shot}" alt="">` : ""}<div><small>${esc(home.apt || "영통자이 센트럴파크 " + PLANS[PLAN_KEY].label)}</small><h2>사전점검 보고서</h2><p class="ru">${esc(home.unit || "")}</p>
    <dl><dt>점검일</dt><dd>${esc(home.date || new Date().toLocaleDateString("ko-KR"))}</dd>${home.with ? `<dt>점검자</dt><dd>${esc(home.with)}</dd>` : ""}<dt>하자</dt><dd>${items.length}건 (미접수 ${cnt("미접수")} · 처리완료 ${cnt("처리완료")})</dd><dt>점검표</dt><dd>${checkRate()}</dd></dl></div></div>${rows.join("") || `<div class="empty">기록이 없어요.</div>`}
   <p class="fine">AI 의견은 참고용이며 법적 판정이 아닙니다. 기준: 국토교통부 고시 제2026-360호. 입주자가 첫집점검으로 직접 작성했습니다(시공사 공식 문서 아님).</p>`;
}

// ── 제출 묶음: 표시가 들어간 사진 + 엑셀에서 열리는 목록을 ZIP 하나로 (압축 없이 담기 — 사진은 이미 줄어 있다)
const SLOT = { far: "멀리", near: "가까이", x1: "추가1", x2: "추가2", after: "보수후" };
const fileName = (i, s) => `${i.no}_${i.room}_${CARD[i.card]?.이름 || "하자"}_${SLOT[s]}.jpg`.replace(/[\\/:*?"<>|\s]+/g, "-");
function download(blob, name) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
async function savePhoto(blob, name) {          // 아이폰은 공유 창의 「이미지 저장」으로 사진첩에 넣는다
  const f = new File([blob], name, { type: "image/jpeg" });
  if (/iPhone|iPad|Android/i.test(navigator.userAgent) && navigator.canShare?.({ files: [f] })) { try { return await navigator.share({ files: [f] }); } catch (e) { if (e.name === "AbortError") return; } }
  download(blob, name);
}
const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function crc32(u) { let c = 0xffffffff; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
async function zipBlob(files) {
  const out = [], dir = []; let off = 0, dirLen = 0; const d = new Date();
  const time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, date = d.getFullYear() - 1980 << 9 | d.getMonth() + 1 << 5 | d.getDate();
  for (const [name, blob] of files) {
    const nm = new TextEncoder().encode(name), u = new Uint8Array(await blob.arrayBuffer()), crc = crc32(u);
    const head = central => { const v = new DataView(new ArrayBuffer(central ? 46 : 30)); let p = 0; const w2 = x => { v.setUint16(p, x, true); p += 2; }, w4 = x => { v.setUint32(p, x, true); p += 4; };
      w4(central ? 0x02014b50 : 0x04034b50); if (central) w2(20); w2(20); w2(0x800); w2(0); w2(time); w2(date); w4(crc); w4(u.length); w4(u.length); w2(nm.length); w2(0);
      if (central) { w2(0); w2(0); w2(0); w4(0); w4(off); } return v; };
    dir.push(head(true), nm); dirLen += 46 + nm.length; out.push(head(false), nm, blob); off += 30 + nm.length + u.length;
  }
  const e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, dirLen, true); e.setUint32(16, off, true);
  return new Blob([...out, ...dir, e], { type: "application/zip" });
}
async function makeZip() {
  const items = pinsHere();
  if (!items.length) return toast("아직 기록이 없어요");
  toast("제출 묶음을 만들고 있어요…");
  const q = v => { let t = String(v ?? ""); if (/^[=+\-@]/.test(t)) t = "'" + t; return `"${t.replace(/"/g, '""')}"`; };
  const rows = [["번호", "스티커", "방", "부위", "하자", "위치", "요청 내용", "법 기준", "실측", "메모", "구분", "상태", "재점검", "사진"]], files = [], used = new Set();
  for (const i of [...items].sort((a, b) => a.no.localeCompare(b.no))) {
    const c = CARD[i.card], f = c ? xiFields(i, c, i.room) : null, names = [];
    for (const s of Object.keys(SLOT)) { const b = await photoOf(i, s); if (!b) continue; let n = fileName(i, s), k = 2; while (used.has(n)) n = fileName(i, s).replace(".jpg", `(${k++}).jpg`); used.add(n); names.push(n); files.push(["사진/" + n, b]); }
    rows.push([i.no, i.sticker, i.room, f ? f[1][1] : i.part, c?.이름, i.where, f ? f[3][1] : "", c ? `${c.법[0]} ${c.법[1]}` : "", i.measure, i.memo, i.kind, st(i), i.re, names.join(" / ")]);
  }
  files.unshift(["하자목록.csv", new Blob(["\ufeff" + rows.map(r => r.map(q).join(",")).join("\r\n")])]);
  await giveFile(await zipBlob(files), `첫집점검_제출묶음_${new Date().toLocaleDateString("sv")}.zip`);
  toast(`하자 ${items.length}건 · 사진 ${files.length - 1}장을 담았어요`);
}

// ── 백업·합치기
async function backup() {
  const files = [], names = {}; toast("백업 파일을 만들고 있어요…");
  for (const i of items) for (const k of Object.values(i.photos || {})) { const b = await DB.photo(k); if (b && !names[k]) { names[k] = `photo/${files.length}.jpg`; files.push([names[k], b]); } }
  files.unshift(["cheotjip.json", new Blob([JSON.stringify({ app: "cheotjip", v: 2, at: Date.now(), items, names, home, checks })])]);
  await giveFile(await zipBlob(files), `첫집점검_백업_${who}_${new Date().toLocaleString("sv").slice(0, 16).replace(/[-: ]/g, "")}.zip`); toast(`기록 ${items.length}건을 백업했어요`);
}
// 폰에서는 공유 창(카톡·파일에 저장), 안 되면 내려받기
async function giveFile(blob, name) {
  const f = new File([blob], name, { type: "application/zip" });
  if (/iPhone|iPad|Android/i.test(navigator.userAgent) && navigator.canShare?.({ files: [f] })) { try { return await navigator.share({ files: [f] }); } catch (e) { if (e.name === "AbortError") return; } }
  download(blob, name);
}
// 압축 없이 담은 우리 ZIP 읽기: 이름 → 그 부분만 잘라 낸 조각(메모리에 다 올리지 않는다)
async function unzip(f) {
  const dv = async (a, b) => new DataView(await f.slice(a, b).arrayBuffer()), e = await dv(f.size - 22, f.size); if (e.getUint32(0, true) !== 0x06054b50) throw new Error("zip");
  const n = e.getUint16(10, true), off = e.getUint32(16, true), d = await dv(off, off + e.getUint32(12, true)), out = {}; let p = 0;
  for (let i = 0; i < n; i++) { const size = d.getUint32(p + 20, true), nl = d.getUint16(p + 28, true), at = d.getUint32(p + 42, true), name = new TextDecoder().decode(new Uint8Array(d.buffer, p + 46, nl)); out[name] = f.slice(at + 30 + nl, at + 30 + nl + size, name.endsWith(".jpg") ? "image/jpeg" : ""); p += 46 + nl + d.getUint16(p + 30, true) + d.getUint16(p + 32, true); }
  return out;
}
async function importFile(e) {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  let d, photo;
  try {
    if (new Uint8Array(await f.slice(0, 1).arrayBuffer())[0] === 0x50) { const z = await unzip(f); d = JSON.parse(await z["cheotjip.json"].text()); photo = k => z[d.names?.[k]]; }
    else { d = JSON.parse(await f.text()); photo = async k => { const u = d.photos?.[k]; return typeof u === "string" && u.startsWith("data:image/") ? (await fetch(u)).blob() : null; }; }
    if (d.app !== "cheotjip" || !Array.isArray(d.items)) throw 0;
  } catch { return toast("첫집점검 백업 파일이 아니에요"); }
  let n = 0, both = 0, fail = 0; toast("기록을 합치는 중이에요…");
  for (const raw of d.items) {
    const it = clean(raw); if (!it) continue;
    const mine = items.find(x => x.id === it.id); if (mine && (mine.upd || mine.at) === (it.upd || it.at)) continue;      // 같은 판
    try {
      const photos = {}; for (const [slot, k] of Object.entries(it.photos)) { const b = await photo(k); if (b) photos[k] = b; else delete it.photos[slot]; }
      if (mine) {                                                                    // 양쪽에서 고친 건: 둘 다 남긴다
        const copyId = it.id + "_" + (it.by || "x") + (it.upd || it.at); if (items.some(x => x.id === copyId)) continue;
        const moved = {}; for (const [slot, k] of Object.entries(it.photos)) { const nk = copyId + "_" + slot; if (photos[k]) moved[nk] = photos[k]; it.photos[slot] = nk; }
        it.id = copyId; it.no = it.no + "(합침)"; await DB.saveItem(it, moved); both++;
      } else { if (items.some(x => x.no === it.no)) it.no += "(다른 폰)"; await DB.saveItem(it, photos); }                 // 두 폰이 같은 번호를 썼을 때
      items.push(it); n++;
    } catch { fail++; }
  }
  if (d.checks && typeof d.checks === "object") { for (const [k, v] of Object.entries(d.checks)) if (v === true && k.length < 80) checks[k] = true; await DB.setMeta("checks", checks); }
  refresh(); const other = items.length - pinsHere().length;
  toast(fail ? `${n}건 합치고 ${fail}건은 저장하지 못했어요. 폰 저장 공간을 비우고 같은 파일을 다시 불러오세요` : `${n}건 합쳤어요${both ? ` · 양쪽에서 고친 ${both}건은 둘 다 남겼어요` : ""}${other ? ` · 다른 타입 기록 ${other}건은 타입을 바꾸면 보여요` : ""}`);
}
// 가져온 기록 검사: 모르는 칸·이상한 값은 버린다
function clean(r) {
  if (!r || typeof r !== "object" || typeof r.id !== "string" || !/^[\w-]{4,80}$/.test(r.id)) return null;
  const s = (v, n = 300) => String(v ?? "").slice(0, n);
  const photos = {}; const marks = {};
  for (const k of ["far", "near", "x1", "x2", "after"]) {
    if (typeof r.photos?.[k] === "string") photos[k] = s(r.photos[k], 120);
    if (Array.isArray(r.marks?.[k])) marks[k] = r.marks[k].filter(m => Array.isArray(m) && m.length === 5 && ["o", "a"].includes(m[0]) && m.slice(1).every(Number.isFinite)).slice(0, 20);
  }
  return { id: r.id, no: s(r.no, 20), plan: PLANS[r.plan] ? r.plan : undefined, sticker: s(r.sticker, 20), room: ROOMS.includes(r.room) ? r.room : ROOMS[0], surf: s(r.surf, 10), part: s(r.part, 20),
    where: s(r.where, 120), pos: Array.isArray(r.pos) && r.pos.length === 3 && r.pos.every(Number.isFinite) ? r.pos : null, photos, marks, re: ["고쳐짐", "안 고쳐짐"].includes(r.re) ? r.re : undefined, reAt: +r.reAt || undefined,
    card: CARD[r.card] ? r.card : null, ai: r.ai && CARD[r.ai.card] ? { card: r.ai.card, confidence: +r.ai.confidence || 0, seen: s(r.ai.seen, 200), where: s(r.ai.where, 80), alt: CARD[r.ai.alt] ? r.ai.alt : "none" } : null,
    kind: ["지적", "확인 필요"].includes(r.kind) ? r.kind : "지적", status: STATUS_OK.includes(r.status) ? r.status : "미접수",
    memo: s(r.memo, 1000), measure: s(r.measure, 60), by: s(r.by, 2), at: +r.at || Date.now(), upd: +r.upd || +r.at || Date.now() };
}
function st(i) { return STATUS_OK.includes(i.status) ? i.status : "미접수"; }

// ── 방별 점검표
function checkRate() {
  const all = Object.values(window.CHECK).reduce((a, v) => a + v.length, 0);
  const done = Object.keys(checks).filter(k => checks[k] && !/^(방|촬영)\|/.test(k)).length; return `${done}/${all} 확인`;
}
function openCheck() {
  const room = house.mode === "room" && house._room ? house._room : null;
  const secs = room ? [...(window.CHECK_MAP[room] || []), ...window.CHECK_MAP._전체] : Object.keys(window.CHECK);
  const draw = () => {
    $("#ck-body").innerHTML = `<p class="muted">${room ? esc(room) + " 점검 순서예요." : "집 전체 점검 순서예요. 방 안으로 들어가면 그 방 것만 보여요."} 이상 없으면 체크, 하자가 있으면 「기록」을 눌러요. · ${checkRate()}</p><details class="more"><summary>점검하는 날 순서</summary><ol class="day">${window.DAY.map(t => `<li>${esc(t)}</li>`).join("")}</ol></details>` +
      secs.map(sec => `<h4>${esc(sec)}</h4>` + window.CHECK[sec].map(([name, how], j) => { const key = sec + "|" + j;
        return `<div class="ckrow ${checks[key] ? "done" : ""}"><label><input type="checkbox" data-k="${esc(key)}" ${checks[key] ? "checked" : ""}><span><b>${esc(name)}</b><small>${esc(how)}</small></span></label><button data-rec="${esc(name)}">기록</button></div>`; }).join("")).join("");
  };
  draw(); $("#ck").hidden = false;
  $("#ck-body").onchange = async e => { const k = e.target.dataset.k; if (!k) return; checks[k] = e.target.checked; await DB.setMeta("checks", checks); draw(); };
  $("#ck-body").onclick = e => { const n = e.target.dataset.rec; if (!n) return; $("#ck").hidden = true;
    onPick({ room: room || ROOMS[0], surf: "", part: "", where: n, pos: null }); };
}

function makeIcs() {
  const d = $("#moveIn").value; if (!d) return toast("입주일을 넣어 주세요");
  const base = new Date(d + "T09:00:00");
  const ev = (title, days, desc) => { const t = new Date(base.getTime() + days * 864e5); const s = t.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
    return `BEGIN:VEVENT\nUID:${uid()}@cheotjip\nDTSTAMP:${s}\nDTSTART:${s}\nSUMMARY:${title}\nDESCRIPTION:${desc}\nEND:VEVENT`; };
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//cheotjip//KO",
    ev("첫집점검: 사전점검 하자 처리 확인", 14, "접수한 하자가 처리됐는지 확인하세요"),
    ev("첫집점검: 입주 1년 — 놓친 하자 점검", 335, "마감 공종 하자담보책임 기간(2년 등) 안에 청구하세요"),
    ev("첫집점검: 입주 2년 직전 — 마감 하자 마지막 청구", 700, "공종별 담보기간을 확인하고 남은 하자를 청구하세요"),
    "END:VCALENDAR"].join("\n");
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar" })); a.download = "첫집점검_하자보수일정.ics"; a.click();
}

$("#f-room") && ($("#f-room").onchange = () => drawCard());
boot().catch(e => { console.error(e); $("#splash")?.remove(); $("#hero").hidden = false; $("#heroT").textContent = "이 창에서는 기록을 저장할 수 없어요"; $("#heroS").textContent = "사파리나 크롬의 보통 창에서 링크를 다시 열어 주세요"; });
