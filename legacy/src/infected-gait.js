// Both source rigs plant the left heel at phase 0 and the right at phase 0.5.
// Keep upper-body load, cloth attachment bones and foot audio on that same clock.
import { MathUtils, Quaternion, Vector3 } from "three/webgpu";
import { shoulderPassRelease } from "./infected-state.js";

const turn = Math.PI * 2;
const variant = (id, scale) => (id * scale - Math.floor(id * scale));

function loadAndRelease(age, start, peak, release, end) {
  return MathUtils.smootherstep(age, start, peak) * (1 - MathUtils.smootherstep(age, release, end));
}

export function shoulderPassWeight(cue, time) {
  if (!cue || !Number.isFinite(time) || !Number.isFinite(cue.at) || Math.abs(cue.side) !== 1) return 0;
  // Freeze the incoming blend at release. Even a brief brush starts to unwind
  // from the shoulder width that was actually reached.
  const end = cue.releaseAt ?? Infinity;
  const load = MathUtils.smootherstep(Math.min(time, end) - cue.at, 0, .23);
  return load * (1 - MathUtils.smootherstep(time - end, 0, shoulderPassRelease));
}

function anatomicalAxes(bone) {
  const inverse = bone.getWorldQuaternion(new Quaternion()).invert();
  return {
    pitch: new Vector3(1, 0, 0).applyQuaternion(inverse),
    roll: new Vector3(0, 0, 1).applyQuaternion(inverse),
    twist: new Vector3(0, 1, 0).applyQuaternion(inverse),
  };
}

