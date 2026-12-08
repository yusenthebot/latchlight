import { isFootstep } from "./interaction-bus.js";

const clip = name => "cc0-foley/" + name;
const take = (name, level, cutoff, pitch = 1) => [clip(name + ".wav"), level, pitch, cutoff, 0];
const clothing = [take("cloth-a", .20, 6900), take("cloth-b", .20, 6900), take("cloth-c", .20, 6900)];
const recordedFeet = {
  wet: [take("puddle-a", .57, 9100), take("puddle-b", .57, 9100)],
  metal: [take("metal-step-a", .44, 9700), take("metal-step-b", .44, 9700), take("metal-step-c", .44, 9700)],
  debris: [take("glass-crunch", .46, 8700), take("glass-crunch", .43, 7600, .94)],
};
const recordedContacts = {
  "door-latch": take("door-latch", .53, 7800),
  "door-creak": take("door-creak", .37, 6100),
  "door-rattle": take("door-rattle", .31, 3900),
  "door-shudder": take("door-rattle", .45, 6200, .95),
  "door-slam": take("door-slam", .79, 7800),
  "cart-roll": take("cart-roll", .40, 5600),
  "cart-squeak": take("cart-squeak", .35, 6400),
  "cart-scrape": take("metal-drag", .56, 6900),
  "ballast-arc": take("ballast-starter", .37, 8700),
  "ceiling-thud": take("ceiling-thud", .60, 720),
  "ceiling-drag": take("metal-drag", .48, 1200),
  "lamp-sway": take("door-rattle", .17, 6600, 1.12),
};
const clutter = {
  metal: take("metal-step-b", .45, 7700, 1.11),
  glass: take("glass-crunch", .48, 9000, 1.08),
  cardboard: take("cardboard-drop", .53, 4800),
  wood: ["impact_wood_medium_001.ogg", .44, 1, 4600, 0],
  debris: take("glass-crunch", .36, 5400, .89),
};
export const recordedRoomFiles = {
  corridor: clip("corridor-ir.wav"),
  stairwell: clip("stair-ir.wav"),
};
export const recordedHum = clip("ballast-hum.wav");
export const recordedBreath = {
  calm: clip("breath-calm.wav"),
  panic: clip("breath-panic.wav"),
};
export const recordedCloth = clothing[0][0];
export const recordedFiles = [...new Set([
  ...Object.values(recordedFeet).flat().map(([name]) => name),
  ...Object.values(recordedContacts).map(([name]) => name),
  ...clothing.map(([name]) => name),
  ...Object.values(recordedRoomFiles),
  ...Object.values(recordedBreath),
  recordedHum, clutter.cardboard[0],
])];

