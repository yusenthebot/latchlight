// Pane coordinates run from the top-left to the bottom-right of its texture.
const turn = 2 * Math.PI;
const clamp = n => Math.max(0.002, Math.min(0.998, n));
const angle = (x, y) => (Math.atan2(y, x) + turn) % turn;

export function shardLandingTime(height) {
  return (Math.sqrt(.25 ** 2 + 18.4 * Math.max(0, height)) - .25) / 9.2;
}

export function fracturePane(u, v, seed) {
  const x = clamp(u), y = clamp(v), rays = [];
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  for (let i = 0; i < 16; i++) {
    const a = (i + random() * 0.55) * turn / 16;
    const dx = Math.cos(a), dy = Math.sin(a);
    const edge = Math.min(dx > 0 ? (1-x)/dx : -x/dx, dy > 0 ? (1-y)/dy : -y/dy);
    const radius = edge * (0.32 + random() * 0.43);
    rays.push({ a, inner: [x+dx*radius, y+dy*radius], outer: [x+dx*edge, y+dy*edge] });
  }
  for (const [i, ray] of rays.entries()) {
    const next = rays[(i + 1) % rays.length];
    const r = 0.38 + random() * 0.27;
    ray.bend = ray.inner.map((n, axis) => {
      const spoke = n + (ray.outer[axis] - n) * r;
      const adjacent = next.inner[axis] + (next.outer[axis] - next.inner[axis]) * r;
      return spoke + (adjacent - spoke) * 0.045;
    });
  }
  const corners = [[0,0],[1,0],[1,1],[0,1]];
  return rays.map((ray, i) => {
    const next = rays[(i+1) % rays.length];
    const arc = (next.a - ray.a + turn) % turn;
    const between = corners.map(p => ({ p, arc: (angle(p[0]-x,p[1]-y)-ray.a+turn)%turn }))
      .filter(c => c.arc > 0 && c.arc < arc).sort((a,b) => a.arc-b.arc);
    return [ray.inner, ray.bend, ray.outer, ...between.map(c => c.p), next.outer, next.bend, next.inner];
  });
}

export function pieceAt(pieces, u, v) {
  return pieces.findIndex(poly => {
    let inside = false;
    for (let i=0,j=poly.length-1; i<poly.length; j=i++) {
      const [x,y] = poly[i], [previousX,previousY] = poly[j];
      if ((y>v) !== (previousY>v) && u < (previousX-x)*(v-y)/(previousY-y)+x) inside = !inside;
    }
    return inside;
  });
}

// The mesh dimensions already exclude the frame. Keep even very thin edge shards hittable.
export function paneUV(pane, point) {
  const u = 0.5 - (point.z - pane.z) / pane.w;
  const v = 0.5 - (point.y - pane.y) / pane.h;
  return u > 0 && u < 1 && v > 0 && v < 1 ? { u, v } : null;
}

// Mark pixel centres by fragment id. Zero belongs to the opening. Horizontal scan lines
// use an exclusive lower edge so a shared boundary is counted just once.
export function paneCoverage(pieces, size) {
  const coverage = new Uint8Array(size * size);
  for (const [index, polygon] of pieces.entries()) {
    const cuts = [];
    for (let row = 0; row < size; row++) {
      const y = (row + 0.5) / size;
      cuts.length = 0;
      for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const [x1, y1] = polygon[j], [x2, y2] = polygon[i];
        if ((y1 > y) !== (y2 > y)) cuts.push(x1 + (x2-x1)*(y-y1)/(y2-y1));
      }
      cuts.sort((a,b) => a-b);
      for (let i = 0; i + 1 < cuts.length; i += 2) {
        const start = Math.max(0, Math.ceil(cuts[i] * size - 0.5));
        const end = Math.min(size, Math.ceil(cuts[i+1] * size - 0.5));
        coverage.fill(index + 1, row * size + start, row * size + end);
      }
    }
  }
  return coverage;
}
