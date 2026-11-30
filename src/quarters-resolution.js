// Change only the environment pass and only after sustained missed frames.
// The viewmodel, sight picture and interface retain their selected resolution.
export function quartersResolution(apply) {
  const scales=[1,.90,.80,.72];
  const recoverAfter=scales.map(()=>5);
  let level=0, seconds=0, frames=0, late=0, clear=0, trial=0;
  function discard() { seconds=frames=late=0; }
  return {
    sample(delta) {
      if (!(delta>0) || !Number.isFinite(delta))return;
      // One wake-up or shader stall is one sample. Repeated very slow frames
      // must still release load on a display that cannot reach ten FPS.
      seconds+=Math.min(.12,delta); frames++;
      if(delta>.022)late++;
      if(seconds<1.25)return;
      const missed=late/frames;
      clear=missed<.05 ? clear+1 : 0;
      discard();
      if(missed>.44 && level<scales.length-1) {
        // A failed promotion is expensive at 4K, where it also restores the
        // water reflection. Do not repeatedly switch the material mid-fight.
        if(trial)recoverAfter[level]=Math.min(60,recoverAfter[level]*6);
        level++; trial=clear=0; apply(scales[level]);
      } else if(level>0 && clear>=recoverAfter[level-1]) {
        level--; trial=2; clear=0; apply(scales[level]);
      } else if(trial && --trial===0) recoverAfter[level]=5;
    },
    reset() {
      discard(); trial=clear=0; recoverAfter.fill(5);
      if(level) { level=0; apply(1); }
    },
  };
}
