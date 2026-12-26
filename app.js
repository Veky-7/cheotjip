// 첫집점검 — 화면·기록·AI
import { House, PLAN } from "./house.js";
import { PLANS, PLAN_ORDER, PLAN_KEY, setPlan } from "./plans.js";
import { DB, persist, usage } from "./db.js";

const AI_URL = "https://cheotjip-ai.ys-jung86.workers.dev/diagnose";
const CARDS = window.CARDS, CARD = Object.fromEntries(CARDS.map(c => [c.id, c]));
const ROOMS = [...new Set(PLAN.map(p => p[0]))];
const $ = (s) => document.querySelector(s);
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
function blobToDataURL(b) { return new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); }); }

// ── 시작
async function boot() {
  if (/KAKAOTALK|NAVER|Instagram|FBAN|FBAV|Line\//i.test(navigator.userAgent)) toast("카톡·네이버 안에서 열면 기록이 지워질 수 있어요. 사파리·크롬으로 열어 주세요");
  who = (await DB.meta("who")) || "A"; $("#who").textContent = who;
  items = (await DB.all()) || [];
  persist().then(async ok => { if (ok === false && !(await DB.meta("persistWarned"))) { await DB.setMeta("persistWarned", 1); setTimeout(() => toast("기록은 이 폰에만 있어요 — 설정에서 백업 파일을 가끔 받아 두세요"), 1500); } });
  try {
    if (!document.createElement("canvas").getContext("webgl2") && !document.createElement("canvas").getContext("webgl")) throw new Error("webgl");
    house = new House($("#stage"), onPick);
    house.renderer.domElement.addEventListener("webglcontextlost", (e) => { e.preventDefault(); no3d(); });
  } catch { no3d(); }
  house.setPins(pinsHere());
  home = (await DB.meta("home")) || {}; checks = (await DB.meta("checks")) || {};
  for (const k of ["apt", "unit", "date", "with"]) { const el = $("#h-" + k); if (el) { el.value = home[k] || ""; el.onchange = async () => { home[k] = el.value.trim(); await DB.setMeta("home", home); }; } }
  const pp = $("#planPick"); pp.innerHTML = PLAN_ORDER.map(k => `<option value="${k}"${k === PLAN_KEY ? " selected" : ""}>84㎡ ${k}타입</option>`).join("");
  pp.onchange = () => { setPlan(pp.value); location.reload(); };
  $("#tempnote").textContent = `84㎡ ${PLAN_KEY}타입 확장형 · 분양 안내 평면도 기준 · 치수는 그림에서 잰 값`;
  $("#roomPick").innerHTML = ROOMS.map(r => `<option>${r}</option>`).join("");
  $("#f-room").innerHTML = ROOMS.map(r => `<option>${r}</option>`).join("");
  $("#cardGrid").innerHTML = CARDS.map(c => `<button data-c="${c.id}">${c.이름}</button>`).join("");
  bind(); refresh();
}

function bind() {
  document.querySelectorAll(".tabs button").forEach(b => b.onclick = () => show(b.dataset.v));
  $("#modeSeg").onclick = e => {
    const m = e.target.dataset.m; if (!m) return;
    [...$("#modeSeg").children].forEach(x => x.classList.toggle("on", x === e.target));
    $("#roomPick").hidden = m !== "room";
    if (m === "doll") house.dollView(); else house.roomView($("#roomPick").value);
    house.setPins(pinsHere());
    $("#hint").textContent = m === "doll" ? "벽·바닥·가구를 톡 누르면 그 자리에 하자를 기록해요" : "끌어서 둘러보고, 하자 자리를 톡 누르세요";
  };
  $("#roomPick").onchange = () => { house.roomView($("#roomPick").value); house.setPins(pinsHere()); };
  const setWho = async (w) => { who = w; await DB.setMeta("who", w); $("#who").textContent = w; [...$("#whoSeg").children].forEach(x => x.classList.toggle("on", x.dataset.w === w)); };
  $("#who").onclick = () => setWho(who === "A" ? "B" : "A");
  $("#whoSeg").onclick = e => e.target.dataset.w && setWho(e.target.dataset.w);
  [...$("#whoSeg").children].forEach(x => x.classList.toggle("on", x.dataset.w === who));

  $("#sh-close").onclick = closeSheet; $("#sh-save").onclick = save; $("#sh-del").onclick = del;
  $("#ai").onclick = runAI;
  $("#cardGrid").onclick = e => { const c = e.target.dataset.c; if (c) { cur.card = c; cur.ai = cur.ai && cur.ai.card === c ? cur.ai : null; drawCard(); e.target.closest("details").open = false; } };
  document.querySelectorAll(".ph").forEach(ph => {
    ph.querySelector("input").onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      let blob; try { blob = await shrink(f); } catch { e.target.value = ""; return toast("이 사진을 열 수 없어요. 카메라 설정을 「호환성 우선(JPG)」으로 바꾸거나 다시 찍어 주세요"); }
      const key = `${cur.id}_${ph.dataset.k}`;
      cur._newPhotos[key] = blob; cur.photos[ph.dataset.k] = key; cur.shot = cur.shot || {}; cur.shot[ph.dataset.k] = f.lastModified || Date.now();
      setThumb(ph, blob); e.target.value = "";
    };
  });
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
  if (v === "house") house.resize();
  if (v === "report") drawReport();
  if (v === "set") usage().then(u => { if (u) $("#usage").textContent = `저장 사용량 ${(u.usage / 1048576).toFixed(1)}MB`; });
}

