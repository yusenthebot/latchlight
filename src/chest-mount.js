// Relative motion between the carrier's shoulder and a recorder attached
// to the vest. Input direction remains authoritative when the mount settles.
const clamp=(n,limit)=>Math.max(-limit,Math.min(limit,n));
const blend=(a,b,dt,rate)=>a+(b-a)*(-Math.expm1(-dt*rate));
const angleDelta = (a, b) => Math.atan2(Math.sin(a-b), Math.cos(a-b));
const radians = Math.PI / 180;

// The mouse controls the bore. The vest only takes the overflow immediately,
// then carries the remaining offset back to center as the torso catches up.
export function freeAimRig() {
  const state = { yaw: 0, pitch: 0, ads: 0 };
  function reset(yaw, pitch) {
    Object.assign(state, { yaw, pitch, ads: 0 });
  }
  function follow(yaw, pitch, dt, aim, enabled = true) {
    state.ads = blend(state.ads, Number(aim), dt, aim ? 11 : 8);
    if (!enabled) {
      state.yaw = yaw;
      state.pitch = pitch;
      return state;
    }
    const horizontal = (11 - 8.75 * state.ads) * radians;
    const vertical = (7 - 5.45 * state.ads) * radians;
    const x = angleDelta(yaw, state.yaw), y = pitch - state.pitch;
    const edge = Math.max(1, Math.hypot(x / horizontal, y / vertical));
    const keep = Math.exp(-dt * (3.4 + 10 * state.ads)) / edge;
    state.yaw = yaw - x * keep;
    state.pitch = pitch - y * keep;
    return state;
  }
  return { reset, follow };
}

export function chestMount() {
  let x=0,z=0,heading=0,elevation=0,side=0,forward=0;
  let exertion=0, breath=0, impact=0;
  let heel=0, knee=0, strikeSide=1, drop=0;
  const state={yaw:0,pitch:0,roll:0,side:0,forward:0};
  function reset(p,yaw,pitch) {
    x=p.x; z=p.z; heading=yaw; elevation=pitch; side=forward=0;
    exertion=breath=impact=0;
    heel=knee=drop=0;
    strikeSide=1;
    for(const key of Object.keys(state)) state[key]=0;
  }
  function step(strength=1, landing=false) {
    impact=Math.min(.68,Math.max(.18,strength*.44));
    heel=impact;
    strikeSide*=-1;
    if (landing) knee=strength;
  }
  function advance(p,yaw,pitch,dt,aim) {
    if(dt<=0) return state;
    const vx=(p.x-x)/dt, vz=(p.z-z)/dt;
    x=p.x; z=p.z;
    const effort=Math.max(0,Math.min(1,(Math.hypot(vx,vz)-1.3)/2.3));
    exertion=blend(exertion,effort,dt,effort>exertion?2.2:.85);
    breath=(breath+dt*(1.44+1.57*exertion))%(2*Math.PI);
    const sn=Math.sin(yaw), cs=Math.cos(yaw);
    side=blend(side,clamp(vx*cs-vz*sn,4),dt,8.5);
    forward=blend(forward,clamp(-vx*sn-vz*cs,4),dt,9);
    const turn=Math.atan2(Math.sin(heading-yaw),Math.cos(heading-yaw));
    const keep=Math.exp(-dt*(aim?19:10.5));
    const lag=clamp(turn*keep,aim?.033:.108);
    heading=yaw+lag;
    elevation=pitch+clamp((elevation-pitch)*keep,aim?.026:.075);
    const weight=aim?.36:1;
    state.yaw=lag*.58;
    const breathing=Math.sin(breath)*(.0036+.0062*exertion);
    state.pitch=(elevation-pitch)*.52+weight*(breathing-.005*forward-.019*impact);
    state.roll=(lag*.20-side*.011+Math.sin(breath+.5)*(.0015+.002*exertion)+strikeSide*heel*.022)*weight;
    state.side=side*.012*weight;
    state.forward=forward*.009*weight;
    impact*=Math.exp(-dt*24);
    drop=weight*(.026*heel+.044*knee);
    heel*=Math.exp(-dt*25);
    knee*=Math.exp(-dt*9);
    return state;
  }
  return {reset,advance,step,get drop() { return drop; }};
}
