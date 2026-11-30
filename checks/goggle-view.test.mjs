import assert from "node:assert/strict";
import test from "node:test";
import { Ray, Scene, Vector3 } from "three/webgpu";
import { infectionRigs } from "../tools/infected-rigs.mjs";
import { makeInfected } from "../src/infected.js";
import { shotCadence } from "../src/remote-fire.js";
import { goggleView } from "../src/goggle-view.js";
import { goggleMaterial } from "../src/goggle-contact.js";
import { createParticles } from "../src/particles.js";
import { FieldAudio } from "../src/audio.js";

function wearer() {
  const actor = makeInfected(infectionRigs[1], 1);
  actor.update(0, {speed:0, clipTime:.4, hydrate:true});
  return {actor, view:goggleView(actor.root)};
}
function faces(mesh) {
  const counts = {};
  for (let i=0; i < mesh.geometry.index.count/3; i++) {
    const m = goggleMaterial(mesh,i);
    counts[m] = (counts[m] ?? 0)+1;
  }
  return counts;
}
function lensPatch(mesh) {
  const geo = mesh.geometry;
  const face = Array.from({length:geo.index.count/3}, (_,i)=>i).find(i=>goggleMaterial(mesh,i)==="glass");
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  [a,b,c].forEach((v,j)=>v.fromBufferAttribute(geo.attributes.position,geo.index.getX(3*face+j)));
  const center = a.clone().add(b).add(c).multiplyScalar(1/3);
  const normal = b.sub(a).cross(c.sub(a)).normalize();
  return {center, normal};
}
test("仅摘除实际 56 个滤片面，复用原材质与同一份破损几何，新局恢复", () => {
  const {view} = wearer(), guest = wearer().view;
  assert.equal(goggleView(makeInfected(infectionRigs[0],0).root),null);
  const full = view.mesh.geometry, mat = view.mesh.material, count = faces(view.mesh);
  assert.equal(count.glass,56);
  view.filterBroken(true);
  const broken = view.mesh.geometry;
  assert.equal(guest.mesh.geometry,full);
  assert.equal(view.mesh.material,mat);
  assert.deepEqual(faces(view.mesh), Object.fromEntries(Object.entries(count).filter(([m])=>m!=="glass")));
  guest.filterBroken(true);
  assert.equal(guest.mesh.geometry,broken);
  view.filterBroken(false);
  assert.equal(view.mesh.geometry,full);
  view.filterBroken(true);
  assert.equal(view.mesh.geometry,broken);
});

test("单人滤片的实际射线接触在摘除后穿过，近身外墙裁切仍有效", () => {
  const {view} = wearer(), mesh = view.mesh, {center, normal} = lensPatch(mesh);
  const p = mesh.localToWorld(center), n = normal.transformDirection(mesh.matrixWorld);
  // Use the outward side regardless of the exported triangle winding.
  if (n.z < 0) n.negate();
  const ray = new Ray(p.clone().addScaledVector(n,.007),n.clone().negate());
  const hit = view.trace(ray,.016,.20);
  assert.equal(hit.gear?.material,"glass");
  assert(hit.distance > .006 && hit.distance < .008);
  assert.equal(view.trace(ray,.001,.001).gear,undefined);
  view.filterBroken(true);
  assert.notEqual(view.trace(ray,.016,.20).gear?.material,"glass");
});

test("转头或倒地后从当前镜框位置起粒子，小碎片在半秒内散尽", () => {
  const {actor,view} = wearer(), {center,normal} = lensPatch(view.mesh);
  const old = view.mesh.localToWorld(center.clone());
  actor.root.position.set(3,.4,2);
  actor.root.rotation.y=.9;
  actor.update(0,{down:true,fallAge:.6,hydrate:true});
  const p = view.mesh.localToWorld(center.clone());
  const n = normal.clone().transformDirection(view.mesh.matrixWorld);
  assert(p.distanceTo(old)>2);
  let takes=0;
  const fx = {goggleHit(pos,norm,material) {
    assert(pos.distanceTo(p)<1e-7 && norm.distanceTo(n)<1e-7);
    assert.equal(material,"glass");
  }};
  view.contact({material:"glass",local:center.toArray(),localNormal:normal.toArray()},fx,
    {goggleHit(pos){assert(pos.distanceTo(p)<1e-7);takes++;}});
  assert.equal(takes,1);
  const scene = new Scene(), particles = createParticles(scene,[]);
  for (const material of ["glass","metal","rubber","fabric"]) particles.goggleHit(p,n,material);
  for (let i=0; i<42;i++) particles.update(1/60);
  assert(scene.children.every(o=>!o.visible));
});

