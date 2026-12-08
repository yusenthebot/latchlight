const surfaces = Object.freeze({
  concrete: 1, linoleum: .69, tile: .86, metal: 1.26, wood: .88, debris: 1.19,
  wet: 1.08, glass: 1.18, cardboard: .75,
});

const footsteps = new Set(["footstep", "puddle-step", "metal-step", "debris-crunch"]);
export const isFootstep = type => footsteps.has(type);

export const interactionProfiles = Object.freeze({
  footstep: Object.freeze({ radius: 8, fx: "foot-contact" }),
  "puddle-step": Object.freeze({ radius: 8, fx: "splash" }),
  "metal-step": Object.freeze({ radius: 8, fx: "foot-contact" }),
  "debris-crunch": Object.freeze({ radius: 8, fx: "dust" }),
  "door-latch": Object.freeze({ radius: 5, fx: "fixture-contact" }),
  "door-creak": Object.freeze({ radius: 8, fx: "fixture-contact" }),
  "pipe-creak": Object.freeze({ radius: 0, fx: null }),
  "door-rattle": Object.freeze({ radius: 0, fx: null }),
  "door-shudder": Object.freeze({ radius: 10, fx: "lintel-dust" }),
  "door-slam": Object.freeze({ radius: 17, fx: "door-jolt" }),
  "cart-roll": Object.freeze({ radius: 7, fx: "wheel-contact" }),
  "cart-scrape": Object.freeze({ radius: 12, fx: "scrape" }),
  "cart-squeak": Object.freeze({ radius: 6, fx: "wheel-contact" }),
  "clutter-bounce": Object.freeze({ radius: 9, fx: "body-contact" }),
  "lamp-sway": Object.freeze({ radius: 4, fx: "fixture-contact" }),
  "ceiling-thud": Object.freeze({ radius: 0, fx: null }),
  "ceiling-drag": Object.freeze({ radius: 0, fx: null }),
  "wall-brush": Object.freeze({ radius: 3, fx: "brush" }),
  "gear-rustle": Object.freeze({ radius: 2.4, fx: null }),
  "glass-break": Object.freeze({ radius: 15, fx: "shards" }),
  "grit-crunch": Object.freeze({ radius: 6, fx: "dust" }),
  "ballast-hum": Object.freeze({ radius: 0, fx: null }),
  "ballast-arc": Object.freeze({ radius: 6, fx: "spark" }),
  "infected-vocal": Object.freeze({ radius: 14, fx: null }),
  "infected-breath": Object.freeze({ radius: 2.7, fx: null }),
  "infected-stumble": Object.freeze({ radius: 11, fx: "body-contact" }),
  "ragdoll-impact": Object.freeze({ radius: 9, fx: "body-contact" }),
});

export function createInteractionBus({ route }) {
  const listeners = new Set();
  let sequence = 0;
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emitInteraction(input) {
      const { type, surface = "concrete", position, intensity = 1, floorY, roomId,
        occludedBy, actorId, local = false, contactKind } = input;
      if (!Object.hasOwn(interactionProfiles, type) || !Object.hasOwn(surfaces, surface)
          || !position || ![position.x, position.y, position.z, intensity].every(Number.isFinite))
        throw new TypeError("Interactions need a supported type and surface, a world position and finite intensity");
      if (floorY !== undefined && !Number.isFinite(floorY)) throw new TypeError("Invalid interaction floor height");
      if (contactKind !== undefined && !["floor", "wall", "tread"].includes(contactKind))
        throw new TypeError("Invalid ragdoll contact kind");
      const event = Object.freeze({
        id: ++sequence, type, surface, floorY, roomId, occludedBy, actorId, local,
        ...(contactKind === undefined ? {} : { contactKind }),
        intensity: Math.max(0, Math.min(2, intensity)),
        position: Object.freeze({ x: position.x, y: position.y, z: position.z }),
        fx: interactionProfiles[type].fx,
      });
      const errors = [];
      for (const listener of [...listeners]) {
        try { listener(event); }
        catch (error) { errors.push(error); }
      }
      if (errors.length) throw new AggregateError(errors, "Interaction subscriber failed");
      return event;
    },
    hear(listener, event) {
      const base = interactionProfiles[event.type].radius;
      if (!base || !event.intensity) return null;
      const mix = route(listener, event);
      // Approximate a broadband hearing threshold from transmission, then
      // penalize paths that retain little presence above the thump band.
      const presence = .68 + .32 * Math.min(1, mix.cutoff / 3200);
      const material = isFootstep(event.type) || event.type === "clutter-bounce" ? surfaces[event.surface] : 1;
      const radius = base * material * event.intensity * Math.sqrt(mix.gain) * presence;
      return mix.range <= radius ? { radius, range: mix.range, arrival: mix.arrival,
        occludedBy: mix.occludedBy ?? null, vertical: mix.vertical } : null;
    },
  };
}
