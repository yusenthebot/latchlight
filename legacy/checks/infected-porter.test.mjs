import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three/webgpu";
import { infectionRigs } from "../tools/infected-rigs.mjs";
import { makeInfected } from "../src/infected.js";
import { porterExpression } from "../src/infected-eyes.js";
import { houseActorGround } from "../src/solo-actor-ground.js";
import { fireDoorAmbush } from "../src/solo-alert.js";
import { DOOR, WALLS, moveHouse } from "../src/solo-layout.js";
import { advanceResidentLunge, lungePose, startResidentLunge, trimLungeAtPlayer } from "../src/resident-lunge.js";

test("the porter opens his jaw on a lunge and blinks through the same skinned face", () => {
  const actor = makeInfected(infectionRigs[0], 0);
  const face = actor.root.getObjectByName("Porter_face");
  const jaw = actor.root.getObjectByName("PorterJaw");
  const lids = ["PorterLeftLid", "PorterRightLid"].map(name => actor.root.getObjectByName(name));
  const control = porterExpression(actor.root, 0);
  const vertices = [jaw, ...lids].map(joint => {
    const jointIndex = face.skeleton.bones.indexOf(joint);
    assert.ok(jointIndex >= 0);
    const { skinIndex, skinWeight } = face.geometry.attributes;
    for (let i = 0; i < skinIndex.count; i++) {
      for (let k = 0; k < 4; k++) {
        if (skinIndex.getComponent(i, k) === jointIndex && skinWeight.getComponent(i, k) > .88) return i;
      }
    }
    assert.fail("Each facial joint must carry visible surface vertices");
  });
  function points() {
    actor.root.updateMatrixWorld(true);
    return vertices.map(i => face.localToWorld(face.getVertexPosition(i, new Vector3())));
  }
  const rest = points();
  control.pose({ attacking: true, residentLunge: { phase: .5 } }, 0);
  const lunge = points();
  assert.ok(lunge[0].distanceTo(rest[0]) > .005);
  assert.ok(lunge[1].distanceTo(rest[1]) < .0001);
  control.pose({ poseTime: 3.62 }, 0);
  const blink = points();
  assert.ok(blink[1].distanceTo(rest[1]) > .004);
  assert.ok(blink[2].distanceTo(rest[2]) > .004);
  control.reset();
  assert.ok(points().every((point, i) => point.distanceTo(rest[i]) < .0001));
});

const porter=(id,residence,door)=>makeInfected(infectionRigs[0],id,null,false,null,false,houseActorGround,residence,door);

test("only the solo fire-door resident exposes the new skinned face to hit tests and lights",()=>{
  for(const [id,residence,door,expected] of [[4,true,true,true],[4,true,false,false],[4,false,true,false],[0,true,false,false]]){
    const actor=porter(id,residence,door);
    const meshes=[];
    actor.root.traverse(n=>{if(n.isMesh)meshes.push(n);});
    const faces=meshes.filter(n=>["DoorPorterFace","Porter_face"].includes(n.name));
    assert.equal(faces.length,1);
    assert.equal(faces[0].isSkinnedMesh,true);
    assert.equal(faces[0].name,expected ? "DoorPorterFace" : "Porter_face");
    assert.equal(meshes.some(n=>n.name.startsWith("Crown_with_moulded")),id===4 && !expected);
  }
});

test("the intact cornea acquires a real target while the cloudy eye drifts, then resets",()=>{
  const actor=porter(4,true,true), face=actor.root.getObjectByName("DoorPorterFace");
  const eyes=["PorterLeftEye","PorterRightEye"].map(n=>face.skeleton.bones.find(b=>b.name===n));
  for(const eye of eyes){
    const i=face.skeleton.bones.indexOf(eye);
    const {skinIndex,skinWeight}=face.geometry.attributes;
    assert.ok(i>=0 && Array.from({length:skinIndex.count},(_,j)=>j).some(j=>
      skinIndex.getX(j)===i && skinWeight.getX(j)>.9));
  }
  const rig=porterExpression(actor.root,4);
  const rest=eyes.map(b=>b.quaternion.clone());
  function gaze(x){
    const beat=fireDoorAmbush(.9,.31,actor.root.position);
    beat.target=new Vector3(x,1.6,1.25);
    rig.pose({poseTime:.9,doorAmbush:beat},0);
    return eyes.map(b=>b.quaternion.clone());
  }
  const left=gaze(-.62),right=gaze(.62);
  const clear=left[0].angleTo(right[0]), cloudy=left[1].angleTo(right[1]);
  assert.ok(clear>.41 && cloudy<clear*.20);
  rig.pose({poseTime:1.92},0);
  assert.ok(eyes.every((b,i)=>b.quaternion.angleTo(rest[i])<1e-6));
});

