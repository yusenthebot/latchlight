import { seededRandom } from "./seeded-random.js";

export function dutyBoard(c, w, h) {
  const r = seededRandom(61318);
  c.fillStyle = "#927050";
  c.fillRect(0, 0, w, h);
  for (let k = 0; k < 10000; k++) {
    c.fillStyle = k % 2 ? "#d2b08648" : "#523b2c50";
    c.fillRect(r() * w, r() * h, 1 + r() * 4, 1 + r() * 2);
  }
  const sheets = [
    {x:42,y:29,rot:-.032,color:"#d6c5a3",title:"NIGHT ROSTER",sub:"RESIDENT SERVICES   /   WEEK 24",head:["DATE","PORTER"],rows:[["MON 03","A. WEBB"],["TUE 04","T. MOSS"],["WED 05","A. WEBB"],["THU 06","J. KING"],["FRI 07","T. MOSS"],["SAT 08","M. CROSS"],["SUN 09","A. WEBB"]],foot:"Relief signs in at the desk."},
    {x:276,y:77,rot:.04,color:"#e2d7b7",title:"WARD ROUNDS",sub:"EAST WING   /   DUTY SHEET",head:["TIME","LOCATION"],rows:[["21:30","Laundry"],["22:00","Stores"],["23:15","Stair door"],["00:30","Infirmary"],["01:15","Dormitory"],["02:00","Duty desk"]],foot:"Return keys before daylight."},
    {x:501,y:32,rot:-.026,color:"#c6d0b9",title:"EXTENSIONS",sub:"INTERNAL TELEPHONE DIRECTORY",head:["LINE","DESK"],rows:[["02","Duty office"],["12","Porter"],["14","Laundry"],["18","Boiler room"],["22","Infirmary"],["31","Night staff"]],foot:"Dial 0 for the switchboard."},
  ];
  for (const sheet of sheets) {
    c.save(); c.translate(sheet.x, sheet.y); c.rotate(sheet.rot);
    c.shadowColor = "#30251a96"; c.shadowBlur = 5; c.shadowOffsetY = 4;
    c.fillStyle = sheet.color; c.fillRect(0,0,221,378);
    c.shadowBlur = c.shadowOffsetY = 0; c.shadowColor = "transparent";
    c.fillStyle = "#374139"; c.font = "bold 24px Georgia, serif"; c.fillText(sheet.title, 13, 48, 196);
    c.font = "9px monospace"; c.fillText(sheet.sub,13,64,196);
    c.fillRect(13,75,195,2); c.font = "bold 11px monospace";
    c.fillText(sheet.head[0],15,94); c.fillText(sheet.head[1],91,94);
    sheet.rows.forEach(([a,b],i) => {
      const y = 116+i*27;
      c.fillStyle = "#535c4f"; c.fillRect(14, y+6, 193, .8);
      c.font = "12px monospace"; c.fillText(a, 16, y);
      c.font = "italic 15px Georgia,serif"; c.fillText(b, 89, y);
    });
    c.font = "italic 12px Georgia,serif"; c.fillText(sheet.foot, 13, 348, 195);
    c.save(); c.translate(111,11); c.fillStyle="#3b3028"; c.beginPath(); c.arc(1.3,1.8,4.2,0,Math.PI*2); c.fill();
    c.fillStyle="#92543a"; c.beginPath(); c.arc(0,0,3.9,0,Math.PI*2); c.fill(); c.restore();
    c.restore();
  }
}

export function timeCards(c,w,h) {
  const r=seededRandom(518);
  c.fillStyle="#413e31";c.fillRect(0,0,w,h);
  for(let j=0;j<3;j++) for(let i=0;i<2;i++) {
    const x=8+i*(w/2), y=8+j*(h/3);
    c.save();c.translate(x+3*r(),y);c.rotate((r()-.5)*.034);
    c.fillStyle=j%2?"#d2be93":"#cfc6ab";c.fillRect(0,0,w/2-20,h/3-2);
    c.fillStyle="#45504c";c.font="bold 15px monospace";c.fillText("EAST WING",8,19);
    c.font="12px monospace";c.fillText(["WEBB","MOSS","KING","CROSS","FINCH","SHAW"][j*2+i],8,35);
    c.strokeStyle="#867959";for(let k=0;k<3;k++)c.strokeRect(6+k*30,40,30,12);
    c.restore();
  }
}

export function handoverSlip(c,w,h) {
  c.fillStyle="#dfd1ad";c.fillRect(0,0,w,h);c.fillStyle="#3e4840";
  c.font="bold 19px Georgia,serif";c.fillText("SHIFT HANDOVER",13,30,w-26);
  c.font="10px monospace";c.fillText("NIGHT WATCH   /   FORM 06",14,46);
  c.lineWidth=1;c.strokeStyle="#8c8a75";
  for(let l=0;l<6;l++){c.beginPath();c.moveTo(14,59+l*25);c.lineTo(w-13,59+l*25);c.stroke();}
  c.beginPath();c.moveTo(57,59);c.lineTo(57,184);c.stroke();
  c.font="italic 13px Georgia,serif";c.fillStyle="#676352";
  for(const [k,line] of ["22:10   Service door","22:45   Linen check","23:20   Spare keys"].entries())c.fillText(line,17,77+k*25);
  c.font="9px monospace";c.fillText("FILE AT THE DUTY DESK",15,h-19);
}
