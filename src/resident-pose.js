import { MathUtils, Quaternion, Vector3 } from "three/webgpu";

const shape = {
  brace: {drop:.28, lean:.31, bend:.33, step:.19},
  kneel: {drop:.58, lean:.34, bend:.48, step:.27},
  spill: {drop:.77, lean:1.10, bend:.41, step:.36},
};

export function residentPose(root, body, hips, spine, head, feet, hands, terrain) {
  const baseQ = new Quaternion(), pelvis = new Vector3(), shifted = new Vector3();
  const target = new Vector3(), marker = new Vector3(), landing = new Vector3();
  const clearanceBones = [[hips,.14],[spine,.15],[head,.15]];
  const ankles = new Map();
  for (const name of feet.keys()) ankles.set(name,{x:0,z:0,heel:0,rotation:[0,0,0,1]});
  const footTarget = {x:0,y:0,z:0,rotation:null};
  const leftHand = hands.find(hand=>hand.side==="left");
  const rightHand = hands.find(hand=>hand.side==="right");
  let applied = false, baseX = 0, baseZ = 0, last;
  const surface = (x,z) => {
    const support = terrain.surfaceAt(x,z,root.position.y);
    return Math.abs(support-root.position.y)<.72 ? support : root.position.y;
  };
  const kneeFloor = (x,z) => surface(x,z)+.089;
  function restore() {
    if (applied) {
      body.quaternion.copy(baseQ);
      body.position.x = baseX;
      body.position.z = baseZ;
    }
    applied = false;
  }
  function pose(recovery, fallAge) {
    if (!recovery) { last = null; return null; }
    const falling = Number.isFinite(fallAge);
    const mix = falling ? 1-MathUtils.smootherstep(fallAge,.43,.90) : 1;
    const weight = recovery.load*mix;
    if (weight < .001) return null;
    const {type,side,support,forward,age,space} = recovery;
    const {drop,lean,bend,step} = shape[type];
    const yaw = root.rotation.y, sin = Math.sin(yaw), cos = Math.cos(yaw);
    if (recovery !== last) {
      for (const [name,foot] of feet) {
        const point = foot.capture(), anchor = ankles.get(name);
        anchor.x = point.x;
        anchor.z = point.z;
        anchor.heel = MathUtils.clamp(point.y-surface(point.x,point.z),.065,.17);
        foot.orientation.toArray(anchor.rotation);
      }
      last = recovery;
    }

    // Tilt about the pelvis. The body swings over its support while the
    // simulation root remains in its existing collision hull.
    const wall = .26+.74*space;
    hips.getWorldPosition(pelvis);
    baseQ.copy(body.quaternion);
    baseX = body.position.x;
    baseZ = body.position.z;
    applied = true;
    body.rotateZ(-side*lean*wall*weight);
    body.rotateX(bend*(type==="kneel" ? .78+forward*.30 : forward)*weight);
    hips.getWorldPosition(shifted);
    shifted.sub(pelvis);
    body.position.x -= shifted.x*cos-shifted.z*sin;
    body.position.z -= shifted.x*sin+shifted.z*cos;
    body.position.y -= shifted.y + drop*weight;
    let bodyClearance = 0;
    for (const [bone,radius] of clearanceBones) {
      bone.getWorldPosition(marker);
      bodyClearance = Math.max(bodyClearance,surface(marker.x,marker.z)+radius-marker.y);
    }
    body.position.y += bodyClearance;

    // The support shoe stays on its real tread. The free shoe takes one step,
    // with a short lift before it accepts the body, then both release on rising.
    const transfer = MathUtils.smootherstep(age,.035,.265);
    const footRelease = falling ? 1-MathUtils.smootherstep(fallAge,.17,.58) : 1;
    const footLoad = MathUtils.smoothstep(weight,.055,.44)*footRelease;
    for (const [name,foot] of feet) {
      const anchor = ankles.get(name), planted = foot.capture();
      const catchStep = name===support ? 0 : step*transfer;
      const sideTravel = side*catchStep*space*(type==="spill" ? .88 : .43);
      const forwardTravel = catchStep*(type==="kneel" ? .31+forward*.4 : forward);
      const x = anchor.x + sideTravel*cos + forwardTravel*sin;
      const z = anchor.z - sideTravel*sin + forwardTravel*cos;
      const lift = name===support ? 0 : Math.sin(Math.PI*transfer)*.083;
      const reach = Math.hypot(x-planted.x,z-planted.z);
      const floor = surface(x,z);
      const pin = Math.max(0,Math.min(1,1.24-reach))*footLoad;
      if (pin < .001) continue;
      const atX = MathUtils.lerp(planted.x,x,pin), atZ = MathUtils.lerp(planted.z,z,pin);
      const floorLimit = surface(atX,atZ)+.063;
      footTarget.x = x;
      footTarget.y = Math.max(floor+anchor.heel+lift,planted.y+(floorLimit-planted.y)/pin);
      footTarget.z = z;
      footTarget.rotation = anchor.rotation;
      foot.pin(footTarget,pin,kneeFloor);
    }

    if (falling || type==="brace") return null;
    const receiving = side>0 ? leftHand : rightHand;
    if (!receiving) return null;
    const palmWeight = MathUtils.smoothstep(weight,.50,.92)*wall;
    const palmAcross = side*(type==="spill" ? .58 : .33)*space;
    const palmForward = type==="spill" ? .14+forward*.29 : .27;
    target.set(root.position.x + palmAcross*cos+palmForward*sin,0,
      root.position.z - palmAcross*sin+palmForward*cos);
    target.y = surface(target.x,target.z)+.082;
    receiving.chain.capture();
    receiving.chain.pin(target,palmWeight);

    (type==="kneel" ? receiving.knee : receiving.wrist).getWorldPosition(marker);
    const floor = surface(marker.x,marker.z);
    if (recovery.contact || age < .14 || weight < .78 || marker.y-floor > (type==="kneel" ? .29 : .18)) return null;
    recovery.contact = true;
    return landing.set(marker.x,floor,marker.z);
  }
  return { pose, restore, reset() { restore(); last=null; } };
}
