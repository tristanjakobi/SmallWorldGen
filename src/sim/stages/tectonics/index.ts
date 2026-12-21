/**
 * Stage 1 — Tectonics.
 *
 * Direct TypeScript port of the Unity prototype's PlanetTectonicsEntity:
 * kinematic plates with persistent crust columns stored in each plate's rotating
 * local frame. The fixed hex surface is only a rasterized view of that material.
 *
 * This module is pure simulation code: no DOM, no Three.js, no rendering types.
 */
import { hashString, makeRng } from '../../core/rng';
import type { Topology } from '../../core/topology';

export interface TectonicsParams {
  plates: number;
  continentalRatio: number;
  driftSpeed: number;
  eraMyr: number;
  uplift: number;
  volcanism: number;
}

export interface TectonicsStats {
  landFraction: number;
  peakKm: number;
  deepestKm: number;
  plates: number;
  boundaryCells: number;
  meanElevationKm: number;
  meanCrustAgeMyr: number;
  createdOceanKm2: number;
  subductedOceanKm2: number;
}

export interface PlateInfo {
  index: number;
  cells: number;
  continentalShare: number;
  speedDegPerMyr: number;
  poleX: number;
  poleY: number;
  poleZ: number;
}

export interface TectonicsResult {
  elapsedMyr: number;
  elevation: Float32Array;
  plate: Uint16Array;
  continental: Uint8Array;
  boundary: Float32Array;
  age: Float32Array;
  thickness: Float32Array;
  plateInfo: PlateInfo[];
  stats: TectonicsStats;
}

const CONTINENTAL_DENSITY = 2.7;
const OCEANIC_THICKNESS = 7;
const OCEANIC_DENSITY = 3.0;
const MANTLE_DENSITY = 3.3;
const ISOSTATIC_DATUM = 5.5;

// Orogeny tuning. The Unity prototype produced almost no relief over the short eras the
// app simulates, so here collisions add root thickness at a rate that scales with the
// square-ish of convergence and is balanced by erosion. Lateral diffusion spreads that
// root into belts over time, which is what makes the Myr slider visible across the map.
const CONTINENTAL_UPLIFT = 0.75;   // km of root per Myr at compression = 1
const CONTINENTAL_EROSION = 0.03;  // 1/Myr relaxation of orogenic root excess
const COLLISION_CLOSING_SCALE = 0.16; // deg/Myr of closing that counts as compression = 1
const BELT_RING_1 = 0.45;          // forcing on the first ring of crust beside a collision
const BELT_RING_2 = 0.18;          // forcing on the second ring, widening ranges into belts
const MAX_OROGENIC_ROOT = 18;      // km of excess thickness above reference crust (+~3.3 km)
const VOLCANIC_RELIEF_MAX = 1.7;   // km of volcanic edifice at saturation
const VOLCANIC_RATE_FLOOR = 0.018;
// Plate collisions slow the converging plates but the mantle keeps pushing. Retaining
// part of each plate's driving motion stops ranges from freezing after the first contact.
const RESOLVED_MOTION_WEIGHT = 0.35;

class Crust {
  thickness: number;
  referenceThickness: number;
  density: number;
  age: number;
  volcanicRelief = 0;
  trenchDepth = 0;
  readonly continental: boolean;

  constructor(readonly plateIndex: number, thickness: number, density: number, age = 80) {
    this.thickness = Math.max(1, Math.min(75, thickness));
    this.referenceThickness = this.thickness;
    this.density = density;
    this.age = Math.max(0, age);
    this.continental = density < 2.8;
  }

  isostaticElevation(): number {
    return (
      this.thickness * (MANTLE_DENSITY - this.density) / MANTLE_DENSITY -
      ISOSTATIC_DATUM +
      (this.continental ? 0 : 2.1 * Math.exp(-this.age / 60)) +
      this.volcanicRelief -
      this.trenchDepth
    );
  }

