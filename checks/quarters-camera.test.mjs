import assert from "node:assert/strict";
import test from "node:test";
import { chestMount } from "../src/chest-mount.js";
import { quartersLight, meterExposure } from "../src/quarters-light.js";

test("room, stair, and foreground exposure share actual visible apertures",()=>{
  const at={x:-4.55,y:1.55,z:0};
  const facing=quartersLight(at,Math.PI/2,0,[],false);
  const away=quartersLight(at,-Math.PI/2,0,[],false);
  assert.ok(facing.sky>.55 && facing.skyX<0);
  assert.equal(facing.sky,away.sky);
  assert.ok(facing.exposure+.16<away.exposure);
  const stair=quartersLight({x:4.72,y:3.75,z:-.8},-Math.PI/2,0,[],false);
  assert.ok(stair.sky>.6 && stair.skyX>0);
});

test("a door or floor blocks a fixture, and a smashed bulb produces no foreground fill",()=>{
  const at={x:1.50,y:1.48,z:-1.18};
  const fixture={position:{x:1.50,y:2.15,z:-2.35},intensity:18,color:{getHex:()=>0xffce99}};
  const light=(f,open)=>quartersLight(at,0,0,[f],open).lamp;
  assert.equal(light(fixture,false),0);
  assert.ok(light(fixture,true)>.4);
  assert.equal(light({...fixture,intensity:0},true),0);
  assert.equal(light({...fixture,position:{x:1.5,y:5.25,z:-2.35}},true),0);
});

test("exposure returns gradually after the window and is consistent at different refresh rates",()=>{
  function reach(rate){
    let value=1.14;
    for(let i=0;i<rate;i++) value=meterExposure(value,.73,1/rate);
    return value;
  }
  assert.ok(Math.abs(reach(30)-reach(120))<1e-10);
  assert.ok(.73<meterExposure(.73,1.14,.15) && meterExposure(.73,1.14,.15)<.9);
  assert.ok(meterExposure(1.14,.73,.15)<.95);
});

test("vest motion follows real displacement, wraps turns, and settles after stopping or restarting",()=>{
  const m=chestMount(),p={x:0,z:0};
  m.reset(p,Math.PI-.01,0);
  const angle=-Math.PI+.01;
  assert.ok(Math.abs(m.advance(p,angle,0,1/60,false).yaw)<.014);
  for(let i=0;i<25;i++){p.x+=.042;m.advance(p,angle,0,1/60,false);}
  const sway=m.advance(p,angle,0,0,false).side;
  assert.ok(Math.abs(sway)>.018);
  assert.equal(m.advance(p,angle,0,0,false).side,sway);
  for(let i=0;i<60;i++)m.advance(p,angle,0,1/60,false);
  assert.ok(Math.abs(m.advance(p,angle,0,0,false).side)<.0001);
  m.reset(p,0,0);
  assert.deepEqual(m.advance(p,0,0,0,true),{yaw:0,pitch:0,roll:0,side:0,forward:0});
});
