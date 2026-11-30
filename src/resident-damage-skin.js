import * as T from "three/webgpu";
import { skinTopology } from "./skin-topology.js";
import { tornEdge, dampWall, wetInterior } from "./resident-wound-material.js";

const byGeometry=new WeakMap();
const labels=["torso","head","leftArm","rightArm","leftLeg","rightLeg"];
const capCode=4;
const fiber=new T.Color(0x57382d), wall=new T.Color(0x582521), recess=new T.Color(0x261519);
const color=new T.Color(), point=new T.Vector3(), normal=new T.Vector3();
const offset=new T.Vector3();
const a=new T.Vector3(), b=new T.Vector3(), c=new T.Vector3();
const smoothstep=T.MathUtils.smoothstep;
const grids=new Map();
function patchGrid(rate) {
  if(grids.has(rate))return grids.get(rate);
  const bary=[], rows=[], indices=[];
  for(let i=0;i<=rate;i++){
    const row=[];rows.push(row);
    for(let j=0;j<=rate-i;j++){
      row.push(bary.length);
      bary.push([(rate-i-j)/rate,i/rate,j/rate]);
    }
  }
  for(let i=0;i<rate;i++)for(let j=0;j<rate-i;j++){
    indices.push(rows[i][j],rows[i+1][j],rows[i][j+1]);
    if(j+1<rate-i)indices.push(rows[i+1][j],rows[i+1][j+1],rows[i][j+1]);
  }
  const grid={bary,indices};
  grids.set(rate,grid);
  return grid;
}
const faceVertex=(g,j)=>g.index ? g.index.getX(j) : j;

function topology(mesh,volumes) {
  const g=mesh.geometry;
  if(byGeometry.has(g))return byGeometry.get(g);
  const bones=new Map(volumes.map(v=>[v.bone,
    v.side ? v.side+(v.part==="leg"?"Leg":"Arm") : v.part]));
  const regions=mesh.skeleton.bones.map(bone=>{
    for(let node=bone;node;node=node.parent)if(bones.has(node))return labels.indexOf(bones.get(node));
    return 0;
  });
  const {skinIndex,skinWeight,normal:normals}=g.attributes;
  const {original,triangles}=skinTopology(g);
  const faceIds=Array.from({length:labels.length},()=>[]);
  const vertexRegion=new Uint8Array(original.length);
  const headWeight=new Float32Array(original.length);
  const votes=new Float32Array(labels.length);
  for(let i=0;i<original.length;i++){
    const index=original[i];votes.fill(0);
    for(let k=0;k<4;k++)votes[regions[skinIndex.getComponent(index,k)]]+=skinWeight.getComponent(index,k);
    vertexRegion[i]=votes.indexOf(Math.max(...votes));
    headWeight[i]=votes[1];
  }
  const smooth=new Float32Array(original.length*3);
  for(let j=0;j<triangles.length;j+=3){
    votes.fill(0);
    for(let k=0;k<3;k++){
      const v=triangles[j+k], i=faceVertex(g,j+k);
      votes[vertexRegion[v]]++;
      if(normals){
        smooth[v*3]+=normals.getX(i);smooth[v*3+1]+=normals.getY(i);smooth[v*3+2]+=normals.getZ(i);
      }
    }
    let slot=votes.indexOf(Math.max(...votes));
    if(mesh.name==="Z_Head" || (headWeight[triangles[j]]+headWeight[triangles[j+1]]+headWeight[triangles[j+2]])/3>.39)slot=1;
    faceIds[slot].push(j/3);
  }
  for(let i=0;i<original.length;i++){
    normal.fromArray(smooth,i*3).normalize().toArray(smooth,i*3);
  }
  const seam=new Uint8Array(original.length);
  for(let slot=0;slot<faceIds.length;slot++)for(const face of faceIds[slot]){
    for(let j=0;j<3;j++)seam[triangles[face*3+j]]|=slot===1?1:2;
  }
  const neckSeam=[],headNodes=[];
  for(let i=0;i<seam.length;i++){
    if(seam[i]===3)neckSeam.push(original[i]);
    if(seam[i]&1)headNodes.push(original[i]);
  }
  const result={original,triangles,faceIds,smooth,neckSeam,headNodes};
  byGeometry.set(g,result);
  return result;
}