const foley = {
  concrete: ["footstep_concrete_000.ogg", "footstep_concrete_001.ogg", "footstep_concrete_002.ogg"],
  tile: ["StoneL1.ogg", "StoneR2.ogg", "StoneL3.ogg", "StoneR1.ogg"],
  linoleum: ["footstep_concrete_002.ogg", "footstep_concrete_000.ogg", "footstep_concrete_001.ogg"],
  metal: ["impact_metal_medium_001.ogg", "impact_metal_medium_002.ogg"],
  wood: ["yard-timber-a.wav", "yard-timber-b.wav"],
  debris: ["yard-ballast-a.wav", "yard-ballast-b.wav"],
};
const sole = {
  concrete: [.59, 5400, .97], tile: [.55, 8200, 1.02], linoleum: [.45, 3700, 1.05],
  metal: [.31, 6600, .95], wood: [.55, 4900, .98], debris: [.48, 7400, 1],
};
const cloth = ["house-weave-1", "house-weave-2", "house-weave-3"];
const mechanical = {
  "door-latch": [["impact_metal_light_000.ogg", .31, 1.04, 6250, 0],
    ["yard-chain.wav", .15, .94, 5250, .018, .065, .21],
    ["impact_metal_medium_001.ogg", .17, .83, 1800, .035]],
  "door-creak": [["rail-crank.wav", .34, .92, 3700, 0, .18, .68],
    ["pvc-brush.wav", .12, .92, 2800, .09]],
  "pipe-creak": [["rail-crank.wav", .42, .72, 2350, 0, .38, .55, true],
    ["yard-chain.wav", .12, .72, 1400, .07, .08, .22, true]],
  "door-rattle": [["yard-chain.wav", .37, .75, 3300, 0, .06, .36],
    ["impact_metal_light_000.ogg", .22, .74, 1800, .054]],
  "door-slam": [["impact_metal_medium_002.ogg", .67, .82, 5200, 0],
    ["impact_soft_heavy_000.ogg", .65, .72, 1140, .006],
    ["yard-chain.wav", .15, .91, 4900, .026, .04, .32]],
  "cart-scrape": [["rail-crank.wav", .37, 1.08, 5600, 0, .63, .47],
    ["yard-ballast-a.wav", .20, .82, 5800, .025]],
  "cart-squeak": [["rail-crank.wav", .24, 1.32, 6200, 0, .22, .32],
    ["pvc-brush.wav", .11, 1.16, 3500, .014]],
  "glass-break": [["glass-break.wav", .66, 1, 12000, 0],
    ["yard-ballast-b.wav", .18, 1.36, 6800, .06]],
  "grit-crunch": [["yard-ballast-a.wav", .40, 1.07, 8500, 0],
    ["impact_mining_002.ogg", .11, 1.25, 7900, .013]],
  "ballast-arc": [["arc.wav", .26, 1.02, 8200, 0]],
  "infected-breath": [["infected-breath.wav", .48, 1, 7200, 0]],
  "infected-vocal": [["infected-call.wav", .60, 1, 6700, 0]],
  "infected-stumble": [["impact_soft_heavy_000.ogg", .65, .89, 4400, 0],
    ["footstep_concrete_002.ogg", .32, .84, 3900, .049]],
};

export function indoorContactTakes({ id, surface, type, intensity, local }, mix, available = () => true) {
  const variant = id * 0.61803398875 % 1;
  const jitter = (variant - .5) * .12;
  const choose = bank => {
    const files = bank?.filter(([name]) => available(name));
    return files?.[Math.floor(variant * files.length)];
  };
  let takes;
  if (isFootstep(type)) {
    const material = type === "puddle-step" ? "wet" : type === "metal-step" ? "metal" :
      type === "debris-crunch" ? "debris" : surface;
    const recorded = choose(recordedFeet[material]);
    const [level, cutoff, pitch] = sole[material] ?? sole.tile, bank = foley[material] ?? foley.tile;
    takes = recorded ? [recorded] : [[bank[Math.floor(variant * bank.length)], level, pitch, cutoff, 0],
      ["impact_soft_medium_001.ogg", .15 + .13 * intensity, .78, 920, .009]];
    if (local && intensity > .72) {
      const swish = choose(clothing);
      takes.push(swish ? [swish[0], .10, 1, 6800, .026] : [cloth[id % cloth.length], .10, .94, 3650, .026]);
    }
  } else if (type === "gear-rustle" || type === "wall-brush") {
    takes = [choose(clothing) ?? [cloth[id % cloth.length], type === "gear-rustle" ? .16 : .22, 1, 4850, 0]];
  } else if (type === "clutter-bounce") {
    const track = clutter[surface] ?? clutter.debris;
    takes = available(track[0]) ? [track] : [[surface === "metal" ? "impact_metal_medium_001.ogg" :
      "impact_soft_medium_001.ogg", .42, 1, 4800, 0]];
  } else {
    const track = recordedContacts[type];
    const fallback = { "door-shudder": "door-rattle", "cart-roll": "cart-squeak",
      "lamp-sway": "door-rattle", "ceiling-drag": "pipe-creak", "ceiling-thud": "infected-stumble" };
    takes = track && available(track[0]) ? [track] : mechanical[fallback[type] ?? type] ?? [];
  }
  if (mix.occludedBy === "slab" && (isFootstep(type) || type === "infected-stumble")) {
    takes = [...takes, [available(clip("ceiling-thud.wav")) ? clip("ceiling-thud.wav") :
      "impact_soft_heavy_000.ogg", .49, .92, 250, .008, 0, .65],
      ["yard-chain.wav", .16, .91, 1700, .035, .105, .17, true]];
  }
  return takes.map(([name, level, pitch, cutoff, delay, offset, duration, radiated]) =>
    ({ name, level: level * intensity, pitch: pitch + jitter, cutoff: cutoff * (1 + jitter),
      delay, offset, duration, radiated, close: clothing.some(([file]) => name === file) || name.startsWith("house-weave-") }));
}

