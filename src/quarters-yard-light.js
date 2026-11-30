import * as T from "three/webgpu";

// The window openings share one distant view cut from the licensed factory
// panorama. A turn changes the view; moving a few cm never moves the skyline.
export function eveningYard(image) {
  const canvas=document.createElement("canvas");
  canvas.width=2048; canvas.height=1024;
  const ctx=canvas.getContext("2d");
  ctx.drawImage(image,0,0,canvas.width,canvas.height);
  const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
  const data=pixels.data, curve=new Float32Array(256);
  for(let i=0;i<curve.length;i++) curve[i]=255*(.012+.47*(i/255)**1.62);
  for(let i=0;i<data.length;i+=4) {
    const r=data[i],g=data[i+1],b=data[i+2], y=(54*r+183*g+19*b)>>8;
    const v=curve[y];
    data[i]=v*.76+(r-y)*.12;
    data[i+1]=v*.95+(g-y)*.12;
    data[i+2]=v*1.21+(b-y)*.12;
  }
  ctx.putImageData(pixels,0,0);
  // These are existing upper-floor window frames in the original 4096×2048
  // scan. A few interior bay lights give scale to the dark yard.
  ctx.scale(canvas.width/4096,canvas.height/2048);
  for(const [x,y,w,h,slope,colour] of [
    [277,814,30,29,-2,"#a58b64"], [330,811,27,29,-2,"#cfaa72"],
    [584,807,32,29,2,"#786f56"], [1153,927,8,25,0,"#a79872"],
  ]) {
    ctx.save();ctx.translate(x,y);ctx.transform(1,slope/w,0,1,0,0);
    ctx.fillStyle=colour;ctx.fillRect(0,0,w,h);
    ctx.fillStyle="#3e4341";ctx.fillRect(w*.47,0,2,h);ctx.fillRect(0,h*.62,w,2);
    ctx.restore();
  }
  const texture=new T.CanvasTexture(canvas);
  texture.colorSpace=T.SRGBColorSpace;
  texture.wrapS=T.RepeatWrapping;
  const {cameraPosition,positionWorld,equirectUV,vec2}=T.TSL;
  const direction=positionWorld.sub(cameraPosition).normalize();
  const uv=equirectUV(direction).add(vec2(.105,0));
  const material=new T.MeshBasicNodeMaterial({side:T.DoubleSide,fog:false});
  material.colorNode=T.TSL.texture(texture,uv).rgb;
  return material;
}
