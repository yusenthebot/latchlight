import * as T from "three/webgpu";
import { PUMP_ROOM } from "./annex.js";

const { left, right, front, rear, doors, pad } = PUMP_ROOM;
const midX = (left + right) / 2;
const skidZ = (pad.front + pad.rear) / 2;

function bentPipe(points, radius) {
  const vertices=points.map(point=>new T.Vector3(...point));
  const path=new T.CurvePath();
  let start=vertices[0];
  for(let i=1;i<vertices.length-1;i++) {
    const corner=vertices[i], previous=vertices[i-1], next=vertices[i+1];
    const setback=Math.min(.22, corner.distanceTo(previous)*.4, corner.distanceTo(next)*.4);
    const before=corner.clone().addScaledVector(previous.clone().sub(corner).normalize(),setback);
    const after=corner.clone().addScaledVector(next.clone().sub(corner).normalize(),setback);
    path.add(new T.LineCurve3(start,before));
    path.add(new T.QuadraticBezierCurve3(before,corner,after));
    start=after;
  }
  path.add(new T.LineCurve3(start,vertices.at(-1)));
  return new T.TubeGeometry(path, Math.ceil(path.getLength()/.065), radius, 12, false);
}

export function buildPumpRoom({scene, ruin, box, beam, put, surface, canvasTexture, floor, concreteMap, ceiling, steel}) {
  const depth = rear-front, width = right-left, midZ = (front+rear)/2;
  const concrete = new T.MeshStandardMaterial({color:0xb3b0a2, map:concreteMap, roughness:0.94});
  const pipeline = new T.MeshStandardMaterial({color:0x58675d, metalness:0.51, roughness:0.68});
  const paint = new T.MeshStandardMaterial({color:0x9b895b, map:floor.map, roughness:0.94});
  box(midX,-0.11,midZ,width,0.22,depth,floor);
  box(midX,3.97,midZ,width,0.22,depth,ceiling);
  box((pad.left+pad.right)/2,pad.height/2,skidZ,pad.right-pad.left,pad.height,pad.rear-pad.front,concrete);
  // The two walkways stay clear below head height. The rear aisle carries the header.
  for (const z of [pad.front-0.18, pad.rear+0.18])
    box((pad.left+pad.right)/2,0.005,z,pad.right-pad.left+0.35,0.008,0.055,paint,1,false);
  for (const x of [left+1.5, midX, right-1.5]) {
    box(x,3.74,midZ,0.15,0.25,depth,steel);
    box(x,3.59,midZ,0.27,0.05,depth,steel);
  }
  for (const [y,z,r] of [[2.98,rear-0.38,0.13],[3.34,rear-0.42,0.087]]) {
    beam([left+0.2,y,z],[right-0.2,y,z],r,pipeline);
    for(const x of [left+1.3,midX,right-1.3]) {
      beam([x-0.044,y,z],[x+0.044,y,z],r+0.039,steel);
      box(x,(y+3.6)/2,z,0.038,3.6-y,0.05,steel);
    }
  }
  // The elbows meet the two exposed flange faces on the metre-scale pump model.
  for(const x of PUMP_ROOM.stations) {
    const inletY=pad.height+.590, inletX=x+1.172;
    const outletY=pad.height+1.158, outletZ=skidZ-.439, outletX=x+.506;
    put(bentPipe([[inletX,inletY,skidZ],[x+1.45,inletY,skidZ],
      [x+1.45,2.98,skidZ],[x+1.45,2.98,rear-.38]],.09),pipeline,0,0,0);
    beam([inletX,inletY,skidZ],[inletX+.04,inletY,skidZ],.146,steel);
    put(bentPipe([[outletX,outletY,outletZ],[outletX,outletY,pad.front+.085],
      [outletX,3.34,pad.front+.085],[outletX,3.34,rear-.42]],.071),pipeline,0,0,0);
    beam([outletX,outletY,outletZ],[outletX,outletY,outletZ-.035],.111,steel);
  }
  function plaque(title,subtitle,x,y,z,yaw) {
    const map = canvasTexture(768,212,(ctx,w,h)=>{
      ctx.fillStyle="#34463e";ctx.fillRect(0,0,w,h);
      ctx.strokeStyle="#c3c2a8";ctx.lineWidth=7;ctx.strokeRect(8,8,w-16,h-16);
      ctx.fillStyle="#e0dbbd";ctx.font="bold 79px system-ui";ctx.fillText(title,32,101,w-64);
      ctx.font="43px monospace";ctx.fillText(subtitle,34,166,w-68);
    });
    surface(new T.MeshStandardMaterial({map,roughness:0.77}),1.52,.42,x,y,z,yaw);
  }
  const [west,east]=doors.map(([a,b])=>(a+b)/2);
  for (const x of [west,east]) plaque("COOLING PUMPS","CIRCULATION PLANT",x,3.00,front-0.116,Math.PI);
  plaque("WORKSHOP","MAINTENANCE ACCESS",west,3.00,front+0.116,0);
  plaque("POWER ROOM","STANDBY GENERATOR",east,3.00,front+0.116,0);
  const lampX=26.75, lampZ=9.27;
  box(lampX,3.49,lampZ,1.75,0.14,0.39,steel);
  const glass = new T.MeshStandardMaterial({color:0xb6b7aa,emissive:0xffe2bc,emissiveIntensity:2.8,roughness:0.52});
  const bulb = new T.Mesh(new T.BoxGeometry(1.54,0.075,0.25),glass);
  bulb.position.set(lampX,3.39,lampZ);
  scene.add(bulb);
  const light=new T.PointLight(0xffdfad,27,8,2);
  light.position.set(lampX,3.18,lampZ);
  scene.add(light);
  const id="cooling-pumps";
  ruin.electric.lamp(id,light,null,glass);
  ruin.electric.bulb(id,glass,new T.Box3().setFromObject(bulb),[bulb]);
}

export async function fitPumpRoom({scene, loader3d, load, surface, colliders, clearance}) {
  const [machine, albedo, roughness] = await Promise.all([
    loader3d.loadAsync("assets/pump-room/pump.glb"),
    load("pump-room/seep-wall.webp",true),
    load("pump-room/seep-rough.webp"),
  ]);
  const finish=new T.MeshStandardMaterial({map:albedo,roughnessMap:roughness,roughness:1});
  const wall=surface(finish,4.5,3,midX,1.53,rear-0.117,Math.PI);
  wall.name="Cooling pumps / seepage";
  for (const x of PUMP_ROOM.stations) {
    const unit=machine.scene.clone(true);
    unit.name="Cooling pumps / station";
    unit.position.set(x,pad.height,skidZ);
    scene.add(unit);
    unit.updateWorldMatrix(true,true);
    unit.traverse(mesh=>{
      if (!mesh.isMesh) return;
      mesh.castShadow=mesh.receiveShadow=true;
      mesh.userData.surface="metal";
      colliders.push(mesh);
      clearance.add(mesh);
    });
  }
}
