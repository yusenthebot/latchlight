import * as T from "three/webgpu";
import { residentSkin } from "./resident-damage-skin.js";

import { tornEdge, dampWall, wetInterior } from "./resident-wound-material.js";
const capMat=[tornEdge,dampWall,wetInterior];
const chipMat=new T.MeshStandardMaterial({vertexColors:true,roughness:.79,
  map:tornEdge.map,normalMap:tornEdge.normalMap,normalScale:new T.Vector2(.34,.34)});
const up=new T.Vector3(0,1,0), across=new T.Vector3(1,0,0);
const color=new T.Color(), tmp=new T.Vector3(), edge1=new T.Vector3(), edge2=new T.Vector3();
const fragmentLimit=16;

function fragmentShape() {
  const outline=[[1,.03],[.45,.36],[.22,.17],[-.04,.55],[-.53,.30],
    [-.88,.37],[-.70,-.04],[-.97,-.36],[-.24,-.29],[.13,-.53],[.33,-.19],[.66,-.28]];
  const positions=[],uv=[],pigment=[],index=[];
  const vertex=(x,y,z,shade)=>{
    positions.push(x,y,z);uv.push(.5+.45*x,.5+.76*z);
    color.setHex(shade);pigment.push(color.r,color.g,color.b);
  };
  for (let side=0;side<2;side++) {
    const offset=positions.length/3;
    vertex(0,side ? -.053 : .14,-.03,side ? 0x522326 : 0x85645d);
    for(const [i,[x,z]] of outline.entries()){
      const curl=.21*x*x+.12*x*z-.14*z;
      vertex(x,curl-(side ? .036+.065*(1-Math.abs(x)) : 0),z,
        side ? 0x602027 : [0x835751,0x78352f,0x986b5c,0x61302a][i%4]);
    }
    for(let i=0;i<outline.length;i++){
      const a=offset+1+i,b=offset+1+(i+1)%outline.length;
      if(side)index.push(offset,a,b);else index.push(offset,b,a);
    }
  }
  for(let i=0;i<outline.length;i++){
    const a=i+1,b=1+(i+1)%outline.length,back=outline.length+1;
    index.push(a,b,b+back,a,b+back,a+back);
  }
  const g=new T.BufferGeometry();
  g.setAttribute("position",new T.Float32BufferAttribute(positions,3));
  g.setAttribute("color",new T.Float32BufferAttribute(pigment,3));
  g.setAttribute("uv",new T.Float32BufferAttribute(uv,2));
  g.setIndex(index);g.computeVertexNormals();return g;
}
const chipGeo=fragmentShape();
chipGeo.computeBoundingBox();
const restLift=-chipGeo.boundingBox.min.y;

