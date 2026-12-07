import assert from "node:assert/strict";
import test from "node:test";
import {Matrix4, Scene, Vector3} from "three/webgpu";
import {entrances} from "../src/reinforcements.js";
import {mountWorkshopCurtains} from "../src/workshop-curtains.js";

function createView(gate, strip, localSlot) {
  const scene = new Scene(), sounds = [];
  const update = mountWorkshopCurtains(scene, (point, speed) => sounds.push({point,speed}));
  const strips = scene.getObjectByName("Service bay curtain"), transform = new Matrix4();
  return {
    sounds,
    sample(state, clock, player) {
      update(state, clock, localSlot ? null : player, localSlot ? player : null);
      strips.getMatrixAt(gate * 8 + strip, transform);
      return new Vector3(0, -.75, 0).applyMatrix4(transform);
    }
  };
}
test("a returning camera reads the occupied strip's entrance side from the room for both seats and infected", t => {
  const old = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {configurable:true, value:{
    createElement:() => ({getContext:() => ({fillRect(){}})}),
  }});
  t.after(() => old ? Object.defineProperty(globalThis,"document",old) : delete globalThis.document);

  for(const [index,gate] of entrances.entries()){
    const angle=gate.yaw, along=-(gate.width-.18)/16;
    for(const type of ["player","infected"])for(const side of [-1,1]){
      const key=type+"-0", early=createView(index,3,0), joined=createView(index,3,1);
      const actor={id:0,hp:100,x:0,z:0};
      const state={epoch:10,enemies:type==="infected"?[actor]:[],curtainSides:{}};
      const player=type==="player"?actor:null;
      const frame=(across,clock,...views)=>{
        actor.x=gate.x+along*Math.cos(angle)+across*Math.sin(angle);
        actor.z=gate.z-along*Math.sin(angle)+across*Math.cos(angle);
        state.curtainSides=Math.abs(across)<.57?{[key]:side*(index+1)}:{};
        return views.map(v=>v.sample(state,clock,player));
      };
      const [rest]=frame(side*.70,0,early);
      for(let tick=1;tick<=34;tick++)frame(side*(.7-.8*tick/34),tick/30,early);
      // The body stops on the far side, closer than the width of its chest.
      for(let tick=35;tick<65;tick++)frame(-side*.10,tick/30,early);
      for(let tick=65;tick<=98;tick++){
        const [seen,hydrated]=frame(-side*.1,tick/30,early,joined);
        assert(seen.distanceTo(rest)>.30,"The strip should still be deflected by the body");
        assert(seen.distanceTo(hydrated)<.001,
          `gate ${index} side ${side} ${type}, frame ${tick}, tips differ by ${seen.distanceTo(hydrated)}m`);
      }
      assert.equal(early.sounds.length,1,"Live crossing");
      assert.equal(joined.sounds.length,0,"A returning camera must not play an old brush");
    }
  }
});
