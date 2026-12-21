import { buildTopology } from './src/sim/core/topology';
import { runTectonics } from './src/sim/stages/tectonics';
const topo = buildTopology(6);
const base = { plates: 9, continentalRatio: 0.38, driftSpeed: 1, eraMyr: 22, uplift: 1, volcanism: 1 };
for (const era of [2, 6, 12, 22, 30, 36]) {
  const t0 = performance.now();
  const r = runTectonics(topo, { ...base, eraMyr: era }, 48217);
  const land: number[] = [];
  for (let i = 0; i < r.elevation.length; i++) if (r.elevation[i] > 0) land.push(r.elevation[i]);
  land.sort((a,b)=>a-b);
  const q = (p:number)=>land[Math.floor(land.length*p)].toFixed(2);
  const gt = (x:number)=>land.filter(v=>v>x).length;
  console.log(`era ${String(era).padStart(2)} Myr: ${(performance.now()-t0).toFixed(0)}ms land ${(r.stats.landFraction*100).toFixed(1)}% | p10 ${q(.1)} p50 ${q(.5)} p90 ${q(.9)} p99 ${q(.99)} max ${r.stats.peakKm.toFixed(2)} | >1.5km ${gt(1.5)} >2km ${gt(2)} >3km ${gt(3)} | meanAge ${r.stats.meanCrustAgeMyr.toFixed(1)} | created ${(r.stats.createdOceanKm2/1e6).toFixed(1)}M subducted ${(r.stats.subductedOceanKm2/1e6).toFixed(1)}M`);
}
