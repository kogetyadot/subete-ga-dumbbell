import {
  AREAS,
  EXERCISES,
  PRESTIGE_PERKS,
  UPGRADES,
  WEIGHTS,
  WEIGHT_BY_ID,
} from '../data/catalog';
import type {
  AreaId,
  BodyVisualProfile,
  CloneSlotState,
  ComputedRig,
  ExerciseId,
  MuscleStats,
  OfflineReport,
  PrestigePerkId,
  SaveDataV1,
  UpgradeId,
} from '../types/game';

export const SAVE_STORAGE_KEY = 'subete_ga_dumbbell_save_v1';
export const OFFLINE_MIN_SECONDS = 30;
export const OFFLINE_MAX_SECONDS = 12 * 3600; // 12 hours capped

function safeNum(val: number, fallback = 0): number {
  return Number.isFinite(val) ? val : fallback;
}

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export function createInitialSaveData(nowMs = Date.now()): SaveDataV1 {
  return {
    version: 1,
    savedAt: nowMs,
    strength: 12,
    muscleMass: 0,
    muscleParts: {
      arms: 2,
      chest: 2,
      core: 2,
      legs: 2,
    },
    pumpEnergy: 0,
    currentArea: 0,
    maxUnlockedArea: 0,
    currentExercise: 'curl',
    selectedWeightId: 'iron_dumbbell',
    offhandWeightId: null,
    activeCustomRig: null,
    savedCustomRigs: [],
    unlockedWeightIds: ['iron_dumbbell'],
    weightMasteryReps: {},
    weightMasteryLevel: {},
    discoveredRecipes: [],
    upgrades: {
      fiber_density: 0,
      explosive_rebound: 0,
      core_stability: 0,
      recovery_lungs: 0,
      pump_amplifier: 0,
      mastery_insight: 0,
      clone_efficiency: 0,
    },
    abilities: [],
    gravityMode: 1.0,
    cloneSlots: [
      { unlocked: false, assignedWeightId: null },
      { unlocked: false, assignedWeightId: null },
      { unlocked: false, assignedWeightId: null },
      { unlocked: false, assignedWeightId: null },
    ],
    completedChallenges: [],
    challengeProgress: {},
    hyperCores: 0,
    prestigePerks: [],
    records: {
      maxSingleLiftKg: 0,
      totalReps: 0,
      totalPerfectReps: 0,
      totalTonnageKg: 0,
      maxCombo: 0,
      bestFeatherSpeedMs: 0,
      prestigeCount: 0,
      cosmicCleared: false,
      unlockedTitles: [],
    },
    soundMuted: false,
    bgmVolume: 0.45,
    sfxVolume: 0.72,
  };
}

export function computeBodySynergyMult(parts: MuscleStats): number {
  const vals = [
    Math.max(1, safeNum(parts.arms, 1)),
    Math.max(1, safeNum(parts.chest, 1)),
    Math.max(1, safeNum(parts.core, 1)),
    Math.max(1, safeNum(parts.legs, 1)),
  ];
  const minPart = Math.min(...vals);
  const maxPart = Math.max(...vals);
  const avgPart = vals.reduce((a, b) => a + b, 0) / 4;
  // Ratio 1.0 when all 4 body parts are balanced; scales reward up to 1.75x as muscles grow together
  const balanceRatio = minPart / Math.max(1, maxPart);
  const logProgress = Math.min(1, Math.log10(avgPart + 1) / 8);
  const synergy = 1 + 0.35 * balanceRatio + 0.4 * balanceRatio * logProgress;
  return Number(clamp(synergy, 1.0, 1.75).toFixed(4));
}

