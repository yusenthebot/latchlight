import * as T from "three/webgpu";

// Brief filaments follow the path already travelled by a drop. The trailing
// end catches up as the film breaks, leaving the free drop on the same path.
export function createSprayTrails(scene) {
  const limit=28, rings=6, verts=rings*2;
  const geometry=new T.BufferGeometry(), indices=[];
  for(let i=0;i<limit;i++)for(let ring=0;ring<rings-1;ring++){
    const j=i*verts+ring*2;
    indices.push(j,j+1,j+2,j+1,j+3,j+2);
  }
  const attribute=()=>new T.BufferAttribute(new Float32Array(limit*verts*3),3).setUsage(T.DynamicDrawUsage);
  const coords=attribute(),normals=attribute();
  geometry.setAttribute("position",coords);geometry.setAttribute("normal",normals);
  geometry.setIndex(indices);geometry.setDrawRange(0,0);
  const material=new T.MeshStandardMaterial({color:0x782321,roughness:.53,
    transparent:true,opacity:.78,depthWrite:false,side:T.DoubleSide});
  material.forceSinglePass=true;
  const mesh=new T.Mesh(geometry,material);
  mesh.name="Infected impacts · liquid trails";mesh.receiveShadow=true;
  mesh.frustumCulled=false;mesh.visible=false;scene.add(mesh);
  const toEye=new T.Vector3(),side=new T.Vector3(),at=new T.Vector3();
  let count=0;
  return {
    begin(){count=0;},
    add(drop,eye,near){
      if(count>=limit || !eye || drop.age<=.004 || drop.age>=drop.trailLife || near<=.01)return;
      const t=drop.age/drop.trailLife, taper=1-T.MathUtils.smoothstep(t,.30,1);
      const lag=Math.min(.064,drop.age)*(.28+.72*taper);
      toEye.subVectors(eye,drop.pos).normalize();
      side.crossVectors(toEye,drop.velocity);
      if(side.lengthSq()<.002)return;
      side.normalize();
      for(let j=0;j<rings;j++){
        const u=j/(rings-1), past=(1-u)*lag;
        at.copy(drop.pos).addScaledVector(drop.velocity,-past);
        at.y-=4.25*past*past;
        const belly=.16+.78*Math.sin(Math.PI*u)**.8+.23*u;
        const width=drop.size*belly*(.30+.70*taper)*near;
        const k=count*verts+j*2;
        coords.setXYZ(k,at.x-side.x*width,at.y-side.y*width,at.z-side.z*width);
        coords.setXYZ(k+1,at.x+side.x*width,at.y+side.y*width,at.z+side.z*width);
        normals.setXYZ(k,toEye.x,toEye.y,toEye.z);normals.setXYZ(k+1,toEye.x,toEye.y,toEye.z);
      }
      count++;
    },
    end(){
      mesh.visible=count>0;geometry.setDrawRange(0,count*(rings-1)*6);
      if(count)coords.needsUpdate=normals.needsUpdate=true;
    },
  };
}
