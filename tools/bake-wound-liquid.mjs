import { writeFile } from "node:fs/promises";
import { BufferGeometry, Float32BufferAttribute, IcosahedronGeometry, Vector3 } from "three";

const frameRate = 90;
const frameCount = 19;
const substeps = 4;
const dt = 1 / (frameRate * substeps);
const unit = .0001;
const clipSeeds = [13851, 79409, 27123];
const sides = 12;
const gravity = new Vector3(0, -6.4, 0);

function random(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function sheet(seed) {
  const rand = random(seed), nodes = [], links = new Map();
  const angleOf = (side) => Math.PI * 2 * side / sides;
  const phase = rand() * 2;
  for (const radius of [0, .36, .70, 1]) {
    for (let j = 0; j < (radius ? sides : 1); j++) {
      const angle = angleOf(j) + (rand() - .5) * .17 + phase;
      const lobe = .92 + .19 * Math.cos(angle - .13) + .13 * Math.sin(3 * angle + phase);
      const x = Math.cos(angle) * radius * lobe;
      const y = Math.sin(angle) * radius * lobe;
      const position = new Vector3(x * .042, y * .030, .017 + .014 * (1 - radius) + .012 * x);
      const speed = new Vector3(.36 + .89 * x + .13 * y, .24 + .64 * y - .15 * x,
        .74 + .53 * x + .20 * (1 - radius) + .11 * Math.sin(2 * angle - phase));
      nodes.push({ position, last: position.clone(), speed,
        thick: .0012 + .0036 * (1 - radius) + rand() * .0012, radius, angle, noise: rand() });
    }
  }
  const nodeAt = (ring, side) => 1 + (ring - 1) * sides + side % sides;
  const edge = (a, b) => {
    const key = Math.min(a, b) * 64 + Math.max(a, b);
    if (links.has(key)) return links.get(key);
    const radial = (nodes[a].radius + nodes[b].radius) / 2;
    const angle = nodes[a].angle;
    // The fan peels at a few irregular stretches along the outside. Dense fluid
    // toward its anchor has much stronger cohesion than its opening edge.
    const weak = .5 + .5 * Math.sin(angle * 2 + phase);
    const limit = radial < .78 ? 4.5 : 1.98 + .76 * rand() - .36 * weak;
    const link = { a, b, length: nodes[a].position.distanceTo(nodes[b].position),
      limit, radial, open: false, delay: .015 + .014 * rand() };
    links.set(key, link);
    return link;
  };
  function face(a, b, c) {
    edge(a,b); edge(b,c); edge(c,a);
  }
  for (let side = 0; side < sides; side++) {
    face(0, nodeAt(1, side), nodeAt(1, side + 1));
    for (let ring = 1; ring < 3; ring++) {
      const a = nodeAt(ring, side), b = nodeAt(ring + 1, side);
      const c = nodeAt(ring + 1, side + 1), d = nodeAt(ring, side + 1);
      face(a, b, c);
      face(a, c, d);
    }
  }
  return { nodes, links: [...links.values()] };
}

function step(sim, age) {
  const { nodes, links } = sim;
  const offset = new Vector3();
  for (const link of links) {
    if (link.open) continue;
    const a = nodes[link.a], b = nodes[link.b];
    offset.subVectors(a.speed, b.speed).multiplyScalar(.014 * dt * 360);
    a.speed.sub(offset); b.speed.add(offset);
  }
  for (const node of nodes) {
    node.last.copy(node.position);
    node.speed.multiplyScalar(Math.exp(-2.6 * dt)).addScaledVector(gravity, dt);
    node.position.addScaledVector(node.speed, dt);
  }
  for (let pass = 0; pass < 4; pass++) for (const link of links) {
    if (link.open) continue;
    const a = nodes[link.a], b = nodes[link.b];
    offset.subVectors(b.position, a.position);
    const distance = offset.length();
    if (pass === 0 && age > link.delay && distance > link.length * link.limit) {
      link.open = true;
      continue;
    }
    const extension = link.length * (1.08 + 1.65 * Math.min(age / .108, 1));
    if (distance > extension) {
      offset.multiplyScalar((distance - extension) / distance * (.18 - .065 * link.radial));
      a.position.add(offset); b.position.sub(offset);
    }
  }
  for (const node of nodes) node.speed.subVectors(node.position, node.last).multiplyScalar(1 / dt);
}

const grain = new IcosahedronGeometry(1, 0);
const beadPositions = grain.attributes.position;
const beadVertices = [], beadIndices = [], byPosition = new Map();
for (let i = 0; i < beadPositions.count; i++) {
  const v = new Vector3().fromBufferAttribute(beadPositions, i);
  const key = v.toArray().map(n => Math.round(n * 10000)).join(",");
  if (!byPosition.has(key)) {
    byPosition.set(key, beadVertices.length);
    beadVertices.push(v);
  }
  beadIndices.push(byPosition.get(key));
}
grain.dispose();

// The visible liquid follows neighboring particles through the simulated fan.
// Menisci occupy narrow strips between their trajectories. Most of the fan
// is open air, including its middle when viewed along the impact direction.
const strands = [[0,1,2],[1,2,3],[4,4,5],[6,7,7],[9,9,10],[10,11,11]];
const topology = new Map();
function makeFrame({nodes,links}, age) {
  const position = [], index = [];
  const at = (ring,j) => nodes[1+(ring-1)*sides+j];
  const root = nodes[0].position;
  const detached = new Set(links.filter(link=>link.open).flatMap(link=>[nodes[link.a],nodes[link.b]]));
  const v = new Vector3(), tangent = new Vector3(), widthAxis = new Vector3(), depthAxis = new Vector3();
  let beadCount = 0;
  const beads = [];
  function bead(center, motion, radius, elongation) {
    const base = position.length/3;
    for (const vertex of beadVertices) {
      v.copy(center).addScaledVector(vertex,radius)
        .addScaledVector(motion,motion.dot(vertex)*radius*elongation).toArray(position,position.length);
    }
    for (const k of beadIndices) index.push(base+k);
    beadCount++;
  }
  function meniscus(points, widths, seed) {
    const first = position.length/3;
    for (let i=0; i<points.length; i++) {
      tangent.subVectors(points[Math.min(i+1,points.length-1)],points[Math.max(0,i-1)]).normalize();
      widthAxis.set(-tangent.y,tangent.x,0).normalize().applyAxisAngle(tangent,.38*Math.sin(i+seed));
      depthAxis.crossVectors(tangent,widthAxis);
      for (let k=0; k<4; k++) {
        const angle = k*Math.PI/2;
        v.copy(points[i]).addScaledVector(widthAxis,widths[i]*Math.cos(angle))
          .addScaledVector(depthAxis,widths[i]*.41*Math.sin(angle)).toArray(position,position.length);
      }
      if (i>0) for (let k=0; k<4; k++) {
        const start=first+(i-1)*4, a=start+k, b=start+(k+1)%4;
        index.push(a,b,a+4,b,b+4,a+4);
      }
    }
    const last = first+(points.length-1)*4;
    index.push(first,first+2,first+1,first,first+3,first+2,
      last,last+1,last+2,last,last+2,last+3);
  }
  for (const [j,route] of strands.entries()) {
    const [inner,middle,outer]=route.map((n,i)=>at(i+1,n));
    const wobble = outer.noise;
    const start = root.clone().lerp(inner.position,.22+wobble*.41);
    const neck = inner.position.clone().lerp(middle.position,.18+.24*wobble);
    const taper = (.0042+.0024*inner.noise)*Math.exp(-age*(7.8+2.8*wobble));
    const broken = age > .026+.042*wobble && detached.has(outer);
    const tip = broken ? middle.position.clone().lerp(outer.position,.30+wobble*.18) : outer.position;
    meniscus([start,neck,middle.position,tip],
      [taper*.30,taper*(.67+.4*wobble),taper*(.45+.55*middle.noise),taper*.12],j);
    if (broken || (j%2===0 && age>.022)) {
      tangent.copy(outer.speed).normalize();
      const beadPos = outer.position.clone().addScaledVector(tangent,(.0015+.005*wobble)*(1+5*age));
      beads.push([beadPos,tangent.clone(),(.0016+.0016*wobble)/(1+2*age),.4+.78*wobble]);
    }
  }
  for (const args of beads) bead(...args);
  const count = position.length / 3;
  if (count > 255) throw new Error("A baked frame has more vertices than the 8-bit index can address");
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const normals = geometry.attributes.normal.array;
  const packed = Buffer.alloc(3 + count * 9);
  packed.writeUInt8(count, 0);
  packed.writeUInt16LE(index.length, 1);
  for (let i = 0; i < count * 3; i++) packed.writeInt16LE(Math.round(position[i] / unit), 3 + i * 2);
  for (let i = 0; i < count * 3; i++) packed.writeInt8(Math.round(normals[i] * 127), 3 + count * 6 + i);
  const winding = Buffer.from(index).toString("base64");
  if (topology.has(count) && topology.get(count) !== winding) throw Error("Topology changed for a cached size");
  topology.set(count,winding);
  geometry.dispose();
  return { packed, triangles: index.length / 3, strands: strands.length, beads:beadCount };
}

let maxTriangles = 0;
const stats = [];
const clips = clipSeeds.map(seed => {
  const sim = sheet(seed), frames = [];
  for (let frame = 0; frame < frameCount; frame++) {
    const age = frame / frameRate;
    const { packed, triangles, strands: ribbons, beads } = makeFrame(sim, age);
    maxTriangles = Math.max(maxTriangles, triangles);
    if ([0,5,10,18].includes(frame)) stats.push({ seed, frame, ribbons, beads });
    frames.push(packed.toString("base64"));
    for (let sub = 1; sub <= substeps; sub++) step(sim, age + dt * sub);
  }
  return frames;
});
const output = [
  "// Original Latchlight fluid motion. Rebuild with node tools/bake-wound-liquid.mjs.",
  "// This generated asset contains quantized normals, positions and triangle topology in local metres.",
  `export const liquidRate = ${frameRate};`,
  `export const liquidUnit = ${unit};`,
  `export const liquidTopology = ${JSON.stringify(Object.fromEntries(topology))};`,
  "export const liquidTakes = [",
  ...clips.flatMap(clip => ["  [", ...clip.map(frame => `    "${frame}",`), "  ],"]),
  "];",
  "",
].join("\n");
await writeFile(new URL("../assets/fx/wound-liquid.js", import.meta.url), output);
console.table(stats);
console.log(`Wound fluid: ${clips.length} x ${frameCount} frames, ${maxTriangles} triangles at peak, ${Buffer.byteLength(output)} bytes`);
