import * as T from "three/webgpu";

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
  const light=new RoomHemisphere(0xa8bdcc,0x594c40,.21);
  light.returnLevel=returnLevel;
  return light;
}
