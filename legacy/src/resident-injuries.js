// Fictional infection stages. Each numbered stage is part of the encounter
// design and independent of the weapon's campaign damage value.
export function createResidentInjuries() {
  return {
    zones:{head:0,torso:0,leftArm:0,rightArm:0,leftLeg:0,rightLeg:0},
    load:0, limp:0, arm:0, dead:false,
  };
}

export function woundResident(injuries, volume) {
  if (injuries.dead) return null;
  const {part,side}=volume;
  const region=part==="arm" ? side+"Arm" : part==="leg" ? side+"Leg" : part;
  const zones=injuries.zones;
  if (!Object.hasOwn(zones,region)) throw new Error("Unknown resident hit region "+region);
  const previousStage=zones[region];
  const dead=part==="head";
  const stage=dead ? 3 : Math.min(3,previousStage+1);
  zones[region]=stage;
  injuries.dead=dead;
  injuries.limp=(.75*Math.max(zones.leftLeg,zones.rightLeg)+.25*Math.min(zones.leftLeg,zones.rightLeg))/3;
  injuries.arm=Math.max(zones.leftArm,zones.rightArm)/3;
  injuries.load=(2*zones.torso+zones.leftArm+zones.rightArm+zones.leftLeg+zones.rightLeg)/18;
  return {part,side:side??null,region,stage,previousStage,ruptured:stage===3 && previousStage<3,dead};
}
