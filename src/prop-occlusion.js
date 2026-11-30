import { Box3, Frustum, Matrix4, Vector3 } from "three/webgpu";

// Keep a margin inside the solid wall face for both rasterization and edge grazing.
const margin = 0.025;
export function solidWall(x, y, z, width, height, depth) {
  const alongX = depth < width;
  if (
    height < 0.8 ||
    Math.min(width, depth) > 0.55 ||
    Math.max(width, depth) < 1
  )
    return null;
  const span = alongX ? width : depth,
    middle = alongX ? x : z;
  return {
    axis: alongX ? "z" : "x",
    at: alongX ? z : x,
    half: (alongX ? depth : width) / 2,
    low: middle - span / 2 + margin,
    high: middle + span / 2 - margin,
    bottom: y - height / 2 + margin,
    top: y + height / 2 - margin,
  };
}

// A box is hidden only if its complete projection fits inside one opaque rectangle.
export function behindWall(wall, box, eye, near) {
  const axis = wall.axis,
    along = axis === "x" ? "z" : "x",
    origin = eye[axis];
  const sign = Math.sign(origin - wall.at);
  if (Math.abs(origin - wall.at) <= wall.half + margin) return false;
  if (
    sign > 0
      ? box.max[axis] >= wall.at - wall.half
      : box.min[axis] <= wall.at + wall.half
  )
    return false;
  const face = wall.at + sign * wall.half;
  const a = (face - origin) / (box.min[axis] - origin),
    b = (face - origin) / (box.max[axis] - origin);
  const lt = box.min[along] - eye[along],
    rt = box.max[along] - eye[along];
  const left = eye[along] + Math.min(a * lt, b * lt),
    right = eye[along] + Math.max(a * rt, b * rt);
  if (left <= wall.low || right >= wall.high) return false;
  const dy = box.min.y - eye.y,
    uy = box.max.y - eye.y;
  const bottom = eye.y + Math.min(a * dy, b * dy),
    top = eye.y + Math.max(a * uy, b * uy);
  if (bottom <= wall.bottom || top >= wall.top) return false;
  // The water camera clips obliquely at the floor. A clipped wall cannot hide a prop.
  const n = near.normal;
  return (
    n[axis] * face +
      n[along] * (n[along] >= 0 ? left : right) +
      n.y * (n.y >= 0 ? bottom : top) +
      near.constant >
    margin
  );
}

export function cullCoveredProps(renderer, scene, meshes, walls) {
  const bounds = new WeakMap();
  for (const mesh of meshes) {
    if (!mesh.visible) continue;
    mesh.updateWorldMatrix(true, false);
    let local;
    if (mesh.isInstancedMesh) {
      mesh.computeBoundingBox();
      local = mesh.boundingBox;
    } else {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      local = mesh.geometry.boundingBox;
    }
    bounds.set(
      mesh,
      new Box3()
        .copy(local)
        .applyMatrix4(mesh.matrixWorld)
        .expandByScalar(0.002),
    );
  }
  const eye = new Vector3(),
    frustum = new Frustum(),
    clip = new Matrix4();
  const cameras = new WeakMap();
  let lastCamera, lastPass, cell;
  const draw = renderer.getRenderObjectFunction() || renderer.renderObject;
  renderer.setRenderObjectFunction(
    function (
      object,
      world,
      camera,
      geometry,
      material,
      group,
      lights,
      clipping,
      passId,
    ) {
      const box = bounds.get(object);
      if (
        box &&
        world === scene &&
        camera.isPerspectiveCamera &&
        !world.overrideMaterial
      ) {
        if (lastPass !== renderer.info.render.calls || lastCamera !== camera) {
          lastPass = renderer.info.render.calls;
          lastCamera = camera;
          eye.setFromMatrixPosition(camera.matrixWorld);
          cell = cameras.get(camera);
          if (!cell) {
            cell = { x: NaN, y: NaN, z: NaN, walls: new Map() };
            cameras.set(camera, cell);
          }
          const x = Math.floor(eye.x), y = Math.floor(eye.y * 2), z = Math.floor(eye.z);
          if (cell.x !== x || cell.y !== y || cell.z !== z) {
            cell.x = x;
            cell.y = y;
            cell.z = z;
            cell.walls.clear();
          }
          clip.multiplyMatrices(
            camera.projectionMatrix,
            camera.matrixWorldInverse,
          );
          frustum.setFromProjectionMatrix(
            clip,
            camera.coordinateSystem,
            camera.reversedDepth,
          );
        }
        // Remember a candidate wall, never a hidden flag. A doorway or a changed
        // near plane can reveal the prop before the camera leaves its cell.
        const candidate = cell.walls.get(object);
        if (candidate === undefined) {
          const blocker = walls.find(wall => behindWall(wall, box, eye, frustum.planes[5]));
          cell.walls.set(object, blocker ?? null);
          if (blocker) return;
        } else if (candidate && behindWall(candidate, box, eye, frustum.planes[5])) {
          return;
        }
      }
      draw.call(
        renderer,
        object,
        world,
        camera,
        geometry,
        material,
        group,
        lights,
        clipping,
        passId,
      );
    },
  );
}
