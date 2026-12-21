/**
 * Spherical hex-grid topology (Goldberg polyhedron dual of a subdivided icosahedron).
 *
 * This is a framework-free port of the Unity prototype's IcosphereEntity. The same
 * deterministic builder runs on the main thread (for the render mesh) and in the
 * worker (for simulation), so only views need to cross the worker boundary.
 */

export interface Topology {
  subdivisions: number;
  count: number;
  /** Unit direction of every cell centre, xyz interleaved. */
  centers: Float32Array;
  /** Flat neighbour table, 6 slots per cell (-1 unused). Pentagons have degree 5. */
  neighbors: Int32Array;
  degree: Uint8Array;
  /** Corner ids for each cell, indexed through cornerOffsets. */
  cornerOffsets: Uint32Array;
  cornerIds: Int32Array;
  /** Neighbour sharing the edge between corner c and c+1, per cell corner. */
  cornerNeighbors: Int32Array;
  /** Unit direction of each dual corner (an icosphere face centroid). */
  cornerDirs: Float32Array;
  cornerCount: number;
  /** Spherical cell area in steradians. Multiply by R^2 for km^2. */
  areasSr: Float32Array;
  meanEdgeDeg: number;
}

const BASE_VERTS: ReadonlyArray<readonly [number, number, number]> = [
  [-1, 1.618033988749895, 0], [1, 1.618033988749895, 0],
  [-1, -1.618033988749895, 0], [1, -1.618033988749895, 0],
  [0, -1, 1.618033988749895], [0, 1, 1.618033988749895],
  [0, -1, -1.618033988749895], [0, 1, -1.618033988749895],
  [1.618033988749895, 0, -1], [1.618033988749895, 0, 1],
  [-1.618033988749895, 0, -1], [-1.618033988749895, 0, 1],
];

const BASE_TRIS: readonly number[] = [
  0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11,
  1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8,
  3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9,
  4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1,
];

export const DETAIL_LEVELS = {
  low: { subdivisions: 4, cells: 2562, label: 'Low', hint: '2,562 cells' },
  medium: { subdivisions: 5, cells: 10242, label: 'Medium', hint: '10,242 cells' },
  high: { subdivisions: 6, cells: 40962, label: 'High', hint: '40,962 cells' },
} as const;

export type DetailLevel = keyof typeof DETAIL_LEVELS;

export function subdivisionsForDetail(detail: DetailLevel): number {
  return DETAIL_LEVELS[detail]?.subdivisions ?? DETAIL_LEVELS.high.subdivisions;
}

