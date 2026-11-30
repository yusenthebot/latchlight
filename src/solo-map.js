import { DOOR, FLOORS, FURNITURE, RADIO, RISE, STAIRS, WALLS, houseArea } from "./solo-layout.js";
import { englishHud } from "./hud-english.js";

const roomLabels = [
  [
    [-1.6,5.7,-1,"门厅","Entrance hall"], [-2.1,.5,-1,"公共休息室","Common room"],
    [-.5,-4.8,-1,"备餐间","Pantry"], [4.2,1.5,1,"东侧楼梯","East stairs"],
  ],
  [
    [-2.5,-5.3,-1,"布草间","Linen room"], [-3.5,-.6,-1,"宿舍","Sleeping quarters"],
    [-4.1,5.2,-1,"值班室","Duty room"], [4.2,-2.1,1,"东侧楼梯","East stairs"],
  ],
];
export function drawHouseMap(canvas, player, yaw, doorOpen, en) {
  const ctx = canvas.getContext("2d"), w = canvas.width, h = canvas.height;
  ctx.fillStyle = "#121919";
  ctx.fillRect(0,0,w,h);
  const upper = player.y >= RISE*.56, floor = upper ? RISE : 0;
  const scale = Math.min((h-110)/15.2,(w-72)/11.3);
  const x = n => w*.5 + n*scale, z = n => h*.51+n*scale;
  const rect = block => ctx.fillRect(x(block.x-block.w/2),z(block.z-block.d/2),block.w*scale,block.d*scale);
  ctx.fillStyle = "#384342";
  FLOORS.filter(b => Math.abs(b.y+b.h/2-floor)<.2).forEach(rect);
  ctx.fillStyle = "#63706c";
  FURNITURE.filter(b => Math.abs(b.y-b.h/2-floor)<.35).forEach(rect);
  ctx.fillStyle = "#b8bbb0";
  WALLS.filter(b => b.y-b.h/2<floor+1 && b.y+b.h/2>floor+1).forEach(rect);
  ctx.strokeStyle = "#9a9c8f";
  ctx.lineWidth = 1;
  for(let i=0;i<14;i++) {
    const line = z(2.9-i*.43);
    ctx.beginPath();ctx.moveTo(x(3.25),line);ctx.lineTo(x(5.28),line);ctx.stroke();
  }
  if (w >= 500) {
    ctx.font="14px system-ui";
    for (const [px,pz,side,zh,text] of roomLabels[Number(upper)]) {
      const edge=x(side*5.65), lineY=z(pz);
      ctx.strokeStyle="#74837b88"; ctx.lineWidth=1;
      ctx.beginPath(); ctx.moveTo(edge,lineY); ctx.lineTo(x(px),lineY); ctx.stroke();
      ctx.fillStyle="#bcc7bc"; ctx.textAlign=side<0 ? "right" : "left";
      ctx.fillText(en ? text : zh,edge+8*side,lineY+4,Math.max(38,w/2-5.65*scale-12));
    }
  }
  const goal = upper ? RADIO : doorOpen ? {x:(STAIRS.minX+STAIRS.maxX)/2,z:STAIRS.near-.2} : DOOR;
  ctx.fillStyle = "#efb67b";
  ctx.fillRect(x(goal.x)-4,z(goal.z)-4,8,8);
  ctx.save();
  ctx.translate(x(player.x),z(player.z));ctx.rotate(-yaw);
  ctx.fillStyle="#83d0bb";ctx.beginPath();ctx.moveTo(0,-9);ctx.lineTo(6,6);ctx.lineTo(-6,6);ctx.fill();ctx.restore();
  ctx.font = "18px system-ui";ctx.fillStyle="#e2e2d6";ctx.textAlign="center";
  const place=houseArea(player);
  ctx.fillText(en ? englishHud(place) : place,w/2,27);
  ctx.font = "15px system-ui";ctx.fillStyle="#efb67b";
  ctx.fillText(upper ? (en?"Objective · Duty room radio":"目标 · 值班室电台") :
    doorOpen ? (en?"Objective · East stairs to 2F":"目标 · 沿东侧楼梯上楼") :
      (en?"Objective · Fire door latch":"目标 · 防火门门闩"),w/2,h-14);
}
