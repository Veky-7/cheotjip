// 첫집점검 — 3D 우리 집 (three.js)
// 모형 = interior.js(벽·문·창·가구) · 평면 숫자 = plans.js · 빛 = 블렌더로 미리 구운 assets/bake/<타입>.glb + .jpg
// 구운 파일을 못 받으면(첫 오프라인 등) 그 자리에서 만들어 실시간 조명으로 보여 준다.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { CUR, PLAN_KEY } from "./plans.js";
import { buildHouse, WALL_H } from "./interior.js";

const CUT = 1.35;                   // 집 전체 보기: 이 높이에서 수평으로 잘라 내려다본다
export const PLAN = CUR.rooms;
export { PLAN_KEY, WALL_H };
const W = CUR.W, D = CUR.D, CX = W / 2, CZ = D / 2;
const DPR = Math.min(window.devicePixelRatio || 1, 2);
const CAP = "#eef0ec";                // 잘린 벽 단면 — 짙은 바탕 위의 흰 건축 모형처럼
const LM_RANGE = 4;                 // 구운 빛 그림의 최댓값(tools/bake/bake.py 와 같은 수)

export class House {
  constructor(host, onPick, onMode = () => {}) {
    this.host = host; this.onPick = onPick; this.onMode = onMode; this.ratio = this.moveRatio = DPR; this.envs = {}; this.mode = "doll"; this.padT = this.padB = 0; this.pins = new Map();
    const w = host.clientWidth, h = host.clientHeight;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(DPR);
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.localClippingEnabled = true;
    host.appendChild(this.renderer.domElement);
    this.labels = new CSS2DRenderer(); this.labels.setSize(w, h);
    Object.assign(this.labels.domElement.style, { position: "absolute", inset: "0", pointerEvents: "none" });
    host.appendChild(this.labels.domElement);

    this.scene = new THREE.Scene();
    this.bgDoll = new THREE.Color("#0c2423"); this.bgRoom = skyTexture(); this.scene.background = this.bgDoll;
    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.05, 200);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.12;
    this.controls.addEventListener("change", () => { if (this._down) this._touch(); this.render(); });
    this.controls.addEventListener("start", () => { this._down = true; }); this.controls.addEventListener("end", () => { this._down = false; });
    this.loader = new THREE.TextureLoader();
    this.walls = new THREE.Group(); this.ceilings = new THREE.Group(); this.pickables = []; this.mats = {}; this.drawn = []; this.parts = new Map();
    this.picks = new THREE.Group(); this.picks.visible = false;      // 누른 자리를 찾는 조각들 — 그리지는 않는다(그리는 건 재질별로 합친 덩어리)
    this.clip = new THREE.Plane(new THREE.Vector3(0, -1, 0), CUT);
    // 평면도 그림과 같은 방향(서쪽=왼쪽)으로 보이게 좌우를 뒤집은 「집」 묶음 — 좌표는 평면도 그대로 쓴다
    this.world = new THREE.Group(); this.world.scale.x = -1; this.world.position.x = W; this.scene.add(this.world);
    this.world.add(this.walls, this.ceilings, this.picks);
    this._ground(); this._tags(); this.dollView();
    this._events();
    new ResizeObserver(() => this.resize()).observe(host);
    this.pm = new THREE.PMREMGenerator(this.renderer); this.envDoll = this.pm.fromEquirectangular(this.bgRoom).texture;
    this.scene.environment = this.envDoll; this.scene.environmentIntensity = 0.6;
    this.ready = this._load();
  }

  async _load() {
    try {
      const [gltf, lm] = await Promise.all([new GLTFLoader().loadAsync(`assets/bake/${PLAN_KEY}.glb`), this.loader.loadAsync(`assets/bake/${PLAN_KEY}.jpg`)]);
      lm.flipY = false; lm.channel = 1; lm.colorSpace = THREE.SRGBColorSpace; lm.anisotropy = 4; this.lm = lm;
      const ms = []; gltf.scene.updateMatrixWorld(true); gltf.scene.traverse(o => { if (o.isMesh) ms.push(o); });
      for (const o of ms) { let q = o; while (q && !q.userData.ud) q = q.parent; const u = q.userData; o.geometry.applyMatrix4(o.matrixWorld); this._mesh(o.geometry, u.mat, JSON.parse(u.ud), !!u.ceil); }
    } catch (e) {
      console.warn("구운 집을 못 받아 바로 만듭니다", e?.message); this.lm = null; this._lights();
      for (const p of buildHouse(CUR).list) this._mesh(p.geo, p.mat, p.ud, p.ceil);
    }
    // 조각 수백 개를 재질별로 합쳐 그린다(폰에서 가장 큰 짐이 「조각 수」였다)
    for (const { mat, ceil, geos } of this.parts.values()) {
      const names = ["position", "normal", "uv", ...(this.lm ? ["uv1"] : [])];
      const gs = geos.map(g => { const q = g.index ? g.toNonIndexed() : g.clone(); for (const n of Object.keys(q.attributes)) if (!names.includes(n)) q.deleteAttribute(n); for (const n of names) if (!q.attributes[n]) q.setAttribute(n, new THREE.BufferAttribute(new Float32Array(q.attributes.position.count * 2), 2)); return q; });
      const m = new THREE.Mesh(mergeGeometries(gs), this.mat(mat, this.mode)); m.userData.mat = mat; m.castShadow = !ceil && mat !== "glass"; m.receiveShadow = true; (ceil ? this.ceilings : this.walls).add(m); this.drawn.push(m);
    }
    this.parts.clear(); this.loaded = true; this._applyMode(); this.render(); this.warm = this._warm();
  }
  // 「방 안」 화면 준비를 미리 뒤에서 해 둔다 — 안 하면 처음 들어갈 때 몇 초 멈춘다
  async _warm() {
    await new Promise(r => setTimeout(r, 60)); const was = this.mode, rt = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType });
    // 자르기 없는 빈 장면을 먼저 한 번 그린다 — 안 그러면 「자르기 있는 화면」으로 준비돼 방에 들어갈 때 전부 다시 만든다(3초 멈춤의 원인)
    const tiny = new THREE.WebGLRenderTarget(1, 1), blank = new THREE.Scene(), dot = new THREE.Mesh(new THREE.PlaneGeometry(0.001, 0.001), new THREE.MeshBasicMaterial()); dot.frustumCulled = false; blank.add(dot); blank.background = this.bgRoom;
    const prep = (target) => { this.renderer.setRenderTarget(target || tiny); this.renderer.render(blank, this.camera); this.mode = "room"; this._applyMode(true); this.renderer.setRenderTarget(target); const p = this.renderer.compileAsync(this.scene, this.camera); this.renderer.setRenderTarget(null); this.mode = was; this._applyMode(true); return p; };
    try { await prep(null); if (this.mode === was) await prep(rt); } catch { /* 준비 실패해도 들어갈 때 만들어진다 */ }
    rt.dispose(); this.warmed = true; if (this.mode === "room") this._probe();
  }
  _mesh(geo, mat, ud, ceil) {
    const m = new THREE.Mesh(geo); m.userData = ud; m.isCeil = ceil; this.picks.add(m); this.pickables.push(m);
    const k = mat + (ceil ? "|c" : ""); if (!this.parts.has(k)) this.parts.set(k, { mat, ceil, geos: [] }); this.parts.get(k).geos.push(geo);
  }

  tex(name, srgb = true) {
    this.texs ??= {}; if (this.texs[name]) return this.texs[name];
    const t = this.texs[name] = this.loader.load(`assets/tex/${name}`, () => this.render()); t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = this.renderer.capabilities.getMaxAnisotropy(); if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t;
  }
  // [색, 거칠기, 금속, 잘린 단면 색, 그 밖]
  mat(kind, mode) {
    const key = kind + "|" + mode; if (this.mats[key]) return this.mats[key];
    const S = {
      floor: ["#ffffff", 0.55, 0, "#8d7a63", { map: "oak_floor.jpg", normalMap: "laminate_floor_02_nor_gl_1k.jpg", n: 0.35 }],
      bathwall: ["#ffffff", 0.28, 0, CAP, { map: "bath_wall.jpg" }], bathfloor: ["#ffffff", 0.6, 0, CAP, { map: "bath_floor.jpg" }], entry: ["#ffffff", 0.35, 0, CAP, { map: "entry_floor.jpg" }],
      paper: ["#efece6", 0.95, 0, CAP, { normalMap: "white_plaster_02_nor_gl_1k.jpg", n: 0.12 }], ceiling: ["#f6f5f2", 0.95, 0], trim: ["#f7f6f3", 0.5, 0, CAP],
      pvc: ["#f4f4f2", 0.4, 0, "#d9dcdf"], glass: ["#dfeaf0", 0.03, 0, "#dfeaf0", { transparent: true, opacity: 0.16, depthWrite: false }],
      doorframe: ["#f0ede7", 0.45, 0, CAP], door: ["#f3f0ea", 0.42, 0, "#c9c3b8"], doorline: ["#cfc9be", 0.6, 0], maindoor: ["#5b5148", 0.45, 0.2, "#3f3a35"],
      cabinet: ["#ebe7df", 0.42, 0, "#cdc7bc"], cabdark: ["#3a3a3a", 0.7, 0, "#3a3a3a"], counter: ["#dcd9d3", 0.22, 0, "#c4c0b8"], splash: ["#e3dfd8", 0.2, 0, "#c4c0b8"], shelf: ["#d9cdb9", 0.55, 0, "#b9ac96"],
      steel: ["#c9ccce", 0.26, 0.82, "#9a9ea2"], dark: ["#26282b", 0.35, 0.2, "#26282b"], blackglass: ["#17181a", 0.08, 0, "#17181a"], ring: ["#6f7478", 0.4, 0],
      ceramic: ["#f7f7f5", 0.09, 0, "#d9dcdf"], mirror: ["#dfe5e8", 0.02, 1, "#aeb6bb"], lamp: ["#ffffff", 1, 0, "#ffffff", { glow: 1.0 }], glow: ["#fff3dc", 1, 0, "#fff3dc", { glow: 0.9 }]
    }[kind];
    const [color, roughness, metalness, cap = CAP, x = {}] = S;
    const m = new THREE.MeshStandardMaterial({ color, roughness, metalness, transparent: !!x.transparent, opacity: x.opacity ?? 1, depthWrite: x.depthWrite ?? true });
    if (x.map) m.map = this.tex(x.map); if (x.normalMap) { m.normalMap = this.tex(x.normalMap, false); m.normalScale.set(x.n, x.n); }
    if (x.glow) { m.emissive = new THREE.Color(color); m.emissiveIntensity = x.glow; }
    if (this.lm && !x.glow && kind !== "glass") { m.lightMap = this.lm; m.lightMapIntensity = LM_RANGE * Math.PI; m.envMapIntensity = metalness ? 1 : 1; }
    // 구운 빛이 있으면 환경그림은 반짝임(반사)에만 쓴다 · 잘린 면은 속(뒷면)을 단색으로 칠해 막힌 단면처럼 보이게
    const capC = new THREE.Color(cap), baked = !!m.lightMap;
    m.onBeforeCompile = sh => {
      sh.uniforms.capC = { value: capC };
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nuniform vec3 capC;")
        .replace("#include <dithering_fragment>", "#include <dithering_fragment>\n#ifdef DOUBLE_SIDED\n if (!gl_FrontFacing) gl_FragColor = vec4(sRGBTransferOETF(vec4(capC,1.0)).rgb, 1.0);\n#endif");
      if (baked) sh.fragmentShader = sh.fragmentShader.replace("#include <lights_fragment_maps>", THREE.ShaderChunk.lights_fragment_maps.replace(/iblIrradiance \+= getIBLIrradiance\([^;]*;/, ""));
    };
    m.customProgramCacheKey = () => "cj" + baked;
    if (mode === "doll") { m.side = THREE.DoubleSide; m.clippingPlanes = [this.clip]; }
    return (this.mats[key] = m);
  }

  _ground() {
    const g = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshBasicMaterial({ color: "#0c2423", toneMapped: false }));
    g.rotation.x = -Math.PI / 2; g.position.set(CX, -0.03, CZ); this.scene.add(g); this.ground = g;
    // 집 둘레 은은한 빛(그림 한 장)
    const c = document.createElement("canvas"); c.width = c.height = 256; const x = c.getContext("2d"); const gl = x.createRadialGradient(128, 128, 20, 128, 128, 126); gl.addColorStop(0, "rgba(96,168,154,.5)"); gl.addColorStop(1, "rgba(96,168,154,0)"); x.fillStyle = gl; x.fillRect(0, 0, 256, 256);
    const s = new THREE.Mesh(new THREE.PlaneGeometry(W * 1.7, D * 2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, toneMapped: false }));
    s.rotation.x = -Math.PI / 2; s.scale.y = -1; s.material.side = THREE.DoubleSide; s.position.set(CX, -0.02, CZ); this.world.add(s); this.shadow = s;
  }
  _lights() {      // 구운 빛이 없을 때만
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const sun = new THREE.DirectionalLight("#fff4e6", 2.2); sun.position.set(CX - 4, 9, -8); sun.target.position.set(CX, 0, CZ); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
    const sh = Math.max(W, D) / 2 + 2; Object.assign(sun.shadow.camera, { left: -sh, right: sh, top: sh, bottom: -sh, near: 1, far: 30 }); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
    this.scene.add(sun, sun.target, new THREE.HemisphereLight("#ffffff", "#d8d0c4", 1.6));
  }
  _tags() {
    this.tags = [];
    for (const name of new Set(PLAN.map(r => r[0]))) {
      const area = r => (r[3] - r[1]) * (r[4] - r[2]), [, x0, z0, x1, z1] = PLAN.filter(q => q[0] === name).sort((m, n) => area(n) - area(m))[0];   // 가장 넓은 칸에 이름표
      const el = document.createElement("div"); el.className = "roomtag" + (area([0, x0, z0, x1, z1]) < 4.6 ? " small" : ""); el.textContent = name === "발코니·실외기실" ? "발코니" : name;
      const lab = new CSS2DObject(el); lab.position.set((x0 + x1) / 2, 0.3, (z0 + z1) / 2); this.world.add(lab);
    }
  }
  _applyMode(quiet = false) {
    const doll = this.mode === "doll"; this.ceilings.visible = !doll; if (this.shadow) this.shadow.visible = this.ground.visible = doll;
    if (doll) this.scene.environment = this.envDoll;
    this.scene.background = doll ? this.bgDoll : this.bgRoom; this.renderer.toneMappingExposure = doll ? 1.25 : 0.88;
    for (const m of this.drawn) m.material = this.mat(m.userData.mat, this.mode);
    if (!quiet) this.controls.rotateSpeed = 1;
  }

  _doll() {
    this.mode = "doll"; this._applyMode(); this.host.classList.remove("inroom"); this.camera.fov = 32; this._shift(); this.camera.updateProjectionMatrix(); this._drop();
    Object.assign(this.controls, { minDistance: 4, maxDistance: 80, maxPolarAngle: 1.25, minPolarAngle: 0.05, enablePan: true, enableZoom: true });
  }
  dollView() {
    this._doll(); this._room = null;
    const far = Math.max(1.15, 1.95 * (0.56 / this.camera.aspect) * (W / 11.8) * 1.44);   // 좁은 화면·넓은 타입일수록 멀리서
    this.camera.position.set(CX + 0.6 * far, 13.2 * far, -6.2 * far); this.controls.target.set(CX, 0, CZ);
    this.controls.update(); this.render(); this.onMode("doll", null);
  }
  // 위 글·아래 방 사진에 가리지 않게, 집을 남는 자리 한가운데로 옮겨 그린다
  _shift() {
    const w = this.host.clientWidth, h = this.host.clientHeight, y = this.mode === "doll" ? Math.round((this.padB - this.padT) / 2) : 0;
    if (y && w && h) this.camera.setViewOffset(w, h, 0, y, w, h); else this.camera.clearViewOffset();
  }
  pad(t, b) { this.padT = t; this.padB = b; this._shift(); this.render(); }
  // 방 안에서 더 작게 하면 → 그 방을 위에서 통째로 본다
  roomTop(name) {
    const [, x0, z0, x1, z1] = big(name); this._doll(); this._room = name;
    const far = Math.max((x1 - x0 + 1.4) / this.camera.aspect, z1 - z0 + 1.8) / (2 * Math.tan(this.camera.fov * Math.PI / 360)) + 1.5, cx = W - (x0 + x1) / 2, cz = (z0 + z1) / 2;
    this.controls.target.set(cx, 0, cz); this.camera.position.set(cx, far * 0.93, cz - far * 0.36); this.controls.update(); this.render(); this.onMode("top", name);
  }
  // ＋ − 단추 · 두 손가락 · 마우스 휠이 모두 여기로 온다 (k > 1 = 크게)
  zoom(k) {
    if (this.mode === "room") {
      const f = this.camera.fov / k; if (this.camera.fov > this.fovMax - 1 && k < 1) { if (this._room) this.roomTop(this._room); return; }
      this._fov(Math.min(this.fovMax, Math.max(30, f)));
    } else { const t = this.controls.target, v = this.camera.position.clone().sub(t); v.setLength(Math.min(80, Math.max(4, v.length() / k))); this.camera.position.copy(t).add(v); this.controls.update(); }
    this.render();
  }
  _fov(f) { this.camera.fov = f; this.camera.updateProjectionMatrix(); this.controls.rotateSpeed = -f / 360; }      // 음수 = 손가락을 따라 화면이 같이 움직인다(길거리 사진처럼)
  // 방 안: 창(없으면 긴 쪽)을 마주 보는 벽 앞에 서서 시작한다
  roomView(name) {
    const r = big(name); if (!r) return;
    this._room = name; const [, x0, z0, x1, z1] = r, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = x1 - x0, d = z1 - z0;
    this.mode = "room"; this._applyMode(); this._shift();
    this.host.classList.add("inroom"); this._drop();
    this._fov(Math.min(88, Math.max(66, 2 * Math.atan(Math.tan(0.52) / this.camera.aspect) * 180 / Math.PI))); this.fovMax = 104;      // 세로로 긴 폰에서도 옆이 넓게
    const win = CUR.wins.filter(v => v[4] === name).sort((a, b) => b[3] - a[3])[0];
    const dk = name === "주방" ? "N" : win && w > 2 && d > 2 ? win[0] : null; let px, pz, tx, tz;
    const lk = CUR.look?.[name]; if (lk) [px, pz, tx, tz] = lk;
    else if (dk) { const [dx, dz] = { S: [0, -1], N: [0, 1], W: [-1, 0], E: [1, 0] }[dk], back = (dx ? w : d) / 2 - 0.35; px = cx - dx * back + (dx ? 0 : 0.3); pz = cz - dz * back + (dx ? 0.3 : 0); tx = px + dx; tz = pz + dz; if (dx) tz -= 0.12; else tx -= 0.12; }
    else if (name === "현관") { px = cx; pz = z0 + 0.1; tx = cx; tz = z1; }                // 복도 쪽에서 현관문을 본다
    else {                                                                            // 작은 방: 문 앞에 서서 맞은편 구석을 본다
      const on = CUR.doors.filter(v => v[0] === "x" ? (Math.abs(v[1] - x0) < 0.02 || Math.abs(v[1] - x1) < 0.02) && v[2] > z0 && v[2] < z1 : (Math.abs(v[1] - z0) < 0.02 || Math.abs(v[1] - z1) < 0.02) && v[2] > x0 && v[2] < x1)[0];
      const cl = (v, a, b) => Math.min(b - 0.32, Math.max(a + 0.32, v)); px = cl(on ? (on[0] === "x" ? on[1] : on[2]) : x0, x0, x1); pz = cl(on ? (on[0] === "x" ? on[2] : on[1]) : z0, z0, z1);
      if (w > d * 2.2) { tx = px < cx ? x1 : x0; tz = cz; } else { tx = px < cx ? x1 - w * 0.25 : x0 + w * 0.25; tz = pz < cz ? z1 : z0; }
    }
    const L = Math.hypot(tx - px, tz - pz) || 1, ux = (tx - px) / L, uz = (tz - pz) / L;
    this.eye = [W - px, 1.45, pz]; this.controls.target.set(W - px, 1.45, pz);
    Object.assign(this.controls, { minDistance: 0.05, maxDistance: 0.5, maxPolarAngle: 2.7, minPolarAngle: 0.35, enablePan: false, enableZoom: false });
    this.camera.position.set(W - px + ux * 0.1, 1.475, pz - uz * 0.1);
    this.controls.update(); this.render(); this.onMode("room", name);
    clearTimeout(this._pt); this._pt = setTimeout(() => { if (this.loaded && this.warmed && this.mode === "room") this._probe(); }, 350);
  }
  // 거울·수전·유리에 「이 방」이 비치게, 들어갈 때 그 자리에서 한 번 찍는다
  _probe() {
    const n = this._room; if (!this.envs[n]) {
      const rt = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }), cam = new THREE.CubeCamera(0.05, 60, rt);
      cam.position.set(...this.eye); this.scene.environment = this.envDoll; const mk = this.mark?.visible; if (mk) this.mark.visible = false;
      cam.update(this.renderer, this.scene); if (mk) this.mark.visible = true; this.envs[n] = this.pm.fromCubemap(rt.texture); rt.dispose();
    }
    this.scene.environment = this.envs[n].texture; this.render();
  }
  // 고른 자리 표시(파란 점)
  _drop(pt) {
    if (!pt) { if (this.mark) this.mark.visible = false; return; }
    if (!this.mark) { this.mark = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshBasicMaterial({ color: "#0b7a72", toneMapped: false, transparent: true, opacity: 0.9 })); this.scene.add(this.mark); }
    this.mark.position.copy(pt); this.mark.scale.setScalar(Math.max(0.018, this.camera.position.distanceTo(pt) * 0.018)); this.mark.visible = true; this.render();
  }
  _big(n) { const r = big(n); return [r[3] - r[1], r[4] - r[2]]; }
  clearMark() { this._drop(); this.render(); }

  _events() {
    let down = null, gap = 0; const el = this.renderer.domElement, on = new Map();
    const span = () => { const [a, b] = [...on.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
    el.addEventListener("pointerdown", e => { on.set(e.pointerId, [e.clientX, e.clientY]); down = on.size === 1 ? [e.clientX, e.clientY] : null; if (on.size === 2) gap = span(); });
    el.addEventListener("pointermove", e => {
      if (!on.has(e.pointerId)) return; on.set(e.pointerId, [e.clientX, e.clientY]);
      if (on.size === 2 && this.mode === "room" && gap) { const g = span(); if (Math.abs(g - gap) > 2) { const k = g / gap; gap = g; this.zoom(k); if (this.mode !== "room") gap = 0; } }
    });
    const off = e => { on.delete(e.pointerId); if (on.size < 2) gap = 0; }; el.addEventListener("pointercancel", e => { off(e); down = null; });
    el.addEventListener("wheel", e => { if (this.mode === "room") { e.preventDefault(); this.zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.0022)); } }, { passive: false });
    el.addEventListener("pointerup", e => {
      off(e); if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 8) return; down = null;
      const r = el.getBoundingClientRect(), p = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      const ray = new THREE.Raycaster(); ray.setFromCamera(p, this.camera);
      const pin = this._pinHit(ray); if (pin) return this.onPick({ pinId: pin });
      if (this.mode === "doll") {                                    // 위에서 볼 때 누르기 = 그 방으로 들어가기
        const q = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.3), new THREE.Vector3()); if (!q) return;
        const x = W - q.x, z = q.z, hit = PLAN.find(v => x >= v[1] && x <= v[3] && z >= v[2] && z <= v[4]); if (hit) this.roomView(hit[0]); return;
      }
      const h = ray.intersectObjects(this.pickables, false)[0]; if (!h) return; const ud = h.object.userData; if (!ud.room) return;
      const pt = this.world.worldToLocal(h.point.clone()); this._drop(h.point);
      this.onPick({ room: ud.room, surf: ud.surf, part: ud.part, pos: [+pt.x.toFixed(2), +pt.y.toFixed(2), +pt.z.toFixed(2)], where: describe(ud, pt) });
    });
  }
  _pinHit(ray) {
    const objs = [...this.pins.values()].map(p => p.ball);
    const h = ray.intersectObjects(objs, false); return h.length ? h[0].object.userData.pinId : null;
  }

  setPins(items) {
    for (const p of this.pins.values()) { p.lab.element.remove(); this.world.remove(p.g); }
    this.pins.clear();
    const col = { 미접수: "#e5484d", 접수완료: "#f5a524", 처리중: "#f5a524", 처리완료: "#2fa36b", 오접수: "#8b95a1" };
    for (const it of items) {
      if (!it.pos) continue;
      const g = new THREE.Group();
      const y = this.mode === "doll" ? Math.min(it.pos[1], CUT) : it.pos[1];
      const ball = new THREE.Mesh(new THREE.SphereGeometry(this.mode === "doll" ? 0.13 : 0.05, 20, 16), new THREE.MeshStandardMaterial({ color: col[it.status] || "#e5484d", roughness: 0.3, emissive: col[it.status] || "#e5484d", emissiveIntensity: 0.25 }));
      ball.position.set(it.pos[0], y + (this.mode === "doll" ? 0.15 : 0), it.pos[2]); ball.userData.pinId = it.id;
      const el = document.createElement("div"); el.className = "pintag"; el.textContent = it.no;
      const lab = new CSS2DObject(el); lab.position.copy(ball.position).add(new THREE.Vector3(0, this.mode === "doll" ? 0.32 : 0.09, 0));
      g.add(ball, lab); this.world.add(g); this.pins.set(it.id, { g, ball, lab });
    }
    this.render();
  }

  resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight; if (!w || !h || (w === this._w && h === this._h)) return; this._w = w; this._h = h;
    this.camera.aspect = w / h; this._shift(); this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h); this.labels.setSize(w, h); this.render();
  }
  // 움직이는 동안 폰이 버거워하면 그때만 선명도를 낮추고, 멈추면 다시 선명하게
  _touch() {
    const t = performance.now(), dt = t - (this._last || 0); this._last = t; if (dt < 200) { this._avg = (this._avg || 16) * 0.85 + dt * 0.15; if (this._avg > 26 && this.moveRatio > 1) { this.moveRatio = Math.max(1, this.moveRatio - 0.35); this._avg = 16; } }
    this.moving = true; clearTimeout(this._mt); this._mt = setTimeout(() => { this.moving = false; this.render(); }, 160);
  }
  render() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0; const want = this.moving ? this.moveRatio : DPR; if (want !== this.ratio) { this.ratio = want; this.renderer.setPixelRatio(want); }
      if (this.controls.update()) this.render();
      const inv = this.camera.matrixWorldInverse; this.camera.updateMatrixWorld();
      for (const p of this.pins.values()) { const v = p.ball.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv); p.lab.visible = v.z < -0.05; }
      this.renderer.render(this.scene, this.camera); this.labels.render(this.scene, this.camera);
    });
  }
  // 보고서 표지: 화면 크기와 상관없이 가로로 반듯하게 한 장
  dollSnapshot() {
    const room = this.mode === "room" ? this._room : null, pos = this.camera.position.clone(), tg = this.controls.target.clone(), t = this.padT, b = this.padB; this.padT = this.padB = 0;
    this.renderer.setPixelRatio(1); this.renderer.setSize(1120, 700, false); this.camera.aspect = 1.6; this.dollView(); this.camera.position.sub(this.controls.target).multiplyScalar(1.12).add(this.controls.target); this.camera.lookAt(this.controls.target); this.camera.updateMatrixWorld();
    const url = this.snapshot(); this.padT = t; this.padB = b; this.renderer.setPixelRatio(this.ratio = DPR);
    const w = this.host.clientWidth || this._w, h = this.host.clientHeight || this._h; this.renderer.setSize(w, h); this.camera.aspect = w / h; if (room) this.roomView(room); else { this.dollView(); this.camera.position.copy(pos); this.controls.target.copy(tg); this.controls.update(); } return url;
  }
  // 방 사진 한 장(tools/shots.py 가 쓴다)
  snapshot() { this.renderer.render(this.scene, this.camera); return this.renderer.domElement.toDataURL("image/jpeg", 0.85); }
}

const area = r => (r[3] - r[1]) * (r[4] - r[2]);
const big = name => PLAN.filter(p => p[0] === name).sort((m, n) => area(n) - area(m))[0];      // 여러 칸인 방은 가장 넓은 칸

// 방 안에서 창밖으로 보이는 하늘
function skyTexture() {
  const c = document.createElement("canvas"); c.width = 512; c.height = 256; const g = c.getContext("2d"), k = g.createLinearGradient(0, 0, 0, 256);
  k.addColorStop(0, "#9fc3e6"); k.addColorStop(0.48, "#e6f0f8"); k.addColorStop(0.52, "#dfe4e6"); k.addColorStop(1, "#b9c0c2"); g.fillStyle = k; g.fillRect(0, 0, 512, 256);
  const t = new THREE.CanvasTexture(c); t.mapping = THREE.EquirectangularReflectionMapping; t.colorSpace = THREE.SRGBColorSpace; return t;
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