// Only indices are private. Positions, UVs, skin weights, materials and the
// skeleton stay shared with the authored model. Degenerating a face preserves
// its original face index for existing cloth marks and picking.
function mutableIndex(g) {
  const copy=new T.BufferGeometry();
  for(const [name,attr] of Object.entries(g.attributes))copy.setAttribute(name,attr);
  copy.morphAttributes=g.morphAttributes;
  copy.morphTargetsRelative=g.morphTargetsRelative;
  for(const group of g.groups)copy.addGroup(group.start,group.count,group.materialIndex);
  const count=g.index?.count ?? g.attributes.position.count;
  const ArrayType=g.attributes.position.count>65535?Uint32Array:Uint16Array;
  const array=ArrayType.from({length:count},(_,i)=>faceVertex(g,i));
  copy.setIndex(new T.BufferAttribute(array,1).setUsage(T.DynamicDrawUsage));
  copy.setDrawRange(g.drawRange.start,g.drawRange.count);
  copy.boundingBox=g.boundingBox;
  copy.boundingSphere=g.boundingSphere;
  return copy;
}

function damageMesh(source) {
  const mesh=new T.SkinnedMesh(new T.BufferGeometry(),[Array.isArray(source.material)?source.material[0]:source.material,tornEdge,dampWall,wetInterior]);
  mesh.name="Infected damage · cavity";
  mesh.position.copy(source.position);mesh.quaternion.copy(source.quaternion);mesh.scale.copy(source.scale);
  mesh.bindMode=source.bindMode;
  mesh.bind(source.skeleton,source.bindMatrix);
  if(!source.boundingSphere)source.computeBoundingSphere();
  mesh.boundingSphere=source.boundingSphere;
  mesh.userData.residentWoundLining=true;
  mesh.castShadow=mesh.receiveShadow=true;
  mesh.frustumCulled=false;
  source.parent.add(mesh);
  mesh.updateMatrixWorld(true);
  return mesh;
}

