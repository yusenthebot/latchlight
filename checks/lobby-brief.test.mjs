import assert from "node:assert/strict";
import test from "node:test";
import { Campaign } from "../tools/campaign.mjs";

test("an empty lobby and a saved lobby report only the available chapters",()=>{
  for (const [map, expected] of [[null,null],["blackout-east",2],["night-yard",3]]) {
    const record = map && {map,crew:[{},{}]};
    const c = new Campaign({read:()=>({record})});
    assert.deepEqual(c.lobbyBrief(),{savedChapter:expected,liveChapter:null});
    assert.equal(c.players.size,0);
    c.add();
    assert.deepEqual(c.lobbyBrief(),{savedChapter:expected,liveChapter:null});
    c.add();
    assert.deepEqual(c.lobbyBrief(),{savedChapter:expected,liveChapter:record ? null : 1});
  }
});

test("a live chapter and a host checkpoint are separate, including after leaving the room",()=>{
  const c = new Campaign(), a=c.add(), b=c.add();
  c.enterSafehouse([a,b]);
  c.saved={map:"blackout-east"};
  assert.deepEqual(c.lobbyBrief(),{liveChapter:1,savedChapter:2});
  c.startRelay();
  assert.deepEqual(c.lobbyBrief(),{liveChapter:2,savedChapter:2});
  c.startYard(true);
  assert.equal(c.lobbyBrief().liveChapter,3);
  c.stage="won";
  assert.equal(c.lobbyBrief().liveChapter,null);
  c.remove(b);
  assert.deepEqual(c.lobbyBrief(),{liveChapter:null,savedChapter:2});
});

test("public objective follows the encounter and changes when the north gate answers", async () => {
  const {objectiveKey, chapterObjectives} = await import("../src/campaign-objective.js");
  const {englishHud} = await import("../src/hud-english.js");
  const room = new Campaign();
  for (const stage of ["search","hold","extract","safehouse","recover","deliver","egress","lift"]) {
    room.stage = stage;
    assert.equal(objectiveKey(room), stage);
    assert.doesNotMatch(englishHud(chapterObjectives[stage]), /\p{Script=Han}/u);
  }
  room.startYard(true);
  assert.equal(objectiveKey(room), "yardCall");
  room.yardLine.clearedAt = 0;
  assert.equal(objectiveKey(room), "yardMuster");
  assert.equal(objectiveKey({stage:"constructor"}), null);
});
