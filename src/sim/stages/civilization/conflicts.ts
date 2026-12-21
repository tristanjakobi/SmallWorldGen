/**
 * Stage 4b — Reading stories out of the map.
 *
 * Every conflict here is computed from measured geography: border grain yields,
 * road junctions, per-soul harvest pressure, wildland danger and river catchments.
 * Nothing is hand-written flavour detached from the simulation.
 */
import { BIOME, BIOME_FLAVOUR, BIOMES } from '../../data/biomes';
import type { NameGenerator } from '../../core/naming';
import type { Topology } from '../../core/topology';
import type { EcologyResult } from '../ecology';
import type { ClimateResult } from '../climate';
import type { CivilizationResult, Conflict, ConflictKind, RealmInfo, Settlement } from './types';
import type { GeoGraph } from './graph';

export interface BorderInfo {
  a: number;
  b: number;
  cells: number[];
  riverCells: number[];
  lengthKm: number;
}

export interface ConflictContext {
  topology: Topology;
  planetName: string;
  graph: GeoGraph;
  climate: ClimateResult;
  ecology: EcologyResult;
  names: NameGenerator;
  settlements: Settlement[];
  realms: RealmInfo[];
  realmOf: Int16Array;
  grain: Float32Array;
  borders: BorderInfo[];
  borderFlag: Uint8Array;
  routeDegree: Int16Array;
  seaDegree: Int16Array;
  distToCastle: Float32Array;
  settlementCell: Map<number, Settlement[]>;
  oxDayKm: number;
  radiusKm: number;
  castleReachDays: number;
}

const KIND_ORDER: Record<ConflictKind, number> = { grain: 0, chokepoint: 1, raid: 2, river: 3, wild: 4, port: 5 };
const KIND_LABEL: Record<ConflictKind, string> = {
  grain: 'Grain', chokepoint: 'Chokepoint', raid: 'Raid', river: 'Water', wild: 'Wild', port: 'Port',
};

const fmt = (x: number): string => Math.round(x).toLocaleString('en-US');
const plural = (n: number, word: string, many = `${word}s`): string => `${n} ${n === 1 ? word : many}`;

function angularDays(cellA: number, cellB: number, centers: Float32Array, radiusKm: number, oxDayKm: number): number {
  const dot = centers[cellA * 3] * centers[cellB * 3] + centers[cellA * 3 + 1] * centers[cellB * 3 + 1] + centers[cellA * 3 + 2] * centers[cellB * 3 + 2];
  return Math.acos(Math.max(-1, Math.min(1, dot))) * radiusKm / oxDayKm;
}

function micronationName(realm: RealmInfo): string {
  return realm.fullName;
}

interface Scored extends Conflict { score: number; }

