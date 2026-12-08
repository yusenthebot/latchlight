import assert from "node:assert/strict";
import {test} from "node:test";
import {bindCameraPreferences, cameraUrl, freeAimEnabled, lookScale, motionScale} from "../src/camera-preferences.js";

function fixture(t, address, storage, denied = false) {
  const elements = new Map();
  class Element extends EventTarget {
    setAttribute(key, value) { this[key] = value; }
  }
  for (const id of ["camera-preferences", "look-scale", "look-value", "camera-motion", "camera-osd", "camera-free-aim", "camera-hud"])
    elements.set(id, new Element());
  const doc = Object.assign(new EventTarget(), {body: {dataset: {}}, getElementById: id => elements.get(id)});
  const globals = {document: doc, location: new URL(address),
    history: {replaceState: (_state, _title, next) => { globalThis.location = new URL(next); }},
    localStorage: {
      getItem(key) { if (denied) throw Error("disabled"); return storage.get(key) ?? null; },
      setItem(key, value) { if (denied) throw Error("disabled"); storage.set(key, value); }
    }};
  for (const [key,value] of Object.entries(globals)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});
    t.after(()=>{ if (prior) Object.defineProperty(globalThis,key,prior); else delete globalThis[key]; });
  }
  bindCameraPreferences();
  return Object.fromEntries(elements);
}

test("live mouse response and stabilization persist to a personal launcher port",t=>{
  const storage = new Map();
  const controls = fixture(t,"http://localhost:43187/?solo=1",storage);
  assert.equal(lookScale(),1);
  assert.equal(motionScale(),1);
  const slider=controls["look-scale"], select=controls["camera-motion"];
  slider.value="1.75";
  slider.dispatchEvent(new Event("input"));
  assert.equal(lookScale(),1.75);
  assert.equal(controls["look-value"].value,"1.75×");
  slider.dispatchEvent(new Event("change"));
  select.value="stable";
  select.dispatchEvent(new Event("change"));
  assert.equal(motionScale(),.22);
  assert.deepEqual(JSON.parse(storage.get("latchlight-camera-preferences")),{look:1.75,motion:"stable"});
  const same=cameraUrl(new URL("/?menu=1",location));
  assert.equal(same.search,"?menu=1");
  const other=cameraUrl(new URL("http://localhost:43188/?coop=1"));
  assert.deepEqual(Object.fromEntries(other.searchParams),{coop:"1",look:"1.75",motion:"stable"});
});

test("solo starts with free aim and raw HUD, with independent classic controls",t=>{
  const storage = new Map();
  const controls = fixture(t,"http://host/?solo=1",storage);
  assert.equal(freeAimEnabled(),true);
  assert.equal(document.body.dataset.bodycamHud,"0");
  controls["camera-hud"].checked = true;
  controls["camera-hud"].dispatchEvent(new Event("change"));
  assert.equal(document.body.dataset.bodycamHud,"1");
  assert.equal(freeAimEnabled(),true);
  controls["camera-motion"].value = "stable";
  controls["camera-motion"].dispatchEvent(new Event("change"));
  assert.equal(freeAimEnabled(),false);
  assert.equal(controls["camera-free-aim"].disabled,true);
  controls["camera-motion"].value = "full";
  controls["camera-motion"].dispatchEvent(new Event("change"));
  assert.equal(freeAimEnabled(),true);
  assert.equal(JSON.parse(storage.get("latchlight-camera-preferences")).hud,true);
});

test("classic aim and HUD query parameters still work with storage disabled",t=>{
  const controls = fixture(t,"http://host/?solo=1&freeAim=0&hud=1",new Map(),true);
  assert.equal(freeAimEnabled(),false);
  assert.equal(controls["camera-free-aim"].disabled,false);
  assert.equal(controls["camera-hud"].checked,true);
  const target = cameraUrl(new URL("/menu",location));
  assert.equal(target.searchParams.get("freeAim"),"0");
  assert.equal(target.searchParams.get("hud"),"1");
});

test("denied browser storage preserves both preferences through reload and mode switch",t=>{
  const controls=fixture(t,"http://host/?duel=1&look=.75&motion=stable&lang=en",new Map(),true);
  assert.equal(lookScale(),.75);
  assert.equal(motionScale(),.22);
  controls["camera-motion"].value="full";
  controls["camera-motion"].dispatchEvent(new Event("change"));
  assert.equal(motionScale(),1);
  assert.equal(location.searchParams.get("lang"),"en");
  assert.deepEqual(Object.fromEntries(cameraUrl(new URL("/?menu=1",location)).searchParams),
    {menu:"1",look:"0.75",motion:"full"});
  bindCameraPreferences();
  assert.equal(lookScale(),.75);
  assert.equal(motionScale(),1);
});

test("invalid link and storage data cannot produce unbounded look or camera motion",t=>{
  const storage=new Map([["latchlight-camera-preferences",JSON.stringify({look:3,motion:"none"})]]);
  fixture(t,"http://host/?look=abc&motion=false",storage);
  assert.equal(lookScale(),1);
  assert.equal(motionScale(),1);
});

test("overlay toggling and a private launch URL preserve explicit off and on preferences",t=>{
  const controls = fixture(t,"http://host/?solo=1&osd=0",new Map(),true);
  assert.equal(document.body.dataset.bodycamOsd, "0");
  assert.equal(cameraUrl(new URL("/?solo=1",location)).searchParams.get("osd"), "0");
  const checkbox = controls["camera-osd"];
  assert.equal(checkbox.checked, false);
  checkbox.checked = true;
  checkbox.dispatchEvent(new Event("change"));
  assert.equal(location.searchParams.get("osd"), "1");
  assert.equal(document.body.dataset.bodycamOsd, "1");
});
