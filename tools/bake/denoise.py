"""2.5단계: 빈 칸을 이웃 색으로 메우고 OIDN(블렌더 내장)으로 잡음 제거. blender -b --factory-startup -P tools/bake/denoise.py -- 작업폴더 C"""
import bpy, sys, numpy as np
wd, k = sys.argv[sys.argv.index("--") + 1:]; a = np.load(f"{wd}/{k}_lm.npy").astype(np.float32); n = a.shape[0]
L = a.max(2); used = L > 1e-5; a = np.minimum(a, 6)
def blur3(x): p = np.pad(x, [(1, 1), (1, 1)] + [(0, 0)] * (x.ndim - 2), mode="edge"); return sum(p[i:i + n, j:j + n] for i in range(3) for j in range(3))
def fill(f, m, it):
    f = f * m[..., None]
    for _ in range(it):
        w = blur3(m); b = blur3(f * m[..., None]); t = (m == 0) & (w > 0); f[t] = b[t] / w[t][:, None]; m[t] = 1
    return f, m
f, m = fill(a, used.astype(np.float32), 14); f[m == 0] = np.median(a[used], 0)
s = bpy.context.scene; s.use_nodes = True; t = s.node_tree; t.nodes.clear(); s.render.resolution_x = s.render.resolution_y = n; s.render.resolution_percentage = 100
def img(x): i = bpy.data.images.new("i", n, n, float_buffer=True, alpha=False); i.colorspace_settings.name = "Linear Rec.709"; q = np.ones((n, n, 4), np.float32); q[..., :3] = x[::-1]; i.pixels.foreach_set(q.ravel()); i.pack(); return i
I = t.nodes.new("CompositorNodeImage"); I.image = img(f); D = t.nodes.new("CompositorNodeDenoise"); D.use_hdr = True; D.prefilter = "NONE"; C = t.nodes.new("CompositorNodeComposite"); t.links.new(I.outputs[0], D.inputs[0]); t.links.new(D.outputs[0], C.inputs[0])
if not s.camera: c = bpy.data.objects.new("c", bpy.data.cameras.new("c")); s.collection.objects.link(c); s.camera = c
s.render.image_settings.file_format = "OPEN_EXR"; s.render.image_settings.color_depth = "32"; s.render.filepath = f"{wd}/{k}_dn.exr"; s.render.engine = "BLENDER_WORKBENCH"; bpy.ops.render.render(write_still=True)
r = bpy.data.images.load(f"{wd}/{k}_dn.exr"); o = np.empty(n * n * 4, np.float32); r.pixels.foreach_get(o); o = o.reshape(n, n, 4)[::-1, :, :3].copy()
o, m = fill(o, used.astype(np.float32), 10); o[m == 0] = np.median(a[used], 0); np.save(f"{wd}/{k}_dn.npy", o); print("잡음 제거 끝", float(o.mean()), float(f.mean()))
