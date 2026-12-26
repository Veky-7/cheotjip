// 첫집점검 — 집 모형 만들기(벽·문·창·주방·욕실·붙박이장). 화면용(house.js)과 빛 굽기용(tools/bake)이 같이 쓴다.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export const WALL_H = 2.4, DOOR_H = 2.1;      // 천장고 2.4m(우물천장 2.5m) — 분양 자료
const T = 0.1;                                 // 벽 두께(방마다 안쪽 0.1m → 두 방 사이 0.2m)
const WET = new Set(["가족욕실", "부부욕실", "다용도실", "발코니·실외기실"]);
const LDK = new Set(["거실", "주방", "복도"]), MERGE = new Set(["안방", "베타룸"]);
const DIRNAME = { S: "남쪽", N: "북쪽", W: "서쪽", E: "동쪽" };
const ROT = { S: 0, N: Math.PI, W: Math.PI / 2, E: -Math.PI / 2 };
const near = (a, b) => Math.abs(a - b) < 0.02;
// 벽 없이 이어진 곳(분양 평면도 공통): 거실·주방·복도는 한 공간, 현관은 복도로 트임
const isOpen = (a, b) => (LDK.has(a) && LDK.has(b)) || (a === b && MERGE.has(a)) || (a === "현관" && b === "복도") || (a === "복도" && b === "현관");
const TILE = { floor: 1.6, bathwall: 1.2, bathfloor: 1.2, entry: 1.2, paper: 1.6 };   // 재질 한 장의 실제 크기(m)

