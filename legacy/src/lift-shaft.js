import * as T from "three/webgpu";
import { LIFT, LIFT_WINDOW } from "./annex.js";

// The cabin and its occupants stay in map space. Outside both openings the
// same shaft descends by one storey, stopping at the upper landing.
export function mountLiftShaft(root, panel) {
  const travel = 5.1;
  const metal = new T.MeshStandardMaterial({ roughness: 0.82, metalness: 0.30 });
  const enamel = new T.MeshBasicMaterial({ color: 0xffc58a });
  const unit = new T.BoxGeometry();
  const dummy = new T.Object3D();
  const color = new T.Color();

  function fitWall(front) {
    const wall = new T.Group();
    wall.name = front ? "Front lift shaft" : "Rear lift shaft";
    wall.position.set(LIFT.x, 0, front ? LIFT.front - 0.52 : LIFT.rear + 0.48);
    if (!front) wall.rotation.y = Math.PI;
    root.add(wall);
    const parts = [], lamps = [];
    const base = front ? 2.78 : LIFT_WINDOW.top + 0.20;
    const top = 8.9;
    const width = front ? 2.65 : 2.74;
    const add = (x,y,z,w,h,d,tint,angle = 0) => parts.push([x,y,z,w,h,d,tint,angle]);
    // Rolled steel panels, riveted transoms and clipped cable runs.
    if (front) add(0,(base+top)/2,-0.10,width,top-base,0.11,0x41443d);
    for (const x of front ? [-0.92,0.94] : []) {
      add(x,(base+top)/2,0.014,0.072,top-base,0.10,0x59584a);
      add(x+0.12,(base+top)/2,-0.015,0.038,top-base,0.04,0x242d2d);
    }
    for (let y=base+0.12, i=0; y<top; y+=0.92, i++) {
      add(0,y,0.043,width,0.095,0.092,0x525043);
      add(0,y+0.045,0.09,width,0.02,0.04,0x807969);
      for (const x of [-0.91,0.94]) add(x,y,0.105,0.075,0.056,0.026,0x978567);
      if (i % 2 === 0) add(-0.43,y+0.46,0.0,0.048,1.24,0.06,0x70604c,-0.70);
    }
    // Caged inspection lights pass the fixed bars at eye level.
    for (const y of [2.43,4.76,7.05]) {
      if (y < base) continue;
      const x = -0.34;
      add(x,y,0.085,0.39,0.19,0.095,0x292b25);
      lamps.push([x,y,0.144,0.31,0.10,0.036,0xffffff,0]);
      for (const offset of [-0.10,0,0.10]) add(x+offset,y,0.175,0.016,0.13,0.027,0x534e3e);
    }
    function batch(items, material) {
      const mesh = new T.InstancedMesh(unit, material, items.length);
      items.forEach(([x,y,z,w,h,d,tint,angle], i) => {
        dummy.position.set(x,y,z);
        dummy.rotation.z = angle;
        dummy.scale.set(w,h,d);
        dummy.updateMatrix();
        mesh.setMatrixAt(i,dummy.matrix);
        mesh.setColorAt(i,color.setHex(tint));
      });
      wall.add(mesh);
    }
    batch(parts,metal);
    batch(lamps,enamel);
    const plate = panel("UPPER LANDING", "LEVEL 02", 0.91, 0.31);
    plate.position.set(0.26,travel + (front ? 1.83 : 2.49),0.104);
    wall.add(plate);
    return wall;
  }
  const front = fitWall(true), rear = fitWall(false);
  return (progress) => {
    const drop = travel * T.MathUtils.smootherstep(progress, 0.38, 1);
    front.visible = rear.visible = drop > 0;
    front.position.y = rear.position.y = -drop;
  };
}
