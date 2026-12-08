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

export function indoorContactTakes({ id, surface, type, intensity, local }, mix) {
  const variant = id * 0.61803398875 % 1;
  const jitter = (variant - .5) * .12;
  let takes;
  if (type === "footstep") {
    const [level, cutoff, pitch] = sole[surface], bank = foley[surface];
    takes = [[bank[Math.floor(variant * bank.length)], level, pitch, cutoff, 0],
      ["impact_soft_medium_001.ogg", .15 + .13 * intensity, .78, 920, .009]];
    if (local && intensity > .72) takes.push([cloth[id % cloth.length], .10, .94, 3650, .026]);
  } else if (type === "gear-rustle" || type === "wall-brush") {
    takes = [[cloth[id % cloth.length], type === "gear-rustle" ? .16 : .22, 1, 4850, 0]];
  } else {
    takes = mechanical[type] ?? [];
  }
  if (mix.occludedBy === "slab" && (type === "footstep" || type === "infected-stumble")) {
    takes = [...takes, ["impact_soft_heavy_000.ogg", .49, .84, 250, .008],
      ["yard-chain.wav", .16, .91, 1700, .035, .105, .17, true]];
  }
  return takes.map(([name, level, pitch, cutoff, delay, offset, duration, radiated]) =>
    ({ name, level: level * intensity, pitch: pitch + jitter, cutoff: cutoff * (1 + jitter),
      delay, offset, duration, radiated }));
}