export function buildHouse(P) {
  const parts = new Map(), I = new THREE.Matrix4(); let M = I;
  const add = (mat, ud, geo, ceil = false) => {
    geo.applyMatrix4(M); if (geo.index) geo = geo.toNonIndexed();
    const p = geo.attributes.position, n = geo.attributes.normal, s = TILE[mat] || 1, uv = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i += 3) {                                         // 재질 좌표 = 실제 길이(면마다 같은 축)
      const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
      for (let j = i; j < i + 3; j++) { const x = p.getX(j), y = p.getY(j), z = p.getZ(j);
        uv[j * 2] = (ay > ax && ay > az ? x : ax > az ? z : x) / s; uv[j * 2 + 1] = (ay > ax && ay > az ? z : y) / s; }
    }
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    const key = mat + "|" + (ceil ? 1 : 0) + "|" + JSON.stringify(ud);
    if (!parts.has(key)) parts.set(key, { mat, ud, ceil, geos: [] }); parts.get(key).geos.push(geo);
  };
  const box = (mat, ud, x0, y0, z0, x1, y1, z1, ceil) => {
    const g = new THREE.BoxGeometry(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0)); g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); add(mat, ud, g, ceil);
  };
  // 모서리를 살짝 둥글린 판(문짝·상판) — 빛이 모서리에 걸려 상자처럼 안 보이게
  const slab = (mat, ud, x0, y0, z0, x1, y1, z1, r = 0.004) => {
    const w = x1 - x0, h = y1 - y0, d = z1 - z0; r = Math.min(r, w / 2.1, h / 2.1, d / 2.1);
    const s = new THREE.Shape(); s.moveTo(-w / 2 + r, -h / 2 + r); s.lineTo(w / 2 - r, -h / 2 + r); s.lineTo(w / 2 - r, h / 2 - r); s.lineTo(-w / 2 + r, h / 2 - r); s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: d - 2 * r, bevelEnabled: true, bevelSize: r, bevelThickness: r, bevelSegments: 1, curveSegments: 1 });
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, z0 + r); add(mat, ud, g);
  };
  const cyl = (mat, ud, r, x0, y0, z0, x1, y1, z1, seg = 12) => {
    const a = new THREE.Vector3(x0, y0, z0), b = new THREE.Vector3(x1, y1, z1), L = a.distanceTo(b), g = new THREE.CylinderGeometry(r, r, L, seg);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize())); g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); add(mat, ud, g);
  };
  const tube = (mat, ud, pts, r) => add(mat, ud, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), false, "catmullrom", 0.35), 18, r, 10));
  // 둥근 그릇(변기·세면대·욕조): 테두리 고리들을 이어 붙인다. 고리 = [y, 반폭x, 반폭z, 네모정도 n, z이동]
  const loft = (mat, ud, rings, seg = 40) => {
    const pos = [], idx = [];
    rings.forEach(([y, a, b, n, dz = 0]) => { for (let i = 0; i < seg; i++) { const t = -i / seg * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
      pos.push(a * Math.sign(c) * Math.abs(c) ** (2 / n), y, dz + b * Math.sign(s) * Math.abs(s) ** (2 / n)); } });
    for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < seg; i++) { const j = (i + 1) % seg, a = k * seg + i, b = k * seg + j, c = a + seg, d = b + seg; idx.push(a, b, c, b, d, c); }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); add(mat, ud, g);
  };

  // ── 바닥·천장·벽
  const winsOn = (name, dk, line, a, b) => P.wins.filter(w => w[0] === dk && w[4] === name && near(w[1], line) && w[2] > a && w[2] < b);
  const doorsOn = (axis, line, a, b) => P.doors.filter(d => d[0] === axis && near(d[1], line) && d[2] > a && d[2] < b);
  const kinds = new Map();
  for (const [name, x0, z0, x1, z1] of P.rooms) {
    const wet = WET.has(name), entry = name.startsWith("현관"), bx = [x0, z0, x1, z1];
    const fg = new THREE.PlaneGeometry(x1 - x0, z1 - z0); fg.rotateX(-Math.PI / 2); fg.translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
    add(entry ? "entry" : wet ? "bathfloor" : "floor", { room: name, surf: "바닥", part: entry ? "석재" : wet ? "타일" : "바닥재", box: bx }, fg);
    const cg = new THREE.PlaneGeometry(x1 - x0, z1 - z0); cg.rotateX(Math.PI / 2); cg.translate((x0 + x1) / 2, WALL_H, (z0 + z1) / 2);
    add("ceiling", { room: name, surf: "천장", part: "천장", box: bx }, cg, true);
    for (const [dk, line, a, b] of [["S", z0, x0, x1], ["N", z1, x0, x1], ["W", x0, z0, z1], ["E", x1, z0, z1]]) {
      const side = { S: [4, 1, 3], N: [2, 1, 3], W: [3, 2, 4], E: [1, 2, 4] }[dk], axis = dk === "S" || dk === "N" ? "z" : "x";
      let seg = [[a, b, 0, 0]];                                                     // [시작, 끝, 시작이 트인 끝인가, 끝이 트인 끝인가]
      const cut = (c, d) => { seg = seg.flatMap(([s, e, p, q]) => d <= s + 0.02 || c >= e - 0.02 ? [[s, e, p, q]] : [[s, Math.min(e, c), p, 1], [Math.max(s, d), e, 1, q]].filter(v => v[1] - v[0] > 0.03)); };
      for (const q of P.rooms) {
        if (q[0] === name && q[1] === x0 && q[2] === z0) continue;
        if (!isOpen(name, q[0]) || !near(q[side[0]], line)) continue;
        let free = [[q[side[1]], q[side[2]]]];
        for (const [ax, l, c, d] of P.closed) if (ax === axis && near(l, line)) free = free.flatMap(([s, e]) => d <= s || c >= e ? [[s, e]] : [[s, Math.min(e, c)], [Math.max(s, d), e]].filter(v => v[1] - v[0] > 0.03));
        for (const [c, d] of free) cut(c, d);
      }
      const key = [name, dk, line.toFixed(2)].join("|"); if (!kinds.has(key)) kinds.set(key, { name, dk, line, axis, wet, segs: [] }); kinds.get(key).segs.push(...seg);
    }
  }
  for (const { name, dk, line, axis, wet, segs } of kinds.values()) {
    segs.sort((p, q) => p[0] - q[0]);                                                // 같은 방의 이어진 벽은 하나로
    const runs = []; for (const s of segs) { const l = runs[runs.length - 1]; if (l && s[0] - l[1] < 0.03) { l[1] = Math.max(l[1], s[1]); l[3] = s[3]; } else runs.push([...s]); }
    const inw = dk === "S" || dk === "W" ? 1 : -1;
    for (const [s, e, op0, op1] of runs) {
      const a = s - (op0 ? T : 0), b = e + (op1 ? T : 0), wins = winsOn(name, dk, line, s, e), doors = doorsOn(axis, line, s, e);
      const bx = axis === "z" ? [s, line, e, line] : [line, s, line, e], dir = DIRNAME[dk] + (wins.length ? "(창)" : "");
      const base = { room: name, surf: "벽", dir, box: bx };
      const wud = { ...base, part: wet ? "타일" : "도배" }, mat = wet ? "bathwall" : "paper";
      // (벽을 따라 u, 높이 y, 벽선에서 안쪽으로 v) → 집 좌표
      const wb = (m, ud, u0, y0, v0, u1, y1, v1, f = box) => { const p = [line + inw * v0, line + inw * v1].sort((x, y) => x - y); u0 > u1 && ([u0, u1] = [u1, u0]);
        axis === "z" ? f(m, ud, u0, y0, p[0], u1, y1, p[1]) : f(m, ud, p[0], y0, u0, p[1], y1, u1); };
      const holes = [...wins.map(w => ({ c: w[2], w: w[3], lo: w[5], hi: w[6], win: 1 })), ...doors.map(d => ({ c: d[2], w: d[3], lo: 0, hi: d[4] === "open" ? 2.2 : DOOR_H, kind: d[4] }))].sort((p, q) => p.c - q.c);
      let u = a;
      for (const h of [...holes, null]) {
        const c0 = h ? h.c - h.w / 2 : b;
        if (c0 - u > 0.005) { wb(mat, wud, u, 0, 0, c0, WALL_H, T); if (!wet) wb("trim", { ...base, part: "걸레받이", skirt: true }, u, 0, T, c0, 0.07, T + 0.01); }
        if (!h) break;
        const c1 = h.c + h.w / 2; u = c1;
        wb(mat, wud, c0, h.hi, 0, c1, WALL_H, T);
        if (h.lo > 0.02) { wb(mat, wud, c0, 0, 0, c1, h.lo, T); if (!wet) wb("trim", { ...base, part: "걸레받이", skirt: true }, c0, 0, T, c1, 0.07, T + 0.01); }
        if (h.win || h.kind === "glass") {                                            // 창: 틀 + 두 짝 미서기 + 유리 + 손잡이
          const ud = { ...base, dir: DIRNAME[dk] + "(창)", part: "창호", win: true }, lo = Math.max(h.lo, 0.02), F = 0.045, v0 = 0.0, mid = h.c;
          for (const r of [[c0, lo, c1, lo + F], [c0, h.hi - F, c1, h.hi], [c0, lo, c0 + F, h.hi], [c1 - F, lo, c1, h.hi]]) wb("pvc", ud, r[0], r[1], v0, r[2], r[3], T + 0.012);
          [[c0 + F, mid + 0.03, 0.055], [mid - 0.03, c1 - F, 0.02]].forEach(([p, q, v], i) => { const S = 0.055;
            for (const r of [[p, lo + F, q, lo + F + S], [p, h.hi - F - S, q, h.hi - F], [p, lo + F, p + S, h.hi - F], [q - S, lo + F, q, h.hi - F]]) wb("pvc", ud, r[0], r[1], v, r[2], r[3], v + 0.03);
            wb("glass", ud, p + S, lo + F + S, v + 0.012, q - S, h.hi - F - S, v + 0.018);
            if (!i) wb("steel", ud, q - 0.035, (lo + h.hi) / 2 - 0.09, v + 0.03, q - 0.018, (lo + h.hi) / 2 + 0.09, v + 0.042); });
          if (h.lo > 0.3 && !wet) wb("trim", { ...ud, part: "창대" }, c0 - 0.02, h.lo - 0.025, 0.02, c1 + 0.02, h.lo, T + 0.03, slab);
        } else {                                                                      // 문: 문틀(벽보다 살짝 나옴) + 문짝 + 손잡이
          const ud = { ...base, part: "문" }, C = 0.055, fr = "doorframe";
          wb(fr, ud, c0 - 0.03, 0, 0, c0 + C - 0.03, h.hi + 0.025, T + 0.012); wb(fr, ud, c1 - C + 0.03, 0, 0, c1 + 0.03, h.hi + 0.025, T + 0.012); wb(fr, ud, c0 - 0.03, h.hi - 0.03, 0, c1 + 0.03, h.hi + 0.025, T + 0.012);
          if (h.kind !== "open") {
            const p = c0 + C - 0.03 + 0.003, q = c1 - C + 0.03 - 0.003, main = h.kind === "main", top = h.hi - 0.033, hx = p + 0.065, dm = main ? "maindoor" : "door";
            wb(dm, ud, p, 0.008, 0, q, top, 0.04, slab);
            if (!main) { wb("doorline", ud, p + 0.14, 0.008, 0.04, p + 0.146, top, 0.0406); }                       // 세로 홈 한 줄
            const pt = (uu, y, v) => axis === "z" ? [uu, y, line + inw * v] : [line + inw * v, y, uu];
            if (main) { wb("dark", ud, hx - 0.03, 0.92, 0.04, hx + 0.03, 1.28, 0.06, slab); cyl("steel", ud, 0.009, ...pt(hx, 0.96, 0.085), ...pt(hx, 1.12, 0.085)); }
            else { cyl("steel", ud, 0.026, ...pt(hx, 1.0, 0.04), ...pt(hx, 1.0, 0.048), 20); cyl("steel", ud, 0.008, ...pt(hx, 1.0, 0.045), ...pt(hx, 1.0, 0.088)); cyl("steel", ud, 0.0085, ...pt(hx - 0.008, 1.0, 0.084), ...pt(hx + 0.115, 1.0, 0.084)); }
          }
        }
      }
      if (!wet) wb("trim", { ...base, part: "몰딩" }, a, WALL_H - 0.03, T, b, WALL_H, T + 0.015, (m, ud, ...r) => box(m, ud, ...r, true));
    }
  }
  // 설비 기둥: 꽉 찬 벽 덩어리
  for (const [x0, z0, x1, z1] of P.solids) box("paper", { room: "", surf: "", part: "" }, x0 + 0.005, 0, z0 + 0.005, x1 - 0.005, WALL_H, z1 - 0.005);
  // 천장 조명(방마다 가장 넓은 칸)
  const lamps = [];
  for (const name of new Set(P.rooms.map(r => r[0]))) {
    const r = P.rooms.filter(q => q[0] === name).sort((m, n) => (n[3] - n[1]) * (n[4] - n[2]) - (m[3] - m[1]) * (m[4] - m[2]))[0], [, x0, z0, x1, z1] = r, w = x1 - x0, d = z1 - z0, area = w * d;
    const list = name === "거실" ? [[0.5, 0.5, 1.2, 0.8]] : name === "복도" ? [[0.2, 0.5, 0.2, 0.2], [0.5, 0.5, 0.2, 0.2], [0.8, 0.5, 0.2, 0.2]] : name === "주방" ? [[0.6, 0.55, 1.2, 0.3], [0.55, 0.12, 0.2, 0.2]] : area > 5 ? [[0.5, 0.5, 0.55, 0.55]] : [[0.5, 0.5, 0.22, 0.22]];
    const at = P.lampAt?.[name]; if (at) { list.length = 0; for (const [x, z] of at) list.push([(x - x0) / w, (z - z0) / d, 0.2, 0.2]); }
    for (const [fx, fz, lw, ld] of list) { const cx = x0 + w * fx, cz = z0 + d * fz, ud = { room: name, surf: "천장", part: "조명", box: [x0, z0, x1, z1] };
      box("trim", ud, cx - lw / 2 - 0.012, WALL_H - 0.045, cz - ld / 2 - 0.012, cx + lw / 2 + 0.012, WALL_H, cz + ld / 2 + 0.012, true); box("lamp", ud, cx - lw / 2, WALL_H - 0.05, cz - ld / 2, cx + lw / 2, WALL_H - 0.044, cz + ld / 2, true);
      lamps.push([cx, cz, lw, ld, list.length > 1 ? area / list.length : area]); }
  }

  // ── 붙박이·설비: 등지는 벽면 가운데가 원점, +z = 방 쪽, x = 벽을 따라
  const fx = {
    run(o, ud, w) { // 주방 하부장 + 상판 + (상부장) + 싱크/쿡탑
      const L = o.len / 2, D = 0.6, n = Math.max(2, Math.round(o.len / 0.55)), s = o.len / n;
      box("cabdark", ud, -L, 0, 0, L, 0.1, D - 0.06); box("cabinet", ud, -L, 0.1, 0, L, 0.83, D - 0.02);
      for (let i = 0; i < n; i++) { const a = -L + i * s; if (i % 3 === 1) { slab("cabinet", ud, a + 0.0015, 0.475, D - 0.02, a + s - 0.0015, 0.8, D); slab("cabinet", ud, a + 0.0015, 0.1, D - 0.02, a + s - 0.0015, 0.472, D); } else slab("cabinet", ud, a + 0.0015, 0.1, D - 0.02, a + s - 0.0015, 0.8, D); }
      const sk = o.sink != null ? w(o.sink) : null, tud = { ...ud, part: "상판" };
      if (sk == null) slab("counter", tud, -L, 0.83, 0, L, 0.86, D + 0.03);
      else { const a = sk - 0.38, b = sk + 0.38;                                      // 상판에 실제로 구멍을 내고 싱크볼을 넣는다
        slab("counter", tud, -L, 0.83, 0, a, 0.86, D + 0.03); slab("counter", tud, b, 0.83, 0, L, 0.86, D + 0.03); box("counter", tud, a, 0.83, 0, b, 0.86, 0.13); box("counter", tud, a, 0.83, 0.53, b, 0.86, D + 0.028);
        const M0 = M, su = { ...ud, surf: "설비", part: "싱크" }; M = M0.clone().multiply(new THREE.Matrix4().makeTranslation(sk, 0, 0.33));
        loft("steel", su, [[0.855, 0.385, 0.205, 14], [0.863, 0.385, 0.205, 14], [0.863, 0.365, 0.185, 12], [0.85, 0.36, 0.18, 10], [0.66, 0.345, 0.168, 8], [0.655, 0.04, 0.04, 2], [0.65, 0.038, 0.038, 2], [0.65, 0.001, 0.001, 2]]);
        M = M0; cyl("steel", su, 0.022, sk, 0.86, 0.075, sk, 0.9, 0.075, 18); tube("steel", su, [[sk, 0.88, 0.075], [sk, 1.12, 0.075], [sk, 1.2, 0.13], [sk, 1.17, 0.24], [sk, 1.12, 0.26]], 0.011); cyl("steel", su, 0.006, sk + 0.02, 0.9, 0.075, sk + 0.09, 0.93, 0.075); }
      const su0 = { ...ud, surf: "벽", part: "주방 벽 타일", dir: o._dir, box: o._box }, wn = P.wins.find(v => v[4] === ud.room && v[0] === o._dk), g0 = wn ? [w(wn[2] - wn[3] / 2), w(wn[2] + wn[3] / 2)].sort((a, b) => a - b) : null;
      const sp = (a, b, y) => { a = Math.max(a, -L); b = Math.min(b, L); if (b - a > 0.02) box("splash", su0, a, 0.86, 0, b, y, 0.008); };      // 창 있는 자리는 창턱 아래까지만
      if (g0) { sp(-L, g0[0] - 0.03, 1.54); sp(g0[0] - 0.03, g0[1] + 0.03, wn[5] - 0.03); sp(g0[1] + 0.03, L, 1.54); } else sp(-L, L, 1.54);
      const ck = o.cook != null ? w(o.cook) : null;
      if (ck != null) { const cu = { ...ud, surf: "설비", part: "쿡탑" }; slab("blackglass", cu, ck - 0.3, 0.86, 0.06, ck + 0.3, 0.867, 0.57);
        for (const [x, z, r] of [[-0.15, 0.2, 0.08], [0.15, 0.2, 0.09], [0, 0.42, 0.105]]) { const g = new THREE.RingGeometry(r - 0.004, r, 36); g.rotateX(-Math.PI / 2); g.translate(ck + x, 0.8675, z); add("ring", cu, g); }
        const hu = { ...ud, surf: "설비", part: "후드" }; slab("steel", hu, ck - 0.3, 1.5, 0, ck + 0.3, 1.545, 0.42); box("cabdark", hu, ck - 0.24, 1.496, 0.05, ck + 0.24, 1.5, 0.38); }
      if (o.upper) { const G = o.upperGap ? o.upperGap.map(w).sort((a, b) => a - b) : null, U = 0.33;
        for (const [a, b] of G ? [[-L, G[0]], [G[1], L]] : [[-L - (o.corner || 0), L]]) { if (b - a < 0.15) continue; const m = Math.max(1, Math.round((b - a) / 0.55)), t = (b - a) / m;
          box("cabinet", ud, a, 1.55, 0, b, 2.3, U - 0.02); box("cabinet", ud, a, 2.3, 0, b, WALL_H, U - 0.03); for (let i = 0; i < m; i++) slab("cabinet", ud, a + i * t + 0.0015, 1.535, U - 0.02, a + (i + 1) * t - 0.0015, 2.3, U);
          box("glow", { ...ud, part: "하부등" }, a + 0.05, 1.543, 0.05, b - 0.05, 1.55, 0.075); } }
    },
    island(o, ud) { const L = o.len / 2, D = 0.62, n = Math.round(o.len / 0.55), s = o.len / n;
      box("cabdark", ud, -L, 0, 0.03, L - 0.02, 0.1, D - 0.06); box("cabinet", ud, -L, 0.1, 0.02, L - 0.02, 0.83, D - 0.02); slab("cabinet", ud, -L, 0, 0, L - 0.02, 0.83, 0.02); slab("cabinet", ud, L - 0.02, 0, 0, L, 0.83, D);
      for (let i = 0; i < n; i++) slab("cabinet", ud, -L + i * s + 0.0015, 0.1, D - 0.02, -L + (i + 1) * s - 0.0215 * (i === n - 1) - 0.0015, 0.8, D);
      slab("counter", { ...ud, part: "상판" }, -L, 0.83, -0.02, L + 0.02, 0.86, D + 0.03); },
    tall(o, ud) { const L = o.len / 2, D = o.d, H = 2.3, a = -L, f = 1.0; // 냉장고장(빈 칸) + 키큰장
      const n = 2, s = (o.len - f) / n; box("cabdark", ud, a, 0, 0, L, 0.08, D - 0.05);
      box("cabinet", ud, a, 0.08, 0, L - f, H, D - 0.02); for (let i = 0; i < n; i++) { slab("cabinet", ud, a + i * s + 0.0015, 0.08, D - 0.02, a + (i + 1) * s - 0.0015, 1.38, D); slab("cabinet", ud, a + i * s + 0.0015, 1.384, D - 0.02, a + (i + 1) * s - 0.0015, H, D); }
      slab("cabinet", ud, L - 0.02, 0, 0, L, H, D); box("cabinet", ud, L - f, 1.85, 0, L - 0.02, H, D - 0.02); for (const k of [0, 1]) slab("cabinet", ud, L - f + k * 0.49 + 0.0015, 1.85, D - 0.02, L - f + (k + 1) * 0.49 - 0.0015, H, D); box("cabinet", ud, L - f, 0, 0, L - 0.02, 1.85, 0.01);
      box("cabinet", ud, a, H, 0, L, WALL_H, D - 0.03); },
    shoe(o, ud) { const L = o.len / 2, D = 0.36, n = Math.round(o.len / 0.45), s = o.len / n; // 아래가 뜬 신발장 + 띠 조명
      box("cabinet", ud, -L, 0.2, 0, L, 2.3, D - 0.02); box("cabinet", ud, -L, 2.3, 0, L, WALL_H, D - 0.03); for (let i = 0; i < n; i++) slab("cabinet", ud, -L + i * s + 0.0015, 0.2, D - 0.02, -L + (i + 1) * s - 0.0015, 2.3, D); box("glow", { ...ud, part: "하부등" }, -L + 0.05, 0.193, 0.06, L - 0.05, 0.2, 0.085); },
    shelf(o, ud) { const L = o.len / 2, D = 0.4, H = o.h, n = Math.max(1, Math.round(o.len / 0.8)), s = (o.len - 0.02) / n; // 시스템 선반
      for (let i = 0; i <= n; i++) slab("shelf", ud, -L + i * s, 0, 0, -L + i * s + 0.02, H, D); box("shelf", ud, -L, 0, 0, L, H, 0.008);
      const dress = ud.room === "드레스룸"; for (let i = 0; i < n; i++) { const a = -L + i * s + 0.02, b = a + s - 0.02;
        for (const y of dress ? (i % 2 ? [0.08, 0.45, 0.82, 1.9, H - 0.02] : [0.08, 1.9, H - 0.02]) : [0.08, 0.48, 0.88, 1.28, 1.68, H - 0.02]) slab("shelf", ud, a, y, 0.008, b, y + 0.02, D - 0.005);
        if (dress) { cyl("steel", ud, 0.0125, a, 1.82, D / 2, b, 1.82, D / 2); if (i % 2) for (const y of [0.1, 0.47]) slab("cabinet", ud, a + 0.002, y + 0.002, D - 0.02, b - 0.002, y + 0.345, D - 0.002); } } },
    vanity(o, ud) { const L = o.len / 2; slab("counter", ud, -L, 0.72, 0, L, 0.75, 0.45); box("cabinet", ud, -L, 0.56, 0, L, 0.72, 0.42); const n = 2, s = o.len / n; for (let i = 0; i < n; i++) slab("cabinet", ud, -L + i * s + 0.0015, 0.57, 0.42, -L + (i + 1) * s - 0.0015, 0.715, 0.44);
      slab("cabinet", ud, -L, 0, 0, -L + 0.02, 0.72, 0.42); slab("cabinet", ud, L - 0.02, 0, 0, L, 0.72, 0.42); slab("mirror", { ...ud, part: "거울" }, -L + 0.06, 0.95, 0, L - 0.06, 1.95, 0.02); box("glow", { ...ud, part: "거울등" }, -L + 0.06, 1.955, 0, L - 0.06, 1.97, 0.03); },
    toilet(o, ud) { const u = { ...ud, part: "변기" }; box("bathwall", { ...ud, part: "젠다이" }, -0.38, 0, 0, 0.38, 1.0, 0.14); slab("counter", { ...ud, part: "젠다이" }, -0.38, 1.0, 0, 0.38, 1.02, 0.15);
      loft("ceramic", u, [[0, 0.125, 0.24, 3, 0.42], [0.02, 0.13, 0.245, 3, 0.42], [0.2, 0.135, 0.25, 2.8, 0.43], [0.34, 0.175, 0.28, 2.5, 0.46], [0.395, 0.185, 0.29, 2.4, 0.465], [0.4, 0.18, 0.285, 2.4, 0.465], [0.4, 0.001, 0.001, 2, 0.465]]);
      loft("ceramic", u, [[0.402, 0.183, 0.235, 2.4, 0.52], [0.405, 0.188, 0.24, 2.4, 0.52], [0.43, 0.188, 0.24, 2.4, 0.52], [0.442, 0.175, 0.226, 2.4, 0.52], [0.444, 0.001, 0.001, 2, 0.52]]);   // 뚜껑
      loft("ceramic", u, [[0.3, 0.185, 0.085, 7, 0.23], [0.5, 0.188, 0.088, 7, 0.23], [0.515, 0.18, 0.08, 6, 0.23], [0.517, 0.001, 0.001, 2, 0.23]]); cyl("steel", u, 0.02, 0, 0.515, 0.23, 0, 0.521, 0.23, 20);
      cyl("steel", { ...ud, part: "휴지걸이" }, 0.008, 0.2, 0.75, 0.2, 0.33, 0.75, 0.2); cyl("steel", { ...ud, part: "휴지걸이" }, 0.008, 0.33, 0.75, 0.14, 0.33, 0.75, 0.2); },
    sink(o, ud) { const u = { ...ud, part: "세면대" }; box("bathwall", { ...ud, part: "젠다이" }, -0.38, 0, 0, 0.38, 1.0, 0.14); slab("counter", { ...ud, part: "젠다이" }, -0.38, 1.0, 0, 0.38, 1.02, 0.15);
      loft("ceramic", u, [[0.55, 0.13, 0.12, 3, 0.3], [0.68, 0.24, 0.19, 5, 0.33], [0.72, 0.275, 0.215, 7, 0.36], [0.82, 0.28, 0.22, 8, 0.36], [0.832, 0.274, 0.214, 8, 0.36], [0.832, 0.245, 0.155, 5, 0.385], [0.82, 0.235, 0.145, 4.5, 0.385], [0.73, 0.19, 0.11, 3.4, 0.385], [0.71, 0.05, 0.04, 2, 0.385], [0.708, 0.022, 0.022, 2, 0.385]]);
      cyl("steel", u, 0.022, 0, 0.7085, 0.385, 0, 0.712, 0.385, 18); loft("ceramic", u, [[0, 0.1, 0.09, 4, 0.24], [0.56, 0.12, 0.1, 4, 0.26]]);
      const f = { ...ud, part: "수전" }; cyl("steel", f, 0.022, 0, 0.83, 0.2, 0, 0.94, 0.2, 18); tube("steel", f, [[0, 0.92, 0.2], [0, 0.945, 0.24], [0, 0.94, 0.32], [0, 0.925, 0.335]], 0.012); slab("steel", f, -0.01, 0.942, 0.17, 0.01, 0.952, 0.27);
      const m = { ...ud, part: "거울장" }; box("cabinet", m, -0.38, 1.15, 0, 0.38, 1.95, 0.13); for (const k of [0, 1]) slab("mirror", m, -0.38 + k * 0.38 + 0.0015, 1.15, 0.13, k * 0.38 - 0.0015, 1.95, 0.147); box("glow", m, -0.36, 1.143, 0.02, 0.36, 1.15, 0.04); },
    tub(o, ud) { const L = o.len / 2, W = 0.35, u = { ...ud, part: "욕조" };
      loft("ceramic", u, [[0, L, W, 60, W], [0.53, L, W, 60, W], [0.545, L - 0.008, W - 0.008, 50, W], [0.545, L - 0.075, W - 0.065, 7, W], [0.53, L - 0.088, W - 0.078, 6, W], [0.3, L - 0.14, W - 0.105, 5, W], [0.16, L - 0.2, W - 0.13, 4.5, W], [0.13, L - 0.28, W - 0.17, 4, W], [0.125, 0.001, 0.001, 2, W]], 64);
      const f = { ...ud, part: "수전" }; cyl("steel", f, 0.02, -L + 0.1, 0.545, 0.2, -L + 0.1, 0.66, 0.2, 18); tube("steel", f, [[-L + 0.1, 0.64, 0.2], [-L + 0.14, 0.67, 0.2], [-L + 0.24, 0.65, 0.2]], 0.014);
      const s = { ...ud, part: "샤워기" }; cyl("steel", s, 0.009, -L + 0.3, 1.1, 0.045, -L + 0.3, 1.95, 0.045); cyl("steel", s, 0.05, -L + 0.3, 1.86, 0.12, -L + 0.3, 1.875, 0.125, 24); cyl("steel", s, 0.009, -L + 0.3, 1.88, 0.045, -L + 0.3, 1.875, 0.12); },
    shower(o, ud) { const L = o.len / 2, g = { ...ud, part: "샤워 칸막이" }, s = { ...ud, part: "샤워기" };
      slab("glass", g, -L, 0.02, 0.9, L - 0.42, 2.0, 0.908, 0.002); cyl("steel", g, 0.008, -L, 2.0, 0.904, L - 0.42, 2.0, 0.904); box("steel", g, -L, 0, 0.892, L - 0.42, 0.025, 0.916);
      cyl("steel", s, 0.01, 0, 1.0, 0.05, 0, 2.05, 0.05); tube("steel", s, [[0, 2.03, 0.05], [0, 2.1, 0.12], [0, 2.09, 0.32], [0, 2.04, 0.34]], 0.01); cyl("steel", s, 0.11, 0, 2.02, 0.34, 0, 2.032, 0.34, 32); slab("steel", s, -0.13, 0.98, 0.01, 0.13, 1.03, 0.06);
      box("steel", { ...ud, surf: "바닥", part: "배수구" }, 0.12, 0, 0.35, 0.24, 0.004, 0.47); }
  };
  for (const [kind, dk, x, z, o, room] of P.fix) {
    M = new THREE.Matrix4().makeRotationY(ROT[dk]).setPosition(x, 0, z);
    const w = v => dk === "S" ? v - x : dk === "N" ? x - v : dk === "W" ? z - v : v - z;           // 집 좌표 → 벽을 따라 잰 값
    const wetSet = WET.has(room), ud = { room, surf: wetSet ? "설비" : "가구", part: kind === "shelf" ? "선반" : kind === "vanity" ? "화장대" : kind === "shoe" ? "신발장" : wetSet ? "위생기구" : "주방가구" };
    const L = (o.len || 0) / 2; fx[kind]({ ...o, _dk: dk, _dir: DIRNAME[dk], _box: dk === "S" || dk === "N" ? [x - L, z, x + L, z] : [x, z - L, x, z + L] }, ud, w);
    M = I;
  }

  return { lamps, list: [...parts.values()].map(({ mat, ud, ceil, geos }) => ({ mat, ud, ceil, geo: geos.length > 1 ? mergeGeometries(geos) : geos[0] })) };
}
