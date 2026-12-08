import { TSL, Vector3 } from "three/webgpu";
import { shoulderOptics } from "./shoulder-beam.js";

export function createBodycamScatter(camera, lamp, steps) {
  const { Fn, If, Loop, float, getViewPosition, uniform, vec3 } = TSL;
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
      const segment = view.length().min(7).div(steps).toVar();
      const ray = view.normalize().mul(segment).toVar();
      Loop(steps, ({ i }) => {
        const sample = ray.mul(float(i).add(.5)).sub(origin).toVar();
        const axis = sample.dot(forward).toVar();
        const squared = sample.dot(sample);
        const radial = squared.sub(axis.mul(axis)).max(0).div(axis.mul(axis).max(.04));
        const beam = radial.smoothstep(0, edge).oneMinus();
        const gate = axis.smoothstep(.30, .63).mul(axis.smoothstep(reach.sub(.27), reach).oneMinus());
        fog.addAssign(beam.mul(gate).div(squared.mul(.68).add(1)));
      });
      fog.mulAssign(segment.mul(.017));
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
