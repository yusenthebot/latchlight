// The inspector's shoulder light follows the wearer's look, independently of the weapon.
import * as T from "three/webgpu";

import { lampAngle, lampRange, setBeamDirection, setShoulderOrigin } from "./shoulder-beam.js";

// Ease the inverse-square falloff only within reach of the inspection lamp.
// At two metres the stock falloff is exact. Other light sources retain their own response.
class InspectionBeamNode extends T.SpotLightNode {
  getSpotAttenuation(builder, angleCosine) {
    let cone = super.getSpotAttenuation(builder, angleCosine);
    if(this.light.userData.quartersBeam) {
      // A shallow reflector and a slightly off-centre LED leave a tighter
      // oval hot spot on the surface. The field and spill share its one shadow.
      const uv=this.getLightCoord(builder).xy.sub(T.TSL.vec2(.515,.485)).mul(T.TSL.vec2(2.02,2.28));
      const spread=angleCosine.oneMinus();
      const core=uv.dot(uv).mul(-6.1).exp().mul(.80);
      const spill=spread.mul(-11).exp().mul(.20);
      cone=core.add(spill).mul(T.TSL.smoothstep(Math.cos(.65),Math.cos(.49),angleCosine));
    }
    const ray = this.getLightVector(builder);
    const squaredRange = ray.dot(ray).max(.01);
    const near = T.TSL.smoothstep(0, 4, squaredRange).oneMinus();
    return cone.mul(squaredRange.div(squaredRange.add(near.mul(2.25))));
  }
}
class InspectionBeam extends T.SpotLight {}
InspectionBeam.registerNode(InspectionBeamNode);

export function inspectionLamp(scene, showFixture = false, quartersBeam = false) {
  const light = new InspectionBeam(quartersBeam ? 0xeff1e6 : 0xffefcf, 0, lampRange, quartersBeam?.65:lampAngle, 0.7, 2);
  light.userData.quartersBeam=quartersBeam;
  light.name = "Shoulder inspection lamp";
  light.castShadow = true;
  light.shadow.mapSize.set(512, 512);
  light.shadow.camera.near = 0.07;
  light.shadow.bias = -0.00018;
  light.shadow.normalBias = 0.007;
  light.shadow.autoUpdate = false;
  scene.add(light, light.target);

  let housing, lens;
  if (showFixture) {
    housing = new T.Group();
    const shell = new T.Mesh(
      new T.CylinderGeometry(0.032, 0.037, 0.074, 16),
      new T.MeshStandardMaterial({ color: 0x292c2c, metalness: 0.62, roughness: 0.45 }),
    );
    shell.rotation.x = Math.PI / 2;
    shell.position.z = 0.041;
    lens = new T.Mesh(
      new T.CircleGeometry(0.028, 20),
      new T.MeshBasicMaterial({ color: 0x403f36 }),
    );
    lens.rotation.y = Math.PI;
    housing.add(shell, lens);
    housing.visible = false;
    scene.add(housing);
  }
  let nextShadow = 0;
  function update(origin, yaw, pitch, enabled, time) {
    if (housing) housing.visible = !!origin;
    if (!origin || (!enabled && !housing)) {
      light.intensity = 0;
      nextShadow = 0;
      return;
    }
    if (housing) light.position.copy(origin);
    else setShoulderOrigin(light.position, origin.x, origin.y, origin.z, yaw);
    setBeamDirection(light.target.position, yaw, pitch).add(light.position);
    if (housing) {
      housing.position.copy(light.position);
      housing.rotation.set(pitch, yaw, 0, "YXZ");
      lens.material.color.setHex(enabled ? 0xfff2d6 : 0x403f36);
    }
    light.intensity = enabled ? (quartersBeam?66:90) : 0;
    if (!enabled) nextShadow = 0;
    else if (time >= nextShadow) {
      light.shadow.needsUpdate = true;
      nextShadow = time + 1 / 24;
    }
  }
  return { update };
}
