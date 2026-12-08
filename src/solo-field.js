import { FieldAudio } from "./audio.js";
import { DOOR, FLOORS, RISE, STAIRS, WALLS } from "./solo-layout.js";
import { readPCM } from "./pcm-audio.js";
import { crossesHouseSolid as crosses, houseShotSpace } from "./house-shot-space.js";

const takes = (kind, count) => Array.from({length:count}, (_,i) => `house-${kind}-${i+1}`);
const sidearmTakes = takes("sidearm",4), rifleTakes = takes("rifle",8);
const bodyTakes = takes("body",3), fabricTakes = takes("weave",3), splitTakes = takes("split",3);
const brassTakes = takes("brass",3);
const legacyContact = "house-tissue";
const surfaceTakes = {
  wood:["impact_wood_medium_001.ogg","impact_wood_medium_002.ogg"],
  metal:["impact_metal_medium_001.ogg","impact_metal_medium_002.ogg"],
  stone:["impact_mining_001.ogg","impact_mining_002.ogg"],
};
const closedLeaf = {...DOOR,y:DOOR.h/2};
const swungLeaf = {...closedLeaf,x:DOOR.x+DOOR.w/2,z:DOOR.z-DOOR.w/2,w:DOOR.d,d:DOOR.w};

const roomLevels = {plaster: .185, timber: .43, stair: .31};
const shotRoomLevels = {plaster: .207, timber: .46, stair: .355};
const roomNames = Object.keys(roomLevels);

export function houseReflectionZone(x, y, z) {
  if (x > STAIRS.minX && z > STAIRS.far-1.4 && z < STAIRS.near+.8) return "stair";
  return y >= RISE ? "timber" : "plaster";
}

export function houseRoomMix(x, floor, z, yaw) {
  const landingDistance = Math.max(STAIRS.far - z, z - STAIRS.near, 0);
  const sideDistance = Math.max(STAIRS.minX - x, 0);
  // Only the two open ends of the staircase leak into the adjoining rooms.
  const stair = sideDistance && !landingDistance ? 0
    : Math.max(0, 1 - Math.hypot(sideDistance, landingDistance) / 1.62);
  const upper = floor >= RISE - .03;
  let side = 0, weight = 0;
  const ear = floor + 1.42, rightX = Math.cos(yaw), rightZ = -Math.sin(yaw);
  for (const wall of WALLS) {
    if (Math.abs(wall.y - ear) > wall.h / 2) continue;
    const dx = Math.max(wall.x - wall.w / 2 - x, Math.min(0, wall.x + wall.w / 2 - x));
    const dz = Math.max(wall.z - wall.d / 2 - z, Math.min(0, wall.z + wall.d / 2 - z));
    const d = Math.hypot(dx, dz);
    if (d < .02 || d > 2.35) continue;
    const level = (1 - d / 2.35) ** 2;
    side += level * (rightX * dx + rightZ * dz) / d;
    weight += level;
  }
  return {
    plaster: upper ? 0 : 1 - stair, timber: upper ? 1 - stair : 0, stair,
    pan: .27 * side / Math.max(1, weight),
  };
}

// ConvolverNode requires an exact match with the output device's sample rate.
// A discrete impulse's area, including its sign, must survive resampling.
function responseAtRate(ctx, source) {
  if (source.sampleRate === ctx.sampleRate) return source;
  const ratio = source.sampleRate / ctx.sampleRate;
  const target = ctx.createBuffer(2, Math.round(source.length / ratio), ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const src = source.getChannelData(c), dest = target.getChannelData(c);
    for (let i = 0; i < dest.length; i++) {
      const at = i * ratio, a = Math.floor(at), fraction = at - a;
      dest[i] = ratio * (src[a] + fraction * ((src[a + 1] ?? 0) - src[a]));
    }
  }
  return target;
}

export function canReachFixture(player,target) {
  const from={...player,y:player.y+1.3}, to={...target,y:target.y+1.05};
  return !WALLS.some(wall=>crosses(from,to,wall));
}

export class HouseAudio extends FieldAudio {
  doorOpen = false;
  takeBags = new Map();

  prepare() {
    const common = super.prepare();
    this.houseLoading ??= this.loadHouseTakes().catch(error => {
      this.houseLoading = null;
      throw error;
    });
    return Promise.all([common,this.houseLoading]);
  }

