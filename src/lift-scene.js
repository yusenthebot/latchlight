import * as T from "three/webgpu";
import { mountLiftShaft } from "./lift-shaft.js";
import { LIFT } from "./annex.js";

export function mountLift(root, panel) {
  const steel = new T.MeshStandardMaterial({
    color: 0x454640,
    roughness: 0.74,
    metalness: 0.53,
  });
  const brass = new T.MeshStandardMaterial({
    color: 0x977b49,
    roughness: 0.62,
    metalness: 0.35,
  });
  const leaves = [];
  for (const side of [-1, 1]) {
    const leaf = new T.Group();
    leaf.name = "Lift gate " + side;
    const frame = (w, h, y, x = 0) => {
      const part = new T.Mesh(new T.BoxGeometry(w, h, 0.055), steel);
      part.position.set(x, y, 0);
      leaf.add(part);
    };
    frame(1, 0.62, 0.33);
    frame(1, 0.065, 2.56);
    frame(0.057, 2.56, 1.29, -0.47);
    frame(0.057, 2.56, 1.29, 0.47);
    const bars = new T.InstancedMesh(
      new T.BoxGeometry(0.025, 1.93, 0.036),
      steel,
      7,
    );
    for (let i = 0; i < 7; i++)
      bars.setMatrixAt(
        i,
        new T.Matrix4().makeTranslation((i - 3) * 0.128, 1.6, 0),
      );
    leaf.add(bars);
    root.add(leaf);
    leaves.push(leaf);
  }
  const entrance = panel("FREIGHT LIFT", "EVACUATION   /   LOWER FLOOR", 1.72, 0.54);
  entrance.rotation.y = Math.PI;
  entrance.position.set(LIFT.x, 2.96, LIFT.front - 0.122);
  root.add(entrance);
  const stations = [];
  for (const [z, y, wide] of [
    [LIFT.rear - 0.121, 1.82, 1.86],
    [LIFT.front - 0.132, 2.94, 1.7],
  ]) {
    const outside = z < LIFT.front;
    const face = new T.Group();
    face.rotation.y = Math.PI;
    face.position.set(LIFT.x, y, z);
    root.add(face);
    if (!outside)
      face.add(panel("CREW PRESENT", "01                 02", wide, 0.62));
    const bulbs = [];
    for (let i = 0; i < 2; i++) {
      const mat = new T.MeshBasicMaterial({ color: 0x343e38 });
      const bulb = new T.Mesh(
        new T.CylinderGeometry(0.052, 0.062, 0.027, 12),
        mat,
      );
      bulb.rotation.x = Math.PI / 2;
      bulb.position.set(
        (i - 0.5) * (outside ? 0.16 : 0.72),
        outside ? -0.21 : -0.28,
        0.027,
      );
      bulb.name = (outside ? "Outer" : "Inner") + " crew lamp " + i;
      bulbs.push(mat);
      face.add(bulb);
    }
    stations.push(bulbs);
  }
  const dial = new T.Group();
  dial.position.set(LIFT.x + 1.13, 1.69, LIFT.rear - 0.147);
  root.add(dial);
  const track = new T.Mesh(new T.BoxGeometry(0.07, 0.61, 0.04), steel);
  const needle = new T.Mesh(new T.BoxGeometry(0.15, 0.055, 0.052), brass);
  needle.name = "Lift travel indicator";
  needle.position.z = -0.029;
  dial.add(track, needle);
  const showShaft = mountLiftShaft(root, panel);
  return (state, progress) => {
    const moving = state.stage === "lift",
      done = state.stage === "won";
    const t = moving ? progress : done ? 1 : 0;
    showShaft(t);
    const shut = T.MathUtils.smoothstep(t, 0, 0.38);
    leaves.forEach((leaf, i) =>
      leaf.position.set(
        LIFT.x + (i * 2 - 1) * (1.54 - shut * 1.04),
        0,
        LIFT.front + 0.04,
      ),
    );
    needle.position.y = -0.24 + 0.48 * T.MathUtils.smoothstep(t, 0.38, 1);
    for (const bulbs of stations)
      bulbs.forEach((m, i) => {
        const active = state.stage === "egress" || moving || done;
        m.color.setHex(
          !active
            ? 0x343e38
            : state.cargo.boarded & (1 << i)
              ? 0xa3efac
              : 0xb07c33,
        );
      });
  };
}