function normalize(x: number, y: number, z: number): [number, number, number] {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

export function buildTopology(subdivisions: number): Topology {
  const s = Math.max(0, Math.min(7, Math.floor(subdivisions)));

  // 1. Subdivided icosphere vertices + triangles.
  const verts: number[] = [];
  for (const [x, y, z] of BASE_VERTS) {
    const v = normalize(x, y, z);
    verts.push(v[0], v[1], v[2]);
  }
  let tris: number[] = BASE_TRIS.slice();
  const edgeCache = new Map<number, number>();
  const midpoint = (a: number, b: number): number => {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const key = lo * 1048576 + hi;
    const cached = edgeCache.get(key);
    if (cached !== undefined) return cached;
    const x = verts[a * 3] + verts[b * 3];
    const y = verts[a * 3 + 1] + verts[b * 3 + 1];
    const z = verts[a * 3 + 2] + verts[b * 3 + 2];
    const v = normalize(x, y, z);
    const idx = verts.length / 3;
    verts.push(v[0], v[1], v[2]);
    edgeCache.set(key, idx);
    return idx;
  };
  for (let level = 0; level < s; level++) {
    const next: number[] = new Array(tris.length * 4);
    let w = 0;
    for (let i = 0; i < tris.length; i += 3) {
      const v1 = tris[i], v2 = tris[i + 1], v3 = tris[i + 2];
      const a = midpoint(v1, v2), b = midpoint(v2, v3), c = midpoint(v3, v1);
      next[w++] = v1; next[w++] = a; next[w++] = c;
      next[w++] = v2; next[w++] = b; next[w++] = a;
      next[w++] = v3; next[w++] = c; next[w++] = b;
      next[w++] = a; next[w++] = b; next[w++] = c;
    }
    tris = next;
  }

  const count = verts.length / 3;
  const triCount = tris.length / 3;

  // 2. Dual corners = triangle centroids, projected back to the unit sphere.
  const cornerDirs = new Float32Array(triCount * 3);
  const nodeCorners: number[][] = Array.from({ length: count }, () => []);
  const neighborSets: Array<Set<number>> = Array.from({ length: count }, () => new Set<number>());
  for (let t = 0; t < triCount; t++) {
    const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2];
    const cx = verts[a * 3] + verts[b * 3] + verts[c * 3];
    const cy = verts[a * 3 + 1] + verts[b * 3 + 1] + verts[c * 3 + 1];
    const cz = verts[a * 3 + 2] + verts[b * 3 + 2] + verts[c * 3 + 2];
    const n = normalize(cx, cy, cz);
    cornerDirs[t * 3] = n[0];
    cornerDirs[t * 3 + 1] = n[1];
    cornerDirs[t * 3 + 2] = n[2];
    nodeCorners[a].push(t);
    nodeCorners[b].push(t);
    nodeCorners[c].push(t);
    neighborSets[a].add(b); neighborSets[a].add(c);
    neighborSets[b].add(a); neighborSets[b].add(c);
    neighborSets[c].add(a); neighborSets[c].add(b);
  }

  // 3. Sort each cell's corners counter-clockwise around its centre.
  const cornerOffsets = new Uint32Array(count + 1);
  let totalCorners = 0;
  for (let i = 0; i < count; i++) totalCorners += nodeCorners[i].length;
  const cornerIds = new Int32Array(totalCorners);
  const cornerNeighbors = new Int32Array(totalCorners);
  const neighbors = new Int32Array(count * 6).fill(-1);
  const degree = new Uint8Array(count);
  const centers = new Float32Array(count * 3);

  let cornerCursor = 0;
  for (let i = 0; i < count; i++) {
    const nx = verts[i * 3], ny = verts[i * 3 + 1], nz = verts[i * 3 + 2];
    centers[i * 3] = nx; centers[i * 3 + 1] = ny; centers[i * 3 + 2] = nz;

    const sortedNeighbors = Array.from(neighborSets[i]).sort((a, b) => a - b);
    degree[i] = sortedNeighbors.length;
    for (let k = 0; k < sortedNeighbors.length && k < 6; k++) neighbors[i * 6 + k] = sortedNeighbors[k];

    const cs = nodeCorners[i];
    const refCorner = cs[0];
    let rx = cornerDirs[refCorner * 3], ry = cornerDirs[refCorner * 3 + 1], rz = cornerDirs[refCorner * 3 + 2];
    const rd = rx * nx + ry * ny + rz * nz;
    rx -= nx * rd; ry -= ny * rd; rz -= nz * rd;
    const rl = Math.hypot(rx, ry, rz) || 1;
    rx /= rl; ry /= rl; rz /= rl;

    const withAngle = cs.map((corner) => {
      let dx = cornerDirs[corner * 3], dy = cornerDirs[corner * 3 + 1], dz = cornerDirs[corner * 3 + 2];
      const d = dx * nx + dy * ny + dz * nz;
      dx -= nx * d; dy -= ny * d; dz -= nz * d;
      const dl = Math.hypot(dx, dy, dz) || 1;
      dx /= dl; dy /= dl; dz /= dl;
      const crossX = ry * dz - rz * dy;
      const crossY = rz * dx - rx * dz;
      const crossZ = rx * dy - ry * dx;
      const angle = Math.atan2(crossX * nx + crossY * ny + crossZ * nz, rx * dx + ry * dy + rz * dz);
      return { corner, angle };
    });
    withAngle.sort((a, b) => (a.angle === b.angle ? a.corner - b.corner : a.angle - b.angle));

    cornerOffsets[i] = cornerCursor;
    const start = cornerCursor;
    for (let c = 0; c < withAngle.length; c++) cornerIds[start + c] = withAngle[c].corner;
    // Edge c lies between corner c and c+1. Find the neighbour owning both corners.
    for (let c = 0; c < withAngle.length; c++) {
      const a = withAngle[c].corner;
      const b = withAngle[(c + 1) % withAngle.length].corner;
      let edgeNeighbor = -1;
      for (const candidate of sortedNeighbors) {
        if (nodeCorners[candidate].includes(a) && nodeCorners[candidate].includes(b)) {
          edgeNeighbor = candidate;
          break;
        }
      }
      cornerNeighbors[start + c] = edgeNeighbor;
    }
    cornerCursor = start + withAngle.length;
    cornerOffsets[i + 1] = cornerCursor;
  }

  // 4. Exact spherical area of each dual cell.
  const areasSr = new Float32Array(count);
  let edgeSum = 0;
  let edgeCount = 0;
  for (let i = 0; i < count; i++) {
    const ax = centers[i * 3], ay = centers[i * 3 + 1], az = centers[i * 3 + 2];
    const cs = cornerOffsets[i], ce = cornerOffsets[i + 1];
    const k = ce - cs;
    for (let c = 0; c < k; c++) {
      const ca = cornerIds[cs + c] * 3;
      const cb = cornerIds[cs + ((c + 1) % k)] * 3;
      const bx = cornerDirs[ca], by = cornerDirs[ca + 1], bz = cornerDirs[ca + 2];
      const dx = cornerDirs[cb], dy = cornerDirs[cb + 1], dz = cornerDirs[cb + 2];
      const crossX = by * dz - bz * dy;
      const crossY = bz * dx - bx * dz;
      const crossZ = bx * dy - by * dx;
      const num = Math.abs(ax * crossX + ay * crossY + az * crossZ);
      const den = 1 + (ax * bx + ay * by + az * bz) + (bx * dx + by * dy + bz * dz) + (dx * ax + dy * ay + dz * az);
      areasSr[i] += 2 * Math.atan2(num, Math.max(-1, den));
    }
    for (let k2 = 0; k2 < degree[i]; k2++) {
      const nb = neighbors[i * 6 + k2];
      if (nb <= i) continue;
      const d = centers[i * 3] * centers[nb * 3] + centers[i * 3 + 1] * centers[nb * 3 + 1] + centers[i * 3 + 2] * centers[nb * 3 + 2];
      edgeSum += Math.acos(Math.max(-1, Math.min(1, d))) * 180 / Math.PI;
      edgeCount++;
    }
  }

  return {
    subdivisions: s,
    count,
    centers,
    neighbors,
    degree,
    cornerOffsets,
    cornerIds,
    cornerNeighbors,
    cornerDirs,
    cornerCount: triCount,
    areasSr,
    meanEdgeDeg: edgeSum / Math.max(1, edgeCount),
  };
}

