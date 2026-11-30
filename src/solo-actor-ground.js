import { FLOORS, STAIRS, houseFloor } from "./solo-layout.js";

const { minX, maxX, near, far, rise, steps } = STAIRS;
const depth = (near - far) / steps;
const plate = (left,right,back,front,y) => ({left,right,back,front,y});
const surfaces = [
  ...FLOORS.filter(b => b.id.startsWith("upper")).map(b =>
    plate(b.x-b.w/2,b.x+b.w/2,b.z-b.d/2,b.z+b.d/2,b.y+b.h/2)),
  plate(-5.5,minX,-7.5,7.5,0), plate(minX,5.5,near,7.5,0),
  plate(minX,5.5,-7.5,far,0),
];
for (let i = 0; i < steps; i++) {
  const front = near - i * depth;
  surfaces.push(plate(minX,maxX,front-depth,front,rise*(i+1)/steps));
}

export const houseActorGround = {
  plates: surfaces,
  floorAt: houseFloor,
  nearStairs(x,z,reach) {
    return x > minX-reach && x < maxX+reach && z > far-reach && z < near+reach;
  },
  surfaceAt(x,z,base) {
    if (x >= minX && x <= maxX && z >= far && z <= near) {
      const tread = Math.min(steps, 1 + Math.floor((near-z+.002)/depth));
      return tread*rise/steps;
    }
    return houseFloor(x,z,base);
  },
};
