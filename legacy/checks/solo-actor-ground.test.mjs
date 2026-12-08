import assert from "node:assert/strict";
import test from "node:test";
import { MeshBasicMaterial, Vector3 } from "three/webgpu";
import { makeInfected } from "../src/infected.js";
import { houseActorGround as terrain } from "../src/solo-actor-ground.js";
import { RISE } from "../src/solo-layout.js";
import { infectionRigs } from "../tools/infected-rigs.mjs";

for (const [kind, rig] of infectionRigs.entries()) {
  test("body and contact shadow settle on the residence treads and upper floor · " + kind, () => {
    const actor = makeInfected(rig,kind,null,false,null,false,terrain,true);
    const shadow = actor.attachShadow(new MeshBasicMaterial());
    for (const place of [{x:4.25,y:RISE/2,z:0}, {x:1.5,y:RISE,z:-5.7}]) {
      actor.reset();
      actor.root.position.copy(place);
      actor.update(.016,{down:false,speed:0});
      const contacts = [];
      for (let i=0;i<100;i++) {
        const contact = actor.update(1/60,{down:true,speed:0,fallAge:i/60});
        if (contact) contacts.push(contact.clone());
      }
      assert.equal(contacts.length,1);
      const hit = contacts[0];
      assert.ok(Math.abs(hit.y-terrain.surfaceAt(hit.x,hit.z,place.y)) < .005);
      const geo=shadow.geometry, faces=geo.drawRange.count/6;
      const treads=new Set();
      for(let i=0;i<faces;i++){
        const centre=new Vector3();
        for(let j=0;j<4;j++) {
          const v=new Vector3().fromBufferAttribute(geo.attributes.position,i*4+j);
          centre.add(v.applyMatrix4(shadow.matrixWorld));
        }
        centre.multiplyScalar(.25);
        const level=terrain.surfaceAt(centre.x,centre.z,place.y);
        assert.ok(Math.abs(centre.y-level-.006)<.005);
        treads.add(level);
      }
      assert.ok(place.z===0 ? treads.size>=2 : treads.size===1);
    }
  });
}