/** Great-circle angle in radians between two unit vectors stored in flat arrays. */
export function angleBetween(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  return Math.acos(Math.max(-1, Math.min(1, ax * bx + ay * by + az * bz)));
}

export function latitudeDeg(y: number): number {
  return Math.asin(Math.max(-1, Math.min(1, y))) * 180 / Math.PI;
}

/** Latitude (-90..90) and longitude (-180..180) of a unit vector. */
export function latLon(y: number, x: number, z: number): [number, number] {
  return [Math.asin(Math.max(-1, Math.min(1, y))) * 180 / Math.PI, Math.atan2(z, x) * 180 / Math.PI];
}

/** Return the unit vector for a lat/lon pair (degrees); matches `latLon`. */
export function dirFromLatLon(latDeg: number, lonDeg: number): [number, number, number] {
  const lat = latDeg * Math.PI / 180, lon = lonDeg * Math.PI / 180;
  const c = Math.cos(lat);
  return [c * Math.cos(lon), Math.sin(lat), c * Math.sin(lon)];
}

/** Brute-force nearest cell on the unit sphere; used for picking on the main thread. */
export function nearestCell(topology: Topology, dir: [number, number, number]): number {
  let best = 0, bestDot = -Infinity;
  const c = topology.centers;
  for (let i = 0; i < topology.count; i++) {
    const d = c[i * 3] * dir[0] + c[i * 3 + 1] * dir[1] + c[i * 3 + 2] * dir[2];
    if (d > bestDot) { bestDot = d; best = i; }
  }
  return best;
}
