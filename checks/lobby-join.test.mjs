import test from "node:test";
import assert from "node:assert/strict";
import { bindGuestJoin, guestJoinMode } from "../src/lobby-join.js";

const room = (coop, duel, extra = {}) => ({occupied:{coop,duel}, companion:null, reconnect:null, ...extra});

test("only a single available mode with one human gets a guest invitation", () => {
  for (const coop of [0,1,2]) for (const duel of [0,1,2]) {
    const expected = coop === 1 && duel !== 1 ? "coop" : duel === 1 && coop !== 1 ? "duel" : null;
    assert.equal(guestJoinMode(room(coop,duel)), expected);
  }
  for (const companion of [0,1]) {
    assert.equal(guestJoinMode(room(1,0,{companion})), "coop");
    assert.equal(guestJoinMode(room(1,1,{companion})), null);
  }
});

test("a reserved campaign, local seat recovery, and incomplete information", () => {
  const reconnect = {count:1, seconds:40};
  for (const companion of [null,0,1]) {
    assert.equal(guestJoinMode(room(1,0,{companion,reconnect})), null);
    assert.equal(guestJoinMode(room(1,1,{companion,reconnect})), "duel");
    assert.equal(guestJoinMode(room(1,1,{companion,reconnect}),true), null);
  }
  for (const info of [null, {}, room(1,undefined), room(1,3), room(0,1,{companion:0}),
    room(1,0,{companion:undefined}), room(1,0,{reconnect:undefined}), room(0,1,{reconnect:{count:2,seconds:4}}), room(0,1,{reconnect:{}})]) {
    assert.equal(guestJoinMode(info), null);
  }
});

test("polling keeps the original buttons and removes outdated action text and ARIA", () => {
  const node = () => ({
    dataset: {}, textContent: "", attributes: {},
    setAttribute(key,value) { this.attributes[key] = value; },
    removeAttribute(key) {
      delete this.attributes[key];
      if (key === "data-guest-join") delete this.dataset.guestJoin;
    },
    remove() { this.parent?.children.splice(this.parent.children.indexOf(this),1); }
  });
  function makeButton(mode) {
    const seats = Object.assign(node(),{id:mode+"-seats"});
    return Object.assign(node(),{
      children:[seats], insertCount:0,
      querySelector() { return seats; },
      insertBefore(el,ref) { this.insertCount++; this.children.splice(this.children.indexOf(ref),0,el); el.parent=this; }
    });
  }
  const coop=makeButton("coop"), duel=makeButton("duel"), detail=node();
  const fixture = {
    ownerDocument:{createElement:node},
    querySelector:sel=>sel==="#foyer-detail"?detail:sel.includes("coop")?coop:duel,
  };
  const render = bindGuestJoin(fixture);
  render(room(1,0));
  const action = coop.children[0];
  assert.equal(action.id,"guest-join-action");
  assert.match(action.textContent,/Join room/);
  assert.match(detail.textContent,/co-op campaign/);
  assert.equal(coop.attributes["aria-describedby"],"coop-seats guest-join-action");
  render(room(1,0));
  assert.equal(coop.insertCount,1);
  render(room(1,0,{companion:0}));
  assert.match(detail.textContent,/take the AI’s place/);
  render(room(0,1));
  assert.deepEqual(coop.children.map(el=>el.id),["coop-seats"]);
  assert.equal(coop.attributes["aria-describedby"],"coop-seats");
  assert.equal(duel.children[0],action);
  render(null);
  assert.equal(duel.dataset.guestJoin,undefined);
  assert.equal(duel.attributes["aria-describedby"],"duel-seats");
  assert.deepEqual(duel.children.map(el=>el.id),["duel-seats"]);
  assert.match(detail.textContent,/Check the seats/);
});
