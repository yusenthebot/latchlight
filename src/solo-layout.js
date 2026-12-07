// Box coordinates are centres. Interactive fixtures use standing floor height.
export const RISE = 3.1;
export const START = { x: -1.15, y: 0, z: 5.8 };
export const STAIRS = { minX: 3.15, maxX: 5.4, near: 3, far: -3, rise: RISE, steps: 18 };
export const DOOR = { x: 1.5, y: 0, z: -1.6, w: 1.5, h: 2.2, d: .12 };
export const HURDLE = { x: -1.15, y: 0, z: 3.8, w: 1.48, h: .38, d: .32 };
export const RADIO = { x: -4.65, y: RISE, z: 4.9 };
const box = (id, kind, x, y, z, w, h, d) => ({ id, kind, x, y, z, w, h, d });
const horizontal = (id, a, b, z, base=0, h=RISE) =>
  box(id, "wall", (a+b)/2, base+h/2, z, b-a, h, .14);
const vertical = (id, x, a, b, base=0, h=RISE) =>
  box(id, "wall", x, base+h/2, (a+b)/2, .14, h, b-a);
export const WALLS = [
  horizontal("facade-south",-5.5,5.5,7.5,0,RISE*2),
  horizontal("facade-north",-5.5,5.5,-7.5,0,RISE*2),
  vertical("facade-west",-5.5,-7.5,7.5,0,RISE*2),
  vertical("facade-east",5.5,-7.5,7.5,0,RISE*2),
  // Mail counter and the laundry bypass lead to the same common room.
  horizontal("entry-west",-5.5,-4.82,3.8),
  horizontal("entry-alcove",-3.36,-1.90,3.8),
  horizontal("entry-east",-.40,1.14,3.8),
  vertical("laundry-screen",-3.35,1.25,3.8),
  horizontal("fire-wall",-5.5,.75,-1.6),
  horizontal("fire-wall-east",2.25,2.34,-1.6),
  horizontal("fire-lintel",.75,2.25,-1.6,DOOR.h,RISE-DOOR.h),
  vertical("return-throat",2.30,-1.6,-.65),
  horizontal("return-elbow",1.14,2.30,-.65),
  vertical("return-wall",1.14,-.65,7.5),
  vertical("kitchen-store",-2.10,-7.5,-4.1),
  vertical("stair-spine",3.15,-3,3),
  vertical("landing-rail",3.15,-3,3,RISE,1.0),
  horizontal("landing-end",3.15,5.5,3,RISE,1.0),
  // Upper landing, a crooked central hall and two bedrooms.
  horizontal("upper-night-west",-5.5,.65,-3.3,RISE),
  horizontal("upper-night-east",2.12,3.15,-3.3,RISE),
  vertical("linen-screen",-.60,-7.5,-5.0,RISE),
  vertical("upper-hall",-2.05,-3.3,.25,RISE),
  vertical("bedroom-nib",-2.05,1.76,3.05,RISE),
  horizontal("upper-cross-west",-5.5,-2.05,3.05,RISE),
  horizontal("upper-cross-east",-.45,5.5,3.05,RISE),
  vertical("radio-screen",-2.05,4.40,7.5,RISE),
];
export const FLOORS = [
  box("tile-bottom","floor",0,-.1,0,11,.2,15),
  box("upper-west","floor",(-5.5+3.15)/2,RISE-.1,0,8.65,.2,15),
  box("upper-north","floor",4.325,RISE-.1,-5.25,2.35,.2,4.5),
  box("upper-south","floor",4.325,RISE-.1,5.25,2.35,.2,4.5),
  box("ceiling","ceiling",0,2*RISE+.08,0,11,.16,15),
];
const furniture = (id,kind,x,z,w,h,d,upper=false) => box(id,kind,x,h/2+(upper?RISE:0),z,w,h,d);
export const FURNITURE = [
  furniture("post-cabinet","cabinet",-2.85,6.97,2.7,1.50,.65),
  furniture("janitor-locker","cabinet",-4.95,2.93,.60,1.92,.85),
  furniture("common-sofa","sofa",-2.37,.65,1.95,.94,.86),
  furniture("common-counter","counter",-4.97,-.50,.75,1.03,1.62),
  furniture("wash-table","table",-.23,1.95,.92,.78,.62),
  furniture("cold-counter","counter",-4.65,-6.8,1.35,.95,.8),
  furniture("pantry-cabinet","cabinet",-.8,-7.01,1.6,1.75,.68),
  furniture("dry-counter","counter",4.85,-5.80,.83,.99,2.2),
  furniture("return-lockers","cabinet",4.80,6.74,.8,1.81,.9),
  furniture("up-linen","cabinet",-4.6,-6.97,1.30,1.76,.7,true),
  furniture("up-staff-bed","bed",-.95,-1.80,.95,.63,2.04,true),
  furniture("up-bunk","bed",-4.69,-2.0,.98,.62,2.06,true),
  furniture("up-second-bed","bed",-4.68,1.09,.98,.68,2.00,true),
  furniture("up-clothes","cabinet",2.60,1.96,.56,1.78,1.05,true),
  furniture("up-desk","table",-5.00,4.88,.72,.83,1.52,true),
  furniture("up-sofa","sofa",1.64,6.79,2.08,.90,.84,true),
];
function spawn(x,z,stage,upper=false, ambush) {
  const position={x,y:upper?RISE:0,z};
  const lookAt=ambush==="door" ? {x:1.48,z:-2.04} :
    ambush==="stair" ? {x:3.76,z:-3.72} :
    stage===0 ? START : stage===1 ? DOOR : stage===2 ? {x:4.2,z:-3.2} : {x:1.45,z:-3.25};
  return {...position,stage,ambush,name:houseArea(position),yaw:Math.atan2(lookAt.x-x,lookAt.z-z)};
}
export const SPAWNS = [
  spawn(-4.36,1.93,0), spawn(-2.82,-.70,0), spawn(.80,1.70,0),
  spawn(-2.45,-3.01,1), spawn(.06,-2.05,1,false,"door"), spawn(4.57,4.80,1),
  spawn(-1.60,-5.78,2,true), spawn(2.35,-3.72,2,true,"stair"),
  spawn(-3.57,-1.35,3,true), spawn(1.87,1.05,3,true), spawn(-3.95,5.85,3,true),
];
export function houseFloor(x,z,previousY=0) {
  if (x>=STAIRS.minX && z>=STAIRS.far && z<=STAIRS.near)
    return RISE*(STAIRS.near-z)/(STAIRS.near-STAIRS.far);
  return previousY>RISE/2 ? RISE : 0;
}
export function nearHouse(pos, target, radius=1.45) {
  return Math.abs((pos.y??0)-target.y)<.62 && Math.hypot(pos.x-target.x,pos.z-target.z)<radius;
}
export function houseArea(pos) {
  const {x,y,z} = pos;
  if (x>=STAIRS.minX && z>=STAIRS.far && z<=STAIRS.near) return "东侧楼梯";
  if (y>RISE/2) return z>3.05?"二层 · 值班室":z< -3.3?"二层 · 布草间":"二层 · 宿舍";
  return z< -1.6?"一层 · 备餐间":x>1.2?"一层 · 后梯入口":z>3.8?"一层 · 门厅":"一层 · 公共休息室";
}
const obstacles = [...WALLS,...FURNITURE];
const cover = box("hurdle","hurdle",HURDLE.x,HURDLE.h/2,HURDLE.z,HURDLE.w,HURDLE.h,HURDLE.d);
const door = box("fire-door","door",DOOR.x,DOOR.h/2,DOOR.z,DOOR.w,DOOR.h,DOOR.d);
const radius = .22;
function overlaps(b,x,y,z,jump) {
  // A crouched actor and a standing actor share the same shoulder clearance.
  if (b.y+b.h/2<=y+jump+.005 || b.y-b.h/2>=y+jump+1.73) return false;
  const dx=Math.max(0,Math.abs(x-b.x)-b.w/2), dz=Math.max(0,Math.abs(z-b.z)-b.d/2);
  return dx*dx+dz*dz<radius*radius;
}
function standable(x,y,z,doorOpen,jump) {
  if (Math.abs(x)>5.5-radius || Math.abs(z)>7.5-radius) return false;
  if (!doorOpen && overlaps(door,x,y,z,jump)) return false;
  if (overlaps(cover,x,y,z,jump)) return false;
  return !obstacles.some(b=>overlaps(b,x,y,z,0) || (jump>0 && overlaps(b,x,y,z,jump)));
}
function advance(pos,x,z,{doorOpen=false,jump=0,units=[]}) {
  const y=houseFloor(x,z,pos.y);
  if (Math.abs(y-(pos.y??0))>.18 || !standable(x,y,z,doorOpen,jump)) return false;
  if (units.some(u=>u.hp>0 && u.root.visible!==false && Math.abs(u.root.position.y-y)<1.4 &&
    Math.hypot(x-u.root.position.x,z-u.root.position.z)<.44)) return false;
  pos.x=x; pos.z=z; pos.y=y;
  return true;
}
export function moveHouse(pos,dx,dz,options={}) {
  const steps=Math.max(1,Math.ceil(Math.hypot(dx,dz)/.075));
  for (let i=0;i<steps;i++) {
    if (dx) advance(pos,pos.x+dx/steps,pos.z,options);
    if (dz) advance(pos,pos.x,pos.z+dz/steps,options);
  }
  return pos;
}