  evolve(dt: number, compression: number, volcanism: number, trench: number, upliftScale: number, volcanismScale: number): void {
    this.age += dt;
    if (this.continental) {
      let excess = Math.max(0, this.thickness - this.referenceThickness);
      const c = clamp(compression, 0, 2);
      // Convergence thickens the root; erosion relaxes it. Small collisions make hills,
      // sustained fast collisions make high ranges.
      const upliftRate = CONTINENTAL_UPLIFT * upliftScale * Math.pow(c, 1.5);
      excess = (excess + upliftRate * dt) * Math.exp(-CONTINENTAL_EROSION * dt);
      excess = Math.max(0, Math.min(MAX_OROGENIC_ROOT, excess));
      this.thickness = Math.max(1, Math.min(75, this.referenceThickness + excess));
    }
    const volcanicRate = 0.04 * volcanismScale * clamp(volcanism, 0, 2);
    const volcanicTarget = VOLCANIC_RELIEF_MAX * volcanicRate / (volcanicRate + VOLCANIC_RATE_FLOOR);
    this.volcanicRelief = volcanicTarget + (this.volcanicRelief - volcanicTarget) * Math.exp(-(volcanicRate + VOLCANIC_RATE_FLOOR) * dt);
    this.trenchDepth = this.continental ? 0 : Math.max(0, Math.min(3.5, trench * 2.5));
  }
}

interface Plate {
  index: number;
  poleX: number;
  poleY: number;
  poleZ: number;
  rotationSpeed: number;
  /** Driving angular velocity (pole * speed). */
  driveX: number;
  driveY: number;
  driveZ: number;
  /** Current angular velocity after continental collision impulses. */
  avX: number;
  avY: number;
  avZ: number;
  /** Orientation quaternion (x, y, z, w) mapping local -> world. */
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  crust: Map<number, Crust>;
  hints: Int32Array;
}

interface Forcing { compression: number; volcanism: number; trench: number; }

const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);

function terrainNoise(x: number, y: number, z: number, phase: number): number {
  return (
    Math.sin(3.1 * x + 1.7 * y + phase) * Math.cos(2.7 * z - 1.1 * x + phase * 0.7) +
    0.35 * Math.sin(6 * y + 4 * z - phase) +
    0.15 * Math.cos(11 * x - 7 * z + phase)
  );
}

export class TectonicSimulation {
  readonly topology: Topology;
  readonly params: TectonicsParams;
  readonly plates: Plate[] = [];
  readonly count: number;
  readonly areasSr: Float32Array;

  /** Per surface cell: plate index, local node in that plate, and current crust column. */
  samplePlate: Int32Array;
  sampleLocal: Int32Array;
  sampleCrust: Array<Crust | null>;
  boundaryActivity: Float32Array;

  elapsedMyr = 0;
  createdOceanArea = 0;
  subductedOceanArea = 0;

  private readonly plateCount: number;
  private readonly rng: () => number;
  private readonly oceanicPolarity = new Map<number, number>();

  constructor(topology: Topology, params: TectonicsParams, seed: number) {
    this.topology = topology;
    this.params = params;
    this.count = topology.count;
    this.areasSr = topology.areasSr;
    this.plateCount = Math.max(1, Math.min(params.plates, this.count));
    this.rng = makeRng(hashString('tectonics', seed));
    this.samplePlate = new Int32Array(this.count);
    this.sampleLocal = new Int32Array(this.count);
    this.sampleCrust = new Array(this.count).fill(null);
    this.boundaryActivity = new Float32Array(this.count);
    this.initialize(seed);
  }

