import * as T from "three/webgpu";
import { shoulderOptics } from "./shoulder-beam.js";

// The illuminated upholstery and floor below the common-room pendant form a
// broad warm source. Its influence ends below the slab and at the fire wall.
export const commonReturn={x:-1.83,y:.94,z:.08,rx:2.69,ry:1.98,rz:2.31};
const wallBack=-1.67, wallFront=-1.51;

export function commonReturnAt(p) {
  const b=commonReturn;
  const radius=((p.x-b.x)/b.rx)**2+((p.y-b.y)/b.ry)**2+((p.z-b.z)/b.rz)**2;
  const pool=Math.max(0,1-radius);
  const t=Math.max(0,Math.min(1,(p.z-wallBack)/(wallFront-wallBack)));
  return pool*pool*t*t*(3-2*t);
}

class RoomHemisphereNode extends T.HemisphereLightNode {
  setup(builder) {
    super.setup(builder);
    const {vec3,positionWorld,normalWorld}=T.TSL, b=commonReturn;
    const relative=positionWorld.sub(vec3(b.x,b.y,b.z));
    const local=relative.mul(vec3(1/b.rx,1/b.ry,1/b.rz));
    const pool=local.dot(local).oneMinus().max(0);
    const wall=positionWorld.z.smoothstep(wallBack,wallFront);
    // A broad patch wraps softly over cheekbones and chair backs. Only the
    // indirect diffuse term receives the return, so metal and eyes gain no
    // spurious second point-source highlight.
    const side=normalWorld.dot(vec3(-.74,.10,.66)).mul(.36).add(.64);
    const energy=pool.mul(pool).mul(wall).mul(side).mul(this.light.returnLevel);
    builder.context.irradiance.addAssign(vec3(1.03,.75,.52).mul(energy));
  }
}
class RoomHemisphere extends T.HemisphereLight {}
RoomHemisphere.registerNode(RoomHemisphereNode);

export function quartersAmbient(returnLevel) {
  const light=new RoomHemisphere(0xa2b8c4,0x706759,.095);
  light.returnLevel=returnLevel;
  return light;
}

class ShoulderReturnNode extends T.HemisphereLightNode {
  setup(builder) {
    const { normalWorld, positionWorld, vec3 } = T.TSL;
    const { hit, axis, strength, tint } = this.light.userData;
    const offset = positionWorld.sub(hit);
    const distance = offset.dot(offset);
    const above = offset.dot(axis).smoothstep(-.015, .11);
    const face = normalWorld.dot(offset.negate().normalize()).mul(.49).add(.51);
    const pool = distance.mul(-1.55).exp().mul(distance.smoothstep(1.5, 3.1).oneMinus());
    builder.context.irradiance.addAssign(vec3(tint).mul(strength.mul(above).mul(face).mul(pool)));
  }
}
class ShoulderReturnLight extends T.HemisphereLight {}
ShoulderReturnLight.registerNode(ShoulderReturnNode);

export function shoulderReturn(scene) {
  const { uniform } = T.TSL;
  const light = new ShoulderReturnLight();
  const hit = uniform(new T.Vector3()), axis = uniform(new T.Vector3(0, 1, 0));
  const strength = uniform(0), tint = uniform(new T.Color());
  const led = new T.Color(shoulderOptics.color);
  light.userData = { hit, axis, strength, tint };
  scene.add(light);
  return {
    update(point, normal, albedo, level) {
      strength.value = level;
      if (level === 0) return;
      hit.value.copy(point);
      axis.value.copy(normal);
      tint.value.copy(albedo).lerp(led, .65);
    },
  };
}