  async loadHouseTakes() {
    const decoder = this.ctx || new OfflineAudioContext(1,1,48000);
    const rooms = roomNames.map(name => "house-room-" + name);
    const names=[...sidearmTakes,...rifleTakes,...bodyTakes,...fabricTakes,...splitTakes,...brassTakes,legacyContact,...rooms];
    await Promise.all(names.map(async name => {
      const response = await fetch("assets/audio/"+name+".wav");
      if (!response.ok) throw new Error("缺少单人音频 "+name);
      this.samples.set(name,readPCM(decoder,await response.arrayBuffer()));
    }));
  }

  roomPlacement(point, emitterY) {
    const ear = { x: this.x ?? 0, y: this.earY ?? 1.6, z: this.z ?? 0 };
    const source = { x: point.x, y: emitterY ?? point.earY ?? (point.y ?? 0) + 1, z: point.z };
    const range = Math.hypot(ear.x-source.x, ear.y-source.y, ear.z-source.z);
    const slab = FLOORS.some(solid => crosses(ear,source,solid));
    const leaf=this.doorOpen ? swungLeaf : closedLeaf;
    const wall = crosses(ear,source,leaf) || WALLS.some(solid => crosses(ear,source,solid));
    let gain = slab ? .21 : wall ? .41 : 1;
    let arrival=point, travelled=range, cutoff=slab ? 730 : wall ? 1580 : 16000;
    let pan=this.placement(point).pan * (slab ? .39 : wall ? .59 : .88);
    if (this.doorOpen && wall && !slab && Math.max(ear.y,source.y)<DOOR.h &&
        (ear.z-DOOR.z)*(source.z-DOOR.z)<0) {
      const opening={x:DOOR.x,y:(source.y+ear.y)/2,z:DOOR.z};
      const blocked = solid => crosses(ear,opening,solid) || crosses(opening,source,solid);
      if (!blocked(leaf) && !WALLS.some(blocked)) {
        const distance = pos => Math.hypot(pos.x-opening.x,pos.y-opening.y,pos.z-opening.z);
        travelled=distance(ear)+distance(source);
        gain=.68/(1+.05*(travelled-range));
        cutoff=3900/(1+.08*(travelled-range));
        arrival=opening;
        pan=.17*pan+.76*this.placement(opening).pan;
      }
    }
    return {range:travelled,gain,shade:1-gain,arrival,cutoff,
      volume:gain/(1+.16*travelled),pan};
  }

  step(weight, surface) {
    if (surface !== "timber") return super.step(weight, surface, this, .72);
    const foot = this.foot++ % 2;
    this.sample(foot ? "yard-timber-a.wav" : "yard-timber-b.wav",
      weight*.34, .94+Math.random()*.09, 0, foot ? .11 : -.11, 3600, "foot");
  }

  createRooms(ctx) {
    this.reportEQ.disconnect(this.roomSend);
    this.reportEQ.disconnect(this.bus);
    this.reportEQ.frequency.value = 132;
    this.reportEQ.gain.value = 1.4;
    this.shotField = ctx.createBiquadFilter();
    this.shotField.type = "highpass";
    this.shotField.frequency.value = 72;
    this.shotField.Q.value = .59;
    this.wireCaptureOutput(ctx);
    this.wireNearReport(ctx);
    this.roomSend.gain.value = .48;
    this.returnPan = ctx.createStereoPanner();
    this.tailRecovery = ctx.createGain();
    this.returnPan.connect(this.tailRecovery).connect(this.bus);
    const rooms = Object.fromEntries(roomNames.map(name => {
      const send = ctx.createGain(), shotSend = ctx.createGain(), convolver = ctx.createConvolver();
      send.gain.value = name === "plaster" ? roomLevels[name] : 0;
      shotSend.gain.value = send.gain.value;
      convolver.normalize = false;
      const pcm = this.samples.get("house-room-" + name);
      if (pcm) convolver.buffer = responseAtRate(ctx, pcm);
      this.roomSend.connect(send).connect(convolver).connect(this.returnPan);
      this.shotField.connect(shotSend).connect(convolver);
      return [name, {send, shotSend, convolver}];
    }));
    // Sound returning from a connected room travels through the open doorway
    // twice. Only this delayed, filtered feed reaches the other room's response.
    const doorwayDelay = ctx.createDelay(.10), doorwayTone = ctx.createBiquadFilter();
    doorwayDelay.delayTime.value = .047;
    doorwayTone.type = "lowpass";
    doorwayTone.frequency.value = 2350;
    doorwayTone.Q.value = .6;
    this.doorwaySend = ctx.createGain();
    this.doorwaySend.gain.value = 0;
    this.shotField.connect(this.doorwaySend).connect(doorwayDelay).connect(doorwayTone).connect(rooms.plaster.convolver);
    return rooms;
  }