  private initialize(seed: number): void {
    const { topology, count, plateCount, rng } = this;
    const centers = topology.centers;
    const neighbors = topology.neighbors;
    const degree = topology.degree;

    // Spread plate seeds with the same farthest-of-random-candidates heuristic as the prototype.
    const seedNodes: number[] = [Math.floor(rng() * count)];
    while (seedNodes.length < plateCount) {
      let best = -1;
      let bestDistance = -1;
      const attempts = Math.max(64, plateCount * 8);
      for (let a = 0; a < attempts; a++) {
        const candidate = Math.floor(rng() * count);
        if (seedNodes.includes(candidate)) continue;
        let distance = Infinity;
        for (const s of seedNodes) {
          const d = 1 - (centers[s * 3] * centers[candidate * 3] + centers[s * 3 + 1] * centers[candidate * 3 + 1] + centers[s * 3 + 2] * centers[candidate * 3 + 2]);
          if (d < distance) distance = d;
        }
        if (distance > bestDistance) { best = candidate; bestDistance = distance; }
      }
      if (best < 0) best = Array.from({ length: count }, (_, i) => i).find((i) => !seedNodes.includes(i))!;
      seedNodes.push(best);
    }

    for (let p = 0; p < plateCount; p++) {
      let px = rng() - 0.5, py = rng() - 0.5, pz = rng() - 0.5;
      const l = Math.hypot(px, py, pz) || 1;
      px /= l; py /= l; pz /= l;
      const speed = (0.18 + 0.42 * rng()) * this.params.driftSpeed;
      this.plates.push({
        index: p, poleX: px, poleY: py, poleZ: pz, rotationSpeed: speed,
        driveX: px * speed, driveY: py * speed, driveZ: pz * speed,
        avX: px * speed, avY: py * speed, avZ: pz * speed,
        qx: 0, qy: 0, qz: 0, qw: 1, crust: new Map(), hints: new Int32Array(count),
      });
    }
    for (let p = 0; p < plateCount; p++) {
      const hints = this.plates[p].hints;
      for (let i = 0; i < count; i++) hints[i] = i;
    }

    // Flood fill owners only at creation. Crust masks rotate afterwards and are never regrown.
    const owners = new Int32Array(count).fill(-1);
    const queue = new Int32Array(count);
    let qh = 0, qt = 0;
    for (let p = 0; p < plateCount; p++) {
      owners[seedNodes[p]] = p;
      queue[qt++] = seedNodes[p];
    }
    while (qh < qt) {
      const node = queue[qh++];
      for (let k = 0; k < degree[node]; k++) {
        const nb = neighbors[node * 6 + k];
        if (owners[nb] >= 0) continue;
        owners[nb] = owners[node];
        queue[qt++] = nb;
      }
    }

    // Smooth reproducible spherical harmonics; rank to honour the requested continental ratio.
    const phase = rng() * 20;
    const noise = new Float32Array(count);
    const order = new Uint32Array(count);
    for (let i = 0; i < count; i++) {
      noise[i] = terrainNoise(centers[i * 3], centers[i * 3 + 1], centers[i * 3 + 2], phase);
      order[i] = i;
    }
    order.sort((a, b) => (noise[b] - noise[a]) || (a - b));
    const landCount = Math.round(count * this.params.continentalRatio);
    const land = new Uint8Array(count);
    for (let i = 0; i < landCount; i++) land[order[i]] = 1;

    for (let i = 0; i < count; i++) {
      const plate = this.plates[owners[i]];
      const x = centers[i * 3], y = centers[i * 3 + 1], z = centers[i * 3 + 2];
      // Continental crust is not a uniform slab: start with broad provinces (old cratons
      // and low basins), rolling hill country and a little grain, so lowlands and uplands
      // exist before the first collision.
      const detail = clamp(0.5 + 0.3 * terrainNoise(x * 1.7, y * 1.7, z * 1.7, phase + 4), 0, 1);
      const province = clamp(terrainNoise(x * 1.15, y * 1.15, z * 1.15, phase + 11.3) / 1.5, -1, 1);
      const hills = clamp(terrainNoise(x * 2.7, y * 2.7, z * 2.7, phase + 5.1) / 1.5, -1, 1);
      const grain = clamp(terrainNoise(x * 5.6, y * 5.6, z * 5.6, phase + 2.4) / 1.5, -1, 1);
      const thickness = land[i]
        ? 36.9 + 4.0 * detail + 4.0 * province + 2.2 * hills + 0.7 * grain
        : OCEANIC_THICKNESS;
      const crust = new Crust(owners[i], thickness, land[i] ? CONTINENTAL_DENSITY : OCEANIC_DENSITY, 80);
      plate.crust.set(i, crust);
      this.samplePlate[i] = owners[i];
      this.sampleLocal[i] = i;
      this.sampleCrust[i] = crust;
    }
    void seed;
  }

