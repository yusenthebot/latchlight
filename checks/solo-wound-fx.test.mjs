import assert from "node:assert/strict";
import test from "node:test";
import * as T from "three/webgpu";
import { createSoloWoundFx, woundScale } from "../src/solo-wound-fx.js";
import { createBloodMarks } from "../src/solo-blood-marks.js";
import { liquidRate, liquidTakes, liquidTopology } from "../assets/fx/wound-liquid.js";

const point = new T.Vector3(0,.30,0);
const incoming = new T.Vector3(0,0,-1);
const find = (scene, name) => scene.children.filter(node => node.name.endsWith(" · "+name));

test("all baked variants stay within compressed frame and mesh budgets",()=>{
  assert.equal(liquidTakes.length,3);
  assert.equal(liquidRate,90);
  let bytes=0;
  for(const clip of liquidTakes){
    assert.equal(clip.length,19);
    for(const encoded of clip){
      const frame=Buffer.from(encoded,"base64"), vertices=frame[0], indices=frame.readUInt16LE(1);
      assert.equal(frame.length,3+vertices*9);
      assert.ok(indices>0 && indices<=900 && indices%3===0);
      const winding=Buffer.from(liquidTopology[vertices],"base64");
      assert.equal(winding.length,indices);
      assert.ok(winding.every(index=>index<vertices));
      bytes+=encoded.length;
    }
  }
  assert.equal(new Set(liquidTakes.map(clip=>clip[8])).size,3);
  assert.ok(bytes<120000);
});

test("solo hit bursts are localized, distinct by body zone and held on the first frame", () => {
  const scene = new T.Scene();
  const fx = createSoloWoundFx(scene,{colliders:[]});
  fx.emit(point,incoming,null,"head",false);
  fx.update(.016);
  const [burst] = find(scene,"liquid burst");
  assert.ok(burst.visible && point.distanceTo(burst.position) < .09);
  const first = burst.geometry;
  first.computeBoundingBox();
  assert.ok(first.boundingBox.getSize(new T.Vector3()).z>.017);
  assert.ok(burst.material.depthTest && burst.material.depthWrite && burst.receiveShadow);
  const [drops] = find(scene,"droplets");
  const shot = new T.Matrix4();
  drops.getMatrixAt(0,shot);
  const initial = new T.Vector3().setFromMatrixPosition(shot);
  assert.ok(initial.z > point.z);
  fx.update(.032);
  assert.notEqual(burst.geometry,first);
  drops.getMatrixAt(0,shot);
  assert.notDeepEqual(new T.Vector3().setFromMatrixPosition(shot),initial);
  assert.ok(woundScale("head",false)>woundScale("torso",false));
  assert.ok(woundScale("torso",true)>woundScale("arm",true));
});

test("a near-facing liquid fan leaves visible space between its strands",()=>{
  const scene=new T.Scene(),fx=createSoloWoundFx(scene,{colliders:[]});
  const eye=new T.Vector3(0,.3,.9);
  fx.emit(point,incoming,null,"head",true,null,{stage:3});
  fx.update(0,eye);
  const [mesh]=find(scene,"liquid burst");
  for(const dt of [.042,.061]) {
    fx.update(dt,eye);
    const g=mesh.geometry, pos=g.attributes.position, indices=g.index;
    const occupied=new Uint8Array(48*48);
    g.computeBoundingBox();
    const span=g.boundingBox.getSize(new T.Vector3());
    const vertices=Array.from({length:pos.count},(_,i)=>[
      47*(pos.getX(i)-g.boundingBox.min.x)/span.x,47*(pos.getY(i)-g.boundingBox.min.y)/span.y]);
    const side=([ax,ay],[bx,by],x,y)=>(bx-ax)*(y-ay)-(by-ay)*(x-ax);
    for(let k=0;k<indices.count;k+=3) {
      const [a,b,c]=[0,1,2].map(i=>vertices[indices.getX(k+i)]);
      for(let y=Math.floor(Math.min(a[1],b[1],c[1]));y<=Math.ceil(Math.max(a[1],b[1],c[1]));y++){
        for(let x=Math.floor(Math.min(a[0],b[0],c[0]));x<=Math.ceil(Math.max(a[0],b[0],c[0]));x++){
          const edges=[side(a,b,x+.5,y+.5),side(b,c,x+.5,y+.5),side(c,a,x+.5,y+.5)];
          if(Math.min(...edges)>=0 || Math.max(...edges)<=0)occupied[48*y+x]=1;
        }
      }
    }
    const coverage=occupied.reduce((a,b)=>a+b)/occupied.length;
    assert.ok(coverage>.02 && coverage<.32,`liquid covers ${coverage} of projected envelope`);
  }
});

