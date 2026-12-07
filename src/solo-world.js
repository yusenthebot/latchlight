import * as T from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import * as house from "./solo-layout.js";
import { nearWallIndex } from "./near-wall.js";
import { createWreckage } from "./wreckage.js";
import { workshopEnvironment } from "./lighting.js";
import { seededRandom } from "./seeded-random.js";
import { cacheFixtureCone, quartersFixtures, quartersLight, windows } from "./quarters-light.js";
import { quartersAmbient } from "./quarters-bounce.js";
import { eveningYard } from "./quarters-yard-light.js";
import { heatingPipework, leakingFloor, plasterFlakes } from "./quarters-surfaces.js";

import { drapedCloth, dressFireDoor, loadQuartersFurnishings, mountFurnishing, sleptPillow } from "./quarters-furnishings.js";
import { dutyBoard, handoverSlip, timeCards } from "./quarters-paper.js";

function paint(width, height, draw) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d"), width, height);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

// Re-cut individual boards from the existing wooden-crate photogrammetry atlas.
// Stagger their joints and preserve scratches and knots from the original scan.
function boardMap(image, albedo) {
  const map=paint(1024,1024,(c,w,h)=>{
    const pick=seededRandom(66532), strips=[.022,.128,.368,.482,.61];
    const count=12, pitch=w/count;
    for(let i=0;i<count;i++) {
      const joint=Math.floor((.22+pick()*.56)*h);
      for(const [a,b] of [[0,joint],[joint,h]]) {
        const sx=strips[Math.floor(pick()*strips.length)], sy=.664+pick()*.025;
        c.drawImage(image,sx*image.width,sy*image.height,.053*image.width,.272*image.height,
          i*pitch,a,pitch+1,b-a+1);
        if(albedo) {
          c.fillStyle="rgba(133,129,111,"+(.12+pick()*.13)+")";
          c.fillRect(i*pitch,a,pitch,b-a);
        } else pick();
      }
      if(albedo) {
        c.fillStyle="#201c16a8";
        c.fillRect(i*pitch,0,1.4,h);
        c.fillRect(i*pitch,joint,pitch,1.5);
      }
    }
  });
  map.wrapS=map.wrapT=T.RepeatWrapping;
  if(!albedo) map.colorSpace=T.NoColorSpace;
  return map;
}

function label(title, subtitle, bg = "#2a403d", ink = "#e3ddc6") {
  return new T.MeshStandardMaterial({
    map: paint(768, 192, (c,w,h) => {
      c.fillStyle = bg;
      c.fillRect(0,0,w,h);
      c.strokeStyle = ink;
      c.lineWidth = 3;
      c.strokeRect(9,9,w-18,h-18);
      c.fillStyle = ink;
      c.font = "bold 65px Arial, sans-serif";
      c.fillText(title, 35, 90, w-70);
      c.fillRect(36,103,w-72,2);
      c.font = "bold 32px Arial, sans-serif";
      c.fillText(subtitle, 36, 151, w-72);
      for (const x of [19,w-19]) for (const y of [19,h-19]) {
        c.fillStyle="#a49a82"; c.beginPath(); c.arc(x,y,3.7,0,Math.PI*2); c.fill();
        c.strokeStyle="#554d3e"; c.lineWidth=1.5; c.beginPath(); c.moveTo(x-2,y+1); c.lineTo(x+2,y-1); c.stroke();
      }
      const r = seededRandom(381);
      for(let i=0;i<2400;i++) {
        c.fillStyle = i%2 ? "#b2a68c4a" : "#221a133a";
        c.fillRect(r()*w, r()*h, 1+r()*4, 1);
      }
    }),
    metalness: .18, roughness: .77,
  });
}