  simulate(millionYears: number): void {
    if (!(millionYears > 0)) return;
    let fastest = 0;
    for (const p of this.plates) fastest = Math.max(fastest, Math.hypot(p.driveX, p.driveY, p.driveZ));
    // 0.35 of a cell edge per sub-step keeps convergence contacts from tunnelling while
    // roughly halving the number of rasterizations compared with the prototype's 0.2.
    const maxStep = Math.min(1, this.topology.meanEdgeDeg * 0.35 / Math.max(fastest, 1e-6));
    const steps = Math.max(1, Math.ceil(millionYears / maxStep));
    const dt = millionYears / steps;
    for (let s = 0; s < steps; s++) this.advance(dt);
  }

  private advance(dt: number): void {
    const contacts = this.buildContacts();
    const forcing = this.buildForcing(contacts);
    this.resolveContinentalMotion(contacts);
    const uplift = this.params.uplift;
    const volcanism = this.params.volcanism;
    for (const plate of this.plates) {
      for (const crust of plate.crust.values()) {
        const f = forcing.get(crust);
        crust.evolve(dt, f?.compression ?? 0, f?.volcanism ?? 0, f?.trench ?? 0, uplift, volcanism);
      }
      this.advancePlate(plate, dt);
    }
    this.rasterize();
    this.subductBuriedOcean(contacts);
    this.elapsedMyr += dt;
  }

  private buildContacts(): Contact[] {
    const { topology, count, plates } = this;
    const neighbors = topology.neighbors, degree = topology.degree, centers = topology.centers;
    const contacts: Contact[] = [];
    this.boundaryActivity.fill(0);
    for (let u = 0; u < count; u++) {
      const pu = this.samplePlate[u];
      for (let k = 0; k < degree[u]; k++) {
        const v = neighbors[u * 6 + k];
        if (v <= u) continue;
        const pv = this.samplePlate[v];
        if (pu === pv) continue;
        const ax = centers[u * 3], ay = centers[u * 3 + 1], az = centers[u * 3 + 2];
        const bx = centers[v * 3], by = centers[v * 3 + 1], bz = centers[v * 3 + 2];
        let mx = ax + bx, my = ay + by, mz = az + bz;
        const ml = Math.hypot(mx, my, mz) || 1;
        mx /= ml; my /= ml; mz /= ml;
        let dx = bx - ax, dy = by - ay, dz = bz - az;
        const dl = Math.hypot(dx, dy, dz) || 1;
        dx /= dl; dy /= dl; dz /= dl;
        const tx = my * dz - mz * dy;
        const ty = mz * dx - mx * dz;
        const tz = mx * dy - my * dx;
        const closing = (plates[pu].avX - plates[pv].avX) * tx + (plates[pu].avY - plates[pv].avY) * ty + (plates[pu].avZ - plates[pv].avZ) * tz;
        contacts.push({ u, v, plateA: pu, plateB: pv, tx, ty, tz, closing });
        if (Math.abs(closing) > Math.abs(this.boundaryActivity[u])) this.boundaryActivity[u] = closing;
        if (Math.abs(closing) > Math.abs(this.boundaryActivity[v])) this.boundaryActivity[v] = closing;
      }
    }
    return contacts;
  }

  private buildForcing(contacts: Contact[]): Map<Crust, Forcing> {
    const forces = new Map<Crust, Forcing>();
    for (const contact of contacts) {
      if (contact.closing <= 0.015) continue;
      const strength = clamp(contact.closing / COLLISION_CLOSING_SCALE, 0, 2);
      const aCont = this.sampleCrust[contact.u]!.continental;
      const bCont = this.sampleCrust[contact.v]!.continental;
      if (aCont && bCont) {
        this.addBelt(forces, contact.u, strength, 0, 0);
        this.addBelt(forces, contact.v, strength, 0, 0);
      } else {
        const upper = this.chooseUpperCell(contact.u, contact.v);
        const lower = upper === contact.u ? contact.v : contact.u;
        const upperCont = this.sampleCrust[upper]!.continental;
        // Continental arcs get a share of the subduction volcanism too, so convergent
        // margins build volcanic ranges instead of only the lower oceanic plate.
        this.addBelt(forces, upper, upperCont ? strength * 0.6 : 0, upperCont ? strength * 0.3 : strength, 0);
        this.addForce(forces, this.sampleCrust[lower]!, 0, 0, strength);
      }
    }
    return forces;
  }

