// The mouse and keyboard operate the same trigger. Switching a control while
// it is held requires a release before the next shot can start.
export function createSoloTrigger() {
  const held = new Set();
  let automatic = false, blocked = false;
  return {
    get automatic() { return automatic; },
    press(source) {
      const edge = !held.size;
      held.add(source);
      return edge && !blocked;
    },
    release(source) {
      held.delete(source);
      if (!held.size) blocked = false;
    },
    repeating(capable) { return capable && automatic && held.size > 0 && !blocked; },
    inhibit() { blocked = held.size > 0; },
    toggle() {
      automatic = !automatic;
      blocked = held.size > 0;
    },
    clear() {
      held.clear();
      blocked = false;
    },
    reset() {
      this.clear();
      automatic = false;
    },
  };
}
