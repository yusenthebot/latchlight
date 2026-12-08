import assert from "node:assert/strict";
import test from "node:test";
import { BoxGeometry, Mesh, MeshBasicMaterial, PerspectiveCamera, Ray, Vector3 } from "three/webgpu";
import { chestMount, freeAimRig } from "../src/chest-mount.js";
import { weaponClearance } from "../src/near-wall.js";
import { locomotion } from "../src/stance.js";
import { projectBore } from "../src/viewmodel.js";

const rad = Math.PI/180;

test("mouse input inside the deadzone moves the bore before the chest follows",()=>{
  const mount = freeAimRig();
  assert.ok(Math.abs(mount.follow(5*rad,4*rad,0,false).yaw)<1e-12);
  const out = mount.follow(26*rad,18*rad,0,false);
  assert.ok(Math.abs(Math.hypot((26*rad-out.yaw)/(11*rad),(18*rad-out.pitch)/(7*rad))-1) < 1e-12);
  const initial = out.yaw;
  assert.ok(mount.follow(26*rad,18*rad,.1,false).yaw > initial);
  for (let i=0;i<120;i++) mount.follow(26*rad,18*rad,1/60,true);
  assert.ok(Math.abs(out.yaw-26*rad)<1e-9 && out.ads>.9999);
  assert.ok(Math.abs(mount.follow(32*rad,18*rad,0,true).yaw-29.75*rad)<1e-6);
  assert.equal(mount.follow(32*rad,18*rad,0,false,false).yaw,32*rad);
  mount.reset(Math.PI-.02,0);
  assert.ok(Math.abs(mount.follow(-Math.PI+.02,0,0,false).yaw-(-Math.PI-.02))<1e-12);
});

test("the ballistic ray is collinear with the animated off-center muzzle in world space",()=>{
  const camera = new PerspectiveCamera(70,1.6,.05,60);
  camera.position.set(2,1.5,-3);
  camera.rotation.set(.14,-.32,-.08,"YXZ");
  camera.updateMatrixWorld();
  const tip = new Vector3(.22,-.15,-.64), forward = new Vector3(.16,.07,-1).normalize();
  const origin = new Vector3(), direction = new Vector3();
  projectBore(tip,forward,camera.matrixWorld,origin,direction);
  const along = tip.clone().addScaledVector(forward,5).applyMatrix4(camera.matrixWorld);
  assert.ok(new Ray(origin,direction).distanceToPoint(along)<1e-10);
  assert.ok(origin.distanceTo(camera.position)>.65);
  assert.ok(direction.distanceTo(camera.getWorldDirection(new Vector3()))>.16);
});

test("retention catches an off-axis jamb and releases it progressively",()=>{
  const jamb = new Mesh(new BoxGeometry(.09,2,.12),new MeshBasicMaterial());
  jamb.position.set(.26,1.1,-.40);
  jamb.updateMatrixWorld();
  const clearance = weaponClearance();
  const chest = new Vector3(0,1.55,0), forward = new Vector3(0,0,-1);
  const first = clearance.advance(1/60,chest,forward,[jamb]);
  const hold = clearance.advance(.08,chest,forward,[jamb]);
  assert.ok(first>.16 && hold > first && hold < 1);
  const release = clearance.advance(.05,chest,forward,[]);
  assert.ok(release>0 && release<hold);
  assert.ok(clearance.advance(1,chest,forward,[])<.001);
  clearance.reset();
  const actor = {hp:1,root:{position:new Vector3(.14,0,-.55)}};
  const crowded = clearance.advance(.08,chest,forward,[],null,[actor]);
  assert.ok(crowded>.4);
  actor.root.position.y = 2.94;
  assert.ok(clearance.advance(.08,chest,forward,[],null,[actor]) < crowded*.55);
  const cart = new Mesh(new BoxGeometry(.45,.85,.65),new MeshBasicMaterial());
  cart.position.set(.12,.425,-.68);
  cart.updateMatrixWorld();
  clearance.reset();
  assert.ok(clearance.advance(.08,chest,forward,[cart])>.6);
});

test("movement accelerates, carries through release, grips by surface, and drops blocked velocity",()=>{
  const walk = locomotion();
  walk.advance(2,0,1/60,.85);
  assert.ok(walk.velocity.x>.3 && walk.velocity.x<.65);
  const release = walk.advance(0,0,1/60,.85).x;
  assert.ok(release>0);
  walk.constrain(0,0);
  assert.equal(walk.velocity.x,0);
  const stoppingDistance = friction => {
    walk.reset();
    walk.advance(2,0,1,friction);
    return walk.advance(0,0,.5,friction).x;
  };
  assert.ok(stoppingDistance(.48) > stoppingDistance(.86)*1.6);
  const travel = rate => {
    walk.reset();
    let distance=0;
    for (let i=0;i<rate;i++) distance += walk.advance(i<rate/2?2:0,0,1/rate).x;
    return distance;
  };
  assert.ok(Math.abs(travel(30)-travel(120))<1e-10);
});

test("heel strikes alternate roll, and a landing produces a sustained knee compression",()=>{
  const vest = chestMount(), player = {x:0,z:0};
  vest.reset(player,0,0);
  vest.step();
  const left = vest.advance(player,0,0,1/60,false).roll;
  const heel = vest.drop;
  vest.step(1,true);
  const right = vest.advance(player,0,0,1/60,false).roll;
  assert.ok(left < 0 && right > 0);
  assert.ok(vest.drop > 3*heel);
  vest.advance(player,0,0,.08,false);
  assert.ok(vest.drop>heel);
});
