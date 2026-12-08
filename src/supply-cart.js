import * as T from "three/webgpu";
import { STORES_CART } from "./annex.js";
import { PACK } from "./chapter.js";
import { CORRIDOR_CART, FURNITURE } from "./solo-layout.js";

// The cart's middle shelf is 0.773 m high in the source scan, scaled to a 1.32 m cart.
const shelfY = (0.773 - 0.00232) * STORES_CART.height / 1.37738;
const restingX = 0.44;
const railHeight = 0.108;

// The solo cart's shelf dressing is authored in world coordinates. Attach it
// before binding the cart so its existing shelf pose follows the rigid body.
export function bindUtilityCart(physics, root, ...cargo) {
  for (const item of cargo) root.attach(item);
  // The layout's static solver and minimap keep references to this box.
  const obstacle = FURNITURE.find(body => body.id === CORRIDOR_CART.id);
  return physics.bindCart(root, CORRIDOR_CART, obstacle);
}

function claimSlip(id, issued) {
  const paper = document.createElement("canvas");
  paper.width = 512;
  paper.height = 192;
  const g = paper.getContext("2d");
  const wash = g.createLinearGradient(0,0,512,192);
  wash.addColorStop(0,"#b8a67d");
  wash.addColorStop(0.32,"#e0cfaa");
  wash.addColorStop(1,"#cbba98");
  g.fillStyle = wash; g.fillRect(0,0,512,192);
  g.fillStyle = "#393b33"; g.font = "bold 81px monospace";
  g.fillText("0" + (id + 1), 17, 122);
  g.fillRect(134, 22, 2, 146);
  g.font = "bold 42px serif"; g.fillText("SPARES",154,68);
  g.font = "20px monospace"; g.fillText("STORES  /  RECEIVING",155,155);
  g.save();
  g.translate(192,105); g.rotate(-0.035);
  g.strokeStyle = g.fillStyle = issued ? "#903f2e" : "#40534b";
  g.lineWidth = 3; g.strokeRect(-38,-26,156,45);
  g.font = "bold 32px serif"; g.fillText(issued ? "ISSUED" : "PENDING",-30,8);
  g.restore();
  const map = new T.CanvasTexture(paper);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return new T.MeshStandardMaterial({map, roughness:0.95, emissiveMap:map, emissive:0x29261e});
}

function foldedTray() {
  // One folded steel sheet forms the base, label face and rolled pull lip.
  const edge = [[-0.26,0.004],[0.248,0.004],[0.248,0.164],
    [0.276,0.171],[0.283,0.165],[0.283,0.146]];
  const xyz = [];
  for (let i=1; i<edge.length; i++) {
    const [x,y] = edge[i-1], [u,v] = edge[i];
    const left = -0.19, right = 0.19;
    xyz.push(x,y,left, x,y,right, u,v,right, x,y,left, u,v,right, u,v,left);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position",new T.Float32BufferAttribute(xyz,3));
  geometry.computeVertexNormals();
  return geometry;
}

export function mountSupplyPacks(scene, template) {
  const model = template.clone(true);
  const bounds = new T.Box3().setFromObject(model);
  const center = bounds.getCenter(new T.Vector3());
  const scale = 0.27 / (bounds.max.y - bounds.min.y);
  model.scale.setScalar(scale);
  model.position.set(-center.x*scale,-bounds.min.y*scale,-center.z*scale);
  const cart = new T.Group();
  cart.position.set(STORES_CART.x,shelfY,STORES_CART.z);
  cart.rotation.y = STORES_CART.yaw;
  scene.add(cart);
  const steel = new T.MeshStandardMaterial({color:0x79746a,metalness:0.48,
    roughness:0.67,side:T.DoubleSide});
  // The scanned tray has an 8 cm raised rim. The runners clear it throughout the stroke.
  const rail = new T.Mesh(new T.BoxGeometry(0.50,railHeight,0.83),
    new T.MeshStandardMaterial({color:0x514c3d,metalness:0.42,roughness:0.79}));
  rail.position.set(restingX,railHeight/2,0);
  cart.add(rail);
  const pan = foldedTray(), face = new T.PlaneGeometry(0.344,0.133);
  const drawers = [0,1].map(id=>{
    const tray = new T.Mesh(pan,steel);
    tray.name = "Supply tray " + id;
    tray.position.set(restingX,railHeight,id ? 0.216 : -0.216);
    cart.add(tray);
    const pack = new T.Group();
    pack.name = "Crew spares " + id;
    pack.add(model.clone(true));
    pack.rotation.y = Math.PI / 2;
    pack.position.y = 0.006;
    tray.add(pack);
    const slips = [false,true].map(issued=>{
      const slip = new T.Mesh(face,claimSlip(id,issued));
      slip.name = (issued ? "Issue slip " : "Pending slip ") + id;
      slip.rotation.y = Math.PI / 2;
      slip.position.set(0.25,0.086,0);
      slip.visible = !issued;
      tray.add(slip);
      return slip;
    });
    return {id,tray,pack,slips,target:restingX};
  });
  function setState(collected, players, snap = false) {
    for (const drawer of drawers) {
      const {id,tray,pack,slips} = drawer;
      const taken = collected.includes(id);
      const player = players.find(p=>p.id===id);
      const fraction = taken ? 0 : Math.min(1,(player?.looting || 0)/PACK.searchTime);
      drawer.target = restingX + 0.285 * T.MathUtils.smoothstep(fraction,0,0.85);
      if (snap) tray.position.x = drawer.target;
      pack.visible = slips[0].visible = !taken;
      slips[1].visible = taken;
    }
  }
  function update(dt) {
    for (const {tray,target} of drawers) {
      const gap = target - tray.position.x;
      if (gap) tray.position.x = Math.abs(gap)<0.0002 ? target :
        T.MathUtils.damp(tray.position.x,target,18,dt);
    }
  }
  function handlePoint(id, point) {
    return drawers[id].tray.localToWorld(point.set(0.28,0.164,0));
  }
  return {setState,update,handlePoint};
}
