import assert from "node:assert/strict";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {Group,Vector3} from "three/webgpu";
import {NodeIO} from "@gltf-transform/core";
import {createAvatar} from "../src/avatar.js";
import {geometryGLTF} from "../tools/infected-rigs.mjs";

globalThis.document??={createElement:()=>({getContext:()=>({
  createRadialGradient:()=>({addColorStop(){}}),fillRect(){},
})})};
const operator=await geometryGLTF("units/operator.glb");
const {scene:beacon}=await geometryGLTF("units/rescue-beacon.glb");
const create=(sleeveOnly=false)=>createAvatar(operator,new Group(),new Group(),{rescueBeacon:beacon,sleeveOnly});
const base={x:1,y:0,z:-1,heading:0,vx:0,vz:0,pitch:0,fireEvent:0,hitEvent:0,down:true,prone:true,aid:0};
const lamp=a=>a.root.getObjectByName("Helmet rescue lamp");

test("the fitted guide follows the actual helmet and stays independent of the local working sleeve",()=>{
  const peer=create(),own=create(true);
  const lens=lamp(peer),local=lamp(own);
  assert.equal(lens.parent.name,"Rescue beacon socket");
  assert.equal(lens.parent.parent.name,"Head");
  assert.notEqual(lens.material,local.material);
  assert.equal(lens.geometry,local.geometry);
  for(const [fallSide,vz,age] of [[0,0,.05],[1,.7,2.32],[0,-.6,3.01]]){
    const state={...base,fallSide,vz,downAge:age};
    for(let k=0;k<16;k++)peer.update(1/60,state);
    const head=lens.parent.parent;
    const localPoint=head.worldToLocal(lens.getWorldPosition(new Vector3()));
    assert(localPoint.distanceTo(new Vector3(0,.211,0))<1e-6);
    assert.equal(lens.material.emissiveIntensity,(age%1.8<.24||(age%1.8>=.42&&age%1.8<.64))?3.6:.12*3.6);
    assert.equal(local.material.emissiveIntensity,0);
    assert.equal(local.parent.visible,false);
  }
  peer.update(1/60,{...base,downAge:3,aid:.50});
  assert.equal(lens.material.emissive.getHex(),0x69ffd1);
  assert(lens.material.emissiveIntensity<2.1);
  peer.update(1/60,{...base,downAge:3,aid:1});
  assert.equal(lens.material.emissiveIntensity,2.4);
  peer.update(1/60,{...base,down:false,prone:false,downAge:undefined});
  assert(lens.material.emissiveIntensity>0 && lens.material.emissiveIntensity<2.4);
  for(let i=0;i<8;i++)peer.update(1/60,{...base,down:false,prone:false});
  assert.equal(lens.material.emissiveIntensity,0);
  peer.update(1/60,{...base,downAge:.02});
  peer.reset();
  assert.equal(lens.material.emissiveIntensity,0);
});

test("the released housing has a single nonemissive shell and two-ended opaque prismatic guide",async()=>{
  const doc=await new NodeIO().read(fileURLToPath(new URL("../assets/units/rescue-beacon.glb",import.meta.url)));
  const nodes=doc.getRoot().listNodes();
  assert.deepEqual(nodes.map(n=>n.getName()).sort(),["BeaconGuide","BeaconHousing"]);
  const guide=nodes.find(n=>n.getName()==="BeaconGuide").getMesh().listPrimitives()[0];
  const housing=nodes.find(n=>n.getName()==="BeaconHousing").getMesh().listPrimitives()[0];
  assert.equal(guide.getMaterial().getAlphaMode(),"OPAQUE");
  assert.equal(housing.getMaterial().getAlphaMode(),"OPAQUE");
  assert(guide.getMaterial().getEmissiveTexture());
  assert.equal(housing.getMaterial().getEmissiveTexture(),null);
  const p=guide.getAttribute("POSITION"),min=p.getMin([]),max=p.getMax([]);
  assert(min[2]<-.036 && max[2]>.036 && max[1]>.014);
});
