import test from "node:test";
import assert from "node:assert/strict";
import { Color, Matrix4, Quaternion, Scene, Vector3 } from "three/webgpu";
import { createParticles } from "../src/particles.js";

const at = new Vector3(0,1.6,0), normal = new Vector3(0,0,1);
function fixture() {
  const scene = new Scene(), fx = createParticles(scene,[]);
  return {scene,fx,batch:()=>scene.children.find(o=>o.isInstancedMesh)};
}
function transform(batch,i) {
  const m = new Matrix4(), q = new Quaternion(), scale = new Vector3();
  batch.getMatrixAt(i,m);
  m.decompose(new Vector3(),q,scale);
  return {q,scale};
}

test("滤片碎屑是会翻转的深色薄片，真实灯光照亮，仍只用一个不透明实例批次", () => {
  const {scene,fx,batch} = fixture();
  fx.goggleHit(at,normal,"glass");fx.update(.01);
  const b=batch(), finish=b.geometry.attributes.chipSurface;
  assert.equal(scene.children.length,1);
  assert.equal(b.material.transparent,false);
  assert(b.material.isMeshPhongNodeMaterial && b.material.specularNode);
  assert.equal(b.count,8);
  const q=transform(b,0).q;
  for(let i=0;i<b.count;i++){
    const {scale}=transform(b,i);
    const base=new Color();b.getColorAt(i,base);
    assert.equal(finish.getX(i),1);
    assert(finish.getY(i)>.45);
    assert(scale.z*2<=.00073 && scale.y*2<.0145 && scale.y>3*scale.z);
    assert(Math.max(base.r,base.g,base.b)<.11);
  }
  fx.update(.04);
  assert(transform(b,0).q.angleTo(q)>.1);
  fx.update(.32);
  assert(!b.visible);
});

test("镜框的细火星随飞行缩短、降亮，近身躯体颗粒只有毫米尺度", () => {
  const {fx,batch}=fixture();
  fx.goggleHit(at,normal,"metal");fx.update(.004);
  const b=batch(), c=new Color(), later=new Color();
  b.getColorAt(0,c);
  const initial=transform(b,0).scale;
  assert(initial.x*2<.0017 && initial.y*2<.031);
  fx.update(.044);b.getColorAt(0,later);
  assert(later.r<c.r*.63 && later.g<c.g*.63);
  assert(transform(b,0).scale.y<initial.y);
  fx.update(.16);assert.equal(b.count,0);
  fx.bodyHit(at,normal,false,"head");fx.update(.002);
  assert.equal(b.count,6);
  for(let i=0;i<b.count;i++){
    assert.equal(b.geometry.attributes.chipSurface.getX(i),1);
    assert(transform(b,i).scale.length()*2<.011);
  }
  fx.update(.25);assert.equal(b.count,0);
});

test("同一时刻重击多次仍限制为 64 片，复用槽位不遗留玻璃高光", () => {
  const {fx,scene,batch}=fixture();
  for(let i=0;i<12;i++)fx.goggleHit(at,normal,"glass");
  fx.update(.01);assert.equal(batch().count,64);
  fx.reset();
  fx.impact(at,normal,"stone");fx.update(.01);
  const b=batch();
  assert.equal(b.count,6);
  for(let i=0;i<6;i++) assert.equal(b.geometry.attributes.chipSurface.getY(i),0);
  assert.equal(scene.children.filter(o=>o.isInstancedMesh).length,1);
});
