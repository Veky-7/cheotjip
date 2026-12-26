// 첫집점검 — 3D 우리 집 (three.js)
// 평면 숫자는 plans.js 에 있다(C·B·A 타입) — 고른 타입은 폰에 기억하고, 바꾸면 화면을 다시 연다.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { CUR, PLAN_KEY } from "./plans.js";

export const WALL_H = 2.4;          // 천장고 2.4m(우물천장 2.5m) — 분양 자료
const DOLL = 0.42;                  // 인형의 집 보기에서 벽 높이 비율
const T = 0.1;                      // 벽 두께
const WET = new Set(["가족욕실", "부부욕실", "다용도실", "발코니·실외기실", "현관", "현관창고"]);

export const PLAN = CUR.rooms;
export { PLAN_KEY };
const WINS = CUR.wins;
const W = CUR.W, D = CUR.D, CX = W / 2, CZ = D / 2;
const DIRNAME = { S: "남쪽", N: "북쪽", W: "서쪽", E: "동쪽" };
const near = (a, b) => Math.abs(a - b) < 0.02;
// 벽 없이 이어진 곳(분양 평면도 C·B·A 공통): 거실·주방·복도는 한 공간, 현관은 복도로 트임
// 같은 이름 칸이라도 현관·다용도실·발코니의 나머지 칸은 설비 기둥·따로 막힌 칸이라 열지 않는다
const LDK = new Set(["거실", "주방", "복도"]), MERGE = new Set(["안방", "베타룸"]);
const isOpen = (a, b) => (LDK.has(a) && LDK.has(b)) || (a === b && MERGE.has(a)) || (a === "현관" && b === "복도") || (a === "복도" && b === "현관");
// 벽 한 면에서 트인 구간을 뺀 나머지 [시작, 끝] 들
function solidParts(name, dk, line, a, b) {
  const side = { S: [4, 1, 3], N: [2, 1, 3], W: [3, 2, 4], E: [1, 2, 4] }[dk];   // 맞은편 칸의 [맞닿는 변, 시작, 끝]
  let parts = [[a, b]];
  for (const q of PLAN) {
    if (!isOpen(name, q[0]) || !near(q[side[0]], line)) continue;
    parts = parts.flatMap(([s, e]) => [[s, Math.min(e, q[side[1]])], [Math.max(s, q[side[2]]), e]].filter(p => p[1] - p[0] > 0.05));
  }
  return parts;
}
// 이 방 벽(방향·벽선·범위)에 걸린 창
function winsOn(name, dir, line, a, b) { return WINS.filter(w => w[0] === dir && w[4] === name && near(w[1], line) && w[2] > a && w[2] < b); }

export class House {
  constructor(host, onPick) {
    this.host = host; this.onPick = onPick; this.mode = "doll"; this.pins = new Map();
    const w = host.clientWidth, h = host.clientHeight;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    host.appendChild(this.renderer.domElement);
    this.labels = new CSS2DRenderer(); this.labels.setSize(w, h);
    Object.assign(this.labels.domElement.style, { position: "absolute", inset: "0", pointerEvents: "none" });
    host.appendChild(this.labels.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#e9edf2");
    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.05, 200);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.12;
    this.controls.addEventListener("change", () => this.render());
    this.loader = new THREE.TextureLoader();
    this.walls = new THREE.Group(); this.ceilings = new THREE.Group(); this.pickables = [];
    // 평면도 그림과 같은 방향(서쪽=왼쪽)으로 보이게 좌우를 뒤집은 「집」 묶음 — 좌표는 평면도 그대로 쓴다
    this.world = new THREE.Group(); this.world.scale.x = -1; this.world.position.x = W; this.scene.add(this.world);
    this.world.add(this.walls, this.ceilings);
    this._lights(); this._build(); this.dollView();
    this._events();
    new ResizeObserver(() => this.resize()).observe(host);
    new RGBELoader().load("assets/kiara_interior_1k.hdr", (hdr) => {
      const pm = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pm.fromEquirectangular(hdr).texture; hdr.dispose(); pm.dispose();
      this.scene.environmentIntensity = 0.55; this.render();
    });
  }

