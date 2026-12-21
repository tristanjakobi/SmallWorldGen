import type { WorldParams } from './params';
import type { PlateInfo, TectonicsStats } from './stages/tectonics';
import type { ClimateStats } from './stages/climate';
import type { EcologyStats, SpeciesInfo } from './stages/ecology';
import type { CivilizationStats, Conflict, RealmInfo, Settlement } from './stages/civilization';

export type StageId = 1 | 2 | 3 | 4;
export const STAGE_COUNT = 5; // identity + four computed stages
export const LAST_STAGE = 4;

export interface TectonicsView {
  stage: 1;
  elapsedMyr: number;
  elevation: Float32Array;
  plate: Uint16Array;
  continental: Uint8Array;
  boundary: Float32Array;
  age: Float32Array;
  plateInfo: PlateInfo[];
  stats: TectonicsStats;
}

export interface ClimateView {
  stage: 2;
  elevRel: Float32Array;
  temperature: Float32Array;
  precipitation: Float32Array;
  biome: Uint8Array;
  lake: Uint8Array;
  river: Uint8Array;
  flowTo: Int32Array;
  flowAreaKm2: Float32Array;
  stats: ClimateStats;
}

export interface EcologyView {
  stage: 3;
  flora: Float32Array;
  fauna: Float32Array;
  wealth: Float32Array;
  peril: Float32Array;
  forest: Float32Array;
  hazard: Float32Array;
  species: SpeciesInfo[];
  stats: EcologyStats;
}

export interface CivilizationView {
  stage: 4;
  access: Float32Array;
  realmOf: Int16Array;
  grain: Float32Array;
  settlements: Settlement[];
  realms: RealmInfo[];
  conflicts: Conflict[];
  roads: Int32Array;
  seaRoutes: Int32Array;
  stats: CivilizationStats;
}

export type StageView = TectonicsView | ClimateView | EcologyView | CivilizationView;
export type ViewMap = Partial<Record<StageId, StageView>>;

export interface RunRequestMessage {
  type: 'run';
  requestId: number;
  target: StageId;
  params: WorldParams;
}

export interface ResetMessage {
  type: 'reset';
}

export type WorkerRequest = RunRequestMessage | ResetMessage;

export interface ProgressMessage {
  type: 'progress';
  requestId: number;
  stage: StageId;
  label: string;
}

export interface DoneMessage {
  type: 'done';
  requestId: number;
  target: StageId;
  /** First invalidated stage, or null when every requested stage was already cached. */
  dirtyFrom: StageId | null;
  views: ViewMap;
  timings: Partial<Record<StageId, number>>;
}

export interface ErrorMessage {
  type: 'error';
  requestId: number;
  stage: StageId;
  message: string;
}

export type WorkerResponse = ProgressMessage | DoneMessage | ErrorMessage;

export const STAGE_LABELS: Record<StageId, string> = {
  1: 'Tectonics',
  2: 'Climate',
  3: 'Ecology',
  4: 'Civilization',
};
