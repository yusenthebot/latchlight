import assert from "node:assert/strict";
import test from "node:test";
import { englishHud } from "../src/hud-english.js";
import { chapterObjectives, DOCK, SWITCH, casePassHint, handoffHint } from "../src/chapter.js";
import { pressHint, ticketPresses } from "../src/dispatch.js";
import { repairPrompt } from "../src/field-repair.js";
import { rescuePrompt } from "../src/rescue.js";
import { BAYS } from "../src/annex.js";
import { callText } from "../src/squad-radio.js";
import { bindSoundCaptions, soundCaption } from "../src/sound-captions.js";

function hasEnglishLabel(source) {
  assert.match(source, /\p{Script=Han}/u);
  const result = englishHud(source);
  assert.doesNotMatch(result, /\p{Script=Han}/u, source);
  assert.match(result, /[a-z]/i);
  assert.deepEqual(result.match(/\d+/g), source.match(/\d+/g));
}

test("chapter goals, location names and changing armor and scores", () => {
  for (const source of Object.values(chapterObjectives)) {
    assert.doesNotMatch(englishHud(source), /\p{Script=Han}/u);
  }
  for (const [area] of BAYS) hasEnglishLabel(area);
  for (const message of [
    "收货库西墙 · 压 02 号存根", "北侧检修廊", "辊道接箱位", "E 将记录箱放上辊道",
    "记录箱正在向西输送 · 到辊道卸箱端接应", "E 从辊道取回记录箱", "记录箱已到西端 · 前往辊道接箱位",
    "稳住电源，击退增援　2/3 批　·　发电机房门口异响",
    "已进舱 · 搭档在循环水泵房　Q 呼叫进梯",
    "护甲 47　/　搭档 倒地　/　感染者 4　·　呼号者在吸气　/　修补包 2",
    "你 5　∶　7 对手", "已倒地　3 秒后复活", "AK · 步枪　23　备弹 62",
    "正在修补护甲　68%", "按住 E 搜取个人补给 · 02 号抽盘　50%",
    "E 拉收货铃 · 铃响在库内", "已到安全屋 · 搭档在楼梯折返平台　Q 呼叫",
  ]) hasEnglishLabel(message);
  assert.equal(englishHud("AK · 步枪　23　备弹 62"),"AK · Rifle  23  Reserve 62");
  assert.equal(englishHud("你 5　∶　7 对手"),"You 5 : 7 Opponent");
  assert.equal(englishHud("循环水泵房"),"Cooling Pump Room");
  for (const message of ["装甲 88　/　感染者 3","感染区 · 装配间","前往二层 ROVER 终端撤离",
    "场内还有 4 名感染者 · M 查看平面图","E　接入 ROVER 并撤离","XD · 手枪　08 / 08","R　补充弹药"])
    hasEnglishLabel(message);
  assert.equal(englishHud("00:32"),"00:32");
  assert.equal(englishHud("陌生的测试地点"),"陌生的测试地点");
});

test("two roles can read handoff, ticket, revive and field repair instructions", () => {
  for (const carrier of [0,1]) {
    const self={id:0,...(carrier===0?DOCK:SWITCH)}, peer={id:1,...(carrier===1?DOCK:SWITCH)};
    for (const docking of [false,true]) for (const operating of [false,true]) {
      for (const interrupted of [false,true])
        hasEnglishLabel(handoffHint({carrier,docking,operating},self,peer,0.42,interrupted));
    }
  }
  for (const manifest of [0,1,2]) for (const operator of [0,1]) {
    for (const seat of [0,1]) for (let press=0;press<ticketPresses.length;press++) {
      const initial={posted:null, manifest,operator,seat,press,elapsed:0.24};
      for (const ticket of [initial,{...initial,elapsed:0},{...initial,posted:0},{...initial,posted:1}])
        hasEnglishLabel(pressHint(ticket,press,seat));
    }
  }
  for (const seconds of [0.23,1.28,2]) for(const injured of [false,true])
    hasEnglishLabel(rescuePrompt(seconds,injured));
  const donor={hp:47,fieldPatching:0.64}, recipient={hp:35,fieldPatching:0};
  hasEnglishLabel(repairPrompt(donor,recipient));
  hasEnglishLabel(repairPrompt(recipient,donor));
  assert.equal(englishHud("移交中断 · 按住 E 别松 · 等搭档压下手柄"),
    "Handoff interrupted · Keep holding E · Waiting for partner to hold the lever");
});

