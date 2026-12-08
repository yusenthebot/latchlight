import assert from "node:assert/strict";
import test from "node:test";
import { soundRoute, behindRoomWall } from "../src/room-acoustics.js";
import { yardFooting, yardRoof } from "../src/yard-acoustics.js";

const west = z => ({x:95,z});
const east = z => ({x:104,z});
const near = (a,b,epsilon=1e-7) => assert(Math.abs(a-b)<epsilon, a+" vs "+b);

test("steel sends the voice around the nearer car end and clears continuously at the bumper",()=>{
  const listener=west(9), source=east(9), shaded=soundRoute(listener,source);
  assert(shaded.range>9 && shaded.gain<.6 && shaded.cutoff<3200);
  assert(shaded.arrival.x<100 && shaded.arrival.z>11);
  assert(behindRoomWall(listener,source));
  const reverse=soundRoute(source,listener);
  assert(reverse.arrival.x>100 && reverse.arrival.z>11);
  near(reverse.range,shaded.range);near(reverse.gain,shaded.gain);near(reverse.cutoff,shaded.cutoff);

  const center=soundRoute(west(7),east(7));
  assert(center.gain<shaded.gain && center.cutoff<shaded.cutoff);
  let previous=center;
  for (let z=7.02; z<11.58; z+=.02) {
    const r=soundRoute(west(z),east(z));
    assert(r.gain>=previous.gain-1e-6 && r.gain-previous.gain<.035);
    assert(Math.abs(r.cutoff-previous.cutoff)<1250);
    previous=r;
  }
  assert.equal(previous.shade,0);
  assert.equal(previous.gain,1);
});

test("the gap, same side and high paths remain open; different elevations are reciprocal",()=>{
  for(const [a,b] of [[west(0),east(0)],[west(4),west(9)],
    [{...west(8),earY:3.15},{...east(8),earY:3.15}]]){
    const r=soundRoute(a,b);
    assert.equal(r.shade,0);assert.equal(r.arrival,b);
    near(r.range,Math.hypot(a.x-b.x,a.z-b.z));
  }
  for(const [a,b] of [[{x:91.65,z:3},{x:107,z:10}], [west(-16),east(15)],[west(-5),east(-6)]]) {
    const forward=soundRoute(a,b),backward=soundRoute(b,a);
    near(forward.range,backward.range);near(forward.gain,backward.gain);
    assert(forward.shade>0 && forward.gain<1);
  }
});

test("sound is silent between maps and the distance limit includes the detour",()=>{
  const r=soundRoute(west(7),east(7));
  assert.equal(soundRoute(west(7),east(7),r.range-.05).gain,0);
  assert.equal(soundRoute(west(7),east(7),8).gain,0);
  assert(soundRoute(west(7),east(7),r.range+.05).gain>0);
  assert.equal(soundRoute(west(0),{x:2,z:-3}).range,Infinity);
  assert.equal(soundRoute({x:2,z:-3},east(0)).gain,0);
});

test("recorded footing follows the boards, exposed track ballast and slab",()=>{
  for(const z of [-14.4,0,13.4])assert.equal(yardFooting(100,z),"timber");
  assert.equal(yardFooting(101.4,1.6),"ballast");
  assert.equal(yardFooting(100,1.8),"timber"); // Exposed sleeper on 60 cm centres.
  for(const x of [91.65,101.85,106.25])assert.equal(yardFooting(x,0),"concrete");
});

test("the canopy fades across its eaves and all three missing sheet patches",()=>{
  assert.equal(yardRoof(106.25,1.4),1);
  assert.equal(yardRoof(93,0),0);
  near(yardRoof(103.35,0),.5);
  assert(yardRoof(103.4,0)>yardRoof(103.3,0));
  assert(yardRoof(104.4,-10.01)<.02);
  assert.equal(yardRoof(106.8,-2),0);
  assert.equal(yardRoof(109.1,4.5),0);
  assert.equal(yardRoof(109.1,1.65),1);
});
