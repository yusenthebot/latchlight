const clamp = (value, low, high) => Math.min(high, Math.max(low,value));
const smooth = (a,b,value) => {
  const t=clamp((value-a)/(b-a),0,1);
  return t*t*(3-2*t);
};

export const LUNGE_CONTACT_FROM = .46;
export const LUNGE_CONTACT_TO = .66;
export const LUNGE_CATCH_PLANT = .88;
const doorFollowThrough = .45;

// A landed grab displaces the player through the normal room collision path.
// Integrating the decaying velocity keeps a shove consistent across refresh rates.
export function createLungeShove() {
  let x=0,z=0;
  return {
    hit(bearing,strength) {
      x-=Math.sin(bearing)*strength;
      z-=Math.cos(bearing)*strength;
      const scale=Math.max(1,Math.hypot(x,z)/2.5);
      x/=scale;z/=scale;
    },
    advance(dt,move) {
      if (Math.abs(x)+Math.abs(z)<.012) { x=z=0; return; }
      const decay=Math.exp(-8.5*dt), distance=(1-decay)/8.5;
      move(x*distance,z*distance);
      x*=decay;z*=decay;
    },
    reset(){x=z=0;},
  };
}

export function lungeReach(injuries) {
  return 2.20 - .34*(injuries?.limp ?? 0) - .18*(injuries?.arm ?? 0);
}

export function startResidentLunge(yaw, injuries, fireDoor=false) {
  const limp=injuries?.limp ?? 0;
  return {
    yaw, phase:0, elapsed:0, duration:(fireDoor ? 1.01+doorFollowThrough : 1.11)+.15*limp, distance:1.06-.32*limp, fireDoor,
    resolve:null, check:false, bruised:0,
  };
}

export function advanceResidentLunge(lunge, dt) {
  const before=lunge.phase;
  const elapsed=lunge.elapsed=Math.min(lunge.duration,lunge.elapsed+dt);
  let phase=elapsed/lunge.duration;
  if (lunge.fireDoor) {
    const drive=lunge.duration-doorFollowThrough;
    const endOfContact=LUNGE_CONTACT_TO*drive;
    // Keep the launch and contact sharp. Only redistribute the last third
    // of the clip over the longer off-balance step.
    phase=elapsed<=endOfContact ? elapsed/drive
      : LUNGE_CONTACT_TO+(1-LUNGE_CONTACT_TO)*(elapsed-endOfContact)/(lunge.duration-endOfContact);
  }
  lunge.phase=elapsed>=lunge.duration ? 1 : phase;
  // The porter is already loaded against the jamb. His rear foot lets go
  // sooner, while the same collision-checked contact window stays in force.
  const start=lunge.fireDoor ? .20 : .27, end=lunge.fireDoor ? .53 : .57;
  const travel=(smooth(start,end,phase)-smooth(start,end,before))*lunge.distance*(1-.42*lunge.bruised);
  const catchTravel = lunge.resolve === "miss"
    ? (smooth(.65,.94,phase)-smooth(.65,.94,before)) * lunge.distance * .32 : 0;
  lunge.check=before<=LUNGE_CONTACT_TO && phase>=LUNGE_CONTACT_FROM;
  return travel + catchTravel;
}

export function lungePose(phase, missed=false, wall=1, pose={}) {
  pose.phase=phase;
  pose.missed=missed;
  pose.load=smooth(0,.23,phase)*(1-smooth(.27,.39,phase));
  pose.launch=smooth(.26,.45,phase)*(1-smooth(.56,.76,phase));
  pose.reach=smooth(.19,.47,phase)*(1-smooth(.61,.83,phase))*wall;
  const catchStep=smooth(.55,.71,phase)*(1-smooth(.75,.98,phase));
  pose.catchStep=catchStep*(missed ? 1 : .55);
  return pose;
}

// Clip a short sweep against the player's horizontal capsule; test the
// implied hand position against real geometry before recording the contact.
export function handContact(from,to,chest,radius=.31,out={}) {
  const dx=to.x-from.x, dy=to.y-from.y, dz=to.z-from.z;
  const lower=chest.y-.35, upper=chest.y+.35;
  if (Math.max(from.y,to.y)<lower || Math.min(from.y,to.y)>upper) return null;
  const a=dy ? (lower-from.y)/dy : 0, b=dy ? (upper-from.y)/dy : 1;
  const t=clamp(((chest.x-from.x)*dx+(chest.z-from.z)*dz)/Math.max(.00001,dx*dx+dz*dz),
    Math.max(0,Math.min(a,b)),Math.min(1,Math.max(a,b)));
  const x=from.x+dx*t, y=from.y+dy*t, z=from.z+dz*t;
  if (Math.hypot(x-chest.x,z-chest.z)>radius) return null;
  out.x=x; out.y=y; out.z=z;
  return out;
}

export function resolveResidentLunge(lunge, contact) {
  if (lunge.resolve || !lunge.check) return null;
  if (contact) return lunge.resolve="hit";
  if (lunge.phase>=LUNGE_CONTACT_TO) return lunge.resolve="miss";
  return null;
}

// A forward step stops before the attacker's body enters the survivor's
// space. The hands are allowed to reach farther than this body collision.
export function trimLungeAtPlayer(point,player,yaw,travel) {
  if (Math.abs(player.y-point.y)>.68) return travel;
  const dx=player.x-point.x, dz=player.z-point.z;
  const sin=Math.sin(yaw), cos=Math.cos(yaw);
  const lead=dx*sin+dz*cos, side=dx*cos-dz*sin, radius=.60;
  if (lead<=0 || Math.abs(side)>=radius) return travel;
  return clamp(lead-Math.sqrt(radius*radius-side*side),0,travel);
}

export function interruptResidentLunge(actor,{part,dead,recovery}) {
  const losingSupport=recovery?.type==="kneel" || recovery?.type==="spill";
  if (dead || part==="head" || losingSupport) {
    actor.lunge=null;
    actor.wind=0;
    actor.cool=Math.max(actor.cool??0,.28);
    return;
  }
  // The first light impact can stop a free stride. Further impacts in the
  // same exchange bend a committed attack without resetting a full stun.
  if (actor.lunge || actor.pressureGrace>0) {
    if (actor.lunge) actor.lunge.bruised=Math.min(.8,actor.lunge.bruised+.27);
    actor.stun=Math.min(actor.stun,.045);
    if (actor.recovery?.type==="brace") actor.recovery=null;
  } else if (actor.recovery) {
    actor.recovery.until=Math.min(actor.recovery.until,actor.recovery.age+.21);
    actor.cool=Math.max(actor.cool??0,.17);
    actor.pressureGrace=1.1;
  }
}