test("the porter's skinned sleeves, fingers and head stay behind the masonry until the opening",()=>{
  const actor=porter(4,true,true), spawn={ x: .06, z: -2.05, yaw: Math.atan2(1.38, .01) };
  const wall=WALLS.find(w=>w.id==="fire-wall");
  const jamb=DOOR.x-DOOR.w/2, outside=wall.z+wall.d/2;
  const eye=new Vector3(1.4,1.58,-.95), v=new Vector3();
  const skin=[];
  actor.root.traverse(o=>{if(o.isSkinnedMesh)skin.push(o);});
  let revealed=false, furthest=-Infinity;
  for(let frame=0;frame<60;frame++){
    const x=spawn.x+frame/60*1.18;
    actor.root.position.set(x,0,spawn.z+.008*(x-spawn.x));
    actor.root.rotation.y=spawn.yaw;
    const seen=Math.max(0,(x-jamb)*.95);
    const beat=fireDoorAmbush(frame/60,seen,actor.root.position);
    if(seen)beat.target=eye;
    actor.update(1/60,{speed:1.18,poseTime:frame/60,doorAmbush:beat});
    for(const mesh of skin){
      for(let i=0;i<mesh.geometry.attributes.position.count;i++){
        mesh.localToWorld(mesh.getVertexPosition(i,v));
        if (v.x<jamb) furthest=Math.max(furthest,v.z);
        else if(mesh.name==="DoorPorterFace")revealed=true;
      }
    }
  }
  assert.ok(revealed && furthest<outside-.012);
});

test("the ajar brace puts the right hand below the face and behind the leaf edge",()=>{
  const actor=porter(4,true,true), root=actor.root.position;
  root.set(DOOR.x-DOOR.w/2+.07,0,DOOR.z-.46);
  const eye=new Vector3(1.05,1.55,DOOR.z+.56);
  actor.root.rotation.y=Math.atan2(eye.x-root.x,eye.z-root.z);
  const hand=actor.volumes.findLast(v=>v.part==="arm" && v.side==="right").end;
  const handAt=brace=>{
    const doorAmbush={...fireDoorAmbush(.64,.35,root),ajarBrace:brace,target:eye};
    for(let i=0;i<8;i++)actor.update(1/60,{speed:0,down:false,poseTime:.64,doorAmbush});
    return hand.getWorldPosition(new Vector3());
  };
  const open=handAt(0), ajar=handAt(1), head=actor.volumes.find(v=>v.part==="head").pos;
  assert.ok(ajar.y<open.y-.12 && ajar.y<head.y-.26);
  assert.ok(ajar.z<open.z-.10 && ajar.z<DOOR.z-.20);
});

test("both skinned forearms and every knuckle clear the jamb through the recorded grab, stumble and return to idle",()=>{
  const actor=porter(4,true,true), root=actor.root.position;
  // Positions measured on the west edge of the open fire door. The player
  // backs into the hall with the contact shove while the strike stays locked.
  root.set(1.33,0,-2.05);
  const yaw=actor.root.rotation.y=-.38303885, step=1/60;
  const player=new Vector3(.94,0,-1.07), eye=player.clone().setY(1.55), aim=eye.clone();
  const wall=WALLS.find(w=>w.id==="fire-wall"), edge=wall.x+wall.w/2, back=wall.z-wall.d/2;
  const skin=[];
  actor.root.traverse(mesh=>{
    if(!mesh.isSkinnedMesh)return;
    const {skinIndex,skinWeight}=mesh.geometry.attributes;
    for(let i=0;i<skinIndex.count;i++){
      for(let k=0;k<4;k++){
        const joint=mesh.skeleton.bones[skinIndex.getComponent(i,k)];
        if(skinWeight.getComponent(i,k)>.23 && /^(Left|Right)(ForeArm|Hand)/.test(joint.name)){
          skin.push({mesh,i});break;
        }
      }
    }
  });
  assert.ok(skin.length>6500);
  for(let i=0;i<16;i++) actor.update(step,{speed:0,poseTime:20+i*step,
    doorAmbush:{...fireDoorAmbush(1.20,.48,root),target:eye}});
  const lunge=startResidentLunge(yaw,null,true), wrist=actor.root.getObjectByName("RightHand");
  const previous=new Vector3(), point=new Vector3();
  let inWallOrBeyond=0, worstSeamStep=0;
  for(let i=0;i<96;i++){
    const travel=lunge.phase<1 ? advanceResidentLunge(lunge,step) : 0;
    const withdraw=Math.max(0,Math.min(1,(lunge.elapsed-.466)/.22));
    player.set(.94-.22*withdraw,0,-1.07+.65*withdraw);
    eye.copy(player).y=1.55;
    const move=trimLungeAtPlayer(root,player,yaw,travel);
    moveHouse(root,Math.sin(yaw)*move,Math.cos(yaw)*move,{doorOpen:true});
    const attacking=lunge.phase<1;
    const beat=attacking && fireDoorAmbush(1.40+lunge.elapsed,.60+lunge.elapsed,root,lunge);
    if(beat){beat.target=eye;beat.strikeTarget=aim;}
    actor.update(step,{speed:move/step,attacking,poseTime:22+i*step,attackLength:lunge.duration,
      attackRemaining:lunge.duration-lunge.elapsed,doorAmbush:beat,
      residentLunge:attacking ? {...lungePose(lunge.phase),forward:1,arm:0} : null});
    for(const {mesh,i} of skin){
      mesh.localToWorld(mesh.getVertexPosition(i,point));
      if (point.x<edge-.001 && point.z>back+.001) inWallOrBeyond++;
    }
    wrist.getWorldPosition(point);
    if(lunge.phase>.94)worstSeamStep=Math.max(worstSeamStep,point.distanceTo(previous));
    previous.copy(point);
  }
  assert.equal(inWallOrBeyond,0);
  assert.ok(worstSeamStep<.025,"the wrist releases into the ordinary clip without a pop");
});