export function computeBodyVisualProfile(save: SaveDataV1): BodyVisualProfile {
  const parts = save.muscleParts;
  const toBulk = (v: number): number => {
    const safe = Math.max(1, safeNum(v, 1));
    // Smooth logarithmic growth from ~0.12 at starter up to ~2.8 at galactic end-game
    return Number(clamp(Math.log10(safe / 1.4 + 1) * 0.24, 0.08, 3.0).toFixed(4));
  };

  const armsBulk = toBulk(parts.arms);
  const chestBulk = toBulk(parts.chest);
  const coreBulk = toBulk(parts.core);
  const legsBulk = toBulk(parts.legs);

  const area = AREAS[save.currentArea] ?? AREAS[0];
  const nextArea = save.currentArea < 5 ? AREAS[save.currentArea + 1] : null;
  const startReq = save.currentArea === 0 ? 12 : Math.max(12, area.trialStrengthReq);
  const endReq = nextArea
    ? Math.max(startReq * 1.5, nextArea.trialStrengthReq)
    : Math.max(startReq * 10, WEIGHT_BY_ID['spiral_galaxy']?.unlockStrength ?? 2.1e42);

  const logStart = Math.log10(startReq + 10);
  const logEnd = Math.log10(endReq + 10);
  const ratio =
    save.strength > 0
      ? clamp((Math.log10(save.strength + 10) - logStart) / Math.max(0.01, logEnd - logStart), 0, 1)
      : 0;

  const logMin = Math.log10(Math.max(1, area.minHeroMeters));
  const logMax = Math.log10(Math.max(area.minHeroMeters + 0.1, area.maxHeroMeters));
  const heroHeightMeters = Math.pow(10, logMin + (logMax - logMin) * ratio);
  const stageHeightFactor = clamp(0.85 + ratio * 1.15, 0.85, 2.1);
  const synergyMult = computeBodySynergyMult(parts);

  return {
    armsBulk,
    chestBulk,
    coreBulk,
    legsBulk,
    heroHeightMeters: Number.isFinite(heroHeightMeters) ? heroHeightMeters : area.minHeroMeters,
    stageHeightFactor,
    evolutionStage: save.maxUnlockedArea,
    synergyMult,
    goldenAura: save.prestigePerks.includes('golden_physique'),
  };
}

export function computeMasteryGlobalMultiplier(save: SaveDataV1): number {
  const insightLvl = save.upgrades.mastery_insight ?? 0;
  const perLevelBonus = 0.04 * (1 + 0.2 * insightLvl);
  let totalLevels = 0;
  for (const lv of Object.values(save.weightMasteryLevel)) {
    totalLevels += Math.max(0, safeNum(lv, 0));
  }
  return 1 + totalLevels * perLevelBonus;
}

/**
 * Stable permanent progression strength (excludes temporary Limit Break 5x,
 * exercise-only modifiers, offhand toggles, and temporary custom-rig spikes)
 * for permanent weight unlocks and Area Breakthrough Trial eligibility.
 */
export function computeBaseProgressionStrength(save: SaveDataV1): number {
  const baseStrength = Math.max(1, safeNum(save.strength, 12));
  const fiberLvl = save.upgrades.fiber_density ?? 0;
  const fiberMult = Math.pow(1.24, fiberLvl);
  const synergyMult = computeBodySynergyMult(save.muscleParts);
  const masteryMult = computeMasteryGlobalMultiplier(save);
  const hasCosmicSeed = save.prestigePerks.includes('cosmic_seed');
  const prestigeCoreMult = 1 + Math.max(0, save.hyperCores) * 0.45;
  const cosmicSeedMult = hasCosmicSeed ? 2.0 : 1.0;

  const total =
    baseStrength *
    fiberMult *
    synergyMult *
    masteryMult *
    prestigeCoreMult *
    cosmicSeedMult;

  return Number.isFinite(total) ? Math.max(1, total) : baseStrength;
}

export function computeEffectiveStrength(
  save: SaveDataV1,
  exerciseId: ExerciseId = save.currentExercise,
  rig?: ComputedRig,
  limitBreakActive = false
): number {
  const baseStrength = Math.max(1, safeNum(save.strength, 12));
  const exercise = EXERCISES[exerciseId] ?? EXERCISES.curl;
  const fiberLvl = save.upgrades.fiber_density ?? 0;
  const fiberMult = Math.pow(1.24, fiberLvl);

  const synergyMult = computeBodySynergyMult(save.muscleParts);
  const masteryMult = computeMasteryGlobalMultiplier(save);

  const hasDualWield =
    save.abilities.includes('dual_wield') &&
    Boolean(save.offhandWeightId) &&
    !save.activeCustomRig;
  const dualWieldMult = hasDualWield ? 1.6 : 1.0;

  const hasOverload = save.abilities.includes('overload_resonance') && Boolean(rig?.isCustom);
  const overloadMult = hasOverload && rig ? Math.pow(1.38, Math.max(1, rig.items.length - 1)) : 1.0;

  const hasCosmicSeed = save.prestigePerks.includes('cosmic_seed');
  const prestigeCoreMult = 1 + Math.max(0, save.hyperCores) * 0.45;
  const cosmicSeedMult = hasCosmicSeed ? 2.0 : 1.0;

  const limitBreakMult = limitBreakActive ? 5.0 : 1.0;

  const total =
    baseStrength *
    exercise.forceMult *
    fiberMult *
    synergyMult *
    masteryMult *
    dualWieldMult *
    overloadMult *
    prestigeCoreMult *
    cosmicSeedMult *
    limitBreakMult;

  return Number.isFinite(total) ? Math.max(1, total) : baseStrength;
}

