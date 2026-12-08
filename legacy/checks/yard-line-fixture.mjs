import assert from "node:assert/strict";
import { YARD_PHONES } from "../src/yard.js";

export function operateYardPhone(game,p,use=true) {
  game.command(p,{kind:"input",life:p.life,seq:p.seq+1,dx:0,dz:0,yaw:0,pitch:0,use});
}
export function clearYardLine(game,crank,operator) {
  Object.assign(crank,YARD_PHONES.crank.access);Object.assign(operator,YARD_PHONES.line.access);
  for(let i=0;i<100 && game.yardLine.clearedAt===null;i++){
    operateYardPhone(game,crank);operateYardPhone(game,operator);game.tick(1/30);
  }
  assert.notEqual(game.yardLine.clearedAt,null);
}
