import test from "node:test";
import assert from "node:assert/strict";
import { winningPhases, checkSoakCleanup, checkSceneReuse } from "./soak-phases.mjs";

function window(label, names, frames) {
  return { label, rows: [0, 1].map(seat => ({
    seat,
    frameWindow: {
      frames: names.length * frames,
      stages: Object.fromEntries(names.map(k => [k, { frames }])),
    },
  })) };
}

test("compare the original first chapter with only the winning second-chapter attempt", () => {
  const first = ["search", "hold", "extract"];
  const second = ["recover", "deliver", "egress", "lift"];
  const samples = [
    window("win-1", [...first, ...second], 40),
    window("wipe-2", [...first, "recover"], 60),
    window("retry-2", [], 0),
    window("win-2", second, 80),
  ];
  const phases = winningPhases(samples, 2, [2]);
  assert.equal(phases[1][1].hold.frames, 60);
  assert.equal(phases[1][1].recover.frames, 80);
  delete samples[3].rows[1].frameWindow.stages.lift;
  samples[3].rows[1].frameWindow.frames -= 80;
  assert.throws(() => winningPhases(samples, 2, [2]), /insufficient frames.*seat 1 lift/);
});

test("catch a single retained ambient source on a seat's second departure", () => {
  function row(open) {
    return { voices: { active: 4 }, documents: 2, jsEventListeners: 40, visibility: 2,
      opened: 1, closed: open ? 0 : 1, trackedVoices: 0, inhaling: false };
  }
  const samples = [];
  for (let turn=1; turn<=4; turn++) {
    samples.push({label:"left-"+turn, rows: [row(turn%2 === 0), row(turn%2 === 1)]});
    samples.push({label:"rejoined-"+turn, rows:[row(true),row(true)]});
  }
  checkSoakCleanup(samples, 4);
  samples[4].rows[0].voices.active++;
  assert.throws(() => checkSoakCleanup(samples, 4), /ambient sources after leaving seat 0/);
});

test("restarting preserves decal slots and rejects even one replaced static object", () => {
  const sample=(label,ids,visible)=>({label,rows:[0,1].map(seat=>({
    seat,markIds:ids,impactMarks:ids.length,visibleImpactMarks:visible,
    otherRootIds:[3,5,9],sceneRoots:3+ids.length,
  }))});
  const rows=[sample("win-2",[11],1),sample("win-3",[11,18],2),sample("paired",[11,18],0),sample("rejoined-1",[11,18],0)];
  checkSceneReuse(rows);
  rows[1].rows[1].otherRootIds=[3,6,9];
  assert.throws(()=>checkSceneReuse(rows),/warm scene changed/);
  rows[1].rows[1].otherRootIds=[3,5,9];
  rows[3].rows[1].visibleImpactMarks=1;
  assert.throws(()=>checkSceneReuse(rows),/visible old impact/);
  rows[3].rows[1].visibleImpactMarks=0;
  rows[3].rows[1].markIds=[12,18];
  assert.throws(()=>checkSceneReuse(rows),/replaced decal slots/);
});
