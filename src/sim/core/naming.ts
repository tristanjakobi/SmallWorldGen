/**
 * Deterministic name generation for realms, settlements, features and species.
 * Each realm uses one of several "cultures" (phoneme sets), so neighbouring
 * countries sound different on the map.
 */
import { BIOME } from '../data/biomes';
import { hash2, makeRng, shuffle, type Rng } from './rng';

export interface Culture {
  key: string;
  realmRoots: string[];
  realmSuffixes: string[];
  placeRoots: string[];
  placePrefixes: string[];
  villageSuffixes: string[];
  townSuffixes: string[];
  castleSuffixes: string[];
  featureSuffixes: string[];
}

export const CULTURES: Culture[] = [
  {
    key: 'aelric',
    realmRoots: ['Ael', 'Bran', 'Cael', 'Dun', 'Eld', 'Fen', 'Gal', 'Har', 'Ith', 'Kel', 'Lor', 'Mor', 'Nor', 'Ost', 'Rav', 'Syl', 'Thal', 'Vey', 'Wyn', 'Yr'],
    realmSuffixes: ['mere', 'moor', 'vale', 'reach', 'mark', 'fell', 'wold', 'gard', 'heim', 'thal'],
    placeRoots: ['Ael', 'Ash', 'Bran', 'Cael', 'Dun', 'Eld', 'Fen', 'Gal', 'Har', 'Kel', 'Lor', 'Mor', 'Nor', 'Ost', 'Rav', 'Syl', 'Thal', 'Vey', 'Wyn', 'Yr'],
    placePrefixes: ['', '', '', '', 'North', 'East', 'West', 'Old', 'New', 'Cold', 'Fair', 'Grey', 'Raven', 'Elm'],
    villageSuffixes: ['ford', 'stead', 'wick', 'holm', 'by', 'thorpe', 'combe', 'ley', 'well', 'croft'],
    townSuffixes: ['burgh', 'caster', 'gate', 'haven', 'market', 'bridge', 'minster', 'ton'],
    castleSuffixes: ['keep', 'watch', 'hold', 'spire', 'guard', 'tower', 'fastness'],
    featureSuffixes: ['Vale', 'Reach', 'Moors', 'Marches', 'Downs', 'Gap'],
  },
  {
    key: 'solarine',
    realmRoots: ['Aur', 'Bel', 'Cor', 'Dor', 'Est', 'Flor', 'Lum', 'Mar', 'Nov', 'Per', 'Ros', 'Sol', 'Tal', 'Ver', 'Vey', 'Zar'],
    realmSuffixes: ['ia', 'ara', 'ena', 'ova', 'onte', 'esse', 'agne', 'orre', 'anza', 'elle'],
    placeRoots: ['Aur', 'Bel', 'Cor', 'Dor', 'Est', 'Flor', 'Lum', 'Mar', 'Nov', 'Per', 'Ros', 'Sol', 'Tal', 'Ver', 'Vey', 'Zar'],
    placePrefixes: ['', '', '', '', 'San', 'Monte', 'Porto', 'Villa', 'Alto', 'Basso', 'Nova', 'Vecchia'],
    villageSuffixes: ['ino', 'ano', 'eto', 'ola', 'ia', 'ezza', 'eto', 'ago'],
    townSuffixes: ['iglia', 'opoli', 'ezzo', 'ento', 'arno', 'essa', 'oro'],
    castleSuffixes: ['forte', 'torre', 'rocca', 'bastia', 'castello'],
    featureSuffixes: ['Coast', 'Hills', 'Plain', 'Strait', 'Sound', 'Cape'],
  },
  {
    key: 'sahri',
    realmRoots: ['Az', 'Bar', 'Dah', 'Esh', 'Far', 'Ghal', 'Ish', 'Kal', 'Mar', 'Naz', 'Qad', 'Rash', 'Sah', 'Tam', 'Uz', 'Zah'],
    realmSuffixes: ['ir', 'ad', 'an', 'ra', 'esh', 'ur', 'im', 'ar', 'iya', 'un'],
    placeRoots: ['Az', 'Bar', 'Dah', 'Esh', 'Far', 'Ghal', 'Ish', 'Kal', 'Mar', 'Naz', 'Qad', 'Rash', 'Sah', 'Tam', 'Uz', 'Zah'],
    placePrefixes: ['', '', '', '', 'Bir', 'Ain', 'Ras', 'Tell', 'Wadi', 'Sidi'],
    villageSuffixes: ['ra', 'un', 'iya', 'ar', 'ah', 'im', 'ad', 'esh'],
    townSuffixes: ['abad', 'kar', 'mar', 'zar', 'qala', 'sir', 'dan'],
    castleSuffixes: ['qal', 'burj', 'hisn', 'ribat', 'kasbah'],
    featureSuffixes: ['Sands', 'Erg', 'Oasis', 'Wadi', 'Straits', 'Coast'],
  },
  {
    key: 'nordmark',
    realmRoots: ['Grim', 'Hald', 'Ivar', 'Jor', 'Kald', 'Lund', 'Morg', 'Njal', 'Orn', 'Ragn', 'Sig', 'Thor', 'Ulf', 'Varg', 'Yr', 'Skald'],
    realmSuffixes: ['vik', 'heim', 'fjord', 'dal', 'stad', 'mark', 'gard', 'holm', 'ness', 'fell'],
    placeRoots: ['Grim', 'Hald', 'Ivar', 'Jor', 'Kald', 'Lund', 'Morg', 'Njal', 'Orn', 'Ragn', 'Sig', 'Thor', 'Ulf', 'Varg', 'Yr', 'Skald'],
    placePrefixes: ['', '', '', '', 'North', 'South', 'West', 'East', 'Old', 'New', 'Cold', 'Storm', 'Wolf', 'Eagle'],
    villageSuffixes: ['by', 'stad', 'rud', 'vik', 'dal', 'heim', 'borg', 'holm', 'set'],
    townSuffixes: ['vall', 'fjord', 'borg', 'hamn', 'mark', 'kirk', 'gard'],
    castleSuffixes: ['borg', 'hold', 'torn', 'skjold', 'varde'],
    featureSuffixes: ['Fjords', 'Fells', 'Sound', 'Reach', 'Moors', 'Strand'],
  },
  {
    key: 'khanate',
    realmRoots: ['Aq', 'Bay', 'Chag', 'Dzh', 'Erd', 'Gok', 'Kha', 'Kum', 'Ming', 'Nog', 'Ort', 'Qur', 'Sar', 'Tem', 'Ulu', 'Yav'],
    realmSuffixes: ['ai', 'lik', 'dan', 'kent', 'orda', 'yurt', 'kum', 'tau', 'su', 'bel'],
    placeRoots: ['Aq', 'Bay', 'Chag', 'Dzh', 'Erd', 'Gok', 'Kha', 'Kum', 'Ming', 'Nog', 'Ort', 'Qur', 'Sar', 'Tem', 'Ulu', 'Yav'],
    placePrefixes: ['', '', '', '', 'Ak', 'Kara', 'Kyzyl', 'Aq', 'Boz', 'Tash'],
    villageSuffixes: ['kent', 'aul', 'su', 'tau', 'bel', 'abad', 'kor', 'chi'],
    townSuffixes: ['orda', 'kala', 'kent', 'bazar', 'sarai', 'tobe', 'kurgan'],
    castleSuffixes: ['korgan', 'kala', 'qala', 'tobe', 'duval'],
    featureSuffixes: ['Steppe', 'Uplands', 'Gates', 'Basin', 'Wastes', 'Ridge'],
  },
  {
    key: 'lune',
    realmRoots: ['Ari', 'Celi', 'Elen', 'Fina', 'Ily', 'Lira', 'Mira', 'Neri', 'Ori', 'Pela', 'Quel', 'Ria', 'Seli', 'Tiri', 'Vali', 'Ysa'],
    realmSuffixes: ['th', 'riel', 'wen', 'las', 'dor', 'mir', 'neth', 'ael', 'ion', 'esse'],
    placeRoots: ['Ari', 'Celi', 'Elen', 'Fina', 'Ily', 'Lira', 'Mira', 'Neri', 'Ori', 'Pela', 'Quel', 'Ria', 'Seli', 'Tiri', 'Vali', 'Ysa'],
    placePrefixes: ['', '', '', '', 'Loch', 'Glen', 'Dun', 'Inver', 'Kil', 'Strath'],
    villageSuffixes: ['ton', 'by', 'field', 'wood', 'mere', 'ly', 'den', 'stead'],
    townSuffixes: ['burgh', 'mouth', 'haven', 'ford', 'ross', 'ness', 'kirk'],
    castleSuffixes: ['craig', 'motte', 'tower', 'baily', 'peel'],
    featureSuffixes: ['Lochs', 'Glen', 'Firth', 'Hills', 'Forest', 'Fen'],
  },
];

