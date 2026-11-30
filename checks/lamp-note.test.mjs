import test from "node:test";
import assert from "node:assert/strict";
import {lampNote, lampNoteText, readingLampNote} from "../src/lamp-note.js";
import {englishHud} from "../src/hud-english.js";
test("the handover card can be read from the hall, while looking at its printed side",()=>{
 const guest={x:.65,z:4,crouch:false,pitch:-.05,yaw:0};
 guest.yaw=Math.atan2(guest.x-lampNote.x,guest.z-lampNote.z);
 assert.ok(readingLampNote(guest));
 assert.ok(!readingLampNote({...guest,yaw:0}));
 assert.ok(!readingLampNote({...guest,pitch:1}));
 assert.ok(!readingLampNote({...guest,x:2.7,yaw:Math.PI/2}));
 assert.ok(!readingLampNote({...guest,z:6}));
 const crouched={...guest,crouch:true,pitch:.25};assert.ok(readingLampNote(crouched));
 assert.match(englishHud(lampNoteText),/followed me to the door/);
});
