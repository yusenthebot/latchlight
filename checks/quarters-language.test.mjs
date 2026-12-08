import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import {preferredLanguage} from "../src/locale.js";
import {quartersFireMode, quartersObjective, quartersPrompt} from "../src/solo-copy.js";
import {recorderScreen} from "../src/bodycam-osd.js";
import {drawHouseMap} from "../src/solo-map.js";
import {RISE} from "../src/solo-layout.js";

test("explicit and saved languages take precedence over supported browser preferences", () => {
  assert.equal(preferredLanguage(null, null, ["en-GB","zh-CN"]), "en");
  assert.equal(preferredLanguage(null, null, ["zh-Hant","en"]), "zh");
  assert.equal(preferredLanguage("xx", null, ["fr","en-US"]), "en");
  assert.equal(preferredLanguage("en", "zh", ["zh-CN"]), "en");
  assert.equal(preferredLanguage("zh-CN", "en", ["en-GB"]), "zh");
  assert.equal(preferredLanguage(null, "zh", ["en-US"]), "zh");
  assert.equal(preferredLanguage(null, null, []), "en");
});

test("live switches retain route parameters and update the existing screen, notice and credits link", async () => {
  const previous = new Map();
  function install(key,value) {
    previous.set(key,Object.getOwnPropertyDescriptor(globalThis,key));
    Object.defineProperty(globalThis,key,{value,configurable:true});
  }
  const select=Object.assign(new EventTarget(),{value:""});
  const doc=Object.assign(new EventTarget(),{title:"Latchlight",documentElement:{lang:""},
    getElementById:()=>select,querySelectorAll:()=>[]});
  const values=new Map([["latchlight-language","zh"]]);
  const url=new URL("http://localhost:43187/?solo=1&lang=en&quality=0#note");
  let replaces=0, switches=0;
  try {
    install("location",url);
    install("document",doc);
    install("localStorage",{getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)});
    install("history",{state:null,replaceState:(_state,_title,next)=>{url.href=next.href;replaces++;}});
    const {bindLanguage,copy,languageURL}=await import("../src/locale.js?quarters-test");
    bindLanguage();
    assert.equal(select.value,"en");
    const notice={textContent:""}, credits={href:""}, menu={textContent:""};
    const body=recorderScreen("pause","01:34").description;
    copy(menu,...body);
    copy(notice,"伤口已包扎","First aid applied");
    copy(credits,"http://localhost/credits.html","http://localhost/credits.html?lang=en","href");
    doc.addEventListener("latchlight-language",()=>switches++);
    for (const [lang,detail,firstAid,link] of [["zh",body[0],"伤口已包扎","http://localhost/credits.html"],
      ["en",body[1],"First aid applied","http://localhost/credits.html?lang=en"]]) {
      select.value=lang;
      select.dispatchEvent(new Event("change"));
      assert.equal(menu.textContent,detail);
      assert.equal(notice.textContent,firstAid);
      assert.equal(credits.href,link);
      assert.equal(values.get("latchlight-language"),lang);
      assert.equal(url.searchParams.get("quality"),"0");
      assert.equal(url.searchParams.get("solo"),"1");
      assert.equal(url.searchParams.get("lang"),lang);
      assert.equal(url.hash,"#note");
    }
    assert.equal(replaces,2);
    assert.equal(switches,2);
    assert.equal(languageURL(new URL("/?solo=1&lang=zh",url)).searchParams.get("lang"),"zh");
  } finally {
    for (const [key,descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis,key,descriptor);
      else delete globalThis[key];
    }
  }
});

test("both languages cover the playable rules, statistics and every fixture state", () => {
  const menus=["ready","pause","fail","win"].map(mode=>recorderScreen(mode,"01:34"));
  const captions=[...menus.flatMap(screen=>[screen.title,screen.action]),quartersObjective(false),quartersObjective(true),
    quartersPrompt("door",100,0),quartersPrompt("kit",65,0),quartersPrompt("kit",100,0),
    quartersPrompt("radio",72,0),quartersPrompt("radio",72,.91),
    quartersFireMode(false),quartersFireMode(true)];
  for (const [zh,en] of captions) {
    assert.match(zh,/\p{Script=Han}/u);
    assert.ok(en.length>0 && !/\p{Script=Han}/u.test(en),en);
  }
  assert.match(menus[0].subtitle[1],/AXON-CLASS BWC/);
  assert.match(menus[1].description[1],/ESC \/ P TO RESUME/);
  assert.match(menus[2].title[1],/SIGNAL LOST/);
  assert.match(menus[3].title[1],/REC STOPPED \/\/ FOOTAGE ARCHIVED/);
  assert.match(menus[3].description[1],/01:34/);
  assert.deepEqual(quartersPrompt("none",100,0),["",""]);
  assert.deepEqual(quartersPrompt("radio",72,.91),["正在发报 50%","Transmitting 50%"]);
});

test("the map names the actual room and marks the latch, east stairs or radio in the selected language", () => {
  function draw(player,open,en) {
    const words=[], goals=[];
    const ctx=new Proxy({}, {get(target,prop){
      if (prop==="fillText") return text=>words.push(text);
      if (prop==="fillRect") return (x,y,w,h)=>{if(w===8 && h===8)goals.push([x,y]);};
      return target[prop] ?? (()=>{});
    }});
    drawHouseMap({width:640,height:555,getContext:()=>ctx},player,0,open,en);
    assert.equal(goals.length,1);
    return {words,goal:goals[0]};
  }
  const entry={x:-1,y:0,z:5.8}, upper={x:-3,y:RISE,z:-4.8};
  const locked=draw(entry,false,true), stairs=draw(entry,true,true), radio=draw(upper,true,true);
  for (const state of [locked,stairs,radio]) assert.ok(state.words.every(text=>!/\p{Script=Han}/u.test(text)));
  assert.ok(locked.words.includes("1F · Entrance hall") && locked.words.at(-1).includes("Fire door"));
  assert.ok(stairs.words.at(-1).includes("East stairs"));
  assert.ok(radio.words.includes("2F · Linen room") && radio.words.at(-1).includes("radio"));
  assert.notDeepEqual(locked.goal,stairs.goal);
  assert.match(draw(upper,true,false).words.at(-1),/值班室电台/);
});

test("English credits show the recorded sources and retain working local license links", () => {
  const file = new URL("../assets/credits.html", import.meta.url);
  const html = readFileSync(file, "utf8");
  const english = html.match(/<main id="quarters-credits"[^>]*>([\s\S]+?)<\/main>/)[1];
  const script = html.match(/<script>([\s\S]+?)<\/script>/)[1];
  const sections = { "archive-credits": { hidden: false }, "quarters-credits": { hidden: true } };
  const document = { documentElement: {}, getElementById: id => sections[id] };
  runInNewContext(script, { document, location: { search: "?lang=en" }, URLSearchParams });
  assert.equal(document.documentElement.lang, "en");
  assert.equal(document.title, "Latchlight · Credits");
  assert.equal(sections["archive-credits"].hidden, true);
  assert.equal(sections["quarters-credits"].hidden, false);
  for (const [, href] of english.matchAll(/href="([^"]+)"/g)) {
    if (!href.startsWith("https://")) assert.ok(existsSync(new URL(href, file)), href);
  }
  for (const source of ["Peter_D", "pxltiger", "Cransh", "Kastenfrosch", "Nox_Sound", "Fission9", "Quistard", "Dimitrios Savva"]) {
    assert.ok(english.includes(source), source);
  }
});
