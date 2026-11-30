// Standing and crouched dimensions of the inspection crew, measured from the floor.
export function eyeHeight(crouched) {
  return crouched ? 1.07 : 1.6;
}
export function crewHeight(crouched) {
  return crouched ? 1.24 : 1.78;
}

export function infectedHeight(id) {
  return 1.7 + (id % 3) * 0.065;
}
