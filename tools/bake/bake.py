"""2단계: 블렌더로 빛을 굽는다. blender -b --factory-startup -P tools/bake/bake.py -- 작업폴더 C 크기 샘플
창으로 드는 하늘빛·햇빛 + 천장 조명 → 빛 그림(EXR) + 빛 좌표(uv2)가 붙은 GLB"""
import bpy, sys, json, math, time
wd, k, size, spp = sys.argv[sys.argv.index("--") + 1:]; size, spp = int(size), int(spp); t0 = time.time()
bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=f"{wd}/{k}_raw.glb", merge_vertices=False)
info = json.load(open(f"{wd}/{k}.json", encoding="utf-8")); sc = bpy.context.scene; sc.render.engine = "CYCLES"; sc.cycles.device = "CPU"; sc.cycles.samples = spp; sc.cycles.use_denoising = False
sc.render.threads_mode = "FIXED"; sc.render.threads = 6; sc.cycles.max_bounces = 6; sc.cycles.diffuse_bounces = 5; sc.cycles.sample_clamp_indirect = 6; sc.cycles.caustics_reflective = sc.cycles.caustics_refractive = False
ob = [o for o in sc.objects if o.type == "MESH"]
REF = dict(floor=(.50, .42, .33), bathwall=(.70, .69, .66), bathfloor=(.32, .31, .29), entry=(.46, .44, .41), paper=(.83, .81, .77), ceiling=(.88, .87, .85), shelf=(.68, .60, .48), maindoor=(.12, .10, .08), dark=(.03, .03, .03), blackglass=(.02, .02, .02), cabdark=(.05, .05, .05), steel=(.5, .5, .5), mirror=(.6, .6, .6), cabinet=(.80, .77, .72))
img = bpy.data.images.new("lm", size, size, float_buffer=True, alpha=False)
for m in bpy.data.materials:
    m.use_nodes = True; nt = m.node_tree; nt.nodes.clear(); o = nt.nodes.new("ShaderNodeOutputMaterial"); d = nt.nodes.new("ShaderNodeBsdfDiffuse"); n = m.name.split(".")[0]
    d.inputs[0].default_value = (*REF.get(n, (.8, .79, .76)), 1); nt.links.new(d.outputs[0], o.inputs[0]); t = nt.nodes.new("ShaderNodeTexImage"); t.image = img; nt.nodes.active = t
skip = [o for o in ob if o["mat"] in ("glass", "lamp", "glow")]
for o in skip: o.hide_render = True
bk = [o for o in ob if o not in skip]
# 빛 좌표: 전부 한 장에 펼친다(뒷면끼리 겹치지 않게)
bpy.ops.object.select_all(action="DESELECT")
for o in ob:
    o.data.uv_layers.new(name="lm"); o.data.uv_layers.active = o.data.uv_layers["lm"]
for o in bk: o.select_set(True)
bpy.context.view_layer.objects.active = bk[0]; bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.uv.smart_project(angle_limit=math.radians(50), island_margin=0.0, area_weight=0, correct_aspect=True, scale_to_bounds=False)
bpy.ops.uv.select_all(action="SELECT"); bpy.ops.uv.average_islands_scale()
bpy.ops.uv.pack_islands(rotate=True, rotate_method="AXIS_ALIGNED", margin_method="FRACTION", margin=1.5 / size, shape_method="AABB"); bpy.ops.object.mode_set(mode="OBJECT"); print("펼침", round(time.time() - t0))
# 빛 (gltf y위 → 블렌더 z위: x, -z, y)
w = bpy.data.worlds.new("w"); sc.world = w; w.use_nodes = True; w.node_tree.nodes["Background"].inputs[0].default_value = (.82, .91, 1, 1); w.node_tree.nodes["Background"].inputs[1].default_value = 2.6
sun = bpy.data.lights.new("sun", "SUN"); sun.energy = 5.5; sun.angle = math.radians(2.5); sun.color = (1, .93, .82); so = bpy.data.objects.new("sun", sun); sc.collection.objects.link(so)
from mathutils import Vector
so.rotation_euler = Vector((.42, -.80, -.62)).to_track_quat("-Z", "Y").to_euler()
for cx, cz, lw, ld, area in info["lamps"]:
    l = bpy.data.lights.new("l", "AREA"); l.shape = "RECTANGLE"; l.size = lw; l.size_y = ld; l.energy = 5.0 * area ** .8 + 4; l.color = (1, .96, .905); x = bpy.data.objects.new("l", l); x.location = (cx, -cz, 2.345); sc.collection.objects.link(x)
# 굽기는 한 덩어리로 합친 복사본에(조각마다 구우면 매번 장면을 다시 읽어 몇 배 느리다)
bpy.ops.object.select_all(action="DESELECT"); cp = []
for o in bk: c = o.copy(); c.data = o.data.copy(); sc.collection.objects.link(c); c.select_set(True); cp.append(c); o.hide_render = True
bpy.context.view_layer.objects.active = cp[0]; bpy.ops.object.join(); J = bpy.context.view_layer.objects.active; J.data.uv_layers.active = J.data.uv_layers["lm"]
sc.render.bake.use_pass_color = False; sc.render.bake.margin = 3; sc.render.bake.margin_type = "EXTEND"
bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"}, margin=3, use_clear=True); print("굽기", round(time.time() - t0))
import numpy as np
a = np.empty(size * size * 4, dtype=np.float32); img.pixels.foreach_get(a); np.save(f"{wd}/{k}_lm.npy", a.reshape(size, size, 4)[::-1, :, :3])
bpy.data.objects.remove(J)
for o in ob: o.hide_render = False
for x in [x for x in sc.objects if x.type == "LIGHT"]: bpy.data.objects.remove(x)
bpy.ops.export_scene.gltf(filepath=f"{wd}/{k}_uv.glb", export_format="GLB", export_extras=True, export_materials="NONE", export_yup=True, export_tangents=False, export_normals=True, export_texcoords=True, export_apply=False); print("끝", round(time.time() - t0))
