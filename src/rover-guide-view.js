import * as T from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { makeContactShadow } from "./infected-shadow.js";
import { ROVER_ROUTE, roverDeckHeight } from "./rover-guide.js";
import { floorAt } from "./route.js";

export async function mountRoverGuide(scene, audio) {
  const loader = new GLTFLoader();
  const [robotFile, dockFile] = await Promise.all(
    ["rover-unit", "rover-dock"].map(name => loader.loadAsync("assets/" + name + "/service.glb")),
  );
  const robot = robotFile.scene, dock = dockFile.scene;
  robot.name = "Rover";
  dock.name = "ROVER charging dock";
  const berth = ROVER_ROUTE[0];
  dock.position.set(berth.x, floorAt(berth.x, berth.z), berth.z);
  const head = robot.getObjectByName("RoverHead");
  const restHead = head.quaternion.clone();
  let lastFrame = 0;
  let lamp;
  for (const assembly of [robot, dock]) assembly.traverse(mesh => {
    if (!mesh.isMesh) return;
    mesh.castShadow = mesh.receiveShadow = true;
    if (mesh.material.name === "M_DockGuide") lamp = mesh.material;
  });
  robot.add(makeContactShadow());
  scene.add(dock, robot);
  let prior, current;
  function clear() {
    robot.visible = dock.visible = false;
    prior = current = null;
    audio.roverMotor(null);
  }
  clear();
  function frame(next, advanced) {
    if (!next) {
      if (current) clear();
      return;
    }
    if (advanced || !current) {
      prior = current ?? next;
      lastFrame = performance.now();
    }
    current = next;
    robot.visible = dock.visible = true;
  }
  function update(t) {
    if (!current) return;
    const x = T.MathUtils.lerp(prior.x, current.x, t), z = T.MathUtils.lerp(prior.z, current.z, t);
    const angle = current.yaw - prior.yaw;
    const yaw = prior.yaw + t * Math.atan2(Math.sin(angle), Math.cos(angle));
    const distance = Math.hypot(x - berth.x, z - berth.z);
    const deck = roverDeckHeight(x,z);
    robot.position.set(x, floorAt(x, z) + deck, z);
    robot.rotation.y = yaw;
    head.quaternion.copy(restHead);
    head.rotateY(T.MathUtils.lerp(prior.headYaw, current.headYaw, t));
    if (lamp) lamp.emissiveIntensity = distance < .5 ? .9 : .19;
    audio.roverMotor(performance.now() - lastFrame < 400 && (current.phase === "travel" || current.phase === "turn") ? robot.position : null,
      current.speed);
  }
  return { clear, frame, update };
}

export function roverHint(phase) {
  if (phase === "wait") return "ROVER 在等人，和搭档跟上";
  if (phase === "yield") return "给 ROVER 让路，或沿货梯牌先走";
  if (phase === "parked") return "ROVER 已到梯口，两人在货梯内集合";
  return "跟随 ROVER 穿过装配间，前往货梯";
}
