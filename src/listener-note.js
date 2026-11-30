import * as T from "three/webgpu";

// A torn packing slip taped beside the west entrance to Spare Parts.
export function mountListenerNote(parent) {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 376;
  const g = canvas.getContext("2d");
  g.beginPath();
  g.moveTo(25,30);
  g.lineTo(615,23);
  g.lineTo(620,339);
  for (let x=617;x>=25;x-=6)
    g.lineTo(x,344 + Math.sin(x*1.13)*2.4 + Math.cos(x*.67)*2);
  g.closePath();
  const stock = g.createLinearGradient(20,0,623,318);
  for (const [at,color] of [[0,"#a99268"],[.36,"#d3c49f"],[.49,"#cbb895"],[.50,"#aa9572"],[.52,"#d4c19f"],[1,"#bbaa82"]])
    stock.addColorStop(at,color);
  g.fillStyle = stock;
  g.fill();
  g.save();
  g.clip();
  g.fillStyle="rgba(69,50,27,.095)";
  for(let i=1;i<2200;i++){
    const x=((i*2654435761)>>>0)%640, y=((i*2246822519)>>>0)%376;
    g.fillRect(x,y,1+i%4,1);
  }
  g.translate(53,58);
  g.rotate(-.018);
  g.fillStyle="#594d3c";
  g.font="22px monospace";
  g.fillText("备件领用联    /    STORES COPY",0,14);
  g.fillRect(0,26,530,2);
  g.fillStyle="#302d26";
  g.font='bold 57px "Kaiti SC",serif';
  g.fillText("脚步放轻。",0,106);
  g.font='42px "Kaiti SC",serif';
  g.fillText("他听见就会跟过去。",0,165);
  g.font="italic 33px Georgia,serif";
  g.fillText("Tread softly.",0,221);
  g.fillText("He follows the sound.",0,262);
  g.restore();
  for(const [x,y,a] of [[71,28,-.24],[549,26,.19]]){
    g.save();g.translate(x,y);g.rotate(a);
    g.fillStyle="rgba(169,151,106,.87)";
    g.fillRect(-43,-12,87,27);
    g.fillStyle="rgba(232,218,169,.21)";
    g.fillRect(-39,-9,78,2);g.restore();
  }
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  const note = new T.Mesh(new T.PlaneGeometry(.78,.46),
    new T.MeshStandardMaterial({map, alphaTest:.25, roughness:.92}));
  note.name="Spare Parts warning";
  note.rotation.set(0,-Math.PI/2,0);
  note.rotateZ(-.038);
  note.position.set(25.855,1.52,-18.85);
  parent.add(note);
}