function rebuildLining(state) {
  const {original:g,source,meta,patches}=state;
  if(!patches.size)return;
  const {position,skinIndex,skinWeight,uv,normal:authoredNormals,color:vertexColor}=g.attributes;
  const positions=[],colors=[],joints=[],weights=[],texcoords=[], shellNormals=[];
  const groups=[[],[],[],[]];
  const scale=1/source.matrixWorld.getMaxScaleOnAxis();
  const weldTolerance=scale*.00012;
  const sharedNormals=new Map(), normalSlots=[];
  const sourceNormal=new T.Vector3(), originalNormal=new T.Vector3(), subset=new Map();
  for(const [face,patch] of patches) {
    const originals=[faceVertex(g,face*3),faceVertex(g,face*3+1),faceVertex(g,face*3+2)];
    const nodes=[meta.triangles[face*3],meta.triangles[face*3+1],meta.triangles[face*3+2]];
    const grid=state.grid;
    subset.clear();
    function vertex(node,material) {
      const key=node*4+material;
      if(subset.has(key))return subset.get(key);
      const k=positions.length/3, share=grid.bary[node], wound=patch[node];
      let u=0,v=0,r=0,green=0,blue=0;
      const influence=new Map();
      point.set(0,0,0);normal.set(0,0,0);
      originalNormal.set(0,0,0);
      for(const [corner,index] of originals.entries()){
        const weight=share[corner];
        if (!weight) continue;
        point.x+=position.getX(index)*weight;
        point.y+=position.getY(index)*weight;
        point.z+=position.getZ(index)*weight;
        normal.addScaledVector(sourceNormal.fromArray(meta.smooth,nodes[corner]*3),weight);
        if(authoredNormals)
          originalNormal.addScaledVector(sourceNormal.fromBufferAttribute(authoredNormals,index),weight);
        if (uv){u+=uv.getX(index)*weight;v+=uv.getY(index)*weight;}
        r+=(vertexColor?.getX(index)??1)*weight;
        green+=(vertexColor?.getY(index)??1)*weight;
        blue+=(vertexColor?.getZ(index)??1)*weight;
        for(let j=0;j<4;j++){
          const value=skinWeight.getComponent(index,j)*weight;
          if(value<=0)continue;
          const bone=skinIndex.getComponent(index,j);
          influence.set(bone,(influence.get(bone)??0)+value);
        }
      }
      const highest=[...influence].sort((a,b)=>b[1]-a[1] || a[0]-b[0]).slice(0,4);
      const total=highest.reduce((sum,joint)=>sum+joint[1],0)||1;
      for(let j=0;j<4;j++) {
        joints.push(highest[j]?.[0]??0);weights.push((highest[j]?.[1]??0)/total);
      }
      if(material) {
        const radial=wound?.field??1.21, x=point.x/scale, y=point.y/scale, z=point.z/scale;
        const fold=.92+.06*Math.sin(36*x+13*y+.74*Math.sin(z*21))+.04*Math.cos(29*y-26*z);
        color.copy(recess).lerp(wall,smoothstep(radial,.26,.82))
          .lerp(fiber,smoothstep(radial,.77,1.13)).multiplyScalar(fold);
        colors.push(color.r,color.g,color.b);
        texcoords.push(wound?.u??u,wound?.v??v);
      } else {
        colors.push(r,green,blue);texcoords.push(u,v);
        if(authoredNormals && (wound?.depth??0)<.004) shellNormals.push(k,...originalNormal.normalize());
      }
      point.addScaledVector(normal.normalize(),-(wound?.depth??0)*scale);
      positions.push(point.x,point.y,point.z);
      // Keep separate UV and material vertices while shading across their shared skinned position.
      const blend=highest.sort((a,b)=>a[0]-b[0])
        .map(([bone,weight])=>bone+":"+Math.round(weight/total*256)).join(",");
      const positionKey=[point.x,point.y,point.z].map(n=>Math.round(n/weldTolerance)).join(",");
      const normalKey=positionKey+"|"+blend;
      let shared=sharedNormals.get(normalKey);
      if(!shared)sharedNormals.set(normalKey,shared=new T.Vector3());
      normalSlots.push(shared);
      subset.set(key,k);
      return k;
    }
    for(let k=0;k<grid.indices.length;k+=3){
      const a=grid.indices[k],b=grid.indices[k+1],c=grid.indices[k+2];
      const field=((patch[a]?.field??1.21)+(patch[b]?.field??1.21)+(patch[c]?.field??1.21))/3;
      const layer=field>1.02 ? 0 : field>.80 ? 1 : field>.49 ? 2 : 3;
      groups[layer].push(vertex(a,layer),vertex(b,layer),vertex(c,layer));
    }
  }
  if(!state.lining){
    state.lining=damageMesh(source);
    state.hitMeshes?.push(state.lining);
  }
  const mesh=state.lining;
  mesh.geometry.dispose();
  const geometry=new T.BufferGeometry(), faces=[];
  geometry.setAttribute("position",new T.Float32BufferAttribute(positions,3));
  geometry.setAttribute("color",new T.Float32BufferAttribute(colors,3));
  geometry.setAttribute("uv",new T.Float32BufferAttribute(texcoords,2));
  geometry.setAttribute("skinIndex",new T.Uint16BufferAttribute(joints,4));
  geometry.setAttribute("skinWeight",new T.Float32BufferAttribute(weights,4));
  for(const [layer,list] of groups.entries()){
    if(list.length)geometry.addGroup(faces.length,list.length,layer);
    for(const index of list)faces.push(index);
  }
  geometry.setIndex(faces);
  const edge=new T.Vector3();
  for(let i=0;i<faces.length;i+=3){
    const ia=faces[i], ib=faces[i+1], ic=faces[i+2];
    a.fromArray(positions,ia*3);b.fromArray(positions,ib*3);c.fromArray(positions,ic*3);
    normal.subVectors(b,a).cross(edge.subVectors(c,a));
    normalSlots[ia].add(normal);normalSlots[ib].add(normal);normalSlots[ic].add(normal);
  }
  for(const shared of sharedNormals.values())shared.normalize();
  const normals=new Float32Array(positions.length);
  for(const [i,shared] of normalSlots.entries())shared.toArray(normals,i*3);
  geometry.setAttribute("normal",new T.BufferAttribute(normals,3));
  for(let i=0;i<shellNormals.length;i+=4)
    geometry.attributes.normal.setXYZ(shellNormals[i],shellNormals[i+1],shellNormals[i+2],shellNormals[i+3]);
  mesh.geometry=geometry;
  mesh.visible=faces.length>0;
}

