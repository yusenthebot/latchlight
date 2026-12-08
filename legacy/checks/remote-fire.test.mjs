import assert from "node:assert/strict";
import test from "node:test";
import { shotCadence } from "../src/remote-fire.js";

test("平稳连接的单发在下一次显示时立即播放，同批后续按房主节拍分开",()=>{
  const play=shotCadence();
  play.enqueue("first",3,1000);
  assert.equal(play.take(1001,3),"first");
  play.enqueue("second",3.133,1133);
  play.enqueue("third",3.266,1134);
  assert.equal(play.take(1135,3.266),"second");
  assert.equal(play.take(1152,3.266),null);
  assert.equal(play.take(1260,3.3),"third");
  assert.equal(play.take(1277,3.32),null);
});

test("过期、不在同一场景及过长队列不会把所有旧表现连续播出",()=>{
  const play=shotCadence();
  play.enqueue("stale",0,0);
  assert.equal(play.take(400,0),null);
  for(let n=0;n<10;n++) play.enqueue(n,n*.133,630);
  assert.equal(play.take(631,9*.133),7);
  play.clear();
  assert.equal(play.take(750,1.25),null);
  play.enqueue("new life",0,751);
  assert.equal(play.take(752,0),"new life");
});

test("刚送到的旧单发在后续安静快照已推进时过期",()=>{
  const play=shotCadence();
  play.enqueue("old",2,1200);
  assert.equal(play.take(1201,2.9),null);
  play.enqueue("current",3,1220);
  assert.equal(play.take(1221,3),"current");
});

test("长停顿后先收到旧枪、晚几帧才收到安静快照时也不追播",()=>{
  const play=shotCadence();
  play.observe(5,400);
  play.observe(5.033,1300);
  play.enqueue("old",5.033,1300);
  assert.equal(play.take(1315,5.033),null);
  play.observe(5.9,1385);
  play.enqueue("fresh",5.9,1385);
  assert.equal(play.take(1390,5.9),"fresh");
});

test("房主等待掉线席位时暂停房间时钟，重连后的新枪仍然播放",()=>{
  const play=shotCadence();
  play.observe(5,100);
  play.observe(5,1600,false);
  play.observe(5.033,1640);
  play.enqueue("new",5.033,1640);
  assert.equal(play.take(1641,5.033),"new");
});


test("弹数显示只补回尚未呈现的确认发数，清队列后立即使用房主弹数", () => {
  const cadence = shotCadence();
  for (const stamp of [1,1.13,1.26]) cadence.enqueue(stamp,stamp,800);
  assert.equal(cadence.pendingCount,3);
  assert.equal(cadence.take(800,1.26),1);
  assert.equal(cadence.pendingCount,2);
  cadence.clear();
  assert.equal(cadence.pendingCount,0);
});
