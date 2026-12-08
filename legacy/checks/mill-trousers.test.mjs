import assert from "node:assert/strict";
import test from "node:test";
import {Vector3} from "three";
import {makeInfected} from "../src/infected.js";
import {infectionRigs} from "../tools/infected-rigs.mjs";

const named = (actor, name) => actor.root.getObjectByName(name);
const pants = "Mill work trousers";

test("the mill worker wears a shared garment on his own leg skeleton", () => {
  const first = makeInfected(infectionRigs[1],1), second = makeInfected(infectionRigs[1],1);
  const cloth = named(first,pants), next = named(second,pants);
  assert.ok(cloth.skeleton===named(first,"Z_Body").skeleton);
  assert.equal(cloth.geometry,next.geometry);
  assert.equal(cloth.material,next.material);
  assert.notEqual(cloth.skeleton,next.skeleton);
  assert.ok(named(first,"Machine apron"));
  assert.ok(named(first,"Grinder goggles"));
  for (const [kind,id,caller] of [[0,0,false],[1,1,true],[1,3,false]]) {
    assert.equal(named(makeInfected(infectionRigs[kind],id,null,caller),pants),undefined);
  }
});

// Orthographic fragments of the production animated leg and garment, from three
// angles. Keep the ankle opening and waistband outside the garment contact area.
function checkCoverage(actor, yaw) {
  const width = 152, height = 210, scale = 112;
  const radiographs = [new Float32Array(width*height).fill(-Infinity),
                       new Float32Array(width*height).fill(-Infinity)];
  const probe = new Uint8Array(width*height);
  const c = Math.cos(yaw), s = Math.sin(yaw), point = new Vector3();
  const parts = ["Z_Hip","Z_L_LegCalf","Z_R_LegCalf","Z_L_LegThigh","Z_R_LegThigh",pants];
  for (const name of parts) {
    const node = named(actor,name), g = node.geometry;
    const layer = name===pants ? 1 : 0;
    const image = radiographs[layer], positions = g.attributes.position;
    const verts = Array.from({length:positions.count}, (_,i) => {
      node.getVertexPosition(i,point).applyMatrix4(node.matrixWorld);
      return [(c*point.x + s*point.z)*scale + width/2, height-10-point.y*scale,
        -s*point.x + c*point.z, positions.getZ(i)];
    });
    const ix=g.index;
    for (let i=0; i<(ix?.count ?? positions.count); i+=3) {
      const [a,b,d] = [0,1,2].map(k => verts[ix ? ix.getX(i+k) : i+k]);
      const x1=b[0]-a[0],y1=b[1]-a[1],x2=d[0]-a[0],y2=d[1]-a[1],det=x1*y2-x2*y1;
      if (Math.abs(det)<1e-8) continue;
      const maxX=Math.min(width-1,Math.ceil(Math.max(a[0],b[0],d[0])));
      const maxY=Math.min(height-1,Math.ceil(Math.max(a[1],b[1],d[1])));
      for (let y=Math.max(0,Math.floor(Math.min(a[1],b[1],d[1]))); y<=maxY; y++) {
        for (let x=Math.max(0,Math.floor(Math.min(a[0],b[0],d[0]))); x<=maxX; x++) {
          const dx=x+.5-a[0],dy=y+.5-a[1];
          const u=(dx*y2-dy*x2)/det, v=(x1*dy-y1*dx)/det;
          if (u<0 || v<0 || u+v>1) continue;
          const pixel=y*width+x;
          const depth=a[2]+u*(b[2]-a[2])+v*(d[2]-a[2]);
          if (depth<=image[pixel]) continue;
          image[pixel]=depth;
          if (layer===0) {
            const z=a[3]+u*(b[3]-a[3])+v*(d[3]-a[3]);
            probe[pixel]=z>14 && z<93 ? 1 : 0;
          }
        }
      }
    }
  }
  let covered=0, sampled=0;
  for(let i=0;i<probe.length;i++) if(probe[i]) {
    sampled++;
    if(radiographs[1][i] >= radiographs[0][i]-.001) covered++;
  }
  assert.ok(sampled>200);
  return covered/sampled;
}

for(const [label,state] of [["walk",{speed:1.1}], ["run",{speed:2.5}],
  ["reach",{speed:0,attacking:true,attackLength:1}]]) {
  test("trousers cover the original legs during "+label, () => {
    const actor=makeInfected(infectionRigs[1],1);
    let worst=1;
    for(let frame=0;frame<30;frame++) {
      actor.update(1/30,{...state,time:frame/30,down:false});
      if(![6,15,24].includes(frame)) continue;
      actor.root.updateMatrixWorld(true);
      for(const yaw of [0,1.05,2.75]) worst=Math.min(worst,checkCoverage(actor,yaw));
    }
    assert.ok(worst>.98, label+" coverage "+(worst*100).toFixed(2)+"%");
  });
}
