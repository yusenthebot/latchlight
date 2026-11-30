import * as T from "three/webgpu";
import { seededRandom } from "./seeded-random.js";
import { RISE } from "./solo-layout.js";

// Thin leak on rough concrete. Local lights reflect in the scanned surface.
// The highest preset also resolves the silhouette of the room in the water.
export function leakingFloor(scene, waterMap, normalMap) {
  const { positionWorld, texture, reflector, vec2, vec3, mix, cameraPosition } = T.TSL;
  const xy = positionWorld.xz;
  const reflection = reflector({resolutionScale:.24, bounces:false, samples:0});
  const ripple = texture(normalMap, xy.mul(.86)).rg.sub(.5);
  reflection.uvNode = reflection.uvNode.add(ripple.mul(.010));
  const edge = texture(waterMap, xy.mul(vec2(.23,.30))).r;
  const pool = (x,z,w,d) => xy.sub(vec2(x,z)).div(vec2(w,d)).length().oneMinus();
  const reach = pool(-1.83,-.74,2.47,1.20)
    .max(pool(-1.98,1.24,1.57,2.04))
    .max(pool(-1.19,3.67,.84,1.51));
  const wet = reach.add(edge.sub(.55).mul(.95)).smoothstep(.05,.31);
  const view = cameraPosition.sub(positionWorld).normalize();
  const grazing = view.y.abs().oneMinus().pow(2.4);
  const sheen = new T.MeshStandardNodeMaterial({color:0x181f21,transparent:true,depthWrite:false,normalMap});
  sheen.normalScale.set(.16,.16);
  sheen.roughnessNode = edge.mul(.19).add(.16);
  sheen.opacityNode = wet.mul(grazing.mul(.36).add(.42));
  const mirror = new T.MeshBasicNodeMaterial({transparent:true,depthWrite:false});
  mirror.colorNode = mix(vec3(.012,.017,.019), reflection.rgb, grazing.mul(.65).add(.19));
  mirror.opacityNode = sheen.opacityNode;
  // Keep the complete alpha footprint away from the geometry boundary.
  const sheet = new T.Mesh(new T.PlaneGeometry(7.45,9.35),sheen);
  sheet.receiveShadow=true;
  sheet.name = "Quarters · water below return pipe";
  sheet.rotation.x = -Math.PI/2;
  sheet.position.set(-1.80,.004,1.68);
  sheet.renderOrder = -2;
  sheet.add(reflection.target);
  scene.add(sheet);
  return { sheet, setPlanarReflection(enabled){ sheet.material=enabled?mirror:sheen; } };
}

// Perimeter accumulations share one indexed mesh and never alter navigation.
// Larger flakes curl above their broken edges, exposing a darker underside.
export function plasterFlakes(scene, map, normalMap) {
  const rand=seededRandom(611841), xyz=[], uv=[], colors=[], indices=[];
  function flake(x,y,z,r,angle) {
    const start=xyz.length/3, corners=4+Math.floor(rand()*3);
    const thickness=.002+rand()*.008, tint=.64+rand()*.34, elong=.45+rand()*.65;
    const top=y+thickness, curl=r*(.035+rand()*.095);
    function vertex(px,py,pz,c) {
      xyz.push(px,py,pz); uv.push(px*2.4,pz*2.4);
      colors.push(c,c*.98,c*.92);
    }
    vertex(x,top+curl*.25,z,tint);
    for(let i=0;i<corners;i++) {
      const phi=(i+rand()*.38)*Math.PI*2/corners, span=r*(.58+.42*rand());
      const sx=Math.cos(phi)*span, sz=Math.sin(phi)*span*elong;
      const px=x+sx*Math.cos(angle)-sz*Math.sin(angle), pz=z+sx*Math.sin(angle)+sz*Math.cos(angle);
      vertex(px,top+curl*Math.max(0,Math.cos(phi)),pz,tint);
      vertex(px,y,pz,tint*.45);
    }
    for(let i=0;i<corners;i++) {
      const a=start+1+2*i, b=start+1+2*((i+1)%corners);
      indices.push(start,b,a, a,b,b+1, a,b+1,a+1);
    }
  }
  const clusters = [
    [-2.1,0,-1.39,3.3,.54,80], [-.48,0,3.53,1.28,.45,42],
    [2.89,0,2.9,.34,1.60,39], [4.28,RISE,-3.54,2.03,.54,55],
    [-1.26,RISE,3.30,1.18,.43,36], [-4.71,RISE,.25,.53,1.51,32],
  ];
  for(const [x,y,z,w,d,count] of clusters) for(let j=0;j<count;j++) {
    const xx=x+(rand()-.5)*w, zz=z+(rand()-.5)*d;
    flake(xx,y+.003,zz,.009+.106*rand()**2.1,rand()*Math.PI*2);
  }
  const g=new T.BufferGeometry();
  g.setAttribute("position",new T.Float32BufferAttribute(xyz,3));
  g.setAttribute("uv",new T.Float32BufferAttribute(uv,2));
  g.setAttribute("color",new T.Float32BufferAttribute(colors,3));
  g.setIndex(indices); g.computeVertexNormals();
  const mat=new T.MeshStandardMaterial({map,normalMap,normalScale:new T.Vector2(.34,.34),roughness:.88,vertexColors:true});
  const mesh=new T.Mesh(g,mat);
  mesh.name="Quarters · loose plaster"; mesh.receiveShadow=true;
  scene.add(mesh);
}

// The pipework sits against the fire partition, where a leak has stripped
// paint and wet the slab. Upper landing has an older, shorter section.
export function heatingPipework({box,rod,piece},materials) {
  const {pipe,brass,iron} = materials;
  function heater(x,y,z,n) {
    const span=n*.080;
    for(const level of [.27,.76]) {
      rod([x-span*.5-.075,y+level,z],[x+span*.5+.060,y+level,z],.038,pipe,true);
    }
    for(let i=0;i<n;i++) {
      const px=x+(i-(n-1)*.5)*.080;
      box(px,y+.514,z,.047,.520,.094,pipe,{surface:"metal"});
      box(px,y+.514,z+.044,.027,.458,.051,pipe,{surface:"metal"});
    }
    const end=x+span*.5+.11;
    rod([end,y+.26,z],[end,y+.12,z],.023,brass,true);
    rod([end,y+.12,z],[end+.72,y+.12,z],.024,pipe,true);
    rod([end+.72,y+.12,z],[end+.72,y+.12,z-.19],.025,iron,true);
    rod([end,y+.76,z],[end,y+.82,z],.014,brass,true);
    piece(new T.TorusGeometry(.050,.008,6,14),iron,end,y+.827,z,{rx:Math.PI/2,collide:true,surface:"metal"});
  }
  heater(-2.58,0,-1.44,17);
  heater(-3.72,RISE,-3.095,12);
  for(const [x,r] of [[-3.47,.029],[-3.34,.021]]) {
    const z=-1.43, high=2.74, end=3.74;
    rod([x,.15,z],[x,high,z],r,pipe,true);
    rod([x,high,z],[x,high,end],r,pipe,true);
    for(const h of [.48,1.52,2.42])
      rod([x,h-.018,z],[x,h+.018,z],r+.008,iron,true);
    for(const at of [-.85,1.22,3.32]) {
      rod([x,high,at-.023],[x,high,at+.023],r+.008,iron);
      rod([x,high+.022,at],[x,2.90,at],.0065,iron);
    }
  }
}
