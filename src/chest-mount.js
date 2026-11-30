// Relative motion between the carrier's shoulder and a recorder attached
// to the vest. Input direction remains authoritative when the mount settles.
const clamp=(n,limit)=>Math.max(-limit,Math.min(limit,n));
const blend=(a,b,dt,rate)=>a+(b-a)*(-Math.expm1(-dt*rate));

export function chestMount() {
  let x=0,z=0,heading=0,elevation=0,side=0,forward=0;
  const state={yaw:0,pitch:0,roll:0,side:0,forward:0};
  function reset(p,yaw,pitch) {
    x=p.x; z=p.z; heading=yaw; elevation=pitch; side=forward=0;
    for(const key of Object.keys(state)) state[key]=0;
  }
  function advance(p,yaw,pitch,dt,aim) {
    if(dt<=0) return state;
    const vx=(p.x-x)/dt, vz=(p.z-z)/dt;
    x=p.x; z=p.z;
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
    state.pitch=(elevation-pitch)*.52-.005*forward*weight;
    state.roll=(lag*.24-side*.011)*weight;
    state.side=side*.012*weight;
    state.forward=forward*.009*weight;
    return state;
  }
  return {reset,advance};
}