export function infectedGait(id, spine, head, armBones, residence = false, doorNeck = null) {
  const guard = variant(id + 1, .61803398875) > .5 ? 1 : -1;
  const stoop = .075 + .14 * variant(id + 1, .41421356237);
  const roll = .035 + .11 * variant(id + 1, .75487766625);
  const torso = anatomicalAxes(spine), skull = anatomicalAxes(head);
  const arms = armBones.filter(({bone})=>bone).map(({bone,side})=>({
    bone, side, axes:anatomicalAxes(bone), base:new Quaternion(),
  }));
  const phaseOffset = variant(id + 1, .61803398875);
  const cadence = .965 + .07 * variant(id + 1, .41421356237);
  let restoreArms = false;
  const neckRest = new Quaternion();
  let neckTurned = false;
  let tracking = false, priorPhase = 0, take = id % 3;

  function restore() {
    if (neckTurned) doorNeck.quaternion.copy(neckRest);
    neckTurned = false;
    if (restoreArms) for (const arm of arms) arm.bone.quaternion.copy(arm.base);
    restoreArms = false;
  }
  function pose(clip, phase, strength) {
    if (strength <= 0) return;
    if (clip === "attack") {
      // Counter-rotate the shoulder during loading, then release into the authored swipe.
      // The overlay is completely gone before the contact portion of either strike clip.
      const load = Math.sin(Math.PI * MathUtils.clamp(phase / .50, 0, 1)) ** 2 * strength;
      spine.rotateOnAxis(torso.pitch, -.16 * load);
      spine.rotateOnAxis(torso.twist, guard * .23 * load);
      spine.rotateOnAxis(torso.roll, -guard * .10 * load);
      head.rotateOnAxis(skull.twist, -guard * .15 * load);
      return;
    }
    if (clip !== "walk" && clip !== "run") return;
    const transfer = Math.sin(turn * phase);
    const heel = Math.cos(turn * phase);
    // The guarded side accepts less load; the opposite shoulder travels further.
    // Delaying the head and shoulder reversal slightly keeps the torso from moving as one rigid piece.
    const weight = strength * (clip === "run" ? 1 : .85);
    const sag = .5 + .5 * guard * transfer;
    spine.rotateOnAxis(torso.pitch, weight * (stoop + .055 * sag));
    const swing = residence ? .62 : 1;
    spine.rotateOnAxis(torso.roll, weight * (guard * roll + .082 * transfer) * swing);
    spine.rotateOnAxis(torso.twist, weight * (.14 * heel - guard * .07) * swing);
    head.rotateOnAxis(skull.roll, -weight * (.05 * transfer + .45 * guard * roll));
    head.rotateOnAxis(skull.twist, -weight * .085 * Math.cos(turn * phase - .28));
    for (const arm of arms) {
      if (!restoreArms) arm.base.copy(arm.bone.quaternion);
      const tucked = arm.side === guard;
      arm.bone.rotateOnAxis(arm.axes.pitch, weight * (tucked ? -.19 + .05 * heel : .13 * heel));
      arm.bone.rotateOnAxis(arm.axes.roll, weight * arm.side * (tucked ? -.065 : .115 + .06 * sag));
    }
    restoreArms = true;
  }

  function carryWeight(phase, speed, acceleration, strength) {
    // Put the shoulders over the new support before the head catches up, with delayed arm-swing momentum.
    const lead = phase < .5 ? 1 : -1;
    const heelAge = (phase * 2) % 1;
    const loaded = loadAndRelease(heelAge, 0, .24, .39, .94) * strength;
    const recovery = loadAndRelease(heelAge, .12, .42, .55, .96) * strength;
    const haste = MathUtils.smoothstep(speed, .55, 2.9);
    const armLag = Math.sin(turn * phase - .42) * strength;
    spine.rotateOnAxis(torso.pitch, .13 * haste * strength + .068 * loaded + .13 * acceleration);
    spine.rotateOnAxis(torso.roll, -lead * (.054 + .052 * haste) * loaded);
    spine.rotateOnAxis(torso.twist, lead * .096 * recovery);
    head.rotateOnAxis(skull.pitch, -.09 * haste * strength - .075 * recovery);
    head.rotateOnAxis(skull.roll, lead * .072 * recovery);
    if (residence && arms.length) {
      for (const arm of arms) {
        if (!restoreArms) arm.base.copy(arm.bone.quaternion);
        arm.bone.rotateOnAxis(arm.axes.pitch, arm.side * (.085 + .055 * haste) * armLag);
      }
      restoreArms = true;
    }
  }

  function takeImpact(part, age, direction, side, weight) {
    // Offset the peaks so head, collar and balance arm do not swivel as a block.
    const contact = loadAndRelease(age, 0, .058, .072, .215) * weight;
    const load = loadAndRelease(age, .032, .124, .18, .36) * weight;
    const catchStep = loadAndRelease(age, .13, .255, .30, .53) * weight;
    const headHit = part === "head", armHit = part === "arm", legHit = part === "leg";
    const chest = part === "torso";
    spine.rotateOnAxis(torso.pitch, direction * (chest ? .46 : headHit ? .23 : .16) * load +
      (legHit ? .36 : .065) * catchStep);
    spine.rotateOnAxis(torso.roll, side * ((legHit ? .25 : .17) * load - .14 * catchStep));
    spine.rotateOnAxis(torso.twist, side * (armHit ? .40 : .15) * contact);
    head.rotateOnAxis(skull.pitch, direction * (headHit ? .61 : .16) * contact - .12 * catchStep);
    head.rotateOnAxis(skull.roll, side * ((headHit ? .31 : .12) * contact - .19 * catchStep));
    for (const arm of arms) {
      if (!restoreArms) arm.base.copy(arm.bone.quaternion);
      const near = arm.side === -side;
      const reflex = near && armHit ? contact : 0;
      const counter = (near ? .35 : 1) * catchStep;
      arm.bone.rotateOnAxis(arm.axes.pitch, .49 * direction * reflex - .28 * counter);
      arm.bone.rotateOnAxis(arm.axes.roll, arm.side * (.52 * reflex + .39 * counter));
    }
    restoreArms = true;
    return { contact, drop: legHit ? .17 * load + .073 * catchStep : .034 * load };
  }

  function missRecovery(phase, lead, strength) {
    // The reaching shoulder keeps travelling when the hand meets no resistance.
    // The free arm opens later and stays out until the rear foot accepts the load.
    const overrun = loadAndRelease(phase, .575, .72, .735, .95) * strength;
    const brace = loadAndRelease(phase, .635, .80, .835, 1) * strength;
    if (!overrun && !brace) return;
    spine.rotateOnAxis(torso.pitch, .245 * overrun);
    spine.rotateOnAxis(torso.roll, -lead * .18 * overrun);
    spine.rotateOnAxis(torso.twist, lead * .24 * overrun);
    head.rotateOnAxis(skull.pitch, -.135 * brace);
    head.rotateOnAxis(skull.roll, lead * .16 * brace);
    for (const arm of arms) {
      if (!restoreArms) arm.base.copy(arm.bone.quaternion);
      if (arm.side === lead) arm.bone.rotateOnAxis(arm.axes.pitch, .15 * overrun);
      else {
        arm.bone.rotateOnAxis(arm.axes.roll, arm.side * .63 * brace);
        arm.bone.rotateOnAxis(arm.axes.pitch, -.18 * brace);
      }
    }
    restoreArms = true;
  }

  function checkStride(load) {
    spine.rotateOnAxis(torso.pitch,-.19*load);
    spine.rotateOnAxis(torso.roll,guard*.06*load);
    head.rotateOnAxis(skull.pitch,.15*load);
  }
  function gather(load) {
    spine.rotateOnAxis(torso.roll,-.16*load);
    spine.rotateOnAxis(torso.pitch,.12*Math.abs(load));
    head.rotateOnAxis(skull.roll,.074*load);
    head.rotateOnAxis(skull.pitch,-.062*Math.abs(load));
  }
  function pounce({load,launch,reach,catchStep,forward}, side) {
    spine.rotateOnAxis(torso.pitch,.34*load+forward*.41*launch+.31*catchStep);
    spine.rotateOnAxis(torso.twist,side*(.14*load-.095*launch));
    spine.rotateOnAxis(torso.roll,side*(.07*load+.16*catchStep));
    head.rotateOnAxis(skull.pitch,-.20*load-.25*launch+.10*catchStep);
    head.rotateOnAxis(skull.twist,-side*.10*load);
    head.rotateOnAxis(skull.roll,-side*.10*catchStep);
  }
  function catchBalance(age, side, headHit, weight = 1) {
    // The trunk brakes first. The neck catches up; the outboard arm stays
    // open a little longer to counter the body's roll before returning to gait.
    const trunk = weight * loadAndRelease(age, .025, .13, .15, .35);
    const neck = weight * loadAndRelease(age, .055, .20, .225, .45);
    const reach = weight * loadAndRelease(age, .08, .24, .28, .50);
    spine.rotateOnAxis(torso.roll, -side * .17 * trunk);
    spine.rotateOnAxis(torso.pitch, .115 * trunk);
    spine.rotateOnAxis(torso.twist, side * .11 * trunk);
    head.rotateOnAxis(skull.roll, side * (.17 * trunk - (headHit ? .34 : .24) * neck));
    head.rotateOnAxis(skull.pitch, -.10 * neck);
    for (const arm of arms) {
      if (!restoreArms) arm.base.copy(arm.bone.quaternion);
      const open = arm.side === side ? reach : .22 * reach;
      arm.bone.rotateOnAxis(arm.axes.roll, arm.side * .45 * open);
      arm.bone.rotateOnAxis(arm.axes.pitch, -.24 * open);
    }
    restoreArms = true;
  }

  function slipShoulder(side, load, age) {
    // Turn the near shoulder behind the ribs before drawing the elbow back.
    // The skull tilts away, but the eyes keep the other worker in view briefly.
    spine.rotateOnAxis(torso.twist, side * .44 * load);
    spine.rotateOnAxis(torso.roll, side * .17 * load);
    head.rotateOnAxis(skull.roll, side * .18 * load);
    head.rotateOnAxis(skull.twist, -side * (.16 + .16 * MathUtils.smootherstep(age,.18,.50)) * load);
  }

  function bank(bend, load) {
    const side = Math.sign(bend);
    spine.rotateOnAxis(torso.roll, -side * .31 * load);
    spine.rotateOnAxis(torso.pitch, .15 * load);
    // The shoulder stays behind the new heading; the eyes pick it up first.
    spine.rotateOnAxis(torso.twist, -side * .26 * load);
    head.rotateOnAxis(skull.twist, side * .36 * load);
    head.rotateOnAxis(skull.roll, side * .20 * load);
  }

  function pivot(direction, age, strength) {
    // The eyes acquire the target before the ribcage follows over the loaded shoe.
    const look = loadAndRelease(age, 0, .14, .21, .42) * strength;
    const weight = loadAndRelease(age, .055, .205, .275, .49) * strength;
    head.rotateOnAxis(skull.twist, direction * .36 * look);
    spine.rotateOnAxis(torso.twist, direction * .19 * weight);
    spine.rotateOnAxis(torso.roll, -direction * .15 * weight);
    spine.rotateOnAxis(torso.pitch, .13 * weight);
  }

  function throughHatch(side, load, peek) {
    spine.rotateOnAxis(torso.twist, side * .62 * load);
    spine.rotateOnAxis(torso.pitch, .30 * load);
    spine.rotateOnAxis(torso.roll, -side * .20 * load);
    // The head clears the raised elbow before the shoulders square back to the pursuit.
    head.rotateOnAxis(skull.twist, -side * (.32 * load + .23 * peek));
    head.rotateOnAxis(skull.pitch, .13 * load - .36 * peek);
    head.rotateOnAxis(skull.roll, side * .11 * load);
  }

  function atFireDoor(door) {
    const {cover, peek, phase} = door;
    const hook=loadAndRelease(phase,.08,.30,.44,.64);
    const rebound=door.stagger;
    // Keep a side to the wall. The neck unwinds to the sound before the
    // chest can square up; the free shoulder passes the jaw on the rebound.
    spine.rotateOnAxis(torso.pitch,.25*cover+.10*hook+.31*rebound);
    spine.rotateOnAxis(torso.roll,.27*cover-.24*hook+.39*rebound);
    spine.rotateOnAxis(torso.twist,-.37*cover+.41*hook-.31*rebound);
    head.rotateOnAxis(skull.roll,-.14*cover+.16*peek-.21*hook+.19*rebound);
    head.rotateOnAxis(skull.pitch,-.23*cover-.22*peek-.17*hook+.14*rebound);
  }
  const eyePoint = new Vector3(), beam = new Vector3();
  const skullFrame = new Quaternion(), correction = new Quaternion(), blend = new Quaternion();
  const skullFront = new Vector3().crossVectors(skull.pitch,skull.twist);
  const sight = doorNeck && (head.getObjectByName("PorterLeftEye") ?? head);
  function turnSight(joint, target, limit, weight) {
    sight.getWorldPosition(eyePoint);
    eyePoint.subVectors(target,eyePoint).normalize();
    beam.copy(skullFront).applyQuaternion(head.getWorldQuaternion(skullFrame));
    const angle=beam.angleTo(eyePoint);
    if (angle<.001) return;
    correction.setFromUnitVectors(beam,eyePoint);
    blend.identity().slerp(correction,weight*Math.min(1,limit/angle));
    joint.parent.getWorldQuaternion(skullFrame);
    correction.copy(skullFrame).invert().multiply(blend).multiply(skullFrame);
    joint.quaternion.premultiply(correction);
  }
  function trackDoorTarget(door) {
    if (!sight || !door.target || !door.neck) return;
    const weight=door.neck*door.strength;
    // Preserve the jaw's cant. Share the head turn over both cervical joints
    // while the rear shoulder continues across underneath it on contact.
    neckRest.copy(doorNeck.quaternion);
    neckTurned=true;
    turnSight(doorNeck,door.target,.49,weight*.83);
    turnSight(head,door.target,.98,weight);
  }

  // A nearby noise interrupts the step. The skull turns first, then the ribs
  // follow. Both rotations unwind as the worker pivots into its search.
  function turnToNoise(age, side, strength) {
    const release = 1 - MathUtils.smootherstep(age, .38, .72);
    const headWeight = MathUtils.smootherstep(age, 0, .15) * release * strength;
    const chestWeight = MathUtils.smootherstep(age, .11, .36) * release * strength;
    head.rotateOnAxis(skull.twist, side * (.67 * headWeight - .22 * chestWeight));
    head.rotateOnAxis(skull.roll, side * .14 * headWeight);
    head.rotateOnAxis(skull.pitch, -.085 * headWeight);
    spine.rotateOnAxis(torso.twist, side * .33 * chestWeight);
    spine.rotateOnAxis(torso.pitch, .09 * chestWeight);
  }

  function riseFromCover(load, glance) {
    spine.rotateOnAxis(torso.pitch, .32 * load);
    spine.rotateOnAxis(torso.roll, guard * .12 * load);
    head.rotateOnAxis(skull.pitch, .18 * load - .32 * glance);
    head.rotateOnAxis(skull.twist, guard * (.14 * load + .28 * glance));
  }

  function waitInRoom(kind, load, attention) {
    if (kind === "heater") {
      spine.rotateOnAxis(torso.pitch,.63*load+.08*attention);
      spine.rotateOnAxis(torso.roll,-.12*load);
      spine.rotateOnAxis(torso.twist,.09*load);
      head.rotateOnAxis(skull.pitch,.36*load-.71*attention);
      head.rotateOnAxis(skull.twist,-.12*load+.23*attention);
    } else {
      spine.rotateOnAxis(torso.pitch,.20*load+.06*attention);
      spine.rotateOnAxis(torso.roll,-.16*load);
      spine.rotateOnAxis(torso.twist,.20*load-.14*attention);
      head.rotateOnAxis(skull.roll,.15*load);
      head.rotateOnAxis(skull.twist,-.38*load+.41*attention);
      head.rotateOnAxis(skull.pitch,.19*load-.43*attention);
    }
  }

  function noticeFall(turn, weight) {
    spine.rotateOnAxis(torso.twist, .38 * turn * weight);
    spine.rotateOnAxis(torso.pitch, .25 * weight);
    spine.rotateOnAxis(torso.roll, -.10 * turn * weight);
    head.rotateOnAxis(skull.twist, .65 * turn * weight);
    head.rotateOnAxis(skull.pitch, .36 * weight);
    head.rotateOnAxis(skull.roll, .12 * turn * weight);
  }

  function listen(phase, age, bearing, weight) {
    const rise = MathUtils.smoothstep(age, 0, .32);
    let sweep = 0, tilt = .12, reach = .16;
    if (phase === "orient") {
      const lean = rise * (1 - MathUtils.smoothstep(age, .42, .72));
      sweep = (.40 * rise + .28 * lean) * bearing;
      tilt = .12 + .04 * rise + .22 * bearing * lean;
      reach += .46 * rise;
    } else if (phase === "track") {
      sweep = (.40 - .20 * rise) * bearing;
      tilt = .16;
      reach = .62;
    } else if (phase === "search") {
      // The worker offers one ear, listens across the aisle, then lets the arm drop.
      const lift = MathUtils.smootherstep(age, 0, .42);
      const across = MathUtils.smootherstep(age, .68, 2.0);
      const settle = MathUtils.smootherstep(age, 2.1, 3.6);
      sweep = (.54 * lift - 1.12 * across) * (1 - settle);
      tilt = .16 + .14 * lift - .49 * across + .31 * settle;
      reach = .62 - .46 * settle;
    }
    head.rotateOnAxis(skull.twist, sweep * weight);
    head.rotateOnAxis(skull.roll, tilt * weight);
    head.rotateOnAxis(skull.pitch, -.09 * weight);
    spine.rotateOnAxis(torso.twist, -.18 * sweep * weight);
    spine.rotateOnAxis(torso.pitch, .12 * weight);
    return reach * weight;
  }

  function footfall(clip, phase, audible, onLand) {
    if (!audible || !onLand || (clip !== "walk" && clip !== "run")) {
      tracking = false;
      return;
    }
    // Corrected snapshots may move the source clock backwards by a few ms.
    // Keep the last crossing so a brief correction cannot play the same heel twice.
    if (tracking) {
      const advance = MathUtils.euclideanModulo(phase - priorPhase + .5, 1) - .5;
      if (advance < 0 && advance > -.11) return;
      if (advance > 0 && advance < .36) {
        const foot = Math.floor(phase * 2);
        if (foot !== Math.floor(priorPhase * 2)) {
          const groundedSide = foot === 0 ? 1 : -1;
          const weight = (clip === "run" ? .73 : .56) * (groundedSide === guard ? .86 : 1.13);
          onLand(foot, 2 * (take++ % 3) + foot, weight);
        }
      }
    }
    priorPhase = phase;
    tracking = true;
  }
  function reset() {
    restore();
    tracking = false;
    take = id % 3;
  }
  return { phaseOffset, cadence, pose, carryWeight, takeImpact, missRecovery, checkStride, gather, pounce, catchBalance, slipShoulder, bank, pivot, throughHatch, atFireDoor, trackDoorTarget, noticeFall, turnToNoise, riseFromCover, waitInRoom, listen, restore, footfall, reset };
}
