export type ExerciseId = 'curl' | 'press' | 'deadlift' | 'squat';

export type MusclePart = 'arms' | 'chest' | 'core' | 'legs';

export type AreaId = 0 | 1 | 2 | 3 | 4 | 5;

export type PhysicsTrait =
  | 'balanced'
  | 'liquid_slosh'
  | 'elastic_whip'
  | 'offset_com'
  | 'rattling_cans'
  | 'suspension_bounce'
  | 'high_inertia'
  | 'spinning_gyro'
  | 'shifting_cargo'
  | 'pendulum_hook'
  | 'wave_roll'
  | 'top_heavy'
  | 'hydro_surge'
  | 'magma_pulse'
  | 'multi_chain'
  | 'crustal_snap'
  | 'tidal_drag'
  | 'ring_precession'
  | 'solar_flare'
  | 'ultra_dense'
  | 'galactic_vortex';

export type CombineMode = 'stack' | 'link' | 'pack';

export type GravityMode = 0.5 | 1.0 | 2.5;

export type AbilityId =
  | 'dual_wield'
  | 'muscle_chain'
  | 'shadow_clones'
  | 'gravity_control'
  | 'overload_resonance'
  | 'cosmic_limit_break';

export type UpgradeId =
  | 'fiber_density'
  | 'explosive_rebound'
  | 'core_stability'
  | 'recovery_lungs'
  | 'pump_amplifier'
  | 'mastery_insight'
  | 'clone_efficiency';

export type PrestigePerkId =
  | 'cosmic_seed'
  | 'instant_automators'
  | 'golden_physique'
  | 'hyper_rebound';

export interface ExerciseSpec {
  id: ExerciseId;
  name: string;
  shortName: string;
  targetPart: MusclePart;
  keyHint: string;
  /** Multiplier on max liftable load (e.g. deadlift = 1.35) */
  forceMult: number;
  /** Multiplier on elastic dip rebound */
  reboundMult: number;
  /** Multiplier on balance stability (higher = steadier) */
  stabilityMult: number;
  /** Base speed of lift */
  cadenceMult: number;
  /** Muscle hypertrophy multiplier for target part */
  muscleMult: number;
  description: string;
}

export interface AreaSpec {
  id: AreaId;
  name: string;
  subtitle: string;
  /** Reference hero height in real meters at start of this area */
  minHeroMeters: number;
  maxHeroMeters: number;
  /** Strength needed to attempt the Era Breakthrough Trial */
  trialStrengthReq: number;
  /** Pump Energy needed to unlock the Era Breakthrough Trial */
  trialPumpCost: number;
  /** Weight ID lifted during the Era Breakthrough Boss Trial */
  trialWeightId: string;
  /** Required clean reps during the trial */
  trialTargetReps: number;
  /** Time limit in seconds for the trial */
  trialTimeLimit: number;
  skyTop: string;
  skyBottom: string;
  fogColor: string;
  accentColor: string;
  bgmTrack: 'gym' | 'cosmic';
}

export interface WeightSpec {
  id: string;
  name: string;
  subtitle: string;
  areaId: AreaId;
  /** Physical mass in kilograms (10 up to 3e42) */
  massKg: number;
  /** Relative size in normalized Three.js stage units (0.55..1.65) */
  visualScale: number;
  /** Height of Center of Mass (0.2 = low & stable, 1.8 = tall & tippy) */
  comHeight: number;
  /** Horizontal asymmetry offset (-0.35..0.35) */
  comOffset: number;
  /** Moment of inertia factor (0.5 = nimble, 2.6 = sluggish heavy torque) */
  inertia: number;
  /** Structural bend/flexibility (0 = rigid, 1 = dramatic whip) */
  flexibility: number;
  trait: PhysicsTrait;
  traitName: string;
  traitHint: string;
  /** Minimum strength to purchase/claim or 0 if starter */
  unlockStrength: number;
  /** Base reps required per mastery level */
  masteryBaseReps: number;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  /** True if can act as carrier vessel in Container Pack combiner mode */
  canContain: boolean;
  flavor: string;
}

