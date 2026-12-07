import * as T from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const furnishings = ["call-clock", "work-boots", "folding-wheelchair", "service-cart", "first-aid-case", "switch-cabinet", "steel-cot", "parcel-bench"];

export async function loadQuartersFurnishings(loader) {
  const pairs = await Promise.all(furnishings.map(async name => {
    const { scene } = await loader.loadAsync("assets/quarters-furnishings/" + name + ".glb");
    const bounds = new T.Box3().setFromObject(scene, true);
    const center = bounds.getCenter(new T.Vector3());
    // Photographed objects keep their measured proportions and original UVs.
    // The attachment point is the footprint centre, on the supporting surface.
    scene.position.set(-center.x, -bounds.min.y, -center.z);
    return [name, scene];
  }));
  return new Map(pairs);
}

export function mountFurnishing(models, name, parent, x, y, z, yaw, scale, surface, onSolid) {
  const root = new T.Group();
  root.name = name;
  root.position.set(x, y, z);
  root.rotation.y = yaw;
  root.scale.setScalar(scale);
  root.add(models.get(name).clone(true));
  parent.add(root);
  root.updateWorldMatrix(true, true);
  root.traverse(mesh => {
    if (!mesh.isMesh) return;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.layers.enable(1);
    mesh.userData.surface = surface;
    if (onSolid) onSolid(mesh);
  });
  return root;
}

