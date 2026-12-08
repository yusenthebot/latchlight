"""Shared Blender 5.2 geometry, deterministic NumPy PBR wear synthesis, and glTF export helpers.

All generated textures and meshes are 100% original procedural artwork for Latchlight.
"""

from __future__ import annotations

import math
import os
from pathlib import Path
from typing import Iterable, Sequence

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector


def clear_scene() -> None:
    """Reset the active Blender scene cleanly without touching startup preferences."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0


def ensure_collection(name: str) -> bpy.types.Collection:
    coll = bpy.data.collections.get(name)
    if coll is None:
        coll = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(coll)
    return coll


# ---------------------------------------------------------------------------
# Deterministic NumPy procedural noise & height-to-normal PBR synthesis
# ---------------------------------------------------------------------------

def _value_noise(h: int, w: int, grid_y: int, grid_x: int, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    coarse = rng.random((grid_y, grid_x), dtype=np.float32)
    ys = np.linspace(0.0, grid_y, h, endpoint=False, dtype=np.float32)
    xs = np.linspace(0.0, grid_x, w, endpoint=False, dtype=np.float32)
    y0 = np.floor(ys).astype(np.int32) % grid_y
    x0 = np.floor(xs).astype(np.int32) % grid_x
    y1 = (y0 + 1) % grid_y
    x1 = (x0 + 1) % grid_x
    fy = ys - np.floor(ys)
    fx = xs - np.floor(xs)
    sy = fy * fy * (3.0 - 2.0 * fy)
    sx = fx * fx * (3.0 - 2.0 * fx)
    c00 = coarse[y0[:, None], x0[None, :]]
    c10 = coarse[y0[:, None], x1[None, :]]
    c01 = coarse[y1[:, None], x0[None, :]]
    c11 = coarse[y1[:, None], x1[None, :]]
    top = c00 + (c10 - c00) * sx[None, :]
    bot = c01 + (c11 - c01) * sx[None, :]
    return top + (bot - top) * sy[:, None]


def fbm(
    h: int,
    w: int,
    base_y: int = 8,
    base_x: int = 8,
    octaves: int = 5,
    seed: int = 101,
    persistence: float = 0.52,
) -> np.ndarray:
    acc = np.zeros((h, w), dtype=np.float32)
    amp = 1.0
    norm = 0.0
    gy, gx = base_y, base_x
    for i in range(octaves):
        acc += amp * _value_noise(h, w, min(gy, h), min(gx, w), seed + i * 977)
        norm += amp
        amp *= persistence
        gy *= 2
        gx *= 2
    return np.clip(acc / max(norm, 1e-6), 0.0, 1.0)


def height_to_normal(height: np.ndarray, strength: float = 2.0) -> np.ndarray:
    """Convert a [0..1] height field (H, W) into an OpenGL tangent-space normal RGB map [0..1]."""
    dy = np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)
    dx = np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)
    nx = -dx * strength
    ny = -dy * strength
    nz = np.ones_like(height, dtype=np.float32)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    rgb = np.stack([nx * inv_len * 0.5 + 0.5, ny * inv_len * 0.5 + 0.5, nz * inv_len * 0.5 + 0.5], axis=-1)
    return np.clip(rgb, 0.0, 1.0).astype(np.float32)


def make_image_from_array(name: str, rgb_or_rgba: np.ndarray, colorspace: str = "sRGB") -> bpy.types.Image:
    """Create a packed Blender Image from a float32 (H, W, 3|4) array in [0..1]."""
    arr = np.asarray(rgb_or_rgba, dtype=np.float32)
    h, w, ch = arr.shape
    if ch == 3:
        rgba = np.concatenate([arr, np.ones((h, w, 1), dtype=np.float32)], axis=-1)
    else:
        rgba = arr
    # Blender image buffers are bottom-to-top; flip Y so row 0 is v=1 (top of texture).
    rgba = np.flip(rgba, axis=0)
    img = bpy.data.images.new(name=name, width=w, height=h, alpha=(ch == 4), float_buffer=False)
    img.colorspace_settings.name = colorspace
    img.pixels.foreach_set(np.ascontiguousarray(rgba).ravel())
    img.pack()
    return img


def build_pbr_material(
    name: str,
    albedo: np.ndarray,
    roughness: np.ndarray,
    metallic: np.ndarray | float = 0.0,
    normal_rgb: np.ndarray | None = None,
    ao: np.ndarray | None = None,
    emissive: np.ndarray | None = None,
    emissive_strength: float = 0.0,
    normal_strength: float = 1.0,
    alpha: float = 1.0,
) -> bpy.types.Material:
    """Build a glTF-clean Principled BSDF material with packed ORM + BaseColor + Normal maps."""
    mat = bpy.data.materials.new(name=name)
    nt = mat.node_tree
    nodes = nt.nodes
    links = nt.links

    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Specular IOR Level"].default_value = 0.45

    h, w = albedo.shape[:2]
    if ao is not None:
        # Bake gentle contact AO directly into albedo as well as ORM R channel
        albedo_baked = np.clip(albedo * (0.35 + 0.65 * ao[..., None]), 0.0, 1.0)
        ao_ch = np.clip(ao, 0.0, 1.0)
    else:
        albedo_baked = np.clip(albedo, 0.0, 1.0)
        ao_ch = np.ones((h, w), dtype=np.float32)

    base_img = make_image_from_array(f"{name}_BaseColor", albedo_baked, "sRGB")
    tex_base = nodes.new("ShaderNodeTexImage")
    tex_base.image = base_img
    tex_base.location = (-520, 320)
    links.new(tex_base.outputs["Color"], bsdf.inputs["Base Color"])

    if isinstance(metallic, (int, float)):
        met_ch = np.full((h, w), float(metallic), dtype=np.float32)
    else:
        met_ch = np.clip(metallic, 0.0, 1.0).astype(np.float32)
    rough_ch = np.clip(roughness, 0.04, 0.99).astype(np.float32)

    # Pack glTF ORM (R=AO, G=Roughness, B=Metallic)
    orm = np.stack([ao_ch, rough_ch, met_ch], axis=-1)
    orm_img = make_image_from_array(f"{name}_ORM", orm, "Non-Color")
    tex_orm = nodes.new("ShaderNodeTexImage")
    tex_orm.image = orm_img
    tex_orm.location = (-520, 40)

    sep = nodes.new("ShaderNodeSeparateColor")
    sep.location = (-260, 40)
    links.new(tex_orm.outputs["Color"], sep.inputs["Color"])
    links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    if normal_rgb is not None:
        nor_img = make_image_from_array(f"{name}_Normal", normal_rgb, "Non-Color")
        tex_nor = nodes.new("ShaderNodeTexImage")
        tex_nor.image = nor_img
        tex_nor.location = (-520, -260)
        nmap = nodes.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = normal_strength
        nmap.location = (-240, -260)
        links.new(tex_nor.outputs["Color"], nmap.inputs["Color"])
        links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    if emissive is not None and emissive_strength > 0.0:
        emi_img = make_image_from_array(f"{name}_Emissive", np.clip(emissive, 0.0, 1.0), "sRGB")
        tex_emi = nodes.new("ShaderNodeTexImage")
        tex_emi.image = emi_img
        tex_emi.location = (-520, -540)
        links.new(tex_emi.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emissive_strength

    if alpha < 0.999:
        bsdf.inputs["Alpha"].default_value = alpha
        mat.surface_render_method = "BLENDED"

    return mat


# ---------------------------------------------------------------------------
# Clean hard-surface bmesh builders (beveled boxes, tubes, cylinders, UV map)
# ---------------------------------------------------------------------------

def add_beveled_box(
    bm: bmesh.types.BMesh,
    center: Sequence[float],
    size: Sequence[float],
    bevel: float = 0.004,
    segments: int = 2,
    rot_euler: Sequence[float] = (0.0, 0.0, 0.0),
    mat_index: int = 0,
) -> list[bmesh.types.BMFace]:
    """Add a beveled hard-surface box at `center` with extents `size` (w, d, h in Blender X,Y,Z)."""
    sx, sy, sz = float(size[0]), float(size[1]), float(size[2])
    ret = bmesh.ops.create_cube(bm, size=1.0)
    verts = ret["verts"]
    scale_m = Matrix.Diagonal((sx, sy, sz, 1.0))
    bmesh.ops.transform(bm, matrix=scale_m, verts=verts)

    if bevel > 0.0:
        max_b = min(sx, sy, sz) * 0.35
        b_amt = min(bevel, max_b)
        edges = list({e for v in verts for e in v.link_edges})
        res = bmesh.ops.bevel(
            bm,
            geom=edges,
            offset=b_amt,
            segments=segments,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
        verts = [v for v in (set(verts) | set(res.get("verts", []))) if v.is_valid]

    xform = Matrix.Translation(Vector(center)) @ Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=xform, verts=verts)

    faces = list({f for v in verts if v.is_valid for f in v.link_faces if f.is_valid})
    for f in faces:
        f.material_index = mat_index
        f.smooth = False
    return faces


def add_cylinder(
    bm: bmesh.types.BMesh,
    p0: Sequence[float],
    p1: Sequence[float],
    radius: float,
    radius2: float | None = None,
    segments: int = 16,
    cap_ends: bool = True,
    mat_index: int = 0,
    smooth: bool = True,
) -> list[bmesh.types.BMFace]:
    """Add a cylinder or frustum connecting p0 -> p1 in Blender coordinates."""
    v0 = Vector(p0)
    v1 = Vector(p1)
    delta = v1 - v0
    length = delta.length
    if length < 1e-6:
        return []
    r2 = radius if radius2 is None else radius2
    ret = bmesh.ops.create_cone(
        bm,
        cap_ends=cap_ends,
        cap_tris=False,
        segments=segments,
        radius1=radius,
        radius2=r2,
        depth=length,
    )
    verts = ret["verts"]
    mid = (v0 + v1) * 0.5
    rot = Vector((0.0, 0.0, 1.0)).rotation_difference(delta.normalized()).to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=Matrix.Translation(mid) @ rot, verts=verts)
    faces = list({f for v in verts for f in v.link_faces})
    for f in faces:
        f.material_index = mat_index
        f.smooth = smooth if abs(f.normal.dot(delta.normalized())) < 0.85 else False
    return faces


def add_bent_tube(
    bm: bmesh.types.BMesh,
    points: Sequence[Sequence[float]],
    radius: float,
    segments: int = 14,
    bend_steps: int = 5,
    bend_radius: float = 0.045,
    closed: bool = False,
    mat_index: int = 0,
) -> list[bmesh.types.BMFace]:
    """Sweep a circular cross-section along a polyline with smooth filleted corners."""
    pts = [Vector(p) for p in points]
    if len(pts) < 2:
        return []

    # Fillet interior corners
    dense: list[Vector] = []
    n = len(pts)
    for i in range(n):
        if (i == 0 or i == n - 1) and not closed:
            dense.append(pts[i])
            continue
        prev_p = pts[(i - 1) % n]
        curr_p = pts[i]
        next_p = pts[(i + 1) % n]
        d_in = curr_p - prev_p
        d_out = next_p - curr_p
        len_in = d_in.length
        len_out = d_out.length
        if len_in < 1e-5 or len_out < 1e-5:
            dense.append(curr_p)
            continue
        u_in = d_in.normalized()
        u_out = d_out.normalized()
        if u_in.dot(u_out) > 0.998:
            dense.append(curr_p)
            continue
        cut = min(bend_radius, len_in * 0.42, len_out * 0.42)
        p_a = curr_p - u_in * cut
        p_b = curr_p + u_out * cut
        for s in range(bend_steps + 1):
            t = s / bend_steps
            # Quadratic Bezier fillet
            q = (1.0 - t) ** 2 * p_a + 2.0 * (1.0 - t) * t * curr_p + (t**2) * p_b
            dense.append(q)

    # Sweep rings using parallel transport frame
    rings: list[list[bmesh.types.BMVert]] = []
    m = len(dense)
    tangents: list[Vector] = []
    for i in range(m):
        if closed:
            t_vec = (dense[(i + 1) % m] - dense[(i - 1) % m]).normalized()
        elif i == 0:
            t_vec = (dense[1] - dense[0]).normalized()
        elif i == m - 1:
            t_vec = (dense[-1] - dense[-2]).normalized()
        else:
            t_vec = (dense[i + 1] - dense[i - 1]).normalized()
        tangents.append(t_vec)

    ref = Vector((0.0, 0.0, 1.0)) if abs(tangents[0].z) < 0.9 else Vector((1.0, 0.0, 0.0))
    normal = tangents[0].cross(ref).normalized()
    binormal = tangents[0].cross(normal).normalized()

    for i, center in enumerate(dense):
        t_vec = tangents[i]
        if i > 0:
            rot = tangents[i - 1].rotation_difference(t_vec)
            normal = (rot @ normal).normalized()
            binormal = t_vec.cross(normal).normalized()
        ring = []
        for k in range(segments):
            ang = 2.0 * math.pi * k / segments
            pos = center + (normal * math.cos(ang) + binormal * math.sin(ang)) * radius
            ring.append(bm.verts.new(pos))
        rings.append(ring)

    faces: list[bmesh.types.BMFace] = []
    ring_count = m if closed else m - 1
    for i in range(ring_count):
        r0 = rings[i]
        r1 = rings[(i + 1) % m]
        for k in range(segments):
            kn = (k + 1) % segments
            f = bm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
            f.material_index = mat_index
            f.smooth = True
            faces.append(f)

    if not closed:
        f_start = bm.faces.new(list(reversed(rings[0])))
        f_start.material_index = mat_index
        f_start.smooth = False
        f_end = bm.faces.new(rings[-1])
        f_end.material_index = mat_index
        f_end.smooth = False
        faces.extend([f_start, f_end])

    return faces


def box_project_uvs(bm: bmesh.types.BMesh, scale: float = 1.0, bounds_box: tuple[Vector, Vector] | None = None) -> None:
    """Assign clean, distortion-free triplanar box UVs (or normalized panel UVs if bounds_box given)."""
    uv_layer = bm.loops.layers.uv.verify()
    if bounds_box is not None:
        bmin, bmax = bounds_box
        span = Vector((
            max(bmax.x - bmin.x, 1e-4),
            max(bmax.y - bmin.y, 1e-4),
            max(bmax.z - bmin.z, 1e-4),
        ))
        for f in bm.faces:
            n = f.normal
            ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
            for loop in f.loops:
                co = loop.vert.co
                if ay >= ax and ay >= az:
                    u = (co.x - bmin.x) / span.x
                    v = (co.z - bmin.z) / span.z
                elif ax >= ay and ax >= az:
                    u = (co.y - bmin.y) / span.y
                    v = (co.z - bmin.z) / span.z
                else:
                    u = (co.x - bmin.x) / span.x
                    v = (co.y - bmin.y) / span.y
                loop[uv_layer].uv = (u, v)
        return

    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                u, v = co.x * scale, co.y * scale
            elif ay >= ax and ay >= az:
                u, v = co.x * scale, co.z * scale
            else:
                u, v = co.y * scale, co.z * scale
            loop[uv_layer].uv = (u, v)


def finalize_mesh(
    name: str,
    bm: bmesh.types.BMesh,
    materials: Sequence[bpy.types.Material],
    collection: bpy.types.Collection | None = None,
    location: Sequence[float] = (0.0, 0.0, 0.0),
) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for mat in materials:
        mesh.materials.append(mat)
    mesh.update()
    ob = bpy.data.objects.new(name, mesh)
    ob.location = Vector(location)
    target_coll = collection or bpy.context.scene.collection
    target_coll.objects.link(ob)
    return ob


def export_glb(filepath: str | Path, objects: Sequence[bpy.types.Object] | None = None) -> dict:
    """Export scene (or selected objects) to web-optimized GLB with WebP embedded textures."""
    out = Path(filepath)
    out.parent.mkdir(parents=True, exist_ok=True)
    bpy.context.view_layer.update()

    use_selection = objects is not None
    if use_selection:
        for ob in bpy.data.objects:
            ob.select_set(ob in objects)
        bpy.context.view_layer.objects.active = objects[0]

    bpy.ops.export_scene.gltf(
        filepath=str(out),
        export_format="GLB",
        use_selection=use_selection,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=82,
        export_cameras=False,
        export_lights=False,
    )

    deps = bpy.context.evaluated_depsgraph_get()
    total_tris = 0
    dims = {}
    targets = objects if objects is not None else [o for o in bpy.data.objects if o.type == "MESH"]
    for ob in targets:
        if ob.type != "MESH":
            continue
        ev = ob.evaluated_get(deps)
        me = ev.to_mesh()
        me.calc_loop_triangles()
        total_tris += len(me.loop_triangles)
        ev.to_mesh_clear()
        dims[ob.name] = [round(float(x), 4) for x in ob.dimensions]

    size_bytes = out.stat().st_size
    return {
        "file": str(out),
        "bytes": size_bytes,
        "kb": round(size_bytes / 1024.0, 1),
        "tris": total_tris,
        "objects": dims,
    }


def render_raking_preview(
    out_png: str | Path,
    objects: Sequence[bpy.types.Object],
    angles_deg: Sequence[tuple[float, float]] = ((32.0, 16.0), (-38.0, 18.0)),
    resolution: tuple[int, int] = (960, 540),
) -> str:
    """Render a harsh raking side-light inspection frame (Cycles CPU/GPU) to verify silhouette & wear."""
    out = Path(out_png)
    out.parent.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 28
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 4
    scene.render.resolution_x = resolution[0]
    scene.render.resolution_y = resolution[1]
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"

    # Dark moody ambient world
    world = bpy.data.worlds.new("PreviewWorld")
    scene.world = world
    bg = next((n for n in world.node_tree.nodes if n.type == "BACKGROUND"), None)
    if bg:
        bg.inputs["Color"].default_value = (0.015, 0.018, 0.022, 1.0)
        bg.inputs["Strength"].default_value = 0.6

    # Compute combined world bbox
    bpy.context.view_layer.update()
    pts = []
    for ob in objects:
        if ob.type != "MESH":
            continue
        for corner in ob.bound_box:
            pts.append(ob.matrix_world @ Vector(corner))
    bmin = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    bmax = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    center = (bmin + bmax) * 0.5
    radius = max((bmax - bmin).length * 0.5, 0.25)

    # Studio dark floor plane
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=radius * 5.0)
    floor_mesh = bpy.data.meshes.new("PreviewFloor")
    bm.to_mesh(floor_mesh)
    bm.free()
    floor_mat = bpy.data.materials.new("PreviewFloorMat")
    bsdf = next(n for n in floor_mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (0.035, 0.038, 0.04, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.72
    floor_mesh.materials.append(floor_mat)
    floor_ob = bpy.data.objects.new("PreviewFloor", floor_mesh)
    floor_ob.location = (center.x, center.y, bmin.z - 0.002)
    scene.collection.objects.link(floor_ob)

    # Harsh raking shoulder-lamp style key + cool rim fill
    key_data = bpy.data.lights.new("RakingKey", type="SPOT")
    key_data.energy = 140.0 * (radius * radius)
    key_data.color = (1.0, 0.92, 0.80)
    key_data.spot_size = math.radians(52.0)
    key_data.spot_blend = 0.35
    key_data.shadow_soft_size = 0.06
    key_ob = bpy.data.objects.new("RakingKey", key_data)
    scene.collection.objects.link(key_ob)

    rim_data = bpy.data.lights.new("CoolRim", type="AREA")
    rim_data.energy = 32.0 * (radius * radius)
    rim_data.color = (0.58, 0.78, 0.92)
    rim_data.size = radius * 1.4
    rim_ob = bpy.data.objects.new("CoolRim", rim_data)
    scene.collection.objects.link(rim_ob)

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 42.0
    cam_ob = bpy.data.objects.new("PreviewCam", cam_data)
    scene.collection.objects.link(cam_ob)
    scene.camera = cam_ob

    def aim(ob: bpy.types.Object, target: Vector) -> None:
        direction = target - ob.location
        ob.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()

    az, el = angles_deg[0]
    az_r, el_r = math.radians(az), math.radians(el)
    dist = radius * 3.15
    cam_ob.location = center + Vector((
        math.sin(az_r) * math.cos(el_r) * dist,
        -math.cos(az_r) * math.cos(el_r) * dist,
        math.sin(el_r) * dist,
    ))
    aim(cam_ob, center)

    # Position harsh raking side light ~38 deg off camera axis to graze front surface & reveal wear
    key_az = az_r + math.radians(38.0)
    key_data.energy = 260.0 * (radius * radius)
    key_ob.location = center + Vector((
        math.sin(key_az) * dist * 1.05,
        -math.cos(key_az) * dist * 1.05,
        radius * 0.75,
    ))
    aim(key_ob, center)

    rim_az = az_r - math.radians(115.0)
    rim_data.energy = 55.0 * (radius * radius)
    rim_ob.location = center + Vector((
        math.sin(rim_az) * dist * 1.05,
        -math.cos(rim_az) * dist * 1.05,
        radius * 1.0,
    ))
    aim(rim_ob, center)

    scene.render.filepath = str(out)
    bpy.ops.render.render(write_still=True)

    # Clean temporary preview helpers
    for ob in [floor_ob, key_ob, rim_ob, cam_ob]:
        bpy.data.objects.remove(ob, do_unlink=True)
    return str(out)