export interface ComboRecipeSpec {
  id: string;
  name: string;
  mode: CombineMode;
  requiredIds: string[];
  bonusDescription: string;
  globalMultBonus: number;
}

export interface CustomRigConfig {
  id: string;
  name: string;
  mode: CombineMode;
  itemIds: string[];
  recipeId?: string;
}

export interface ComputedRig {
  id: string;
  name: string;
  isCustom: boolean;
  mode?: CombineMode;
  items: WeightSpec[];
  totalMassKg: number;
  effectiveComHeight: number;
  effectiveComOffset: number;
  effectiveInertia: number;
  effectiveFlexibility: number;
  primaryTrait: PhysicsTrait;
  bonusTraits: PhysicsTrait[];
  balanceBonusMult: number;
  muscleBonusMult: number;
  masteryBonusMult: number;
  recipeId?: string;
  recipeName?: string;
  areaId: AreaId;
  visualScale: number;
}

export interface UpgradeSpec {
  id: UpgradeId;
  name: string;
  shortDesc: string;
  baseCostMuscle: number;
  costGrowth: number;
  maxLevel: number;
  effectPerLevel: string;
}

export interface AbilitySpec {
  id: AbilityId;
  name: string;
  areaReq: AreaId;
  pumpCost: number;
  strengthReq: number;
  shortDesc: string;
  detail: string;
}

export interface ChallengeSpec {
  id: string;
  name: string;
  areaReq: AreaId;
  description: string;
  rewardPump: number;
  rewardTitle: string;
  targetCount: number;
  kind:
    | 'perfect_streak'
    | 'rebound_reps'
    | 'slosh_clean'
    | 'custom_rig_reps'
    | 'high_gravity_reps'
    | 'chaos_rig_reps'
    | 'feather_juggle'
    | 'cosmic_lockouts';
}

export interface PrestigePerkSpec {
  id: PrestigePerkId;
  name: string;
  costCores: number;
  shortDesc: string;
}

export interface CloneSlotState {
  slotIndex: number;
  unlocked: boolean;
  assignedWeightId: string | null;
  phase: number; // 0..1 animation phase for 3D clone
  repsPerSec: number;
  strPerSec: number;
}

export interface MuscleStats {
  arms: number;
  chest: number;
  core: number;
  legs: number;
}

export interface BodyVisualProfile {
  /** Normalized muscularity per part (0..1 for base morphs, >1 for superhuman bulk) */
  armsBulk: number;
  chestBulk: number;
  coreBulk: number;
  legsBulk: number;
  /** Physical hero height in real meters (1.7m -> 1e12m) */
  heroHeightMeters: number;
  /** Normalized visual stage height multiplier within current area (0.85..2.1) */
  stageHeightFactor: number;
  /** Evolution tier 0..5 */
  evolutionStage: number;
  /** Balanced physique synergy multiplier (1.0..1.75) */
  synergyMult: number;
  /** Golden prestige skin unlocked */
  goldenAura: boolean;
}

export interface PhysicsLiftState {
  height: number; // 0 (rack/bottom) .. 1 (peak lockout), can hit 1.18 on featherweight
  velocity: number;
  tiltAngle: number; // radians
  angularVel: number;
  failAngle: number; // radians threshold
  barFlex: number; // -1..1 elastic bend
  sloshPhase: number;
  sloshOffset: number; // -1..1 shifting interior CoM
  pendulumAngle: number; // radians
  pulsePhase: number; // 0..1
  pulseActive: boolean;
  loadRatio: number; // effectiveMass / effectiveStrength
  reboundCharge: number; // 0..1 stored elastic/kipping momentum
  lockoutWindow: number; // 0..1 proximity to sweet peak lockout
  fatigue: number; // 0..1
  tremor: number; // 0..1
  pumpGauge: number; // 0..1
  feverTimer: number; // seconds left
  limitBreakTimer: number; // seconds left
  limitBreakCooldown: number; // seconds left
  isHolding: boolean;
  isDropping: boolean;
  dropTimer: number;
  formScore: number; // 0..1 current rep quality
  comboCount: number;
  featherweightMode: boolean;
  gravityMode: GravityMode;
  effectiveGravity: number;
  hasPeaked: boolean;
  repStartTime: number;
}

