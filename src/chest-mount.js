// Relative motion between the carrier's shoulder and a recorder attached
// to the vest. Input direction remains authoritative when the mount settles.
const clamp=(n,limit)=>Math.max(-limit,Math.min(limit,n));
const blend=(a,b,dt,rate)=>a+(b-a)*(-Math.expm1(-dt*rate));

export function chestMount() {
  let x=0,z=0,heading=0,elevation=0,side=0,forward=0;
  let exertion=0, breath=0, impact=0;
  const state={yaw:0,pitch:0,roll:0,side:0,forward:0};
  function reset(p,yaw,pitch) {
    x=p.x; z=p.z; heading=yaw; elevation=pitch; side=forward=0;
    exertion=breath=impact=0;
    for(const key of Object.keys(state)) state[key]=0;
  }
  function step(strength=1) {
    impact=Math.min(.68,Math.max(.18,strength*.44));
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
    state.roll=(lag*.24-side*.011+Math.sin(breath+.5)*(.0015+.002*exertion))*weight;
    state.side=side*.012*weight;
    state.forward=forward*.009*weight;
    impact*=Math.exp(-dt*24);
    return state;
  }
  return {reset,advance,step};
}
