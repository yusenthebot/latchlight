import { MathUtils, Quaternion, Vector3 } from "three/webgpu";

function anatomical(bone) {
  const inverse=bone.getWorldQuaternion(new Quaternion()).invert();
  return {
    pitch:new Vector3(1,0,0).applyQuaternion(inverse),
    yaw:new Vector3(0,1,0).applyQuaternion(inverse),
    roll:new Vector3(0,0,1).applyQuaternion(inverse),
  };
}

export function residentCharacter(head, spine, id) {
  const skull=anatomical(head), chest=anatomical(spine);
  const legs=[0,0], arms=[0,0];
  const view={eyes:0,head:0,body:0,legBias:0,armBias:0,tired:0};
  let centre=0, leftArm=0, rightArm=0;
  const neckRate=9+.4*(id%4);
  function goal(state) {
    if (state.sleeping || state.down) return 0;
    // The first small eye movement can precede the reactive glance. The
    // primary fixation then follows the heading already fed by the AI.
    const notice=state.noiseAge;
    const cue=notice>=0 && notice<.43
      ? Math.sign(state.noiseSide ?? 0)*.55*MathUtils.smoothstep(notice,0,.044)*
        (1-MathUtils.smoothstep(notice,.17,.43))
      : 0;
    return MathUtils.clamp((state.gaze??0)+cue,-.9,.9);
  }
  function update(dt,state) {
    view.eyes=MathUtils.damp(view.eyes,goal(state),26,dt);
    view.head=MathUtils.damp(view.head,view.eyes,neckRate,dt);
    view.body=MathUtils.damp(view.body,view.head,5.7,dt);
    view.legBias=MathUtils.damp(view.legBias,legs[0]-legs[1],5,dt);
    leftArm=MathUtils.damp(leftArm,arms[0],5,dt);
    rightArm=MathUtils.damp(rightArm,arms[1],5,dt);
    view.armBias=leftArm-rightArm;
    const pressure=Math.max(0,Math.min(1,centre*.68+(legs[0]+legs[1])*.19+(arms[0]+arms[1])*.09));
    view.tired=MathUtils.damp(view.tired,pressure,4.6,dt);
  }
  function pose(state,phase,moving,flinch) {
    const support = 1-MathUtils.smoothstep(state.residentRecovery?.load??0,.06,.62);
    const limited=(1-.62*flinch)*support*(1-.78*(state.residentLunge?.reach??0));
    if (state.down || state.sleeping || limited<.001) return;
    head.rotateOnAxis(skull.yaw,view.head*.55*limited);
    spine.rotateOnAxis(chest.yaw,view.body*.18*limited);
    if (!state.wounded) return;
    const walking=moving ? 1 : .4;
    const stance=.72 + .27*Math.cos(Math.PI*2*phase);
    // Leg bias moves the trunk over the other shoe. A damaged arm draws that
    // shoulder down and forward, while the lookout keeps the head level.
    const leg=view.legBias*.24*stance*walking;
    const shoulder=view.armBias*.17*walking;
    const fold=.14*view.tired*walking;
    spine.rotateOnAxis(chest.roll,(leg+shoulder)*limited);
    spine.rotateOnAxis(chest.yaw,-shoulder*.64*limited);
    spine.rotateOnAxis(chest.pitch,(fold+Math.abs(leg)*.3)*limited);
    head.rotateOnAxis(skull.roll,-(.72*leg+.36*shoulder)*limited);
    head.rotateOnAxis(skull.pitch,-fold*.63*limited);
  }
  function hit(part,side) {
    if (part==="torso") centre=Math.min(1,centre+.35);
    else if (part==="leg" || part==="arm") {
      if (side!=="left" && side!=="right") return;
      const set=part==="leg" ? legs : arms, slot=side==="left" ? 0 : 1;
      set[slot]=Math.min(1,set[slot]+(part==="leg" ? .37 : .42));
    }
  }
  return {
    update,pose,hit,
    eyeOffset:()=> MathUtils.clamp(.96*view.eyes-.5*view.head,-.85,.85),
    armLoad:side=>side===1 ? leftArm : rightArm,
    reset() {
      legs.fill(0); arms.fill(0);
      for (const key of Object.keys(view)) view[key]=0;
      centre=leftArm=rightArm=0;
    },
  };
}
