"""3단계: 면(빛 좌표 섬)마다 따로 남은 얼룩을 펴고 앱이 읽는 JPG·GLB 로 담는다. python tools/bake/pack.py 작업폴더 C
옆 섬의 색이 섞이지 않게 섬 번호를 보고 같은 섬 안에서만 섞는다. 그림자 같은 큰 경계는 남고 잔 얼룩만 사라진다(rolling guidance)."""
import sys, json, struct, pathlib, numpy as np, cv2
wd, k = pathlib.Path(sys.argv[1]), sys.argv[2]; out = pathlib.Path(__file__).resolve().parents[2] / "assets/bake"; out.mkdir(parents=True, exist_ok=True); RANGE = 4.0
b = (wd / f"{k}_uv.glb").read_bytes(); jl = struct.unpack("<I", b[12:16])[0]; J = json.loads(b[20:20 + jl]); B = bytearray(b[28 + jl:])
def acc(i):
    a = J["accessors"][i]; v = J["bufferViews"][a["bufferView"]]; n = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}[a["type"]]; t = {5126: np.float32, 5123: np.uint16, 5125: np.uint32, 5121: np.uint8}[a["componentType"]]
    return np.frombuffer(B, t, a["count"] * n, v.get("byteOffset", 0) + a.get("byteOffset", 0)).reshape(a["count"], n)
raw = np.load(wd / f"{k}_lm.npy").astype(np.float32); dn = np.load(wd / f"{k}_dn.npy").astype(np.float32); N = raw.shape[0]; ID = np.zeros((N, N), np.int32); nid = 0
for nd in J["nodes"]:
    if "mesh" not in nd or nd.get("extras", {}).get("mat") in ("glass", "lamp", "glow"): continue
    for p in J["meshes"][nd["mesh"]]["primitives"]:
        uv = acc(p["attributes"]["TEXCOORD_1"]); ix = acc(p["indices"]).reshape(-1, 3).astype(np.int64)
        _, key = np.unique(np.round(uv * N * 4).astype(np.int64) @ np.array([1 << 20, 1]), return_inverse=True); key = key.ravel(); par = np.arange(key.max() + 1)   # 같은 빛 좌표 = 이어진 면
        def root(x):
            while par[x] != x: par[x] = par[par[x]]; x = par[x]
            return x
        T = key[ix]
        for t in T: r = root(t[0]); par[root(t[1])] = r; par[root(t[2])] = root(r)
        # 한 칸도 안 되는 가는 면(걸레받이 윗면 등)은 제 빛을 못 받는다 → 맞닿은 면 중 가장 밝은(=밖으로 보이는) 한 면의 빛을 빌려 쓴다
        big = np.ones(len(uv), bool)
        if nd["extras"]["mat"] == "trim":
            rt = np.array([root(x) for x in range(len(par))])[key]; px = uv * N; pos = acc(p["attributes"]["POSITION"]); L = {}
            for q in np.unique(rt):
                w = np.where(rt == q)[0]; lo, hi = px[w].min(0), px[w].max(0); y0, x0 = np.floor(lo[::-1]).astype(int); y1, x1 = np.ceil(hi[::-1]).astype(int) + 1
                L[q] = (w, min(hi - lo), float(np.median(raw[y0:y1, x0:x1].max(2))), (lo + hi) / 2)
            uv = uv.copy(); good = [q for q in L if L[q][1] >= 1.5]
            for q, (w, sz, _, _) in L.items():
                if sz >= 1.5 or not good: continue
                D = {g: np.sqrt(((pos[L[g][0]][None] - pos[w][:, None]) ** 2).sum(2)) for g in good}; near = min(d.min(1).max() for d in D.values()); g = max((g for g in good if D[g].min(1).max() < near + .003), key=lambda g: L[g][2])
                n = L[g][0][D[g].argmin(1)]; d = L[g][3] - px[n]; uv[w] = (px[n] + d / np.maximum(np.hypot(d[:, 0], d[:, 1]), 1e-6)[:, None]) / N; big[w] = False
            uv = uv.astype(np.float32); a = J["accessors"][p["attributes"]["TEXCOORD_1"]]; o = J["bufferViews"][a["bufferView"]].get("byteOffset", 0) + a.get("byteOffset", 0); B[o:o + uv.nbytes] = uv.tobytes()
        ids = {}
        for t, tri in zip(T, ix):
            r = root(t[0])
            if not big[tri[0]]: continue
            if r not in ids: nid += 1; ids[r] = nid
            cv2.fillPoly(ID, [np.round((uv[tri] * N - .5) * 16).astype(np.int32)], ids[r], cv2.LINE_8, 4)
ok = (raw.max(2) > 1e-5) & (ID > 0); print(k, "섬", nid, "덮인 비율", round(float(ok.mean()), 2))
R = 7; off = [(dy, dx) for dy in range(-R, R + 1) for dx in range(-R, R + 1) if dy * dy + dx * dx <= R * R]
src = np.log1p(np.minimum(dn, 6) * 6); P = lambda x: np.pad(x, [(R, R), (R, R)] + [(0, 0)] * (x.ndim - 2)); S, IDp, OKp = P(src), P(np.where(ok, ID, 0)), None
def run(guide, ss, sr):
    num = np.zeros_like(src); den = np.zeros((N, N), np.float32); Gp = None if guide is None else P(guide)
    for dy, dx in off:
        s = np.s_[R + dy:R + dy + N, R + dx:R + dx + N]; w = ((IDp[s] == ID) & (ID > 0)).astype(np.float32) * np.float32(np.exp(-(dy * dy + dx * dx) / (2 * ss * ss)))
        if Gp is not None: w *= np.exp(-(Gp[s] - guide) ** 2 / np.float32(2 * sr * sr))
        num += S[s] * w[..., None]; den += w
    return num / np.maximum(den, 1e-6)[..., None], den > 1e-6
g, has = run(None, 3.2, 1)
for sr in (.16, .11, .08): g, has = run(g.mean(2), 5.0, sr)
f = np.where(has[..., None], np.expm1(g) / 6, 0).astype(np.float32); m = has.astype(np.float32)
for _ in range(8):                                                                     # 섬 바깥으로 색을 번져 이음매 선을 막는다
    c = cv2.blur(f * m[..., None], (3, 3)); w = cv2.blur(m, (3, 3)); n = (m == 0) & (w > 1e-4); f[n] = c[n] / w[n][:, None]; m[n] = 1
f[m == 0] = np.median(f[has], 0); x = np.clip(f / RANGE, 0, 1); x = np.where(x <= .0031308, x * 12.92, 1.055 * x ** (1 / 2.4) - .055)
_, j = cv2.imencode(".jpg", (x[..., ::-1] * 255 + .5).astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, 92, cv2.IMWRITE_JPEG_SAMPLING_FACTOR, cv2.IMWRITE_JPEG_SAMPLING_FACTOR_444]); (out / f"{k}.jpg").write_bytes(j.tobytes()); (out / f"{k}.glb").write_bytes(b[:28 + jl] + bytes(B))
print("jpg", round(len(j) / 1e6, 2), "MB")
