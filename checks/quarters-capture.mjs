import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const captureAudio = `
window.recordQuartersAudio=()=>{
  const destination=audio.ctx.createMediaStreamDestination();
  audio.out.connect(destination);
  const recorder=new MediaRecorder(destination.stream,{mimeType:"audio/webm;codecs=opus",audioBitsPerSecond:192000});
  const parts=[];
  const time=()=>(performance.timeOrigin+performance.now())/1000;
  recorder.ondataavailable=e=>parts.push(e.data);
  window.stopQuartersAudio=()=>new Promise((resolve,reject)=>{
    const end=time();
    recorder.onstop=()=>{
      audio.out.disconnect(destination);
      destination.stream.getTracks().forEach(track=>track.stop());
      const reader=new FileReader();
      reader.onerror=reject;
      reader.onload=()=>resolve({data:reader.result.split(",")[1],end});
      reader.readAsDataURL(new Blob(parts,{type:"audio/webm"}));
    };
    recorder.stop();
  });
  recorder.start();
  window.takeStart=performance.now()/1000;
  return time();
};
`;

export const measureGameplayAudio = `
window.startGameplayAudioMeter = async () => {
  const { ctx, out } = audio;
  const source = [
    'class GameplayMeter extends AudioWorkletProcessor {',
    'constructor() { super(); this.peak = this.clipped = this.samples = this.truePeak = 0;',
    'this.history = []; this.offset = 0;',
    // A 24-tap Hann-windowed sinc reconstructs the three intermediate samples at 4×.
    'this.filters = [.25, .5, .75].map(phase => {',
    'const weights = Float64Array.from({length:24}, (_,tap) => {',
    'const x = tap - 11 - phase, p = Math.PI * x;',
    'return Math.sin(p) / p * (.5 + .5 * Math.cos(p / 12)); });',
    'const total = weights.reduce((sum, weight) => sum + weight, 0);',
    'return weights.map(weight => weight / total); });',
    'this.port.onmessage = () => this.port.postMessage({ peak: this.peak, clipped: this.clipped, samples: this.samples,',
    'truePeak: this.truePeak, truePeakDb: 20 * Math.log10(this.truePeak) }); }',
    'process([channels]) { if (!channels.length) return true;',
    'for (let c = 0; c < channels.length; c++) this.history[c] ??= new Float32Array(32);',
    'for (let i = 0; i < channels[0].length; i++) {',
    'for (let c = 0; c < channels.length; c++) {',
    'const value = channels[c][i], level = Math.abs(value), history = this.history[c];',
    'history[this.offset] = value;',
    'this.peak = Math.max(this.peak, level); this.samples++;',
    'if (level >= 1 || !Number.isFinite(level)) this.clipped++;',
    'this.truePeak = Math.max(this.truePeak, level);',
    'for (const weights of this.filters) { let sample = 0;',
    'for (let tap = 0; tap < weights.length; tap++) sample += weights[tap] * history[(this.offset - tap) & 31];',
    'this.truePeak = Math.max(this.truePeak, Math.abs(sample)); }',
    '} this.offset = (this.offset + 1) & 31; } return true; } }',
    'registerProcessor("gameplay-meter", GameplayMeter);',
  ].join("\\n");
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  try { await ctx.audioWorklet.addModule(url); }
  finally { URL.revokeObjectURL(url); }
  const meter = new AudioWorkletNode(ctx, "gameplay-meter");
  out.connect(meter);
  meter.connect(ctx.destination); // The processor leaves its output silent.
  window.readGameplayAudioMeter = () => new Promise(resolve => {
    meter.port.onmessage = ({ data }) => resolve(data);
    meter.port.postMessage("measure");
  });
};
`;

// Compositor frames are delivered after the audio graph has rendered. Measure
// the two capture clocks using the first stationary shots in the selected room.
const filmFps=60;
export function measureCaptureOffset(videoInput, audioInput, shots) {
  const duration=(shots.at(-1)+.60).toFixed(3), rate=24000, pixels=96*54;
  const decode=(args)=>execFileSync("ffmpeg",["-v","error","-nostdin",...args,"-t",duration,"pipe:1"],{maxBuffer:8*1024*1024});
  const video=decode([...videoInput,"-an",
    "-vf","fps="+filmFps+",scale=96:54,format=gray","-f","rawvideo"]);
  const audio=decode([...audioInput,"-vn","-af","aresample=24000:first_pts=0","-ar",String(rate),"-ac","1","-f","s16le"]);
  // MediaRecorder may discard several hundred milliseconds between start()
  // and its first packet. Find the isolated opening report in the recorded
  // samples before searching for the other three attacks at their intervals.
  const searchEnd=Math.min(audio.length/2,Math.round((shots[0]+.48)*rate));
  let peak=0, first=-1;
  for(let i=0;i<searchEnd;i++)peak=Math.max(peak,Math.abs(audio.readInt16LE(i*2)));
  assert.ok(peak>5200,"Opening rifle report must be present");
  for(let i=0;i<searchEnd;i++)if(Math.abs(audio.readInt16LE(i*2))>peak*.38){first=i/rate;break;}
  const offsets=[];
  const strength=(i)=>{
    let sum=0;
    for(let j=0;j<96;j++)sum+=Math.abs(audio.readInt16LE((i+j)*2));
    return sum;
  };
  for(const [k,shot] of shots.entries()){
    const start=Math.max(0,shot-.04), end=Math.min(shot+.16,(shots[k+1]??Infinity)-.013);
    let brightest=0, sharpest=0, flash, onset;
    for(let i=Math.max(1,Math.ceil(start*filmFps));i<Math.min(video.length/pixels,end*filmFps);i++){
      let change=0;
      for(let j=0;j<pixels;j++)change+=video[i*pixels+j]-video[(i-1)*pixels+j];
      if(change>brightest){brightest=change;flash=i/filmFps;}
    }
    const expected=first+shot-shots[0];
    for(let i=Math.max(96,Math.round((expected-.022)*rate));i<Math.min(audio.length/2-96,(expected+.026)*rate);i+=48){
      const attack=strength(i)-strength(i-96);
      if(attack>sharpest){sharpest=attack;onset=i/rate;}
    }
    if(brightest>pixels*3 && sharpest>1500*96)offsets.push(flash-(k===0?first:onset));
  }
  assert.ok(offsets.length>=2,"At least two calibration shots must be visible and audible");
  offsets.sort((a,b)=>a-b);
  const middle=Math.floor(offsets.length/2);
  const offset=(offsets[middle]+offsets[Math.floor((offsets.length-1)/2)])/2;
  assert.ok(Math.abs(offset)<.80,"Unexpected capture clock offset");
  return offset;
}

