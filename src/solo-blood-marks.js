import * as T from "three/webgpu";
import { bloodAtlas } from "./solo-blood-art.js";

const up=new T.Vector3(0,1,0), east=new T.Vector3(1,0,0);
const stampRow={spray:0,bead:1,pool:2};

function markMaterial(atlas,clock,wall){
  const {attribute,uv,vec2,texture,color,mix}=T.TSL;
  const finish=attribute("bloodFinish","vec2");
  const brush=attribute("bloodBrush","vec4"), timing=attribute("bloodTiming","vec4");
  const clip = attribute("bloodClip","vec4");
  const coord = uv();
  const bounds = coord.x.greaterThanEqual(clip.x).and(coord.y.greaterThanEqual(clip.y))
    .and(coord.x.lessThanEqual(clip.z)).and(coord.y.lessThanEqual(clip.w));
  const pos=uv().sub(.5);
  const tu=pos.x.mul(brush.z).add(pos.y.mul(brush.w));
  const tv=pos.y.mul(brush.z).sub(pos.x.mul(brush.w));
  function read(tile,coord){
    const guarded=coord.clamp(.003,.997);
    return texture(atlas,guarded.add(vec2(brush.x,tile)).mul(.25));
  }
  const wet=read(brush.y,vec2(tu,tv).add(.5));
  const age=clock.sub(timing.x).max(0);
  const arrival=age.sub(wet.r.mul(.078)).smoothstep(0,.032);
  let coverage=wet.a.mul(arrival), density=wet.g, film=wet.b;
  if(wall){
    // The directional fan turns with the contact. The run always follows gravity.
    const run=read(3,uv());
    const flow=run.a.mul(timing.y).mul(age.sub(run.r.mul(1.24).add(.11)).smoothstep(0,.095));
    density=mix(density,density.max(run.g),flow);
    film=mix(film,film.max(run.b),flow);
    coverage=coverage.max(flow);
  }
  const dry=age.smoothstep(1.4,18);
  const material=new T.MeshStandardNodeMaterial({transparent:true,depthWrite:false,
    polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2});
  const fresh=mix(color(0x431418),color(0x210508),density);
  material.colorNode=mix(fresh,fresh.mul(color(0xc3a19a)),dry.mul(.75)).mul(timing.w);
  material.opacityNode=bounds.select(coverage,0);
  material.roughnessNode=mix(finish.x.add(film.oneMinus().mul(finish.y)),.78,dry);
  return material;
}

