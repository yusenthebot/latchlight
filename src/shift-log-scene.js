import * as T from "three/webgpu";
import { logBoard } from "./shift-log.js";

// A carbon-copy shift sheet under the brass clamp, drawn once at room creation.
export function mountShiftLog(scene) {
  const paper = document.createElement("canvas");
  paper.width = 768; paper.height = 864;
  const g = paper.getContext("2d");
  const tone = g.createLinearGradient(0, 0, 670, 864);
  tone.addColorStop(0, "#aa986e");
  tone.addColorStop(0.19, "#e4d6b1");
  tone.addColorStop(0.77, "#d2c39d");
  tone.addColorStop(1, "#a88e67");
  g.fillStyle = tone;
  g.fillRect(0, 0, 768, 864);
  g.translate(45, 0);
  g.fillStyle = "#4b4a3b";
  g.font = "bold 23px monospace";
  g.fillText("MAINTENANCE    /    SHIFT RECORD", 0, 103);
  g.font = "bold 84px serif";
  g.fillText("Shift handover", 0, 208);
  g.fillRect(0, 238, 674, 5);
  g.font = "bold 38px sans-serif";
  g.fillText("Standby power is down.", 0, 310);
  g.font = "29px serif";
  g.fillText("Next shift: restore power in the workshop.", 0, 373);
  g.fillText("Spare packs are on the Receiving cart.", 0, 431);
  g.fillText("When the bell rang, footsteps came to the door.", 0, 489);
  g.strokeStyle = "#756f5d";
  g.lineWidth = 2;
  g.strokeRect(0, 538, 672, 226);
  g.fillStyle = "#574f3e";
  g.font = "bold 35px serif";
  g.fillText("Office", 19, 647);
  g.fillText("Assembly", 236, 647, 150);
  g.fillText("Receiving", 481, 647, 166);
  g.font = "29px serif";
  g.fillText("Spares", 510, 706);
  for (const x of [150, 388]) {
    g.beginPath();
    g.moveTo(x, 634); g.lineTo(x + 59, 634);
    g.lineTo(x + 44, 625); g.moveTo(x + 59, 634); g.lineTo(x + 44, 644);
    g.stroke();
  }
  g.strokeStyle = "#8a4836";
  g.lineWidth = 4;
  g.beginPath(); g.ellipse(557, 692, 74, 35, -0.1, 0, Math.PI * 2); g.stroke();
  g.fillStyle = "#625a46";
  g.font = "23px monospace"; g.fillText("23:40    /    FILE COPY", 6, 818);
  const map = new T.CanvasTexture(paper);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  const board = new T.Group();
  board.name = "Duty office shift record";
  board.rotation.y = -Math.PI / 2;
  board.position.set(logBoard.x, logBoard.y, logBoard.z);
  function part(w,h,d,y,z,material) {
    const mesh = new T.Mesh(new T.BoxGeometry(w,h,d), material);
    mesh.position.set(0, y, z);
    board.add(mesh);
  }
  part(0.83,0.96,0.036,0,-0.022,new T.MeshStandardMaterial({color:0x4e4437,roughness:0.9}));
  const ink = new T.MeshStandardMaterial({map,roughness:0.95,emissiveMap:map,emissive:0x32302a});
  board.add(new T.Mesh(new T.PlaneGeometry(0.77,0.87),ink));
  part(0.33,0.052,0.027,0.421,0.018,new T.MeshStandardMaterial({color:0x797363,metalness:0.58,roughness:0.54}));
  scene.add(board);
}