export async function buildSoloWorld(scene) {
  const colliders = [], clearance = nearWallIndex(), batches = new Map();
  const lowerFurnishings=new T.Group(), bedroomFurnishings=new T.Group();
  scene.add(lowerFurnishings,bedroomFurnishings);
  const loader = new T.TextureLoader();
  const gltf = new GLTFLoader();
  async function texture(path, color = false) {
    const tex = await loader.loadAsync("assets/" + path);
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.anisotropy = 6;
    if (color) tex.colorSpace = T.SRGBColorSpace;
    return tex;
  }
  const [furnishingModels, wallColor, wallNormal, linenColor, linenNormal, linenRough, limeImage, limeNormal, worn, floorNormal, metal, metalNormal, yard, environment, debris, debrisNormal, dampMap, roughFloor, roughWall, tileColor, tileNormal, tileRough] =
    await Promise.all([
      loadQuartersFurnishings(gltf),
      texture("quarters-furnishings/wall-color.webp",true), texture("quarters-furnishings/wall-normal.webp"),
      texture("quarters-furnishings/linen-color.webp",true),texture("quarters-furnishings/linen-normal.webp"),texture("quarters-furnishings/linen-rough.webp"),
      new T.ImageLoader().loadAsync("assets/ceiling-color.jpg"), texture("plastered_wall_03-normal.jpg"),
      texture("floor-color.jpg", true), texture("concrete_floor_worn_02-normal.jpg"),
      texture("rusty_metal_02-color.jpg", true), texture("rusty_metal_02-normal.jpg"),
      new T.ImageLoader().loadAsync("assets/courtyard.jpg"), workshopEnvironment(),
      texture("fx/plaster-color.jpg",true), texture("fx/plaster-normal.jpg"),
      texture("wetness.jpg"), texture("concrete_floor_worn_02-rough.jpg"), texture("quarters-furnishings/wall-rough.webp"),
      texture("quarters-tile/tile-color.webp",true),texture("quarters-tile/tile-normal.webp"),texture("quarters-tile/tile-rough.webp"),
    ]);
  // A shard may start at head height downstairs, directly under an occupied room.
  // Pick the highest actual floor below the shard, independent of the actor floor state.
  const stair = house.STAIRS;
  function supportBelow(x, z, y) {
    if (x >= stair.minX && x <= stair.maxX && z >= stair.far && z <= stair.near) {
      const index = Math.min(stair.steps, 1 + Math.floor((stair.near-z)*stair.steps/(stair.near-stair.far)));
      const tread = index*stair.rise/stair.steps;
      return tread <= y+.035 ? tread : 0;
    }
    return y >= house.RISE-.045 ? house.RISE : 0;
  }
  const [timberColor,timberRelief]=await Promise.all(["diff","nor_gl"].map(tag=>
    new T.ImageLoader().loadAsync("assets/props/wooden_crate_01/textures/wooden_crate_01_"+tag+"_1k.jpg")));
  const ruin = createWreckage(scene, supportBelow);
  ruin.plaster = {map:debris, normalMap:debrisNormal};
  scene.background = new T.Color(0x151e2b);
  scene.environment = environment;
  scene.environmentIntensity = .14;
  scene.fog = new T.FogExp2(0x1a2027,.021);
  const standard = (color, opts = {}) => new T.MeshStandardMaterial({ color, roughness:.87, ...opts });
  const ceramic = standard(0xc8c9bb,{roughness:.34});
  const iron = standard(0x474a42,{map: metal,normalMap:metalNormal,metalness:.48});
  const brass = standard(0x998866,{metalness:.65,roughness:.42});
  const rubber = standard(0x222826);
  const boardColor = boardMap(timberColor,true), boardNormal = boardMap(timberRelief,false);
  const wood = standard(0xb8a38d,{map:boardColor,normalMap:boardNormal,normalScale:new T.Vector2(.43,.43),roughness:.73});
  const floor = standard(0xc3c4b9,{map:worn,normalMap:floorNormal,roughnessMap:roughFloor,roughness:.94});
  const tile=standard(0xe6e4da,{map:tileColor,normalMap:tileNormal,normalScale:new T.Vector2(.76,.76),roughnessMap:tileRough,roughness:.91});
  const timber = standard(0xbfc1bb,{map:boardColor,normalMap:boardNormal,normalScale:new T.Vector2(.36,.36),roughness:.76});
  const lime=paint(1024,512,(c,w,h)=>{
    c.fillStyle="#b8b6ab";c.fillRect(0,0,w,h);
    c.globalAlpha=.46;c.drawImage(limeImage,0,0,w,h);
  });
  lime.wrapS=lime.wrapT=T.MirroredRepeatWrapping;
  const ceiling = new T.MeshStandardNodeMaterial({color:0xd1d1cb,map:lime,normalMap:limeNormal,normalScale:new T.Vector2(.23,.23),roughness:.97});
  // Indirect diffuse from the lit room reaches the underside of its slab.
  // Driving this from the live bulbs also lets the plaster fall dark on a trip.
  const {positionWorld,normalWorld,vec2,vec3,uniform}=T.TSL;
  const bounceLevels=quartersFixtures.map(()=>uniform(1));
  let bounced=vec3(0);
  for(const [i,{x,ground,z,color,aim}] of quartersFixtures.entries()) {
    const roof=ground===0?house.RISE-.2:house.RISE*2;
    const spread=positionWorld.xz.sub(vec2(x*.68+aim[0]*.32,z*.68+aim[2]*.32));
    const limit=positionWorld.y.sub(roof).abs().smoothstep(.1,.45).oneMinus();
    const energy=bounceLevels[i].mul(.049).mul(limit).div(spread.dot(spread).mul(.76).add(1));
    bounced=bounced.add(vec3(new T.Color(color)).mul(energy));
  }
  ceiling.emissiveNode=T.TSL.texture(lime).rgb.mul(bounced).mul(normalWorld.y.negate().max(0));
  const enamel = {map:worn,normalMap:floorNormal,normalScale:new T.Vector2(.09,.09),roughness:.61,metalness:.16};
  const basePaint = standard(0xabafa4,enamel);
  const doorPaint = standard(0x82928b,{map:metal,normalMap:metalNormal,normalScale:new T.Vector2(.14,.14),roughness:.69,metalness:.24});
  const wallPaint=standard(0xeae8e1,{map:wallColor,normalMap:wallNormal,normalScale:new T.Vector2(.68,.68),roughnessMap:roughWall,roughness:.98});
  const textile={map:linenColor,normalMap:linenNormal,normalScale:new T.Vector2(.78,.78),roughnessMap:linenRough,roughness:1};
  const ticking=standard(0xc8bda3,textile), wool=standard(0x838880,{...textile,side:T.DoubleSide,vertexColors:true});
  const cushion=standard(0x987a65,textile);
  const seal = standard(0x59463c);
  const vector = new T.Vector3(), rotation = new T.Euler(), matrix = new T.Matrix4(), quat = new T.Quaternion();
  const scale = new T.Vector3(1,1,1);

  function piece(geo, mat, x,y,z, options = {}) {
    const {rx=0,ry=0,rz=0, tile=1.75, collide=true, surface="stone"} = options;
    matrix.compose(vector.set(x,y,z), quat.setFromEuler(rotation.set(rx,ry,rz)),scale);
    geo.applyMatrix4(matrix);
    if(tile) {
      const n=geo.attributes.normal, p=geo.attributes.position, uv=geo.attributes.uv;
      for(let i=0;i<p.count;i++) {
        const dx=Math.abs(n.getX(i)), dy=Math.abs(n.getY(i)), dz=Math.abs(n.getZ(i));
        const horiz=dy>=dx && dy>=dz;
        const along=horiz || dz>=dx ? p.getX(i):p.getZ(i);
        if(mat===wallPaint) uv.setXY(i,along/3.8+(dx>dz?.33:.05)+(y>3?.62:0),(horiz?p.getZ(i):p.getY(i))/house.RISE);
        else uv.setXY(i,along/tile, (horiz ? p.getZ(i):p.getY(i))/tile);
      }
    }
    const key=[mat.uuid,collide,surface,y<house.RISE?"down":"up"].join("/");
    if(!batches.has(key)) batches.set(key,{geos:[],mat,collide,surface,upper:y>=house.RISE});
    batches.get(key).geos.push(geo);
  }
  const box=(x,y,z,w,h,d,mat,options) =>
    piece(new T.BoxGeometry(w,h,d),mat,x,y,z,options);
  function soft(x,y,z,w,h,d,mat,rot=0) {
    const geo = new RoundedBoxGeometry(w,h,d,2,Math.min(w,h,d)*.24);
    // RoundedBoxGeometry is non-indexed. Index it for the shared material batch.
    geo.setIndex(Array.from({length:geo.attributes.position.count},(_,i)=>i));
    piece(geo,mat,x,y,z,{ry:rot,tile:.35,surface:"wood"});
  }
  function rod(a,b,r,mat,collide=false) {
    const d=new T.Vector3().fromArray(b).sub(new T.Vector3().fromArray(a));
    const e=new T.Euler().setFromQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),d.clone().normalize()));
    piece(new T.CylinderGeometry(r,r,d.length(),10),mat,(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2,
      {rx:e.x,ry:e.y,rz:e.z,collide,surface:"metal"});
  }
  function placard(x,y,z,w,h,angle,material) {
    piece(new T.PlaneGeometry(w,h),material,x,y,z,{ry:angle,tile:0,collide:false});
  }

  const glazingDirt=paint(384,384,(c,w,h)=>{
    c.fillStyle="#b7c5c5"; c.fillRect(0,0,w,h);
    const r=seededRandom(729);
    for(let i=0;i<150;i++) {
      const x=r()*w,y=r()*h, length=5+r()**3*95;
      c.strokeStyle=i%4?"#66736b1f":"#e1e9df4a"; c.lineWidth=.4+r()*1.1;
      c.beginPath(); c.moveTo(x,y); c.bezierCurveTo(x-1,y+length*.4,x+1,y+length*.7,x-.6,y+length); c.stroke();
    }
    const g=c.createRadialGradient(w*.5,h*.5,w*.38,w*.5,h*.5,w*.69);
    g.addColorStop(0,"#514b3800"); g.addColorStop(1,"#423f3195");
    c.fillStyle=g; c.fillRect(0,0,w,h);
  });
  const glass = new T.MeshBasicMaterial({map:glazingDirt,color:0x8c9c9e,transparent:true,opacity:.10,depthWrite:false,side:T.DoubleSide});
  const outside=eveningYard(yard);
  // A real opening through the envelope gives the bars and furniture directional shadows.
  function aperture(wall, openingRect) {
    const {x,y,z,d,w,h}=wall, ground=y-h/2;
    const {width}=openingRect, sill=openingRect.bottom-ground, head=openingRect.top-ground;
    const inward=x<0?1:-1;
    const side=(d-width)/2;
    for(const sign of [-1,1]) wallSegment(x,y,z+sign*(width+side)/2,w,h,side);
    wallSegment(x,ground+sill/2,z,w,sill,width);
    wallSegment(x,ground+(h+head)/2,z,w,h-head,width);
    const inside=x+inward*(w/2+.035), opening=head-sill;
    box(inside,ground+sill-.025,z,.31,.09,width+.16,ceramic);
    for(const end of [-1,1]) box(inside,ground+(head+sill)/2,z+end*width/2,.095,opening,.08,iron);
    for(const l of [sill,(sill+head)/2,head]) box(inside,ground+l,z,.085,.055,width,iron);
    for(const sign of [-1,1]) {
      const wz=z+width*sign/4;
      for(const v of [sill+opening*.25,sill+opening*.75]) {
        const cracked=Math.abs(ground-house.RISE)<.001 && z===-5 && sign===1 && v>sill+opening*.5;
        ruin.panel(x,ground+v,wz,width/2-.06,opening/2-.065,glass,cracked);
      }
    }
    box(inside,ground+(head+sill)/2,z,.09,opening,.065,iron);
    // The battered upper slats at two windows break the cool sidelight into
    // oblique bands across the common-room floor and the stair treads.
    if((x<0 && z===0 && ground===0) || x>0) {
      const half=width*.5-.09, side=z===0?-1:1;
      for(let i=0;i<5;i++) {
        const y=ground+head-.14-i*(opening*.115);
        box(inside+inward*.072,y,z+side*width*.25,.112,.030,half,doorPaint,
          {rz:inward*(i===3?.67:.39),rx:i===3?.036:0,surface:"metal"});
      }
      for(const k of [-1,1])
        box(inside+inward*.025,ground+head-opening*.30,z+side*width*.25+k*(half*.5-.045),
          .022,opening*.58,.020,iron,{surface:"metal"});
    }
    placard(x-inward*.54,ground+(sill+head)/2,z,width+1.9,opening+1.1,inward*Math.PI/2,outside);
  }
  function wallSegment(x,y,z,w,h,d) {
    const bottom=y-h/2;
    box(x,y,z,w,h,d,wallPaint);
    for(const ground of [0,house.RISE]) if(Math.abs(bottom-ground)<.02 || (ground>bottom && ground+.12<bottom+h)) {
      box(x,ground+.057,z,w+.018,.114,d+.018,doorPaint,{surface:"metal"});
      box(x,ground+.114,z,w+.02,.013,d+.02,basePaint,{surface:"metal"});
    }
  }
  for(const wall of house.WALLS) {
    if(wall.id==="facade-west") {
      for(const w of windows.filter(w=>w.x<0))
        aperture({...wall,y:w.bottom-.92+house.RISE/2,z:w.z,d:5,h:house.RISE}, w);
    } else if(wall.id==="facade-east") {
      const w=windows.find(w=>w.x>0);
      // Centre a four-metre wall section on the opening and retain the rest
      // of the original envelope on both sides of the stair.
      aperture({...wall,z:w.z,d:4},w);
      for(const [a,b] of [[-7.5,w.z-2],[w.z+2,7.5]])
        wallSegment(wall.x,wall.y,(a+b)/2,wall.w,wall.h,b-a);
    } else wallSegment(wall.x,wall.y,wall.z,wall.w,wall.h,wall.d);
  }
  for(const slab of house.FLOORS) {
    box(slab.x,slab.y,slab.z,slab.w,slab.h,slab.d,slab.y>0 ? ceiling : tile,{tile:slab.y>0?4.8:2.0});
    if(slab.kind==="floor" && slab.y>0)
      piece(new T.PlaneGeometry(slab.w,slab.d),timber,slab.x,slab.y+slab.h/2+.002,slab.z,
        {rx:-Math.PI/2,tile:2.35,surface:"wood"});
  }
  const st=house.STAIRS, stepDepth=(st.near-st.far)/st.steps;
  for(let i=0;i<st.steps;i++) {
    const top=st.rise*(i+1)/st.steps;
    const z=st.near-(i+.5)*stepDepth;
    box((st.minX+st.maxX)/2,top/2,z,st.maxX-st.minX,top,stepDepth+.004,floor);
    box((st.minX+st.maxX)/2,top-.015,z+stepDepth*.48,st.maxX-st.minX-.03,.034,.044,iron);
  }
  rod([st.maxX-.1,.87,st.near],[st.maxX-.1,st.rise+.87,st.far],.036,wood);
  for(let i=1;i<st.steps;i+=4) {
    const z=st.near-i*stepDepth, y=i*st.rise/st.steps+.8;
    rod([st.maxX-.11,y,z],[st.maxX+.01,y-.1,z],.018,iron);
  }
  const W=house.HURDLE;
  const pipePaint=standard(0x808376,{map:metal,normalMap:metalNormal,roughness:.73,metalness:.24});
  heatingPipework({box,rod,piece},{pipe:pipePaint,brass,iron});
  const water = leakingFloor(scene,dampMap,floorNormal);
  plasterFlakes(scene,debris,debrisNormal);
  // The scanned parcel bench has a broken back and fits the existing jump clearance.
  furnish("parcel-bench",W.x,0,W.z,0,1,"wood");

  function solid(mesh) {
    colliders.push(mesh);
    clearance.add(mesh);
  }
  function furnish(name, x, y, z, yaw, scale, surface="metal") {
    const parent=name==="steel-cot" ? bedroomFurnishings : name==="switch-cabinet" ? scene : lowerFurnishings;
    return mountFurnishing(furnishingModels,name,parent,x,y,z,yaw,scale,surface,solid);
  }
  const areaSign=label("STAFF QUARTERS", "EAST WING  /  RESIDENTS ONLY");
  const stairSign=label("EAST STAIR", "LEVEL 2  /  DUTY OFFICE");
  const dutySign=label("DUTY OFFICE", "NIGHT DESK  /  RADIO");
  const doorSign=label("FIRE DOOR","KEEP SHUT","#704338");
  placard(-.36,1.82,-1.522,1.12,.28,0,areaSign);
  placard(.32,1.89,3.878,.88,.22,0,label("NIGHT ENTRANCE","STAFF ACCESS AFTER 8 PM"));
  placard(2.30,.63+house.RISE,3.128,.96,.24,0,dutySign);
  placard(-2.66,1.66+house.RISE,2.972,1.03,.255,Math.PI,dutySign);
  placard(4.29,1.74,7.421,1.22,.305,Math.PI,stairSign);
  // The clock and residents' stamped cards make the threshold a former time station.
  furnish("call-clock",-.02,1.13,3.973,0,1.0);
  furnish("work-boots",.83,.004,4.25,-.17,1.04,"wood");
  box(.59,1.315,3.90,.36,.42,.047,wood,{surface:"wood"});
  placard(.59,1.316,3.927,.33,.391,0,standard(0xffffff,{map:paint(256,320,timeCards)}));
  for(let row=0;row<3;row++) {
    box(.59,1.143+row*.13,3.939,.345,.037,.035,iron,{surface:"metal"});
    box(.59,1.159+row*.13,3.958,.35,.009,.012,brass,{collide:false});
  }
  rod([-.021,1.129,3.904],[-.021,.951,3.904],.009,iron);
  rod([-.021,.951,3.904],[.267,.951,3.904],.009,iron);
  furnish("folding-wheelchair",-1.92,.004,.69,.19,.92);
  furnish("service-cart",-4.97,.004,-.50,Math.PI*.5,.994);
  // The lower tray still carries folded work linen; the removable case sits on the upper tray.
  piece(drapedCloth(.44,.45,.065,.7),wool,-4.91,.228,-.67,{tile:0,ry:.14,surface:"wood"});
  furnish("switch-cabinet",5.29,.66,3.93,-Math.PI/2,.66);
  for(const dz of [-.113,.095])rod([5.408,1.39,3.93+dz],[5.408,2.86,3.93+dz],.010,iron);
  // Small mail, uneven beds, two-tone enamel and washware establish occupancy at body scale.
  const optics = standard(0x23332e,{roughness:.3,metalness:.24});
  const objectOptions={surface:"wood"};
  function mug(x,y,z) {
    piece(new T.CylinderGeometry(.043,.038,.093,16,1,true),ceramic,x,y+.049,z,{surface:"stone"});
    piece(new T.CircleGeometry(.039,16),seal,x,y+.089,z,{rx:-Math.PI/2,collide:false});
    piece(new T.TorusGeometry(.032,.008,6,12),ceramic,x+.048,y+.053,z,{collide:false});
  }
  function cabinet(f) {
    const {x,y,z,w,h,d}=f, base=y-h/2;
    const wide = w>=d, dir=wide ? (z>0?-1:1) : (x>0?-1:1);
    const face=(wide?z:x)+dir*((wide?d:w)/2+.008);
    const span=wide?w:d;
    box(x,y,z,w,h,d,doorPaint,{surface:"metal"});
    const n=Math.max(1,Math.round(span/.47)), tier=f.id==="post-cabinet"?4:1;
    for(let j=0;j<tier;j++) for(let i=0;i<n;i++) {
      const folio=(i+.5)*span/n-span/2;
      const cy=base+.085+(h-.13)*(j+.5)/tier;
      const fx=wide?x+folio:face, fz=wide?face:z+folio;
      box(fx,cy,fz,wide?span/n-.021:.023,(h-.13)/tier-.018,wide?.023:span/n-.021,
        j%2 ? basePaint:doorPaint,{surface:"metal"});
      const pos=wide?[fx,cy,face+dir*.021]:[face+dir*.021,cy,fz];
      box(...pos,wide?.1:.028,.023,wide?.028:.1,brass,{surface:"metal"});
      if(tier===1) for(let k=0;k<4;k++) {
        box(wide?fx:pos[0],base+h-.15-.027*k,wide?pos[2]:fz,wide?.21:.012,.008,wide?.012:.21,rubber,{collide:false});
      }
    }
  }
  for(const f of house.FURNITURE) {
    const {x,y,z,w,h,d,kind}=f, base=y-h/2, top=base+h;
    if(kind==="cabinet") {cabinet(f); continue;}
    if(kind==="bed") {
      const cotScale=Math.min((w-.04)/.905,(d-.025)/2.002);
      furnish("steel-cot",x,base+.004,z,0,cotScale);
      const deck=base+.406*cotScale, mattressWidth=Math.min(w-.07,.88*cotScale);
      const mattressLength=Math.min(d-.10,1.91*cotScale);
      soft(x,deck+.095,z,mattressWidth,.182,mattressLength,ticking);
      piece(sleptPillow(mattressWidth*.83,d*.205,.145,z),ticking,x-.037,deck+.212,z-d*.307,
        {tile:0,ry:-.045,surface:"wood"});
      piece(drapedCloth(mattressWidth,mattressLength*.64,.20,Math.abs(z)*2),wool,x,deck+.192,z+d*.095,
        {tile:0,ry:.008,surface:"wood"});
      continue;
    }
    if(kind==="sofa") {
      if(f.id==="common-sofa") continue; // Two scanned chairs fill this footprint.
      const dir=z>3?-1:1;
      box(x,base+.22,z,w-.12,.25,d-.10,wood,objectOptions);
      soft(x,base+.51,z-dir*d*.33,w-.15,h-.28,.20,cushion);
      for(const side of [-1,1]) {
        soft(x+side*w*.214,base+.44,z+dir*.055,w*.415,.18,d*.72,cushion);
        soft(x+side*(w*.5-.065),base+.49,z,.14,h*.60,d*.93,cushion);
      }
      continue;
    }
    if(kind==="counter") {
      if(f.id==="common-counter") continue;
      box(x,y-.025,z,w-.05,h-.06,d-.05,doorPaint,{surface:"metal"});
      box(x,top-.03,z,w,.06,d,ceramic);
      const alongZ = d>w, face=alongZ?Math.sign(-x):1;
      for(const side of [-1,1]) {
        const px=x+(alongZ?face*w*.505:side*w*.25), pz=z+(alongZ?side*d*.25:d*.505);
        box(px,y,pz,alongZ?.024:w*.46,h*.75,alongZ?d*.46:.024,basePaint,{surface:"metal"});
        box(px+(alongZ?face*.03:0),top-.21,pz+(alongZ?0:.03),alongZ?.044:.19,.024,alongZ?.17:.044,brass,{surface:"metal"});
      }
      box(x,top+.021,z,w*.53,.036,d*.42,iron);
      box(x,top+.043,z,w*.44,.025,d*.33,rubber);
      rod([x-w*.33,top,z],[x-w*.33,top+.30,z],.017,brass);
      rod([x-w*.33,top+.30,z],[x-w*.12,top+.30,z],.017,brass);
      continue;
    }
    box(x,top-.043,z,w,.085,d,wood,objectOptions);
    for(const side of [-1,1]) for(const end of [-1,1])
      box(x+side*(w/2-.047),base+h*.46,z+end*(d/2-.047),.056,h*.92,.056,iron,{surface:"metal"});
    mug(x+w*.23,top,z-d*.32);
  }
  // A grounded shortwave console on the duty desk; no free-standing marker sprite.
  const radio=house.RADIO, ry=radio.y+.83;
  box(radio.x-.12,ry+.15,radio.z,.30,.30,.53,iron,{surface:"metal"});
  box(radio.x+.035,ry+.14,radio.z,.021,.245,.46,optics,{surface:"metal"});
  const radioDial = standard(0xa4ab7c,{emissive:0x8b9765,emissiveIntensity:.8});
  box(radio.x+.05,ry+.19,radio.z-.03,.014,.06,.29,radioDial,{surface:"metal"});
  placard(radio.x+.048,ry+.245,radio.z,.30,.050,Math.PI/2,label("DUTY RADIO","DISPATCH LINE","#43483c"));
  for(let k=0;k<7;k++) box(radio.x+.05,ry+.071+k*.012,radio.z-.07,.012,.005,.23,rubber,{collide:false});
  for(const offset of [-.10,.10])
    piece(new T.CylinderGeometry(.028,.029,.03,16),brass,radio.x+.065,ry+.083,radio.z+.08+offset*.4,{rz:Math.PI/2,surface:"metal"});
  rod([radio.x-.21,ry+.3,radio.z+.2],[radio.x-.29,ry+.84,radio.z+.13],.007,brass);
  placard(-5.418,ry+.69,6.97,.69,.18,Math.PI/2,dutySign);
  const medkit={x:-4.78,y:0,z:-.45}, tin=new T.Group();
  tin.position.set(-4.946,.904,-.51);
  tin.rotation.y=.14;
  function childBox(group,mat,x,y,z,w,h,d) {
    const mesh=new T.Mesh(new T.BoxGeometry(w,h,d),mat);
    mesh.position.set(x,y,z);
    mesh.castShadow=mesh.receiveShadow=true;
    group.add(mesh);
    return mesh;
  }
  mountFurnishing(furnishingModels,"first-aid-case",tin,0,0,0,Math.PI/2,.94,"metal");
  lowerFurnishings.add(tin);

  const door=house.DOOR;
  const leaf=new T.Group();
  leaf.position.set(door.x+door.w/2,0,door.z);
  const doorMesh=childBox(leaf,doorPaint,-door.w/2,door.h/2,0,door.w-.025,door.h-.026,door.d);
  doorMesh.userData.surface="metal";
  for(const sign of [-1,1]) {
    childBox(leaf,iron,-door.w/2,.19,sign*(door.d/2+.003),door.w-.08,.30,.014);
    if(sign<0) {
      childBox(leaf,brass,-door.w+.095,1.06,sign*(door.d/2+.022),.072,.22,.035);
      childBox(leaf,iron,-door.w+.16,1.09,sign*(door.d/2+.053),.20,.03,.048);
    }
    const signMesh=new T.Mesh(new T.PlaneGeometry(.88,.22),doorSign);
    signMesh.position.set(-door.w/2,1.68,sign*(door.d/2+.011));
    signMesh.rotation.y=sign>0?0:Math.PI;
    leaf.add(signMesh);
  }
  dressFireDoor(leaf,door,brass,iron,rubber);
  scene.add(leaf);
  leaf.traverse(mesh=>{if(mesh.isMesh) mesh.layers.enable(1);});
  colliders.push(doorMesh);
  for(const side of [-1,1]) box(door.x+side*door.w/2,door.h/2,door.z,.044,door.h,.18,iron,{surface:"metal"});
  box(door.x,door.h-.005,door.z,door.w+.04,.058,.18,iron,{surface:"metal"});

  const presence=paint(768,512,dutyBoard);
  box(-2.62,1.68,3.893,1.14,.72,.041,wood,objectOptions);
  placard(-2.62,1.68,3.918,1.09,.67,0,standard(0xffffff,{map:presence}));
  // Discarded slips and sooty traffic marks collect at the foot of thresholds.
  const slips=seededRandom(22361);
  const dutySlip=standard(0xe0d6be,{map:paint(192,256,handoverSlip),roughness:1});
  box(W.x+.18,.371,W.z-.01,.174,.003,.127,dutySlip,{ry:.17,tile:0,collide:false});
  for(const [cx,cz,gy] of [[-1.45,4.4,0],[1.5,-1.36,0],[4.1,-3.95,house.RISE],[-1.65,3.5,house.RISE]]) {
    for(let i=0;i<8;i++) {
      const dx=(slips()-.5)*1.2,dz=(slips()-.5)*.82;
      box(cx+dx,gy+.006+i*.0008,cz+dz,.10+slips()*.12,.002,.075+slips()*.10,
        i%3===0?seal:dutySlip,{ry:slips()*2,tile:0,collide:false});
    }
  }
  const points=[], innerShade=standard(0xd2c9b4,{side:T.BackSide,roughness:.48,emissive:0x302718,emissiveIntensity:.22});
  function pendant({x,ground,z,color,power,aim,angle,penumbra,flutters=false}) {
    const roof = ground===0 ? house.RISE-.2 : ground+house.RISE;
    const pivot=new T.Vector3(x,roof-.31,z);
    const target=new T.Vector3(aim[0],ground+aim[1],aim[2]);
    const axis=target.clone().sub(pivot).normalize();
    const housing=new T.Group();
    housing.position.copy(pivot);
    housing.quaternion.setFromUnitVectors(new T.Vector3(0,-1,0),axis);
    scene.add(housing);
    const id="residence-"+points.length;
    const shadeRadius=.20;
    const shade = new T.Mesh(new T.ConeGeometry(shadeRadius,.15,32,1,true),iron);
    shade.position.y=-.075;
    const inner=new T.Mesh(new T.ConeGeometry(shadeRadius-.006,.146,32,1,true),innerShade);
    inner.position.y=-.078;
    housing.add(shade,inner);
    piece(new T.CylinderGeometry(.075,.063,.042,20),ceramic,x+.025,roof-.018,z+.015,{surface:"metal"});
    piece(new T.SphereGeometry(.037,12,8),brass,x,pivot.y,z,{surface:"metal"});
    const lip=pivot.clone().addScaledVector(axis,.15), rotation=housing.rotation;
    const rim=new T.TorusGeometry(shadeRadius,.006,6,32).rotateX(Math.PI/2);
    piece(rim,iron,lip.x,lip.y,lip.z,{rx:rotation.x,ry:rotation.y,rz:rotation.z,surface:"metal"});
    const glowing=standard(0xaaa391,{emissive:color,emissiveIntensity:2.8,roughness:.35});
    const lens=new T.Mesh(new T.SphereGeometry(.064,12,8),glowing);
    lens.position.y=-.164;
    lens.scale.y=.69;
    housing.add(lens);
    const light=new T.SpotLight(color,power,7.4,angle,penumbra,2);
    light.position.copy(pivot).addScaledVector(axis,.227);
    light.target.position.copy(target);
    cacheFixtureCone(light);
    scene.add(light,light.target);
    const bounds=new T.Box3().setFromObject(housing);
    ruin.electric.lamp(id,light,bounds,glowing,flutters);
    ruin.electric.bulb(id,glowing,bounds,[shade,inner,lens]);
    ruin.electric.addWire([[x+.025,roof-.035,z+.015],[x+.018,roof-.097,z+.012],[x-.008,pivot.y+.058,z+.003],[x,pivot.y,z]],.0115,rubber,true,[id]);
    points.push(light);
  }
  for(const spec of quartersFixtures) pendant(spec);
  points[1].userData.quartersReturn=true;
  // The common-room shade and stair window cast local shadows. The stair
  // source lives outside the shell, so its light passes through the real bars.
  const stairSky=new T.SpotLight(0xadcae7,132,14,.72,.62,2);
  stairSky.position.set(7.65,5.22,-.34);
  stairSky.target.position.set(3.55,1.54,-1.65);
  scene.add(stairSky,stairSky.target);
  const fixedShadows=points.filter(s=>s!==points[1]);
  for(const s of [...points,stairSky]) {
    s.castShadow=true;
    const fixed=fixedShadows.includes(s), size=fixed?384:512;
    // Cached maps see only the shell, props and door. Residents cast into
    // the moving shadows without leaving a frozen outline in another room.
    if(fixed)s.shadow.camera.layers.set(1);
    s.shadow.mapSize.set(size,size);
    s.shadow.camera.near=.12; s.shadow.bias=-.00032; s.shadow.normalBias=.009;
    s.shadow.autoUpdate=false; s.shadow.needsUpdate=true;
  }
  const hemi=quartersAmbient(bounceLevels[1]);
  scene.add(hemi);
  const moon=new T.DirectionalLight(0xb1cce7,2.13);
  moon.position.set(-14,7.7,3.75);moon.target.position.set(0,1.18,-.35);
  moon.castShadow=true; moon.shadow.autoUpdate=false; moon.shadow.needsUpdate=true;
  moon.shadow.camera.layers.set(1);
  Object.assign(moon.shadow.camera,{left:-11,right:11,top:9,bottom:-9,near:.5,far:37});
  moon.shadow.camera.updateProjectionMatrix();
  moon.shadow.mapSize.set(2048,2048);
  moon.shadow.bias=-.00012;
  moon.shadow.normalBias=.012;
  scene.add(moon,moon.target);
  for(const {geos,mat,collide,surface,upper} of batches.values()) {
    const geom=mergeGeometries(geos);
    const mesh=new T.Mesh(geom,mat);
    mesh.castShadow=collide;
    if(collide)mesh.layers.enable(1);
    mesh.receiveShadow=true;
    mesh.userData.surface=surface;
    const parent=upper && (mat===wool || mat===ticking) ? bedroomFurnishings : scene;
    parent.add(mesh);
    if(collide) {colliders.push(mesh);clearance.addArchitecture(mesh,geos);}
    for(const g of geos) g.dispose();
  }
  const props=[
    ["mid_century_lounge_chair",-2.84,.0,.51,.91,.28,.91,.79,-1.02],
    ["fishermans_hat",-.25,.785,1.98,.115,.61],
    ["metal_toolbox",-.28,0,1.94,.25,-.24,.50,.37],
    ["cardboard_box_01",-3.28,1.505,6.96,.26,-.05],
    ["cardboard_box_01",-.95,1.755,-7.02,.28,.02],
    ["old_gas_mask",-4.65,house.RISE+.58,1.28,.235,-.18],
  ];
  const names=[...new Set(props.map(p=>p[0]))];
  const models=await Promise.all(names.map(name=>gltf.loadAsync("assets/props/"+name+"/"+name+".gltf")));
  for(const [name,x,y,z,h,angle,maxW=Infinity,maxD=Infinity,fallen=0] of props) {
    const model=models[names.indexOf(name)].scene.clone(true);
    const bounds=new T.Box3().setFromObject(model), size=bounds.getSize(new T.Vector3()), center=bounds.getCenter(new T.Vector3());
    const k=Math.min(h/size.y,maxW/size.x,maxD/size.z);
    const mount=new T.Group();
    model.scale.setScalar(k); model.position.set(-center.x*k,-bounds.min.y*k,-center.z*k);
    mount.position.set(x,y,z); mount.rotation.y=angle; mount.add(model); scene.add(mount);
    if(fallen) {
      mount.rotation.x=fallen;
      const rest=new T.Box3().setFromObject(mount,true), mid=rest.getCenter(new T.Vector3());
      mount.position.add(new T.Vector3(x-mid.x,y-rest.min.y,z-mid.z));
    }
    mount.updateWorldMatrix(true,true);
    mount.traverse(mesh=>{
      if(!mesh.isMesh) return;
      mesh.castShadow=mesh.receiveShadow=true;
      mesh.layers.enable(1);
      mesh.userData.surface="wood";
      colliders.push(mesh);clearance.add(mesh);
    });
  }
  let open=false, previous=null, lastShadow=-Infinity, lastLeafShadow=Infinity;
  function updateShadows(time,force=false,viewer) {
    const dt=previous==null?0:Math.max(0,Math.min(time-previous,.12));
    previous=time;
    // The west wing is separated by a full slab. Both sets remain visible on
    // the middle flight; the stair cabinet and its window are visible at all heights.
    const showBed=!viewer || viewer.y>1.03, showLower=!viewer || viewer.y<house.RISE-.28;
    if(bedroomFurnishings.visible!==showBed || lowerFurnishings.visible!==showLower) {
      bedroomFurnishings.visible=showBed;
      lowerFurnishings.visible=showLower;
      for(const light of fixedShadows) light.shadow.needsUpdate=true;
      moon.shadow.needsUpdate=true;
    }
    const target=open?-Math.PI*.51:0;
    leaf.rotation.y=force?target:T.MathUtils.damp(leaf.rotation.y,target,7.8,dt);
    leaf.updateWorldMatrix(true,true);
    water.sheet.visible=!viewer || viewer.y<house.RISE-.14;
    for(let i=0;i<points.length;i++) bounceLevels[i].value=points[i].intensity/quartersFixtures[i].power;
    if(force || time-lastShadow>=1/14) {
      if(force || Math.abs(lastLeafShadow-leaf.rotation.y)>.015) {
        for(const s of fixedShadows) s.shadow.needsUpdate=true;
        moon.shadow.needsUpdate=true;
        lastLeafShadow=leaf.rotation.y;
      }
      const low=!viewer || viewer.y<1.3, high=!viewer || viewer.x>2.2 || viewer.y>1.1;
      if(force || low) points[1].shadow.needsUpdate=true;
      if(force || high) stairSky.shadow.needsUpdate=true;
      lastShadow=time;
    }
  }
  function solidSurfaces(ray) {
    const result=clearance.nearby(ray);
    result.push(doorMesh);
    return result;
  }
  return {
    ruin,colliders,medkit,
    takeMedkit(taken){
      if(tin.visible===!taken) return;
      tin.visible=!taken;
      for(const light of fixedShadows) light.shadow.needsUpdate=true;
      moon.shadow.needsUpdate=true;
    },
    setDoor(value){
      open=value;
      if(!value){leaf.rotation.y=0;leaf.updateWorldMatrix(true,true);}
    },
    nearbyWalls(ray){
      const result=solidSurfaces(ray);
      ruin.addSolidPanes(ray,result);
      return result;
    },
    solidSurfaces,
    fillAt(position,yaw,pitch){
      return quartersLight(position,yaw,pitch,points,open);
    },
    updateShadows,
    setPlanarReflection:water.setPlanarReflection,
    setShadowSize(size){
      size=Math.min(size/2,2048);
      if(moon.shadow.mapSize.x===size)return;
      moon.shadow.mapSize.set(size,size);moon.shadow.needsUpdate=true;
    },
  };
}
