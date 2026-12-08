import { MathUtils, Quaternion, Vector3 } from "three/webgpu";

function anatomical(bone) {
  const inverse=bone.getWorldQuaternion(new Quaternion()).invert();
  return {
    pitch:new Vector3(1,0,0).applyQuaternion(inverse),
    yaw:new Vector3(0,1,0).applyQuaternion(inverse),
    roll:new Vector3(0,0,1).applyQuaternion(inverse),
  };
}

export function residentCharacter(head, spine, id, porter = false) {
  const skull=anatomical(head), chest=anatomical(spine);
  const legs=[0,0], arms=[0,0];
  const view={eyes:0,head:0,body:0,legBias:0,armBias:0,tired:0};
  let centre=0, leftArm=0, rightArm=0;
  const neckRate=9+.4*(id%4);
  const side = porter ? 1 : id % 2 ? -1 : 1;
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
    // Eyes snap first, neck follows with uncanny cervical tension, shoulders carry weighty lag.
    view.eyes=MathUtils.damp(view.eyes,goal(state),28,dt);
    view.head=MathUtils.damp(view.head,view.eyes,neckRate,dt);
    view.body=MathUtils.damp(view.body,view.head,5.3,dt);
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
    if (state.down || (state.sleeping && !state.doorAmbush) || limited<.001) return;
    const t = state.poseTime ?? 0;
    const doorway = state.doorAmbush?.cover ?? 0;
    const twitchAge = (t + id * .39) % 3.23;
    const twitch = Math.sin(Math.PI * MathUtils.clamp(twitchAge/.135,0,1)) ** 2;
    // Organic raspy ribcage rise/fall & subtle idle stance weight shift while waiting/listening upright.
    const idleWeight = moving || state.attacking || state.roomRest ? 0 : limited * (1 - doorway * .6);
    if (idleWeight > .001 && Number.isFinite(state.poseTime)) {
      const rasp = .5 + .5 * Math.sin(t * 1.68 + id * 1.13);
      const raspSharp = rasp * rasp * (3 - 2 * rasp);
      const shift = Math.sin(t * .54 + id * 2.07);
      spine.rotateOnAxis(chest.pitch, (.024 * raspSharp) * idleWeight);
      spine.rotateOnAxis(chest.roll, (.032 * shift) * idleWeight);
      head.rotateOnAxis(skull.pitch, (-.014 * raspSharp) * idleWeight);
      head.rotateOnAxis(skull.roll, (-.022 * shift) * idleWeight);
    }
    if (porter || !state.wounded) {
      const posture = porter ? limited : limited * MathUtils.smootherstep(state.stirAge ?? 2,.44,1.15);
      spine.rotateOnAxis(chest.roll, side * (.07 + .04 * doorway) * posture);
      spine.rotateOnAxis(chest.pitch, (.055 + .023 * twitch) * posture);
      // The ears sit out of level even while the eyes hold their fixation.
      head.rotateOnAxis(skull.roll,-side * ((porter ? .31 : .19) + .029 * twitch) * posture);
    }
    head.rotateOnAxis(skull.yaw,view.head*.55*limited);
    spine.rotateOnAxis(chest.yaw,view.body*.18*limited);
    if (state.thresholdPeek > 0) {
      const load = MathUtils.smootherstep(state.thresholdPeek,0,.19) * limited;
      head.rotateOnAxis(skull.pitch,-.14*load);
      head.rotateOnAxis(skull.roll,-.08*side*load);
      spine.rotateOnAxis(chest.roll,-.17*side*load);
    }
    if (!state.wounded || state.sleeping) return;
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