export function deriveConflicts(ctx: ConflictContext): Conflict[] {
  const { topology, graph, climate, ecology, settlements, realms, realmOf, grain, borders, names, planetName } = ctx;
  const n = topology.count;
  const centers = topology.centers;
  const neighbors = topology.neighbors, degree = topology.degree;
  const candidates: Scored[] = [];
  const angular = (a: number, b: number) => angularDays(a, b, centers, ctx.radiusKm, ctx.oxDayKm);

  const civicSettlements = settlements.filter((s) => s.kind !== 'castle');
  const castles = settlements.filter((s) => s.kind === 'castle');
  const towns = civicSettlements.filter((s) => s.kind === 'town' || s.kind === 'capital');
  const villages = civicSettlements.filter((s) => s.kind === 'village');

  const realmOrNone = (id: number): string => (id >= 0 && realms[id] ? realms[id].fullName : 'no crown');

  const findNearestSettlement = (
    cell: number,
    filter: (s: Settlement) => boolean,
    maxDays = Infinity,
  ): { s: Settlement; days: number } | null => {
    let best: Settlement | null = null;
    let bestDays = maxDays;
    for (const s of settlements) {
      if (!filter(s)) continue;
      const d = angular(cell, s.cell);
      if (d < bestDays) { bestDays = d; best = s; }
    }
    return best ? { s: best, days: bestDays } : null;
  };

  const countSettlementsWithin = (cell: number, days: number, filter: (s: Settlement) => boolean): number => {
    let count = 0;
    for (const s of settlements) {
      if (filter(s) && angular(cell, s.cell) <= days) count++;
    }
    return count;
  };

  const localGrain = (cell: number): number => {
    let value = grain[cell] * 1.0 + 0.0;
    let weight = 1;
    for (let k = 0; k < degree[cell]; k++) {
      const j = neighbors[cell * 6 + k];
      if (graph.land[j]) { value += grain[j] * 0.22; weight += 0.22; }
    }
    return value / weight;
  };

  const biomeWord = (cell: number): string => {
    const b = climate.biome[cell];
    return BIOME_FLAVOUR[b] ?? BIOMES[b]?.name.toLowerCase() ?? 'country';
  };

  // ---------------------------------------------------------------------------------
  // 1. Grain marches: the richest grain country on a shared land border.
  // ---------------------------------------------------------------------------------
  {
    let best: { border: BorderInfo; cell: number; value: number; score: number } | null = null;
    for (const border of borders) {
      if (border.cells.length === 0) continue;
      let topCell = border.cells[0];
      let topValue = -1;
      for (const cell of border.cells) {
        const v = localGrain(cell);
        if (v > topValue) { topValue = v; topCell = cell; }
      }
      const a = realms[border.a], b = realms[border.b];
      const balance = Math.min(a.souls, b.souls) / Math.max(1, Math.max(a.souls, b.souls));
      const score = topValue * 3.2 + (1 - balance) * 0.9 + Math.min(0.6, border.cells.length * 0.015);
      if (!best || score > best.score) best = { border, cell: topCell, value: topValue, score };
    }
    if (best) {
      const a = realms[best.border.a], b = realms[best.border.b];
      const place = names.feature(a.culture, 'place');
      const nearby = countSettlementsWithin(best.cell, 2.0, (s) => s.kind !== 'castle');
      const severity = Math.max(2, Math.min(5, Math.round(2.2 + best.value * 2.2 + Math.min(0.8, best.border.cells.length * 0.02))));
      candidates.push({
        id: 0, kind: 'grain', title: `The ${place.split(' ')[0]} Harvest`, severity,
        realmA: a.id, realmB: b.id, cell: best.cell, place,
        narrative: `The border country around ${place} is the richest grain land between ${micronationName(a)} and ${micronationName(b)}. ${plural(Math.max(1, nearby), 'village')} stand${Math.max(1, nearby) === 1 ? 's' : ''} within two ox-days, yet the border runs through the fields themselves. Both crowns tax the same harvest, and neither will yield the river bottom.`,
        fact: `Grain frontier · harvest index ${best.value.toFixed(2)}`,
        score: best.score + 0.35,
      });
    }
  }

  // ---------------------------------------------------------------------------------
  // 2. Chokepoint: a market town where trade routes and water pinch together.
  // ---------------------------------------------------------------------------------
  {
    let best: { town: Settlement; score: number; rd: number; sd: number; river: boolean; coastal: boolean; border: boolean } | null = null;
    for (const town of towns) {
      const rd = ctx.routeDegree[town.cell], sd = ctx.seaDegree[town.cell];
      if (rd < 1) continue;
      const river = climate.river[town.cell] === 1 || hasNeighbour(town.cell, (j) => climate.river[j] === 1 || climate.lake[j] === 1);
      const coastal = hasNeighbour(town.cell, (j) => graph.marine[j] === 1);
      const border = ctx.borderFlag[town.cell] === 1;
      let score = rd * 0.55 + sd * 0.42 + (river ? 0.55 : 0) + (coastal ? 0.32 : 0) + (border ? 0.55 : 0) + Math.min(1, town.people / 4500) * 0.45;
      if (town.kind === 'capital') score -= 0.28;
      if (!best || score > best.score) best = { town, score, rd, sd, river, coastal, border };
    }
    if (best) {
      const town = best.town;
      const realm = realms[town.realm];
      let otherRealm = -1;
      let bestOther = 5.0;
      for (const s of civicSettlements) {
        if (s.realm === town.realm) continue;
        const d = angular(town.cell, s.cell);
        // Prefer settlements on the same landmass / border side.
        if (d < bestOther) { bestOther = d; otherRealm = s.realm; }
      }
      const castle = findNearestSettlement(town.cell, (s) => s.kind === 'castle' && s.realm === town.realm, 3.0)
        ?? findNearestSettlement(town.cell, (s) => s.kind === 'castle', 6.0);
      const castleName = castle ? castle.s.name : 'the town keep';
      const cartVillages = countSettlementsWithin(town.cell, 3.0, (s) => s.kind === 'village');
      const crossing = best.river ? 'at the river crossing' : best.coastal ? 'above the harbour' : 'where the hill tracks meet';
      const lanes = best.sd > 0 ? ` and ${best.sd} sea lane${best.sd === 1 ? '' : 's'}` : '';
      const severity = Math.max(2, Math.min(5, Math.round(2.1 + best.rd * 0.32 + best.sd * 0.28 + (best.border ? 0.5 : 0))));
      candidates.push({
        id: 0, kind: 'chokepoint', title: `The ${town.name} Toll`, severity,
        realmA: realm.id, realmB: otherRealm, cell: town.cell, place: town.name,
        narrative: `${town.name} is where ${best.rd} trade road${best.rd === 1 ? '' : 's'}${lanes} meet ${crossing}. ${plural(Math.max(1, cartVillages), 'village')} send${Math.max(1, cartVillages) === 1 ? 's' : ''} their carts through it, and the tolls at ${castleName} pay for ${realm.shortName}'s soldiers. Whoever holds ${town.name} can make the interior pay dearly.`,
        fact: `${best.rd} road${best.rd === 1 ? '' : 's'}${best.sd > 0 ? ` · ${best.sd} sea lane${best.sd === 1 ? '' : 's'}` : ''} converge here`,
        score: best.score + 0.7,
      });
    }
  }

  // ---------------------------------------------------------------------------------
  // 3. Raids: a crowded, lean realm next to a richer neighbour.
  // ---------------------------------------------------------------------------------
  {
    let best: { a: RealmInfo; b: RealmInfo | null; ratio: number; border: BorderInfo | null; cell: number; score: number } | null = null;
    if (realms.length > 1) {
      for (const a of realms) {
        for (const b of realms) {
          if (a.id === b.id) continue;
          const border = borders.find((x) => (x.a === a.id && x.b === b.id) || (x.a === b.id && x.b === a.id)) ?? null;
          const ratio = b.grainPerSoul / Math.max(a.grainPerSoul, 1e-6);
          if (ratio <= 1.04) continue;
          const proximity = border ? 1.0 : 0.22;
          const score = (ratio - 1) * 0.85 + proximity + Math.max(0, a.hazard - b.hazard) * 0.5 + Math.min(0.4, a.souls / Math.max(1, b.souls) * 0.25);
          if (best && score <= best.score) continue;
          let cell = b.capitalCell;
          if (border && border.cells.length > 0) {
            // Border cell lying in the rich realm B, with the best grain.
            let top = -1;
            for (const c of border.cells) {
              if (realmOf[c] !== b.id) continue;
              const v = localGrain(c);
              if (v > top) { top = v; cell = c; }
            }
            if (top < 0) cell = border.cells[0];
          }
          best = { a, b, ratio, border, cell, score };
        }
      }
    }
    if (best && best.b) {
      const { a, b, ratio } = best;
      const place = names.feature(b.culture, 'place');
      const ratioText = ratio >= 6 ? 'far more' : `${ratio.toFixed(1)}× more`;
      const severity = Math.max(2, Math.min(5, Math.round(2 + Math.min(2, (ratio - 1) * 0.6) + (best.border ? 0.6 : 0) + Math.max(0, a.hazard - b.hazard) * 0.8)));
      candidates.push({
        id: 0, kind: 'raid', title: `Lean Years in ${a.shortName}`, severity,
        realmA: a.id, realmB: b.id, cell: best.cell, place,
        narrative: `${a.fullName} feeds ${fmt(a.souls)} souls, but its granaries are thinning, while ${b.fullName} reaps ${ratioText} grain per soul. The border is crowded and the harvests are lean; young riders have been seen measuring the fields around ${place}. One poor harvest would turn envy into a raid.`,
        fact: `${ratio >= 6 ? '>6' : ratio.toFixed(1)}× grain-per-soul gap`,
        score: best.score + 0.55,
      });
    } else if (realms.length === 1) {
      const a = realms[0];
      const place = names.feature(a.culture, 'place');
      candidates.push({
        id: 0, kind: 'raid', title: `Lean Years in ${a.shortName}`, severity: 2,
        realmA: a.id, realmB: -1, cell: a.capitalCell, place,
        narrative: `${a.fullName} feeds ${fmt(a.souls)} souls from ${a.villages} villages, and the price of bread rises every spring. Landless riders gather at ${place}, where the crown's granaries stand full for tax and empty for alms. One failed harvest would set them on the road.`,
        fact: 'Bread prices rising · no rival granary in reach',
        score: 0.4,
      });
    }
  }

  // ---------------------------------------------------------------------------------
  // 4. Wild frontier: dangerous country just beyond the settled fields.
  // ---------------------------------------------------------------------------------
  {
    let best: { cell: number; score: number; village: Settlement | null; castle: Settlement | null; wild: number } | null = null;
    // Precompute nearest civic settlement for each land cell? Brute over villages for candidate cells is too slow,
    // so scan and only test cells with high wildness.
    const pre = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (!graph.land[i] || realmOf[i] < 0) continue;
      const dc = Number.isFinite(ctx.distToCastle[i]) ? ctx.distToCastle[i] : ctx.castleReachDays;
      const reachRatio = Math.min(1.4, dc / Math.max(0.5, ctx.castleReachDays));
      pre[i] = ecology.hazard[i] * (0.62 + 0.33 * Math.min(1, reachRatio)) + 0.16 * climate.rugged[i] + 0.1 * ecology.forest[i]
        - (ctx.settlementCell.has(i) ? 0.45 : 0);
    }
    // Candidate frontier cells: high wildness, a real village within two ox-days as the
    // crow flies, and a garrison within a sensible overland distance (otherwise the
    // "nearest castle" would be weeks away and the story would contradict cover).
    const order: number[] = [];
    for (let i = 0; i < n; i++) {
      if (pre[i] < 0.12) continue;
      const dc = ctx.distToCastle[i];
      if (!(dc <= ctx.castleReachDays + 2.2)) continue;
      order.push(i);
    }
    order.sort((a, b) => pre[b] - pre[a] || a - b);
    for (const cell of order.slice(0, 420)) {
      const near = findNearestSettlement(cell, (s) => s.kind !== 'castle', 2.2);
      if (!near) continue;
      // Avoid obvious nonsense: no frontier story in the middle of an ice cap unless it is dangerous.
      if (climate.biome[cell] === BIOME.ICE_CAP && ecology.hazard[cell] < 0.5) continue;
      const score = pre[cell] + Math.min(0.35, near.days * 0.1);
      if (!best || score > best.score) best = { cell, score, village: near.s, castle: null, wild: pre[cell] };
    }
    if (best) {
      const castle = findNearestSettlement(best.cell, (s) => s.kind === 'castle', 12);
      best.castle = castle ? castle.s : null;
      const culture = best.village ? realms[best.village.realm].culture : realms[Math.max(0, realmOf[best.cell])].culture;
      const place = names.feature(culture, 'place');
      const nameCore = place.replace(/\s+(Vale|Reach|Moors|Marches|Downs|Gap|Coast|Hills|Plain|Strait|Sound|Cape|Sands|Erg|Oasis|Wadi|Straits|Fjords|Fells|Reach|Strand|Steppe|Uplands|Gates|Basin|Wastes|Ridge|Lochs|Glen|Firth|Forest|Fen)$/i, '');
      const hamlets = countSettlementsWithin(best.cell, 2.5, (s) => s.kind === 'village');
      const realmId = realmOf[best.cell];
      const castleName = best.castle ? best.castle.name : 'no garrison';
      const dc = Number.isFinite(ctx.distToCastle[best.cell]) ? ctx.distToCastle[best.cell] : null;
      candidates.push({
        id: 0, kind: 'wild', title: `The ${nameCore} Wilds`, severity: Math.max(2, Math.min(5, Math.round(2 + best.wild * 2.2))),
        realmA: realmId, realmB: -1, cell: best.cell, place,
        narrative: `Beyond the fields of ${best.village?.name ?? 'the last village'}, the ${biomeWord(best.cell)} rises toward ${place}. ${hamlets > 0 ? `${plural(hamlets, 'hamlet')} lie${hamlets === 1 ? 's' : ''}` : 'A handful of hamlets lie'} within two ox-days, but the nearest garrison at ${castleName} keeps to the road and the river. Herds vanish at dusk, and carters wait at the inn to travel in company.`,
        fact: `Wild country · danger index ${ecology.hazard[best.cell].toFixed(2)}${dc !== null ? ` · ${dc.toFixed(1)} ox-days from a garrison` : ''}`,
        score: best.score + 0.45,
      });
    }
  }

  // ---------------------------------------------------------------------------------
  // 5. River dispute: a border river whose headwaters lie in one realm.
  // ---------------------------------------------------------------------------------
  {
    let best: { border: BorderInfo; cell: number; upstream: number; downstream: number; flow: number } | null = null;
    for (const border of borders) {
      for (const cell of border.riverCells) {
        const up = realmOf[cell];
        if (up !== border.a && up !== border.b) continue;
        const down = up === border.a ? border.b : border.a;
        const flow = climate.flowAreaKm2[cell];
        if (!best || flow > best.flow) best = { border, cell, upstream: up, downstream: down, flow };
      }
    }
    if (best) {
      const a = realms[best.upstream], b = realms[best.downstream];
      const riverName = names.feature(a.culture, 'river');
      const catchment = climate.flowAreaKm2[best.cell];
      const catchmentText = catchment >= 10000 ? `${(catchment / 1000).toFixed(1)}k` : fmt(catchment);
      const nearby = countSettlementsWithin(best.cell, 2.2, (s) => s.kind !== 'castle');
      const severity = Math.max(3, Math.min(5, Math.round(3 + (localGrain(best.cell) > 0.75 ? 1 : 0) + (a.souls + b.souls > 40000 ? 0.5 : 0))));
      candidates.push({
        id: 0, kind: 'river', title: `The ${riverName} Question`, severity,
        realmA: a.id, realmB: b.id, cell: best.cell, place: riverName,
        narrative: `The ${riverName} gathers ${catchmentText} km² of rain and mountain snow in ${a.fullName} before crossing into ${b.fullName}. New weirs and ditches upriver are taking water that downstream villages count on for their fields. ${plural(Math.max(1, nearby), 'village')} stand${Math.max(1, nearby) === 1 ? 's' : ''} along the contested stretch, and both realms swear the river is theirs.`,
        fact: `Border river · ${catchmentText} km² catchment upstream`,
        score: 0.9 + Math.min(0.8, catchment / 60000),
      });
    }
  }

  // ---------------------------------------------------------------------------------
  // 6. Port: a harbour town that has outgrown its crown.
  // ---------------------------------------------------------------------------------
  {
    let best: { town: Settlement; sd: number; rd: number; score: number } | null = null;
    for (const town of towns) {
      const sd = ctx.seaDegree[town.cell];
      if (sd < 1) continue;
      const rd = ctx.routeDegree[town.cell];
      const score = sd * 1.25 + rd * 0.28 + Math.min(1, town.people / 4000) * 0.5;
      if (!best || score > best.score) best = { town, sd, rd, score };
    }
    if (best) {
      const town = best.town;
      const realm = realms[town.realm];
      let other = -1, bestD = 6.5;
      for (const s of civicSettlements) {
        if (s.realm === town.realm) continue;
        const d = angular(town.cell, s.cell);
        if (d < bestD) { bestD = d; other = s.realm; }
      }
      const closing = other >= 0
        ? `Its merchants swear fealty to ${realmOrNone(realm.id)}, but their ships already answer to the markets of ${realmOrNone(other)}. The crown wants a customs house; the harbour masters want none.`
        : `Its merchants swear fealty to ${realmOrNone(realm.id)}, but their ships answer only to the tide. The crown wants a customs house; the harbour masters want none.`;
      const severity = Math.max(2, Math.min(5, Math.round(2.1 + best.sd * 0.35 + best.rd * 0.12)));
      candidates.push({
        id: 0, kind: 'port', title: `The ${town.name} Salt League`, severity,
        realmA: realm.id, realmB: other, cell: town.cell, place: town.name,
        narrative: `${town.name} is the busiest harbour on ${planetName}: ${best.sd} sea lane${best.sd === 1 ? '' : 's'} and ${best.rd} road${best.rd === 1 ? '' : 's'} meet at its quays. ${closing}`,
        fact: `${best.sd} sea lane${best.sd === 1 ? '' : 's'}${best.rd > 0 ? ` · ${best.rd} road${best.rd === 1 ? '' : 's'}` : ''} converge here`,
        score: best.score + 0.35,
      });
    }
  }

  // Keep the strongest story of each kind, then order by severity for the panel.
  const byKind = new Map<ConflictKind, Scored>();
  for (const c of candidates) {
    const prev = byKind.get(c.kind);
    if (!prev || c.score > prev.score) byKind.set(c.kind, c);
  }
  const selected = Array.from(byKind.values())
    .sort((a, b) => b.severity - a.severity || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || b.score - a.score)
    .slice(0, 6);
  return selected.map((c, i) => ({
    id: i, kind: c.kind, title: c.title, severity: c.severity, realmA: c.realmA, realmB: c.realmB,
    cell: c.cell, place: c.place, narrative: c.narrative, fact: `${c.fact}`,
  }));

  function hasNeighbour(cell: number, predicate: (neighbor: number) => boolean): boolean {
    for (let k = 0; k < degree[cell]; k++) if (predicate(neighbors[cell * 6 + k])) return true;
    return false;
  }
}

export { KIND_LABEL };