const REALM_KINDS = [
  'Kingdom', 'Dominion', 'Principality', 'Commonwealth', 'Reach', 'League', 'Crown', 'Hegemony',
];

function cap(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

export interface RealmIdentity {
  full: string;
  short: string;
  kind: string;
  root: string;
  culture: number;
}

export interface NamedSpecies {
  name: string;
}

export class NameGenerator {
  private readonly used = new Set<string>();
  private readonly realmRngs: Rng[];
  private readonly placeRngs: Rng[];
  private readonly speciesRng: Rng;
  private readonly realmKinds: string[];

  constructor(seed: number) {
    this.realmRngs = CULTURES.map((_, i) => makeRng(hash2(seed, 0x100 + i)));
    this.placeRngs = CULTURES.map((_, i) => makeRng(hash2(seed, 0x200 + i)));
    this.speciesRng = makeRng(hash2(seed, 0x300));
    this.realmKinds = shuffle(makeRng(hash2(seed, 0x0ff)), REALM_KINDS.slice());
  }

  realm(index: number, realmCount: number): RealmIdentity {
    const cultureIndex = index % CULTURES.length;
    const culture = CULTURES[cultureIndex];
    const rng = this.realmRngs[cultureIndex];
    const kind = this.realmKinds[index % this.realmKinds.length];
    for (let tries = 0; tries < 60; tries++) {
      const root = cap(culture.realmRoots[Math.floor(rng() * culture.realmRoots.length)])
        + culture.realmSuffixes[Math.floor(rng() * culture.realmSuffixes.length)];
      if (this.used.has(root.toLowerCase())) continue;
      this.used.add(root.toLowerCase());
      return { full: `${kind} of ${root}`, short: root, kind, root, culture: cultureIndex };
    }
    const root = `${cap(culture.realmRoots[index % culture.realmRoots.length])}${culture.realmSuffixes[(index * 3 + 1) % culture.realmSuffixes.length]}`;
    const uniqueRoot = this.used.has(root.toLowerCase()) ? `${root}${index + 1}` : root;
    this.used.add(uniqueRoot.toLowerCase());
    return { full: `${kind} of ${uniqueRoot}`, short: uniqueRoot, kind, root: uniqueRoot, culture: cultureIndex };
  }

  settlement(cultureIndex: number, kind: 'village' | 'town' | 'capital' | 'castle'): string {
    const c = CULTURES[cultureIndex];
    const rng = this.placeRngs[cultureIndex];
    const suffixes =
      kind === 'village' ? c.villageSuffixes :
      kind === 'castle' ? c.castleSuffixes :
      kind === 'capital' ? [...c.townSuffixes, ...c.castleSuffixes.slice(0, 2)] :
      c.townSuffixes;
    for (let tries = 0; tries < 40; tries++) {
      const prefix = c.placePrefixes[Math.floor(rng() * c.placePrefixes.length)];
      const base = cap(c.placeRoots[Math.floor(rng() * c.placeRoots.length)]);
      const suffix = suffixes[Math.floor(rng() * suffixes.length)].toLowerCase();
      const candidate = `${prefix ? prefix + ' ' : ''}${base}${suffix}`;
      if (this.used.has(candidate.toLowerCase())) continue;
      this.used.add(candidate.toLowerCase());
      return candidate;
    }
    const candidate = `${cap(c.placeRoots[Math.floor(rng() * c.placeRoots.length)])}${kind === 'castle' ? 'Hold' : 'stead'}${Math.floor(rng() * 900 + 100)}`;
    this.used.add(candidate.toLowerCase());
    return candidate;
  }

  feature(cultureIndex: number, kind = 'place'): string {
    const c = CULTURES[cultureIndex];
    const rng = this.placeRngs[cultureIndex];
    const suffix = kind === 'pass' ? 'Pass' : kind === 'river' ? 'Water' : kind === 'strait' ? 'Strait' : c.featureSuffixes[Math.floor(rng() * c.featureSuffixes.length)];
    for (let tries = 0; tries < 40; tries++) {
      const prefix = c.placePrefixes[Math.floor(rng() * c.placePrefixes.length)];
      const base = cap(c.placeRoots[Math.floor(rng() * c.placeRoots.length)]);
      const candidate = `${prefix ? prefix + ' ' : ''}${base} ${suffix}`;
      if (this.used.has(candidate.toLowerCase())) continue;
      this.used.add(candidate.toLowerCase());
      return candidate;
    }
    return `${cap(c.placeRoots[Math.floor(rng() * c.placeRoots.length)])} ${suffix}`;
  }

  /** Names a plant or animal after the ecological role it plays, so the codex reads coherently. */
  species(kind: 'flora' | 'fauna', role: string): string {
    const rng = this.speciesRng;
    const prefixes = kind === 'flora' ? FLORA_PREFIXES : FAUNA_PREFIXES;
    const nouns = kind === 'flora' ? (FLORA_NOUNS[role] ?? ['weed']) : (FAUNA_NOUNS[role] ?? ['beast']);
    for (let tries = 0; tries < 60; tries++) {
      const prefix = prefixes[Math.floor(rng() * prefixes.length)];
      const noun = nouns[Math.floor(rng() * nouns.length)];
      const candidate = `${prefix}${noun}`;
      if (this.used.has(candidate.toLowerCase())) continue;
      this.used.add(candidate.toLowerCase());
      return candidate;
    }
    const prefix = prefix2(rng, prefixes);
    const noun = prefix2(rng, nouns);
    const fallback = `${prefix}${noun}${Math.floor(rng() * 90 + 10)}`;
    this.used.add(fallback.toLowerCase());
    return fallback;
  }
}

function prefix2(rng: Rng, list: string[]): string {
  return list[Math.floor(rng() * list.length) % list.length];
}

const FLORA_PREFIXES = ['Mist', 'Ember', 'Silver', 'Thorn', 'Moon', 'Sun', 'Iron', 'Dusk', 'Dawn', 'Moss', 'Fern', 'Amber', 'Frost', 'Gale', 'Gloam', 'Sable', 'Verdant', 'Cloud', 'Star', 'Honey', 'Bitter', 'Sweet', 'Grey', 'Wild', 'Tall', 'Black', 'White', 'Red', 'Golden', 'Pale', 'Shadow', 'Wind'];
const FAUNA_PREFIXES = ['Silver', 'Dusk', 'Grey', 'Red', 'Marsh', 'Pale', 'Great', 'Storm', 'Ember', 'Frost', 'Moss', 'Cinder', 'Golden', 'Night', 'Bramble', 'Ash', 'Cloud', 'Thorn', 'Crested', 'Hollow', 'Iron', 'Wind', 'Stone', 'River', 'Sand', 'Snow', 'Shadow', 'Ridge', 'Moor', 'Fen'];

const FLORA_NOUNS: Record<string, string[]> = {
  'Staple grain': ['wheat', 'barley', 'spelt', 'rye', 'millet', 'oat'],
  'Hardy grain': ['rye', 'teff', 'oat', 'millet', 'spelt'],
  'Staple grain (wild rice)': ['rice', 'manna', 'teff', 'millet'],
  'Pasture forage': ['grass', 'clover', 'fescue', 'sedge', 'vetch', 'ryegrass'],
  'Fiber': ['flax', 'hemp', 'nettle', 'cotton'],
  'Orchard & oil': ['olive', 'plum', 'apple', 'date', 'walnut', 'almond', 'fig', 'cherry'],
  'Herb & dye': ['sage', 'madder', 'weld', 'thyme', 'mint', 'yarrow', 'saffron', 'valerian'],
  'Timber': ['oak', 'cedar', 'pine', 'teak', 'birch', 'ash', 'cypress', 'ironwood', 'redwood'],
  'Thatch & fiber': ['reed', 'rush', 'sedge', 'palm'],
};

const FAUNA_NOUNS: Record<string, string[]> = {
  'Draught oxen': ['ox', 'auroch', 'bison', 'yak', 'buffalo'],
  'Draught horses': ['horse', 'tarpan', 'pony', 'mustang', 'courser'],
  'Grazer herds': ['antelope', 'gazelle', 'oryx', 'deer', 'muskox', 'saiga'],
  'Pasture flocks': ['sheep', 'goat', 'mouflon', 'lamb'],
  'Game': ['stag', 'hare', 'boar', 'grouse', 'pheasant', 'deer', 'partridge'],
  'Fur & antler': ['marten', 'fox', 'lynx', 'elk', 'moose', 'sable', 'ermine'],
  'Great beasts': ['mammoth', 'behemoth', 'titan', 'mastodon', 'rhino', 'sloth'],
  'Waterfowl & fish': ['heron', 'salmon', 'trout', 'goose', 'crane', 'pike', 'sturgeon'],
  'Migratory herds': ['reindeer', 'caribou', 'gazelle', 'muskox', 'saiga', 'wildebeest'],
  'Highland flocks': ['ibex', 'chamois', 'mouflon', 'goat'],
  'Great eagle': ['eagle', 'condor', 'osprey', 'vulture'],
  'Dune herds': ['camel', 'oryx', 'onager', 'gazelle', 'mule'],
  'Beasts of prey': ['lion', 'panther', 'leopard', 'hyena', 'jackal', 'wolf', 'bear'],
  'Ice herds': ['muskox', 'reindeer', 'mammoth', 'caribou'],
  'Bright plumes': ['macaw', 'peacock', 'parrot', 'hornbill', 'toucan', 'quetzal', 'lyrebird'],
};

// --- Species roles & notes -------------------------------------------------------------

export const FLORA_ROLES: Record<number, string[]> = {
  [BIOME.GRASSLAND]: ['Staple grain', 'Pasture forage', 'Fiber'],
  [BIOME.SAVANNA]: ['Staple grain', 'Pasture forage'],
  [BIOME.STEPPE]: ['Hardy grain', 'Pasture forage'],
  [BIOME.MEDITERRANEAN]: ['Orchard & oil', 'Herb & dye', 'Timber'],
  [BIOME.TEMPERATE_FOREST]: ['Timber', 'Herb & dye', 'Orchard & oil'],
  [BIOME.TAIGA]: ['Timber', 'Herb & dye'],
  [BIOME.RAINFOREST]: ['Timber', 'Herb & dye', 'Orchard & oil'],
  [BIOME.WETLAND]: ['Staple grain (wild rice)', 'Herb & dye', 'Thatch & fiber'],
  [BIOME.TUNDRA]: ['Herb & dye', 'Pasture forage'],
  [BIOME.ALPINE]: ['Herb & dye', 'Pasture forage'],
  [BIOME.DESERT]: ['Herb & dye', 'Orchard & oil'],
  [BIOME.ICE_CAP]: ['Herb & dye'],
};

export const FAUNA_ROLES: Record<number, string[]> = {
  [BIOME.GRASSLAND]: ['Draught oxen', 'Grazer herds', 'Game'],
  [BIOME.SAVANNA]: ['Grazer herds', 'Game', 'Great beasts'],
  [BIOME.STEPPE]: ['Draught horses', 'Grazer herds', 'Game'],
  [BIOME.MEDITERRANEAN]: ['Draught oxen', 'Game', 'Pasture flocks'],
  [BIOME.TEMPERATE_FOREST]: ['Game', 'Pasture flocks', 'Great beasts'],
  [BIOME.TAIGA]: ['Game', 'Fur & antler', 'Great beasts'],
  [BIOME.RAINFOREST]: ['Game', 'Great beasts', 'Bright plumes'],
  [BIOME.WETLAND]: ['Waterfowl & fish', 'Game'],
  [BIOME.TUNDRA]: ['Migratory herds', 'Fur & antler'],
  [BIOME.ALPINE]: ['Highland flocks', 'Great eagle'],
  [BIOME.DESERT]: ['Dune herds', 'Game', 'Beasts of prey'],
  [BIOME.ICE_CAP]: ['Ice herds'],
};

export const FLORA_NOTES: Record<string, string> = {
  'Staple grain': 'Fat seed-heads that store for two winters; the backbone of every granary.',
  'Hardy grain': 'Grows in poor, thirsty soil and ripens fast after rain.',
  'Staple grain (wild rice)': 'Grows in shallow standing water; harvested from punts in autumn.',
  'Pasture forage': 'Sweet, quick regrowth that carries oxen, sheep and horses through summer.',
  'Fiber': 'Strong stalks twisted into rope, linen and thatch.',
  'Orchard & oil': 'Groves that yield oil, wine or fruit — slow to plant, rich to own.',
  'Herb & dye': 'Bitter leaves and bright roots for healers, dyers and poisoners.',
  'Timber': 'Tall, workable trunks; the difference between a hamlet and a hall.',
  'Thatch & fiber': 'Soft reeds for roofing, baskets and winter bedding.',
};

export const FAUNA_NOTES: Record<string, string> = {
  'Draught oxen': 'Patient, powerful and bred for the yoke. One ox-day is the measure of a kingdom.',
  'Draught horses': 'Faster than oxen on open grass, but need oats and open pasture.',
  'Grazer herds': 'Milk, wool, leather and meat on the hoof; wealth that walks itself to market.',
  'Pasture flocks': 'Sheep and goats that turn steep, scrubby hillsides into cloth and cheese.',
  'Game': 'Deer, fowl and hare that feed frontier hamlets when fields fail.',
  'Fur & antler': 'Winter pelts, bone and sinew; luxuries in the south, survival in the north.',
  'Great beasts': 'Enormous, slow-breeding and dangerous when cornered. Heroes are measured against them.',
  'Waterfowl & fish': 'Shoals and flocks that make marsh and river mouths as valuable as farmland.',
  'Migratory herds': 'Vast summer swarms that vanish over the ice each autumn.',
  'Highland flocks': 'Sure-footed beasts that graze slopes no plow can reach.',
  'Grear eagle': 'Nests on crags and takes lambs, hares and the occasional shepherd.',
  'Great eagle': 'Nests on crags and takes lambs, hares and the occasional shepherd.',
  'Dune herds': 'Long-legged beasts that cross dry country on stored fat.',
  'Beasts of prey': 'Lions, great cats and carrion birds that follow the herds — and the unwary.',
  'Ice herds': 'Shaggy migrants that scrape lichen from bare rock at the world’s edge.',
  'Bright plumes': 'Feathers and skins worth a fortune in far-off courts.',
};
