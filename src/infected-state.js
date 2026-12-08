import { CALL_DURATION } from "./chapter.js";
export const shoulderPassRelease = .24;
export const impactBalanceSeconds = .52;
export const deathBlendSeconds = .13;
export const mateFallPause = .58;
export const mateFallDuration = .86;

// A threshold gets one listening beat per approach. Sight can shorten the
// hold, while an unseen sound source keeps the body tucked against the jamb.
export function advanceThresholdPeek(peek, dt, atThreshold, visible) {
  if (!atThreshold) {
    peek.used = peek.holding = false;
    peek.age = 0;
  } else if (!peek.used) {
    peek.age += dt;
    peek.holding = peek.age < (visible ? .42 : .68);
    peek.used = !peek.holding;
  }
  return peek.holding;
}

export function measuredGait(speed) {
  return speed > 1.55 ? "run" : speed > 0.12 ? "walk" : "idle";
}

// Contact with another body can alternate blocked and free simulation steps.
// A runner changes stride after the new pace lasts long enough to transfer weight.
export function advanceCrowdGait(actor, speed, dt) {
  const measured = measuredGait(speed);
  if (measured === "idle") {
    actor.runningStride = false;
    actor.strideChangeTime = 0;
    return undefined;
  }
  const wantsRun = measured === "run";
  if (wantsRun === !!actor.runningStride) {
    actor.strideChangeTime = 0;
  } else {
    actor.strideChangeTime = (actor.strideChangeTime ?? 0) + dt;
    if (actor.strideChangeTime >= 0.09) {
      actor.runningStride = wantsRun;
      actor.strideChangeTime = 0;
    }
  }
  const stride = actor.runningStride ? "run" : "walk";
  return stride === measured ? undefined : stride;
}

export function infectedState(e, now, previous) {
  // The host can retire its last death snapshot before the delayed view reaches it.
  const sameFall = e.hp === 0 && previous?.hp === 0 && previous.downAt === e.downAt &&
    now < e.downAt + deathBlendSeconds;
  const noise = e.noiseTurn ?? e.yardHear;
  return {
    poseTime: Number.isFinite(now) ? now : undefined,
    balance: e.balance ?? (sameFall ? previous.balance ?? null : null),
    ...(e.shoulderPass && {shoulderPass:e.shoulderPass}),
    ...(e.entrySide && Number.isFinite(now) ? { entryAge: now - e.entryAt, entrySide: e.entrySide } : {}),
    ...(e.hp && e.mateFall && Number.isFinite(now) ? {mateAge: now - e.mateFall.at, mateTurn: e.mateFall.turn} : {}),
    ...(e.hp && noise && Number.isFinite(now) ? {noiseAge:now-noise.at, noiseSide:noise.side} : {}),
    ...(e.yardLurker && {yardLurker:true, stirAge:Number.isFinite(e.yardStirAt) && Number.isFinite(now) ? now-e.yardStirAt : null}),
    ...(e.listener && {listener:e.listener, listenerAt:e.listenerAt}),
    breathOrigin: e.spawnedAt,
    breathCut: e.breathCut,
    scriptedBreath: !!e.sleeping || e.listener === "orient" || e.listener === "search",
    turningToSwipe: !!e.turningToSwipe,
    doorwayBrake: e.doorwayBrake ?? 0,
    speed: e.speed,
    gaitClip: e.gaitClip,
    gaze: e.gaze ?? 0,
    sleeping: (e.sleeping && !(e.investigation && e.speed > 0.1)) || e.call === "dormant",
    calling: e.call === "winding" ? 1 - e.callLeft / CALL_DURATION : null,
    listening: e.listening,
    dazzled: !!e.dazzled,
    down: e.hp === 0,
    fallAge: e.hp === 0 && Number.isFinite(e.downAt) && Number.isFinite(now) ? Math.max(0,now-e.downAt) : undefined,
    attacking: e.hp > 0 && e.attack > 0,
    swipeMissed: e.hp > 0 && e.attack > 0 && e.swipeMissed === true,
    attackLength: 0.64,
    attackRemaining: e.attack,
    wounded: e.hp <= 2,
  };
}
