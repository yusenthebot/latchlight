import * as T from "three/webgpu";
import { bloodAtlas } from "./solo-blood-art.js";

const up=new T.Vector3(0,1,0), east=new T.Vector3(1,0,0);
const stampRow={spray:0,bead:1,pool:2};

function markMaterial(atlas,clock,wall){
  const {attribute,uv,vec2,texture,color,mix}=T.TSL;
  const brush=attribute("bloodBrush","vec4"), timing=attribute("bloodTiming","vec4");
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
  const dry=age.mul(timing.z).smoothstep(1.4,18);
  const material=new T.MeshStandardNodeMaterial({transparent:true,depthWrite:false,
    polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2});
  const fresh=mix(color(0x862c23),color(0x390a12),density);
  material.colorNode=mix(fresh,fresh.mul(color(0xc3a19a)),dry.mul(.75)).mul(timing.w);
  material.opacityNode=coverage;
  material.roughnessNode=mix(film.mul(-.40).add(.62),.80,dry);
  return material;
}

const footprint=[[-.47,0],[.47,0],[0,-.49],[0,.44],[-.32,-.32],[.32,-.32],[-.32,.32],[.32,.32]];
const capacity=24;
export function createBloodMarks(scene) {
  const batches=new Map(),clock=T.TSL.uniform(0);
  let atlas;
  const shape=new T.Object3D(), normal=new T.Vector3(), tangent=new T.Vector3(), rise=new T.Vector3();
  const check=new T.Raycaster(), hits=[], normalMatrix=new T.Matrix3(), mat=new T.Matrix4(), scale=new T.Vector3();
  function batch(wall) {
    if(batches.has(wall))return batches.get(wall);
    atlas??=bloodAtlas();
    const plane=new T.PlaneGeometry(1,1);
    const brush=new T.InstancedBufferAttribute(new Float32Array(capacity*4),4).setUsage(T.DynamicDrawUsage);
    const timing=brush.clone();
    plane.setAttribute("bloodBrush",brush);plane.setAttribute("bloodTiming",timing);
    const mesh=new T.InstancedMesh(plane,markMaterial(atlas,clock,wall),capacity);
    mesh.name="Infected impacts · stain";mesh.userData.wall=wall;
    mesh.renderOrder=-1;
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);mesh.count=0;
    mesh.frustumCulled=false;mesh.receiveShadow=true;scene.add(mesh);
    const group={mesh,brush,timing,slots:[],next:0};batches.set(wall,group);return group;
  }
  function supported(contact,extent,aspect) {
    for(const [x,y] of footprint) {
      check.ray.origin.copy(contact.point).addScaledVector(tangent,x*extent)
        .addScaledVector(rise,y*extent*aspect).addScaledVector(normal,.020);
      check.ray.direction.copy(normal).negate();check.near=0;check.far=.044;hits.length=0;
      if(!check.intersectObject(contact.object,false,hits).length)return false;
    }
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
  return {
    add(contact,extent,delay=0,grow=.13,kind=null,travel=null,minExtent=.042) {
      const host=contact.object;
      if(!["wood","stone","metal"].includes(host.userData.surface))return false;
      normal.copy(contact.face.normal).applyNormalMatrix(normalMatrix.getNormalMatrix(host.matrixWorld));
      if(normal.y<-.52)return false;
      const wall=normal.y<.68;
      tangent.crossVectors(wall?up:east,normal).normalize();
      rise.crossVectors(normal,tangent);
      const brushKind=kind??(wall?"spray":"pool");
      const aspect=wall?1.12:.86+Math.random()*.20;
      while(!supported(contact,extent,aspect)){
        if(extent<=minExtent)return false;
        extent=Math.max(minExtent,extent*.56);
      }
      const group=batch(wall), {mesh,slots}=group, order=group.next++, i=order%capacity;
      const slot=slots[i]??={local:new T.Matrix4(),prior:new T.Matrix4()};
      shape.position.copy(contact.point).addScaledVector(normal,.002);
      shape.quaternion.setFromRotationMatrix(mat.makeBasis(tangent,rise,normal));
      shape.scale.set(extent,extent*aspect,1);shape.updateMatrix();
      slot.host=host;slot.local.copy(host.matrixWorld).invert().multiply(shape.matrix);
      slot.age=-delay;slot.grow=grow;slot.pool=brushKind==="pool";
      const across=travel?.dot(tangent)??0, vertical=travel?.dot(rise)??0;
      const angle=Math.hypot(across,vertical)>.16?Math.atan2(vertical/aspect,across):Math.random()*Math.PI*2;
      group.brush.setXYZW(i,order%4,stampRow[brushKind],Math.cos(angle),Math.sin(angle));
      const runs=wall && brushKind==="spray"?T.MathUtils.smoothstep(extent,.16,.57):0;
      const drying=host.userData.surface==="metal"?.63:host.userData.surface==="wood"?1.23:1;
      group.timing.setXYZW(i,clock.value+delay,runs,drying,.81+Math.random()*.25);
      group.brush.needsUpdate=group.timing.needsUpdate=true;
      mesh.count=slots.length;mesh.visible=true;write(group,i,slot);
      return true;
    },
    update(dt) {
      clock.value+=dt;
      for(const group of batches.values()) for(let i=0;i<group.slots.length;i++) {
        const slot=group.slots[i], growing=slot.age<slot.grow;
        if(growing)slot.age+=dt;
        if(growing || !slot.prior.equals(slot.host.matrixWorld))write(group,i,slot);
      }
    },
    reset() {
      clock.value=0;
      for(const group of batches.values()){
        group.slots.length=0;group.next=0;group.mesh.count=0;group.mesh.visible=false;
      }
    },
  };
}