const footprint=[[-.50,-.50],[-.50,.50],[.50,-.50],[.50,.50],[-.50,0],[.50,0],[0,-.50],[0,.50]];
const capacity=36, majorSlots=16;
const receivers = new Set(["wood","stone","concrete","metal","tile","steel","plaster","ceramic","plastic","fabric"]);
export function createBloodMarks(scene) {
  const batches=new Map(),clock=T.TSL.uniform(0);
  const atlas=bloodAtlas();
  const shape=new T.Object3D(), normal=new T.Vector3(), tangent=new T.Vector3(), rise=new T.Vector3();
  const check=new T.Raycaster(), hits=[], normalMatrix=new T.Matrix3(), mat=new T.Matrix4(), scale=new T.Vector3();
  check.firstHitOnly = true;
  const inverse=new T.Matrix4(), localBasis=new T.Matrix3(), localCenter=new T.Vector3();
  const localRight=new T.Vector3(), localUp=new T.Vector3(), bounds=new T.Vector4();
  const dominant = v=>Math.abs(v.x)>Math.abs(v.y) ? (Math.abs(v.x)>Math.abs(v.z) ? 0 : 2)
    : (Math.abs(v.y)>Math.abs(v.z) ? 1 : 2);
  function batch(wall) {
    if(batches.has(wall))return batches.get(wall);
    const plane=new T.PlaneGeometry(1,1);
    const brush=new T.InstancedBufferAttribute(new Float32Array(capacity*4),4).setUsage(T.DynamicDrawUsage);
    const timing=brush.clone(), clip=brush.clone();
    const finish=new T.InstancedBufferAttribute(new Float32Array(capacity*2),2).setUsage(T.DynamicDrawUsage);
    plane.setAttribute("bloodFinish",finish);
    plane.setAttribute("bloodClip",clip);
    plane.setAttribute("bloodBrush",brush);plane.setAttribute("bloodTiming",timing);
    const mesh=new T.InstancedMesh(plane,markMaterial(atlas,clock,wall),capacity);
    mesh.name="Infected impacts · stain";mesh.userData.wall=wall;
    mesh.renderOrder=-1;
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);mesh.count=0;mesh.visible=false;
    mesh.frustumCulled=false;mesh.receiveShadow=true;scene.add(mesh);
    const slots=Array.from({length:capacity},()=>({
      host:null, local:new T.Matrix4(), prior:new T.Matrix4(), age:0, grow:0, pool:false,
    }));
    const group={mesh,brush,timing,finish,clip,slots,next:0,major:0,minor:0};
    batches.set(wall,group);
    return group;
  }
  function supported(contact,extent,aspect) {
    for(const [x,y] of footprint) {
      check.ray.origin.copy(contact.point).addScaledVector(tangent,x*extent)
        .addScaledVector(rise,y*extent*aspect).addScaledVector(normal,.020);
      check.ray.direction.copy(normal).negate();check.near=0;check.far=.044;hits.length=0;
      const sample=check.intersectObject(contact.object,false,hits)[0];
      if(!sample?.face || Math.abs(sample.distance-.020)>.004) return false;
      if(sample.face.normal.dot(contact.face.normal)<.98) return false;
    }
    return true;
  }
  // For planar box faces, clip the stamp in the receiver's own axes.
  // Other mesh faces keep a conservative same-surface footprint.
  function boxClip(contact,extent,aspect) {
    const {object,point}=contact, geometry=object.geometry;
    if (geometry.type!=="BoxGeometry") return false;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    localBasis.setFromMatrix4(inverse);
    localCenter.copy(point).applyMatrix4(inverse);
    localRight.copy(tangent).multiplyScalar(extent).applyMatrix3(localBasis);
    localUp.copy(rise).multiplyScalar(extent*aspect).applyMatrix3(localBasis);
    const x=dominant(localRight), y=dominant(localUp);
    const dx=localRight.getComponent(x), dy=localUp.getComponent(y);
    if (x===y || Math.abs(dx)<.9999*localRight.length() || Math.abs(dy)<.9999*localUp.length()) return false;
    const {min,max}=geometry.boundingBox;
    const left=.5+(min.getComponent(x)-localCenter.getComponent(x))/dx;
    const right=.5+(max.getComponent(x)-localCenter.getComponent(x))/dx;
    const bottom=.5+(min.getComponent(y)-localCenter.getComponent(y))/dy;
    const top=.5+(max.getComponent(y)-localCenter.getComponent(y))/dy;
    bounds.set(Math.min(left,right),Math.min(bottom,top),Math.max(left,right),Math.max(bottom,top));
    return true;
  }
  function write(group,i,slot) {
    const t=T.MathUtils.clamp(slot.age/slot.grow,0,1);
    let reach=slot.pool ? .23+.77*t*(2-t) : 1;
    if(slot.age<0)reach=0;
    scale.set(reach,reach,1);
    mat.multiplyMatrices(slot.host.matrixWorld,slot.local).scale(scale);
    group.mesh.setMatrixAt(i,mat);group.mesh.instanceMatrix.needsUpdate=true;
    slot.prior.copy(slot.host.matrixWorld);
  }
  const hidden = new T.Matrix4().makeScale(0,0,0);
  batch(true);
  batch(false);
  for (const {mesh} of batches.values()) {
    for (let i=0; i<capacity; i++) mesh.setMatrixAt(i,hidden);
    mesh.instanceMatrix.needsUpdate=true;
  }
  return {
    add(contact,extent,delay=0,grow=.13,kind=null,travel=null,minExtent=.042) {
      const host=contact?.object;
      if (!host || !contact.face) return false;
      const surface=host.userData.surface;
      if(!receivers.has(surface))return false;
      normal.copy(contact.face.normal).applyNormalMatrix(normalMatrix.getNormalMatrix(host.matrixWorld));
      if(normal.y<-.52)return false;
      const wall=normal.y<.68;
      tangent.crossVectors(wall?up:east,normal).normalize();
      rise.crossVectors(normal,tangent);
      const brushKind=kind??(wall?"spray":"pool");
      const aspect=wall?1.12:.86+Math.random()*.20;
      inverse.copy(host.matrixWorld).invert();
      bounds.set(0,0,1,1);
      if (!boxClip(contact,extent,aspect)) {
        while(!supported(contact,extent,aspect)){
          if(extent<=minExtent)return false;
          extent=Math.max(minExtent,extent*.56);
        }
      }
      const group=batch(wall), {mesh,slots}=group, order=group.next++;
      const major=brushKind!=="bead" && extent>=.13;
      const i=major ? group.major++%majorSlots : majorSlots + group.minor++%(capacity-majorSlots);
      const slot=slots[i];
      shape.position.copy(contact.point).addScaledVector(normal,.002);
      shape.quaternion.setFromRotationMatrix(mat.makeBasis(tangent,rise,normal));
      shape.scale.set(extent,extent*aspect,1);shape.updateMatrix();
      slot.host=host;slot.local.multiplyMatrices(inverse,shape.matrix);
      slot.age=-delay;slot.grow=grow;slot.pool=brushKind==="pool";
      const across=travel?.dot(tangent)??0, vertical=travel?.dot(rise)??0;
      const angle=Math.hypot(across,vertical)>.16?Math.atan2(vertical/aspect,across):Math.random()*Math.PI*2;
      group.brush.setXYZW(i,order%4,stampRow[brushKind],Math.cos(angle),Math.sin(angle));
      const runs=wall && brushKind==="spray"?T.MathUtils.smoothstep(extent,.16,.57):0;
      const material=Array.isArray(host.material) ? host.material[contact.face.materialIndex] : host.material;
      const sealed=surface==="metal" || surface==="steel" || surface==="tile" || surface==="ceramic" ||
        (surface==="stone" && !wall && !!material?.roughnessMap);
      group.finish.setXY(i,sealed?.12:.42,sealed?.06:.16);
      group.timing.setXYZW(i,clock.value+delay,runs,1,.89+Math.random()*.15);
      group.clip.setXYZW(i,bounds.x,bounds.y,bounds.z,bounds.w);
      group.brush.needsUpdate=group.timing.needsUpdate=group.finish.needsUpdate=group.clip.needsUpdate=true;
      // Slots are split by priority and initialized with zero area.
      mesh.count=Math.max(mesh.count,i+1);
      mesh.visible=true;
      write(group,i,slot);
      return true;
    },
    update(dt) {
      clock.value+=dt;
      for(const group of batches.values()) for(let i=0;i<group.slots.length;i++) {
        const slot=group.slots[i];
        if (!slot.host) continue;
        const growing=slot.age<slot.grow;
        if(growing)slot.age+=dt;
        if(growing || !slot.prior.equals(slot.host.matrixWorld))write(group,i,slot);
      }
    },
    reset() {
      clock.value=0;
      for(const group of batches.values()){
        for (let i=0; i<capacity; i++) {
          group.slots[i].host=null;
          group.mesh.setMatrixAt(i,hidden);
        }
        group.mesh.instanceMatrix.needsUpdate=true;
        group.next=group.major=group.minor=group.mesh.count=0;
        group.mesh.visible=false;
      }
    },
  };
}
