import { buildTopology } from './src/sim/core/topology';
import { TectonicSimulation } from './src/sim/stages/tectonics';
const topo = buildTopology(6);
const sim: any = new TectonicSimulation(topo, { plates: 9, continentalRatio: 0.38, driftSpeed: 1, eraMyr: 22, uplift: 1, volcanism: 1 }, 48217);
for (let step = 0; step < 12; step++) sim.advance(0.7);
const cs = sim.buildContacts();
const f = sim.buildForcing(cs);
const comps:number[]=[]; const volcs:number[]=[]; for (const [,v] of f){ if(v.compression>0.001) comps.push(v.compression); if(v.volcanism>0.001) volcs.push(v.volcanism); }
comps.sort((a,b)=>a-b); volcs.sort((a,b)=>a-b);
const q=(arr:number[],p:number)=>arr.length?arr[Math.floor(arr.length*p)].toFixed(3):'-';
console.log('compressed N', comps.length, 'percentiles 10/25/50/75/90/99/max', [.1,.25,.5,.75,.9,.99,1].map(p=>q(comps, Math.min(0.999,p))).join(' '));
console.log('volcanic N', volcs.length, 'percentiles 50/90/99/max', [.5,.9,.99,1].map(p=>q(volcs, Math.min(0.999,p))).join(' '));
let maxT=0, maxElev=0, above2=0, above15=0; const roots:number[]=[]; for (const p of sim.plates) for (const c of p.crust.values()) { if(!c.continental) continue; const ex=c.thickness-c.referenceThickness; if(ex>0.1) roots.push(ex); }
roots.sort((a,b)=>a-b); console.log('roots>0.1 N', roots.length, 'p50/p90/p99/max', [.5,.9,.99,.999].map(p=>roots.length?roots[Math.floor(roots.length*Math.min(.999,p))].toFixed(2):'-').join(' '));
let contCount=0, contPos=0; for (let i=0;i<topo.count;i++){ const c=sim.sampleCrust[i]; if(c && c.continental){ contCount++; const e=c.isostaticElevation(); if(e>0) contPos++; if(e>2) above2++; if(e>1.5) above15++; if(e>maxElev) maxElev=e; } }
console.log('surface continental', contCount, 'above0', contPos, '>1.5', above15, '>2', above2, 'max', maxElev.toFixed(2));
// sample a few top compressed columns and print their crust root
const top = comps.slice(-10);
for (const [,v] of f) { if (v.compression >= comps[comps.length-1]-0.001) console.log('max comp forcing', JSON.stringify(v)); }
