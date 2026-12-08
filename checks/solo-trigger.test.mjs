import assert from "node:assert/strict";
import test from "node:test";
import { Scene, Vector3 } from "three/webgpu";
import { shotLight } from "../src/lighting.js";
import { createSoloTrigger } from "../src/solo-trigger.js";

test("a new solo run starts with one edge shared by mouse and keyboard", () => {
  const trigger=createSoloTrigger();
  assert.equal(trigger.automatic,false);
  assert.ok(trigger.press("mouse"));
  assert.equal(trigger.repeating(true),false);
  assert.equal(trigger.press("mouse"),false);
  assert.equal(trigger.press("key"),false);
  trigger.release("mouse");
  assert.equal(trigger.press("mouse"),false);
  trigger.release("key");
  trigger.release("mouse");
  assert.ok(trigger.press("key"));
});

test("selector, reload and weapon changes wait for all controls to release", () => {
  const trigger=createSoloTrigger();
  trigger.press("mouse");
  trigger.toggle();
  assert.equal(trigger.repeating(true),false);
  trigger.press("key");
  trigger.release("mouse");
  assert.equal(trigger.repeating(true),false);
  trigger.release("key");
  assert.ok(trigger.press("mouse"));
  assert.ok(trigger.repeating(true));
  assert.equal(trigger.repeating(false),false);
  trigger.inhibit();
  assert.equal(trigger.repeating(true),false);
  trigger.clear();
  assert.ok(trigger.automatic);
  assert.equal(trigger.repeating(true),false);
  trigger.press("key");
  trigger.reset();
  assert.equal(trigger.automatic,false);
  assert.ok(trigger.press("key"));
});

test("indoor flash starts at the muzzle, casts one shadow per shot and keeps the first lit frame", () => {
  const scene=new Scene(), flash=shotLight(scene,false,true);
  const lamp=scene.children.find(node=>node.isSpotLight);
  const at=new Vector3(.4,1.5,-1), forward=new Vector3(0,0,-1);
  flash.fire(at,1,forward);
  assert.ok(lamp.castShadow && lamp.shadow.needsUpdate && !lamp.shadow.autoUpdate);
  assert.deepEqual(lamp.position.toArray(),at.toArray());
  assert.deepEqual(lamp.target.position.toArray(),[.4,1.5,-2]);
  const peak=lamp.intensity, hot=lamp.color.clone();
  flash.update(0);flash.update(1/15);
  assert.equal(lamp.intensity,peak);
  flash.update(1/60);
  assert.ok(lamp.intensity>0 && lamp.intensity<peak);
  assert.ok(lamp.color.b<hot.b);
  flash.reset();
  assert.equal(lamp.intensity,0);
});

test("semi-auto preserves a recent edge during cooldown and drops an expired pull",()=>{
  const t=createSoloTrigger();
  const tap=time=>{t.press("mouse",time);t.release("mouse");};
  tap(0);
  assert.equal(t.take(0,.13,true),true);
  t.advance(.04);
  tap(.067);
  assert.equal(t.take(.12,.13,true),false);
  assert.equal(t.take(.13,.13,true),true);
  t.advance(.14);
  tap(.15);
  assert.equal(t.take(.26,.13,true),false);
});

test("draw, reload and radio gate a held input and auto cannot catch up a stalled frame",()=>{
  const t=createSoloTrigger();
  t.toggle();
  t.transition("draw",0,.38);
  assert.equal(t.press("key",.10),false);
  assert.equal(t.advance(.38),"draw");
  assert.equal(t.take(.4,.13,true),false);
  t.release("key");
  assert.equal(t.press("key",.41),true);
  assert.equal(t.take(.42,.13,true),true);
  t.advance(1);
  assert.equal(t.take(1,.13,true),true);
  t.advance(1);
  assert.equal(t.take(1,.13,true),false);
  t.transition("reload",1,1.65);
  assert.equal(t.take(2,.13,true),false);
  t.transition("draw",2,.18);
  assert.equal(t.advance(2.19),"draw");
  assert.equal(t.take(2.19,.13,true),false);
  t.release("key");
  t.transition("radio",2.2);
  assert.equal(t.press("mouse",3),false);
  assert.equal(t.advance(10),null);
  assert.equal(t.take(10,.13,true),false);
});
