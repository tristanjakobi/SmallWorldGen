export interface CivilizationParams {
  oxDayKm: number;
  castleReachDays: number;
  settlementDensity: number;
  realms: number;
}

export type SettlementKind = 'village' | 'town' | 'capital' | 'castle';

export interface Settlement {
  id: number;
  name: string;
  kind: SettlementKind;
  cell: number;
  realm: number;
  people: number;
  /** Short note for the atlas inspector, e.g. "River crossing · market town". */
  note: string;
}

export interface RealmInfo {
  id: number;
  fullName: string;
  shortName: string;
  kind: string;
  culture: number;
  color: [number, number, number];
  capitalCell: number;
  capitalName: string;
  villages: number;
  towns: number;
  castles: number;
  souls: number;
  grainPerSoul: number;
  hazard: number;
  character: string;
}

export type ConflictKind = 'grain' | 'chokepoint' | 'raid' | 'wild' | 'river' | 'port';

export interface Conflict {
  id: number;
  kind: ConflictKind;
  title: string;
  severity: number; // 1..5
  realmA: number;
  /** -1 when the other party is no realm (wilderness, harbour masters, landless riders). */
  realmB: number;
  cell: number;
  place: string;
  narrative: string;
  fact: string;
}

export interface CivilizationStats {
  villages: number;
  towns: number;
  capitals: number;
  castles: number;
  realms: number;
  roadKm: number;
  seaLaneKm: number;
  avgVillageGapDays: number;
  maxVillageGapDays: number;
  avgVillageToTownDays: number;
  totalSouls: number;
}

export interface CivilizationResult {
  /** Ox-days overland to the nearest market town; 9.99 means "very remote / overseas". */
  access: Float32Array;
  realmOf: Int16Array;
  grain: Float32Array;
  food: Float32Array;
  settlements: Settlement[];
  realms: RealmInfo[];
  conflicts: Conflict[];
  /** Route edge pairs [a, b, a, b, ...] — cell indices. */
  roads: Int32Array;
  seaRoutes: Int32Array;
  stats: CivilizationStats;
}
