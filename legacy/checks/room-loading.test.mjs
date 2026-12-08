import assert from "node:assert/strict";
import test from "node:test";
import {beginRoomLoading,endRoomLoading,loadRoomAssetBatch,roomLoadingStage} from "../src/room-loading.js";

function fixture() {
  const keys=["room-loading","room-load-landmark","room-load-image","room-load-place",
    "room-load-count","room-load-meter","room-load-stage"];
  const nodes=Object.fromEntries(keys.map(id=>[id,{
    hidden:true,dataset:{},textContent:"",removeAttribute(k){delete this[k];},
  }]));
  globalThis.document={getElementById:id=>nodes[id]};
  return nodes;
}
const deferred=()=>{
  let resolve,reject;
  const promise=new Promise((ok,fail)=>{resolve=ok;reject=fail;});
  return {promise,resolve,reject};
};

test("only resolved work moves the batch meter; parallel outcomes retain caller order",async()=>{
  const dom=fixture(), a=deferred(), b=deferred();
  beginRoomLoading(3,"coop");
  assert.equal(dom["room-load-image"].src,"assets/briefing/chapter-3.webp");
  assert.equal(dom["room-load-meter"].value,0);
  roomLoadingStage("graphics");
  assert.equal(dom["room-load-meter"].value,0);
  roomLoadingStage("assets");
  const result=loadRoomAssetBatch([a.promise,b.promise,null]);
  assert.equal(dom["room-load-meter"].value,1);
  assert.equal(dom["room-load-meter"].max,5);
  b.resolve("gear");
  await Promise.resolve();
  assert.equal(dom["room-load-meter"].value,2);
  a.resolve("map");
  assert.deepEqual(await result,["map","gear",null]);
  roomLoadingStage("infected");
  assert.equal(dom["room-load-meter"].value,3);
  roomLoadingStage("lighting");
  assert.equal(dom["room-load-meter"].value,4);
  endRoomLoading();
  assert.ok(dom["room-loading"].hidden && dom["room-load-landmark"].hidden);
  assert.equal(dom["room-load-image"].src,undefined);
});

test("a failed load can start again without receiving old completions; versus skips campaign work",async()=>{
  const dom=fixture(), old=deferred(), failure=deferred();
  beginRoomLoading(2);
  const outcome=loadRoomAssetBatch([old.promise,failure.promise]);
  failure.reject(new Error("source missing"));
  await assert.rejects(outcome,/source missing/);
  assert.equal(dom["room-load-meter"].value,0);
  endRoomLoading();
  beginRoomLoading(2,"duel");
  assert.equal(dom["room-load-image"].src,"assets/foyer.jpg");
  assert.equal(dom["room-load-meter"].max,7);
  old.resolve("late");
  await Promise.resolve();
  assert.equal(dom["room-load-meter"].value,0);
  roomLoadingStage("graphics");
  roomLoadingStage("infected");
  assert.equal(dom["room-loading"].dataset.stage,"graphics");
  roomLoadingStage("assets");
  await loadRoomAssetBatch([1,2,3,4,null,5]);
  roomLoadingStage("lighting");
  assert.equal(dom["room-load-meter"].value,6);
  endRoomLoading();
  assert.deepEqual(await loadRoomAssetBatch([0,null]),[0,null]);
});

test("a returning player without a confirmed chapter sees a neutral room image",()=>{
  const dom=fixture();
  beginRoomLoading(null,"coop");
  assert.equal(dom["room-load-image"].src,"assets/foyer.jpg");
  assert.equal(dom["room-load-place"].textContent,"Rejoining your room");
  endRoomLoading();
});