export function computeUpgradeCost(id: UpgradeId, currentLevel: number): number {
  const spec = UPGRADES[id];
  if (!spec) return Infinity;
  const lvl = Math.max(0, Math.floor(currentLevel));
  if (lvl >= spec.maxLevel) return Infinity;
  const raw = spec.baseCostMuscle * Math.pow(spec.costGrowth, lvl);
  return Math.max(1, Math.round(raw));
}

export function computeCloneSlotCost(slotIndex: number): {
  strengthReq: number;
  pumpCost: number;
} {
  const table = [
    { strengthReq: 150, pumpCost: 15 },
    { strengthReq: 3200, pumpCost: 42 },
    { strengthReq: 65000, pumpCost: 90 },
    { strengthReq: 4.5e7, pumpCost: 185 },
  ];
  return table[clamp(Math.floor(slotIndex), 0, table.length - 1)];
}

export function isWeightAutomationReady(save: SaveDataV1, weightId: string): boolean {
  if (!save.unlockedWeightIds.includes(weightId)) return false;
  const lvl = save.weightMasteryLevel[weightId] ?? 0;
  const reps = save.weightMasteryReps[weightId] ?? 0;
  if (save.prestigePerks.includes('instant_automators')) {
    return lvl >= 1;
  }
  if (lvl >= 2) return true;
  // Friendly early-game Clone #1 readiness: 8 reps on iron_dumbbell or 10 reps on water_jug_bar
  if (weightId === 'iron_dumbbell' && lvl >= 1 && reps >= 2) return true;
  if (weightId === 'water_jug_bar' && lvl >= 1 && reps >= 3) return true;
  return false;
}

export function computeCloneRates(save: SaveDataV1): CloneSlotState[] {
  const cloneEffLvl = save.upgrades.clone_efficiency ?? 0;
  const effMult = Math.pow(1.28, cloneEffLvl);
  const shadowMult = save.abilities.includes('shadow_clones') ? 1.6 : 1.0;
  const fiberMult = Math.pow(1.16, save.upgrades.fiber_density ?? 0);
  const masteryMult = computeMasteryGlobalMultiplier(save);
  const prestigeMult =
    (1 + Math.max(0, save.hyperCores) * 0.35) *
    (save.prestigePerks.includes('cosmic_seed') ? 1.8 : 1.0);

  return save.cloneSlots.map((slot, slotIndex) => {
    const weight = slot.assignedWeightId ? WEIGHT_BY_ID[slot.assignedWeightId] : undefined;
    if (!slot.unlocked || !weight) {
      return {
        slotIndex,
        unlocked: slot.unlocked,
        assignedWeightId: slot.assignedWeightId,
        phase: 0,
        repsPerSec: 0,
        strPerSec: 0,
      };
    }

    const masteryLvl = save.weightMasteryLevel[weight.id] ?? 0;
    const masteryBonus = 1 + masteryLvl * 0.14;
    const repsPerSec = Number((0.65 * shadowMult * (1 + cloneEffLvl * 0.04)).toFixed(3));
    const baseStrPerRep = 1.4 + weight.massKg * 0.09;
    const strPerRep =
      baseStrPerRep * effMult * fiberMult * masteryMult * masteryBonus * prestigeMult;
    const strPerSec = strPerRep * repsPerSec;

    return {
      slotIndex,
      unlocked: slot.unlocked,
      assignedWeightId: slot.assignedWeightId,
      phase: 0,
      repsPerSec,
      strPerSec: Number.isFinite(strPerSec) ? strPerSec : 0,
    };
  });
}

export function computePrestigeCoresPending(save: SaveDataV1): number {
  const maxKg = Math.max(0, safeNum(save.records.maxSingleLiftKg, 0));
  const curStr = Math.max(0, safeNum(save.strength, 0));
  // Prestige unlocks in current run upon reaching Planetary Orbit (Area 4+), 10T (1e13) strength, or Cosmic clear
  if (save.maxUnlockedArea < 4 && curStr < 1e13 && !save.records.cosmicCleared) {
    return 0;
  }
  const scaleMetric = Math.max(1e10, curStr, maxKg);
  const exp = Math.log10(scaleMetric);
  const baseCores = Math.max(1, Math.floor((exp - 10) / 3.8) + (save.records.cosmicCleared ? 4 : 0));
  return Math.max(1, baseCores);
}

