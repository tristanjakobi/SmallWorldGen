import { buildTopology } from './src/sim/core/topology';
import { runTectonics } from './src/sim/stages/tectonics';
import { runClimate } from './src/sim/stages/climate';
import { runEcology } from './src/sim/stages/ecology';
import { runCivilization } from './src/sim/stages/civilization';
import { hashString } from './src/sim/core/rng';
import { BIOMES } from './src/sim/data/biomes';
const topo = buildTopology(6);
for (const seed of [48217, 1, 777, 99991, 12345]) {
  const t0=performance.now();
  const tect = runTectonics(topo, { plates: 9, continentalRatio: 0.38, driftSpeed: 1, eraMyr: 22, uplift: 1, volcanism: 1 }, seed);
  const clim = runClimate(topo, 1400, tect.elevation, { greenhouseC: 0, axialTiltDeg: 23.5, oceanMoisture: 1, orographic: 1, seaLevelKm: 0 });
  const eco = runEcology(topo, clim, { floraVigor: 1, domestication: 1, megafauna: 0.8, hazards: 0.7 }, hashString('names', hashString('aurelia', seed)));
  const civ = runCivilization(topo, 1400, 'Aurelia', seed, clim, eco, { oxDayKm: 26, castleReachDays: 1, settlementDensity: 1, realms: 3 });
  const shares = clim.stats.biomeShares.filter(s=>s.biome>2 && s.biome!==15).slice(0,8).map(s=>`${BIOMES[s.biome].short} ${(s.share/clim.stats.landFraction*100).toFixed(0)}%`).join(', ');
  console.log(`seed ${seed} ${(performance.now()-t0).toFixed(0)}ms | peak ${tect.stats.peakKm.toFixed(2)} land ${(clim.stats.landFraction*100).toFixed(1)}% meanT ${clim.stats.meanTempC.toFixed(1)} Pmean ${clim.stats.meanPrecipMm.toFixed(0)} rivers ${clim.stats.riverCells} | arable ${(eco.stats.arableShare*100).toFixed(0)}% forest ${(eco.stats.forestCover*100).toFixed(0)}% wild ${(eco.stats.wildShare*100).toFixed(0)}% | villages ${civ.stats.villages} towns ${civ.stats.towns} castles ${civ.stats.castles} conflicts ${civ.conflicts.length}`);
  console.log('   ', shares);
}
