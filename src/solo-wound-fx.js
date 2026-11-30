import * as T from "three/webgpu";
import { createBodyStains } from "./solo-body-stain.js";
import { createBloodMarks } from "./solo-blood-marks.js";
import { bodyFilmMap } from "./solo-blood-art.js";
import { createLiquidBursts } from "./solo-liquid-burst.js";

const dropLimit = 192;
const front = new T.Vector3(0, 0, 1);
const vertical = new T.Vector3(0, 1, 0);
const contactOffsets=[[0,0],[0,.075],[0,-.075],[.075,0],[-.075,0],[.072,.072],[-.072,.072],
  [.072,-.072],[-.072,-.072]];

export function woundScale(part, down) {
  const mass = part === "head" ? 1.16 : part === "torso" ? 1 : .69;
  return mass * (down ? 1.15 : 1);
}


export function createSoloWoundFx(scene, world) {
  const clothing = createBodyStains(scene,bodyFilmMap());
  const marks = createBloodMarks(scene);
  const bursts = createLiquidBursts(scene,firstSurface);
  const dropMesh = new T.InstancedMesh(new T.SphereGeometry(1,10,7),
    new T.MeshStandardMaterial({color:0x641c19,roughness:.51}),
    dropLimit);
  const drops = [];
  const probe = new T.Raycaster(), contacts = [], motion = new T.Vector3(), direction = new T.Vector3();
  const shape = new T.Object3D();
  const facing = new T.Vector3(), tangent = new T.Vector3(), sideways = new T.Vector3();
  const start = new T.Vector3(), downRay=new T.Vector3(0,-1,0);
  let nextDrop = 0;
  dropMesh.frustumCulled = false;
  dropMesh.name = "Infected impacts · droplets";
  dropMesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  dropMesh.count = 0;
  scene.add(dropMesh);

  function firstSurface(origin,dir,range) {
    probe.set(origin,dir);probe.near=.003;probe.far=range;contacts.length=0;
    return probe.intersectObjects(world.nearbyWalls?.(probe)??world.colliders,false,contacts)[0];
  }

  function nextParticle() {
    const i=nextDrop++%dropLimit;
    return drops[i]??={pos:new T.Vector3(),velocity:new T.Vector3()};
  }
  function seep(origin,carry,severity) {
    const p=nextParticle();
    p.pos.copy(origin);p.pos.y-=.010;
    p.velocity.copy(carry).clampLength(0,1.7).multiplyScalar(.69);
    p.velocity.y=Math.min(p.velocity.y,-.16);
    p.size=.0028+severity*.0008;p.stainable=true;p.air=.60;
    p.life=.90;p.age=0;p.fresh=true;
  }
  function poolAt(origin,extent,dx=0,dz=0,atSupport=false) {
    start.copy(origin);start.x+=dx;start.y+=.060;start.z+=dz;
    const ground=firstSurface(start,downRay,atSupport?.11:.84);
    return ground?.face && marks.add(ground,extent,.05,1.52,"pool",null,atSupport?.11:.042);
  }
  function settle(origin,support) {
    if(poolAt(origin,.75) || !support)return;
    // The first contact can be on a metal stair lip. Seek the neighbouring
    // tread at the same height, leaving the drop on its actual supporting surface.
    for(const [dx,dz] of contactOffsets)if(poolAt(support,.43,dx,dz,true))return;
  }

  function emit(point, incoming, surfaceNormal, part, down, surface, injury) {
    const stage = injury?.stage??1;
    clothing.add(surface,part,stage);
    const scale = woundScale(part,down)*(1+.12*(stage-1));
    facing.copy(incoming).negate().normalize();
    if (surfaceNormal && surfaceNormal.dot(facing) > .05) facing.lerp(surfaceNormal,.48).normalize();
    tangent.crossVectors(Math.abs(facing.y)>.87 ? front : vertical, facing).normalize();
    sideways.crossVectors(facing,tangent);
    const trailing=firstSurface(start.copy(point).addScaledVector(incoming,.045),incoming,down?2.8:injury?.ruptured?2.2:1.35);
    if(trailing?.face) marks.add(trailing,(down?.71:injury?.ruptured?.58:.27)*scale,
      .012+trailing.distance*.048,.10,"spray",incoming);
    // A compact wet core leaves the torn garment and silhouette readable at
    // arm's length. Free droplets and marks can spread further across the room.
    bursts.emit(point,facing,incoming,scale*(part==="head" ? .58 : .79),stage);
    const count = Math.round(17*scale);
    for (let i = 0; i < count; i++) {
      const p=nextParticle();
      const stainable = i<8;
      const forward=i%5<3;
      // Carry the sparse, longer-lived impact droplets through scene collisions.
      const angle=i*2.39996+Math.random()*.6;
      const radius=(.006+.027*Math.sqrt(Math.random()))*scale;
      p.pos.copy(point).addScaledVector(facing,.012+Math.random()*.014)
        .addScaledVector(tangent,Math.cos(angle)*radius)
        .addScaledVector(sideways,Math.sin(angle)*radius*.73);
      p.size = (.0015 + Math.random()**2*.0032)*scale;
      const scatter=forward?.40+Math.random()*.94:.56+Math.random()*1.02;
      p.velocity.copy(forward?incoming:facing).multiplyScalar((forward?2.8:1.32)*(.72+Math.random()*.86))
        .addScaledVector(tangent,Math.cos(angle)*scatter).addScaledVector(sideways,Math.sin(angle)*scatter);
      p.air=forward?1.48:1.04;
      p.stainable = stainable;
      p.life = stainable ? .69 + Math.random()*.20 : .24 + Math.random()*.21;
      p.age = 0;
      p.fresh = true;
    }
  }

  function update(dt,eye=null) {
    clothing.update(dt,seep);
    marks.update(dt);
    bursts.update(dt,eye);
    let active = 0;
    for (const p of drops) {
      if (p.age >= p.life) continue;
      if (p.fresh) p.fresh = false;
      else {
        p.age += dt;
        p.velocity.multiplyScalar(Math.exp(-p.air*dt));
        p.velocity.y -= 8.5*dt;
        motion.copy(p.velocity).multiplyScalar(dt);
        if (p.stainable && motion.lengthSq() > .000001) {
          const hit=firstSurface(p.pos,direction.copy(motion).normalize(),motion.length());
          if (hit?.face) {
            marks.add(hit,Math.min(.13,p.size*15),0,.042,"bead",p.velocity);
            p.age = p.life;
          }
        }
        p.pos.add(motion);
      }
      if (p.age >= p.life) continue;
      const near = eye ? T.MathUtils.smoothstep(p.pos.distanceToSquared(eye),.065**2,.28**2) : 1;
      const visible = near*(1-T.MathUtils.smoothstep(p.age/p.life,.58,1));
      if (visible<=0) continue;
      const stretch=1+Math.min(1.8,p.velocity.length()*.39);
      const width=p.size/Math.sqrt(stretch);
      shape.position.copy(p.pos);
      shape.scale.set(width,p.size*stretch,width*.86).multiplyScalar(visible);
      shape.quaternion.setFromUnitVectors(vertical,motion.copy(p.velocity).normalize());
      shape.updateMatrix();
      dropMesh.setMatrixAt(active++,shape.matrix);
    }
    if (active) dropMesh.instanceMatrix.needsUpdate = true;
    dropMesh.count = active;
  }

  return {
    emit,
    settle,
    update,
    reset() {
      clothing.reset();
      for (const p of drops) p.age = p.life;
      bursts.reset();
      marks.reset();
      dropMesh.count = 0;
      nextDrop = 0;
    },
  };
}
