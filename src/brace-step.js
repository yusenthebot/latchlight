// Time after contact is measured on the room clock on both the host and the renderer.
export const braceSeconds = 0.48;
const ease = value => {
  const t = Math.min(1,Math.max(0,value));
  return t*t*(3-2*t);
};

export function pushTravel(age) {
  return ease(age / 0.24);
}

export function braceStep(age, leading) {
  return leading ? ease((age-0.015)/0.23) : ease((age-0.17)/0.30);
}

export function leftLeads(brace, yaw, id) {
  const lateral = brace.dx*Math.cos(yaw) - brace.dz*Math.sin(yaw);
  return Math.abs(lateral)<0.16 ? id%2===0 : lateral>0;
}

// Rewinds do not replay footsteps. A newly visible body starts at its sampled age.
export function braceFootfalls() {
  let incident, latest;
  return (at, age, audible, plant) => {
    if (at === undefined) {
      incident = undefined;
      return;
    }
    if (incident !== at) {
      incident = at;
      latest = age;
      return;
    }
    if (age <= latest) return;
    if (audible && age-latest < 0.18) {
      if (latest < 0.245 && age >= 0.245) plant(true);
      if (latest < 0.47 && age >= 0.47) plant(false);
    }
    latest = age;
  };
}

export function emptyBracePose() {
  return {drop:0,forward:0,lateral:0,left:{x:0,y:0,z:0},right:{x:0,y:0,z:0}};
}

export function sampleBrace(pose, brace, age, x, z, yaw, id) {
  const sink = Math.sin(Math.PI*Math.sqrt(Math.min(1,Math.max(0,age/braceSeconds))));
  const carry = brace.carry, mix = carry ? 1-ease(age/0.16) : 0;
  const forward = brace.dx*Math.sin(yaw) + brace.dz*Math.cos(yaw);
  const lateral = brace.dx*Math.cos(yaw) - brace.dz*Math.sin(yaw);
  pose.drop = sink*0.075 + (carry?.drop ?? 0)*mix;
  pose.forward = forward*sink + (carry?.forward ?? 0)*mix;
  pose.lateral = lateral*sink + (carry?.lateral ?? 0)*mix;
  const travel = pushTravel(age);
  const leadLeft = leftLeads(brace,yaw,id);
  function sole(side, leading) {
    const step = braceStep(age,leading);
    // Use the movement the collision solver actually allowed.
    const offset = travel>0.0001 ? step/travel-1 : 0;
    const foot = pose[side], from = carry?.[side];
    foot.x = (x-brace.x)*offset + (from?.x ?? 0)*mix;
    foot.y = 0.105*Math.sin(Math.PI*step) + (from?.y ?? 0)*mix;
    foot.z = (z-brace.z)*offset + (from?.z ?? 0)*mix;
  }
  sole("left",leadLeft);
  sole("right",!leadLeft);
  return pose;
}
