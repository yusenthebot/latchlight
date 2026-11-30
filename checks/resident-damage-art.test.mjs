import assert from "node:assert/strict";
import test from "node:test";
import * as T from "three/webgpu";
import { infectionRigs } from "../tools/infected-rigs.mjs";
import { makeInfected } from "../src/infected.js";
import { createResidentDamageArt } from "../src/resident-damage-art.js";
import { createResidentInjuries, woundResident } from "../src/resident-injuries.js";
import { createResidentTrace, createResidentRegionLookup } from "../src/resident-shot-surface.js";
import { houseActorGround as terrain } from "../src/solo-actor-ground.js";
import { createBodyStains } from "../src/solo-body-stain.js";

function make(rig,id,scene=new T.Scene()){
  const actor=makeInfected(rig,id,null,false,null,false,terrain,true), skin=[];
  scene.add(actor.root);
  actor.update(.016,{speed:0,down:false});
  actor.root.traverse(n=>{if(n.isSkinnedMesh)skin.push(n);});
  const base=skin.map(m=>[m,m.geometry]);
  const art=createResidentDamageArt(actor,actor.root,scene,terrain,null,skin);
  const where=createResidentRegionLookup(actor), trace=createResidentTrace(), injuries=createResidentInjuries();
  const hit=ray=>trace(skin,ray,.65);
  const fire=ray=>{
    const contact=hit(ray);
    assert.ok(contact,"An actual triangle intercepts the shot");
    const volume=where(contact), injury=woundResident(injuries,volume);
    art.strike(volume,injury,contact,contact.point,ray.direction);
    return {contact,injury};
  };
  return {actor,art,skin,scene,base,where,hit,fire,injuries};
}

function raysTo(unit,part,side){
  const result=[];
  for(const vol of unit.actor.volumes.filter(v=>v.part===part && (!side || v.side===side))){
    for(const y of part==="head"?[.051,.077,.102]:[0,.022,-.025]){
      for(const x of [-.035,0,.035]){
        const ray=new T.Ray(vol.pos.clone().add(new T.Vector3(x,y,.30)),new T.Vector3(0,0,-1));
        const h=unit.hit(ray);
        if(h && unit.where(h).part===part && (!side || unit.where(h).side===side))result.push(ray);
      }
    }
  }
  return result;
}

function assertContinuousLining(lining){
  const {geometry}=lining;
  const {position,normal,color,skinIndex,skinWeight}=geometry.attributes;
  const worldScale=lining.matrixWorld.getMaxScaleOnAxis();
  const byPosition=new Map(), checked=new Set();
  const before=new T.Vector3(), after=new T.Vector3();
  let sharedEdges=0;
  for(const {start,count,materialIndex} of geometry.groups){
    if(!materialIndex)continue;
    assert.ok(lining.material[materialIndex].specularIntensity<=.30);
    for(let j=start;j<start+count;j++){
      const index=geometry.index.getX(j);
      if(checked.has(index))continue;
      checked.add(index);
      const point=before.fromBufferAttribute(position,index).toArray()
        .map(value=>Math.round(value*worldScale*1e5));
      const weights=Array.from({length:4},(_,k)=>[
        skinIndex.getComponent(index,k),Math.round(skinWeight.getComponent(index,k)*256),
      ]).sort((a,b)=>a[0]-b[0]);
      // Within one material, separate entries at this point came from different source faces.
      const key=[materialIndex,...point,...weights.flat()].join(",");
      const previous=byPosition.get(key);
      if(previous===undefined){
        byPosition.set(key,index);
        continue;
      }
      sharedEdges++;
      assert.ok(before.fromBufferAttribute(normal,index).dot(after.fromBufferAttribute(normal,previous))>.998,
        "Touching faces use the same normal across the wound lining");
      assert.ok(before.fromBufferAttribute(color,index).distanceTo(after.fromBufferAttribute(color,previous))<.011,
        "Tint follows the surface instead of changing on triangle boundaries");
    }
  }
  return sharedEdges;
}