// Each bank entry is a separate recorded contact. The caller owns the shuffle
// bag so unrelated props and actors cannot reset a surface's sequence.
const bank = (...names) => names.map(name => clip(name + ".wav"));
export const bootBanks = {
  tile: bank("boot-tile-a", "boot-tile-b", "boot-tile-c", "boot-tile-d", "boot-tile-e"),
  concrete: bank("boot-concrete-a", "boot-concrete-b", "boot-concrete-c", "boot-concrete-d", "boot-concrete-e"),
  wet: bank("boot-wet-a", "boot-wet-b", "boot-wet-c", "boot-wet-d", "boot-wet-e"),
  metal: bank("boot-metal-a", "boot-metal-b", "boot-metal-c", "boot-metal-d", "boot-metal-e"),
  wood: bank("boot-wood-a", "boot-wood-b", "boot-wood-c", "boot-wood-d", "boot-wood-e"),
  debris: bank("boot-debris-a", "boot-debris-b", "boot-debris-c", "boot-debris-d", "boot-debris-e"),
};
export const combatBanks = {
  stone: bank("stone-hit-a", "stone-hit-b"),
  grit: bank("stone-grit"),
  metal: bank("steel-hit-a", "steel-hit-b"),
  ring: bank("steel-ring"),
  wood: bank("wood-split-a", "wood-split-b"),
  glass: bank("pane-break"),
  shards: bank("glass-settle"),
  entry: bank("flesh-slap-a", "flesh-slap-b", "flesh-tear"),
  wet: bank("flesh-wet-a", "flesh-wet-b"),
  bone: bank("bone-a", "bone-b"),
  weight: bank("body-drop-a", "body-drop-b"),
  rifleAction: bank("rifle-action-a", "rifle-action-b"),
  casing: bank("brass-floor-a", "brass-floor-b", "brass-floor-c"),
  casingSettle: bank("brass-floor-roll"),
  breaker: bank("breaker-throw-a", "breaker-throw-b"),
  pistolAction: bank("pistol-action-a", "pistol-action-b"),
  sprint: bank("boot-drive-a", "boot-drive-b", "boot-drive-c"),
  cloth: clothing.map(([name]) => name),
};
export const windowRain = clip("window-rain.wav");
export const commercialFiles = [...new Set([
  ...Object.values(bootBanks).flat(), ...Object.values(combatBanks).flat(), windowRain,
])].filter(name => !recordedFiles.includes(name));

const supportingSoles = [...bootBanks.concrete];

const gaitMix = {
  creep: {level: .35, low: .09, follow: .19, gear: .087, delay: .077, pitch: .91, cutoff: 5700},
  walk: {level: .74, low: .16, follow: .20, gear: .115, delay: .047, pitch: .99, cutoff: 8000},
  sprint: {level: .94, low: .31, follow: .27, gear: .27, delay: .030, pitch: 1.045, cutoff: 9400},
  land: {level: .89, low: .60, follow: .48, gear: .28, delay: .033, pitch: .86, cutoff: 7000},
  resident: {level: .44, low: .13, follow: .10, gear: .055, delay: .062, pitch: .94, cutoff: 6600},
};