/**
 * Pure offline progress calculator (30s minimum, 12h capped).
 * Enforces NO pure-AFK unlock rule: produces Strength + Muscle Mass only, NEVER Pump Energy or Area unlocks.
 */
export function computeOfflineReport(
  save: SaveDataV1,
  nowMs = Date.now()
): OfflineReport | null {
  const rawElapsed = Math.max(0, (nowMs - safeNum(save.savedAt, nowMs)) / 1000);
  if (rawElapsed < OFFLINE_MIN_SECONDS) return null;

  const cappedSeconds = Math.min(rawElapsed, OFFLINE_MAX_SECONDS);
  const slotRates = computeCloneRates(save);
  const activeRates = slotRates.filter((s) => s.unlocked && s.assignedWeightId && s.strPerSec > 0);
  if (activeRates.length === 0) return null;

  const totalRepsPerSec = activeRates.reduce((acc, s) => acc + s.repsPerSec, 0);
  const totalStrPerSec = activeRates.reduce((acc, s) => acc + s.strPerSec, 0);

  const repsDone = Math.floor(totalRepsPerSec * cappedSeconds);
  const strengthGained = totalStrPerSec * cappedSeconds;
  // Offline muscle gain scales gently (never awarding Pump Energy!)
  const muscleGained = strengthGained * 0.45;

  return {
    elapsedSeconds: rawElapsed,
    cappedSeconds,
    repsDone,
    strengthGained: Number.isFinite(strengthGained) ? strengthGained : 0,
    muscleGained: Number.isFinite(muscleGained) ? muscleGained : 0,
    activeClones: activeRates.length,
  };
}

export function applyPrestigeReset(save: SaveDataV1, nowMs = Date.now()): {
  nextSave: SaveDataV1;
  coresGained: number;
} {
  const coresGained = computePrestigeCoresPending(save);
  const totalCores = save.hyperCores + coresGained;
  const perks: PrestigePerkId[] = [...save.prestigePerks];

  const fresh = createInitialSaveData(nowMs);
  fresh.hyperCores = totalCores;
  fresh.prestigePerks = perks;
  fresh.records = {
    ...fresh.records,
    prestigeCount: save.records.prestigeCount + 1,
    cosmicCleared: false,
    unlockedTitles: [...save.records.unlockedTitles],
    maxSingleLiftKg: save.records.maxSingleLiftKg,
    totalReps: save.records.totalReps,
    totalPerfectReps: save.records.totalPerfectReps,
    totalTonnageKg: save.records.totalTonnageKg,
    maxCombo: save.records.maxCombo,
    bestFeatherSpeedMs: save.records.bestFeatherSpeedMs,
  };
  fresh.soundMuted = save.soundMuted;
  fresh.bgmVolume = save.bgmVolume;
  fresh.sfxVolume = save.sfxVolume;

  if (perks.includes('cosmic_seed')) {
    fresh.strength = 120;
    fresh.muscleMass = 25;
  }
  if (perks.includes('instant_automators')) {
    fresh.cloneSlots[0].unlocked = true;
    fresh.cloneSlots[1].unlocked = true;
  }

  return { nextSave: fresh, coresGained };
}

export function getMasteryReqForNextLevel(weightId: string, currentLevel: number): number {
  const weight = WEIGHT_BY_ID[weightId] ?? WEIGHTS[0];
  return Math.max(3, Math.round(weight.masteryBaseReps * Math.pow(1.45, Math.max(0, currentLevel))));
}

