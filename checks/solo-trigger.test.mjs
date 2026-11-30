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