  routeReport(input, time) {
    // The close recording keeps its full body. Only the initial pressure pulse
    // excites the room, so its recorded ambience does not reverberate a second time.
    input.connect(this.reportEQ);
    const pulse = this.ctx.createGain();
    pulse.gain.setValueAtTime(1, time);
    pulse.gain.setTargetAtTime(0, time+.018, .019);
    input.connect(pulse).connect(this.shotField);
    return pulse;
  }

  wireCaptureOutput(ctx) {
    const input = ctx.createGain(), guard = ctx.createWaveShaper(), restore = ctx.createGain();
    // Leave headroom for the direct mic, the measured stereo return and a
    // simultaneous hit. At ordinary levels the transfer is exactly unity.
    const range = 2.6, ceiling = 1.27, knee = .94;
    input.gain.value = 1/range;
    restore.gain.value = ceiling;
    guard.curve = Float32Array.from({length:2049}, (_,i) => {
      const x = (i/1024-1)*range, margin = Math.max(0,Math.abs(x)-knee);
      return Math.sign(x)*(Math.min(Math.abs(x),knee)+margin/(1+margin/(ceiling-knee)))/ceiling;
    });
    input.connect(guard).connect(restore).connect(this.out);
    this.bus.disconnect(this.out);
    this.fieldRecovery=ctx.createGain();
    this.bus.connect(this.fieldRecovery).connect(input);
    this.captureInput = input;
  }

  wireNearReport(ctx) {
    this.chestTone = ctx.createBiquadFilter();
    this.chestTone.type = "peaking";
    this.chestTone.frequency.value = 208;
    this.chestTone.Q.value = .72;
    const headroom = ctx.createGain(), capsule = ctx.createWaveShaper(), micOutput = ctx.createGain();
    headroom.gain.value = .43;
    micOutput.gain.value = 1.85;
    // Both the direct signal and hard nearby reflections reach the capsule.
    // It yields briefly on their combined peak. Feet and voices bypass it.
    capsule.curve = Float32Array.from({length:2049}, (_, i) => {
      const x = i/1024-1, excess = Math.max(0, Math.abs(x)-.45);
      return Math.sign(x)*(Math.min(.45,Math.abs(x)) + excess/(1+3.7*excess));
    });
    // The effects compressor looks ahead. The direct path retains the original
    // onset while the surrounding field can breathe separately.
    headroom.connect(capsule).connect(micOutput).connect(this.captureInput);
    const presence = ctx.createBiquadFilter();
    presence.type = "highshelf";
    presence.frequency.value = 2450;
    presence.gain.value = 1.9;
    this.micGain = ctx.createGain();
    this.micGain.gain.value = 1.02;
    this.reportEQ.connect(presence).connect(this.chestTone).connect(this.micGain).connect(headroom);
    this.wallReturns = Array.from({length:6}, () => {
      const gain=ctx.createGain(), delay=ctx.createDelay(.09);
      const tone=ctx.createBiquadFilter(), pan=ctx.createStereoPanner();
      gain.gain.value=0;
      tone.type="lowpass";
      tone.Q.value=.62;
      tone.channelCount=1;
      tone.channelCountMode="explicit";
      this.shotField.connect(gain).connect(delay).connect(tone).connect(pan).connect(headroom);
      return {gain,delay,tone,pan};
    });
  }

