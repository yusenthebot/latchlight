import * as T from "three/webgpu";

const size=128;
const {clamp,lerp,smoothstep}=T.MathUtils;
// Each bundle bends and thins independently as it follows the vertical grain.
const bundles=[
  {center:.36,start:.16,end:.87,bend:.68,lean:.12,width:.031,depth:.95},
  {center:.56,start:.10,end:.74,bend:-.58,lean:.16,width:.042,depth:.81},
  {center:.72,start:.38,end:.94,bend:.53,lean:-.19,width:.024,depth:.69},
];
function hash(x,y) {
  let h=Math.imul(x*18313+y*86731+57,0x45d9f3b);
  h=Math.imul(h^(h>>>16),0x45d9f3b);
  return ((h^(h>>>16))>>>0)/4294967296;
}
function noise(x,y) {
  const ix=Math.floor(x), iy=Math.floor(y), fx=x-ix, fy=y-iy;
  const u=fx*fx*(3-2*fx), v=fy*fy*(3-2*fy);
  return lerp(lerp(hash(ix,iy),hash(ix+1,iy),u),
    lerp(hash(ix,iy+1),hash(ix+1,iy+1),u),v);
}
function maps() {
  const pigment = new Uint8Array(size*size*4);
  const response = new Uint8Array(size*size*4);
  const normals = new Uint8Array(size*size*4);
  const relief = new Float32Array(size*size);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const u=(x+.5)/size, v=(y+.5)/size, i=y*size+x;
    const grain=noise(96*u,72*v), base=noise(9*u,7*v);
    let strands=0, grooves=0;
    for(const {center,start,end,bend,lean,width,depth} of bundles){
      const taper=smoothstep(v,start,start+.17)*(1-smoothstep(v,end-.19,end));
      if(taper<=0)continue;
      const offset=v-(start+end)*.5;
      const drift=center+lean*offset+bend*offset*offset+.047*(noise(3*u,8*v)-.5);
      const distance=(u-drift)/(width*(.60+.40*taper));
      strands+=Math.exp(-2.1*distance*distance)*taper*depth;
      grooves+=Math.exp(-2.8*(distance-.95)**2)*taper*depth;
    }
    const du=(u-.53)/.46, dv=(v-.5)/.46, radius=Math.hypot(du,dv);
    const edge=smoothstep(radius,.72,.94)*(1-smoothstep(radius,.98,1.14));
    const threads=edge*(noise((u+.27*v)*72,v*20)-.5);
    const micro=noise((u+.12*v)*116,v*19)-.5;
    const light=.78+.13*(base-.5)+.04*(grain-.5)+.20*strands-.15*grooves+.12*threads+.058*micro;
    pigment.set([Math.round(247*clamp(light,0,1)),Math.round(229*clamp(light,0,1)),
      Math.round(217*clamp(light,0,1)),255],i*4);
    response.set([255,Math.round(255*clamp(.91+.046*grain+.031*grooves-.032*strands,0,1)),0,255],i*4);
    relief[i]=.24*strands-.12*grooves+.10*threads+.039*micro+.028*(base-.5);
  }
  const sample=(x,y)=>relief[clamp(y,0,size-1)*size+clamp(x,0,size-1)];
  const slope=new T.Vector3();
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    slope.set(5*(sample(x-1,y)-sample(x+1,y)),5*(sample(x,y-1)-sample(x,y+1)),1).normalize();
    const pack=value=>Math.round((value*.5+.5)*255);
    normals.set([pack(slope.x),pack(slope.y),pack(slope.z),255],(y*size+x)*4);
  }
  function texture(array, colorSpace) {
    const tex=new T.DataTexture(array,size,size,T.RGBAFormat);
    tex.colorSpace=colorSpace;
    tex.wrapS=tex.wrapT=T.ClampToEdgeWrapping;
    tex.magFilter=T.LinearFilter;
    tex.minFilter=T.LinearMipmapLinearFilter;
    tex.generateMipmaps=true;
    tex.needsUpdate=true;
    return tex;
  }
  return {map:texture(pigment,T.SRGBColorSpace),roughnessMap:texture(response,T.NoColorSpace),
    normalMap:texture(normals,T.NoColorSpace)};
}

const surface=maps();
// Shared original procedural maps and three distinct material responses.
// Geometry and skin weights remain private to an injured actor.
const make=(name,roughness,specularIntensity,grain)=>new T.MeshPhysicalMaterial({
  ...surface,name,roughness,specularIntensity,normalScale:new T.Vector2(grain,grain),
  metalness:0,side:T.DoubleSide,vertexColors:true,
});
export const tornEdge = make("Fibrous wound edge", .99,.12,.48);
export const dampWall = make("Damp wound wall", .93,.23,.38);
export const wetInterior = make("Recessed wound interior", .87,.28,.26);