test("a close contact keeps liquid geometry and scattered drops outside the lens",()=>{
  const scene=new T.Scene(),fx=createSoloWoundFx(scene,{colliders:[]});
  const [drops]=find(scene,"droplets");
  fx.emit(point,incoming,null,"head",true,null,{stage:3});
  fx.update(0,point);
  assert.equal(drops.count,0);
  const [burst] = find(scene,"liquid burst");
  assert.equal(burst.visible,false);
  const orientation=burst.quaternion.clone();
  fx.update(0,new T.Vector3(0,.3,1));
  assert.ok(burst.visible);
  fx.update(0,new T.Vector3(1,.3,0));
  assert.ok(orientation.equals(burst.quaternion),"The effect stays in world space while the player moves around");
  assert.ok(drops.count>24);
  const matrix=new T.Matrix4(),bounds=new T.Box3(),center=new T.Vector3();
  for(let i=0;i<drops.count;i++){
    drops.getMatrixAt(i,matrix);
    bounds.expandByPoint(center.setFromMatrixPosition(matrix));
  }
  assert.ok(bounds.getSize(center).length()>.028);
});

test("a rupture marks the first solid wall and a moving panel carries its stain",()=>{
  const scene=new T.Scene(), near=new T.Mesh(new T.BoxGeometry(3,3,.1),new T.MeshBasicMaterial());
  near.userData.surface="wood";near.position.set(0,1.4,-.8);scene.add(near);
  const far=near.clone();far.position.z=-1.6;scene.add(far);scene.updateMatrixWorld(true);
  const fx=createSoloWoundFx(scene,{colliders:[near,far]});
  fx.emit(new T.Vector3(0,1.2,0),incoming,null,"torso",false,null,{stage:3,ruptured:true});
  fx.update(.2);
  const stamp=find(scene,"stain").find(mesh=>mesh.userData.wall);
  assert.ok(stamp?.isInstancedMesh && stamp.count===1);
  const mat=new T.Matrix4(),v=new T.Vector3();
  stamp.getMatrixAt(0,mat);const original=v.setFromMatrixPosition(mat).clone();
  assert.ok(Math.abs(original.z+.748)<.005);
  near.position.x+=.6;near.updateMatrixWorld();fx.update(.2);stamp.getMatrixAt(0,mat);
  assert.ok(Math.abs(v.setFromMatrixPosition(mat).x-original.x-.6)<.001);
  fx.reset();assert.equal(stamp.count,0);
});

test("a collecting stain starts small, spreads on the surface and stays within its instance budget",()=>{
  const scene=new T.Scene(),marks=createBloodMarks(scene),ground=new T.Mesh(new T.BoxGeometry(3,.1,3));
  ground.userData.surface="stone";ground.position.y=-.05;ground.updateMatrixWorld();
  const cast=new T.Raycaster(new T.Vector3(0,1,0),new T.Vector3(0,-1,0));
  const hit=cast.intersectObject(ground)[0],mat=new T.Matrix4(),scale=new T.Vector3();
  marks.add(hit,.6,.3,1);const [pool]=find(scene,"stain");
  const extent=()=>{pool.getMatrixAt(0,mat);return scale.setFromMatrixScale(mat).x;};
  assert.equal(extent(),0);marks.update(.6);
  assert.ok(extent()>.19 && extent()<.57);
  marks.update(1);assert.ok(extent()>.58);
  for(let i=0;i<80;i++)marks.add(hit,.1);
  assert.equal(pool.count,24);
});

