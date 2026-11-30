import assert from "node:assert/strict";
import test from "node:test";
import {Box3, MeshStandardMaterial, Scene, SpotLight, Vector3} from "three/webgpu";
import {createElectrical} from "../src/electrical.js";
import {commonReturnAt} from "../src/quarters-bounce.js";
import {cacheFixtureCone, quartersFixtures, quartersLight} from "../src/quarters-light.js";
import {RISE} from "../src/solo-layout.js";

function fixture(spec) {
  const l=new SpotLight(spec.color,spec.power,7.4,spec.angle,spec.penumbra,2);
  const roof=spec.ground===0 ? RISE-.2 : spec.ground+RISE;
  l.position.set(spec.x,roof-.31,spec.z);
  l.target.position.set(spec.aim[0],spec.ground+spec.aim[1],spec.aim[2]);
  l.position.addScaledVector(l.target.position.clone().sub(l.position).normalize(),.227);
  cacheFixtureCone(l);
  return l;
}

test("the soft edge of the entrance light grazes the frame and keeps paper detail",()=>{
  const spot=fixture(quartersFixtures[0]);
  const notice=new Vector3(-2.62,1.68,3.93);
  const reverse=new Vector3(2*spot.position.x-notice.x,notice.y,2*spot.position.z-notice.z);
  const front=quartersLight(notice,0,0,[spot],false);
  const back=quartersLight(reverse,0,0,[spot],false);
  const outer=quartersLight(new Vector3(-3.10,1.68,3.93),0,0,[spot],false).lamp;
  const frame=quartersLight(new Vector3(-2.12,1.68,3.93),0,0,[spot],false).lamp;
  assert.ok(front.lamp>.20 && front.lamp<.35 && front.lamp>7*back.lamp);
  assert.ok(outer<front.lamp && front.lamp<frame);
  assert.equal(front.color,spot.color.getHex());
  assert.ok(front.dx>0 && front.dz>0);
});

test("cutting the common-room light removes the warm fill but leaves its window rim",()=>{
  const spot=fixture(quartersFixtures[1]), circuit=createElectrical(new Scene());
  spot.userData.quartersReturn=true;
  const target=spot.target.position, material=new MeshStandardMaterial();
  const sample=()=>quartersLight(target,0,0,[spot],false);
  const warm=sample();
  assert.ok(warm.lamp>.21 && warm.sky>.12);
  const bulb=spot.position.clone();
  const box=new Box3().setFromCenterAndSize(bulb,new Vector3(.15,.15,.15));
  const audio={electric(){}};
  circuit.lamp("residence-1",spot,box,material);
  circuit.trace(bulb.clone().add(new Vector3(0,-1,0)),bulb,audio);
  circuit.update(.5,1,audio);
  assert.equal(sample().lamp,0);
  assert.equal(sample().sky,warm.sky);
  assert.equal(material.emissiveIntensity,0);
  circuit.reset();
  assert.equal(sample().lamp,warm.lamp);
});

test("the local upholstery return lights a face near the plaster but stops at the wall and slab",()=>{
  assert.ok(commonReturnAt({x:-.78,y:1.70,z:-1.16})>.14);
  assert.equal(commonReturnAt({x:-.78,y:1.70,z:-1.72}),0);
  assert.equal(commonReturnAt({x:-1.70,y:RISE,z:.1}),0);
  assert.equal(commonReturnAt({x:-1.70,y:1.55,z:4.3}),0);
});