function refresh() { $("#cnt").textContent = items.length ? items.length : ""; house.setPins(pinsHere()); drawList(); }
// 핀은 지금 고른 평면에서 찍은 것만(타입을 바꾸면 위치가 달라진다)
const pinsHere = () => items.filter(i => !i.plan || i.plan === PLAN_KEY);

// ── 3D에서 톡
function onPick(p) {
  if (p.pinId) return openSheet(items.find(i => i.id === p.pinId));
  const it = { id: uid(), no: nextNo(), plan: PLAN_KEY, sticker: "", room: p.room, surf: p.surf, part: p.part, where: p.where, pos: p.pos,
               photos: {}, card: null, ai: null, kind: "지적", status: "미접수", memo: "", by: who, at: Date.now() };
  openSheet(it, true);
}

async function openSheet(it, isNew = false) {
  cur = JSON.parse(JSON.stringify(it)); cur._newPhotos = {}; cur._isNew = isNew;
  $("#sh-title").textContent = isNew ? "새 하자 기록" : `하자 ${cur.no}`;
  $("#f-no").value = cur.no; $("#f-sticker").value = cur.sticker || ""; $("#f-room").value = cur.room;
  $("#f-where").textContent = `${cur.where || ""}${cur.part ? " · " + cur.part : ""}`;
  $("#f-measure").value = cur.measure || ""; $("#f-kind").value = cur.kind; $("#f-status").value = cur.status; $("#f-memo").value = cur.memo || "";
  $("#aiOut").innerHTML = ""; $("#sh-del").hidden = isNew;
  photoUrls.forEach(u => URL.revokeObjectURL(u)); photoUrls = [];
  for (const ph of document.querySelectorAll(".ph")) {
    ph.style.backgroundImage = ""; ph.classList.remove("has");
    const k = cur.photos[ph.dataset.k]; if (k) { const b = await DB.photo(k); if (b) setThumb(ph, b); }
  }
  drawCard(); $("#sheet").hidden = false;
}
function setThumb(ph, blob) { const u = URL.createObjectURL(blob); photoUrls.push(u); ph.style.backgroundImage = `url(${u})`; ph.classList.add("has"); }
function closeSheet() { $("#sheet").hidden = true; cur = null; }