  private addBelt(forces: Map<Crust, Forcing>, cell: number, compression: number, volcanism: number, trench: number): void {
    const crust = this.sampleCrust[cell]!;
    this.addForce(forces, crust, compression, volcanism, trench);
    const plate = this.samplePlate[cell];
    const cont = crust.continental;
    const nb = this.topology.neighbors, degree = this.topology.degree;
    // Orogeny is not a one-cell spike: the collision squeezes a belt of crust. The first
    // ring is compressed strongly, the second ring weakly, so fast collisions grow ranges
    // a few cells wide while gentle ones raise rolling hills.
    for (let k = 0; k < degree[cell]; k++) {
      const n = nb[cell * 6 + k];
      if (this.samplePlate[n] !== plate) continue;
      const nc = this.sampleCrust[n]!;
      if (!nc || nc.continental !== cont) continue;
      this.addForce(forces, nc, compression * BELT_RING_1, volcanism * 0.35, 0);
      if (compression <= 0.001) continue;
      for (let k2 = 0; k2 < degree[n]; k2++) {
        const n2 = nb[n * 6 + k2];
        if (n2 === cell || this.samplePlate[n2] !== plate) continue;
        const nc2 = this.sampleCrust[n2]!;
        if (!nc2 || nc2.continental !== cont) continue;
        this.addForce(forces, nc2, compression * BELT_RING_2, 0, 0);
      }
    }
  }

  private addForce(forces: Map<Crust, Forcing>, crust: Crust, compression: number, volcanism: number, trench: number): void {
    const prev = forces.get(crust);
    if (prev) {
      if (compression > prev.compression) prev.compression = compression;
      if (volcanism > prev.volcanism) prev.volcanism = volcanism;
      if (trench > prev.trench) prev.trench = trench;
    } else {
      forces.set(crust, { compression, volcanism, trench });
    }
  }

  private resolveContinentalMotion(contacts: Contact[]): void {
    const plates = this.plates;
    for (const p of plates) { p.avX = p.driveX; p.avY = p.driveY; p.avZ = p.driveZ; }
    for (let iter = 0; iter < 8; iter++) {
      for (const c of contacts) {
        if (!this.sampleCrust[c.u]!.continental || !this.sampleCrust[c.v]!.continental) continue;
        const a = plates[c.plateA], b = plates[c.plateB];
        const closing = (a.avX - b.avX) * c.tx + (a.avY - b.avY) * c.ty + (a.avZ - b.avZ) * c.tz;
        if (closing <= 0.0001) continue;
        const invA = 1 / Math.max(1, a.crust.size);
        const invB = 1 / Math.max(1, b.crust.size);
        const torqueSq = c.tx * c.tx + c.ty * c.ty + c.tz * c.tz;
        const impulse = closing / (torqueSq * (invA + invB));
        a.avX -= c.tx * impulse * invA; a.avY -= c.ty * impulse * invA; a.avZ -= c.tz * impulse * invA;
        b.avX += c.tx * impulse * invB; b.avY += c.ty * impulse * invB; b.avZ += c.tz * impulse * invB;
      }
    }
    // The non-penetration solve alone freezes every continental contact after a few Myr,
    // so orogeny would stop and the Myr slider would only add a few peak cells. Blending
    // back toward each plate's mantle-driven motion keeps collisions pressing through
    // the whole era; the solve still slows convergence and preserves tangential slip.
    const keep = 1 - RESOLVED_MOTION_WEIGHT;
    for (const p of plates) {
      p.avX = p.avX * RESOLVED_MOTION_WEIGHT + p.driveX * keep;
      p.avY = p.avY * RESOLVED_MOTION_WEIGHT + p.driveY * keep;
      p.avZ = p.avZ * RESOLVED_MOTION_WEIGHT + p.driveZ * keep;
    }
  }