test("护具首轮接触按头部世界高度路由，滤片与框各用一次独立短音", () => {
  const audio = new FieldAudio(), calls=[];
  audio.roomPlacement = (p,y) => {assert.equal(p.y,y);return {volume:.6,pan:-.4,cutoff:2700};};
  audio.sample = (...args) => calls.push(args);
  const p = new Vector3(1,1.6,2);
  for (const m of ["glass","metal","fabric","rubber"]) audio.goggleHit(p,m);
  assert.deepEqual(calls.map(c=>c[0]),["filter-glass.wav","impact_metal_light_000.ogg","impact_soft_medium_001.ogg","impact_soft_medium_001.ogg"]);
  assert(calls.every(c=>c[4]===-.4 && c[5]===2700));
});

test("朝 30 米外的维修工发射时，一米弹段不会提前访问任何蒙皮顶点", () => {
  const {view,actor} = wearer(), mesh = view.mesh, {center,normal} = lensPatch(mesh);
  const p = mesh.localToWorld(center), n = normal.transformDirection(mesh.matrixWorld);
  if (n.z < 0) n.negate();
  let vertices = 0, frameRaycasts = 0;
  actor.root.traverse(part => {
    if (!part.isSkinnedMesh) return;
    const original = part.getVertexPosition;
    part.getVertexPosition = function(...args) { vertices++; return original.apply(this,args); };
  });
  const originalRaycast = mesh.raycast;
  mesh.raycast = function(...args) { frameRaycasts++; return originalRaycast.apply(this,args); };
  const ray = new Ray(p.clone().addScaledVector(n,30),n.clone().negate());
  for (const broken of [false,true]) {
    view.filterBroken(broken);
    const miss = view.trace(ray,1,45);
    assert(!miss.gear && !miss.skin);
    assert.equal(vertices,0);
    assert.equal(frameRaycasts,0);
  }
  view.filterBroken(false);
  ray.origin.copy(p).addScaledVector(n,.007);
  const near = view.trace(ray,.016,.20);
  assert.equal(near.gear.material,"glass");
  assert(near.skin);
  assert(vertices > 0 && frameRaycasts === 1);
});

test("同包两发：第二发的玻璃音、碎片与 56 个面的消失在同一呈现帧", () => {
  const {view} = wearer(), log = [];
  const patch = lensPatch(view.mesh);
  const gear = {infectedId:1, material:"glass", local:patch.center.toArray(),localNormal:patch.normal.toArray()};
  const first = {event:{}}, second = {event:{gear}};
  const queue = shotCadence();
  queue.enqueue(first,.20,1100);
  queue.enqueue(second,.30,1100);
  const waiting = () => queue.contains(s=>s.event.gear===gear);
  const present = (now) => {
    if (!queue.take(now,.30)?.event.gear) return;
    view.filterBroken(true);
    const observe = () => log.push([now,faces(view.mesh).glass ?? 0]);
    view.contact(gear,{goggleHit:observe},{goggleHit:observe});
  };
  view.filterBroken(true,waiting());
  present(1100);
  present(1167);
  view.filterBroken(true,waiting()); // a subsequent authoritative frame
  assert.equal(faces(view.mesh).glass,56);
  assert.deepEqual(log,[]);
  present(1190);
  assert.deepEqual(log,[[1190,0],[1190,0]]);
});

test("切后台、断线、拥塞丢弃或接收超时时悄然同步；晚进和漏掉击碎事件不等待", () => {
  const second = {event:{gear:{material:"glass",infectedId:1}}}, first = {event:{}};
  for (const action of ["disconnect","overflow","expire","lost","hydrate"]) {
    const {view} = wearer(), whole = view.mesh.geometry;
    const queue = shotCadence(s=>{ if(s===second) view.filterBroken(true); });
    if (!["lost","hydrate"].includes(action)) {
      queue.enqueue(first,.2,1100);queue.enqueue(second,.30,1100);
      queue.take(1100,.3);
    }
    view.filterBroken(true,queue.contains(s=>s===second));
    if (action==="disconnect") queue.clear();
    if (action==="overflow") for (let n=0; n<3; n++) queue.enqueue(first,.31+n*.01,1110);
    if (action==="expire") queue.take(1450,.7);
    assert.notEqual(view.mesh.geometry,whole,action);
    assert.equal(queue.contains(s=>s===second),false,action);
    view.filterBroken(false); // new scene or pooled actor
    assert.equal(view.mesh.geometry,whole);
    view.filterBroken(true);  // rejoin without transient shot events
    assert.equal(faces(view.mesh).glass,undefined);
  }
});