  tex(name, rx, ry, srgb = true) {
    const t = this.loader.load(`assets/tex/${name}`, () => this.render());
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry);
    t.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }
  canvasTex(kind, w, d) {
    const key = kind; this._ct = this._ct || {};
    if (!this._ct[key]) {
      const c = document.createElement("canvas"); c.width = c.height = 512; const g = c.getContext("2d");
      const spec = { paper: ["#f6f5f2", 0, 0, 1.0], walltile: ["#f3f3f1", 2, 1, 0.6], floortile: ["#cfd0cf", 2, 2, 0.6], stone: ["#8f8f8c", 1, 1, 0.6] }[kind];
      const [base, nx, ny] = spec; g.fillStyle = base; g.fillRect(0, 0, 512, 512);
      const img = g.getImageData(0, 0, 512, 512); const a = img.data;
      for (let i = 0; i < a.length; i += 4) { const n = (Math.random() - 0.5) * (kind === "paper" ? 7 : kind === "stone" ? 22 : 9); a[i] += n; a[i + 1] += n; a[i + 2] += n; }
      g.putImageData(img, 0, 0);
      if (nx) { g.strokeStyle = kind === "stone" ? "#6d6d6a" : "#d9d9d6"; g.lineWidth = 4;
        for (let i = 0; i <= nx; i++) { g.beginPath(); g.moveTo(i * 512 / nx, 0); g.lineTo(i * 512 / nx, 512); g.stroke(); }
        for (let j = 0; j <= ny; j++) { g.beginPath(); g.moveTo(0, j * 512 / ny); g.lineTo(512, j * 512 / ny); g.stroke(); } }
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = this.renderer.capabilities.getMaxAnisotropy(); this._ct[key] = t;
    }
    const t = this._ct[key].clone(); t.needsUpdate = true; const size = this._ctSize[kind]; t.repeat.set(w / size[0], d / size[1]); return t;
  }
  mat(kind, w, d) {
    this._ctSize = { paper: [1.2, 1.2], walltile: [0.6, 0.6], floortile: [0.6, 0.6], stone: [0.6, 0.6] };
    if (this._ctSize[kind]) {
      return new THREE.MeshStandardMaterial({ map: this.canvasTex(kind, w, d), roughness: kind === "paper" ? 0.92 : 0.35, metalness: 0,
        normalMap: kind === "paper" ? this.tex("white_plaster_02_nor_gl_1k.jpg", w / 2, d / 2, false) : null, normalScale: new THREE.Vector2(0.25, 0.25) });
    }
    const S = { wood: ["laminate_floor_02", 1.6], tile: ["floor_tiles_06", 0.6], marble: ["marble_01", 1.2], plaster: ["white_plaster_02", 2.0] }[kind];
    const [n, s] = S; const rx = w / s, ry = d / s;
    const m = new THREE.MeshStandardMaterial({
      map: this.tex(`${n}_diff_1k.jpg`, rx, ry), normalMap: this.tex(`${n}_nor_gl_1k.jpg`, rx, ry, false),
      roughnessMap: this.tex(`${n}_rough_1k.jpg`, rx, ry, false), roughness: 1
    });
    if (kind === "plaster") { m.color = new THREE.Color("#f4f2ee"); m.normalScale = new THREE.Vector2(0.35, 0.35); }
    return m;
  }

  _lights() {
    const sun = new THREE.DirectionalLight("#fff4e6", 2.6);
    sun.position.set(CX - 4, 9, -8); sun.target.position.set(CX, 0, CZ);
    sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
    const sh = Math.max(W, D) / 2 + 2; Object.assign(sun.shadow.camera, { left: -sh, right: sh, top: sh, bottom: -sh, near: 1, far: 30 });
    sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
    this.scene.add(sun, sun.target);
    this.scene.add(new THREE.HemisphereLight("#ffffff", "#c9c1b5", 0.55));
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ color: "#dfe4ea", roughness: 1 }));
    ground.rotation.x = -Math.PI / 2; ground.position.set(CX, -0.02, CZ); ground.receiveShadow = true;
    this.scene.add(ground);
  }

  _build() {
    for (const [name, x0, z0, x1, z1] of PLAN) {
      const w = x1 - x0, d = z1 - z0, wet = WET.has(name);
      const entry = name.startsWith("현관"), floorKind = entry ? "stone" : wet ? "floortile" : "wood";
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(w, d), this.mat(floorKind, w, d));
      floor.rotation.x = -Math.PI / 2; floor.position.set(x0 + w / 2, 0, z0 + d / 2); floor.receiveShadow = true;
      floor.userData = { room: name, surf: "바닥", part: entry ? "석재" : wet ? "타일" : "바닥재", box: [x0, z0, x1, z1] };
      this.world.add(floor); this.pickables.push(floor);

      const ceil = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ color: "#fbfaf8", roughness: 0.95, side: THREE.DoubleSide }));
      ceil.rotation.x = Math.PI / 2; ceil.position.set(x0 + w / 2, WALL_H, z0 + d / 2);
      ceil.userData = { room: name, surf: "천장", part: "천장", box: [x0, z0, x1, z1] };
      this.ceilings.add(ceil); this.pickables.push(ceil);

      // 벽 4면(방마다 안쪽 면) — 이름: 남(창)/북/서/동
      const sides = [
        ["S", x0 + w / 2, z0 + T / 2, 0, z0, x0, x1], ["N", x0 + w / 2, z1 - T / 2, 0, z1, x0, x1],
        ["W", x0 + T / 2, z0 + d / 2, 1, x0, z0, z1], ["E", x1 - T / 2, z0 + d / 2, 1, x1, z0, z1]
      ];
      for (const [dk, cx, cz, rot, line, a, b] of sides) {
        const dir = DIRNAME[dk], ws = winsOn(name, dk, line, a, b);
        const kind = wet && !entry ? "walltile" : "paper";
        for (const [s0, s1] of solidParts(name, dk, line, a, b)) {
        const L = s1 - s0, mid = (s0 + s1) / 2, wx = rot ? cx : mid, wz = rot ? mid : cz;
        const m = this.mat(kind, L, WALL_H);
        const wall = new THREE.Mesh(new THREE.BoxGeometry(rot ? T : L, WALL_H, rot ? L : T), m);
        wall.position.set(wx, WALL_H / 2, wz); wall.castShadow = true; wall.receiveShadow = true;
        wall.userData = { room: name, surf: "벽", dir: ws.length ? dir + "(창)" : dir, part: wet && !entry ? "타일" : "도배", box: [x0, z0, x1, z1], rot };
        this.walls.add(wall); this.pickables.push(wall);
        // 걸레받이
        if (!wet || entry) {
          const sk = new THREE.Mesh(new THREE.BoxGeometry(rot ? T + 0.02 : L - 0.02, 0.08, rot ? L - 0.02 : T + 0.02), new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.5 }));
          sk.position.set(wx, 0.04, wz); sk.userData = { ...wall.userData, part: "걸레받이", skirt: true };
          this.walls.add(sk); this.pickables.push(sk);
        }
        }
        for (const wn of ws) this._window(dk, rot ? cx : wn[2], rot ? wn[2] : cz, wn[3], name);
      }
      // 방 이름표
      const big = PLAN.filter(q => q[0] === name).sort((m, n) => (n[3] - n[1]) * (n[4] - n[2]) - (m[3] - m[1]) * (m[4] - m[2]))[0];
      if (big[1] !== x0 || big[2] !== z0) continue;          // 같은 이름 방은 가장 넓은 칸에만 이름표
      const el = document.createElement("div"); el.className = "roomtag"; el.textContent = name;
      const lab = new CSS2DObject(el); lab.position.set(x0 + w / 2, 0.05, z0 + d / 2); this.world.add(lab);
    }
    this._fixtures();
  }

  _window(dk, cx, cz, len, room) {
    const dirName = DIRNAME[dk] + "(창)", inward = { S: [0, 1], N: [0, -1], W: [1, 0], E: [-1, 0] }[dk];
    const g = new THREE.Group();
    const glass = new THREE.Mesh(new THREE.BoxGeometry(len, 1.55, 0.02),
      new THREE.MeshPhysicalMaterial({ color: "#cfe3f2", roughness: 0.05, metalness: 0, transmission: 0.6, transparent: true, opacity: 0.55 }));
    glass.position.y = 0.6 + 0.78;
    const frameM = new THREE.MeshStandardMaterial({ color: "#f7f7f5", roughness: 0.4 });
    const bar = (w, h, x, y) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.07), frameM); b.position.set(x, y, 0); b.castShadow = true; g.add(b); };
    bar(len + 0.1, 0.06, 0, 0.6); bar(len + 0.1, 0.06, 0, 2.16); bar(0.06, 1.6, -len / 2, 1.38); bar(0.06, 1.6, len / 2, 1.38); bar(0.05, 1.56, 0, 1.38);
    g.add(glass); g.position.set(cx + 0.06 * inward[0], 0, cz + 0.06 * inward[1]);
    if (inward[0]) g.rotation.y = Math.PI / 2;
    g.children.forEach(c => { c.userData = { room, surf: "벽", dir: dirName, part: "창호", win: true }; });
    this.walls.add(g); g.children.forEach(c => this.pickables.push(c));
  }

  _fixtures() {
    const M = {
      white: new THREE.MeshStandardMaterial({ color: "#fafafa", roughness: 0.25 }),
      wood: new THREE.MeshStandardMaterial({ color: "#d9cbb6", roughness: 0.6 }),
      dark: new THREE.MeshStandardMaterial({ color: "#3b3f45", roughness: 0.35 }),
      glass: new THREE.MeshPhysicalMaterial({ color: "#e8f1f6", transmission: 0.7, transparent: true, opacity: 0.4, roughness: 0.05 })
    };
    for (const [m, w, h, d, x, y, z, room] of CUR.fix) {
      const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), M[m]); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true;
      o.userData = WET.has(room) && !room.startsWith("현관") ? { room, surf: "설비", part: "위생기구" } : { room, surf: "가구", part: "가구" };
      this.walls.add(o); this.pickables.push(o);
    }
  }

  dollView() {
    this.mode = "doll"; this.walls.scale.y = DOLL; this.ceilings.visible = false;
    this.host.classList.remove("inroom"); this.camera.fov = 42; this.camera.updateProjectionMatrix();
    const far = Math.max(1, 1.95 * (0.56 / this.camera.aspect) * (W / 11.8));   // 좁은 화면·넓은 타입일수록 멀리서
    this.camera.position.set(CX + 1.2 * far, 12.5 * far, -7.5 * far); this.controls.target.set(CX, 0, CZ + 0.4);
    Object.assign(this.controls, { minDistance: 6, maxDistance: 60, maxPolarAngle: 1.25, minPolarAngle: 0.15, enablePan: true });
    this.controls.update(); this.render();
  }
  roomView(name) {
    const r = PLAN.find(p => p[0] === name); if (!r) return;
    this._room = name; const [, x0, z0, x1, z1] = r; const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    this.mode = "room"; this.walls.scale.y = 1; this.ceilings.visible = true;
    this.host.classList.add("inroom"); this.camera.fov = 68; this.camera.updateProjectionMatrix();
    this.controls.target.set(W - cx, 1.3, cz);
    this.camera.position.set(W - cx - 0.01, 1.45, cz + 0.4);   // 창(남쪽)을 바라보며 시작
    Object.assign(this.controls, { minDistance: 0.2, maxDistance: 0.6, maxPolarAngle: 2.6, minPolarAngle: 0.4, enablePan: false });
    this.controls.update(); this.render();
  }

  _events() {
    let down = null;
    const el = this.renderer.domElement;
    el.addEventListener("pointerdown", e => { down = [e.clientX, e.clientY]; });
    el.addEventListener("pointerup", e => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
      const r = el.getBoundingClientRect();
      const p = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      const ray = new THREE.Raycaster(); ray.setFromCamera(p, this.camera);
      const hits = ray.intersectObjects(this.pickables.filter(o => o.visible && (o.parent?.visible ?? true)), false);
      const pin = this._pinHit(ray); if (pin) return this.onPick({ pinId: pin });
      if (!hits.length) return;
      const h = hits[0]; const ud = h.object.userData; if (!ud.room) return;
      const pt = this.world.worldToLocal(h.point.clone());
      const inWalls = this.walls.children.includes(h.object) || this.walls.children.some(g => g.children?.includes(h.object));
      if (inWalls && this.mode === "doll") pt.y = pt.y / DOLL;
      this.onPick({ room: ud.room, surf: ud.surf, part: ud.part, pos: [+pt.x.toFixed(2), +pt.y.toFixed(2), +pt.z.toFixed(2)], where: describe(ud, pt) });
    });
  }
  _pinHit(ray) {
    const objs = [...this.pins.values()].map(p => p.ball);
    const h = ray.intersectObjects(objs, false); return h.length ? h[0].object.userData.pinId : null;
  }

  setPins(items) {
    for (const p of this.pins.values()) { this.world.remove(p.g); }
    this.pins.clear();
    const col = { 미접수: "#e5484d", 접수완료: "#f5a524", 처리중: "#f5a524", 처리완료: "#2fa36b", 오접수: "#8b95a1" };
    for (const it of items) {
      if (!it.pos) continue;
      const g = new THREE.Group();
      const y = this.mode === "doll" && it.surf === "벽" ? it.pos[1] * DOLL : (this.mode === "doll" && it.surf === "천장" ? WALL_H * DOLL : it.pos[1]);
      const ball = new THREE.Mesh(new THREE.SphereGeometry(this.mode === "doll" ? 0.13 : 0.05, 20, 16), new THREE.MeshStandardMaterial({ color: col[it.status] || "#e5484d", roughness: 0.3, emissive: col[it.status] || "#e5484d", emissiveIntensity: 0.25 }));
      ball.position.set(it.pos[0], y + (this.mode === "doll" ? 0.15 : 0), it.pos[2]); ball.userData.pinId = it.id;
      const el = document.createElement("div"); el.className = "pintag"; el.textContent = it.no;
      const lab = new CSS2DObject(el); lab.position.copy(ball.position).add(new THREE.Vector3(0, this.mode === "doll" ? 0.32 : 0.09, 0));
      g.add(ball, lab); this.world.add(g); this.pins.set(it.id, { g, ball, lab });
    }
    this.render();
  }

  resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight; if (!w || !h) return;
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h); this.labels.setSize(w, h); this.render();
  }
  render() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      if (this.controls.update()) this.render();
      const inv = this.camera.matrixWorldInverse; this.camera.updateMatrixWorld();
      for (const p of this.pins.values()) { const v = p.ball.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv); p.lab.visible = v.z < -0.05; }
      this.renderer.render(this.scene, this.camera); this.labels.render(this.scene, this.camera);
    });
  }
  dollSnapshot() {
    const back = this.mode === "room" ? this.controls.target.clone() : null, room = this._room;
    if (back) this.dollView(); const url = this.snapshot(); if (back && room) this.roomView(room); return url;
  }
  snapshot() { this.renderer.render(this.scene, this.camera); return this.renderer.domElement.toDataURL("image/jpeg", 0.85); }
}

