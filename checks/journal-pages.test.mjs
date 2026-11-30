import test from "node:test";
import assert from "node:assert/strict";
import { journalPages } from "../src/journal-pages.js";

const chapter1 = {chapter:1,outcome:"won",seconds:130,crew:[
  {id:0,kills:5,rescues:1,collected:true}, {id:1,kills:2,rescues:0,collected:false},
],events:[
  {kind:"power",actor:1,seconds:13,area:"维修车间"},
  {kind:"rescue",actor:0,target:1,seconds:37,area:"楼梯折返平台"},
]};
const chapter2 = {chapter:2,outcome:"won",seconds:62,crew:[
  {id:0,kills:1,rescues:0,meters:19,role:"operator"}, {id:1,kills:2,rescues:0,meters:34,role:"courier"},
],events:[
  {kind:"pickup",actor:0,seconds:1,area:"转运厅"},
  {kind:"handoff",actor:1,target:0,seconds:58,area:"撤离货梯"},
]};
const chapter3 = {chapter:3,outcome:"won",seconds:78,crew:[
  {id:0,kills:1,rescues:0,assembled:true}, {id:1,kills:2,rescues:1,assembled:true},
],events:[{kind:"rescue",actor:1,target:0,seconds:36,area:"西侧高台"}],
chain:{status:"rattled",actor:0,seconds:26,area:"东装卸棚",reply:"answered",answer:{seconds:28,area:"轨间横道",infectedId:12}}};
const history = [chapter1,chapter2,chapter3];
const pages = (entries,seat,en) => journalPages({report:entries.at(-1),history:entries},seat,en);

test("each chapter and rescue are attributed to the local reader with the map location and clock",() => {
  const host = pages(history,0,false), guest = pages(history,1,true);
  assert.deepEqual(host.map(p => p.chapter), [1,2,3]);
  assert.equal(host[0].events[1], "0:37 · 楼梯折返平台 · 你救起了搭档。");
  assert.equal(guest[0].events[1], "0:37 · Stair landing · Your partner helped you up.");
  assert.deepEqual(guest[2].events, [
    "0:26 · East loading shed · Your partner rattled the chain curtain.",
    "0:28 · Track crossing · An infected worker responded to the noise.",
    "0:36 · West platform · You helped your partner up.",
  ]);
  assert.deepEqual(guest[2].headers.slice(1), ["Player 1 · Partner","Player 2 · You"]);
  assert.equal(host[0].elapsed, "行动用时 2:10");
  assert.equal(guest[2].elapsed, "Elapsed 1:18");
  assert.match(guest[1].events.join(" "),/You delivered the recorder and your partner connected the receiver/);
  assert.deepEqual(host[0].rows[2], ["收货库补给","已领取","未领取"]);
  assert.deepEqual(guest[1].rows[2], ["Distance carried","19 m","34 m"]);
  assert.deepEqual(guest[1].rows[3], ["Final assignment","Receiver operator","Recorder carrier"]);
  assert.deepEqual(host[2].rows[2], ["到达集合门","已到达","已到达"]);
  assert.doesNotMatch(JSON.stringify(guest), /[\u3400-\u9fff]/u);
});

test("missing pages omit totals and distinguish a legacy summary from a recorded zero",() => {
  const before = {report:chapter3,stage:"won"};
  const [first,second,last] = journalPages(before,1,true);
  for (const page of [first,second]) {
    assert.equal(page.note,"No record survives for this chapter.");
    for (const key of ["elapsed","outcome"]) assert.equal(page[key],"");
    for (const key of ["headers","rows","events"]) assert.deepEqual(page[key],[]);
  }
  const {events,chain,...stats} = chapter3;
  const partial = journalPages({...before,report:stats},0,false).at(-1);
  assert.match(partial.note,/只保留了统计/);
  assert.match(partial.events.join(" "),/状态没有留下记录/);
  assert(last.events.length >= 1);
  const old = pages([{chapter:1,outcome:"unrecorded"},chapter2],0,false);
  assert.equal(old.length, 2);
  assert.equal(old[0].note,"此章没有保留下来的行动记录。");
  assert.match(old[1].events.join(" "), /没有队员被救起/);
  assert.deepEqual(journalPages({},0,true),[]);
});

test("a quiet extraction, early loss, unconfirmed reply and confirmed silence read differently",() => {
  const lines = (chain, outcome="won") => pages([{...chapter3,chain,outcome,omitted:3}],0,true).at(-1);
  const quiet = lines({status:"quiet"});
  assert.match(quiet.events.join(" "),/Both of you reached the muster gate/);
  assert.match(quiet.note,/3 earlier events/);
  assert.match(lines({status:"untripped"},"lost").events.join(" "),/squad went down before/);
  assert.match(lines({...chapter3.chain,reply:"pending"},"lost").events.join(" "),/before a response could be confirmed/);
  assert.match(lines({...chapter3.chain,reply:"none"}).events.join(" "),/No infected worker answered/);
  assert.match(lines(undefined).events.join(" "),/was not recorded/);
});