// The outer strips turn down over the mattress. Discontinuous lengths of
// crosswise folds keep the centre broad and flat where someone slept.
export function drapedCloth(width, length, drop, phase = 0) {
  const cols = 29, rows = 36;
  const positions = [], uvs = [], colors = [], indices = [];
  for (let j = 0; j <= rows; j++) {
    const v = j / rows;
    for (let i = 0; i <= cols; i++) {
      const u = i / cols, side = u * 2 - 1, edge = Math.max(0, (Math.abs(side) - .74) / .26);
      const end = Math.max(0, (v - .93) / .07);
      const pleat = Math.sin(v * 32 + Math.cos(side * 3.7 + phase) * 1.42 + phase);
      const seam = Math.sin(v * 19 + side * 1.8 + phase) * .5 + .5;
      const bunch = Math.exp(-((side + .34) ** 2) * 4.3 - ((v - .24) ** 2) * 18);
      const fold = (.056 * bunch + .018 * seam) * (1 - pleat * pleat);
      const x = Math.sign(side) * width * (.5 * Math.min(Math.abs(side) / .74, 1) + .022 * Math.sin(edge * 1.8));
      const z = (Math.min(v, .93) / .93 - .5) * length + (v < .14 ? .024 * Math.cos(side * 4.8 + phase) * (1 - v / .14) : 0);
      const fall = drop * edge ** 1.15 * (.75 + .23 * pleat + .15 * side) + drop * end * .26;
      positions.push(x + .007 * edge * pleat, fold * (1 - edge) - fall, z + .009 * edge * seam);
      uvs.push((u * (width + 2 * drop)) / .28, v * length / .28);
      const stripe = (j === 4 || j === 32) ? .31 : (j === 2 || j === 34) ? .12 : 0;
      colors.push(.86 + stripe * .41, .90 + stripe * .22, .86 + stripe * .08);
      if (i < cols && j < rows) {
        const a = j * (cols + 1) + i, b = a + cols + 1;
        indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
  const g = new T.BufferGeometry();
  g.setIndex(indices);
  g.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uvs, 2));
  g.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

export function sleptPillow(width, length, thickness, phase) {
  const nx=22, nz=16, layer=(nx+1)*(nz+1), p=[], uv=[], ix=[];
  for (let side=0;side<2;side++) {
    for (let j=0;j<=nz;j++) for (let i=0;i<=nx;i++) {
      const u=2*i/nx-1, v=2*j/nz-1;
      const fill=Math.max(0,(1-u*u)*(1-v*v))**.43;
      const crease=Math.sin(14*u+v*4+phase)*Math.exp(-((v+.57)**2)*7)*Math.abs(u)**2;
      const dent=Math.exp(-((u+.17)**2)*8-((v-.08)**2)*11)*.025;
      const x=u*width*.5*(1-.055*Math.abs(v)**4);
      const z=v*length*.5*(1-.105*Math.abs(u)**4)+.013*(u+.25)**2;
      const y=side ? -.004-fill*thickness*.36 : .004+fill*(thickness*.69-dent)+.014*crease;
      p.push(x,y,z); uv.push((u+1)*width/.48,(v+1)*length/.48);
      const a=side*layer+j*(nx+1)+i,b=a+nx+1;
      if(i<nx && j<nz) {
        if(side)ix.push(a,a+1,b,b,a+1,b+1);
        else ix.push(a,b,a+1,a+1,b,b+1);
      }
    }
  }
  const edges=[];
  for(let i=0;i<nx;i++)edges.push([i,i+1],[nz*(nx+1)+i+1,nz*(nx+1)+i]);
  for(let j=0;j<nz;j++)edges.push([(j+1)*(nx+1),j*(nx+1)],[j*(nx+1)+nx,(j+1)*(nx+1)+nx]);
  for(const [a,b] of edges)ix.push(a,b,a+layer,a+layer,b,b+layer);
  const g=new T.BufferGeometry();
  g.setIndex(ix);
  g.setAttribute("position",new T.Float32BufferAttribute(p,3));
  g.setAttribute("uv",new T.Float32BufferAttribute(uv,2));
  g.computeVertexNormals();
  return g;
}

export function dressFireDoor(leaf, door, steel, enamel, rubber) {
  const batches = new Map();
  const front = door.d / 2;
  const V = (x, y, z) => new T.Vector3(x, y, z);
  const identity = new T.Quaternion(), unit = V(1, 1, 1), up = V(0, 1, 0);
  function add(mat, geom, center, rotation = identity) {
    geom.applyMatrix4(new T.Matrix4().compose(center, rotation, unit));
    if (!batches.has(mat)) batches.set(mat, []);
    batches.get(mat).push(geom);
  }
  function block(mat, x, y, z, w, h, d) {
    add(mat, new T.BoxGeometry(w, h, d), V(x, y, z));
  }
  function tube(mat, a, b, r) {
    const dir = b.clone().sub(a);
    add(mat, new T.CylinderGeometry(r, r, dir.length(), 12), a.clone().lerp(b, .5),
      new T.Quaternion().setFromUnitVectors(up, dir.normalize()));
  }
  // Return brackets, rail, backplate and hinge barrels move with the leaf.
  for (const x of [-door.w + .26, -.26]) {
    block(enamel, x, 1.015, front + .012, .13, .17, .025);
    tube(steel, V(x, 1.015, front + .025), V(x + .022, 1.045, front + .097), .021);
    for (const dy of [-.056, .059])
      tube(steel, V(x - .033, 1.015 + dy, front + .025), V(x - .033, 1.015 + dy, front + .029), .007);
  }
  tube(steel, V(-door.w + .26, 1.045, front + .098), V(-.235, 1.045, front + .098), .025);
  block(rubber, -door.w / 2, 1.044, front + .102, door.w * .48, .061, .062);
  block(enamel, -.31, door.h - .158, front + .039, .34, .082, .075);
  tube(steel, V(-.28, door.h - .112, front + .047), V(-.48, door.h - .060, front + .102), .009);
  tube(steel, V(-.48, door.h - .060, front + .102), V(-.61, door.h - .027, front + .04), .009);
  for (const y of [.33, 1.14, door.h - .21]) {
    block(enamel, -.039, y, front + .003, .074, .115, .009);
    tube(steel, V(-.006, y - .064, front + .008), V(-.006, y + .064, front + .008), .014);
  }
  for (const [mat, geos] of batches) {
    const batch = new T.Mesh(mergeGeometries(geos), mat);
    batch.castShadow = batch.receiveShadow = true;
    leaf.add(batch);
    for (const geo of geos) geo.dispose();
  }
}
