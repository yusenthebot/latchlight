import { inYard, yardFloor } from "./yard.js";
import { yardRoof, yardFooting } from "./yard-acoustics.js";
import { listenerInhaleRate } from "./infected-breath.js";
import { readPCM } from "./pcm-audio.js";
import { baySoundPath, transferSoundPath } from "./bay-acoustics.js";
import { GENERATOR } from "./chapter.js";
import { houseAcousticZone, houseSoundRoute, soundRoute } from "./room-acoustics.js";
import { createIndoorReturns, measuredIndoorImpulse } from "./acoustics-impulse.js";
import { ballastLoop, bodycamPresence, orientListener, spatialPath } from "./acoustics-playback.js";
import { indoorContactTakes, recordedBreath, recordedCloth, recordedFiles, recordedHum,
  recordedRoomFiles } from "./acoustics-foley.js";
import { isFootstep } from "./interaction-bus.js";
const stone = ["impact_mining_001.ogg", "impact_mining_002.ogg"],
  metal = ["impact_metal_medium_001.ogg", "impact_metal_medium_002.ogg"],
  wood = ["impact_wood_medium_001.ogg", "impact_wood_medium_002.ogg"];
const boots = [
  "footstep_concrete_000.ogg",
  "footstep_concrete_001.ogg",
  "footstep_concrete_002.ogg",
];
const yardSteps = {
  ballast: ["yard-ballast-a.wav", "yard-ballast-b.wav"],
  timber: ["yard-timber-a.wav", "yard-timber-b.wav"],
};
const footLevel = 0.145;
const rifleShots = ["rifle-tail-a.wav", "rifle-tail-b.wav"];
const soles = [
  ["StoneL1.ogg", "StoneL2.ogg", "StoneL3.ogg"],
  ["StoneR1.ogg", "StoneR2.ogg", "StoneR3.ogg"],
];
const voice = {
  breath: "infected-breath.wav",
  call: "infected-call.wav",
  hurt: "infected-hurt.wav",
  startle: "infected-startle.wav",
};
export const strideLength = (speed, crouched) =>
  crouched ? 0.61 : speed > 3 ? 1.04 : 0.79;
function impulse(ctx, seconds, decay) {
  const length = Math.ceil(ctx.sampleRate * seconds),
    buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c);
    let low = 0;
    const predelay = (seconds > 1 ? 0.027 : 0.012) + c * 0.0018;
    for (let i = 0; i < length; i++) {
      const t = i / ctx.sampleRate - predelay;
      if (t < 0) continue;
      const white = Math.random() * 2 - 1;
      low = 0.83 * low + 0.17 * white;
      // The early cluster is diffuse; air and surfaces absorb treble faster than the low tail.
      const tail = Math.exp((-decay * t) / seconds);
      const onset = 1 - Math.exp(-t * 250);
      const bright =
        (white - low) * 0.3 * Math.exp(-t * (seconds > 1 ? 8 : 15));
      data[i] = (low + bright) * tail * onset;
    }
  }
  return buffer;
}
// Early reflections under the corrugated loading-shed roof. The channels differ
// slightly in path length; every tap uses the original shot's attack and pan.
function shedImpulse(ctx) {
  const response = ctx.createBuffer(2,Math.ceil(.077*ctx.sampleRate),ctx.sampleRate);
  const arrivals = [[.009,.38],[.015,-.22],[.023,.16],[.032,.115],[.043,-.08],[.059,.045],[.073,-.025]];
  for (let side=0;side<2;side++) {
    const pcm = response.getChannelData(side);
    for (const [time,level] of arrivals) {
      const offset = side ? .0014*Math.sin(time*330) : 0;
      pcm[Math.round((time+offset)*ctx.sampleRate)] = level;
    }
  }
  return response;
}
function shedSend(listener, source) {
  if (!inYard(source.x, source.z)) return undefined;
  const atSource=yardRoof(source.x,source.z), atEar=yardRoof(listener.x,listener.z);
  // Sound escaping the shed retains some reflected energy out on the platform.
  return atSource*(.52+.48*atEar) + (1-atSource)*.12*atEar;
}
function dispatchBell(ctx) {
  const buffer = ctx.createBuffer(
    1,
    Math.ceil(ctx.sampleRate * 0.76),
    ctx.sampleRate,
  );
  const out = buffer.getChannelData(0);
  for (let i = 0; i < out.length; i++) {
    const t = i / ctx.sampleRate,
      w = 2 * Math.PI * 922 * t;
    out[i] =
      Math.min(1, t / 0.003) *
      Math.min(1, (out.length - 1 - i) / (0.03 * ctx.sampleRate)) *
      (0.53 * Math.exp(-5 * t) * Math.sin(w) +
        0.24 * Math.exp(-8 * t) * Math.sin(2.39 * w) +
        0.13 * Math.exp(-15 * t) * Math.sin(3.74 * w));
  }
  return buffer;
}
// Freight motor accelerating, then winding down on arrival.
function liftMotor(ctx) {
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 1.6), ctx.sampleRate);
  const out = buffer.getChannelData(0);
  let phase = 0;
  for (let i=0; i<out.length; i++) {
    const t=i/ctx.sampleRate;
    const load=Math.min(1,t/0.38,(1.6-t)/0.45);
    phase+=2*Math.PI*(47+28*load)/ctx.sampleRate;
    out[i]=load*(0.37*Math.sin(phase)+0.18*Math.sin(phase*2)+0.08*Math.sin(phase*6));
  }
  return buffer;
}
// Short resonant piezo chirp from the inspection crew’s wearable locator.
function locatorChirp(ctx) {
  const buffer = ctx.createBuffer(
    1,
    Math.ceil(ctx.sampleRate * 0.104),
    ctx.sampleRate,
  );
  const samples = buffer.getChannelData(0);
  let phase = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i / ctx.sampleRate;
    phase += (2 * Math.PI * (1420 + 225 * Math.exp(-t * 85))) / ctx.sampleRate;
    const envelope =
      Math.min(1, t / 0.006) *
      Math.exp(-t * 24) *
      Math.min(1, (samples.length - 1 - i) / (ctx.sampleRate * 0.015));
    samples[i] =
      envelope *
      (0.72 * Math.sin(phase) +
        0.22 * Math.sin(phase * 2) +
        0.06 * Math.sin(phase * 3));
  }
  return buffer;
}

