import assert from "node:assert/strict";
import test from "node:test";
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Ray, Vector3 } from "three/webgpu";
import { aimSensitivity, chestMount, freeAimRig, vestLampPose } from "../src/chest-mount.js";
import { muzzleContactQuery, weaponClearance } from "../src/near-wall.js";
import { sightZero, zeroedBore } from "../src/rifle-sockets.js";
import { Quaternion } from "three/webgpu";
import { locomotion } from "../src/stance.js";
import { alignSight, immutableShot, projectBore } from "../src/viewmodel.js";

const rad = Math.PI/180;

test("ADS advances sensitivity and deadzone together while a stationary recorder holds its heading",()=>{
  const mount = freeAimRig();
  mount.reset(0,0);
  assert.ok(Math.abs(mount.follow(5*rad,4*rad,0,false).yaw)<1e-12);
  const out = mount.follow(26*rad,18*rad,0,false);
  assert.ok(Math.abs(Math.hypot((26*rad-out.yaw)/(11*rad),(18*rad-out.pitch)/(7*rad))-1) < 1e-12);
  const heldYaw = out.yaw;
  mount.follow(26*rad,18*rad,.016,true);
  assert.equal(out.yaw,heldYaw);
  assert.ok(aimSensitivity(out.ads)<.00205 && aimSensitivity(out.ads)>.0012);
  for (let i=0;i<120;i++) mount.follow(out.aimYaw,out.aimPitch,1/60,true);
  assert.equal(out.yaw,heldYaw);
  assert.ok(out.ads>.9999);
  assert.ok(Math.abs(mount.follow(out.aimYaw+aimSensitivity(out.ads),out.aimPitch,0,true).yaw-heldYaw-.0012)<.0001);
  assert.equal(mount.follow(32*rad,18*rad,0,false,false).yaw,32*rad);
  mount.reset(Math.PI-.02,0);
  assert.ok(Math.abs(mount.follow(-Math.PI+.02,0,0,false).yaw-(-Math.PI-.02))<1e-12);
});

test("ADS centers both irons and zeroes the immutable muzzle ray on their projected axis",()=>{
  const carrier = new Group(), camera = new PerspectiveCamera();
  const rear = new Vector3(.16,-.17,-.24), front = new Vector3(.15,-.17,-.72);
  const muzzle = new Vector3(.15,-.21,-.81), bore = zeroedBore(muzzle,rear,front);
  const target = front.clone().addScaledVector(front.clone().sub(rear).normalize(),sightZero);
  const rearInput = rear.clone();
  alignSight(carrier,rearInput,front,new Vector3(0,0,-1),1,new Quaternion(),new Vector3());
  carrier.updateMatrixWorld(true);
  const screen = point=>point.clone().applyMatrix4(carrier.matrixWorld).project(camera);
  assert.ok(Math.hypot(screen(rear).x,screen(rear).y)<1e-12);
  assert.ok(Math.hypot(screen(front).x,screen(front).y)<1e-12);
  const origin = new Vector3(), direction = new Vector3();
  projectBore(muzzle,bore,carrier.matrixWorld,origin,direction);
  const shot = immutableShot(17,origin,direction,new Vector3(),.7);
  assert.throws(()=>{shot.muzzle.x=1;},TypeError);
  assert.ok(new Ray(shot.muzzle,shot.bore).distanceToPoint(target.applyMatrix4(carrier.matrixWorld))<1e-10);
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

test("retention reacts only to physical obstruction of the posed barrel envelope",()=>{
  const jamb = new Mesh(new BoxGeometry(.040,2,.12),new MeshBasicMaterial());
  jamb.position.set(.033,1.1,-.40);
  jamb.updateMatrixWorld();
  const clearance = weaponClearance();
  const breech = new Vector3(0,1.32,-.22), muzzle = new Vector3(0,1.32,-.74);
  const first = clearance.advance(1/60,breech,muzzle,[jamb]);
  const hold = clearance.advance(.08,breech,muzzle,[jamb]);
  assert.ok(first>.16 && hold > first && hold < 1);
  const release = clearance.advance(.05,breech,muzzle,[]);
  assert.ok(release>0 && release<hold);
  assert.ok(clearance.advance(1,breech,muzzle,[])<.001);
  clearance.reset();
  const actor = {hp:1,root:{position:new Vector3(.14,0,-.55)}};
  assert.equal(clearance.advance(.08,breech,muzzle,[],null,[actor]),0);
  jamb.position.x=.2;
  jamb.updateMatrixWorld();
  assert.equal(clearance.advance(.08,breech,muzzle,[jamb]),0);
});

test("initial cover overlap resolves on axis and vest light is independent of muzzle pose",()=>{
  const cover = new Mesh(new BoxGeometry(2,2,.1));
  cover.position.set(0,1,-.68);
  cover.updateMatrixWorld();
  const muzzle = new Vector3(.1,1,-.7), bore = new Vector3(0,0,-1);
  const contact = muzzleContactQuery()(muzzle,bore,.5,()=>[cover]);
  assert.ok(contact?.face);
  assert.ok(Math.abs(contact.point.z+.63)<1e-6);
  assert.equal(contact.point.x,muzzle.x);
  const anchor = new Vector3(0,1.5,0), torso={yaw:.4}, mount={yaw:.02,pitch:.01};
  const before=vestLampPose(anchor,torso,mount,.05);
  muzzle.x+=1; bore.x=.4;
  assert.deepEqual(vestLampPose(anchor,torso,mount,.05),before);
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
