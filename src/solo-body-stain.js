import * as T from "three/webgpu";

const patchLimit = 24;
const actorLimit = 3;
const triangleLimit = 96;
const up = new T.Vector3(0, 1, 0);
const forward = new T.Vector3(0, 0, 1);

function stainWidth(part) {
  if (part === "head") return .105;
  return part === "torso" ? .225 : .15;
}

// Bind the patch to triangles in the original mesh. A bind-space projection keeps
// the texture attached across split UVs, and shared edges keep it on one surface.
function patchAt(hit, part, stage) {
  const source = hit.object, face = hit.face;
  const geometry = source.geometry, positions = geometry.getAttribute("position");
  const index = geometry.index;
  const localScale = source.matrixWorld.getMaxScaleOnAxis();
  if (!positions || !(localScale > 0)) return null;
  const a = new T.Vector3().fromBufferAttribute(positions, face.a);
  const b = new T.Vector3().fromBufferAttribute(positions, face.b);
  const c = new T.Vector3().fromBufferAttribute(positions, face.c);
  const bary = hit.barycoord ?? new T.Triangle(
    source.getVertexPosition(face.a,new T.Vector3()),
    source.getVertexPosition(face.b,new T.Vector3()),
    source.getVertexPosition(face.c,new T.Vector3()),
  ).getBarycoord(source.worldToLocal(hit.point.clone()),new T.Vector3());
  if (!bary) return null;
  const center = a.clone().multiplyScalar(bary.x).addScaledVector(b,bary.y).addScaledVector(c,bary.z);
  const normal = new T.Vector3().crossVectors(b.sub(a),c.sub(a)).normalize();
  if (normal.lengthSq() < .9) return null;

  const inverse = new T.Matrix4().copy(source.matrixWorld).invert();
  const vertical = up.clone().transformDirection(inverse);
  if (Math.abs(vertical.dot(normal)) > .93) vertical.copy(forward).transformDirection(inverse);
  const horizontal = new T.Vector3().crossVectors(vertical,normal).normalize();
  vertical.crossVectors(normal,horizontal).normalize();
  const width = stainWidth(part)*(1+.19*(stage-1)) / localScale, height = width * 1.18;
  const bound = width*.88;
  const lo = center.clone().addScalar(-bound), hi = center.clone().addScalar(bound);
  const edges = new Map(), faces = new Map(), points = new Map();
  const edgeA = new T.Vector3(), edgeB = new T.Vector3(), direction = new T.Vector3();
  const turn = width*.00005;
  const coord = i => {
    if (!points.has(i)) {
      const pos = new T.Vector3().fromBufferAttribute(positions,i);
      const joint = pos.toArray().map(value=>Math.round(value/turn)).join("/");
      const diff = pos.clone().sub(center);
      points.set(i,{joint,u:.5+diff.dot(horizontal)/width,v:.5+diff.dot(vertical)/height,depth:diff.dot(normal)});
    }
    return points.get(i);
  };
  const span = (a,b,c,axis) => Math.max(a[axis],b[axis],c[axis]) >= lo[axis]
    && Math.min(a[axis],b[axis],c[axis]) <= hi[axis];
  const num = index?.count ?? positions.count;
  for (let i=0; i<num; i+=3) {
    const ia = index ? index.getX(i) : i;
    const ib = index ? index.getX(i+1) : i+1;
    const ic = index ? index.getX(i+2) : i+2;
    a.fromBufferAttribute(positions,ia);
    b.fromBufferAttribute(positions,ib);
    c.fromBufferAttribute(positions,ic);
    if (!span(a,b,c,"x") || !span(a,b,c,"y") || !span(a,b,c,"z")) continue;
    const tri = [ia,ib,ic];
    const q = tri.map(coord);
    // Paint only frontward folds within the projected mask. A nearby back
    // panel or another part of the same rig cannot pick up a duplicate mark.
    if (q.every(p=>p.u<0) || q.every(p=>p.u>1) || q.every(p=>p.v<0) || q.every(p=>p.v>1)
      || q.every(p=>Math.abs(p.depth)>width*.42)) continue;
    direction.crossVectors(edgeA.subVectors(b,a),edgeB.subVectors(c,a)).normalize();
    if (direction.dot(normal)<.38) continue;
    const keys = q.map((p,j) => [p.joint,q[(j+1)%3].joint].sort().join("|"));
    faces.set(i/3,{tri,q,keys,faceIndex:i/3});
    for (const key of keys) {
      if (!edges.has(key)) edges.set(key,[]);
      edges.get(key).push(i/3);
    }
  }

  const first = hit.faceIndex;
  if (!faces.has(first)) return null;
  const queue = [first], visited = new Set(queue), selected = [];
  for (let i=0; i<queue.length && selected.length<triangleLimit; i++) {
    const triangle=faces.get(queue[i]);
    selected.push(triangle);
    for (const key of triangle.keys) for (const neighbor of edges.get(key)) {
      if (!visited.has(neighbor)) {
        visited.add(neighbor);
        queue.push(neighbor);
      }
    }
  }
  return {center,width,selected,anchor:[face.a,face.b,face.c],bary:bary.clone()};
}

