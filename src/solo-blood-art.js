import * as T from "three/webgpu";
import { seededRandom } from "./seeded-random.js";

const tileSize=512, cells=4;
let decals, mist;
const saturate=n=>Math.max(0,Math.min(1,n));

function field(seed){
  const random=seededRandom(seed), size=64, values=Float32Array.from({length:size*size},random);
  return (x,y)=>{
    const i=Math.floor(x), j=Math.floor(y), u=x-i, v=y-j;
    const at=(a,b)=>values[(b&63)*size+(a&63)];
    const tx=u*u*(3-2*u), ty=v*v*(3-2*v);
    return T.MathUtils.lerp(T.MathUtils.lerp(at(i,j),at(i+1,j),tx),
      T.MathUtils.lerp(at(i,j+1),at(i+1,j+1),tx),ty);
  };
}
function dataMap(bytes,width,height){
  const map=new T.DataTexture(bytes,width,height);
  map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipmapLinearFilter;
  map.generateMipmaps=true;map.needsUpdate=true;
  return map;
}

// Each tile stores arrival time, pigment density, surface wetness and coverage.
// A spray, a landing drop, a pool and a gravity run each have their own row.
export function bloodAtlas(){
  if (decals) return decals;
  const width=tileSize*cells, bytes=new Uint8Array(width*width*4);
  for(let row=0;row<cells;row++)for(let col=0;col<cells;col++){
    const random=seededRandom(8971+row*4969+col*673), grain=field(121+col*43+row*29);
    function dab(x,y,rx,ry,angle,density,arrival=0){
      const c=Math.cos(angle),s=Math.sin(angle),dx=Math.abs(c)*rx+Math.abs(s)*ry,dy=Math.abs(s)*rx+Math.abs(c)*ry;
      const pixel=n=>Math.floor((n*.5+.5)*tileSize);
      for(let j=Math.max(2,pixel(y-dy));j<Math.min(tileSize-2,pixel(y+dy)+2);j++)
        for(let i=Math.max(2,pixel(x-dx));i<Math.min(tileSize-2,pixel(x+dx)+2);i++){
          const px=(i+.5)*2/tileSize-1-x,py=(j+.5)*2/tileSize-1-y;
          const r=((c*px+s*py)/rx)**2+((c*py-s*px)/ry)**2;
          if(r>=1)continue;
          const noise=grain(i*.27,j*.27),edge=saturate((1-r)*Math.min(rx,ry)*tileSize*1.25);
          const alpha=Math.round(255*edge*(.64+.30*density+.06*noise));
          const k=((j+row*tileSize)*width+i+col*tileSize)*4;
          if(alpha<=bytes[k+3])continue;
          bytes[k]=Math.round(255*saturate(arrival));
          bytes[k+1]=Math.round(255*saturate(density*(.52+.34*(1-r)+.14*noise)));
          bytes[k+2]=Math.round(255*saturate(density*(.45+.38*(1-r)+.17*grain(i*.058,j*.058))));
          bytes[k+3]=alpha;
        }
    }
    if(row===0){
      // Broken, unequal lobes around the origin, with a fan of finer downstream flecks.
      for(let n=0;n<27;n++){
        const a=random()*Math.PI*2,d=random()**.7*.26,r=.015+random()**1.5*.105;
        dab(Math.cos(a)*d,Math.sin(a)*d*.66,r*(1.08+random()*.9),r,a*.26,.64+.36*random());
      }
      for(let n=0;n<206;n++){
        const distance=.07+.83*random()**.78,back=n%5===0;
        const angle=(back?Math.PI:0)+(random()+random()-1)*(back?2.05:1.48);
        const r=.007+random()**2.8*.035, tail=(1+distance*(.8+random()*2.8));
        dab(Math.cos(angle)*distance,Math.sin(angle)*distance,r*tail,r,angle,.35+.65*random(),distance*.72);
      }
    }else if(row===1){
      dab(0,0,.33,.26,.12,.96);
      for(let n=0;n<4+col;n++){
        const x=(random()-.27)*1.19,y=(random()-.5)*.86,r=.018+random()*.065;
        dab(x,y,r*1.6,r,Math.atan2(y,x),.48+.42*random(),.22);
      }
    }else if(row===2){
      for(let n=0;n<94;n++){
        const a=random()*Math.PI*2,d=Math.sqrt(random()),r=.035+.18*(1-d*.7)*random();
        const brim=.57+.07*Math.sin(a*3+col)+.065*Math.cos(a*5-.7);
        dab(Math.cos(a)*d*brim,Math.sin(a)*d*brim*.80,r*1.37,r,a,.73+.27*random());
      }
      dab(0,0,.30,.26,.42,.96);
      for(let i=0;i<13;i++){
        const a=random()*Math.PI*2,d=.50+.36*random(),r=.009+.031*random();
        dab(Math.cos(a)*d,Math.sin(a)*d*.8,r*1.4,r,a,.58,.22+d*.55);
      }
    }else{
      const tracks=2+col%2;
      for(let n=0;n<tracks;n++){
        const x=(random()-.5)*.27,top=(random()-.55)*.09;
        const length=(n===0?.69:.26)+random()*.22,r=.006+.014*random(),lean=(random()-.5)*.105;
        for(let j=0;j<=55;j++){
          const t=j/55, cx=x+lean*t+.014*Math.sin(t*9+n)*Math.sin(t*Math.PI);
          const tip=j===55?1.85:1;
          dab(cx,top-length*t,r*(1.15-.35*t)*tip,.025*tip,0,.81+.17*t,.10+t*.83);
        }
      }
    }
  }
  return decals = dataMap(bytes,width,width);
}

export function bodyFilmMap(){
  const size=192,bytes=new Uint8Array(size*size*4),noise=field(3382);
  for(let j=0;j<size;j++)for(let i=0;i<size;i++){
    const x=(i+.5)*2/size-1,y=(j+.5)*2/size-1;
    const weave=(Math.sin(i*1.8+j*.13)*Math.cos(j*1.51-i*.16)+1)*.5;
    const grain=noise(i*.20,j*.20), large=noise(i*.044,j*.044);
    const flow=x+.085*Math.sin(y*7)+.11*(large-.5);
    const r=Math.hypot(flow*1.16,y*.94);
    const border=.65+.40*(large-.5)+.13*(grain-.5)+.04*weave;
    const coverage=saturate((border-r)*15)*(.78+.17*grain);
    const well=Math.exp(-((flow*6.5)**2+(y*3.8)**2));
    const pigment=saturate(well*.85+.31*(1-r)+.22*large-.12*weave);
    const reach=saturate((r-.10)/Math.max(.28,border-.10)+.12*(.5-grain));
    const k=(j*size+i)*4;
    bytes.set([pigment*255,(well*.78+grain*.13)*255,reach*255,coverage*255],k);
  }
  return dataMap(bytes,size,size);
}

export function sprayMistMap(){
  if (mist) return mist;
  const size=128,bytes=new Uint8Array(size*size*4),noise=field(2931);
  for(let j=0;j<size;j++)for(let i=0;i<size;i++){
    const x=(i+.5)*2/size-1,y=(j+.5)*2/size-1;
    const large=noise(i*.047,j*.062), fine=noise(i*.22,j*.27);
    const bend=y-.12*Math.sin(x*4.5)-.19*(large-.5);
    const dist=(x/.86)**2+(bend/(.48+.15*x))**2;
    const a=saturate(1-dist)*saturate((large*.60+fine*.40-.34)*2.4);
    bytes.set([255,255,255,Math.round(255*a**1.20)],(j*size+i)*4);
  }
  return mist = dataMap(bytes,size,size);
}