export function getStorageSafe(): Storage | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function sanitizeLoadedSave(raw: unknown, nowMs = Date.now()): SaveDataV1 {
  const base = createInitialSaveData(nowMs);
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<SaveDataV1>;
  if (obj.version !== 1) return base;

  const validArea = (v: unknown): AreaId =>
    typeof v === 'number' && v >= 0 && v <= 5 ? (Math.floor(v) as AreaId) : 0;

  const maxUnlockedArea = validArea(obj.maxUnlockedArea);
  const currentArea = Math.min(maxUnlockedArea, validArea(obj.currentArea)) as AreaId;

  const upgrades = { ...base.upgrades };
  if (obj.upgrades && typeof obj.upgrades === 'object') {
    for (const k of Object.keys(base.upgrades) as UpgradeId[]) {
      const val = (obj.upgrades as Record<string, unknown>)[k];
      if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
        upgrades[k] = Math.min(UPGRADES[k].maxLevel, Math.floor(val));
      }
    }
  }

  const cloneSlots = base.cloneSlots.map((def, idx) => {
    const incoming = Array.isArray(obj.cloneSlots) ? obj.cloneSlots[idx] : undefined;
    if (!incoming || typeof incoming !== 'object') return def;
    return {
      unlocked: Boolean(incoming.unlocked),
      assignedWeightId:
        typeof incoming.assignedWeightId === 'string' && WEIGHT_BY_ID[incoming.assignedWeightId]
          ? incoming.assignedWeightId
          : null,
    };
  });

  const unlockedSet = new Set<string>(['iron_dumbbell']);
  if (Array.isArray(obj.unlockedWeightIds)) {
    for (const id of obj.unlockedWeightIds) {
      if (typeof id === 'string' && WEIGHT_BY_ID[id]) unlockedSet.add(id);
    }
  }

  const selectedWeightId =
    typeof obj.selectedWeightId === 'string' && WEIGHT_BY_ID[obj.selectedWeightId]
      ? obj.selectedWeightId
      : 'iron_dumbbell';

  return {
    ...base,
    savedAt: typeof obj.savedAt === 'number' && Number.isFinite(obj.savedAt) ? obj.savedAt : nowMs,
    strength: Math.max(1, safeNum(obj.strength ?? base.strength, base.strength)),
    muscleMass: Math.max(0, safeNum(obj.muscleMass ?? 0, 0)),
    muscleParts: {
      arms: Math.max(1, safeNum(obj.muscleParts?.arms ?? 2, 2)),
      chest: Math.max(1, safeNum(obj.muscleParts?.chest ?? 2, 2)),
      core: Math.max(1, safeNum(obj.muscleParts?.core ?? 2, 2)),
      legs: Math.max(1, safeNum(obj.muscleParts?.legs ?? 2, 2)),
    },
    pumpEnergy: Math.max(0, safeNum(obj.pumpEnergy ?? 0, 0)),
    currentArea,
    maxUnlockedArea,
    currentExercise:
      typeof obj.currentExercise === 'string' && EXERCISES[obj.currentExercise]
        ? obj.currentExercise
        : base.currentExercise,
    selectedWeightId,
    offhandWeightId:
      typeof obj.offhandWeightId === 'string' && WEIGHT_BY_ID[obj.offhandWeightId]
        ? obj.offhandWeightId
        : null,
    activeCustomRig:
      obj.activeCustomRig && typeof obj.activeCustomRig === 'object' ? obj.activeCustomRig : null,
    savedCustomRigs: Array.isArray(obj.savedCustomRigs) ? obj.savedCustomRigs : [],
    unlockedWeightIds: Array.from(unlockedSet),
    weightMasteryReps:
      obj.weightMasteryReps && typeof obj.weightMasteryReps === 'object'
        ? { ...obj.weightMasteryReps }
        : {},
    weightMasteryLevel:
      obj.weightMasteryLevel && typeof obj.weightMasteryLevel === 'object'
        ? { ...obj.weightMasteryLevel }
        : {},
    discoveredRecipes: Array.isArray(obj.discoveredRecipes) ? [...obj.discoveredRecipes] : [],
    upgrades,
    abilities: Array.isArray(obj.abilities) ? [...obj.abilities] : [],
    gravityMode:
      obj.gravityMode === 0.5 || obj.gravityMode === 1.0 || obj.gravityMode === 2.5
        ? obj.gravityMode
        : 1.0,
    cloneSlots,
    completedChallenges: Array.isArray(obj.completedChallenges) ? [...obj.completedChallenges] : [],
    challengeProgress:
      obj.challengeProgress && typeof obj.challengeProgress === 'object'
        ? { ...obj.challengeProgress }
        : {},
    hyperCores: Math.max(0, Math.floor(safeNum(obj.hyperCores ?? 0, 0))),
    prestigePerks: Array.isArray(obj.prestigePerks)
      ? obj.prestigePerks.filter((p) => PRESTIGE_PERKS.some((spec) => spec.id === p))
      : [],
    records: {
      ...base.records,
      ...(obj.records ?? {}),
    },
    soundMuted: Boolean(obj.soundMuted),
    bgmVolume: clamp(safeNum(obj.bgmVolume ?? base.bgmVolume, base.bgmVolume), 0, 1),
    sfxVolume: clamp(safeNum(obj.sfxVolume ?? base.sfxVolume, base.sfxVolume), 0, 1),
  };
}

