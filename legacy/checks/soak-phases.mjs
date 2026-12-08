import assert from "node:assert/strict";

const firstChapter = ["search", "hold", "extract"];
const secondChapter = ["recover", "deliver", "egress", "lift"];

// A checkpoint retry flushes its own counters. Pair first-chapter windows
// from the original attempt with second-chapter windows from the winning run.
export function winningPhases(samples, wins, wipeRounds) {
  const windows = new Map(samples.map(sample => [sample.label, sample.rows]));
  for (const {label, rows} of samples) {
    for (const {frameWindow} of rows) {
      const total = Object.values(frameWindow.stages).reduce((n, s) => n + s.frames, 0);
      assert.equal(total, frameWindow.frames, label + " unattributed frames");
    }
  }
  return Array.from({length:wins}, (_, index) => {
    const round = index + 1;
    const win = windows.get("win-" + round);
    const first = wipeRounds.includes(round) ? windows.get("wipe-" + round) : win;
    assert(win?.length === 2 && first?.length === 2, "incomplete round " + round);
    return win.map((row, seat) => {
      const phases = {};
      assert.equal(row.seat, seat);
      assert.equal(first[seat].seat, seat);
      for (const stage of [...firstChapter, ...secondChapter]) {
        const source = firstChapter.includes(stage) ? first[seat] : row;
        const stats = source.frameWindow.stages[stage];
        assert(stats?.frames >= 12, "insufficient frames for round " + round + " seat " + seat + " " + stage);
        phases[stage] = stats;
      }
      return phases;
    });
  });
}

// Each departing seat is sampled after the same menu settles and GC runs.
// Compare to that seat's own first departure, so persistent ambient sources
// or browser implementation details never get mistaken for leaks in later joins.
export function checkSoakCleanup(samples, rejoins) {
  assert(rejoins >= 4 && rejoins % 2 === 0);
  const byLabel = new Map(samples.map(s => [s.label, s.rows]));
  const leftBaseline = [];
  for (let turn = 1; turn <= rejoins; turn++) {
    const i = (turn - 1) % 2;
    const departed = byLabel.get("left-" + turn)[i];
    const first = leftBaseline[i] ??= departed;
    for (const key of ["documents","jsEventListeners","visibility"]) {
      assert.equal(departed[key],first[key],"after leaving seat " + i + ": " + key);
    }
    assert.equal(departed.voices.active,first.voices.active,"ambient sources after leaving seat " + i);
    assert.equal(departed.opened-departed.closed,0,"departed socket still live");
    const joined = byLabel.get("rejoined-" + turn);
    for (const [j,row] of joined.entries()) {
      assert.equal(row.opened-row.closed,1,"rejoined socket count");
      const warm = byLabel.get("rejoined-1")[j];
      assert.equal(row.documents,warm.documents,"rejoined documents");
      assert.equal(row.jsEventListeners,warm.jsEventListeners,"rejoined listeners");
    }
  }
  for (const {label,rows} of samples) {
    if (!/^(win|wipe|left)-/.test(label)) continue;
    for (const row of rows) {
      assert.equal(row.trackedVoices,0,label + " retained infected voice");
      assert.equal(row.inhaling,false,label + " retained inhale");
    }
  }
}

// Hits create shared-geometry decals on demand. A heavier firefight may
// use more slots, but previous slots must survive and the other roots must
// match at equivalent warm checkpoints.
export function checkSceneReuse(samples) {
  for (const seat of [0,1]) {
    let slots=[], winningRoots, joinedScene;
    for (const {label,rows} of samples) {
      const row=rows[seat], pool=row.markIds, fixed=row.otherRootIds;
      const left=label.startsWith("left-") && (Number(label.slice(5))-1)%2===seat;
      assert.equal(row.seat,left ? null : seat);
      assert.equal(row.impactMarks,pool.length);
      assert(pool.length<=64 && row.visibleImpactMarks<=pool.length,label+" decal capacity");
      assert.deepEqual(pool.slice(0,slots.length),slots,label+" replaced decal slots");
      assert.equal(new Set([...pool,...fixed]).size,row.sceneRoots,label+" unclassified scene roots");
      assert.equal(pool.length+fixed.length,row.sceneRoots);
      slots=pool;
      if (label.startsWith("win-") && Number(label.slice(4))>=2) {
        winningRoots ??= fixed;
        assert.deepEqual(fixed,winningRoots,label+" warm scene changed outside the decal pool");
      }
      if (label==="paired" || label.startsWith("rejoined-")) {
        assert.equal(row.visibleImpactMarks,0,label+" visible old impact");
        joinedScene ??= [...pool,...fixed];
        assert.deepEqual([...pool,...fixed],joinedScene,label+" clean starting scene changed");
      }
    }
  }
}