  /** Pick which of two touching cells' plates is on top; caches oceanic polarity per plate pair. */
  private chooseUpperCell(u: number, v: number): number {
    const cu = this.sampleCrust[u]!, cv = this.sampleCrust[v]!;
    if (cu.continental !== cv.continental) return cu.continental ? u : v;
    const pa = this.samplePlate[u], pb = this.samplePlate[v];
    if (!cu.continental) {
      const key = pa * 32 + pb;
      let upper = this.oceanicPolarity.get(key);
      if (upper === undefined) {
        upper = cu.age < cv.age ? pa : cv.age < cu.age ? pb : pa < pb ? pa : pb;
        this.oceanicPolarity.set(pa * 32 + pb, upper);
        this.oceanicPolarity.set(pb * 32 + pa, upper);
      }
      return this.samplePlate[u] === upper ? u : v;
    }
    return pa < pb ? u : v;
  }

  /** True when candidate (candPlate, candCrust) lies above current (curPlate, curCrust). */
  private candidateWins(curPlate: number, curCrust: Crust, candPlate: number, candCrust: Crust): boolean {
    if (curCrust.continental !== candCrust.continental) return candCrust.continental;
    if (!candCrust.continental) {
      const key = curPlate * 32 + candPlate;
      let upper = this.oceanicPolarity.get(key);
      if (upper === undefined) {
        upper = candCrust.age < curCrust.age ? candPlate : curCrust.age < candCrust.age ? curPlate : candPlate < curPlate ? candPlate : curPlate;
        this.oceanicPolarity.set(curPlate * 32 + candPlate, upper);
        this.oceanicPolarity.set(candPlate * 32 + curPlate, upper);
      }
      return candPlate === upper;
    }
    return candPlate < curPlate;
  }

  private rasterize(): void {
    const { topology, count, plates, plateCount } = this;
    const centers = topology.centers, neighbors = topology.neighbors, degree = topology.degree;

    // Search hints double as scratch for the new raster; keep old samples until the end.
    const nextPlate = new Int32Array(count).fill(-1);
    const nextLocal = new Int32Array(count).fill(-1);
    const nextCrust: Array<Crust | null> = new Array(count).fill(null);

    for (let i = 0; i < count; i++) {
      const wx = centers[i * 3], wy = centers[i * 3 + 1], wz = centers[i * 3 + 2];
      for (let p = 0; p < plateCount; p++) {
        const plate = plates[p];
        const lx = localX(plate, wx, wy, wz), ly = localY(plate, wx, wy, wz), lz = localZ(plate, wx, wy, wz);
        const hints = plate.hints;
        const local = this.findNearestNode(lx, ly, lz, hints[i], plate);
        hints[i] = local;
        const crust = plate.crust.get(local);
        if (!crust) continue;
        const cur = nextCrust[i];
        if (!cur || this.candidateWins(nextPlate[i], cur, p, crust)) {
          nextPlate[i] = p; nextLocal[i] = local; nextCrust[i] = crust;
        }
      }
    }

    // Fill only actual gaps between rotated masks by flood from covered cells.
    const gapOwners = new Int32Array(count).fill(-1);
    const queue = new Int32Array(count);
    let qh = 0, qt = 0;
    for (let i = 0; i < count; i++) {
      if (nextCrust[i]) { gapOwners[i] = nextPlate[i]; queue[qt++] = i; }
    }
    if (qt === 0) throw new Error('Tectonic material surface has no coverage.');
    while (qh < qt) {
      const node = queue[qh++];
      for (let k = 0; k < degree[node]; k++) {
        const nb = neighbors[node * 6 + k];
        if (gapOwners[nb] >= 0) continue;
        gapOwners[nb] = gapOwners[node];
        queue[qt++] = nb;
      }
    }

    const radiusKm = 6371; // Only used for the "created ocean" bookkeeping statistic.
    for (let i = 0; i < count; i++) {
      if (!nextCrust[i]) {
        const p = gapOwners[i];
        const plate = plates[p];
        const local = plate.hints[i];
        let crust = plate.crust.get(local);
        if (!crust) {
          crust = new Crust(p, OCEANIC_THICKNESS, OCEANIC_DENSITY, 0);
          plate.crust.set(local, crust);
          this.createdOceanArea += this.areasSr[local] * radiusKm * radiusKm;
        }
        nextPlate[i] = p; nextLocal[i] = local; nextCrust[i] = crust;
      }
    }
    this.samplePlate = nextPlate;
    this.sampleLocal = nextLocal;
    this.sampleCrust = nextCrust;
  }

