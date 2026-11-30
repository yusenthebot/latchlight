import { YARD_OFFSET } from "./yard.js";

// Match the foreground camera's illumination to the two shed fixtures.
export const yardLights = [-6,6].map(z => ({x:YARD_OFFSET+7.5, y:3.1, z}));
