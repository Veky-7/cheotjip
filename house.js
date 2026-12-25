// 첫집점검 — 3D 우리 집 (three.js)
// 🔴 평면은 「표준 84㎡ 4베이 임시 평면」이다. 영통자이센트럴파크 84A 실제 도면을 받으면 PLAN 만 바꾼다.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";

export const WALL_H = 2.3;          // 실제 천장고(m)
const DOLL = 0.42;                  // 인형의 집 보기에서 벽 높이 비율
const T = 0.1;                      // 벽 두께
const WET = new Set(["공용욕실", "안방욕실", "다용도실", "발코니·실외기실", "현관"]);

// [이름, x0, z0, x1, z1] — z0=창(남쪽) 쪽
export const PLAN = [
  ["침실3", 0, 0, 2.5, 3.3], ["침실2", 2.5, 0, 5.1, 3.3], ["거실", 5.1, 0, 8.9, 4.4], ["안방", 8.9, 0, 12.2, 3.6],
  ["복도", 0, 3.3, 5.1, 4.6], ["공용욕실", 0, 4.6, 2.3, 6.8], ["현관", 2.3, 4.6, 5.1, 8.8], ["발코니·실외기실", 0, 6.8, 2.3, 8.8],
  ["주방", 5.1, 4.4, 8.9, 7.6], ["다용도실", 5.1, 7.6, 8.9, 8.8], ["드레스룸", 8.9, 3.6, 12.2, 5.4],
  ["안방욕실", 8.9, 5.4, 12.2, 7.4], ["발코니·실외기실", 8.9, 7.4, 12.2, 8.8]
];
const FRONT = new Set(["침실3", "침실2", "거실", "안방"]);
const CX = 6.1, CZ = 4.4;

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
    this.scene.add(this.walls, this.ceilings);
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
    Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 30 });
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
      const floorKind = name === "현관" ? "stone" : wet ? "floortile" : "wood";
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(w, d), this.mat(floorKind, w, d));
      floor.rotation.x = -Math.PI / 2; floor.position.set(x0 + w / 2, 0, z0 + d / 2); floor.receiveShadow = true;
      floor.userData = { room: name, surf: "바닥", part: wet || name === "현관" ? (name === "현관" ? "석재" : "타일") : "바닥재", box: [x0, z0, x1, z1] };
      this.scene.add(floor); this.pickables.push(floor);

      const ceil = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ color: "#fbfaf8", roughness: 0.95, side: THREE.DoubleSide }));
      ceil.rotation.x = Math.PI / 2; ceil.position.set(x0 + w / 2, WALL_H, z0 + d / 2);
      ceil.userData = { room: name, surf: "천장", part: "천장", box: [x0, z0, x1, z1] };
      this.ceilings.add(ceil); this.pickables.push(ceil);

      // 벽 4면(방마다 안쪽 면) — 이름: 남(창)/북/서/동
      const sides = [
        ["남쪽", x0 + w / 2, z0 + T / 2, w, 0], ["북쪽", x0 + w / 2, z1 - T / 2, w, 0],
        ["서쪽", x0 + T / 2, z0 + d / 2, d, 1], ["동쪽", x1 - T / 2, z0 + d / 2, d, 1]
      ];
      for (const [dir, cx, cz, len, rot] of sides) {
        const kind = wet && name !== "현관" ? "walltile" : "paper";
        const m = this.mat(kind, len, WALL_H);
        const wall = new THREE.Mesh(new THREE.BoxGeometry(rot ? T : len, WALL_H, rot ? len : T), m);
        wall.position.set(cx, WALL_H / 2, cz); wall.castShadow = true; wall.receiveShadow = true;
        const front = dir === "남쪽" && FRONT.has(name);
        wall.userData = { room: name, surf: "벽", dir: front ? "남쪽(창)" : dir, part: wet ? "타일" : "도배", box: [x0, z0, x1, z1], rot };
        this.walls.add(wall); this.pickables.push(wall);
        // 걸레받이
        if (!wet) {
          const sk = new THREE.Mesh(new THREE.BoxGeometry(rot ? T + 0.02 : len - 0.02, 0.08, rot ? len - 0.02 : T + 0.02), new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.5 }));
          sk.position.set(cx, 0.04, cz); sk.userData = { ...wall.userData, part: "걸레받이", skirt: true };
          this.walls.add(sk); this.pickables.push(sk);
        }
        if (front) this._window(cx, cz, len * 0.72, name);
      }
      // 방 이름표
      const el = document.createElement("div"); el.className = "roomtag"; el.textContent = name;
      const lab = new CSS2DObject(el); lab.position.set(x0 + w / 2, 0.05, z0 + d / 2); this.scene.add(lab);
    }
    this._fixtures();
  }

  _window(cx, cz, len, room) {
    const g = new THREE.Group();
    const glass = new THREE.Mesh(new THREE.BoxGeometry(len, 1.55, 0.02),
      new THREE.MeshPhysicalMaterial({ color: "#cfe3f2", roughness: 0.05, metalness: 0, transmission: 0.6, transparent: true, opacity: 0.55 }));
    glass.position.y = 0.6 + 0.78;
    const frameM = new THREE.MeshStandardMaterial({ color: "#f7f7f5", roughness: 0.4 });
    const bar = (w, h, x, y) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.07), frameM); b.position.set(x, y, 0); b.castShadow = true; g.add(b); };
    bar(len + 0.1, 0.06, 0, 0.6); bar(len + 0.1, 0.06, 0, 2.16); bar(0.06, 1.6, -len / 2, 1.38); bar(0.06, 1.6, len / 2, 1.38); bar(0.05, 1.56, 0, 1.38);
    g.add(glass); g.position.set(cx, 0, cz + 0.06);
    glass.userData = { room, surf: "벽", dir: "남쪽(창)", part: "창호", win: true };
    g.children.forEach(c => { if (!c.userData.room) c.userData = { room, surf: "벽", dir: "남쪽(창)", part: "창호", win: true }; });
    this.walls.add(g); g.children.forEach(c => this.pickables.push(c));
  }

  _fixtures() {
    const white = new THREE.MeshStandardMaterial({ color: "#fafafa", roughness: 0.25 });
    const wood = new THREE.MeshStandardMaterial({ color: "#d9cbb6", roughness: 0.6 });
    const dark = new THREE.MeshStandardMaterial({ color: "#3b3f45", roughness: 0.35 });
    const add = (geo, m, x, y, z, ud) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; o.userData = ud; this.walls.add(o); this.pickables.push(o); return o; };
    // 주방: 북쪽 벽 하부장 + 상판 + 아일랜드
    add(new THREE.BoxGeometry(3.4, 0.86, 0.6), wood, 7.0, 0.43, 7.25, { room: "주방", surf: "가구", part: "가구" });
    add(new THREE.BoxGeometry(3.4, 0.03, 0.62), dark, 7.0, 0.875, 7.25, { room: "주방", surf: "가구", part: "가구" });
    add(new THREE.BoxGeometry(2.0, 0.9, 0.9), wood, 7.0, 0.45, 5.6, { room: "주방", surf: "가구", part: "가구" });
    // 공용욕실: 변기·세면대·욕조
    add(new THREE.BoxGeometry(0.4, 0.42, 0.65), white, 0.35, 0.21, 6.35, { room: "공용욕실", surf: "설비", part: "위생기구" });
    add(new THREE.BoxGeometry(0.55, 0.15, 0.45), white, 1.4, 0.82, 6.5, { room: "공용욕실", surf: "설비", part: "위생기구" });
    add(new THREE.BoxGeometry(1.5, 0.55, 0.75), white, 1.0, 0.275, 5.05, { room: "공용욕실", surf: "설비", part: "위생기구" });
    // 안방욕실: 변기·세면대·샤워부스
    add(new THREE.BoxGeometry(0.4, 0.42, 0.65), white, 11.8, 0.21, 7.0, { room: "안방욕실", surf: "설비", part: "위생기구" });
    add(new THREE.BoxGeometry(0.55, 0.15, 0.45), white, 9.6, 0.82, 7.15, { room: "안방욕실", surf: "설비", part: "위생기구" });
    add(new THREE.BoxGeometry(1.0, 2.0, 0.02), new THREE.MeshPhysicalMaterial({ color: "#e8f1f6", transmission: 0.7, transparent: true, opacity: 0.4, roughness: 0.05 }), 11.6, 1.0, 5.9, { room: "안방욕실", surf: "설비", part: "위생기구" });
    // 붙박이장·신발장
    add(new THREE.BoxGeometry(3.1, 2.2, 0.6), wood, 10.55, 1.1, 3.95, { room: "드레스룸", surf: "가구", part: "가구" });
    add(new THREE.BoxGeometry(0.4, 2.2, 2.6), wood, 4.85, 1.1, 7.2, { room: "현관", surf: "가구", part: "가구" });
  }

  dollView() {
    this.mode = "doll"; this.walls.scale.y = DOLL; this.ceilings.visible = false;
    this.host.classList.remove("inroom"); this.camera.fov = 42; this.camera.updateProjectionMatrix();
    const far = this.camera.aspect < 0.8 ? 1.95 : 1.0;
    this.camera.position.set(CX + 1.2 * far, 12.5 * far, -7.5 * far); this.controls.target.set(CX, 0, CZ + 0.4);
    Object.assign(this.controls, { minDistance: 6, maxDistance: 40, maxPolarAngle: 1.25, minPolarAngle: 0.15, enablePan: true });
    this.controls.update(); this.render();
  }
  roomView(name) {
    const r = PLAN.find(p => p[0] === name); if (!r) return;
    this._room = name; const [, x0, z0, x1, z1] = r; const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    this.mode = "room"; this.walls.scale.y = 1; this.ceilings.visible = true;
    this.host.classList.add("inroom"); this.camera.fov = 68; this.camera.updateProjectionMatrix();
    this.controls.target.set(cx, 1.3, cz);
    this.camera.position.set(cx + 0.01, 1.45, cz + 0.4);   // 창(남쪽)을 바라보며 시작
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
      const pt = h.point.clone();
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
    for (const p of this.pins.values()) { this.scene.remove(p.g); }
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
      g.add(ball, lab); this.scene.add(g); this.pins.set(it.id, { g, ball, lab });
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
    else if (ud.dir === "북쪽") f = (pt.x - x0) / (x1 - x0);
    else if (ud.dir === "서쪽") f = (pt.z - z0) / (z1 - z0);
    else f = (z1 - pt.z) / (z1 - z0);
    const lr = f < 0.33 ? "왼쪽" : f > 0.66 ? "오른쪽" : "가운데";
    return `${ud.dir} ${ud.win ? "창" : "벽"} · ${lr} · ${lv}(약 ${Math.max(0, h).toFixed(1)}m)`;
  }
  return ud.part || "";
}