export function residentSkin(source,volumes,hitMeshes,budget={triangles:0}){
  const original=source.geometry, meta=topology(source,volumes);
  const grid=patchGrid(original.attributes.position.count<1700 ? 5 : 3);
  const state={source,original,meta,hitMeshes,cut:null,patches:new Map(),grid,lining:null,fork:null};
  let posed, visited, stamp=0;
  function worldVertex(node,into){
    if(visited[node]!==stamp){
      source.getVertexPosition(meta.original[node],point).applyMatrix4(source.matrixWorld).toArray(posed,node*3);
      visited[node]=stamp;
    }
    return into.fromArray(posed,node*3);
  }
  function record(face,stage){
    if(!state.fork){
      state.fork=mutableIndex(original);
      state.cut=new Uint8Array(meta.triangles.length/3);
    }
    const was=state.cut[face];
    if(was>=stage)return 0;
    state.cut[face]=stage;
    const array=state.fork.index.array, j=face*3;
    array[j+1]=array[j+2]=array[j];
    source.geometry=state.fork;
    source.userData.missingFaces=state.cut;
    return was===0?1:0;
  }
  return {
    collar(base,axis,points){
      const seam=meta.neckSeam.length>=4;
      for(const index of (seam ? meta.neckSeam : meta.headNodes)){
        source.getVertexPosition(index,point).applyMatrix4(source.matrixWorld);
        offset.subVectors(point,base);
        const h=offset.dot(axis);
        if(h<-.083 || h>(seam?.032:.008) || offset.lengthSq()-h*h>.102**2)continue;
        points.push(point.clone());
      }
    },
    cut(region,stage,hit,facing,right,up,contact,taper=.2,pattern=0){
      const faces=meta.faceIds[labels.indexOf(region)];
      if(!faces?.length)return 0;
      let changed=false, count=0;
      if(region==="head"){
        for(const face of faces)count+=record(face,capCode);
        changed=true;
      }else{
        if(stage<2)return 0;
        if(!posed){
          posed=new Float32Array(meta.original.length*3);
          visited=new Uint32Array(meta.original.length);
        }
        stamp++;
        const baseWidth=region==="torso"?.106:region.endsWith("Leg")?.079:.066;
        const width=baseWidth*(1+.28*taper)*(stage===3?1:.64);
        const height=baseWidth*(region==="torso"?1.10:1.36)*(stage===3?1:.68);
        const depth=(region==="torso"?.074:.056)*(stage===3?1:.75);
        const front=contact?.object===state.lining ? .078 : .031;
        for(const face of faces){
          if((state.cut?.[face]??0)>=stage)continue;
          const base=face*3;
          worldVertex(meta.triangles[base],a);worldVertex(meta.triangles[base+1],b);worldVertex(meta.triangles[base+2],c);
          const axisBounds=axis=>[offset.subVectors(a,hit).dot(axis),offset.subVectors(b,hit).dot(axis),offset.subVectors(c,hit).dot(axis)];
          const along=axisBounds(facing), du=axisBounds(right), dv=axisBounds(up);
          const isContact=contact?.object===source && contact.faceIndex===face;
          if(!isContact && (Math.min(...along)>front || Math.max(...along)<-depth ||
              Math.min(...du)>width*1.34 || Math.max(...du)<-width*1.34 ||
              Math.min(...dv)>height*1.24 || Math.max(...dv)<-height*1.24))continue;
          const priorPatch=state.patches.get(face);
          const triangleCost=grid.indices.length/3;
          if(!priorPatch && budget.triangles+triangleCost>2600)continue;
          const patch=priorPatch??[];
          let nearest=Infinity, nearestNode=0, cropped=false;
          for(const [node,[p,q,r]] of grid.bary.entries()){
            const d=p*along[0]+q*along[1]+r*along[2];
            let x=(p*du[0]+q*du[1]+r*du[2])/width-(.09+.15*taper);
            let y=(p*dv[0]+q*dv[1]+r*dv[2])/height;
            y+=.15*x+.064*Math.sign(x)*x*x;
            const angle=Math.atan2(y,x);
            const ridge=1+.125*Math.sin(3*angle+pattern)+.065*Math.sin(5*angle-.86*pattern)+.015*Math.cos(9*angle+.6);
            const shape=Math.hypot(x,y)/ridge;
            if(shape<nearest){nearest=shape;nearestNode=node;}
            const u=.53+x*.46, v=.5+y*.46;
            if(shape>1.13 || d< -depth || d>front){
              patch[node]??={depth:0,field:1.21,u,v};
              continue;
            }
            const thickness=smoothstep(d,-depth,-depth+.024)*(1-smoothstep(d,front-.022,front));
            const relief=(1-T.MathUtils.smootherstep(shape,.24,1.06))*
              (stage===3?.047:.026)*thickness*(.95+.08*Math.sin(x*5+y*2+pattern));
            if(relief>(patch[node]?.depth??0)){
              patch[node]={depth:relief,field:shape,u,v};
              cropped=true;
            }else if(!patch[node]){
              patch[node]={depth:0,field:shape,u,v};
            }
          }
          if(isContact && !cropped && !state.patches.has(face)){
            patch[nearestNode]={depth:.022,field:.32,u:.5,v:.5};
            cropped=true;
          }
          if(cropped){
            if(!priorPatch)budget.triangles+=triangleCost;
            state.patches.set(face,patch);count+=record(face,stage);changed=true;
          }
        }
      }
      if(changed && state.fork){
        state.fork.index.needsUpdate=true;
        rebuildLining(state);
      }
      return count;
    },
    reset(){
      if(!state.fork)return;
      source.geometry=original;
      delete source.userData.missingFaces;
      const array=state.fork.index.array;
      for(let i=0;i<array.length;i++)array[i]=faceVertex(original,i);
      state.cut.fill(0);state.fork.index.needsUpdate=true;
      budget.triangles-=state.patches.size*grid.indices.length/3;
      state.patches.clear();
      if(state.lining){state.lining.visible=false;state.lining.geometry.setDrawRange(0,0);}
    },
  };
}
