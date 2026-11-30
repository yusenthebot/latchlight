import { inYard, yardFloor, yardLayout, YARD_OFFSET } from "./yard.js";

const crossings = yardLayout.walk.filter(surface => surface.name === "Track crossing");
const smooth = x => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};
const distance = (a,b) => Math.hypot(a.x-b.x, a.z-b.z);

// Bounds measured on the rendered Ballast strip, Crossing boards and Sleepers.
export function yardFooting(x, z) {
  const across = Math.abs(x-YARD_OFFSET);
  if (across > 1.715 || Math.abs(z) > 17.4) return "concrete";
  if (across <= 1.699 && crossings.some(c => z >= c.xz[0][1] && z <= c.xz[2][1])) return "timber";
  if (across <= 1.29 && Math.abs(z) <= 16.908 && Math.abs(z-Math.round(z/.6)*.6) <= .1075) return "timber";
  return "ballast";
}

function insideRoof(x,z,left,right,north,south) {
  const edge = Math.min(x-left, right-x, z-north, south-z);
  return smooth(.5 + edge / 1.2);
}

// Three gaps in the exported corrugated sheets open the shed to the sky.
export function yardRoof(worldX,z) {
  const x = worldX-YARD_OFFSET;
  const cover = insideRoof(x,z,3.35,12.65,-11.70,13.154);
  if (!cover) return 0;
  const holes = Math.max(insideRoof(x,z,3.0,5.64,-10.57,-9.446),
    insideRoof(x,z,5.64,8,-3.79,-.406), insideRoof(x,z,8,10.36,2.99,6.374));
  return cover * (1-holes);
}

const cars = yardLayout.sockets.map(({translation:[x,y,z]}) => ({
  left:YARD_OFFSET+x-1.47, right:YARD_OFFSET+x+1.47, north:z-4.535, south:z+4.535,
  bottom:y+.88, top:y+2.645,
}));
const corners = cars.flatMap(c => [
  {x:c.left,z:c.north},{x:c.right,z:c.north},{x:c.left,z:c.south},{x:c.right,z:c.south},
]);

// A segment clips each pair of parallel faces. Passing exactly along the face
// is a valid diffracted leg from one corner to the next.
function overlapsSegment(a,b,c,shrink,ay,by) {
  let enter = 0, leave = 1;
  function clip(from,to,min,max) {
    const delta=to-from;
    if (Math.abs(delta)<1e-9) return from>min && from<max;
    const t0=(min-from)/delta,t1=(max-from)/delta;
    enter=Math.max(enter,Math.min(t0,t1));
    leave=Math.min(leave,Math.max(t0,t1));
    return enter < leave-1e-9;
  }
  return clip(a.x,b.x,c.left+shrink*.45,c.right-shrink*.45) &&
    clip(a.z,b.z,c.north+shrink*.74,c.south-shrink*.74) &&
    (ay === undefined || clip(ay,by,c.bottom+shrink*.19,c.top-shrink*.26));
}

function clearLeg(a,b) {
  return !cars.some(c=>overlapsSegment(a,b,c,1e-6));
}
const paths=corners.map((a,i)=>corners.map((b,j)=>i===j?0:clearLeg(a,b)?distance(a,b):Infinity));
for(let k=0;k<corners.length;k++)
  for(let i=0;i<corners.length;i++)
    for(let j=0;j<corners.length;j++)paths[i][j]=Math.min(paths[i][j],paths[i][k]+paths[k][j]);

// Ordinary snapshot y is a foot elevation. Only an explicit earY overrides
// the surveyed deck plus ear height (for a raised or low acoustic emitter).
function ear(p) {
  return Number.isFinite(p.earY) ? p.earY : yardFloor(p.x,p.z)+(p.crouch?1.07:1.55);
}
function cover(a,b) {
  const ay=ear(a),by=ear(b);
  let depth=0;
  for(const c of cars) {
    if(!overlapsSegment(a,b,c,depth,ay,by))continue;
    if(overlapsSegment(a,b,c,1,ay,by))return 1;
    let lo=depth,hi=1;
    for(let i=0;i<15;i++){
      const mid=(lo+hi)/2;
      if(overlapsSegment(a,b,c,mid,ay,by))lo=mid;
      else hi=mid;
    }
    depth=lo;
  }
  return smooth(depth);
}

function aroundCars(listener,source,direct) {
  const leads=corners.map(p=>clearLeg(listener,p)?distance(listener,p):Infinity);
  const tails=corners.map(p=>clearLeg(source,p)?distance(source,p):Infinity);
  const lengths=leads.map((d,i)=>d+Math.min(...paths[i].map((path,j)=>path+tails[j])));
  const shortest=Math.min(...lengths);
  // An impact can lie inside the solid. The audible component comes through
  // the plate itself when neither end is accessible from the impact.
  if(!Number.isFinite(shortest))return {detour:4,arrival:source};
  let total=0,x=0,z=0;
  for(let i=0;i<lengths.length;i++) {
    const w=Math.exp(-(lengths[i]-shortest)/.58);
    total+=w;x+=w*corners[i].x;z+=w*corners[i].z;
  }
  const index=lengths.indexOf(shortest), car=cars[Math.floor(index/4)], corner=corners[index];
  // A searching worker can physically stand outside the ladders and buffers.
  const edge={x:corner.x+(corner.x===car.left?-.63:.63),
    z:corner.z+(corner.z===car.north?-.77:.77)};
  return {detour:Math.max(0,shortest-direct),arrival:{x:x/total,z:z/total},edge};
}

export function yardSoundRoute(listener,source,limit=Infinity) {
  const direct=distance(listener,source);
  if(direct>=limit || !inYard(listener.x,listener.z) || !inYard(source.x,source.z))
    return {range:Infinity,shade:1,arrival:source,gain:0,cutoff:900};
  const shade=cover(listener,source);
  if(!shade)return {range:direct,shade:0,arrival:source,gain:1,cutoff:20000};
  const {detour,arrival,edge}=aroundCars(listener,source,direct);
  const range=direct+shade*detour;
  const gain=1-shade*(1-.72/(1+detour*.14));
  const cutoff=20000*Math.pow(3400/(1+detour*.17)/20000,shade);
  return {range,arrival,edge,shade,gain:range<limit?gain:0,cutoff};
}

export function behindYardCar(a,b) {
  return cover(a,b)>=.99;
}