for(const [i,rig] of infectionRigs.entries()){
  test("A repeated shot opens the rendered side, then strikes its animated lining on rig "+i,()=>{
    const a=make(rig,i), other=make(rig,i,a.scene);
    // A second actor shares the authored geometry but receives no damage.
    other.actor.root.position.x=2;
    const candidates=raysTo(a,"leg","left");
    assert.ok(candidates.length>0);
    const ray=candidates[Math.floor(candidates.length/2)];
    const first=a.fire(ray);
    assert.equal(first.injury.stage,1);
    assert.equal(a.art.stats.removedFaces,0);
    assert.equal(a.fire(ray).injury.stage,2);
    const partial=a.art.stats.removedFaces;
    assert.ok(partial>0);
    const {contact,injury}=a.fire(ray);
    assert.equal(contact.object.userData.residentWoundLining,true);
    assert.ok(contact.distance>first.contact.distance+.005,"The ray travels down into the reconstructed cavity");
    assert.equal(injury.stage,3);
    assert.equal(injury.region,"leftLeg");
    assert.ok(a.art.stats.removedFaces>partial);
    assert.equal(a.injuries.zones.rightLeg,0);
    assert.equal(a.art.stats.debris,4);
    assert.equal(a.art.stats.headBroken,false);
    assert.equal(a.art.stats.openRegions,1);
    const cut=a.base.find(([mesh])=>mesh.userData.missingFaces), [source,original]=cut;
    assert.notEqual(source.geometry,original);
    assert.equal(source.geometry.attributes.position,original.attributes.position);
    assert.ok(other.base.every(([mesh,g])=>mesh.geometry===g && !mesh.userData.missingFaces));
    const lining=a.skin.find(m=>m.userData.residentWoundLining&&m.skeleton===source.skeleton&&m.boundingSphere===source.boundingSphere);
    assert.ok(lining);assert.equal(lining.material[0],source.material);
    assert.ok(lining.geometry.groups.some(g=>g.materialIndex===0),"The unbroken portion preserves original cloth");
    assert.ok(lining.geometry.groups.some(g=>g.materialIndex===3),"A true inner surface receives the repeat shot");
    assert.equal(lining.geometry.attributes.uv.count,lining.geometry.attributes.position.count);
    assert.ok(lining.material[1].roughness>lining.material[2].roughness &&
      lining.material[2].roughness>lining.material[3].roughness);
    assert.equal(lining.material[1].map,lining.material[3].map);
    assert.ok(a.skin.filter(n=>n.userData.residentWoundLining)
      .reduce((sum,part)=>sum+part.geometry.index.count/3,0)<=2600);
    const before=lining.getVertexPosition(0,new T.Vector3()).applyMatrix4(lining.matrixWorld);
    for(let k=0;k<18;k++)a.actor.update(1/30,{speed:1.6,down:false});
    const after=lining.getVertexPosition(0,new T.Vector3()).applyMatrix4(lining.matrixWorld);
    assert.ok(before.distanceTo(after)>.018);
    a.art.reset();
    assert.deepEqual(a.art.stats,{removedFaces:0,openRegions:0,headBroken:false,debris:0});
    assert.ok(a.base.every(([m,g])=>m.geometry===g && !m.userData.missingFaces));
    assert.ok(a.skin.filter(m=>m.userData.residentWoundLining).every(m=>!m.visible&&!m.geometry.drawRange.count));
  });

  test("Repeated chest damage keeps its skinned shading smooth across source faces on rig "+i,()=>{
    const a=make(rig,i), rays=raysTo(a,"torso");
    assert.ok(rays.length);
    const ray=rays[Math.floor(rays.length/2)];
    a.fire(ray);
    a.fire(ray);
    const third=a.fire(ray);
    assert.equal(third.injury.region,"torso");
    assert.equal(third.injury.stage,3);
    const linings=a.skin.filter(mesh=>mesh.userData.residentWoundLining);
    assert.ok(linings.length);
    const sharedEdges=linings.reduce((sum,lining)=>sum+assertContinuousLining(lining),0);
    assert.ok(sharedEdges>=8,`The check crosses multiple source faces at ${sharedEdges} points`);
  });

  test("First head contact takes out the original silhouette and headwear on rig "+i,()=>{
    // These IDs wear a fitted hard hat and grinder goggles respectively.
    const a=make(rig,i===0?4:1), head=a.actor.volumes.find(v=>v.part==="head").bone;
    const rays=raysTo(a,"head");
    assert.ok(rays.length>=6);
    const stains=createBodyStains(a.scene);
    stains.add(a.hit(rays[1]),"head");
    const oldMark=a.scene.getObjectByName("Infected impacts · clothing");
    assert.ok(oldMark.visible && oldMark.geometry.drawRange.count>0);
    const attached=[];head.traverse(n=>{if(n.isMesh && !n.isSkinnedMesh && n.visible)attached.push(n);});
    assert.ok(attached.length>0);
    const {injury,contact}=a.fire(rays[1]);
    assert.ok(injury.dead&&a.art.stats.headBroken);
    stains.update();
    assert.equal(oldMark.geometry.drawRange.count,0,"A stain cannot remain suspended on the departed head surface");
    assert.ok(a.art.stats.removedFaces>500);
    assert.ok(attached.every(n=>!n.visible));
    for(const ray of rays){
      const hit=a.hit(ray);
      assert.ok(!hit||a.where(hit).part!=="head","No surviving head triangle in the former silhouette");
    }
    const cap=a.actor.root.getObjectByName("Infected damage · neck");
    assert.equal(cap.parent,head.parent);
    assert.deepEqual(cap.geometry.groups.map(group=>group.materialIndex),[0,1,2]);
    assert.equal(cap.geometry.attributes.uv.count,cap.geometry.attributes.position.count);
    assert.ok(cap.material[0].roughness>cap.material[2].roughness);
    const extent=new T.Box3().setFromObject(cap,true).getSize(new T.Vector3());
    assert.ok(extent.length()>.08 && extent.length()<.31);
    const old=a.art.stats;
    a.art.strike(a.actor.volumes[0],injury,contact,contact.point,rays[1].direction);
    assert.deepEqual(a.art.stats,old);
    const pieces=a.scene.getObjectByName("Infected damage · fragments");
    const {position:vertices}=pieces.geometry.attributes, indices=pieces.geometry.index;
    for(let k=0;k<72;k+=3) {
      const [p,q,r]=[0,1,2].map(j=>new T.Vector3().fromBufferAttribute(vertices,indices.getX(k+j)));
      const winding=q.sub(p).cross(r.sub(p)).y;
      assert.ok(k<36 ? winding>0 : winding<0,"both concave surfaces keep consistent winding");
    }
    for(let k=0;k<110;k++)a.art.update(1/60);
    const matrix=new T.Matrix4(), pos=new T.Vector3();
    for(let k=0;k<pieces.count;k++){
      pieces.getMatrixAt(k,matrix);pos.setFromMatrixPosition(matrix);
      assert.ok(pos.y>=terrain.surfaceAt(pos.x,pos.z,0)-.001);
    }
    a.art.reset();
    assert.ok(attached.every(n=>n.visible));
    assert.equal(a.actor.root.getObjectByName("Infected damage · neck"),undefined);
    assert.ok(a.hit(rays[1]));
  });
}
