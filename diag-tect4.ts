import { buildTopology } from './src/sim/core/topology';
import { runTectonics } from './src/sim/stages/tectonics';
const topo = buildTopology(6);
for (const eraMyr of [6, 22, 36]) {
  const r = runTectonics(topo, { plates: 9, continentalRatio: 0.38, driftSpeed: 1, eraMyr, uplift: 1, volcanism: 1 }, 48217);
  const land:number[]=[]; const ocean:number[]=[]; for(let i=0;i<r.elevation.length;i++){ (r.elevation[i]>0?land:ocean).push(r.elevation[i]); }
  land.sort((a,b)=>a-b);
  const q=(p:number)=>land[Math.floor((land.length-1)*p)].toFixed(2);
  const bins=[0,.5,1,1.5,2,2.5,3,4,5,6,100]; const counts=bins.slice(0,-1).map((b,i)=>land.filter(v=>v>=b&&v<bins[i+1]).length);
  console.log(`era ${eraMyr}: p01 ${q(.01)} p10 ${q(.1)} p25 ${q(.25)} p50 ${q(.5)} p75 ${q(.75)} p90 ${q(.9)} p95 ${q(.95)} p99 ${q(.99)} p999 ${q(.999)} max ${r.stats.peakKm.toFixed(2)}`);
  console.log('  bins km [0,.5,1,1.5,2,2.5,3,4,5,6+]:', counts.join(', '), ' ocean mean', (ocean.reduce((a,b)=>a+b,0)/ocean.length).toFixed(2));
}