  private subductBuriedOcean(contacts: Contact[]): void {
    const converging = new Set<number>();
    const P = this.plateCount;
    for (const c of contacts) {
      if (c.closing <= 0.015) continue;
      converging.add(c.plateA * P + c.plateB);
      converging.add(c.plateB * P + c.plateA);
    }
    const visible = new Set<Crust>();
    for (let i = 0; i < this.count; i++) visible.add(this.sampleCrust[i]!);

    const neighbors = this.topology.neighbors, degree = this.topology.degree, centers = this.topology.centers;
    const remove: number[] = [];
    for (const plate of this.plates) {
      remove.length = 0;
      for (const [local, crust] of plate.crust) {
        if (crust.continental || crust.age < 5 || visible.has(crust)) continue;
        const lx = centers[local * 3], ly = centers[local * 3 + 1], lz = centers[local * 3 + 2];
        const wx = worldX(plate, lx, ly, lz), wy = worldY(plate, lx, ly, lz), wz = worldZ(plate, lx, ly, lz);
        const node = this.findNearestNode(wx, wy, wz, local, plate);
        const upper = this.samplePlate[node];
        if (upper === plate.index || !converging.has(plate.index * P + upper)) continue;
        let onBoundary = true;
        for (let k = 0; k < degree[node]; k++) {
          if (this.samplePlate[neighbors[node * 6 + k]] !== upper) { onBoundary = false; break; }
        }
        if (!onBoundary) continue;
        remove.push(local);
      }
      for (const local of remove) {
        const crust = plate.crust.get(local);
        if (!crust) continue;
        this.subductedOceanArea += this.areasSr[local] * 6371 * 6371;
        plate.crust.delete(local);
      }
    }
  }

  /** Neighbour walk on the convex icosphere: exact nearest vertex with a coherent cached hint. */
  private findNearestNode(px: number, py: number, pz: number, hint: number, plate: Plate): number {
    const centers = this.topology.centers, neighbors = this.topology.neighbors, degree = this.topology.degree;
    let best = hint;
    let score = px * centers[best * 3] + py * centers[best * 3 + 1] + pz * centers[best * 3 + 2];
    for (let guard = 0; guard < 256; guard++) {
      let next = best;
      const base = best * 6;
      for (let k = 0; k < degree[best]; k++) {
        const nb = neighbors[base + k];
        const candidate = px * centers[nb * 3] + py * centers[nb * 3 + 1] + pz * centers[nb * 3 + 2];
        if (candidate > score + 1e-7) { score = candidate; next = nb; }
      }
      if (next === best) return best;
      best = next;
    }
    void plate;
    return best;
  }

  private advancePlate(plate: Plate, dt: number): void {
    const speed = Math.hypot(plate.avX, plate.avY, plate.avZ);
    if (speed < 1e-9 || dt === 0) return;
    const halfAngle = speed * dt * Math.PI / 360;
    const ax = plate.avX / speed, ay = plate.avY / speed, az = plate.avZ / speed;
    const sin = Math.sin(halfAngle), cos = Math.cos(halfAngle);
    const dx = ax * sin, dy = ay * sin, dz = az * sin, dw = cos;
    const ox = plate.qx, oy = plate.qy, oz = plate.qz, ow = plate.qw;
    let qx = dw * ox + dx * ow + dy * oz - dz * oy;
    let qy = dw * oy - dx * oz + dy * ow + dz * ox;
    let qz = dw * oz + dx * oy - dy * ox + dz * ow;
    let qw = dw * ow - dx * ox - dy * oy - dz * oz;
    const l = Math.hypot(qx, qy, qz, qw) || 1;
    plate.qx = qx / l; plate.qy = qy / l; plate.qz = qz / l; plate.qw = qw / l;
  }
}