  report(slot, point) {
    if (!this.enabled || this.playing === false) return;
    if (this.wallReturns) {
      const now=this.ctx.currentTime, floor=this.floor ?? 0, yaw=this.yaw ?? 0;
      const ear={x:this.x ?? 0,y:this.earY ?? floor+1.55,z:this.z ?? 0};
      const muzzle=point && Number.isFinite(point.x) && Number.isFinite(point.z) &&
        Number.isFinite(point.y) && Math.abs(point.y-ear.y)<.86 ? point : undefined;
      const space=houseShotSpace(ear,floor,yaw,this.doorOpen,muzzle);
      const recent=(this.micRecent ?? 0)*Math.exp(-(now-(this.micAt ?? -Infinity))/.245);
      this.micAt=now;
      this.micRecent=Math.min(1.45,recent+.70);
      const load=Math.min(1,recent), {tightness,shut,open}=space;
      // The capsule briefly loses sensitivity to the residual room field as
      // the next close transient arrives. No tail or running convolver stops.
      const recovery = this.tailRecovery.gain;
      recovery.cancelScheduledValues(now);
      recovery.setTargetAtTime(.61+.10*open,now,.003);
      recovery.setTargetAtTime(1,now+.029,.042);
      // Clothing, footsteps and the room floor dip a few milliseconds after
      // the first pressure crest. A burst holds that loss of sensitivity longer.
      const field=this.fieldRecovery.gain;
      if (field.cancelAndHoldAtTime) field.cancelAndHoldAtTime(now);
      else field.cancelScheduledValues(now);
      field.setTargetAtTime((slot ? .74 : .82)-.17*load,now+.004,.009);
      field.setTargetAtTime(1,now+.046+.026*load,.056+.022*load);
      const tone=this.chestTone.gain, sensitivity=this.micGain.gain;
      tone.cancelScheduledValues(now);
      tone.setValueAtTime((slot ? 2.1 : 1.35)+1.45*tightness+1.15*shut,now);
      tone.setTargetAtTime(.4,now+.024,.022);
      sensitivity.cancelScheduledValues(now);
      sensitivity.setValueAtTime(1.12-.05*load,now);
      sensitivity.setTargetAtTime(.93,now+.032,.045);
      const nearLevel=(slot ? 1.04 : .91)*(1+.32*tightness)*(1-.21*load);
      for (const [i, wall] of space.paths.entries()) {
        const r=this.wallReturns[i];
        const distant=Math.min(1,Math.max(0,(wall.delay-.011)/.032));
        r.gain.gain.setValueAtTime(wall.gain*nearLevel*(1-.62*distant),now);
        r.delay.delayTime.setValueAtTime(wall.delay,now);
        r.tone.frequency.setValueAtTime(wall.cutoff*(1-.55*distant),now);
        r.pan.pan.setValueAtTime(wall.pan,now);
      }
      const mix=houseRoomMix(ear.x,floor,ear.z,yaw);
      for (const name of roomNames) {
        const level=mix[name]*shotRoomLevels[name]*(1.08+.34*tightness+.68*shut-.38*open);
        this.rooms[name].shotSend.gain.setValueAtTime(level*(1-.20*load),now);
      }
      this.doorwaySend.gain.setValueAtTime(.14*open*(1-.1*load),now);
    }
    super.report(slot,point);
  }

  active(on, fadeSeconds) {
    if (!on || !this.enabled) this.micRecent = 0;
    super.active(on,fadeSeconds);
  }

  async start() {
    await super.start();
    // Also cover a user gesture that arrived before preload completed.
    for (const name of roomNames) {
      const convolver = this.rooms[name].convolver;
      if (!convolver.buffer) convolver.buffer = responseAtRate(this.ctx, this.samples.get("house-room-" + name));
    }
  }

  motion(dt, sprint, x, z, floor) {
    this.floor = floor;
    super.motion(dt, sprint, x, z);
  }

  mixRooms(x, z) {
    const now = this.ctx.currentTime;
    if (now < (this.nextRoomMix ?? 0)) return;
    this.nextRoomMix = now + .045;
    const mix = houseRoomMix(x, this.floor ?? 0, z, this.yaw ?? 0);
    for (const name of roomNames) {
      // Change the send. Reflections already in flight finish in their old room.
      this.rooms[name].send.gain.setTargetAtTime(mix[name] * roomLevels[name], now, .065);
    }
    this.returnPan.pan.setTargetAtTime(mix.pan, now, .13);
  }

  drawTake(bank) {
    let bag=this.takeBags.get(bank);
    if (!bag) {
      bag={remaining:[],last:null};
      this.takeBags.set(bank,bag);
    }
    const remaining=bag.remaining;
    if (!remaining.length) {
      remaining.push(...bank.filter(name=>this.samples.has(name)));
      if (!remaining.length) return null;
      for (let i=remaining.length-1;i>0;i--) {
        const j = Math.floor(Math.random()*(i+1));
        [remaining[i],remaining[j]] = [remaining[j],remaining[i]];
      }
      const last = remaining.length-1;
      if (last>0 && remaining[last]===bag.last)
        [remaining[0],remaining[last]] = [remaining[last],remaining[0]];
    }
    bag.last=remaining.pop();
    return bag.last;
  }