export interface ActiveTrialState {
  areaTarget: AreaId;
  weightId: string;
  repsDone: number;
  targetReps: number;
  timeRemaining: number;
  timeLimit: number;
  previousRigId: string;
  previousCustomRig: CustomRigConfig | null;
}

export interface OfflineReport {
  elapsedSeconds: number;
  cappedSeconds: number;
  repsDone: number;
  strengthGained: number;
  muscleGained: number;
  activeClones: number;
}

export interface GameRecords {
  maxSingleLiftKg: number;
  totalReps: number;
  totalPerfectReps: number;
  totalTonnageKg: number;
  maxCombo: number;
  bestFeatherSpeedMs: number;
  prestigeCount: number;
  cosmicCleared: boolean;
  unlockedTitles: string[];
}

export interface SaveDataV1 {
  version: 1;
  savedAt: number;
  strength: number;
  muscleMass: number;
  muscleParts: MuscleStats;
  pumpEnergy: number;
  currentArea: AreaId;
  maxUnlockedArea: AreaId;
  currentExercise: ExerciseId;
  selectedWeightId: string;
  offhandWeightId: string | null;
  activeCustomRig: CustomRigConfig | null;
  savedCustomRigs: CustomRigConfig[];
  unlockedWeightIds: string[];
  weightMasteryReps: Record<string, number>;
  weightMasteryLevel: Record<string, number>;
  discoveredRecipes: string[];
  upgrades: Record<UpgradeId, number>;
  abilities: AbilityId[];
  gravityMode: GravityMode;
  cloneSlots: { unlocked: boolean; assignedWeightId: string | null }[];
  completedChallenges: string[];
  challengeProgress: Record<string, number>;
  hyperCores: number;
  prestigePerks: PrestigePerkId[];
  records: GameRecords;
  soundMuted: boolean;
  bgmVolume: number;
  sfxVolume: number;
}

export type RepQuality = 'normal' | 'good' | 'perfect' | 'feather' | 'chaos';

export type GameEvent =
  | {
      type: 'rep_complete';
      quality: RepQuality;
      strengthGain: number;
      muscleGain: number;
      pumpGain: number;
      part: MusclePart;
      combo: number;
      isCritical: boolean;
      droppedCan: boolean;
      massKg: number;
    }
  | { type: 'momentum_bounce'; power: number }
  | { type: 'drop_crash'; intensity: number }
  | { type: 'fever_start' }
  | { type: 'limit_break_start' }
  | { type: 'mastery_up'; weightId: string; weightName: string; level: number }
  | { type: 'weight_unlocked'; weightId: string; weightName: string; massKg: number }
  | { type: 'recipe_discovered'; recipeId: string; name: string }
  | { type: 'area_unlocked'; areaId: AreaId; areaName: string }
  | { type: 'trial_started'; areaId: AreaId; areaName: string; weightName: string }
  | { type: 'trial_success'; areaId: AreaId; areaName: string }
  | { type: 'trial_failed'; reason: string }
  | { type: 'ability_unlocked'; abilityId: AbilityId; name: string }
  | { type: 'challenge_completed'; challengeId: string; name: string; rewardPump: number }
  | { type: 'upgrade_bought'; upgradeId: UpgradeId; level: number }
  | { type: 'cosmic_victory'; maxLiftKg: number; totalReps: number }
  | { type: 'prestige_complete'; coresGained: number; totalCores: number }
  | { type: 'auto_rep'; cloneIndex: number; weightId: string; strengthGain: number };

export interface ControlInputState {
  liftHeld: boolean;
  steerAxis: number; // -1 (left) .. +1 (right)
  pulseTap: boolean; // one-shot lockout tap / release trigger
}
