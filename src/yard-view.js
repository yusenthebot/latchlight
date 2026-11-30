import * as T from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mountYardCurtain } from "./yard-curtain.js";
import { mountYardLine } from "./yard-line-view.js";
import { yardLights } from "./yard-lights.js";
import { YARD_OFFSET, yardLayout, yardSurface } from "./yard.js";

function sign(zh, en, sub, width, height) {
  const sheet = document.createElement("canvas");
  sheet.width = 1024;
  sheet.height = 240;
  const ctx = sheet.getContext("2d");
  ctx.fillStyle = "#20433d";
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.strokeStyle = "#cfceae";
  ctx.lineWidth = 6;
  ctx.strokeRect(12, 12, 1000, 216);
  ctx.fillStyle = "#ede6c7";
  ctx.font = "bold 90px system-ui";
  ctx.fillText(zh, 31, 116, 955);
  ctx.font = "bold 47px system-ui";
  ctx.fillText(en + (sub ? "   /   " + sub : ""), 37, 189, 950);
  const map = new T.CanvasTexture(sheet);
  map.colorSpace = T.SRGBColorSpace;
  const material = new T.MeshStandardMaterial({map, emissiveMap:map, emissive:0x404438, roughness:.83});
  return new T.Mesh(new T.PlaneGeometry(width,height),material);
}

export async function loadYard(scene, props) {
  const loader = new GLTFLoader();
  const [terrain, car, curtain, line] = await Promise.all([
    loader.loadAsync("assets/yard/yard.glb"),
    loader.loadAsync("assets/yard/wagon.glb"),
    mountYardCurtain(loader),
    mountYardLine(loader),
  ]);
  const root = new T.Group();
  root.name = "Night marshalling yard";
  root.position.x = YARD_OFFSET;
  root.add(terrain.scene);
  const concrete = new Set();
  terrain.scene.traverse(node => {
    if (node.isMesh && /cast concrete|ash aggregate/i.test(node.material.name)) concrete.add(node.material);
  });
  for (const material of concrete) material.color.multiply(new T.Color(.79,.84,.92));
  const proxies = [];
  terrain.scene.traverse(node => { if (node.userData.replace_with_wagon) proxies.push(node); });
  for (const node of proxies) node.removeFromParent();
  for (const socket of yardLayout.sockets) {
    const instance = car.scene.clone(true);
    instance.position.fromArray(socket.translation);
    instance.rotation.y = socket.yaw;
    root.add(instance);
  }
  root.updateMatrixWorld(true);
  root.traverse(node => {
    if (!node.isMesh) return;
    node.castShadow = node.receiveShadow = true;
    node.userData.surface = yardSurface(node.name);
    props.addYardCollider(node);
  });
  root.add(curtain.root, line.root);
  // Mounted above the lift doors and the far gate, readable beneath a shoulder light.
  const muster = sign("集合门", "MUSTER GATE", "", 3.58, .76);
  muster.position.set(4,3.28,-16.045);
  root.add(muster);
  const lift = sign("货梯", "FREIGHT LIFT", "", 2.75, .58);
  lift.position.set(0,2.60,14.07);
  lift.rotation.y = Math.PI;
  root.add(lift);
  const platform = sign("高台　↑ 集合门", "PLATFORM", "MUSTER AHEAD", 2.36,.54);
  platform.position.set(-8.5,1.63,-17.67);
  root.add(platform);
  const shed = sign("装卸棚　← 集合门", "LOADING SHED", "MUSTER LEFT", 2.7,.62);
  shed.position.set(8.6,1.74,-17.67);
  root.add(shed);
  const sky = new T.HemisphereLight(0xc3d5ed,0x777b7d,.77);
  root.add(sky);
  const sun = new T.DirectionalLight(0xc5d5e6,1.27);
  sun.position.set(-20,34,14);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera,{left:-24,right:24,top:29,bottom:-29,near:.1,far:100});
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.mapSize.set(1024,1024);
  sun.shadow.normalBias=.025;
  sun.shadow.autoUpdate=false;
  root.add(sun,sun.target);
  // Two lamps along the covered lane separate its posts from the open platform.
  for (const p of yardLights) {
    const lamp = new T.PointLight(0xffc27a,25,9,2);
    lamp.position.set(p.x - YARD_OFFSET,p.y,p.z);
    root.add(lamp);
  }
  const factoryDensity = scene.fog.density;
  const factoryFog = scene.fog.color.clone();
  const factoryEnv = scene.environmentIntensity;
  let shown = false, nextShadow = 0;
  return {
    curtain: curtain.update,
    line: line.update,
    lineHandPoint: line.handPoint,
    show(active) {
      if (active === shown) return;
      shown = active;
      props.showFactory(!active);
      scene.environmentIntensity = active ? .31 : factoryEnv;
      scene.fog.density = active ? .013 : factoryDensity;
      if (active) {
        scene.fog.color.setHex(0x626d77);
        scene.add(root);
        sun.shadow.needsUpdate = true;
        nextShadow = 0;
      } else {
        scene.fog.color.copy(factoryFog);
        curtain.update(null, 0);
        line.update(null, 0);
        root.removeFromParent();
      }
    },
    shadows(now) {
      if (shown && now >= nextShadow) {
        nextShadow = now + 1/14;
        sun.shadow.needsUpdate = true;
      }
    },
  };
}
