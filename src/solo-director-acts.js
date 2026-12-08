export const RADIO_TUNE_SECONDS = 2.2;
export const RADIO_TX_SECONDS = 12;

const scareApproachAt = .22;
const scareImpactAt = .74;

export function createSoloActs({ prepareScare, scare, stairEncounter, pursue, radioCue, archive }) {
  let act, scareAge, scareStarted, scarePlayed, stairStarted, tuning, radio, remaining, nextPulse, pulseAge;

  function reset() {
    act = 1;
    scareAge = tuning = nextPulse = pulseAge = 0;
    scareStarted = scarePlayed = stairStarted = false;
    radio = "idle";
    remaining = RADIO_TX_SECONDS;
  }

  function powerOn() {
    if (act === 1) act = 2;
  }

  function advanceEncounter(dt, powered, climbing) {
    if (act !== 2) return;
    if (!scarePlayed) {
      scareAge = powered ? scareAge + dt : 0;
      if (!powered) scareStarted = false;
      if (!scareStarted && scareAge >= scareApproachAt) {
        scareStarted = true;
        prepareScare();
      }
      if (scareAge >= scareImpactAt) {
        scarePlayed = true;
        scare();
      }
    }
    if (climbing && !stairStarted) {
      stairStarted = true;
      stairEncounter();
    }
  }

  function beginTune() {
    if (act < 2 || radio !== "idle") return false;
    act = 3;
    radio = "tuning";
    return true;
  }

  function cancelTune() {
    if (radio === "tuning") radio = "idle";
    tuning = 0;
  }

  function advanceRadio(dt, contact, living) {
    if (radio === "tuning") {
      if (!contact) return;
      tuning += dt;
      if (tuning + 1e-8 < RADIO_TUNE_SECONDS) return;
      tuning = 0;
      radio = living.length ? "blocked" : "transmitting";
      if (living.length) pursue(living);
      radioCue("lock");
      if (living.length) radioCue("blocked");
      nextPulse = 2.7;
      return;
    }
    if (radio !== "blocked" && radio !== "transmitting") return;

    pulseAge += dt;
    if (living.length) {
      if (radio === "transmitting") {
        radio = "blocked";
        pursue(living);
        radioCue("blocked");
        nextPulse = pulseAge + 2.7;
      }
    } else {
      if (radio === "blocked") {
        radio = "transmitting";
        radioCue("resume");
        nextPulse = pulseAge + 2.7;
        return;
      }
      remaining = Math.max(0, remaining - dt);
      if (remaining < 1e-8) {
        remaining = 0;
        radio = "archived";
        radioCue("end");
        archive();
        return;
      }
    }
    if (pulseAge >= nextPulse) {
      radioCue(radio === "blocked" ? "interference" : "carrier");
      nextPulse = pulseAge + 2.7;
    }
  }

  reset();
  return {
    reset, powerOn, advanceEncounter, beginTune, cancelTune, advanceRadio,
    get act() { return act; },
    get radio() { return radio; },
    get remaining() { return remaining; },
    get pulseAge() { return pulseAge; },
    snapshot: () => ({ act, radio, remaining, pulseAge, tuning, scareAge, scareStarted, scarePlayed, stairStarted }),
  };
}