  reportSample(slot) {
    return this.drawTake(slot ? rifleTakes : sidearmTakes) ?? super.reportSample(slot);
  }

  silenceResident(point) {
    const voice=this.infectedVoices.get(point);
    if (voice) {
      this.infectedVoices.delete(point);
      voice.stop?.();
    }
  }

  houseImpact(point, part, dead, protectedHit = false, injury) {
    if (protectedHit) return;
    const {volume,pan,cutoff,range}=this.roomPlacement(point,point.y);
    const arrival=Math.min(.075,range/343), head=part==="head", limb=part==="leg" || part==="arm";
    this.sample(this.drawTake(bodyTakes) ?? legacyContact,volume*(head ? .97 : limb ? .74 : 1.02),
      (head ? 1.07 : limb ? 1.02 : .90)+Math.random()*.055,arrival,pan,Math.min(cutoff,limb ? 5600 : 4800));
    const split=dead || injury?.ruptured;
    const texture=split ? this.drawTake(splitTakes) : injury?.stage>=2 ? this.drawTake(fabricTakes) : null;
    if (texture) this.sample(texture,volume*(split ? .78 : .54),.96+Math.random()*.07,
      arrival+(split ? .019 : .027),pan,Math.min(cutoff,split ? 8500 : 6700));
  }

  swipeContact(point, ownSide) {
    const body=this.drawTake(bodyTakes);
    if (!body) return super.swipeContact(point,ownSide);
    const close=ownSide!==undefined;
    const s=close ? {range:0,volume:1,cutoff:12000,pan:ownSide*.39} : this.roomPlacement(point);
    if (s.range>=12) return;
    const gain=close ? .94 : .8*s.volume*(1-s.range/12), arrival=s.range/343;
    this.sample(body,gain,.85,arrival,s.pan,Math.min(s.cutoff,5200));
    const cloth=this.drawTake(fabricTakes);
    if (cloth) this.sample(cloth,gain*.63,.89,arrival+.032,s.pan,Math.min(s.cutoff,7300));
  }

  surface(kind,point) {
    const material=kind==="armor" ? "metal" : Object.hasOwn(surfaceTakes,kind) ? kind : "stone";
    const sound=this.drawTake(surfaceTakes[material]);
    if (!sound) return super.surface(kind,point);
    const {volume,pan,cutoff,range}=this.roomPlacement(point,point.y);
    const brightness=material==="wood" ? 4300 : material==="metal" ? 10500 : 7700;
    this.sample(sound,volume*.81,.94+Math.random()*.13,Math.min(.075,range/343),pan,Math.min(cutoff,brightness));
  }

  casing(point,bounce) {
    const sound=this.drawTake(brassTakes);
    if (!sound) return super.casing(point,bounce);
    const floor=point.y ?? this.floor ?? 0;
    const s=this.roomPlacement(point,floor+.015), first=bounce===1;
    const timber=floor>=RISE-.12 && (point.x<STAIRS.minX || point.z<STAIRS.far || point.z>STAIRS.near);
    const level=(first ? .23 : .095)*(timber ? .63 : 1);
    this.sample(sound,s.volume*level,(timber ? .86 : .97)+Math.random()*.09,
      s.range/343,s.pan,Math.min(s.cutoff,timber ? 3900 : first ? 9600 : 7200));
  }

  fixtureTick(point) {
    if (!this.interactions) return super.fixtureTick(point);
    this.interactions.emitInteraction({
      type: "ballast-arc", surface: "metal", position: point, floorY: this.ballastFixture.floorY, intensity: .68,
    });
  }

  doorLatch() {
    this.sample("impact_metal_light_000.ogg",.32,.73,0,.04,5200);
    this.sample("impact_metal_medium_001.ogg",.22,.67,.13,.14,3400);
  }

  houseRush(point, side, kind) {
    const {volume,pan,cutoff} = this.roomPlacement(point,point.y+.12);
    const upper = kind === "stair";
    this.sample(upper ? "yard-timber-b.wav" : "footstep_concrete_002.ogg",
      volume*.22,.81,0,pan,Math.min(cutoff,3900));
    this.sample("sleeve-brush",volume*.21,.98,.045,pan+side*.065,Math.min(cutoff,3300));
  }

  touchdown(surface, effort) {
    this.step(.74*effort,surface);
    this.sample("sleeve-brush",.14*effort,.86,.025,0,2600,"foot");
  }
}
