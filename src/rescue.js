export const rescueSeconds = 2;
const gripAt = 0.18;
const liftAt = rescueSeconds / 2;

// The helmet uses the same grip transition as the hands and clothing audio.
export function rescueLamp(downAge, aid) {
  if (!Number.isFinite(downAge) || downAge < 0) return 0;
  if (aid >= gripAt) return 2;
  const phase = downAge % 1.8;
  return phase < 0.24 || (phase >= 0.42 && phase < 0.64) ? 1 : 0.12;
}

export function rescueLift(seconds) {
  const t = Math.max(0, Math.min(1, (seconds - liftAt) / (rescueSeconds - liftAt)));
  return t * t * (3 - 2 * t);
}

// Compare consecutive snapshots of the same casualty. Initial snapshots are silent.
export function rescueContact(before, after) {
  if (!before || !after || before.id !== after.id || before.hp) return null;
  if (after.hp) return before.aid > 0 && before.life !== after.life ? "up" : null;
  if (before.life !== after.life) return null;
  if (after.aid === 0 && before.aid >= gripAt) return "release";
  if (before.aid < liftAt && after.aid >= liftAt) return "lift";
  if (before.aid < gripAt && after.aid >= gripAt) return "grip";
  return null;
}

export function rescuePercent(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.min(99, Math.max(1, Math.floor(seconds * 100 / rescueSeconds)));
}

export function rescuePrompt(seconds, injured) {
  const action = seconds >= liftAt
    ? (injured ? "搭档正在拉你起身" : "正在拉起搭档")
    : (injured ? "搭档正在扶住你" : "正在扶稳搭档");
  return action + "　" + rescuePercent(seconds) + "%";
}
