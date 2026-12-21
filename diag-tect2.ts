import { buildTopology } from './src/sim/core/topology';
import { TectonicSimulation } from './src/sim/stages/tectonics';
const topo = buildTopology(6);
const sim: any = new TectonicSimulation(topo, { plates: 9, continentalRatio: 0.38, driftSpeed: 1, eraMyr: 22, uplift: 1, volcanism: 1 }, 48217);
for (let step = 0; step < 12; step++) {
  const cs = sim.buildContacts();
  let both = 0, bcc = 0, maxClose = 0, maxBoth = 0, sumClosing = 0;
  for (const c of cs) {
    const contA = sim.sampleCrust[c.u].continental, contB = sim.sampleCrust[c.v].continental;
    if (contA && contB) { both++; if (c.closing > 0.015) { bcc++; sumClosing += c.closing; if (c.closing > maxBoth) maxBoth = c.closing; } }
    if (c.closing > maxClose) maxClose = c.closing;
  }
  const f = sim.buildForcing(cs);
  let compCount = 0, maxComp = 0;
  for (const [, v] of f) { if (v.compression > 0.01) compCount++; if (v.compression > maxComp) maxComp = v.compression; }
  console.log(`step ${step}: contacts ${cs.length} bothCont ${both} bothConv ${bcc} maxBoth ${maxBoth.toFixed(3)} sumConv ${sumClosing.toFixed(2)} maxClosing ${maxClose.toFixed(3)} | forcing size ${f.size} compressed ${compCount} maxComp ${maxComp.toFixed(2)}`);
  sim.advance(0.7);
}