// Reuse a small reverse flow field for everyone chasing the same doorway.
const spacing=.4, graphs=new Map();
const key=(i,j)=>i+":"+j;
function connected(a,b,doorOpen) {
  const length=Math.hypot(b.x-a.x,b.z-a.z);
  const steps=Math.max(1,Math.ceil(length/.10));
  let y=a.y;
  for(let n=1;n<=steps;n++) {
    const t=n/steps, x=a.x+(b.x-a.x)*t, z=a.z+(b.z-a.z)*t;
    const next=houseFloor(x,z,y);
    if(Math.abs(next-y)>.18 || !standable(x,next,z,doorOpen,0)) return false;
    y=next;
  }
  return Math.abs(y-b.y)<.18;
}
function buildGraph(doorOpen) {
  const cells=new Map(),nodes=[];
  for(let i=-13;i<=13;i++) for(let j=-18;j<=18;j++) {
    const x=i*spacing,z=j*spacing,heights=new Set([houseFloor(x,z,0),houseFloor(x,z,RISE)]);
    for(const y of heights) {
      if(!standable(x,y,z,doorOpen,0)) continue;
      const node={x,y,z,i,j,index:nodes.length,edges:[]};
      const k=key(i,j);
      if(!cells.has(k)) cells.set(k,[]);
      cells.get(k).push(node); nodes.push(node);
      for(const [di,dj] of [[0,-1],[-1,0]]) {
        for(const other of cells.get(key(i+di,j+dj))??[]) {
          if(Math.abs(other.y-y)>.27 || !connected(node,other,doorOpen)) continue;
          node.edges.push(other.index); other.edges.push(node.index);
        }
      }
    }
  }
  return {cells,nodes,fields:new Map()};
}
function anchor(pos,graph,doorOpen) {
  const i=Math.round(pos.x/spacing),j=Math.round(pos.z/spacing);
  let nearest=null,best=Infinity;
  for(const di of [0,-1,1]) for(const dj of [0,-1,1]) {
    for(const point of graph.cells.get(key(i+di,j+dj))??[]) {
      const dist=(point.x-pos.x)**2+(point.y-pos.y)**2+(point.z-pos.z)**2;
      if(dist<best && Math.abs(point.y-pos.y)<.38 && connected(pos,point,doorOpen)) {
        best=dist; nearest=point;
      }
    }
  }
  return nearest;
}
function reverseField(graph,target) {
  if(graph.fields.has(target.index)) return graph.fields.get(target.index);
  const toward=new Int32Array(graph.nodes.length).fill(-1);
  const queue=[target.index];
  toward[target.index]=target.index;
  for(let i=0;i<queue.length;i++) {
    for(const neighbor of graph.nodes[queue[i]].edges) {
      if(toward[neighbor]>=0) continue;
      toward[neighbor]=queue[i]; queue.push(neighbor);
    }
  }
  graph.fields.set(target.index,toward);
  if(graph.fields.size>10) graph.fields.delete(graph.fields.keys().next().value);
  return toward;
}
// A path from the centre of a grid cell can clear a jamb while a resident
// just off centre clips it. Step out toward the shortest visible neighbour.
function roundJamb(graph,from,here,next,doorOpen) {
  let detour=here, shortest=Infinity;
  for(const index of here.edges) {
    const p=graph.nodes[index];
    if(p===next || !connected(from,p,doorOpen) || !connected(p,next,doorOpen)) continue;
    const length=Math.hypot(p.x-from.x,p.z-from.z)+Math.hypot(next.x-p.x,next.z-p.z);
    if(length<shortest){shortest=length; detour=p;}
  }
  return detour;
}
function graphForDoor(doorOpen) {
  if(!graphs.has(doorOpen)) graphs.set(doorOpen,buildGraph(doorOpen));
  return graphs.get(doorOpen);
}
export function prepareHouseRoutes() {
  graphForDoor(false);
  graphForDoor(true);
}
export function houseNext(from,to,doorOpen=false) {
  if(Math.hypot(from.x-to.x,from.z-to.z)<2.3 && connected(from,to,doorOpen)) return to;
  const graph=graphForDoor(doorOpen),here=anchor(from,graph,doorOpen),target=anchor(to,graph,doorOpen);
  if(!here || !target) return null;
  const toward=reverseField(graph,target);
  let cursor=toward[here.index];
  if(cursor<0) return null;
  let waypoint=here;
  for(let i=0;i<5;i++) {
    const point=graph.nodes[cursor];
    if(!connected(from,point,doorOpen)) {
      if(i===0 && Math.hypot(from.x-here.x,from.z-here.z)<.19)
        return roundJamb(graph,from,here,point,doorOpen);
      break;
    }
    waypoint=point;
    if(cursor===target.index) return connected(from,to,doorOpen)?to:waypoint;
    cursor=toward[cursor];
  }
  return waypoint;
}
export function onHurdle(pos) {
  return overlaps(cover,pos.x,0,pos.z,0) && pos.y<.01;
}

const overhead = [...FLOORS, ...WALLS];
export function jumpClearance(pos, eyeHeight) {
  let gap = Infinity;
  for (const box of overhead) {
    const underside = box.y-box.h/2;
    if (underside <= pos.y+.05 || Math.abs(pos.x-box.x) > box.w/2+.18 ||
        Math.abs(pos.z-box.z) > box.d/2+.18) continue;
    gap = Math.min(gap,underside-pos.y-eyeHeight-.13);
  }
  return Math.max(0,gap);
}
