import type { TectonicsParams } from './stages/tectonics';
import type { ClimateParams } from './stages/climate';
import type { EcologyParams } from './stages/ecology';
import type { CivilizationParams } from './stages/civilization';
import type { DetailLevel } from './core/topology';

export interface IdentityParams {
  name: string;
  seed: number;
  radiusKm: number;
  detail: DetailLevel;
}

export interface WorldParams {
  identity: IdentityParams;
  tectonics: TectonicsParams;
  climate: ClimateParams;
  ecology: EcologyParams;
  civilization: CivilizationParams;
}

export const DEFAULT_PARAMS: WorldParams = {
  identity: { name: '', seed: 48217, radiusKm: 1400, detail: 'high' },
  tectonics: { plates: 9, continentalRatio: 0.38, driftSpeed: 1.0, eraMyr: 22, uplift: 1.0, volcanism: 1.0 },
  climate: { greenhouseC: 0, axialTiltDeg: 23.5, oceanMoisture: 1.0, orographic: 1.0, seaLevelKm: 0 },
  ecology: { floraVigor: 1.0, domestication: 1.0, megafauna: 0.8, hazards: 0.7 },
  civilization: { oxDayKm: 26, castleReachDays: 1.0, settlementDensity: 1.0, realms: 3 },
};

export function cloneParams(p: WorldParams): WorldParams {
  return JSON.parse(JSON.stringify(p)) as WorldParams;
}
