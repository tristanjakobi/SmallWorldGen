import type { WorldParams } from './sim/params';
import type { ClimateView, CivilizationView, EcologyView, TectonicsView, ViewMap } from './sim/protocol';
import { BIOMES } from './sim/data/biomes';

const pct = (v: number, digits = 0): string => `${(v * 100).toFixed(digits)}%`;
const fmt = (v: number): string => Math.round(v).toLocaleString('en-US');

export function buildAtlasMarkdown(params: WorldParams, views: ViewMap): string {
  const name = params.identity.name.trim() || 'Unnamed World';
  const t = views[1] as TectonicsView | undefined;
  const c = views[2] as ClimateView | undefined;
  const e = views[3] as EcologyView | undefined;
  const civ = views[4] as CivilizationView | undefined;
  const lines: string[] = [];
  lines.push(`# ${name} — World Atlas`, '');
  lines.push(`> Seed **${params.identity.seed}** · radius **${fmt(params.identity.radiusKm)} km** · mesh **${params.identity.detail}**`, '');

  lines.push('## Tectonics', '');
  lines.push(`- Plates: ${params.tectonics.plates} · continental crust target ${Math.round(params.tectonics.continentalRatio * 100)}% · drift ${params.tectonics.driftSpeed.toFixed(2)}× over ${params.tectonics.eraMyr} Myr`);
  if (t) {
    lines.push(`- Land above datum: ${pct(t.stats.landFraction, 1)} · highest summit ${t.stats.peakKm.toFixed(2)} km · mean crust age ${t.stats.meanCrustAgeMyr.toFixed(1)} Myr`);
  }
  lines.push('');

  lines.push('## Climate & biomes', '');
  lines.push(`- Greenhouse ${params.climate.greenhouseC > 0 ? '+' : ''}${params.climate.greenhouseC.toFixed(1)}°C · axial tilt ${params.climate.axialTiltDeg.toFixed(1)}° · ocean moisture ${params.climate.oceanMoisture.toFixed(2)}× · orographic rain ${params.climate.orographic.toFixed(2)}× · sea level ${params.climate.seaLevelKm > 0 ? '+' : ''}${params.climate.seaLevelKm.toFixed(1)} km`);
  if (c) {
    lines.push(`- Land: ${pct(c.stats.landFraction, 1)} · mean land temperature ${c.stats.meanTempC.toFixed(1)}°C · peak rainfall ${Math.round(c.stats.maxPrecipMm).toLocaleString()} mm · ${c.stats.riverMouths} river mouths · ${c.stats.lakeCells} lake cells`);
    const top = c.stats.biomeShares.filter((b) => b.biome !== 0 && b.biome !== 1 && b.biome !== 2 && b.biome !== 15).slice(0, 6);
    lines.push(`- Dominant biomes: ${top.map((b) => `${BIOMES[b.biome]?.name ?? 'unknown'} ${pct(b.share, 1)}`).join(', ')}`);
  }
  lines.push('');

  lines.push('## Ecology', '');
  lines.push(`- Flora abundance ${params.ecology.floraVigor.toFixed(2)}× · domesticable species ${params.ecology.domestication.toFixed(2)}× · megafauna ${params.ecology.megafauna.toFixed(2)}× · hazards ${params.ecology.hazards.toFixed(2)}×`);
  if (e) {
    lines.push(`- Forest cover ${pct(e.stats.forestCover, 1)} · arable land ${pct(e.stats.arableShare, 1)} · wild country ${pct(e.stats.wildShare, 1)}`, '');
    lines.push('### Flora', '');
    for (const s of e.species.filter((x) => x.kind === 'flora')) lines.push(`- **${s.name}** — ${s.role} · ${s.biomeName}. ${s.note}`);
    lines.push('', '### Fauna', '');
    for (const s of e.species.filter((x) => x.kind === 'fauna')) lines.push(`- **${s.name}** — ${s.role} · ${s.biomeName}. ${s.note}`);
  }
  lines.push('');

  lines.push('## Civilization', '');
  lines.push(`- Ox-day ${params.civilization.oxDayKm} km · castle reach ${params.civilization.castleReachDays.toFixed(1)} ox-days · settlement density ${params.civilization.settlementDensity.toFixed(2)}× · realms ${params.civilization.realms}`);
  if (civ) {
    lines.push(`- ${civ.stats.villages} villages · ${civ.stats.towns} towns (${civ.stats.capitals} capitals) · ${civ.stats.castles} castles · ${fmt(civ.stats.totalSouls)} souls`);
    lines.push(`- Roads ${fmt(civ.stats.roadKm)} km · sea lanes ${fmt(civ.stats.seaLaneKm)} km · mean village gap ${civ.stats.avgVillageGapDays.toFixed(2)} ox-days · mean distance to market ${civ.stats.avgVillageToTownDays.toFixed(2)} ox-days`, '');
    lines.push('### Realms', '');
    for (const r of civ.realms) {
      lines.push(`**${r.fullName}** — capital ${r.capitalName}. ${r.character} (${fmt(r.souls)} souls; ${r.villages} villages, ${r.towns} towns, ${r.castles} castles)`);
      lines.push('');
    }
    lines.push('### Flashpoints', '');
    for (const x of civ.conflicts) {
      const other = x.realmB >= 0 && civ.realms[x.realmB] ? ` / ${civ.realms[x.realmB].fullName}` : '';
      const realm = x.realmA >= 0 && civ.realms[x.realmA] ? `${civ.realms[x.realmA].fullName}${other}` : 'The frontier';
      lines.push(`**${x.title}** — ${realm} · ${x.fact} · severity ${x.severity}/5`);
      lines.push('');
      lines.push(x.narrative);
      lines.push('');
    }
  }
  return lines.join('\n');
}