interface Contact {
  u: number; v: number;
  plateA: number; plateB: number;
  tx: number; ty: number; tz: number;
  closing: number;
}

// Quaternion rotations inlined as helpers. Orientation maps local -> world.
function localX(p: Plate, x: number, y: number, z: number): number {
  // Inverse rotation by (qx,qy,qz,qw): rotate by conjugate.
  const qx = -p.qx, qy = -p.qy, qz = -p.qz, qw = p.qw;
  return rotateX(qx, qy, qz, qw, x, y, z);
}
function localY(p: Plate, x: number, y: number, z: number): number {
  return rotateY(-p.qx, -p.qy, -p.qz, p.qw, x, y, z);
}
function localZ(p: Plate, x: number, y: number, z: number): number {
  return rotateZ(-p.qx, -p.qy, -p.qz, p.qw, x, y, z);
}
function worldX(p: Plate, x: number, y: number, z: number): number {
  return rotateX(p.qx, p.qy, p.qz, p.qw, x, y, z);
}
function worldY(p: Plate, x: number, y: number, z: number): number {
  return rotateY(p.qx, p.qy, p.qz, p.qw, x, y, z);
}
function worldZ(p: Plate, x: number, y: number, z: number): number {
  return rotateZ(p.qx, p.qy, p.qz, p.qw, x, y, z);
}
function rotateX(qx: number, qy: number, qz: number, qw: number, x: number, y: number, z: number): number {
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  return x + qw * tx + (qy * tz - qz * ty);
}
function rotateY(qx: number, qy: number, qz: number, qw: number, x: number, y: number, z: number): number {
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  return y + qw * ty + (qz * tx - qx * tz);
}
function rotateZ(qx: number, qy: number, qz: number, qw: number, x: number, y: number, z: number): number {
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  return z + qw * tz + (qx * ty - qy * tx);
}

export function runTectonics(topology: Topology, params: TectonicsParams, seed: number): TectonicsResult {
  const sim = new TectonicSimulation(topology, params, seed);
  sim.simulate(params.eraMyr);

  const n = topology.count;
  const elevation = new Float32Array(n);
  const plate = new Uint16Array(n);
  const continental = new Uint8Array(n);
  const age = new Float32Array(n);
  const thickness = new Float32Array(n);
  const boundary = sim.boundaryActivity;

  const plateCells = new Int32Array(sim.plates.length);
  const plateCont = new Int32Array(sim.plates.length);
  let landCount = 0, boundaryCells = 0, peak = -Infinity, deepest = Infinity;
  let elevSum = 0, ageSum = 0;

  for (let i = 0; i < n; i++) {
    const crust = sim.sampleCrust[i]!;
    const e = crust.isostaticElevation();
    elevation[i] = e;
    plate[i] = sim.samplePlate[i];
    continental[i] = crust.continental ? 1 : 0;
    age[i] = crust.age;
    thickness[i] = crust.thickness;
    plateCells[plate[i]]++;
    if (crust.continental) plateCont[plate[i]]++;
    if (e > 0) landCount++;
    if (Math.abs(boundary[i]) > 0.02) boundaryCells++;
    if (e > peak) peak = e;
    if (e < deepest) deepest = e;
    elevSum += e; ageSum += crust.age;
  }

  const plateInfo: PlateInfo[] = sim.plates.map((p) => ({
    index: p.index,
    cells: plateCells[p.index],
    continentalShare: plateCells[p.index] ? plateCont[p.index] / plateCells[p.index] : 0,
    speedDegPerMyr: p.rotationSpeed,
    poleX: p.poleX, poleY: p.poleY, poleZ: p.poleZ,
  }));

  return {
    elapsedMyr: sim.elapsedMyr,
    elevation, plate, continental, boundary, age, thickness, plateInfo,
    stats: {
      landFraction: landCount / n,
      peakKm: peak,
      deepestKm: deepest,
      plates: sim.plates.length,
      boundaryCells,
      meanElevationKm: elevSum / n,
      meanCrustAgeMyr: ageSum / n,
      createdOceanKm2: sim.createdOceanArea,
      subductedOceanKm2: sim.subductedOceanArea,
    },
  };
}
