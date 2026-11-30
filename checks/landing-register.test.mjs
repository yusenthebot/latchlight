import {test} from "node:test";
import assert from "node:assert/strict";
import {landingRegister,landingSeat} from "../src/landing-register.js";

const upper = {id:0,x:1.1,z:-15.26,hp:100};
const lower = {id:1,x:-0.9,z:-15.26,hp:100};
test("the register uses living seats within the upper terminal contact", () => {
  assert.equal(landingSeat(lower), false);
  assert.equal(landingSeat({id:1,x:-0.1,z:-13.62,hp:100}), false);
  assert.equal(landingRegister("extract",[lower,upper]),1);
  assert.equal(landingRegister("extract",[{...upper,id:1},{...lower,id:0}]),2);
  assert.equal(landingRegister("extract",[{...upper,hp:0},lower]),0);
  assert.equal(landingRegister("extract",[{...upper,z:-17},lower]),0);
});
test("the landing registers clear on a new chapter or withdrawal", () => {
  assert.equal(landingRegister("extract",[]),0);
  assert.equal(landingRegister("safehouse",[]),3);
  for (const stage of ["search","hold","recover","waiting","lost","won"])
    assert.equal(landingRegister(stage,[upper]),-1);
});
