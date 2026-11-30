// World positions are shared by the host interaction checks, props and prompts.
export const PUMP_VALVE = { x: 25.06, y: 1.13, z: 9.19 };
export const PUMP_CABINET = { x: 26.75, y: 1.16, z: 12.94 };
export const PUMP_JET = { x: 26.75, y: 2.38, z: 12.72 };
// The three fixed mesh surfaces are used on both the render and simulation side.
// The pack, needle and moving lever are children of these meshes.
export function placePumpFixtures(root) {
  const surfaces = [];
  for (const [name, at] of [["CabinetMesh", PUMP_CABINET], ["ConsoleMesh", PUMP_VALVE], ["NozzleMesh", PUMP_JET]]) {
    const fixture = root.getObjectByName(name);
    fixture.position.set(at.x, at.y, at.z);
    fixture.rotation.y = Math.PI;
    fixture.userData.surface = "metal";
    surfaces.push(fixture);
  }
  root.updateWorldMatrix(true, true);
  return surfaces;
}

const doorCos = Math.cos(63 * Math.PI / 180);
const doorSin = Math.sin(63 * Math.PI / 180);
function touchesRect(x, z, left, right, front, rear, radius) {
  const dx = Math.max(left - x, 0, x - right);
  const dz = Math.max(front - z, 0, z - rear);
  return dx * dx + dz * dz < radius * radius;
}

// Round bodies slide against the folded cabinet, the panel and the narrow
// 63-degree open door leaf. Preserve clearance beside the open end of the leaf.
export function blocksPumpFixture(x, z, radius = .22) {
  if (z < 8.7 || z > 13.2 || x < 24.4 || x > 27.4) return false;
  if (touchesRect(x - PUMP_VALVE.x, z - PUMP_VALVE.z, -.249, .249, -.14, .275, radius))
    return true;
  const cx = x - PUMP_CABINET.x, cz = z - PUMP_CABINET.z;
  if (touchesRect(cx, cz, -.33, .349, -.247, .001, radius)) return true;
  // From the model's hinge, resolve a world point along and across the door.
  const hx = cx - .329, hz = cz + .226;
  const along = -hx * doorCos - hz * doorSin;
  const across = hx * doorSin - hz * doorCos;
  return touchesRect(along, across, -.002, .592, -.043, .054, radius);
}

const quietSeconds = 3.5;
const sprayStart = quietSeconds + 1.2;
const cycleSeconds = sprayStart + 1.6;
const collectionSeconds = 1.1;

export const atPumpValve = p => p.z < PUMP_VALVE.z &&
  Math.hypot(p.x - PUMP_VALVE.x, p.z - PUMP_VALVE.z) < 1.03;
export const atPumpCabinet = p => p.z <= PUMP_CABINET.z &&
  Math.hypot(p.x - PUMP_CABINET.x, p.z - PUMP_CABINET.z) < 0.9;
export const inPumpSpray = p => p.x >= 25.5 && p.x <= 28 && p.z >= 11.1 && p.z <= 13.1;

export function newPumpRelief() {
  return { phase: "quiet", time: 0, holder: null, taker: null, progress: 0, claimedBy: null, hitMask: 0 };
}

function releaseValve(pump) {
  if (pump.holder === null) return;
  // Releasing the valve always gives the person at the cabinet a full warning.
  pump.holder = null;
  pump.time = quietSeconds;
  pump.phase = "warning";
}

export function releasePumpControls(pump) {
  if (!pump) return;
  releaseValve(pump);
  pump.taker = null;
  pump.progress = 0;
}

// Only the campaign's simulation clock advances this state. The visual client
// receives the same phase, grant and contact mask as its partner.
export function advancePumpRelief(pump, players, eligible, dt) {
  const workers = players.filter(p => eligible.has(p.id) && Math.hypot(p.vx, p.vz) < 0.1);
  const operator = workers.find(p => p.id === pump.holder && atPumpValve(p)) ??
    workers.find(atPumpValve);
  if (operator) {
    pump.holder = operator.id;
    pump.phase = "held";
    pump.time = 0;
  } else {
    releaseValve(pump);
    pump.time = (pump.time + dt) % cycleSeconds;
    pump.phase = pump.time < quietSeconds ? "quiet" : pump.time < sprayStart ? "warning" : "spray";
  }
  if (pump.phase !== "spray") pump.hitMask = 0;
  const taker = pump.phase !== "spray" && pump.claimedBy === null &&
    (workers.find(p => p.id === pump.taker && atPumpCabinet(p)) ?? workers.find(atPumpCabinet));
  if (!taker) {
    pump.taker = null;
    pump.progress = 0;
    return null;
  }
  if (taker.id !== pump.taker) {
    pump.taker = taker.id;
    pump.progress = 0;
  }
  pump.progress = Math.min(1, pump.progress + dt / collectionSeconds);
  if (pump.progress < 1) return null;
  pump.claimedBy = taker.id;
  pump.taker = null;
  pump.progress = 0;
  return taker;
}
