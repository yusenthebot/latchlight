import { Raycaster, Sphere, Vector3 } from "three/webgpu";

// Resolve the nearest visible triangle of the living actor, including clothing.
// Bounds are checked against this finite simulation step before any CPU skinning.
export function createResidentTrace() {
  const caster=new Raycaster(), bounds=new Sphere(), nearest=new Vector3(), contacts=[];
  return (meshes,ray,range)=>{
    caster.ray.copy(ray);
    caster.near=0;
    caster.far=range;
    let hit;
    for (const mesh of meshes) {
      if (!mesh.visible) continue;
      if (!mesh.boundingSphere) mesh.computeBoundingSphere();
      bounds.copy(mesh.boundingSphere).applyMatrix4(mesh.matrixWorld);
      const along=nearest.subVectors(bounds.center,ray.origin).dot(ray.direction);
      ray.at(Math.max(0,Math.min(caster.far,along)),nearest);
      if (!bounds.containsPoint(nearest)) continue;
      contacts.length=0;
      const best=caster.intersectObject(mesh,false,contacts)[0];
      if (best && (!hit || best.distance<hit.distance)) {
        hit=best;
        caster.far=hit.distance;
      }
    }
    return hit;
  };
}

// Skinning can spread one joint's influence across all three vertices of a
// face. Add their barycentric contributions before choosing a body part.
export function createResidentRegionLookup(avatar) {
  const fallback=avatar.volumes.find(v=>v.part==="torso");
  const joints=new Map(avatar.volumes.map(v=>[v.bone,v]));
  function jointVolume(bone) {
    if (!bone) return fallback;
    if (!joints.has(bone)) joints.set(bone,jointVolume(bone.parent));
    return joints.get(bone);
  }
  return hit=>{
    const {object,face,barycoord}=hit, {skinIndex,skinWeight}=object.geometry.attributes;
    const vote=new Map();
    for (const [corner,index] of [face.a,face.b,face.c].entries()) {
      const share=barycoord?.getComponent(corner)??1/3;
      for (let k=0;k<4;k++) {
        const weight=share*skinWeight.getComponent(index,k);
        if (weight<=0) continue;
        const v=jointVolume(object.skeleton.bones[skinIndex.getComponent(index,k)]);
        const key=v.part+(v.side??"");
        let tally=vote.get(key);
        if (!tally) { tally={total:0,strongest:0,volume:v}; vote.set(key,tally); }
        tally.total+=weight;
        if (weight>tally.strongest) { tally.strongest=weight; tally.volume=v; }
      }
    }
    let strongest=0, chosen=fallback;
    for (const item of vote.values()) if (item.total>strongest) {
      strongest=item.total;
      chosen=item.volume;
    }
    return chosen;
  };
}
