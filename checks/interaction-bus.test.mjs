import assert from "node:assert/strict";
import test from "node:test";
import { FieldAudio } from "../src/audio.js";
import { createInteractionBus, interactionProfiles } from "../src/interaction-bus.js";

const listener = { x: 1.5, y: 1.55, z: -.85, floorY: 0 };
const source = { x: 1.5, y: .08, z: -4.1 };

test("one contact synchronously dispatches the same frozen event to audio, VFX and AI", () => {
  const audio = new FieldAudio();
  const state = { opening: 1 };
  audio.useIndoorAcoustics({ doorOpening: () => state.opening });
  audio.listener(listener.x, listener.z, 0, listener.y, listener);
  const bus = createInteractionBus({ route: (ear, event) => audio.indoorRoute(ear, event) });
  const received = [], takes = [];
  audio.sample = (...take) => takes.push(take);
  audio.bindInteractions(bus, event => received.push(["audio", event]));
  bus.subscribe(event => {
    assert.equal(event.fx, "foot-contact");
    received.push(["vfx", event]);
  });
  bus.subscribe(event => received.push(["ai", event, bus.hear(listener, event)]));
  const original = { ...source };
  const event = bus.emitInteraction({ type: "footstep", surface: "metal", intensity: .65, position: original, floorY: 0 });
  original.x = 0;
  assert.equal(event.position.x, source.x);
  assert(Object.isFrozen(event) && Object.isFrozen(event.position));
  assert.deepEqual(received.map(([kind]) => kind), ["audio", "vfx", "ai"]);
  assert(received.every(([, item]) => item === event));
  assert(received[2][2]?.range > 3);
  assert(takes.length >= 2);
  assert(takes[0][10].position.z < -4);
  state.opening = 0;
  assert.equal(bus.hear(listener, event), null);
  state.opening = .38;
  const louder = bus.emitInteraction({ type: "footstep", surface: "metal", intensity: 1.2, position: source, floorY: 0 });
  assert.equal(louder.id, event.id + 1);
  assert(bus.hear(listener, louder)?.occludedBy === "door-ajar");
});

test("subscribing or failing during dispatch does not drop later systems", () => {
  const bus = createInteractionBus({ route: () => ({ range: 1, gain: 1, cutoff: 16000 }) });
  const order = [];
  const remove = bus.subscribe(() => {
    bus.subscribe(() => order.push("new"));
    remove();
    throw new Error("failed VFX");
  });
  bus.subscribe(() => order.push("AI"));
  const interaction = { type: "ballast-arc", position: source };
  assert.throws(() => bus.emitInteraction(interaction), AggregateError);
  assert.deepEqual(order, ["AI"]);
  bus.emitInteraction(interaction);
  assert.deepEqual(order, ["AI", "AI", "new"]);
  assert.throws(() => bus.emitInteraction({ ...interaction, intensity: NaN }), TypeError);
});

test("ambient hum and silent contacts do not alert AI", () => {
  const bus = createInteractionBus({ route: () => assert.fail("silent sound should not compute a route") });
  for (const type of Object.keys(interactionProfiles)) {
    const event = bus.emitInteraction({ type, surface: "tile", position: source, intensity: 0 });
    assert.equal(bus.hear(listener, event), null);
  }
  assert.equal(bus.hear(listener, bus.emitInteraction({ type: "ballast-hum", position: source })), null);
});