export function saveGameToStorage(
  save: SaveDataV1,
  storage: Storage | null = getStorageSafe(),
  nowMs = Date.now()
): SaveDataV1 {
  const stamped: SaveDataV1 = { ...save, savedAt: nowMs };
  if (storage) {
    try {
      storage.setItem(SAVE_STORAGE_KEY, JSON.stringify(stamped));
    } catch {
      // Ignore quota / private-mode storage errors safely
    }
  }
  return stamped;
}

export function loadGameFromStorage(
  storage: Storage | null = getStorageSafe(),
  nowMs = Date.now()
): SaveDataV1 {
  if (!storage) return createInitialSaveData(nowMs);
  try {
    const rawStr = storage.getItem(SAVE_STORAGE_KEY);
    if (!rawStr) return createInitialSaveData(nowMs);
    const parsed = JSON.parse(rawStr);
    return sanitizeLoadedSave(parsed, nowMs);
  } catch {
    return createInitialSaveData(nowMs);
  }
}

export function clearSaveStorage(storage: Storage | null = getStorageSafe()): void {
  if (!storage) return;
  try {
    storage.removeItem(SAVE_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export const TRANSFER_CODE_PREFIX = 'SGD1-';

export type TransferDecodeResult =
  | { ok: true; save: SaveDataV1 }
  | { ok: false; error: string };

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, Math.min(i + chunk, bytes.length));
    bin += String.fromCharCode(...slice);
  }
  const b64 =
    typeof btoa === 'function'
      ? btoa(bin)
      : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/') +
    '==='.slice((b64url.length + 3) % 4);
  if (typeof atob === 'function') {
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }
  return new Uint8Array(Buffer.from(padded, 'base64'));
}

function stripZeroRecord(rec: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(rec)) {
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
      out[k] = v;
    }
  }
  return out;
}

export function encodeTransferCode(save: SaveDataV1): string {
  const clean = sanitizeLoadedSave(save, save.savedAt || Date.now());
  const compact: SaveDataV1 = {
    ...clean,
    weightMasteryReps: stripZeroRecord(clean.weightMasteryReps),
    weightMasteryLevel: stripZeroRecord(clean.weightMasteryLevel),
    challengeProgress: stripZeroRecord(clean.challengeProgress),
  };
  const json = JSON.stringify(compact);
  const bytes = new TextEncoder().encode(json);
  const payload = bytesToBase64Url(bytes);
  const checksum = fnv1aHex(payload);
  return `${TRANSFER_CODE_PREFIX}${checksum}-${payload}`;
}

export function decodeTransferCode(rawCode: string, nowMs = Date.now()): TransferDecodeResult {
  if (typeof rawCode !== 'string') {
    return { ok: false, error: '引き継ぎコードを入力してください。' };
  }
  const normalized = rawCode.replace(/\s+/g, '');
  if (!normalized) {
    return { ok: false, error: '引き継ぎコードが空です。' };
  }
  if (!normalized.startsWith(TRANSFER_CODE_PREFIX)) {
    return { ok: false, error: 'コード形式が正しくありません（SGD1- で始まるコードを入力してください）。' };
  }

  const rest = normalized.slice(TRANSFER_CODE_PREFIX.length);
  const dashIdx = rest.indexOf('-');
  if (dashIdx !== 8) {
    return { ok: false, error: 'コードが破損しているか形式が不正です。' };
  }

  const expectedChecksum = rest.slice(0, 8).toUpperCase();
  const payload = rest.slice(9);
  if (!payload) {
    return { ok: false, error: 'データ本体が空です。' };
  }

  const actualChecksum = fnv1aHex(payload);
  if (actualChecksum !== expectedChecksum) {
    return { ok: false, error: 'チェックサム不一致：コードが途中で欠けているか誤字があります。' };
  }

  try {
    const bytes = base64UrlToBytes(payload);
    const json = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(json) as Partial<SaveDataV1>;
    if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) {
      return { ok: false, error: '未対応のセーブデータ形式です。' };
    }
    const sanitized = sanitizeLoadedSave(parsed, nowMs);
    // Reset savedAt to now so importing a code does not trigger bogus offline progress
    sanitized.savedAt = nowMs;
    return { ok: true, save: sanitized };
  } catch {
    return { ok: false, error: '引き継ぎコードの復元に失敗しました。全文をコピーして貼り付けてください。' };
  }
}