function receiverBurst(ctx) {
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * .37), ctx.sampleRate);
  const pcm = buffer.getChannelData(0);
  let filtered = 0;
  for (let i = 0; i < pcm.length; i++) {
    const t = i / ctx.sampleRate;
    const noise = Math.random() * 2 - 1;
    filtered += .19 * (noise - filtered);
    const edge = Math.min(1, t * 510) * Math.pow(1 - i / pcm.length, 1.6);
    pcm[i] = (noise - filtered) * edge * (.48 + .43 * Math.sin(t * 189) ** 2);
  }
  return buffer;
}
// The bypass opens with a short blast and settles into wet, turbulent pipe noise.
function pumpVent(ctx) {
  const clip = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 1.9), ctx.sampleRate);
  const wave = clip.getChannelData(0);
  let slow = 0, fast = 0, flutter = 0;
  for (let i = 0; i < wave.length; i++) {
    const t = i / ctx.sampleRate;
    const noise = 2 * Math.random() - 1;
    slow += 0.045 * (noise - slow);
    fast += 0.54 * (noise - fast);
    flutter += 0.0006 * (Math.abs(noise) - flutter);
    const attack = Math.min(1, t / 0.065);
    const tail = Math.min(1, (wave.length - i) / (0.12 * ctx.sampleRate));
    wave[i] = attack * tail * (fast - slow) *
      (0.56 + 0.24 * Math.exp(-4 * t) + flutter * 0.35 + 0.07 * Math.sin(27 * t));
  }
  return clip;
}
function sleeveBrush(ctx) {
  const clip = ctx.createBuffer(
    1,
    Math.ceil(ctx.sampleRate * 0.32),
    ctx.sampleRate,
  );
  const wave = clip.getChannelData(0);
  let previous = 0;
  for (let i = 0; i < wave.length; i++) {
    const t = i / wave.length;
    previous = 0.79 * previous + 0.21 * (2 * Math.random() - 1);
    wave[i] =
      previous *
      Math.sin(Math.PI * t) ** 1.5 *
      (0.66 + 0.34 * Math.cos(t * 19));
  }
  return clip;
}
export class FieldAudio {
  enabled = true;
  samples = new Map();
  voices = new Set();
  infectedVoices = new WeakMap();
  nextVoiceUpdate = 0;
  foot = 0;
  prepare() {
    this.loading ??= this.loadSamples(
      this.ctx || new OfflineAudioContext(1, 1, 48000),
    ).catch((error) => {
      this.loading = null;
      throw error;
    });
    return this.loading;
  }
  prepareIndoorFoley() {
    this.foleyLoading ??= this.loadRecordedFoley();
    return this.foleyLoading;
  }
  async loadRecordedFoley() {
    const decoder = new OfflineAudioContext(1, 1, 44100);
    const failures = [];
    await Promise.all(recordedFiles.map(async name => {
      try {
        const response = await fetch("assets/audio/" + name);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        this.samples.set(name, await decoder.decodeAudioData(await response.arrayBuffer()));
      } catch (error) {
        failures.push({ name, error: error.message });
      }
    }));
    for (const [zone, filename] of Object.entries(recordedRoomFiles)) {
      const room = this.indoorRooms?.[zone], clip = this.samples.get(filename);
      if (room && clip) room.convolver.buffer = measuredIndoorImpulse(this.ctx, clip);
    }
    this.updateIndoorBed();
    return failures;
  }
  async loadSamples(decoder) {
    await Promise.all(
      [
        "report.wav",
        "side-report-alt.wav",
        "glass-break.wav",
        "filter-glass.wav",
        "arc.wav",
        "pvc-brush.wav",
        "yard-chain.wav",
        "rail-ring.wav",
        "rail-crank.wav",
        ...rifleShots,
        ...Object.values(yardSteps).flat(),
        ...soles.flat(),
        ...Object.values(voice),
        "infected-hurt-alt.wav",
        "impact_punch_heavy_000.ogg",
        "impact_punch_medium_001.ogg",
        "impact_soft_medium_001.ogg",
        ...boots,
        ...stone,
        ...metal,
        ...wood,
        "impact_metal_light_000.ogg",
        "impact_soft_heavy_000.ogg",
      ].map(async (name) => {
        const file = name.endsWith(".ogg") ? "pcm/" + name.replace(/\.ogg$/, ".wav") : name;
        const res = await fetch("assets/audio/" + file);
        if (!res.ok) throw Error("缺少音频 " + name);
        this.samples.set(
          name,
          readPCM(decoder, await res.arrayBuffer()),
        );
      }),
    );
  }
  sample(
    name,
    volume,
    pitch = 1,
    delay = 0,
    pan = 0,
    cutoff = 0,
    channel = "effects",
    follow = null,
    shed = undefined,
    onEnded,
    indoor,
  ) {
    if (name === "sleeve-brush" && this.indoor && this.samples.has(recordedCloth)) name = recordedCloth;
    if (!this.ctx || !this.enabled || !this.samples.has(name) || (follow && this.playing === false)) return;
    const src = this.ctx.createBufferSource(),
      gain = this.ctx.createGain();
    const startAt = this.ctx.currentTime + delay;
    const offset = indoor?.offset ?? 0;
    src.buffer = this.samples.get(name);
    src.playbackRate.value = pitch;
    gain.gain.value = volume;
    const slice = indoor?.duration;
    let end = src, filter, spatial, reflectionSend, path, envelope;
    if (slice !== undefined) {
      const length = Math.min(slice, src.buffer.duration - offset) / pitch;
      if (!(length > 0)) return;
      envelope = this.ctx.createGain();
      const g = envelope.gain;
      g.setValueAtTime(0, startAt);
      g.linearRampToValueAtTime(1, startAt + Math.min(.009, length * .2));
      g.setValueAtTime(1, startAt + length - Math.min(.027, length * .25));
      g.linearRampToValueAtTime(0, startAt + length);
      end = src.connect(envelope);
    }
    const toneNodes = [];
    if (indoor?.highpass || indoor?.lowShelf) {
      for (const [type, frequency, boost] of [
        ["highpass", indoor.highpass, 0], ["lowshelf", indoor.lowShelf ? 135 : 0, indoor.lowShelf],
      ]) {
        if (!frequency) continue;
        const tone = this.ctx.createBiquadFilter();
        tone.type = type;
        tone.frequency.value = frequency;
        tone.gain.value = boost;
        tone.Q.value = .707;
        toneNodes.push(tone);
        end = end.connect(tone);
      }
    }
    if (indoor?.position && this.ctx.createPanner) {
      path = spatialPath(this.ctx, end, { ...indoor, cutoff }, this.indoorSend);
      path.connect(gain);
    } else if (cutoff || follow) {
      filter = this.ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = cutoff || 20000;
      end = end.connect(filter);
    }
    if (!path && (pan || follow)) {
      spatial = this.ctx.createStereoPanner();
      spatial.pan.value = pan;
      end = end.connect(spatial);
    }
    if (!path) end.connect(gain);
    if (indoor?.playerBreath && this.playerBreathInput) gain.connect(this.playerBreathInput);
    else if (indoor?.close && this.bodycamClose) gain.connect(this.bodycamClose);
    else if (indoor && this.indoorDry) {
      gain.connect(this.indoorDry);
      if (indoor.nearFoot) {
        reflectionSend = this.ctx.createGain();
        reflectionSend.gain.value = .29;
        gain.connect(reflectionSend).connect(this.indoorSend);
      }
    }
    else if (channel === "foot") gain.connect(this.footBus);
    else if (channel === "shot" && shed !== undefined) {
      gain.connect(this.yardReportEQ);
      // The original recordings have a long indoor tail. Leave the attack
      // untouched; retain a short falling report out in the open air.
      gain.gain.setTargetAtTime(volume*.085,startAt+.065,.088);
      if (shed > .001) {
        reflectionSend = this.ctx.createGain();
        reflectionSend.gain.value = shed;
        gain.connect(reflectionSend).connect(this.shedReturn);
      }
    } else if (channel === "shot") {
      reflectionSend = this.routeReport(gain, startAt);
    }
    else {
      gain.connect(this.bus);
      gain.connect(this.roomSend);
    }
    if (slice !== undefined) src.start(startAt, offset, slice);
    else src.start(startAt, offset);
    const disconnect = () => {
      for (const node of toneNodes) node.disconnect();
      path?.disconnect();
      for (const node of [src, envelope, filter, spatial, gain, reflectionSend]) node?.disconnect();
    };
    if (!follow) {
      src.onended = () => { disconnect(); onEnded?.(); };
      return;
    }
    const update = (now) => {
      const mix = follow();
      if (!mix) return;
      gain.gain.setTargetAtTime(mix.volume, now, 0.018);
      if (path) path.update(mix, now);
      else {
        spatial.pan.setTargetAtTime(mix.pan, now, 0.018);
        filter.frequency.setTargetAtTime(mix.cutoff || 20000, now, 0.018);
      }
    };
    const stop = () => {
      if (!this.voices.delete(handle)) return;
      const now = this.ctx.currentTime;
      gain.gain.setTargetAtTime(0, now, 0.009);
      src.stop(now + 0.045);
    };
    const handle = { update, stop };
    this.voices.add(handle);
    src.onended = () => {
      this.voices.delete(handle);
      if (this.stopInhale === stop) this.stopInhale = null;
      onEnded?.();
      disconnect();
    };
    return stop;
  }
  clearVoices() {
    this.infectedVoices = new WeakMap();
    for (const handle of this.voices) handle.stop();
    this.stopInhale?.();
    this.stopInhale = null;
    this.stopPump = null;
    this.stopRailCrank = null;
    this.roverMotor(null);
  }
  routeReport(input) {
    input.connect(this.reportEQ);
  }
  createRooms(ctx) {
    return [0.68, 1.48].map((seconds) => {
      const conv = ctx.createConvolver(), gain = ctx.createGain();
      conv.buffer = impulse(ctx, seconds, 5.6);
      this.roomSend.connect(conv).connect(gain).connect(this.bus);
      gain.gain.value = 0.12;
      return gain;
    });
  }
  useIndoorAcoustics({ doorOpening = () => this.doorOpen, zoneAt = houseAcousticZone, ballast } = {}) {
    this.indoor = { doorOpening, zoneAt };
    this.ballastFixture = ballast;
    this.ballastIntensity = 1;
    if (globalThis.OfflineAudioContext) void this.prepareIndoorFoley();
    if (this.ctx && this.bus && !this.indoorDry) this.createIndoorGraph();
  }
  indoorRoute(listener, event) {
    return houseSoundRoute(listener, { ...event.position, floorY: event.floorY },
      this.indoor?.doorOpening() ?? this.doorOpen);
  }
  indoorPlacement(point, height, floorY = point.floorY) {
    const floor = this.listenerFloor ?? this.floor ?? 0;
    const ear = { x: this.x ?? 0, y: this.earY ?? floor + 1.55, z: this.z ?? 0, floorY: floor };
    const source = { x: point.x, y: height ?? point.earY ?? (point.y ?? 0) + 1.35, z: point.z };
    const route = this.indoorRoute(ear, { position: source, floorY: floorY ?? point.y });
    return { ...route, position: route.arrival, pan: .84 * this.placement(route.arrival).pan,
      volume: route.gain / (1 + .18 * route.range) };
  }
  createIndoorGraph() {
    const ctx = this.ctx;
    this.indoorDry = ctx.createGain();
    this.indoorSend = ctx.createGain();
    this.listenPresence = bodycamPresence(ctx, this.indoorDry, this.bus);
    const recordings = Object.fromEntries(Object.entries(recordedRoomFiles)
      .map(([zone, file]) => [zone, this.samples.get(file)]));
    this.indoorRooms = createIndoorReturns(ctx, this.indoorSend, this.indoorDry, recordings);
    this.bodycamClose = ctx.createGain();
    this.bodycamClose.connect(this.indoorDry);
    this.playerBreathInput = ctx.createBiquadFilter();
    this.playerBreathInput.type = "highpass";
    this.playerBreathInput.frequency.value = 135;
    this.playerBreathInput.connect(this.bodycamClose);
    this.updateIndoorBed();
  }
  updateIndoorBed() {
    if (!this.indoorRooms) return;
    const { currentTime: now } = this.ctx;
    const position = { x: this.x ?? 0, y: this.earY ?? 1.55, z: this.z ?? 0,
      floorY: this.listenerFloor ?? this.floor ?? 0 };
    const zone = this.listenerRoom ?? this.indoor.zoneAt(position);
    if (this.indoorZone !== zone) {
      this.indoorZone = zone;
      for (const [name, { control, send }] of Object.entries(this.indoorRooms))
        control.gain.setTargetAtTime(name === zone ? send : 0, now, .095);
    }
    const fixture = this.ballastFixture;
    if (!fixture || !this.ctx.createPanner) return;
    const mix = this.indoorPlacement(fixture, fixture.y, fixture.floorY);
    const recorded = this.samples.get(recordedHum);
    if (!this.ballastGain || (recorded && this.ballastSource.buffer !== recorded)) {
      this.ballastSource?.stop();
      this.ballastSource?.disconnect();
      this.ballastPath?.disconnect();
      this.ballastGain?.disconnect();
      const source = this.ctx.createBufferSource();
      source.buffer = recorded ?? ballastLoop(this.ctx);
      source.loop = true;
      this.ballastSource = source;
      this.ballastGain = this.ctx.createGain();
      this.ballastGain.gain.value = 0;
      this.ballastPath = spatialPath(this.ctx, source, mix, this.indoorSend);
      this.ballastPath.connect(this.ballastGain);
      this.ballastGain.connect(this.indoorDry);
      source.start();
    }
    this.ballastPath.update(mix, now);
    const level = .086 * this.ballastIntensity * mix.volume * (zone === "side-room" ? .7 : 1);
    this.ballastGain.gain.setTargetAtTime(level, now, .095);
  }
  bindInteractions(bus, onTake) {
    this.interactions = bus;
    const unsubscribe = bus.subscribe(event => {
      const mix = this.playInteraction(event);
      if (mix) onTake?.(event, mix);
    });
    return () => {
      if (this.interactions === bus) this.interactions = null;
      unsubscribe();
    };
  }
  contactTakes(event, mix) {
    return indoorContactTakes(event, mix, name => this.samples.has(name));
  }
  playInteraction(event) {
    const { type, local, position, floorY } = event;
    if (type === "ballast-hum") {
      this.ballastFixture = { ...position, floorY };
      this.ballastIntensity = event.intensity;
      this.updateIndoorBed();
      return;
    }
    if (this.playing === false || event.intensity <= 0) return;
    const bodycam = local && (type === "gear-rustle" || type === "wall-brush");
    const nearFoot = local && isFootstep(type);
    const mix = nearFoot || bodycam
      ? { volume: 1, pan: nearFoot ? (this.foot++ % 2 ? .12 : -.12) : 0, cutoff: 16000 }
      : this.indoorPlacement(position, position.y, floorY);
    if (mix.range > 24) return;
    const result = { ...mix, volume: 0, duration: 0 };
    for (const take of this.contactTakes(event, mix)) {
      // Ceiling hardware radiates on the receiving side of the slab.
      const path = take.radiated ? { ...mix, modes: [], reverb: .26 } : mix;
      const cutoff = take.radiated ? take.cutoff : Math.min(mix.cutoff, take.cutoff);
      const delay = take.delay + Math.min(.065, (mix.range ?? 0) / 343);
      const dryLevel = nearFoot ? (take.layered ? .76 : .37) : 1;
      const close = bodycam || (local && take.close);
      this.sample(take.name, dryLevel * mix.volume * take.level, take.pitch, delay, mix.pan,
        cutoff, "effects", null, undefined, undefined, { ...path, offset: take.offset,
          duration: take.duration, highpass: take.highpass, lowShelf: take.lowShelf, close, nearFoot: nearFoot && !close });
      const clip = this.samples.get(take.name);
      if (clip) {
        result.volume = Math.max(result.volume, dryLevel * mix.volume * take.level);
        result.duration = Math.max(result.duration,
          delay + Math.min(take.duration ?? Infinity, clip.duration - (take.offset ?? 0)) / take.pitch);
      }
    }
    return result;
  }
  setListenMode(held) {
    if (held && !this.listenHeld) this.listenTime = 4.5;
    if (!held) this.listenTime = 0;
    this.listenHeld = held;
  }
  setListenFocus(amount) {
    this.listenFocus = Math.max(0, Math.min(1, amount));
  }
  get listening() {
    return this.listenTime > 0;
  }
  updateIndoorBreath(dt, sprint) {
    this.listenTime = sprint ? 0 : Math.max(0, (this.listenTime ?? 0) - dt);
    const now = this.ctx.currentTime;
    const focus = this.listening ? this.listenFocus ?? 1 : 0;
    this.bodycamClose.gain.setTargetAtTime(1 - .965 * focus, now, .06);
    this.listenPresence.gain.setTargetAtTime(2.1 * focus, now, .14);
    this.air.gain.setTargetAtTime(0, now, .18);
    if (this.listening || now < (this.nextPlayerBreath ?? 0)) return;
    this.breathTake = ((this.breathTake ?? 0) + 1) % 3;
    const variation = [.05, -.035, .015][this.breathTake];
    const strain = this.strain || 0;
    const panicked = strain > .58 || now < (this.panicUntil ?? 0);
    const capture = panicked ? recordedBreath.panic : recordedBreath.calm;
    const recorded = this.samples.has(capture);
    const offsets = panicked ? [0, 1.65, 2.45] : [0, 1.16, 2.39];
    const duration = panicked ? 1.24 : 1.16;
    this.nextPlayerBreath = now + 3.65 - 1.56 * strain + variation * 3;
    this.sample(recorded ? capture : "infected-breath.wav", .075 + .067 * strain + (panicked ? .03 : 0),
      recorded ? 1 + variation : 1.08 + variation, 0, 0, recorded ? 4900 : 2050,
      "effects", null, undefined, undefined, { playerBreath: true,
        offset: recorded ? offsets[this.breathTake] : .19, duration: recorded ? duration : .96 });
  }
  async start() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      const ctx = this.ctx;
      this.samples.set("lift-motor", liftMotor(ctx));
      this.samples.set("dispatch-bell", dispatchBell(ctx));
      this.samples.set("crew-locator", locatorChirp(ctx));
      this.samples.set("sleeve-brush", sleeveBrush(ctx));
      this.samples.set("receiver-static", receiverBurst(ctx));
      this.out = ctx.createGain();
      this.out.gain.value = 0;
      this.out.connect(ctx.destination);
      this.bus = ctx.createDynamicsCompressor();
      this.bus.threshold.value = -6;
      this.bus.knee.value = 6;
      this.bus.attack.value = 0.003;
      this.bus.release.value = 0.095;
      this.bus.ratio.value = 8;
      this.bus.connect(this.out);
      this.roomSend = ctx.createGain();
      this.roomSend.gain.value = 1;
      this.footBus = ctx.createGain();
      this.footBus.gain.value = footLevel;
      this.footBus.connect(this.bus);
      const footRoom = ctx.createGain();
      footRoom.gain.value = 0.28;
      this.footBus.connect(footRoom).connect(this.roomSend);
      this.reportEQ = ctx.createBiquadFilter();
      this.reportEQ.type = "lowshelf";
      this.reportEQ.frequency.value = 155;
      this.reportEQ.gain.value = 3.2;
      this.reportEQ.connect(this.bus);
      this.reportEQ.connect(this.roomSend);
      this.yardReportEQ = ctx.createBiquadFilter();
      this.yardReportEQ.type = "lowshelf";
      this.yardReportEQ.frequency.value = 155;
      this.yardReportEQ.gain.value = 3.2;
      this.yardReportEQ.connect(this.bus);
      this.shedReturn = ctx.createConvolver();
      this.shedReturn.normalize = false;
      this.shedReturn.buffer = shedImpulse(ctx);
      const roofTone = ctx.createBiquadFilter();
      roofTone.type = "lowpass";
      roofTone.frequency.value = 4200;
      roofTone.Q.value = .55;
      this.shedReturn.connect(roofTone).connect(this.bus);
      this.rooms = this.createRooms(ctx);
      const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate),
        data = buffer.getChannelData(0);
      let smooth = 0;
      for (let i = 0; i < data.length; i++) {
        smooth = 0.976 * smooth + 0.024 * (Math.random() * 2 - 1);
        data[i] = smooth;
      }

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const gain = ctx.createGain();
      gain.gain.value = this.indoor ? 0 : .23;
      source.connect(gain).connect(this.out);
      source.start();
      this.air = gain;
      this.machine = ctx.createGain();
      this.machine.gain.value = 0;
      const motor = ctx.createOscillator();
      motor.type = "triangle";
      motor.frequency.value = 56;
      motor.connect(this.machine).connect(this.out);
      motor.start();
      // A repeating pulse with a second, slower mechanical beat, both phase-continuous.
      const engine = ctx.createOscillator();
      engine.setPeriodicWave(
        ctx.createPeriodicWave(
          new Float32Array(10),
          Float32Array.of(
            0,
            0.8,
            0.38,
            0.62,
            0.17,
            0.27,
            0.12,
            0.19,
            0.06,
            0.09,
          ),
        ),
      );
      engine.frequency.value = 43;
      const governor = ctx.createOscillator(),
        drift = ctx.createGain();
      governor.frequency.value = 5.7;
      drift.gain.value = 0.9;
      governor.connect(drift).connect(engine.frequency);
      this.engine = engine;
      this.engineFilter = ctx.createBiquadFilter();
      this.engineFilter.type = "lowpass";
      this.engineFilter.Q.value = 0.55;
      this.enginePan = ctx.createStereoPanner();
      this.engineGain = ctx.createGain();
      this.engineGain.gain.value = 0;
      engine
        .connect(this.engineFilter)
        .connect(this.enginePan)
        .connect(this.engineGain)
        .connect(this.out);
      governor.start();
      engine.start();
      if (this.indoor) this.createIndoorGraph();
    }
    this.active(true);
    await this.ctx.resume();
    await Promise.all([this.prepare(), this.indoor && this.prepareIndoorFoley()]);
  }
  active(on, fadeSeconds = 0.04) {
    if (!on) {
      this.setListenMode(false);
      this.setListenFocus(0);
      this.nextPlayerBreath = 0;
      if (this.engineGain) {
        const t = this.ctx.currentTime;
        this.engineGain.gain.cancelScheduledValues(t);
        this.engineGain.gain.setValueAtTime(0, t);
        this.engineRunning = false;
      }
    }
    if (!on || !this.enabled) this.clearVoices();
    this.playing = on;
    if (this.out)
      this.out.gain.setTargetAtTime(
        on && this.enabled ? 0.6 : 0,
        this.ctx.currentTime,
        fadeSeconds,
      );
  }
  toggle() {
    this.enabled = !this.enabled;
    this.active(this.playing);
    return this.enabled;
  }
  reportSample(slot) {
    if (!slot)
      return Math.random() < 0.5 ? "report.wav" : "side-report-alt.wav";
    this.reportIndex = ((this.reportIndex || 0) + 1) % rifleShots.length;
    return rifleShots[this.reportIndex];
  }
  report(slot, point = this) {
    // One accepted shot starts one attack. Reflections come from the room impulse.
    this.sample(
      this.reportSample(slot),
      slot ? 1.65 : 1.02,
      0.99 + Math.random() * 0.02,
      0,
      0,
      0,
      "shot",
      null,
      shedSend(this,point),
    );
    if (this.footBus && this.enabled) {
      const t = this.ctx.currentTime,
        g = this.footBus.gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(footLevel * 0.67, t);
      g.setTargetAtTime(footLevel, t + 0.065, 0.05);
    }
  }
  roomPlacement(point, emitterY) {
    const origin = { x: this.x ?? 0, z: this.z ?? 0, earY: this.earY };
    const source = Number.isFinite(emitterY) ? {x:point.x, z:point.z, earY:emitterY} : point;
    const route = soundRoute(origin, source);
    const direct = this.placement(point).pan;
    // Keep the far ear in the dry mix even when the source is exactly to one side.
    const pan =
      0.84 *
      (direct + (this.placement(route.arrival).pan - direct) * route.shade);
    return { ...route, pan, volume: route.gain / (1 + route.range * 0.14) };
  }
  dispatchSound(point, kind) {
    const { volume, pan, cutoff } = this.roomPlacement(point);
    if (kind === "bell") {
      for (const delay of [0, 0.28])
        this.sample(
          "dispatch-bell",
          volume * 0.38,
          1,
          delay,
          pan,
          Math.min(5400, cutoff),
        );
    } else
      this.sample(
        kind === "stamp"
          ? "impact_metal_light_000.ogg"
          : "impact_soft_medium_001.ogg",
        volume * 0.26,
        kind === "stamp" ? 0.76 : 0.89,
        0,
        pan,
        Math.min(3900, cutoff),
      );
  }
  roverMotor(point, speed = 0) {
    const ctx = this.ctx;
    if (!point || !this.playing || !this.enabled || !ctx ||
        Math.hypot(point.x - this.x, point.z - this.z) > 10) {
      if (this.driveMotor) {
        const motor = this.driveMotor;
        motor.level.gain.setTargetAtTime(0, ctx.currentTime, .016);
        motor.voice.stop(ctx.currentTime + .09);
        this.driveMotor = null;
      }
      return;
    }
    if (!this.driveMotor) {
      const voice = ctx.createOscillator(), level = ctx.createGain();
      const pan = ctx.createStereoPanner(), filter = ctx.createBiquadFilter();
      voice.type = "triangle";
      filter.type = "lowpass";
      level.gain.value = 0;
      voice.connect(filter).connect(pan).connect(level);
      level.connect(this.bus);
      level.connect(this.roomSend);
      voice.onended = () => {
        for (const node of [voice, filter, pan, level]) node.disconnect();
      };
      voice.start();
      this.driveMotor = {voice, filter, pan, level, tick: -1};
    }
    const motor = this.driveMotor, now = ctx.currentTime;
    if (now - motor.tick < .04) return;
    motor.tick = now;
    const mix = this.roomPlacement(point);
    motor.voice.frequency.setTargetAtTime(103 + 69 * speed, now, .09);
    motor.filter.frequency.setTargetAtTime(Math.min(mix.cutoff, 780), now, .05);
    motor.pan.pan.setTargetAtTime(mix.pan, now, .05);
    motor.level.gain.setTargetAtTime(mix.volume * Math.max(0, 1 - mix.range / 10) * (.019 + .013 * speed), now, .05);
  }
  pumpRattle(point) {
    if (!this.playing || !this.enabled || Math.hypot(this.x - point.x, this.z - point.z) > 11) return;
    const {volume, pan, cutoff} = this.roomPlacement(point);
    for (const [delay, pitch, gain] of [[0, 1.14, 0.19], [0.13, 0.92, 0.11], [0.29, 1.05, 0.08]])
      this.sample("impact_metal_light_000.ogg", volume * gain, pitch, delay, pan, Math.min(4600, cutoff));
  }
  pumpPressure(point, venting) {
    if (!venting || !this.ctx || !this.enabled || !this.playing ||
        Math.hypot(this.x - point.x, this.z - point.z) > 13) {
      this.stopPump?.();
      this.stopPump = null;
      return;
    }
    if (this.stopPump) return;
    if (!this.samples.has("pump-vent")) this.samples.set("pump-vent", pumpVent(this.ctx));
    const mix = () => {
      const {range, volume, pan, cutoff} = this.roomPlacement(point);
      return {volume: volume * 0.64 * Math.max(0, 1 - range / 13), pan, cutoff};
    };
    const start = mix();
    this.stopPump = this.sample("pump-vent", start.volume, 1, 0, start.pan, start.cutoff, "effects", mix);
  }
  drawerContact(point, beat) {
    const {volume, pan, cutoff, range} = this.roomPlacement(point);
    if (range > 10) return;
    const gain = volume * (1 - range / 10);
    if (beat === "open") {
      this.sample("sleeve-brush", gain * 0.45, 0.78, 0, pan, Math.min(cutoff,3200));
    } else {
      if (beat === "take") this.sample("impact_soft_medium_001.ogg", gain * 0.23, 1.12, 0, pan, cutoff);
      this.sample("impact_metal_light_000.ogg", gain * 0.16, 0.86, 0.08, pan, Math.min(cutoff,3800));
    }
  }
  rollerSound(point, cue) {
    if (!this.playing || !this.enabled || Math.hypot(point.x - this.x, point.z - this.z) > 16) return;
    const {volume, pan, cutoff, range} = this.roomPlacement(point);
    const level = volume * Math.max(0, 1 - range / 16);
    if (!level) return;
    if (cue === "joint") {
      this.sample("impact_metal_light_000.ogg", level * .11, .73, 0, pan, Math.min(cutoff, 2500));
    } else if (cue === "arrive") {
      this.sample("impact_metal_medium_001.ogg", level * .43, .79, 0, pan, Math.min(cutoff, 4300));
      this.sample("impact_metal_light_000.ogg", level * .18, 1.13, .075, pan, Math.min(cutoff, 5600));
    } else if (cue === "load" || cue === "take") {
      this.sample("impact_soft_medium_001.ogg", level * .42, .88, 0, pan, Math.min(cutoff, 3500));
      this.sample("impact_metal_light_000.ogg", level * .21, cue === "take" ? 1.21 : .91, .033, pan, cutoff);
    }
  }
  caseContact(point, beat) {
    const {volume, pan, cutoff} = this.roomPlacement(point);
    const impact = beat === "impact";
    this.sample(impact ? "impact_metal_medium_002.ogg" : "impact_metal_light_000.ogg",
      volume * (impact ? 0.50 : 0.19), impact ? 0.77 : 1.21, 0, pan, Math.min(cutoff, impact ? 3000 : 5100));
  }
  liftSound(point, cue) {
    const { volume, pan, cutoff } = this.roomPlacement(point);
    const source = cue === "gate" ? "impact_metal_medium_001.ogg" : cue === "motor" ? "lift-motor" : "dispatch-bell";
    this.sample(source, volume * (cue === "arrival" ? 0.24 : 0.55), cue === "arrival" ? 0.74 : 1, 0, pan, cutoff);
  }
  relayContact(point, contact) {
    const { volume, pan, cutoff } = this.roomPlacement(point);
    if (contact === "seated" || contact === "latched") {
      this.sample(
        "impact_metal_medium_002.ogg",
        volume * 0.34,
        contact === "seated" ? 0.82 : 1.1,
        contact === "seated" ? 0.12 : 0,
        pan,
        Math.min(cutoff, 3200),
      );
    } else {
      this.sample(
        "impact_metal_light_000.ogg",
        volume * 0.23,
        contact === "closed" ? 1.25 : 0.94,
        0,
        pan,
        Math.min(cutoff, 4900),
      );
    }
  }
  curtainBrush(point, speed) {
    const {range, volume, pan, cutoff} = this.roomPlacement(point, 1.3);
    if (range >= 8) return;
    const strength = Math.min(1, Math.abs(speed) / 3.5);
    this.sample("pvc-brush.wav", volume * (1 - range / 8) * (0.26 + 0.24 * strength),
      0.88 + strength * 0.24, 0, pan, Math.min(cutoff, 5900));
  }
  curtainImpact(point, beat) {
    const s = this.roomPlacement(point);
    this.sample(
      beat === 1
        ? "impact_metal_medium_002.ogg"
        : "impact_metal_medium_001.ogg",
      s.volume * (0.39 + beat * 0.1),
      0.7 + beat * 0.09,
      0,
      s.pan,
      Math.min(s.cutoff, 3600),
    );
    this.sample(
      "impact_metal_light_000.ogg",
      s.volume * 0.22,
      1.09,
      0.082,
      s.pan,
      Math.min(s.cutoff, 4400),
    );
    if (beat === 2)
      this.sample(
        "infected-breath.wav",
        s.volume * 0.37,
        0.86,
        0.07,
        s.pan,
        Math.min(s.cutoff, 2200),
      );
  }
  distressAlert() {
    this.tone(890, 635, 0.13, 0.064);
    this.tone(635, 465, 0.18, 0.055, "sine", 0.16);
  }
  receiverCue(cue, point) {
    const mix = this.indoorPlacement(point, point.y, point.floorY);
    const staticCue = cue !== "lock" && cue !== "resume";
    if (staticCue) {
      const gain = cue === "crt" ? .40 : cue === "blocked" ? .32 : cue === "carrier" ? .045 : .16;
      this.sample("receiver-static", gain * mix.volume, cue === "crt" ? 1.18 : 1, cue === "end" ? .065 : 0,
        mix.pan, Math.min(mix.cutoff, 4050), "effects", null, undefined, undefined, { ...mix, highpass: 590 });
    }
    if (cue === "crt" || cue === "blocked" || cue === "interference") return;
    const level = cue === "carrier" ? .032 : .059;
    this.sample("crew-locator", level * mix.volume, cue === "end" ? .59 : .76, 0, mix.pan,
      Math.min(mix.cutoff, 2450), "effects", null, undefined, undefined, mix);
  }
  swipeContact(point, ownSide) {
    const local = ownSide !== undefined;
    const mix = local ? { volume: 1, pan: ownSide * 0.3, cutoff: 9500 } : this.roomPlacement(point);
    if (!local && mix.range >= 12) return;
    const gain = local ? 0.86 : 0.73 * mix.volume * (1 - mix.range / 12);
    this.sample("impact_soft_heavy_000.ogg", gain, 0.83, 0, mix.pan, Math.min(5000, mix.cutoff));
    this.sample("sleeve-brush", gain * 0.68, 1.28, 0.019, mix.pan, Math.min(5500, mix.cutoff));
  }
  swipeMiss(origin, yaw) {
    const hand = { x: origin.x + 0.62 * Math.sin(yaw), z: origin.z + 0.62 * Math.cos(yaw) };
    const distance = Math.hypot(hand.x - this.x, hand.z - this.z);
    if (!(distance < 6)) return;
    const { volume, pan, cutoff } = this.roomPlacement(hand);
    this.sample("sleeve-brush", volume * (1 - distance / 6) * 1.8, 1.65, 0, pan, Math.min(cutoff, 4800));
  }
  repairFastened(point) {
    const {volume, pan, cutoff} = this.roomPlacement(point);
    this.sample("sleeve-brush", volume * 0.6, 0.89, 0, pan, Math.min(3200, cutoff));
    this.sample("impact_metal_light_000.ogg", volume * 0.19, 1.18, 0.09, pan, Math.min(4100, cutoff));
  }
  caseReceived(point) {
    const {volume, pan, cutoff} = this.roomPlacement(point);
    this.sample("impact_soft_medium_001.ogg", volume * .30, .92, 0, pan, Math.min(cutoff, 2900));
    this.sample("impact_metal_light_000.ogg", volume * .17, 1.12, .045, pan, Math.min(cutoff, 4300));
  }
  rescueContact(point, contact) {
    const { volume, pan, cutoff } = this.roomPlacement(point);
    const fabric = contact === "grip" || contact === "release";
    const sound = fabric ? "sleeve-brush" :
      contact === "lift" ? "impact_soft_medium_001.ogg" : "impact_metal_light_000.ogg";
    const rate = { grip: 0.84, lift: 0.76, release: 1.32, up: 1.12 }[contact];
    this.sample(sound, volume * (fabric ? 0.45 : 0.24), rate, 0, pan, Math.min(cutoff, 3100));
  }
  locator(point) {
    const s = this.roomPlacement(point);
    const distress = point.type === "rescue";
    const repeats = distress ? 3 : 2;
    for (let i = 0; i < repeats; i++)
      this.sample(
        "crew-locator",
        s.volume * (distress ? 0.42 : 0.36),
        distress ? 1.12 : i ? 0.92 : 1,
        0.105 + i * (distress ? 0.15 : 0.22),
        s.pan,
        s.cutoff,
      );
  }
  enemy(point, slot = 1) {
    const s = this.roomPlacement(point);
    this.sample(
      this.reportSample(slot),
      Math.min(0.64, 3 / (s.range + 2)) * s.gain,
      0.98,
      0,
      s.pan,
      Math.min(s.cutoff, Math.max(1700, 7400 - s.range * 170)),
      "shot",
      null,
      shedSend(this,point),
    );
  }
  voicePlacement(point, kind) {
    if (this.indoor) {
      const mix = this.indoorPlacement(point);
      const fade = Math.max(0, Math.min(1, (23 - mix.range) / 5));
      return { ...mix, volume: mix.volume * fade };
    }
    if (kind === "listener") {
      const mix = this.roomPlacement(point);
      const fade = Math.max(0, Math.min(1, (12 - mix.range) / 3));
      return {...mix, volume:mix.volume * fade, cutoff:Math.min(mix.cutoff, 4800)};
    }
    if (kind === "response" || kind === "yard-chain") {
      // Both the voice and the chain arrive through the selected doorway.
      const mix = this.roomPlacement(point);
      const fade = Math.max(0, Math.min(1, (24 - mix.range) / 4));
      return { ...mix, volume: mix.volume * fade };
    }
    if (kind === "infected" || inYard(point.x,point.z)) {
      const mix = this.roomPlacement(point);
      return { ...mix, cutoff: Math.min(mix.cutoff, 2200 + mix.volume * 4200) };
    }
    const caller = kind === "caller";
    const limit = caller ? 24 : 16;
    const path = caller ? transferSoundPath(this, point) : baySoundPath(this, point);
    if (!(path < limit)) return { volume: 0, pan: 0, cutoff: 1450 };
    const direct = Math.hypot(point.x - this.x, point.z - this.z);
    const blocked = path - direct > (caller ? 0.8 : 1);
    return {
      volume: Math.min(1, (limit - path) / 3) / (1 + path * (caller ? 0.14 : 0.1)),
      pan: this.roomPlacement(point).pan,
      cutoff: blocked ? 1450 : caller ? 5400 : 5100 - path * 90,
    };
  }
  voiceTake(kind, point, name, weight, pitch, { delay = 0, width = 1, ceiling = 20000, channel, onTake, onEnded } = {}) {
    let lastX, lastZ, lastYaw, lastEarY, lastDoor, sourceX, sourceY, sourceZ, sourceEarY, sourceCrouch;
    const follow = () => {
      const door = this.indoor?.doorOpening();
      if (lastX === this.x && lastZ === this.z && lastYaw === this.yaw &&
          lastEarY === this.earY && sourceX === point.x && sourceZ === point.z &&
          sourceY === point.y && sourceEarY === point.earY && sourceCrouch === point.crouch &&
          lastDoor === door) return null;
      lastX = this.x;
      lastZ = this.z;
      lastYaw = this.yaw;
      lastEarY = this.earY;
      lastDoor = door;
      sourceEarY = point.earY;
      sourceCrouch = point.crouch;
      sourceX = point.x;
      sourceY = point.y;
      sourceZ = point.z;
      const mix = this.voicePlacement(point, kind);
      return { ...mix, volume: mix.volume * weight, pan: mix.pan * width, cutoff: Math.min(mix.cutoff, ceiling) };
    };
    const mix = follow();
    if (!mix || this.playing === false) return;
    // Nearby voices may come into earshot before the recorded take finishes.
    if (!mix.volume && Math.hypot(point.x - this.x, point.z - this.z) > (kind === "caller" ? 32 : 24)) return;
    if (onTake && this.samples.has(name)) onTake(this.samples.get(name).duration / pitch, delay);
    return this.sample(name, mix.volume, pitch, delay, mix.pan, mix.cutoff, channel,
      follow, undefined, onEnded, this.indoor ? mix : undefined);
  }
  infected(point, action, pitch = 0.9 + Math.random() * 0.2, delay = 0, name = voice[action],
    { weight = action === "breath" ? .48 : .75, ceiling } = {}) {
    const now = this.ctx?.currentTime ?? 0;
    const active = this.infectedVoices.get(point);
    if (active && active.until > now) {
      // The same throat cannot make a second cry on every round of a burst.
      if (active.action === action || active.action === "hurt" || action === "breath") return;
    }
    let take;
    const release = () => {
      if (this.infectedVoices.get(point) === take) this.infectedVoices.delete(point);
    };
    const stop = this.voiceTake("infected", point, name, weight, pitch, { delay, ceiling, onEnded: release });
    if (!stop) return;
    active?.stop();
    take = { action, until: now + delay + this.samples.get(name).duration / pitch, stop };
    this.infectedVoices.set(point, take);
    return () => {
      release();
      stop();
    };
  }
  infectedHurt(point, id) {
    // Each actor keeps a recognisable register across hits and on both clients.
    const pitch = .88 + .24 * ((id * .61803398875) % 1);
    return this.infected(point, "hurt", pitch, 0, id % 2 ? "infected-hurt-alt.wav" : voice.hurt);
  }
  caller(event, cue, point = event, onTake) {
    this.stopInhale?.();
    this.stopInhale = null;
    if (!Number.isFinite(this.x) || !Number.isFinite(this.z)) return false;
    const audible = transferSoundPath(this, point) < 24;
    if (cue === "inhale") {
      this.stopInhale = this.voiceTake("caller", point, voice.breath, 0.88, 0.71, { ceiling: 3200, channel: "caller", onTake });
    } else if (cue === "cry") {
      this.voiceTake("caller", point, voice.call, 1.14, 0.72, { onTake });
      this.voiceTake("caller", point, voice.hurt, 0.33, 0.64, { delay: 0.34, width: 0.72, ceiling: 2100 });
    } else if (cue === "break") {
      this.voiceTake("caller", point, voice.hurt, 0.62, 1.03, { ceiling: 3300, onTake });
    }
    return audible;
  }
  listenerCue(event, point, onTake) {
    if (event.cue === "orient")
      return this.voiceTake("listener", point, "sleeve-brush", .67, .89, {onTake});
    if (event.cue === "search")
      return this.voiceTake("listener", point, voice.breath, .52, listenerInhaleRate, {onTake});
  }
  startle(point, onTake) {
    return this.voiceTake("mate-fall", point, voice.startle, 0.68, 1.09, { ceiling: 4900, onTake });
  }
  yardAnswer(point, onTake) {
    return this.voiceTake("yard-answer", point, voice.startle, .94, .78, {onTake});
  }
  railCrank(point, turning) {
    const buffer = this.samples.get("rail-crank.wav");
    if (!turning || !this.playing || !this.enabled || !buffer) {
      this.stopRailCrank?.();
      this.stopRailCrank = null;
      return;
    }
    if (this.stopRailCrank && this.ctx.currentTime < this.nextCrankAt) return;
    this.stopRailCrank = this.voiceTake("rail-crank",point,"rail-crank.wav",.38,1);
    this.nextCrankAt = this.ctx.currentTime + buffer.duration;
  }
  railRing(point, onTake) {
    return this.voiceTake("yard-line-confirm", point, "rail-ring.wav", .74, 1, {onTake});
  }
  yardChain(point, onTake) {
    return this.voiceTake("yard-chain", point, "yard-chain.wav", .91, 1, {onTake});
  }
  gateResponse(event, onTake) {
    if (!Number.isFinite(this.x) || !Number.isFinite(this.z)) return;
    if (event.cue === "answer") {
      this.voiceTake("response", event, voice.hurt, 0.70, 0.81, { ceiling: 3600, onTake });
    } else if (event.cue === "strike") {
      this.voiceTake("response", event, "impact_metal_medium_002.ogg", 0.40, 0.83, { ceiling: 4600 });
      this.voiceTake("response", event, "impact_metal_light_000.ogg", 0.27, 1.14, { delay: 0.036, ceiling: 6500, onTake });
    }
  }
  sleeper(event, cue, point = event, onTake) {
    if (!Number.isFinite(this.x) || !Number.isFinite(this.z)) return;
    if (cue === "stir") this.voiceTake("sleeper", point, "impact_metal_light_000.ogg", 0.16, 0.74);
    this.voiceTake("sleeper", point, cue === "wake" ? voice.call : voice.breath,
      cue === "wake" ? 0.91 : cue === "stir" ? 0.67 : 0.53,
      cue === "breath" ? 0.86 : 1.04, { delay: cue === "stir" ? 0.1 : 0, onTake });
  }
  bodyLand(point) {
    const s = this.roomPlacement(point);
    this.sample("impact_soft_heavy_000.ogg", s.volume * 0.83, 0.78, 0, s.pan, Math.min(s.cutoff, 2400));
    this.sample("footstep_concrete_001.ogg", s.volume * 0.28, 0.7, 0.045, s.pan, Math.min(s.cutoff, 3400));
  }
  bodyImpact(point, down = false, part) {
    const s = this.roomPlacement(point);
    const clothed = part === "arm" || part === "leg";
    const sample = down
      ? "impact_punch_heavy_000.ogg"
      : clothed
        ? "impact_soft_medium_001.ogg"
        : "impact_punch_medium_001.ogg";
    this.sample(
      sample,
      s.volume * (clothed ? 0.9 : 1.05),
      (part === "head" ? 1.03 : 0.8) + Math.random() * 0.13,
      0,
      s.pan,
      s.shade ? s.cutoff : 0,
    );
  }
  listener(x, z, yaw, earY, { pitch = 0, roll = 0, floorY, roomId } = {}) {
    this.earY = earY;
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.listenerFloor = floorY;
    this.listenerRoom = roomId;
    if (this.ctx?.listener)
      orientListener(this.ctx.listener, { x, y: earY ?? (floorY ?? this.floor ?? 0) + 1.55, z }, yaw, pitch, roll);
    if (!this.ctx || this.ctx.currentTime < this.nextVoiceUpdate) return;
    const now = this.ctx.currentTime;
    this.nextVoiceUpdate = now + 1 / 30;
    this.updateIndoorBed();
    for (const handle of this.voices) handle.update(now);
  }
  placement(point) {
    const dx = point.x - (this.x || 0),
      dz = point.z - (this.z || 0),
      d = Math.hypot(dx, dz);
    return {
      volume: 1 / (1 + d * 0.14),
      pan: Math.max(
        -1,
        Math.min(
          1,
          (Math.cos(this.yaw || 0) * dx - Math.sin(this.yaw || 0) * dz) /
            Math.max(1, d),
        ),
      ),
    };
  }
  surface(kind, point) {
    const spatial = this.roomPlacement(point, point.y),
      list =
        kind === "wood"
          ? wood
          : kind === "metal" || kind === "armor"
            ? metal
            : stone;
    this.sample(
      list[Math.random() < 0.5 ? 0 : 1],
      spatial.volume * 0.72,
      0.88 + Math.random() * 0.26,
      0,
      spatial.pan,
      spatial.shade ? spatial.cutoff : 0,
    );
  }
  goggleHit(point, material) {
    const {volume, pan, cutoff} = this.roomPlacement(point, point.y);
    if (material === "glass")
      this.sample("filter-glass.wav", volume * .57, 1.04, 0, pan, Math.min(9200, cutoff));
    else if (material === "metal")
      this.sample("impact_metal_light_000.ogg", volume * .43, 1.41, 0, pan, Math.min(7600, cutoff));
    else
      this.sample("impact_soft_medium_001.ogg", volume * .17, material === "rubber" ? 1.16 : .90, 0, pan, Math.min(3000, cutoff));
  }
  glass(point, strength = 1) {
    const { volume, pan, cutoff } = this.roomPlacement(point);
    this.sample(
      "glass-break.wav",
      volume * 0.5 * strength,
      0.94 + Math.random() * 0.08,
      0,
      pan,
      Math.min(cutoff, 6800),
    );
  }
  casing(point, bounce) {
    const { volume, pan, cutoff } = this.roomPlacement(point);
    this.sample(
      "impact_metal_light_000.ogg",
      volume * (bounce === 1 ? 0.085 : 0.034),
      1.45 + Math.random() * 0.18,
      0,
      pan,
      Math.min(cutoff, 6500),
    );
  }
  electric(point) {
    const { volume, pan, cutoff } = this.roomPlacement(point);
    this.sample(
      "arc.wav",
      volume * 0.36,
      0.93 + Math.random() * 0.14,
      0,
      pan,
      Math.min(cutoff, 9500),
    );
  }
  fixtureTick(point) {
    const { volume, pan, cutoff } = this.roomPlacement(point);
    this.sample(
      "impact_metal_light_000.ogg",
      volume * 0.04,
      1.7,
      0,
      pan,
      Math.min(cutoff, 3800),
    );
  }
  hitPlayer() {
    if (this.ctx && this.indoor) {
      this.panicUntil = this.ctx.currentTime + 4;
      this.nextPlayerBreath = this.ctx.currentTime + .18;
    }
    this.sample("impact_soft_heavy_000.ogg", 0.88, 0.83);
  }
  gear() {
    if (this.indoor && this.samples.has(recordedCloth)) {
      this.sample(recordedCloth, .21, 1, 0, 0, 6800, "effects", null, undefined, undefined, { close: true });
      return;
    }
    this.sample("impact_metal_light_000.ogg", 0.14, 0.78);
  }
  latch() {
    this.sample("impact_metal_light_000.ogg", 0.26, 1.35);
  }
  crawlStroke(point) {
    const place = point
      ? this.roomPlacement(point, (point.y ?? yardFloor(point.x, point.z)) + .14)
      : { volume: 1, pan: 0, cutoff: 2800 };
    this.sample(
      "sleeve-brush",
      0.5 * place.volume,
      0.93 + Math.random() * 0.12,
      0,
      place.pan,
      Math.min(2800, place.cutoff),
      "foot",
    );
  }
  distantStep(point, phase, weight, soleY) {
    if (this.indoor && this.interactions) {
      const floorY = point.floorY ?? point.y ?? 0;
      const event = { type: "footstep", surface: point.surface ?? (floorY >= 3.06 ? "wood" : "concrete"),
        position: { x: point.x, y: Math.max(floorY + .065, soleY ?? -Infinity), z: point.z },
        floorY, intensity: weight ?? .55, actorId: point.actorId };
      this.interactions.emitInteraction(event);
      return;
    }
    // A teammate snapshot reports its floor; imported foot joints provide a world-space ankle.
    const height = soleY ?? (point.y ?? yardFloor(point.x, point.z)) + .08;
    const s = this.roomPlacement(point, height);
    if (s.range > 18.4) return;
    const surface = yardSteps[yardFooting(point.x,point.z)];
    if (surface) {
      this.sample(surface[phase % 2],s.volume*.35*(weight ?? .7),.97,0,s.pan,
        Math.min(s.cutoff, 1900 + s.volume*3500),"foot");
      return;
    }
    if (weight === undefined) {
      this.sample(
        boots[phase % 3],
        s.volume * 0.26,
        0.89,
        0,
        s.pan,
        Math.min(s.cutoff, 2900),
        "foot",
      );
      return;
    }
    const take = soles[phase % 2][Math.floor(phase / 2) % 3];
    this.sample(
      take,
      s.volume * 0.42 * weight,
      weight > 1 ? 0.94 : 1.02,
      0,
      s.pan,
      Math.min(s.cutoff, 1800 + s.volume * 3600),
      "foot",
    );
  }
  mixRooms(x, z, yard) {
    const open = Math.max(0, Math.min(1, (x - 4) / 4));
    this.rooms[0].gain.setTargetAtTime(
      yard ? .016 + .052*yardRoof(x,z) : 0.25 * (1 - open),
      this.ctx.currentTime,
      0.12,
    );
    this.rooms[1].gain.setTargetAtTime(yard ? 0 : 0.36 * open, this.ctx.currentTime, 0.14);
  }
  motion(dt, sprint, x, z, powerAge) {
    if (!this.ctx || !this.rooms) return;
    const yard = inYard(x,z);
    this.mixRooms(x,z,yard);
    this.strain =
      (this.strain || 0) +
      ((sprint ? 1 : 0) - (this.strain || 0)) *
        (1 - Math.exp(-dt * (sprint ? 1.4 : 0.42)));
    if (this.indoorDry) this.updateIndoorBreath(dt, sprint);
    else {
      this.breathPhase = (this.breathPhase || 0) + dt * (2.5 + this.strain * 2);
      this.air.gain.setTargetAtTime(
        0.09 + (1 + Math.sin(this.breathPhase)) * 0.26 * this.strain,
        this.ctx.currentTime,
        0.045,
      );
    }
    this.machine.gain.setTargetAtTime(
      powerAge === undefined && !yard
        ? 0.028 / (1 + Math.hypot(x - 32, z - 1) * 0.28)
        : 0,
      this.ctx.currentTime,
      0.18,
    );
    const running = this.playing && !yard && powerAge !== undefined && powerAge >= 0;
    const now = this.ctx.currentTime;
    if (
      running === this.engineRunning &&
      (!running || now < this.nextEngineMix)
    )
      return;
    this.engineRunning = running;
    this.nextEngineMix = now + 0.08;
    const load = running ? Math.min(1, powerAge / 0.95) : 0;
    const placement = running ? this.roomPlacement(GENERATOR) : null;
    this.engineGain.gain.setTargetAtTime(
      placement ? (0.065 + 0.07 * load) * placement.volume : 0,
      now,
      0.055,
    );
    this.engine.frequency.setTargetAtTime(29 + 14 * load, now, 0.075);
    if (placement) {
      this.engineFilter.frequency.setTargetAtTime(
        Math.min(1450, placement.cutoff),
        now,
        0.09,
      );
      this.enginePan.pan.setTargetAtTime(placement.pan, now, 0.09);
    }
  }
  tone(a, b, len, volume, type = "sine", delay = 0) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx,
      t = ctx.currentTime + delay,
      osc = ctx.createOscillator(),
      g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(a, t);
    osc.frequency.exponentialRampToValueAtTime(b, t + len);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(volume, t + 0.007);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    osc.connect(g).connect(this.out);
    osc.start(t);
    osc.stop(t + len + 0.01);
  }
  step(weight = 1, surface = "concrete", point = this, level = 1) {
    const side = this.foot++ % 2,
      foot = soles[side],
      pan = side ? 0.13 : -0.13;
    this.take =
      ((this.take || 0) + 1 + Math.floor(Math.random() * 2)) % foot.length;
    const run = weight > 1,
      pitch = (run ? 0.91 : weight < 0.5 ? 1.08 : 1) + Math.random() * 0.06;
    if (inYard(point.x,point.z)) {
      surface = yardFooting(point.x,point.z);
      if (yardSteps[surface]) {
        this.sample(yardSteps[surface][side],weight*.52*level,pitch,0,pan,5400,"foot");
        return;
      }
    }
    this.sample(foot[this.take], weight * 0.66 * level, pitch, 0, pan, 5600, "foot");
    if (run || surface === "stairs") {
      this.sample(
        "impact_soft_medium_001.ogg",
        (run ? 0.23 : 0.11) * level,
        0.78 + Math.random() * 0.12,
        0.015,
        pan,
        850,
        "foot",
      );
      this.sample(
        boots[this.take % 3],
        (run ? 0.16 : 0.1) * level,
        1.14,
        0.045,
        pan,
        2300,
        "foot",
      );
    }
  }
}
