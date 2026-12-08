import * as T from "three/webgpu";
import { ticketPresses, pressTime } from "./dispatch.js";
import { RECORDS_RACK } from "./annex.js";
import { propBounds } from "./prop-bounds.js";

export function mountDispatch(root) {
  const enamel = new T.MeshStandardMaterial({
    color: 0x404b46,
    roughness: 0.68,
    metalness: 0.38,
  });
  const iron = new T.MeshStandardMaterial({
    color: 0x312f29,
    roughness: 0.76,
    metalness: 0.5,
  });
  function block(parent, mat, w, h, d, x, y, z) {
    const m = new T.Mesh(new T.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }
  function sheet(parent, w, h, x, y, z, name) {
    const paper = document.createElement("canvas");
    paper.width = 896;
    paper.height = 576;
    const g = paper.getContext("2d"),
      texture = new T.CanvasTexture(paper);
    texture.colorSpace = T.SRGBColorSpace;
    texture.anisotropy = 4;
    const material = new T.MeshStandardMaterial({
      map: texture,
      emissiveMap: texture,
      emissive: 0x494437,
      roughness: 0.92,
    });
    const mesh = new T.Mesh(new T.PlaneGeometry(w, h), material);
    mesh.position.set(x, y, z);
    mesh.name = name;
    parent.add(mesh);
    return (heading, large, one, two, stamp) => {
      g.fillStyle = "#c8bea4";
      g.fillRect(0, 0, 896, 576);
      g.fillStyle = "#3e4844";
      g.fillRect(14, 14, 868, 95);
      g.fillStyle = "#eee7cf";
      g.font = "bold 55px system-ui";
      g.fillText(heading, 38, 83, 817);
      g.fillStyle = "#29332f";
      g.font = "bold 110px system-ui";
      g.fillText(large, 39, 260, 815);
      g.fillStyle = "#716d5d";
      g.fillRect(38, 297, 817, 3);
      g.fillStyle = "#302f2a";
      g.font = "bold 46px system-ui";
      g.fillText(one, 38, 387, 817);
      g.fillText(two, 38, 475, 817);
      if (stamp) {
        g.save();
        g.translate(716, 240);
        g.rotate(-0.09);
        g.strokeStyle = g.fillStyle = "#883c2d";
        g.lineWidth = 5;
        g.strokeRect(-105, -55, 209, 85);
        g.font = "bold 58px system-ui";
        g.fillText(stamp, -90, 12, 179);
        g.restore();
      }
      texture.needsUpdate = true;
    };
  }
  // Clip the docket to the back of the existing rack, facing the case.
  const board=new T.Group();
  const rack=RECORDS_RACK, depth=propBounds.worn_metal_rack[1]*rack.height+0.012;
  board.position.set(rack.x-depth*Math.sin(rack.yaw),0,rack.z-depth*Math.cos(rack.yaw));
  board.rotation.y=rack.yaw+Math.PI;root.add(board);
  block(board,enamel,0.91,0.61,0.045,0,1.23,0);
  for(const x of [-0.3,0.3])block(board,iron,0.045,0.077,0.061,x,1.535,0);
  const note = sheet(board, 0.86, 0.55, 0, 1.23, 0.024, "Case dispatch docket");
  const presses = ticketPresses.map(({ z, code }) => {
    const wall = new T.Group();
    wall.position.set(6.16, 1.32, z);
    wall.rotation.y = Math.PI / 2;
    root.add(wall);
    block(wall, enamel, 0.87, 0.81, 0.125, 0, 0, 0);
    const paint = sheet(wall, 0.8, 0.52, 0, 0.105, 0.065, "Receiving counterfoil " + code);
    const lever = new T.Group();
    lever.name = "Dispatch press " + code;
    lever.position.set(0, -0.25, 0.11);
    wall.add(lever);
    block(lever, iron, 0.045, 0.035, 0.14, 0, 0, 0.06);
    block(lever, enamel, 0.31, 0.055, 0.055, 0, 0, 0.13);
    return { paint, lever };
  });
  let lastManifest = -1,
    lastPosted;
  return (cargo) => {
    const t = cargo?.dispatch;
    if (!t) return;
    if (lastManifest !== t.manifest || lastPosted !== t.posted) {
      lastManifest = t.manifest;
      lastPosted = t.posted;
      const status =
        t.posted === null ? "" : t.posted === t.manifest ? "FILED" : "VOID";
      note(
        "PARTS STORES  /  CASE DISPATCH",
        "No. " + ticketPresses[t.manifest].code,
        "Match the slip on Receiving’s west wall.",
        "Moving an unfiled case trips the bell.",
        status,
      );
      presses.forEach(({ paint }, i) =>
        paint(
          "RECEIVING  /  DISPATCH PRESS",
          "No. " + ticketPresses[i].code,
          "Match the number on the case docket.",
          "One slip per case. Check before pressing.",
          i === t.posted ? status : "",
        ),
      );
    }
    presses.forEach(
      ({ lever }, i) =>
        (lever.rotation.x =
          t.posted === i
            ? 0.85
            : t.press === i
              ? 0.85 * Math.min(1, t.elapsed / pressTime)
              : 0),
    );
  };
}
