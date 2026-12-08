import { TSL, Vector3 } from "three/webgpu";
import { shoulderOptics } from "./shoulder-beam.js";

export function createBodycamScatter(camera, lamp, steps) {
  const { dot, Fn, If, Loop, float, fract, getViewPosition, screenCoordinate, uniform, vec2, vec3 } = TSL;
  const origin = uniform(new Vector3()), forward = uniform(new Vector3());
  const projection = uniform(camera.projectionMatrixInverse);
  const reach = uniform(0);
  const edge = Math.tan(shoulderOptics.cutoff) ** 2;
  const render = Fn(([uv, depth]) => {
    const fog = float(0).toVar();
    // Depth truncates the observer ray at the first surface. The lamp's
    // central wall probe truncates the illuminated volume along its own axis.
    If(reach.greaterThan(.60), () => {
      const view = getViewPosition(uv, depth, projection).toVar();
      const path = view.length().min(7).toVar();
      const segment = path.div(steps).toVar();
      const ray = view.normalize().mul(segment).toVar();
      const pixel = screenCoordinate.xy.floor();
      const phase = fract(dot(pixel, vec2(.75487766, .56984029))).mul(.70).add(.15);
      Loop(steps, ({ i }) => {
        const sample = ray.mul(float(i).add(phase)).sub(origin).toVar();
        const axis = sample.dot(forward).toVar();
        const squared = sample.dot(sample).toVar();
        const angularSquared = squared.sub(axis.mul(axis)).max(0).div(axis.mul(axis).max(.04));
        const spill = angularSquared.smoothstep(edge * .31, edge).oneMinus();
        const core = angularSquared.mul(-26).exp().mul(.64).add(.36);
        const gate = axis.smoothstep(.25, .56)
          .mul(axis.smoothstep(reach.sub(.24), reach).oneMinus());
        fog.addAssign(core.mul(spill).mul(gate).div(squared.mul(.56).add(1)));
      });
      fog.mulAssign(segment.mul(.030));
    });
    return vec3(.80, .90, 1).mul(fog);
  });
  return {
    render,
    update() {
      const air = lamp.userData.bodycamAir;
      reach.value = air.reach;
      if (air.reach <= .60) return;
      origin.value.copy(lamp.position).applyMatrix4(camera.matrixWorldInverse);
      forward.value.copy(air.axis).transformDirection(camera.matrixWorldInverse);
    },
  };
}
