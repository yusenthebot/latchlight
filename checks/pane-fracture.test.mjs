import test from "node:test";
import assert from "node:assert/strict";
import { fracturePane, paneCoverage, paneUV, pieceAt } from "../src/pane-fracture.js";

function area(poly) {
  return Math.abs(poly.reduce((sum, [x,y], i) => {
    const [nextX,nextY] = poly[(i+1)%poly.length];
    return sum + x*nextY - nextX*y;
  }, 0)) / 2;
}
test("中央和靠近四边的命中均将整格窗分为开口及无重叠的残片", () => {
  for (const [u,v] of [[0.5,0.5],[0.015,0.08],[0.985,0.985],[0.5,0.97],[0.99,0.2]]) {
    const pieces = fracturePane(u,v,1205);
    assert(Math.abs(area(pieces.map(p=>p[0])) + pieces.reduce((sum,p)=>sum+area(p),0) - 1) < 1e-8);
    assert.equal(pieceAt(pieces,u,v), -1);
    for (const [i,p] of pieces.entries()) {
      const center = p.reduce(([x,y],[a,b]) => [x+a/p.length,y+b/p.length], [0,0]);
      assert.equal(pieceAt(pieces,...center), i);
      assert(p.every(point => point.every(n => n>=-1e-9 && n<=1+1e-9)));
    }
  }
});

test("相同轨迹可复原相同残片，穿过中心和重复命中缺口不再掉片", () => {
  const pieces = fracturePane(0.5,0.5,1205);
  const points = [[0.5,0.5],[0.12,0.19],[0.12,0.19],[0.87,0.83]];
  const replay = pieces => points.map(p=>pieceAt(pieces,...p));
  const ids = replay(pieces);
  assert.equal(ids[0],-1);
  assert(ids[1]>=0 && ids[3]>=0 && ids[1]!==ids[3] && ids[1]===ids[2]);
  assert.deepEqual(replay(fracturePane(0.5,0.5,1205)),ids);
});

test("窗棂内侧的一毫米玻璃仍可打落，窗外射线和已穿孔处均不命中", () => {
  const pane = { y: 2.3775, z: 3, w: 0.955, h: 1.02 };
  const point = (u,v) => ({ y: pane.y + (0.5-v)*pane.h, z: pane.z + (0.5-u)*pane.w });
  const pieces = fracturePane(0.011, 0.5, 1205);
  const thin = pieces.find(poly => poly.every(([u]) => u<0.01));
  assert(thin);
  const u = thin.reduce((sum,p)=>sum+p[0],0)/thin.length;
  const v = thin.reduce((sum,p)=>sum+p[1],0)/thin.length;
  const uv = paneUV(pane,point(u,v));
  assert.equal(pieceAt(pieces,uv.u,uv.v),pieces.indexOf(thin));
  assert.equal(pieceAt(pieces,0.011,0.5),-1);
  assert.equal(paneUV(pane,point(-0.001,v)),null);
});

test("窗面透明图与命中使用同一片几何，包括中央孔及边缘的零碎像素", () => {
  for (const impact of [[0.5,0.5],[0.011,0.5],[0.97,0.91]]) {
    const pieces = fracturePane(...impact,1205);
    const size = 96, mask = paneCoverage(pieces,size);
    for (let y=0;y<size;y++) for (let x=0;x<size;x++)
      assert.equal(mask[y*size+x],1+pieceAt(pieces,(x+0.5)/size,(y+0.5)/size));
  }
});
