// Keep the bodycam feed moving beneath the menu without drawing a full-resolution
// factory every refresh. Room input, simulation, and snapshots use their own clocks.
export function menuFrames() {
  const interval = 1000 / 12;
  let next = 0;
  return (now, playing, hidden) => {
    if (hidden || playing) {
      next = 0;
      return !hidden;
    }
    if (now < next) return false;
    next = next > 0 && now - next < interval ? next + interval : now + interval;
    return true;
  };
}