export async function recordQuarters(page, calibrationPlace="一层 · 门厅", {pendingFrameWrites=1}={}) {
  assert.ok(Number.isInteger(pendingFrameWrites)&&pendingFrameWrites>=1&&pendingFrameWrites<=16);
  const client = await page.context().newCDPSession(page);
  const scratch = await mkdtemp(join(tmpdir(),"night-quarters-capture-"));
  const frames = [];
  let writes=Promise.resolve(), writeError,queued=0;
  client.on("Page.screencastFrame", ({data, metadata, sessionId}) => {
    const file=frames.length+".jpg";
    frames.push({file,time:metadata.timestamp});
    const acknowledge=()=>{void client.send("Page.screencastFrameAck",{sessionId}).catch(()=>{});};
    // A short capture may retain several incoming JPEGs while disk writes finish.
    // Long takes retain the original single-frame limit.
    const waitForWrite=++queued>=pendingFrameWrites;
    if(!waitForWrite)acknowledge();
    writes=writes.then(async()=>{
      await writeFile(join(scratch,file),Buffer.from(data,"base64"));
    }).catch(error=>{writeError=error;}).finally(()=>{
      queued--;
      if(waitForWrite)acknowledge();
    });
  });
  const size=page.viewportSize();
  await client.send("Page.startScreencast",{format:"jpeg",quality:90,maxWidth:size.width,maxHeight:size.height});
  await page.waitForFunction(()=>window.recordQuartersAudio && window.readHouse?.().soundRunning);
  const start = await page.evaluate(()=>recordQuartersAudio());
  const stop = async (output) => {
    const {data,end} = await page.evaluate(()=>stopQuartersAudio());
    const intro=await page.evaluate(place=>window.takeEvents.filter(e=>e.event==="shot" && e.place===place)
      .slice(0,4).map(e=>e.t-window.takeStart),calibrationPlace);
    await client.send("Page.stopScreencast");
    await writes;
    await client.detach();
    if(writeError)throw writeError;
    const first = Math.max(0,frames.findLastIndex(f=>f.time<=start));
    const hits = frames.slice(first).filter((f,i,all)=>f.time<=end && (!i || f.time>all[i-1].time));
    assert.ok(hits.length>45, "Expected live compositor output");
    const manifest = ["ffconcat version 1.0"];
    for (const [i, frame] of hits.entries()) {
      const frameStart = i === 0 ? start : frame.time;
      const duration = (hits[i+1]?.time ?? end) - frameStart;
      manifest.push("file "+frame.file,"option framerate 120","duration "+Math.max(.001,duration).toFixed(5));
    }
    manifest.push("file "+hits.at(-1).file,"option framerate 120");
    await writeFile(join(scratch,"frames.txt"),manifest.join("\n")+"\n");
    await writeFile(join(scratch,"game.webm"),Buffer.from(data,"base64"));
    return async () => {
      const videoInput=["-f","concat","-safe","0","-i",join(scratch,"frames.txt")];
      const audioInput=["-i",join(scratch,"game.webm")];
      const offset=measureCaptureOffset(videoInput,audioInput,intro);
      execFileSync("ffmpeg",["-loglevel","error","-nostdin","-y",
        ...videoInput,"-itsoffset",offset.toFixed(5),...audioInput,
        "-vf","fps="+filmFps,"-map","0:v","-map","1:a","-c:v","libx264","-crf","17","-pix_fmt","yuv420p",
        "-c:a","aac","-b:a","192k","-t",(end-start).toFixed(3),"-movflags","+faststart",output],
        {stdio:"inherit"});
      const residual=measureCaptureOffset(["-i",output],["-i",output],intro);
      assert.ok(Math.abs(residual)<2/filmFps,"Verify encoded picture and sound agree within two frames");
      console.log("capture",JSON.stringify({frames:hits.length,seconds:end-start,offset,residual,output}));
      await rm(scratch,{recursive:true,force:true});
    };
  };
  stop.discard=async()=>{await writes;await rm(scratch,{recursive:true,force:true});};
  return stop;
}