export function houseFootGait({ local, intensity, gait }) {
  if (gait) return gait;
  if (!local) return "resident";
  // Solo emits fixed walk/crouch/run loads, with a continuous landing load
  // up to .62. This keeps the existing physics/hearing event contract.
  if (intensity > 1) return "sprint";
  if (intensity === .36) return "creep";
  return intensity <= .62 ? "land" : "walk";
}

function layer(name, level, cutoff, delay, { pitch = 1, highpass, lowShelf, offset, duration, close = false } = {}) {
  return { name, level, cutoff, delay, pitch, highpass, lowShelf, offset, duration, close };
}

export function layeredFootTakes(event, draw) {
  const { surface, local, intensity } = event;
  const material = surface === "linoleum" ? "tile" : surface;
  const gait = houseFootGait(event);
  const p = gaitMix[gait];
  const main = draw(bootBanks[material] ?? bootBanks.concrete);
  if (!main) return [];
  const weight = gait === "land" ? Math.min(1, intensity / .62) : local ? 1 : Math.min(1.24, intensity / .60);
  const hardSurface = material === "metal" || material === "wet" || material === "debris";
  const body = draw(combatBanks.weight) ?? "impact_soft_heavy_000.ogg";
  const drive = gait === "sprint" ? draw(combatBanks.sprint) : null;
  const sole = drive ?? (hardSurface || gait === "land" ? draw(supportingSoles) : main);
  const ring = material === "metal" ? draw(combatBanks.ring) : null;
  const clothTake = draw(combatBanks.cloth);
  const pitch = p.pitch * (.972 + Math.random() * .056);
  const variation = weight * (.92 + Math.random() * .16);
  return [
    layer(main, p.level * variation, p.cutoff, 0, { pitch, highpass: material === "metal" ? 140 : 49, lowShelf: hardSurface ? 0 : 2 }),
    layer(body, p.low * variation, material === "wood" ? 360 : 236, .003,
      { pitch: pitch * .93, highpass: 48, lowShelf: 2, duration: .23 }),
    layer(sole, (hardSurface ? p.follow + .21 : p.follow) * variation, hardSurface ? 4700 : 3900,
      hardSurface && gait !== "land" ? .012 : p.delay, { pitch: pitch * .96, highpass: hardSurface ? 255 : 530,
        offset: sole === main ? .067 : 0, duration: gait === "land" ? .25 : .14 }),
    layer(ring, .15 * variation, 6400, .027, { pitch: pitch * .92, highpass: 860, duration: .21 }),
    layer(clothTake, p.gear * variation, gait === "creep" ? 4800 : 6600, p.delay + .019,
      { pitch: pitch * 1.03, highpass: 560, duration: gait === "sprint" ? .28 : .23, close: local }),
  ].filter(take => take.name);
}

export function layeredFallTakes(draw, stair = false, { followUp = false, wall = false } = {}) {
  const heavy = draw(combatBanks.weight);
  if (!heavy) return [];
  const next = stair && !followUp ? draw(combatBanks.weight) : null;
  return [
    layer(heavy, followUp ? .49 : .86, wall ? 3300 : 4100, 0, { pitch: wall ? .96 : .91, highpass: 41, lowShelf: 4 }),
    layer(!followUp && draw(combatBanks.cloth), .32, 5800, .025, { pitch: .82, highpass: 300 }),
    layer(next, .49, 2900, .118, { pitch: .82, highpass: 47, lowShelf: 5 }),
    layer(stair && !followUp && draw(bootBanks.metal), .26, 7800, .128, { pitch: .89, highpass: 340 }),
    layer(stair && draw(combatBanks.ring), .23, 7100, followUp ? .018 : .128, { pitch: .89, highpass: 340 }),
  ].filter(take => take.name);
}