test("radio calls, creature captions and sound directions preserve the original event semantics", () => {
  for (const type of ["meet","case","supply","power","exit","lift","rescue","dock","switch","ticket"])
    hasEnglishLabel("搭档 · 备件库　"+callText(type,0,1)+"　F 回应");
  for (let gate=0; gate<4; gate++) {
    hasEnglishLabel("搭档 · "+callText("response",gate)+"　F 回应");
  }
  hasEnglishLabel("维修车间检修门　Q 报告增援来向");
  for (const kind of ["caller","sleeper","response","radio","mate-fall"]) {
    const cues={"mate-fall":["startle"],caller:["inhale","cry","break"],sleeper:["breath","stir","wake"],response:["answer","strike"],radio:["meet","rescue"]};
    for (const cue of cues[kind]) {
      const event={kind,cue,type:cue};
      for (const pan of [-0.9,0,0.9]) {
        const source=soundCaption(event,{volume:1,pan});
        const translated=englishHud(source);
        hasEnglishLabel(source);
        if (pan<0) assert.match(translated,/^Left · /);
        if (pan>0) assert.match(translated,/^Right · /);
      }
      assert.equal(englishHud(soundCaption(event,{volume:0,pan:0})), "");
    }
  }
  const checkbox=new EventTarget(), creature={textContent:""},locator={textContent:""};
  const tracks=bindSoundCaptions({querySelector:()=>checkbox},creature,locator,englishHud);
  checkbox.checked=true;
  tracks.follow({kind:"caller",cue:"inhale",eid:1},()=>({volume:1,pan:0.8}),1,0,0);
  assert.equal(creature.textContent,"Right · Long inhale behind a mask");
  tracks.tick(1050);
  assert.equal(creature.textContent,"Long inhale behind a mask");
  tracks.showLocator({kind:"radio",type:"rescue",eid:2},{volume:1,pan:-0.8});
  assert.equal(locator.textContent,"Left · Rapid distress beacon");
  tracks.clear();
});

test("pump room warnings and the shared kit receipt follow the local player's language", async () => {
  const { pumpReliefPrompt } = await import("../src/pump-relief-prompt.js");
  const { newPumpRelief, PUMP_CABINET, PUMP_VALVE } = await import("../src/pump-relief.js");
  const pump = newPumpRelief();
  const player = {id: 0, x:PUMP_CABINET.x, z:PUMP_CABINET.z - 0.45};
  const line = (change, position = player) => englishHud(pumpReliefPrompt({...pump, ...change}, position));
  assert.match(line({taker:0, progress:0.46}), /repair kit\s+46%/);
  assert.equal(line({taker:1}), "Your partner is taking the repair kit");
  assert.match(line({phase:"warning"}), /Pressure rising/);
  assert.match(line({phase:"spray", hitMask:1}), /Release E/);
  assert.equal(line({phase:"held", holder:1, claimedBy:0}), "You took the repair kit");
  assert.equal(line({claimedBy:1}), "Your partner took the repair kit");
  const lever = {...player, x:PUMP_VALVE.x, z:PUMP_VALVE.z - .45};
  assert.match(line({}, lever), /Hold E on the bypass/);
  assert.match(line({phase:"held", holder:0}, lever), /Keep holding E/);
  assert.equal(line({}, {...player,z:1}), "");
});

test("a cut-off gasp cannot become audible to a late listener or silence a newer voice", () => {
  const checkbox = new EventTarget(), field = {textContent:""};
  const tracks = bindSoundCaptions({querySelector:()=>checkbox}, field, {textContent:""}, englishHud);
  checkbox.checked = true;
  let volume = 0;
  const mix = () => ({volume, pan:0.7});
  tracks.follow({kind:"mate-fall",cue:"startle",eid:4}, mix, .86, 0, 0);
  tracks.end(4, 90);
  volume = 1;
  tracks.tick(180);
  assert.equal(field.textContent, "");
  tracks.follow({kind:"mate-fall",cue:"startle",eid:5}, mix, .86, 0, 200);
  tracks.end(4, 250);
  assert.equal(field.textContent, "Right · A sharp, guttural gasp");
  tracks.end(5, 300);
  assert.equal(field.textContent, "A sharp, guttural gasp");
  tracks.tick(1001);
  assert.equal(field.textContent, "");
});

test("recorder pass prompts distinguish both roles and the AI invitation in English", () => {
  for (const seat of [0,1]) {
    assert.equal(casePassHint({carrier:0,passInvite:0},seat,true),"");
    assert.equal(casePassHint({carrier:0,passInvite:3},seat,false),"");
    hasEnglishLabel(casePassHint({carrier:0,passInvite:3},seat,true));
    for (const offering of [false,true]) for (const accepting of [false,true]) {
      const pass = {from:0,to:1,offering,accepting,progress:.4};
      const hint = casePassHint({pass,carrier:0},seat,false);
      hasEnglishLabel(hint);
      if (offering && accepting) assert.match(englishHud(hint),/40%/);
    }
  }
  hasEnglishLabel("你接过了记录箱");
  hasEnglishLabel("搭档接过了记录箱");
});
