import test from "node:test";
import assert from "node:assert/strict";
import { Matrix4, Scene, Vector3 } from "three/webgpu";
import { createParticles } from "../src/particles.js";

test("mixed fragments fill a bounded pool, move across rooms, expire and restart cleanly",()=>{
  const scene = new Scene(), fx = createParticles(scene, []);
  const direction = new Vector3(0,0,1), point = new Vector3(), matrix = new Matrix4();
  for(let i=0;i<16;i++){
    point.set(i%2 ? -25 : 38,1,i%3*10);
    fx.impact(point,direction,i%2 ? "metal":"stone");
  }
  fx.update(1/60);
  const batch=scene.children.find(m=>m.isInstancedMesh);
  assert.equal(batch.count,64);
  for(let i=0;i<batch.count;i++){
    batch.getMatrixAt(i,matrix);
    const position=new Vector3().setFromMatrixPosition(matrix);
    assert(batch.boundingSphere.distanceToPoint(position) <= -matrix.getMaxScaleOnAxis()+1e-5);
  }
  fx.update(1);
  assert(!batch.count && !batch.visible);
  point.set(470,5,280);
  fx.bodyHit(point,direction,true,"torso");
  fx.update(0);
  assert.equal(batch.count,10);
  assert(batch.boundingSphere.center.distanceTo(point)<1e-5 && batch.boundingSphere.radius<0.1);
  fx.reset();
  assert(!batch.visible && !batch.count);
  fx.update(0);assert(!batch.visible);
  fx.impact(point,direction,"metal");fx.update(0);
  assert.equal(batch.count,7);
  assert.equal(scene.children.filter(m=>m.isInstancedMesh).length,1);
});