export function createBodyStains(scene, map = null) {
  const material = new T.MeshStandardNodeMaterial({color:0x681e1b,transparent:true,
    depthWrite:false,roughness:.46,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2});
  if(map){
    const {texture,uniform,color,mix}=T.TSL;
    const sample=texture(map), age=uniform(0).onObjectUpdate(({object})=>object.userData.stainAge);
    const wetAge=uniform(0).onObjectUpdate(({object})=>object.userData.stainWetAge);
    const soak=age.smoothstep(0,1.12).mul(.72).add(.29);
    const wet=sample.g.mul(wetAge.smoothstep(1.6,16).oneMinus());
    const edge=soak.sub(sample.b).smoothstep(-.04,.075);
    material.opacityNode=sample.a.mul(edge);
    material.colorNode=mix(color(0x712a20),color(0x340c12),sample.r).mul(wet.mul(.16).add(.83));
    material.roughnessNode=wet.mul(-.55).add(.80);
  }
  const slots = [];
  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3();
  const vertices = [a,b,c];
  const ab = new T.Vector3(), ac = new T.Vector3(), normal = new T.Vector3();
  let serial = 0;

  function allocate() {
    const geometry = new T.BufferGeometry();
    const attrib = size => new T.BufferAttribute(new Float32Array(triangleLimit*3*size),size)
      .setUsage(T.DynamicDrawUsage);
    geometry.setAttribute("position",attrib(3));
    geometry.setAttribute("normal",attrib(3));
    geometry.setAttribute("uv",attrib(2));
    const mesh = new T.Mesh(geometry,material);
    mesh.name = "Infected impacts · clothing";
    mesh.renderOrder = -1;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    scene.add(mesh);
    const entry = {mesh,source:null,at:new T.Vector3(),carry:new T.Vector3()};
    slots.push(entry);
    return entry;
  }

  function updateOne(slot,dt=0,onDrip=null) {
    const {source, mesh, selected} = slot;
    let ancestor = source;
    while (ancestor && ancestor !== scene && ancestor.visible) ancestor = ancestor.parent;
    mesh.visible = ancestor === scene;
    if (!mesh.visible) return;
    const {position,normal: normals,uv} = mesh.geometry.attributes;
    const missing=source.userData.missingFaces;
    let vertex = 0;
    for (const {tri,q,faceIndex} of selected) {
      if(missing?.[faceIndex])continue;
      // Use exactly the same source vertices as the skinned character.
      source.getVertexPosition(tri[0],a).applyMatrix4(source.matrixWorld);
      source.getVertexPosition(tri[1],b).applyMatrix4(source.matrixWorld);
      source.getVertexPosition(tri[2],c).applyMatrix4(source.matrixWorld);
      normal.crossVectors(ab.subVectors(b,a),ac.subVectors(c,a)).normalize();
      for (let j=0;j<3;j++) {
        const p=vertices[j];
        p.addScaledVector(normal,.00055);
        position.setXYZ(vertex,p.x,p.y,p.z);
        if(missing)uv.setXY(vertex,q[j].u,q[j].v);
        normals.setXYZ(vertex++,normal.x,normal.y,normal.z);
      }
    }
    mesh.geometry.setDrawRange(0,vertex);
    mesh.visible=vertex>0;
    if(missing)uv.needsUpdate=true;
    position.needsUpdate = normals.needsUpdate = true;
    slot.age+=dt;slot.wetAge+=dt;
    mesh.userData.stainAge=slot.age;
    mesh.userData.stainWetAge=slot.wetAge;
    if(!onDrip || slot.part==="head")return;
    const [ia,ib,ic]=slot.anchor;
    source.getVertexPosition(ia,a).multiplyScalar(slot.bary.x);
    a.addScaledVector(source.getVertexPosition(ib,b),slot.bary.y)
      .addScaledVector(source.getVertexPosition(ic,c),slot.bary.z).applyMatrix4(source.matrixWorld);
    if(dt>0)slot.carry.subVectors(a,slot.at).divideScalar(dt).clampLength(0,2.4);
    slot.at.copy(a);
    if(slot.remaining && slot.age>=slot.nextDrip){
      onDrip(slot.at,slot.carry,slot.stage);slot.remaining--;
      slot.nextDrip+=.19+Math.random()*.30;
    }
  }

  return {
    add(hit, part, stage=1) {
      if (!hit?.object?.isSkinnedMesh || !hit.face) return;
      const source = hit.object;
      let owner = source;
      while (owner.parent && owner.parent !== scene) owner = owner.parent;
      const personal = slots.filter(s=>s.owner===owner).sort((a,b)=>a.serial-b.serial);
      if(source.userData.residentWoundLining){
        const close=personal.filter(s=>s.part===part && s.at.distanceToSquared(hit.point)<.18**2)
          .sort((a,b)=>a.at.distanceToSquared(hit.point)-b.at.distanceToSquared(hit.point))[0];
        if(close){
          close.stage=stage;close.wetAge=0;close.remaining=stage+2;close.nextDrip=close.age+.100;
        }
        return;
      }
      const patch = patchAt(hit,part,stage);
      if (!patch) return;
      const overlap = personal.find(s=>s.source===source
        && s.center.distanceToSquared(patch.center)<(patch.width*.29)**2);
      const unused = slots.find(s=>!s.source);
      const oldest = slots.length>=patchLimit ? slots.reduce((a,b)=>a.serial<b.serial ? a : b) : null;
      const slot = overlap ?? (personal.length>=actorLimit ? personal[0] : unused ?? oldest ?? allocate());
      Object.assign(slot,patch,{source,owner,serial:++serial,part,stage,age:slot===overlap?slot.age:0,wetAge:0,
        remaining:part==="head"?0:stage+1,nextDrip:.21+Math.random()*.15});
      slot.at.copy(hit.point);slot.carry.set(0,0,0);
      const {mesh,selected} = slot, uv = mesh.geometry.getAttribute("uv");
      let v = 0;
      for (const {q} of selected) for (const {u,v: y} of q) uv.setXY(v++,u,y);
      uv.needsUpdate = true;
      mesh.geometry.setDrawRange(0,selected.length*3);
      updateOne(slot);
    },
    update(dt=0,onDrip=null) {
      for (const slot of slots) if (slot.source) updateOne(slot,dt,onDrip);
    },
    reset() {
      for (const slot of slots) {
        slot.mesh.visible = false;
        slot.mesh.geometry.setDrawRange(0,0);
        slot.source = slot.owner = slot.center = slot.selected = null;
      }
      serial = 0;
    },
  };
}