function breakCap(head,surfaces,incoming,pattern) {
  const neck=head.parent;
  const base=head.getWorldPosition(new T.Vector3()), axis=base.clone().sub(neck.getWorldPosition(tmp)).normalize();
  if(axis.lengthSq()<.9)axis.copy(up);
  const u=incoming.clone().addScaledVector(axis,-incoming.dot(axis));
  if(u.lengthSq()<.08)u.crossVectors(axis,Math.abs(axis.y)>.88?across:up);
  u.normalize();
  const v=new T.Vector3().crossVectors(axis,u);
  const sample=[];
  for(const surface of surfaces)surface.collar(base,axis,sample);
  const center=new T.Vector3();
  if(sample.length){for(const p of sample)center.add(p);center.multiplyScalar(1/sample.length);}
  else center.copy(base).addScaledVector(axis,-.02);
  const count=20, bins=Array.from({length:count},()=>[]);
  for(const p of sample){
    tmp.subVectors(p,center);
    const x=tmp.dot(u), y=tmp.dot(v);
    const k=(Math.round(Math.atan2(y,x)*count/(Math.PI*2))+count)%count;
    bins[k].push([Math.hypot(x,y),tmp.dot(axis)]);
  }
  const positions=[],colors=[],uvs=[],groups=[[],[],[]];
  const pigments=[
    [0x5d3930,0x78534a,0x5d3a35],[0x73332a,0x742d2b,0x915c43,0x61302c],
    [0x792b2a,0x4f211d,0x77332d],[0x3a181a,0x5b2224,0x533030],[0x381921,0x4e1c20,0x5f2728],
  ];
  function vertex(p,tint,x,y){
    neck.worldToLocal(tmp.copy(p));positions.push(tmp.x,tmp.y,tmp.z);
    color.setHex(tint);colors.push(color.r,color.g,color.b);
    uvs.push(x,y);
  }
  for(let ring=0;ring<5;ring++)for(let k=0;k<count;k++){
    const angle=Math.PI*2*k/count;
    const bin=bins[k].sort((a,b)=>a[0]-b[0]);
    const [r,h]=bin.length?bin[Math.floor((bin.length-1)*.84)]:[.060,0];
    const radius=T.MathUtils.clamp(r,.035,.083)*[.80,1.05,.76,.52,.22][ring];
    const asymmetric=.013*Math.cos(angle+.28);
    const ridge=.007*Math.sin(angle*3+pattern)+.003*Math.cos(angle*7-.6*pattern);
    const height=T.MathUtils.clamp(h,-.018,.018)*[.35,.82,.43,.19,0][ring]+
      [-.033,.002,-.001,-.013,-.021][ring]+ridge*(ring===2?1:.51)+asymmetric*[.4,1,.78,.49,.17][ring];
    const p=center.clone().addScaledVector(u,Math.cos(angle)*radius*[1,1.04,.98,.9,.75][ring]+ring*.0025)
      .addScaledVector(v,Math.sin(angle)*radius).addScaledVector(axis,height);
    const palette=pigments[ring];
    vertex(p,palette[(k+ring)%palette.length],.5+Math.cos(angle)*radius*7,.5+Math.sin(angle)*radius*7);
  }
  vertex(center.clone().addScaledVector(u,.013).addScaledVector(v,-.005).addScaledVector(axis,-.029),0x311318,.59,.46);
  for(let k=0;k<count;k++){
    const n=(k+1)%count;
    for(let r=0;r<4;r++){
      const i=r*count;
      groups[r===0?0:r<=2?1:2].push(i+k,i+n,i+n+count,i+k,i+n+count,i+k+count);
    }
    groups[2].push(4*count+k,4*count+n,5*count);
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute("position",new T.Float32BufferAttribute(positions,3));
  geo.setAttribute("color",new T.Float32BufferAttribute(colors,3));
  geo.setAttribute("uv",new T.Float32BufferAttribute(uvs,2));
  let start=0;
  for(const [layer,indices] of groups.entries()){
    geo.addGroup(start,indices.length,layer);start+=indices.length;
  }
  geo.setIndex(groups.flat());geo.computeVertexNormals();
  const cap=new T.Mesh(geo,capMat);cap.name="Infected damage · neck";
  cap.castShadow=cap.receiveShadow=true;neck.add(cap);
  return cap;
}

export function createResidentDamageArt(avatar,root,scene,terrain,world=null,hitMeshes=null){
  const surfaces=[], budget={triangles:0};
  root.traverse(node=>{if(node.isSkinnedMesh)surfaces.push(residentSkin(node,avatar.volumes,hitMeshes,budget));});
  const head=avatar.volumes.find(v=>v.part==="head").bone;
  const regions=new Set(), hidden=[];
  const facing=new T.Vector3(), tangent=new T.Vector3(), vertical=new T.Vector3();
  const position=new T.Vector3(), transform=new T.Object3D(), ray=new T.Raycaster(), wallHits=[];
  let cap, fragments, serial=0, removedFaces=0, headBroken=false;
  const flying=[];

  function release(point,direction,isHead){
    if(!fragments){
      fragments=new T.InstancedMesh(chipGeo,chipMat,fragmentLimit);
      fragments.name="Infected damage · fragments";
      fragments.castShadow=fragments.receiveShadow=true;fragments.frustumCulled=false;
      fragments.instanceMatrix.setUsage(T.DynamicDrawUsage);fragments.count=0;scene.add(fragments);
    }
    const count=isHead?9:4;
    for(let i=0;i<count;i++){
      const k=serial++%fragmentLimit;
      const f=flying[k]??={pos:new T.Vector3(),velocity:new T.Vector3(),spin:new T.Vector3(),angle:new T.Euler(),scale:new T.Vector3()};
      const fan=(i<3 ? i*.49+.18 : i*2.39996)+Math.random()*.73;
      const radius=(isHead?.023:.013)*(.55+Math.random());
      f.pos.copy(point).addScaledVector(facing,.012)
        .addScaledVector(tangent,Math.cos(fan)*radius).addScaledVector(vertical,Math.sin(fan)*radius*.8);
      const reach=(isHead?1.20:.82)*(.39+Math.random()*.94);
      f.velocity.copy(tangent).multiplyScalar(Math.cos(fan)*reach)
        .addScaledVector(vertical,Math.sin(fan)*reach).addScaledVector(direction,Math.random()*.62-.2);
      f.velocity.y+=.10+Math.random()*.67;
      const size=(isHead?.020:.017)*(i===0?1.22:.27+Math.random()**1.35*.77);
      f.scale.set(size*(.91+Math.random()*.36),size*(.68+Math.random()*.32),size*(.58+Math.random()*.58));
      f.angle.set(Math.random()*Math.PI,Math.random()*Math.PI,Math.random()*Math.PI);
      f.spin.set(Math.sin(fan)*7,Math.cos(fan)*8.5,4+Math.random()*6);
      f.base=root.position.y;f.life=3.3+Math.random()*.72;f.bounces=0;f.sleep=false;
    }
    update(0);
  }

  function update(dt){
    if(!fragments || (!fragments.count && !flying.some(f=>f.life>0)))return;
    let count=0;
    for(const f of flying){
      if(f.life<=0)continue;
      f.life-=dt;
      if(f.life<=0)continue;
      if(!f.sleep && dt>0){
        f.velocity.y-=dt*8.3;
        position.copy(f.pos).addScaledVector(f.velocity,dt);
        if(world && f.bounces<2){
          tmp.subVectors(position,f.pos);
          const distance=tmp.length();
          if(distance>.002){
            ray.set(f.pos,tmp.divideScalar(distance));ray.near=.001;ray.far=distance;
            wallHits.length=0;
            ray.intersectObjects(world.nearbyWalls?.(ray)??world.colliders,false,wallHits);
            if(wallHits[0]?.face){
              const surface=wallHits[0];tmp.copy(surface.face.normal).transformDirection(surface.object.matrixWorld);
              if(tmp.dot(f.velocity)>0)tmp.negate();
              position.copy(surface.point).addScaledVector(tmp,.003);f.velocity.reflect(tmp).multiplyScalar(.32);f.bounces++;
            }
          }
        }
        const floor=(terrain?.surfaceAt?.(position.x,position.z,f.base)??f.base)+f.scale.y*restLift;
        if(position.y<=floor && f.velocity.y<0){
          position.y=floor;f.bounces++;f.velocity.y*=-.21;f.velocity.x*=.47;f.velocity.z*=.47;
          if(f.bounces>=2 || f.velocity.y<.21){f.sleep=true;f.angle.x=f.angle.z=0;}
        }
        if(!f.sleep){f.angle.x+=f.spin.x*dt;f.angle.y+=f.spin.y*dt;f.angle.z+=f.spin.z*dt;}
        f.pos.copy(position);
      }
      transform.position.copy(f.pos);transform.rotation.copy(f.angle);
      transform.scale.copy(f.scale).multiplyScalar(Math.min(1,f.life*3));
      transform.updateMatrix();fragments.setMatrixAt(count++,transform.matrix);
    }
    fragments.count=count;fragments.visible=count>0;
    if(count)fragments.instanceMatrix.needsUpdate=true;
  }

  function strike(volume,event,contact,worldPoint,incoming){
    if(headBroken || !volume || !event || !worldPoint)return;
    const isHead=event.part==="head" && event.dead;
    if(!isHead && event.stage<2)return;
    facing.copy(incoming).negate().normalize();
    if(contact?.object?.isSkinnedMesh && contact.face){
      const {object,face}=contact;
      object.localToWorld(object.getVertexPosition(face.a,tmp));
      object.localToWorld(object.getVertexPosition(face.b,edge1));
      object.localToWorld(object.getVertexPosition(face.c,edge2));
      edge1.sub(tmp);edge2.sub(tmp);edge1.cross(edge2).normalize();
      if(edge1.dot(facing)>.17)facing.copy(edge1);
    }
    const incidence=Math.abs(facing.dot(incoming));
    tangent.copy(incoming).addScaledVector(facing,-incoming.dot(facing));
    if(tangent.lengthSq()<.21)tangent.crossVectors(Math.abs(facing.y)>.91?across:up,facing);
    tangent.normalize();
    vertical.crossVectors(facing,tangent);
    const seed=((Math.imul((contact?.faceIndex??0)+23,139)*(31+head.id%7))>>>0)%283;
    const pattern=seed*.111;
    if(isHead){
      cap=breakCap(head,surfaces,incoming,pattern);
      head.traverse(node=>{
        if(node.isMesh && !node.isSkinnedMesh && node.visible){
          hidden.push(node);node.visible=false;
        }
      });
      const hair=root.getObjectByName("Custodian_Hair");
      if(hair && hair.visible){hidden.push(hair);hair.visible=false;}
      headBroken=true;
    }
    const point=contact?.point??worldPoint;
    let count=0;
    for(const surface of surfaces)count+=surface.cut(event.region,event.stage,point,facing,tangent,vertical,
      contact,1-incidence,pattern);
    removedFaces+=count;
    if(count)regions.add(event.region);
    if(isHead || event.ruptured)release(point,incoming,isHead);
  }

  return {
    strike,update,
    get stats(){return {removedFaces,openRegions:regions.size,headBroken,debris:fragments?.count??0};},
    reset(){
      for(const surface of surfaces)surface.reset();
      if(cap){cap.removeFromParent();cap.geometry.dispose();cap=null;}
      for(const node of hidden)node.visible=true;
      hidden.length=0;regions.clear();removedFaces=serial=0;headBroken=false;
      for(const f of flying)f.life=0;
      if(fragments){fragments.visible=false;fragments.count=0;}
    },
  };
}