// 탭한 자리 → 사람이 읽는 위치 문장
export function describe(ud, pt) {
  const [x0, z0, x1, z1] = ud.box || [0, 0, 1, 1];
  if (ud.surf === "바닥" || ud.surf === "천장") {
    const fz = (pt.z - z0) / (z1 - z0), fx = (pt.x - x0) / (x1 - x0);
    const a = fz < 0.33 ? "창 쪽" : fz > 0.66 ? "안쪽" : "가운데";
    const b = fx < 0.33 ? "왼쪽" : fx > 0.66 ? "오른쪽" : "";
    return `${ud.surf} ${a}${b ? " " + b : ""}`;
  }
  if (ud.surf === "벽") {
    const h = pt.y;
    const lv = ud.skirt ? "걸레받이" : h < 0.15 ? "바닥 가까이" : h < 0.9 ? "아래" : h < 1.6 ? "가운데 높이" : h < 2.1 ? "위" : "천장 가까이";
    let f; // 벽을 바라볼 때 왼쪽→오른쪽
    if (ud.dir.startsWith("남")) f = (x1 - pt.x) / (x1 - x0);
    else if (ud.dir.startsWith("북")) f = (pt.x - x0) / (x1 - x0);
    else if (ud.dir.startsWith("서")) f = (pt.z - z0) / (z1 - z0);
    else f = (z1 - pt.z) / (z1 - z0);
    const lr = f < 0.33 ? "왼쪽" : f > 0.66 ? "오른쪽" : "가운데";
    return `${ud.dir} ${ud.win ? "창" : "벽"} · ${lr} · ${lv}(약 ${Math.max(0, h).toFixed(1)}m)`;
  }
  return ud.part || "";
}