test("a stamp within three millimetres of a panel edge cannot hang in midair",()=>{
  const scene=new T.Scene(),marks=createBloodMarks(scene),panel=new T.Mesh(new T.BoxGeometry(2,2,.08));
  panel.userData.surface="wood";panel.updateMatrixWorld();
  const ray=new T.Raycaster(new T.Vector3(.998,0,1),new T.Vector3(0,0,-1));
  marks.add(ray.intersectObject(panel)[0],.7);
  assert.equal(find(scene,"stain").length,0);
});

test("a fan follows the incoming direction across a wall while isolated beads have no gravity streak",()=>{
  const scene=new T.Scene(),marks=createBloodMarks(scene),wall=new T.Mesh(new T.BoxGeometry(3,3,.1));
  wall.userData.surface="stone";wall.updateMatrixWorld();
  const hit=new T.Raycaster(new T.Vector3(0,0,1),incoming).intersectObject(wall)[0];
  for(const x of [1,-1])marks.add(hit,.62,0,.1,"spray",new T.Vector3(x,.2,-1).normalize());
  marks.add(hit,.055,0,.04,"bead",incoming);
  const [stamp]=find(scene,"stain"),brush=stamp.geometry.getAttribute("bloodBrush");
  const timing=stamp.geometry.getAttribute("bloodTiming");
  assert.ok(brush.getZ(0)>.90 && brush.getZ(1)<-.90);
  assert.notEqual(brush.getX(0),brush.getX(1));
  assert.ok(timing.getY(0)>.9 && timing.getY(1)>.9);
  assert.equal(brush.getY(2),1);assert.equal(timing.getY(2),0);
});

test("the collecting pool starts beneath the fallen pose only after ground contact",()=>{
  const scene=new T.Scene(),floor=new T.Mesh(new T.BoxGeometry(5,.1,5));
  floor.userData.surface="stone";floor.position.y=-.05;floor.updateMatrixWorld();
  const fx=createSoloWoundFx(scene,{colliders:[floor]});
  fx.emit(new T.Vector3(0,1.7,.2),incoming,null,"head",true);
  fx.update(0);assert.equal(find(scene,"stain").length,0);
  fx.settle(new T.Vector3(.38,.12,-.53));fx.update(.34);
  const [pool]=find(scene,"stain"),matrix=new T.Matrix4(),origin=new T.Vector3();
  pool.getMatrixAt(0,matrix);origin.setFromMatrixPosition(matrix);
  assert.ok(origin.distanceTo(new T.Vector3(.38,.002,-.53))<.003);
  assert.equal(pool.geometry.getAttribute("bloodBrush").getY(0),2);
  fx.settle(new T.Vector3(3,1.24,-.53),new T.Vector3(2.1,0,-.6));
  pool.getMatrixAt(1,matrix);origin.setFromMatrixPosition(matrix);
  assert.ok(origin.distanceTo(new T.Vector3(2.1,.002,-.6))<.003);
});

test("a closed initial liquid mesh stretches, tears and produces detached volumes",()=>{
  const scene=new T.Scene(),fx=createSoloWoundFx(scene,{colliders:[]}),eye=new T.Vector3(0,.5,1);
  fx.emit(point,incoming,null,"torso",false,null,{stage:3,ruptured:true});
  const [burst]=find(scene,"liquid burst");
  const measure = geometry => {
    geometry.computeBoundingBox();
    const size = geometry.boundingBox.getSize(new T.Vector3());
    const edges = new Map();
    const shared = new Set();
    const linked = Array.from({length:geometry.attributes.position.count},()=>[]);
    for(let i=0;i<geometry.index.count;i+=3){
      const a=geometry.index.getX(i), b=geometry.index.getX(i+1), c=geometry.index.getX(i+2);
      for(const [from,to] of [[a,b],[b,c],[c,a]]){
        const id=Math.min(from,to)*256+Math.max(from,to);
        edges.set(id,(edges.get(id)??0)+1);
        linked[from].push(to);linked[to].push(from);
      }
    }
    const components=[];
    for(let i=0;i<linked.length;i++){
      if(shared.has(i))continue;
      const stack=[i];
      let size=0;
      while(stack.length){
        const v=stack.pop();
        if(shared.has(v))continue;
        shared.add(v);size++;
        for(const next of linked[v])stack.push(next);
      }
      components.push(size);
    }
    return {size,components,closed:edges.values().every(count=>count===2)};
  };
  fx.update(.016,eye);
  const first=measure(burst.geometry);
  assert.ok(first.components.length>=4);
  assert.ok(first.closed);
  fx.update(.120,eye);
  const broken=measure(burst.geometry);
  assert.ok(burst.visible && burst.geometry.index.count<=900);
  assert.ok(broken.closed && broken.size.x>first.size.x*1.7);
  assert.ok(broken.components.length>=first.components.length+3 && Math.max(...broken.components)>=16);
  fx.update(.14,eye);
  assert.equal(burst.visible,false);
  assert.ok(find(scene,"droplets")[0].count>0);
  fx.reset();assert.equal(burst.visible,false);
});