async function runAI() {
  const key = cur.photos.near || cur.photos.far;
  const blob = cur._newPhotos[key] || (key && await DB.photo(key));
  if (!blob) return toast("먼저 「가까이」 사진을 찍어 주세요");
  $("#ai").disabled = true; $("#aiOut").innerHTML = `<div class="ai wait">AI가 사진을 보고 있어요…</div>`;
  try {
    const small = await shrink(blob, 896, 0.8);
    const r = await fetch(AI_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ img: await blobToDataURL(small), room: $("#f-room").value }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.message || j.error || r.status);
    cur.ai = { ...j, at: Date.now() };
    if (j.card === "none") { $("#aiOut").innerHTML = `<div class="ai">AI 의견: 이 사진에서는 하자가 뚜렷하게 보이지 않아요. ${esc(j.seen || "")}<br><small>가까이·밝게 다시 찍거나, 아래에서 카드를 직접 골라 주세요.</small></div>`; }
    else { cur.card = j.card; drawCard(); $("#aiOut").innerHTML = ""; }
  } catch (e) {
    $("#aiOut").innerHTML = `<div class="ai">AI 확인을 못 했어요(${esc(String(e.message || e))}). 아래에서 카드를 직접 골라 주세요.</div>`;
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
  const req = `${c.요청}${it.sticker ? ` (스티커 ${it.sticker}번)` : ""} · 위치: ${it.where || ""}`;
  return [["방", room], ["부위", c.부위 !== "기타" ? c.부위 : (it.part || "기타")], ["하자 유형", c.유형], ["요청 내용", req]];
}
async function copy(v) { try { await navigator.clipboard.writeText(v); toast("복사했어요 — 자이홈 칸에 붙여 넣으세요"); } catch { prompt("복사해서 쓰세요", v); } }
function esc(s) { return String(s ?? "").replace(/[&<>"]/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[m])); }

async function save() {
  Object.assign(cur, { no: $("#f-no").value.trim() || cur.no, sticker: $("#f-sticker").value.trim(), room: $("#f-room").value,
    kind: $("#f-kind").value, status: $("#f-status").value, memo: $("#f-memo").value.trim() });
  cur.measure = $("#f-measure").value.trim(); cur.upd = Date.now();
  const it = { ...cur }; const photos = cur._newPhotos; delete it._newPhotos; delete it._isNew;
  try { await DB.saveItem(it, photos); } catch (e) { return toast("저장 공간이 모자라 저장하지 못했어요. 백업을 받고 사진을 줄여 주세요"); }
  const i = items.findIndex(x => x.id === it.id); if (i >= 0) items[i] = it; else items.push(it);
  closeSheet(); refresh(); toast(`${it.no} 저장했어요`);
  if (items.length % 10 === 0) toast("10건 넘었어요 — 설정에서 백업 파일을 받아 두세요");
}
async function del() {
  if (!confirm(`${cur.no} 기록을 지울까요?`)) return;
  await DB.deleteItem(cur); items = items.filter(i => i.id !== cur.id); closeSheet(); refresh();
}

// ── 목록
const STATUSES = ["전체", "미접수", "접수완료", "처리중", "처리완료", "오접수"];
async function drawList() {
  const by = s => items.filter(i => i.status === s).length;
  $("#stat").innerHTML = `<b>${items.length}</b>건 · 미접수 ${by("미접수")} · 처리완료 ${by("처리완료")}`;
  $("#filter").innerHTML = STATUSES.map(s => `<button data-f="${s}" class="${s === filter ? "on" : ""}">${s}</button>`).join("");
  const shown = items.filter(i => filter === "전체" || i.status === filter);
  const groups = ROOMS.map(r => [r, shown.filter(i => i.room === r)]).filter(g => g[1].length);
  $("#list").innerHTML = groups.length ? groups.map(([r, arr]) => `<h4>${esc(r)} <small>${arr.length}</small></h4>` + arr.sort((a, b) => a.no.localeCompare(b.no)).map(i => `
    <div class="li" data-id="${esc(i.id)}"><div class="th" data-ph="${esc(i.photos.near || i.photos.far || "")}"></div>
      <div class="lt"><b>${esc(i.no)}${i.sticker ? ` · 스티커 ${esc(i.sticker)}` : ""}</b><span>${CARD[i.card]?.이름 || "카드 미선택"} · ${esc(i.where || "")}</span></div>
      <span class="st s-${st(i)}">${st(i)}</span></div>`).join("")).join("")
    : `<div class="empty">아직 기록이 없어요. 「3D 우리 집」에서 하자 자리를 톡 눌러 시작하세요.</div>`;
  listUrls.forEach(u => URL.revokeObjectURL(u)); listUrls = [];
  for (const th of document.querySelectorAll("#list .th")) { const k = th.dataset.ph; if (k) { const b = await DB.photo(k); if (b) { const u = URL.createObjectURL(b); listUrls.push(u); th.style.backgroundImage = `url(${u})`; } } }
}

// ── 자이홈 옮겨 적기: 미접수만 한 건씩
function openXi() {
  const todo = items.filter(i => i.status === "미접수" && i.card).sort((a, b) => a.no.localeCompare(b.no));
  let k = 0;
  const draw = () => {
    if (k >= todo.length) { $("#xi-body").innerHTML = `<div class="empty">옮길 건이 없어요. (카드를 고른 「미접수」 건만 나와요)</div>`; return; }
    const it = todo[k], c = CARD[it.card];
    $("#xi-body").innerHTML = `<p class="muted">${k + 1} / ${todo.length} · 자이홈에서 「하자 접수」를 열고 아래 순서대로 넣으세요. 사진은 멀리 1장 + 가까이 1장이 필수예요.</p>
      <div class="dcard"><div class="dhead"><b>${esc(it.no)} ${c.이름}</b></div>
      <div class="xi">${xiFields(it, c, it.room).map(([a, v]) => `<button class="copy" data-v="${esc(v)}"><small>${a}</small>${esc(v)}</button>`).join("")}</div></div>
      <div class="row end"><button id="xi-skip">다음에</button><button id="xi-done" class="primary">자이홈에 넣었어요 (접수완료)</button></div>`;
    $("#xi-body").querySelectorAll(".copy").forEach(b => b.onclick = () => copy(b.dataset.v));
    $("#xi-skip").onclick = () => { k++; draw(); };
    $("#xi-done").onclick = async () => { it.status = "접수완료"; it.upd = Date.now(); await DB.put(it); k++; refresh(); draw(); };
  };
  draw(); $("#xi").hidden = false;
}

// ── 보고서
async function drawReport() {
  const shot = house.dollSnapshot(); house.setPins(pinsHere());
  listUrls.forEach(u => URL.revokeObjectURL(u)); listUrls = [];
  const rows = await Promise.all([...items].sort((a, b) => a.no.localeCompare(b.no)).map(async i => {
    const imgs = [];
    for (const k of ["far", "near"]) { const key = i.photos[k]; if (key) { const b = await DB.photo(key); if (b) { const u = URL.createObjectURL(b); listUrls.push(u); imgs.push(u); } } }
    const c = CARD[i.card];
    return `<div class="rp"><div class="rp-h"><b>${esc(i.no)}</b>${i.sticker ? ` · 스티커 ${esc(i.sticker)}` : ""} · ${esc(i.room)} · ${c?.이름 || "카드 미선택"} <span class="st s-${st(i)}">${st(i)}</span></div>
      <div class="rp-b"><div class="rp-i">${imgs.map(u => `<img src="${u}">`).join("")}</div>
      <div class="rp-t"><p>위치: ${esc(i.where || "")}</p>${c ? `<p>법 기준: ${c.법[0]} ${c.법[1]}</p><p>조치: ${c.조치[0]} ${c.조치[1]}</p>` : ""}${i.measure ? `<p>실측: ${esc(i.measure)}</p>` : ""}${i.memo ? `<p>메모: ${esc(i.memo)}</p>` : ""}<p class="fine">${esc(i.kind)} · 기록 ${new Date(+i.at || 0).toLocaleString("ko-KR")}${i.ai ? " · AI 의견 참고" : ""}</p></div></div></div>`;
  }));
  $("#report").innerHTML = `<div class="rcover">${shot ? `<img src="${shot}">` : ""}<div><h2>사전점검 보고서</h2><p>${esc(home.apt || "영통자이센트럴파크 " + PLANS[PLAN_KEY].label)}${home.unit ? " · " + esc(home.unit) : ""}</p><p>점검일 ${esc(home.date || new Date().toLocaleDateString("ko-KR"))}${home.with ? " · 점검자 " + esc(home.with) : ""}</p><p>점검표 ${checkRate()}</p><p>하자 ${items.length}건 · 미접수 ${items.filter(i => i.status === "미접수").length} · 처리완료 ${items.filter(i => i.status === "처리완료").length}</p></div></div>${rows.join("") || `<div class="empty">기록이 없어요.</div>`}
   <p class="fine">AI 의견은 참고용이며 법적 판정이 아닙니다. 기준: 국토교통부 고시 제2026-360호.</p>`;
}

// ── 백업·합치기
async function backup() {
  const photos = {};
  for (const i of items) for (const k of Object.values(i.photos || {})) { const b = await DB.photo(k); if (b) photos[k] = await blobToDataURL(b); }
  const data = JSON.stringify({ app: "cheotjip", v: 1, at: Date.now(), items, photos });
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([data], { type: "application/json" }));
  a.download = `첫집점검_백업_${who}_${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "")}.json`; a.click();
  toast("백업 파일을 받았어요");
}
async function importFile(e) {
  const f = e.target.files[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text()); if (d.app !== "cheotjip") throw 0;
    let n = 0, both = 0;
    for (const raw of d.items || []) {
      const it = clean(raw); if (!it) continue;
      const photos = {};
      for (const [slot, k] of Object.entries(it.photos)) { const u = d.photos?.[k]; if (typeof u === "string" && u.startsWith("data:image/")) photos[k] = await (await fetch(u)).blob(); else delete it.photos[slot]; }
      const mine = items.find(x => x.id === it.id);
      if (mine && (mine.upd || mine.at) === (it.upd || it.at)) continue;            // 같은 판
      if (mine) {                                                                    // 양쪽에서 고친 건: 둘 다 남긴다
        const copyId = it.id + "_" + (it.by || "x") + (it.upd || it.at);
        if (items.some(x => x.id === copyId)) continue;
        const moved = {}; for (const [slot, k] of Object.entries(it.photos)) { const nk = copyId + "_" + slot; if (photos[k]) moved[nk] = photos[k]; it.photos[slot] = nk; }
        it.id = copyId; it.no = it.no + "(합침)"; await DB.saveItem(it, moved); both++;
      } else { await DB.saveItem(it, photos); }
      n++;
    }
    items = await DB.all(); refresh(); toast(`${n}건 합쳤어요${both ? ` · 양쪽에서 고친 ${both}건은 둘 다 남겼어요` : ""}`);
  } catch { toast("첫집점검 백업 파일이 아니에요"); }
  e.target.value = "";
}
// 가져온 기록 검사: 모르는 칸·이상한 값은 버린다
function clean(r) {
  if (!r || typeof r !== "object" || typeof r.id !== "string" || !/^[\w-]{4,80}$/.test(r.id)) return null;
  const s = (v, n = 300) => String(v ?? "").slice(0, n);
  const photos = {}; for (const k of ["far", "near", "x1", "x2"]) if (typeof r.photos?.[k] === "string") photos[k] = s(r.photos[k], 120);
  return { id: r.id, no: s(r.no, 20), plan: PLANS[r.plan] ? r.plan : undefined, sticker: s(r.sticker, 20), room: ROOMS.includes(r.room) ? r.room : ROOMS[0], surf: s(r.surf, 10), part: s(r.part, 20),
    where: s(r.where, 120), pos: Array.isArray(r.pos) && r.pos.length === 3 && r.pos.every(Number.isFinite) ? r.pos : null, photos,
    card: CARD[r.card] ? r.card : null, ai: r.ai && CARD[r.ai.card] ? { card: r.ai.card, confidence: +r.ai.confidence || 0, seen: s(r.ai.seen, 200), where: s(r.ai.where, 80), alt: CARD[r.ai.alt] ? r.ai.alt : "none" } : null,
    kind: ["지적", "확인 필요"].includes(r.kind) ? r.kind : "지적", status: STATUS_OK.includes(r.status) ? r.status : "미접수",
    memo: s(r.memo, 1000), measure: s(r.measure, 60), by: s(r.by, 2), at: +r.at || Date.now(), upd: +r.upd || +r.at || Date.now() };
}
function st(i) { return STATUS_OK.includes(i.status) ? i.status : "미접수"; }

// ── 방별 점검표
function checkRate() {
  const all = Object.values(window.CHECK).reduce((a, v) => a + v.length, 0);
  const done = Object.values(checks).filter(Boolean).length; return `${done}/${all} 확인`;
}
function openCheck() {
  const room = house.mode === "room" && house._room ? house._room : null;
  const secs = room ? [...(window.CHECK_MAP[room] || []), ...window.CHECK_MAP._전체] : Object.keys(window.CHECK);
  const draw = () => {
    $("#ck-body").innerHTML = `<p class="muted">${room ? esc(room) + " 점검 순서예요." : "집 전체 점검 순서예요. 방 안으로 들어가면 그 방 것만 보여요."} 이상 없으면 체크, 하자가 있으면 「기록」을 눌러요. · ${checkRate()}</p>` +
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
boot();