test("a close wall constrains the opening sheet along its launch direction",()=>{
  const scene=new T.Scene(), panel=new T.Mesh(new T.BoxGeometry(2,2,.04));
  panel.position.set(0,.4,.09);panel.updateMatrixWorld();
  const fx=createSoloWoundFx(scene,{colliders:[panel]});
  fx.emit(point,incoming,null,"torso",false,null,{stage:3});
  const eye=new T.Vector3(0,.5,1);
  fx.update(.016,eye);fx.update(.112,eye);
  const [burst]=find(scene,"liquid burst");
  assert.ok(burst.visible);
  assert.ok(burst.scale.z<.30 && burst.scale.x>.85);
  assert.ok(new T.Box3().setFromObject(burst,true).max.z<.070);
});

test("a body resting on a narrow stair lip leaves its pool on the supported tread at the same height",()=>{
  const tread=new T.Mesh(new T.BoxGeometry(1.3,.16,.34));
  tread.userData.surface="stone";tread.position.set(0,.92,-.17);tread.updateMatrixWorld();
  const lip=new T.Mesh(new T.BoxGeometry(1.3,.02,.044));
  lip.userData.surface="metal";lip.position.set(0,.992,.008);lip.updateMatrixWorld();
  const scene=new T.Scene(),fx=createSoloWoundFx(scene,{colliders:[lip,tread]});
  fx.settle(new T.Vector3(.92,1.3,.10),new T.Vector3(0,1.002,.014));
  fx.update(.4);
  const [pool]=find(scene,"stain");assert.equal(pool?.count,1);
  const matrix=new T.Matrix4(),position=new T.Vector3();pool.getMatrixAt(0,matrix);
  position.setFromMatrixPosition(matrix);
  assert.ok(position.z<-.014 && position.z>-.13 && Math.abs(position.y-1.002)<.002);
});

test("droplets can stain the floor and repeated impacts stay within fixed budgets", () => {
  const scene = new T.Scene();
  const floor = new T.Mesh(new T.BoxGeometry(8,.2,8),new T.MeshBasicMaterial());
  floor.position.y = -.10;
  floor.userData.surface = "stone";
  floor.updateMatrixWorld();
  const fx = createSoloWoundFx(scene,{colliders:[floor]});
  fx.emit(point,incoming,null,"torso",true);
  for (let i=0; i<60; i++) fx.update(.016);
  const marks = find(scene,"stain");
  assert.ok(marks.length > 0);
  assert.ok(marks.every(mark => mark.visible && Math.abs(mark.position.y) < .005));
  assert.equal(find(scene,"droplets")[0].count,0);
  assert.ok(find(scene,"liquid burst").every(mesh => !mesh.visible));
  for (let i=0; i<90; i++) {
    fx.emit(point,incoming,null,"head",true);
    fx.update(.016);
  }
  const [drops] = find(scene,"droplets");
  assert.ok(drops.count<=192);
  assert.ok(find(scene,"stain").length<=48);
  assert.ok(find(scene,"liquid burst").length<=12);
  fx.reset();
  assert.equal(drops.count,0);
  assert.ok(find(scene,"stain").every(mark => !mark.visible));
  assert.ok(find(scene,"liquid burst").every(mesh => !mesh.visible));
});
