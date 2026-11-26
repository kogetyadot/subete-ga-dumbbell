import {
  ABILITIES,
  AREAS,
  CHALLENGES,
  EXERCISES,
  PRESTIGE_PERKS,
  UPGRADES,
  WEIGHTS,
  WEIGHT_BY_ID,
} from '../data/catalog';
import type {
  AbilityId,
  ActiveTrialState,
  AreaId,
  BodyVisualProfile,
  CloneSlotState,
  ComputedRig,
  ControlInputState,
  CustomRigConfig,
  ExerciseId,
  GameEvent,
  GravityMode,
  MusclePart,
  OfflineReport,
  PhysicsLiftState,
  PrestigePerkId,
  SaveDataV1,
  UpgradeId,
} from '../types/game';
import type { IGameStore } from '../types/interfaces';
import {
  buildComputedRigFromCustom,
  buildComputedRigFromWeight,
  matchComboRecipe,
} from './combiner';
import {
  createInitialPhysicsState,
  stepLiftPhysics,
  type PhysicsRepCompletion,
} from './physics';
import {
  applyPrestigeReset,
  clearSaveStorage,
  computeBaseProgressionStrength,
  computeBodySynergyMult,
  computeBodyVisualProfile,
  computeCloneRates,
  computeCloneSlotCost,
  computeEffectiveStrength,
  computeMasteryGlobalMultiplier,
  computeOfflineReport,
  computePrestigeCoresPending,
  computeUpgradeCost,
  createInitialSaveData,
  decodeTransferCode,
  encodeTransferCode,
  getMasteryReqForNextLevel,
  getStorageSafe,
  isWeightAutomationReady,
  loadGameFromStorage,
  saveGameToStorage,
} from './progression';

export interface GameDebugApi {
  jumpToArea: (areaId: AreaId) => void;
  grantResources: (opts: { strength?: number; muscleMass?: number; pumpEnergy?: number }) => void;
  simulateOfflineSeconds: (seconds: number) => OfflineReport | null;
  forceCompleteRep: (opts?: { quality?: 'normal' | 'good' | 'perfect'; usedRebound?: boolean }) => void;
  getSnapshot: () => {
    save: SaveDataV1;
    physics: PhysicsLiftState;
    activeRig: ComputedRig;
    effectiveStrength: number;
    activeTrial: ActiveTrialState | null;
  };
}

export class GameStore implements IGameStore {
  private save: SaveDataV1;
  private physics: PhysicsLiftState;
  private input: ControlInputState = { liftHeld: false, steerAxis: 0, pulseTap: false };
  private activeRig: ComputedRig;
  private activeTrial: ActiveTrialState | null = null;
  private offlineReport: OfflineReport | null = null;

  private eventListeners = new Set<(ev: GameEvent) => void>();
  private stateListeners = new Set<() => void>();

  private elapsedTime = 0;
  private autosaveTimer = 0;
  private cloneAccumulators = [0, 0, 0, 0];
  private clonePhases = [0, 0.25, 0.5, 0.75];
  private storage: Storage | null;
  private nowProvider: () => number;
  private repReboundLatched = false;
  private trialSavedGravityMode: GravityMode | null = null;

  constructor(options?: { storage?: Storage | null; now?: () => number; skipStorage?: boolean }) {
    this.nowProvider = options?.now ?? (() => Date.now());
    this.storage = options?.skipStorage ? null : (options?.storage ?? getStorageSafe());
    const now = this.nowProvider();
    this.save = options?.skipStorage
      ? createInitialSaveData(now)
      : loadGameFromStorage(this.storage, now);
    this.physics = createInitialPhysicsState();
    this.activeRig = this.computeCurrentRig();

    // Check offline progress from savedAt
    const report = computeOfflineReport(this.save, now);
    if (report) {
      this.applyOfflineReport(report);
      this.offlineReport = report;
    }

    this.unlockEligibleWeights();
  }

  private applyOfflineReport(report: OfflineReport): void {
    const slotRates = computeCloneRates(this.save);
    let offlineTonnage = 0;
    let activeWeightMassSum = 0;
    let activeWeightCount = 0;
    for (const slot of slotRates) {
      if (!slot.unlocked || !slot.assignedWeightId || slot.repsPerSec <= 0) continue;
      const w = WEIGHT_BY_ID[slot.assignedWeightId];
      if (w) {
        offlineTonnage += Math.floor(slot.repsPerSec * report.cappedSeconds) * w.massKg;
        activeWeightMassSum += w.massKg;
        activeWeightCount += 1;
      }
    }
    if (offlineTonnage === 0 && report.repsDone > 0 && activeWeightCount > 0) {
      offlineTonnage = (activeWeightMassSum / activeWeightCount) * report.repsDone;
    }

    this.save.strength += report.strengthGained;
    this.save.muscleMass += report.muscleGained;
    const partShare = report.muscleGained * 0.25;
    this.save.muscleParts.arms += partShare;
    this.save.muscleParts.chest += partShare;
    this.save.muscleParts.core += partShare;
    this.save.muscleParts.legs += partShare;
    this.save.records.totalReps += report.repsDone;
    this.save.records.totalTonnageKg += offlineTonnage;
    this.save.savedAt = this.nowProvider();
    // NO Pump Energy, NO Area Unlocks, NO Trials cleared by offline AFK!
  }

  private resetLiftTransientState(): void {
    this.physics.height = 0;
    this.physics.velocity = 0;
    this.physics.tiltAngle = 0;
    this.physics.angularVel = 0;
    this.physics.barFlex = 0;
    this.physics.sloshPhase = 0;
    this.physics.sloshOffset = 0;
    this.physics.pendulumAngle = 0;
    this.physics.reboundCharge = 0;
    this.physics.lockoutWindow = 0;
    this.physics.isDropping = false;
    this.physics.dropTimer = 0;
    this.physics.hasPeaked = false;
    this.physics.formScore = 1;
    this.physics.tremor = 0;
    this.physics.fatigue = Math.min(this.physics.fatigue, 0.25);
    this.physics.repStartTime = this.elapsedTime;
    this.repReboundLatched = false;
  }

  private computeCurrentRig(): ComputedRig {
    if (this.save.activeCustomRig) {
      return buildComputedRigFromCustom(this.save.activeCustomRig, WEIGHT_BY_ID);
    }
    const w = WEIGHT_BY_ID[this.save.selectedWeightId] ?? WEIGHTS[0];
    return buildComputedRigFromWeight(w);
  }

  private emitEvent(ev: GameEvent): void {
    for (const cb of this.eventListeners) {
      cb(ev);
    }
  }

  private notifyStateChange(): void {
    for (const cb of this.stateListeners) {
      cb();
    }
  }

  getSave(): SaveDataV1 {
    return this.save;
  }

  getPhysics(): PhysicsLiftState {
    return this.physics;
  }

  getActiveRig(): ComputedRig {
    return this.activeRig;
  }

  getBodyProfile(): BodyVisualProfile {
    return computeBodyVisualProfile(this.save);
  }

  getCloneSlots(): CloneSlotState[] {
    const base = computeCloneRates(this.save);
    return base.map((slot, idx) => ({
      ...slot,
      phase: this.clonePhases[idx] ?? 0,
    }));
  }

  getActiveTrial(): ActiveTrialState | null {
    return this.activeTrial ? { ...this.activeTrial } : null;
  }

  getEffectiveStrength(): number {
    return computeEffectiveStrength(
      this.save,
      this.save.currentExercise,
      this.activeRig,
      this.physics.limitBreakTimer > 0
    );
  }

  getOfflineReport(): OfflineReport | null {
    return this.offlineReport ? { ...this.offlineReport } : null;
  }

  dismissOfflineReport(): void {
    if (!this.offlineReport) return;
    this.offlineReport = null;
    this.notifyStateChange();
  }

  onEvent(cb: (ev: GameEvent) => void): () => void {
    this.eventListeners.add(cb);
    return () => {
      this.eventListeners.delete(cb);
    };
  }

  onStateChange(cb: () => void): () => void {
    this.stateListeners.add(cb);
    return () => {
      this.stateListeners.delete(cb);
    };
  }

  setInput(partial: Partial<ControlInputState>): void {
    this.input = {
      ...this.input,
      ...partial,
    };
  }

  triggerLockoutTap(): void {
    this.input.pulseTap = true;
  }

  private getProgressionStrength(): number {
    return Math.max(this.save.strength, computeBaseProgressionStrength(this.save));
  }

  private unlockEligibleWeights(): void {
    const gateStr = this.getProgressionStrength();
    for (const w of WEIGHTS) {
      if (w.areaId > this.save.maxUnlockedArea) continue;
      if (this.save.unlockedWeightIds.includes(w.id)) continue;
      if (gateStr >= w.unlockStrength) {
        this.save.unlockedWeightIds.push(w.id);
        this.emitEvent({
          type: 'weight_unlocked',
          weightId: w.id,
          weightName: w.name,
          massKg: w.massKg,
        });
      }
    }
  }

  private hasTrait(trait: ComputedRig['primaryTrait']): boolean {
    return this.activeRig.primaryTrait === trait || this.activeRig.bonusTraits.includes(trait);
  }

  private handleRepCompletion(comp: PhysicsRepCompletion): void {
    const rig = this.activeRig;
    const exercise = EXERCISES[this.save.currentExercise] ?? EXERCISES.curl;

    const massFactor = rig.totalMassKg;
    const loadRatioBonus = 1 + Math.min(1.8, Math.max(0, this.physics.loadRatio - 0.65) * 0.75);
    const qualityMult =
      comp.quality === 'perfect'
        ? 1.75
        : comp.quality === 'chaos'
          ? 1.6
          : comp.quality === 'good'
            ? 1.28
            : comp.quality === 'feather'
              ? 0.9
              : 1.0;

    const feverMult =
      this.physics.feverTimer > 0 ? 1.55 + 0.18 * (this.save.upgrades.pump_amplifier ?? 0) : 1.0;
    const comboMult = 1 + Math.min(1.25, this.physics.comboCount * 0.045);
    const activeGrav = this.activeTrial ? 1.0 : this.save.gravityMode;
    const gravityMuscleMult =
      activeGrav === 2.5 ? 3.0 : activeGrav === 0.5 ? 0.75 : 1.0;
    const gravityStrMult = activeGrav === 2.5 ? 1.5 : 1.0;

    // Special PhysicsTrait reward multipliers
    const solarMult = this.hasTrait('solar_flare') ? 3.0 : 1.0;
    const gyroSyncMult =
      this.hasTrait('spinning_gyro') && comp.usedPulseSync ? 1.6 : 1.0;
    const topHeavyMult = this.hasTrait('top_heavy') ? 1.45 : 1.0;
    const hydroCoreMult = this.hasTrait('hydro_surge') ? 2.0 : 1.0;
    const vortexMult = this.hasTrait('galactic_vortex') ? 1.65 : 1.0;
    const overloadMult =
      this.save.abilities.includes('overload_resonance') && rig.isCustom
        ? Math.pow(1.28, Math.max(1, rig.items.length - 1))
        : 1.0;

    const dualWieldBonus =
      this.save.abilities.includes('dual_wield') &&
      Boolean(this.save.offhandWeightId) &&
      !rig.isCustom
        ? 1.6
        : 1.0;

    const fiberGainScale = 1 + 0.08 * (this.save.upgrades.fiber_density ?? 0);
    const synergyMult = computeBodySynergyMult(this.save.muscleParts);
    const masteryGlobalMult = computeMasteryGlobalMultiplier(this.save);
    const prestigeMult =
      (1 + this.save.hyperCores * 0.45) *
      (this.save.prestigePerks.includes('cosmic_seed') ? 2.0 : 1.0);

    const strengthGain = Math.max(
      2.0,
      (2.2 + massFactor * 0.25) *
        loadRatioBonus *
        qualityMult *
        feverMult *
        comboMult *
        gravityStrMult *
        rig.balanceBonusMult *
        solarMult *
        gyroSyncMult *
        topHeavyMult *
        vortexMult *
        overloadMult *
        dualWieldBonus *
        fiberGainScale *
        synergyMult *
        masteryGlobalMult *
        prestigeMult
    );

    const muscleGain = Math.max(
      1.5,
      (1.8 + massFactor * 0.22) *
        exercise.muscleMult *
        qualityMult *
        feverMult *
        gravityMuscleMult *
        rig.muscleBonusMult *
        gyroSyncMult *
        topHeavyMult *
        overloadMult *
        dualWieldBonus *
        synergyMult *
        prestigeMult
    );

    const basePump =
      comp.quality === 'perfect'
        ? 6
        : comp.quality === 'chaos'
          ? 5
          : comp.quality === 'good'
            ? 3.5
            : comp.quality === 'feather'
              ? 2
              : 2.5;
    const goldenPumpMult = this.save.prestigePerks.includes('golden_physique') ? 2.5 : 1.0;
    const canPumpMult = comp.droppedCan ? 1.4 : 1.0;
    const areaPumpScale = 1 + rig.areaId * 0.72;
    const overloadPumpMult =
      this.save.abilities.includes('overload_resonance') && rig.isCustom
        ? 1 + 0.25 * (rig.items.length - 1)
        : 1.0;
    const pumpGain = Number(
      (
        basePump *
        areaPumpScale *
        (1 + 0.1 * (this.save.upgrades.pump_amplifier ?? 0)) *
        goldenPumpMult *
        canPumpMult *
        overloadPumpMult
      ).toFixed(2)
    );

    this.save.strength += strengthGain;
    this.save.muscleMass += muscleGain;
    this.save.pumpEnergy += pumpGain;

    // Distribute muscle growth to target part (and chain to all parts if muscle_chain active!)
    const part: MusclePart = exercise.targetPart;
    const hasChain = this.save.abilities.includes('muscle_chain') && comp.isCritical;
    if (hasChain) {
      for (const p of ['arms', 'chest', 'core', 'legs'] as MusclePart[]) {
        const mult = p === part ? 1.0 : 0.65;
        const hydroBonus = p === 'core' ? hydroCoreMult : 1.0;
        this.save.muscleParts[p] += muscleGain * mult * hydroBonus;
      }
    } else {
      const targetMult = part === 'core' ? hydroCoreMult : 1.0;
      this.save.muscleParts[part] += muscleGain * targetMult;
      if (hydroCoreMult > 1 && part !== 'core') {
        this.save.muscleParts.core += muscleGain * 0.6;
      }
    }

    // Records update
    this.save.records.totalReps += 1;
    if (comp.isCritical || comp.quality === 'perfect') {
      this.save.records.totalPerfectReps += 1;
    }
    this.save.records.totalTonnageKg += rig.totalMassKg;
    if (rig.totalMassKg > this.save.records.maxSingleLiftKg) {
      this.save.records.maxSingleLiftKg = rig.totalMassKg;
    }
    if (this.physics.comboCount > this.save.records.maxCombo) {
      this.save.records.maxCombo = this.physics.comboCount;
    }
    if (
      comp.featherSpeedMs > 0 &&
      (this.save.records.bestFeatherSpeedMs === 0 ||
        comp.featherSpeedMs < this.save.records.bestFeatherSpeedMs)
    ) {
      this.save.records.bestFeatherSpeedMs = comp.featherSpeedMs;
    }

    // Mastery progression for items in active rig
    const masteryGainUnits = Math.max(1, Math.round(rig.masteryBonusMult * (comp.isCritical ? 1.5 : 1)));
    for (const item of rig.items) {
      const curReps = (this.save.weightMasteryReps[item.id] ?? 0) + masteryGainUnits;
      this.save.weightMasteryReps[item.id] = curReps;
      const curLvl = this.save.weightMasteryLevel[item.id] ?? 0;
      const req = getMasteryReqForNextLevel(item.id, curLvl);
      if (curReps >= req) {
        this.save.weightMasteryReps[item.id] = curReps - req;
        const nextLvl = curLvl + 1;
        this.save.weightMasteryLevel[item.id] = nextLvl;
        this.emitEvent({
          type: 'mastery_up',
          weightId: item.id,
          weightName: item.name,
          level: nextLvl,
        });
      }
    }

    // Emit rep event
    this.emitEvent({
      type: 'rep_complete',
      quality: comp.quality,
      strengthGain,
      muscleGain,
      pumpGain,
      part,
      combo: this.physics.comboCount,
      isCritical: comp.isCritical,
      droppedCan: comp.droppedCan,
      massKg: rig.totalMassKg,
    });

    // Check challenges
    this.evaluateChallengesOnRep(comp, rig);

    // Unlock new weights if threshold reached
    this.unlockEligibleWeights();

    // Check Cosmic Victory (first time lifting Spiral Galaxy!)
    const containsGalaxy =
      rig.id === 'spiral_galaxy' || rig.items.some((item) => item.id === 'spiral_galaxy');
    if (containsGalaxy && !this.save.records.cosmicCleared) {
      this.save.records.cosmicCleared = true;
      this.emitEvent({
        type: 'cosmic_victory',
        maxLiftKg: this.save.records.maxSingleLiftKg,
        totalReps: this.save.records.totalReps,
      });
    }

    // Handle active Era Breakthrough Trial progress
    if (this.activeTrial) {
      if (comp.quality !== 'normal' || comp.formScore >= 0.45) {
        this.activeTrial.repsDone += 1;
        if (this.activeTrial.repsDone >= this.activeTrial.targetReps) {
          this.completeActiveTrialSuccess();
        }
      }
    }
  }

  private evaluateChallengesOnRep(comp: PhysicsRepCompletion, rig: ComputedRig): void {
    const streak = comp.quality === 'perfect' ? (this.save.challengeProgress['ch_perfect_3'] ?? 0) + 1 : 0;

    for (const ch of CHALLENGES) {
      if (this.save.completedChallenges.includes(ch.id)) continue;
      if (this.save.maxUnlockedArea < ch.areaReq) continue;

      let nextVal = this.save.challengeProgress[ch.id] ?? 0;
      switch (ch.kind) {
        case 'perfect_streak':
          nextVal = streak;
          break;
        case 'rebound_reps':
          if (comp.usedRebound) nextVal += 1;
          break;
        case 'slosh_clean':
          if (comp.cleanSlosh) nextVal += 1;
          break;
        case 'custom_rig_reps':
          if (rig.isCustom) nextVal += 1;
          break;
        case 'feather_juggle':
          if (this.physics.featherweightMode) nextVal += 1;
          break;
        case 'chaos_rig_reps':
          if (rig.isCustom && rig.mode === 'link' && Math.abs(rig.effectiveComOffset) >= 0.12) {
            nextVal += 1;
          }
          break;
        case 'high_gravity_reps':
          if (this.save.gravityMode === 2.5) nextVal += 1;
          break;
        case 'cosmic_lockouts':
          if (rig.areaId === 5 && (comp.quality === 'perfect' || comp.isCritical)) nextVal += 1;
          break;
      }

      this.save.challengeProgress[ch.id] = nextVal;
      if (nextVal >= ch.targetCount) {
        this.save.completedChallenges.push(ch.id);
        this.save.pumpEnergy += ch.rewardPump;
        if (!this.save.records.unlockedTitles.includes(ch.rewardTitle)) {
          this.save.records.unlockedTitles.push(ch.rewardTitle);
        }
        this.emitEvent({
          type: 'challenge_completed',
          challengeId: ch.id,
          name: ch.name,
          rewardPump: ch.rewardPump,
        });
      }
    }
  }

  private completeActiveTrialSuccess(): void {
    if (!this.activeTrial) return;
    const targetArea = this.activeTrial.areaTarget;
    const areaSpec = AREAS[targetArea];
    const prevRigId = this.activeTrial.previousRigId;
    const prevCustom = this.activeTrial.previousCustomRig;

    if (targetArea > this.save.maxUnlockedArea) {
      this.save.maxUnlockedArea = targetArea;
    }
    this.save.currentArea = targetArea;
    if (!this.save.unlockedWeightIds.includes(this.activeTrial.weightId)) {
      this.save.unlockedWeightIds.push(this.activeTrial.weightId);
    }

    if (this.trialSavedGravityMode !== null) {
      this.save.gravityMode = this.trialSavedGravityMode;
      this.physics.gravityMode = this.trialSavedGravityMode;
      this.trialSavedGravityMode = null;
    }

    this.activeTrial = null;
    // Restore or switch to newly unlocked area's starter weight
    const areaWeights = WEIGHTS.filter((w) => w.areaId === targetArea);
    if (areaWeights.length > 0) {
      if (!this.save.unlockedWeightIds.includes(areaWeights[0].id)) {
        this.save.unlockedWeightIds.push(areaWeights[0].id);
      }
      this.save.selectedWeightId = areaWeights[0].id;
      this.save.activeCustomRig = null;
    } else {
      this.save.selectedWeightId = prevRigId;
      this.save.activeCustomRig = prevCustom;
    }

    this.activeRig = this.computeCurrentRig();
    this.unlockEligibleWeights();
    this.resetLiftTransientState();

    this.emitEvent({
      type: 'area_unlocked',
      areaId: targetArea,
      areaName: areaSpec.name,
    });
    this.emitEvent({
      type: 'trial_success',
      areaId: targetArea,
      areaName: areaSpec.name,
    });
  }

  private stepShadowClones(dt: number): void {
    const rates = computeCloneRates(this.save);
    let gainedAny = false;

    for (let i = 0; i < rates.length; i++) {
      const slot = rates[i];
      if (!slot.unlocked || !slot.assignedWeightId || slot.repsPerSec <= 0) continue;

      this.clonePhases[i] = (this.clonePhases[i] + dt * slot.repsPerSec) % 1;
      this.cloneAccumulators[i] += dt * slot.repsPerSec;

      if (this.cloneAccumulators[i] >= 1) {
        const wholeReps = Math.floor(this.cloneAccumulators[i]);
        this.cloneAccumulators[i] -= wholeReps;
        const strPerRep = slot.strPerSec / slot.repsPerSec;
        const strGain = strPerRep * wholeReps;
        const muscleGain = strGain * 0.45;

        this.save.strength += strGain;
        this.save.muscleMass += muscleGain;
        const share = muscleGain * 0.25;
        this.save.muscleParts.arms += share;
        this.save.muscleParts.chest += share;
        this.save.muscleParts.core += share;
        this.save.muscleParts.legs += share;
        this.save.records.totalReps += wholeReps;
        const w = WEIGHT_BY_ID[slot.assignedWeightId];
        if (w) {
          this.save.records.totalTonnageKg += w.massKg * wholeReps;
        }
        gainedAny = true;

        // Note: NO Pump Energy and NO Area Trial unlocks from clones!
        this.emitEvent({
          type: 'auto_rep',
          cloneIndex: i,
          weightId: slot.assignedWeightId,
          strengthGain: strGain,
        });
      }
    }

    if (gainedAny) {
      this.unlockEligibleWeights();
    }
  }

  step(rawDt: number): void {
    const dt = Math.max(0, Math.min(0.05, Number.isFinite(rawDt) ? rawDt : 0.016));
    if (dt <= 0) return;

    this.elapsedTime += dt;

    const exercise = EXERCISES[this.save.currentExercise] ?? EXERCISES.curl;
    const effectiveStrength = this.getEffectiveStrength();
    const hasHyperRebound = this.save.prestigePerks.includes('hyper_rebound');
    const stepGravity: GravityMode = this.activeTrial ? 1.0 : this.save.gravityMode;

    const stepResult = stepLiftPhysics({
      state: this.physics,
      input: this.input,
      rig: this.activeRig,
      exercise,
      effectiveStrength,
      gravityMode: stepGravity,
      upgrades: this.save.upgrades,
      hasHyperRebound,
      dt,
      elapsedTime: this.elapsedTime,
      reboundLatched: this.repReboundLatched,
    });

    this.physics = stepResult.state;
    this.repReboundLatched = stepResult.reboundLatched;
    // Clear one-shot pulseTap after consuming it
    this.input.pulseTap = false;

    if (stepResult.momentumBouncePower !== null) {
      this.emitEvent({
        type: 'momentum_bounce',
        power: stepResult.momentumBouncePower,
      });
    }
    if (stepResult.dropCrashIntensity !== null) {
      this.emitEvent({
        type: 'drop_crash',
        intensity: stepResult.dropCrashIntensity,
      });
    }
    if (stepResult.feverStarted) {
      this.emitEvent({ type: 'fever_start' });
    }
    if (stepResult.repCompleted) {
      this.handleRepCompletion(stepResult.repCompleted);
    }

    // Active trial countdown
    if (this.activeTrial) {
      this.activeTrial.timeRemaining -= dt;
      if (this.activeTrial.timeRemaining <= 0) {
        this.failActiveTrial('制限時間切れ！筋力・反動バウンスを鍛えて再挑戦しよう。');
      }
    }

    // Shadow clones tick (generates Strength + Muscle Mass only, NEVER Pump/Area)
    const prevReps = this.save.records.totalReps;
    this.stepShadowClones(dt);

    // Periodic autosave every 5s
    this.autosaveTimer += dt;
    if (this.autosaveTimer >= 5) {
      this.autosaveTimer = 0;
      this.saveNow();
    }

    if (stepResult.repCompleted || this.save.records.totalReps !== prevReps) {
      this.notifyStateChange();
    }
  }

  private failActiveTrial(reason: string): void {
    if (!this.activeTrial) return;
    const prevRigId = this.activeTrial.previousRigId;
    const prevCustom = this.activeTrial.previousCustomRig;
    const trialAreaSpec = AREAS[this.activeTrial.areaTarget];
    if (trialAreaSpec) {
      // 100% refund of trialPumpCost on failure or cancel (consumed only on victory!)
      this.save.pumpEnergy += trialAreaSpec.trialPumpCost;
    }
    if (this.trialSavedGravityMode !== null) {
      this.save.gravityMode = this.trialSavedGravityMode;
      this.physics.gravityMode = this.trialSavedGravityMode;
      this.trialSavedGravityMode = null;
    }
    this.activeTrial = null;
    this.save.selectedWeightId = prevRigId;
    this.save.activeCustomRig = prevCustom;
    this.activeRig = this.computeCurrentRig();
    this.resetLiftTransientState();
    this.emitEvent({ type: 'trial_failed', reason });
  }

  selectExercise(id: ExerciseId): void {
    if (!EXERCISES[id]) return;
    this.save.currentExercise = id;
    this.notifyStateChange();
  }

  selectArea(areaId: AreaId): boolean {
    if (areaId > this.save.maxUnlockedArea || this.activeTrial) return false;
    this.save.currentArea = areaId;
    this.notifyStateChange();
    return true;
  }

  selectWeight(weightId: string): boolean {
    if (this.activeTrial) return false;
    const w = WEIGHT_BY_ID[weightId];
    if (!w) return false;
    this.unlockEligibleWeights();
    if (!this.save.unlockedWeightIds.includes(weightId)) return false;

    this.save.selectedWeightId = weightId;
    this.save.activeCustomRig = null;
    if (this.save.offhandWeightId === weightId) {
      this.save.offhandWeightId = null;
    }
    this.activeRig = this.computeCurrentRig();
    this.resetLiftTransientState();
    this.notifyStateChange();
    return true;
  }

  setOffhandWeight(weightId: string | null): boolean {
    if (this.activeTrial) return false;
    if (weightId === null) {
      this.save.offhandWeightId = null;
      this.resetLiftTransientState();
      this.notifyStateChange();
      return true;
    }
    if (!this.save.abilities.includes('dual_wield')) return false;
    if (!this.save.unlockedWeightIds.includes(weightId)) return false;
    if (weightId === this.save.selectedWeightId) return false;
    this.save.offhandWeightId = weightId;
    this.save.activeCustomRig = null;
    this.activeRig = this.computeCurrentRig();
    this.resetLiftTransientState();
    this.notifyStateChange();
    return true;
  }

  private discoverRecipeIfMatched(config: CustomRigConfig): CustomRigConfig {
    const recipe = matchComboRecipe(config.mode, config.itemIds);
    if (!recipe) return config;
    const nextConfig: CustomRigConfig = { ...config, recipeId: recipe.id };
    if (!this.save.discoveredRecipes.includes(recipe.id)) {
      this.save.discoveredRecipes.push(recipe.id);
      this.emitEvent({
        type: 'recipe_discovered',
        recipeId: recipe.id,
        name: recipe.name,
      });
    }
    return nextConfig;
  }

  equipCustomRig(config: CustomRigConfig): boolean {
    if (this.activeTrial) return false;
    if (!config.itemIds || config.itemIds.length < 2) return false;
    const allUnlocked = config.itemIds.every((id) => this.save.unlockedWeightIds.includes(id));
    if (!allUnlocked) return false;

    const enriched = this.discoverRecipeIfMatched(config);
    this.save.activeCustomRig = enriched;
    this.save.offhandWeightId = null;
    this.activeRig = buildComputedRigFromCustom(enriched, WEIGHT_BY_ID);
    this.resetLiftTransientState();
    this.notifyStateChange();
    return true;
  }

  saveCustomRig(config: CustomRigConfig): boolean {
    if (!config.itemIds || config.itemIds.length < 2) return false;
    const enriched = this.discoverRecipeIfMatched(config);
    const idx = this.save.savedCustomRigs.findIndex((r) => r.id === enriched.id);
    if (idx >= 0) {
      this.save.savedCustomRigs[idx] = enriched;
    } else {
      this.save.savedCustomRigs.push(enriched);
    }
    this.notifyStateChange();
    return true;
  }

  deleteCustomRig(id: string): void {
    if (this.activeTrial) return;
    this.save.savedCustomRigs = this.save.savedCustomRigs.filter((r) => r.id !== id);
    if (this.save.activeCustomRig?.id === id) {
      this.save.activeCustomRig = null;
      this.activeRig = this.computeCurrentRig();
      this.resetLiftTransientState();
    }
    this.notifyStateChange();
  }

  getUpgradeCost(id: UpgradeId): number {
    return computeUpgradeCost(id, this.save.upgrades[id] ?? 0);
  }

  buyUpgrade(id: UpgradeId): boolean {
    const spec = UPGRADES[id];
    if (!spec) return false;
    const curLvl = this.save.upgrades[id] ?? 0;
    if (curLvl >= spec.maxLevel) return false;

    const cost = this.getUpgradeCost(id);
    if (this.save.muscleMass < cost) return false;

    this.save.muscleMass -= cost;
    const nextLvl = curLvl + 1;
    this.save.upgrades[id] = nextLvl;
    this.unlockEligibleWeights();
    this.emitEvent({ type: 'upgrade_bought', upgradeId: id, level: nextLvl });
    this.notifyStateChange();
    return true;
  }

  unlockAbility(id: AbilityId): boolean {
    if (this.save.abilities.includes(id)) return false;
    const spec = ABILITIES.find((a) => a.id === id);
    if (!spec) return false;
    if (this.save.maxUnlockedArea < spec.areaReq) return false;
    if (this.getProgressionStrength() < spec.strengthReq) {
      return false;
    }
    if (this.save.pumpEnergy < spec.pumpCost) return false;

    this.save.pumpEnergy -= spec.pumpCost;
    this.save.abilities.push(id);
    this.emitEvent({ type: 'ability_unlocked', abilityId: id, name: spec.name });
    this.notifyStateChange();
    return true;
  }

  setGravityMode(mode: GravityMode): boolean {
    if (this.activeTrial) return false;
    if (mode !== 1.0 && !this.save.abilities.includes('gravity_control')) {
      return false;
    }
    this.save.gravityMode = mode;
    this.physics.gravityMode = mode;
    this.notifyStateChange();
    return true;
  }

  activateLimitBreak(): boolean {
    if (!this.save.abilities.includes('cosmic_limit_break')) return false;
    if (this.physics.limitBreakTimer > 0 || this.physics.limitBreakCooldown > 0) return false;
    this.physics.limitBreakTimer = 10;
    this.physics.limitBreakCooldown = 30;
    this.physics.fatigue = 0;
    this.emitEvent({ type: 'limit_break_start' });
    this.notifyStateChange();
    return true;
  }

  getCloneSlotCost(slotIndex: number): { strengthReq: number; pumpCost: number } {
    return computeCloneSlotCost(slotIndex);
  }

  unlockCloneSlot(slotIndex: number): boolean {
    const slot = this.save.cloneSlots[slotIndex];
    if (!slot || slot.unlocked) return false;
    if (slotIndex >= 2 && !this.save.abilities.includes('shadow_clones')) return false;

    const cost = this.getCloneSlotCost(slotIndex);
    if (this.getProgressionStrength() < cost.strengthReq) {
      return false;
    }
    if (this.save.pumpEnergy < cost.pumpCost) return false;

    this.save.pumpEnergy -= cost.pumpCost;
    slot.unlocked = true;
    this.notifyStateChange();
    return true;
  }

  isWeightAutomationReady(weightId: string): boolean {
    return isWeightAutomationReady(this.save, weightId);
  }

  assignCloneWeight(slotIndex: number, weightId: string | null): boolean {
    const slot = this.save.cloneSlots[slotIndex];
    if (!slot || !slot.unlocked) return false;
    if (weightId === null) {
      slot.assignedWeightId = null;
      this.notifyStateChange();
      return true;
    }
    if (!this.isWeightAutomationReady(weightId)) return false;
    slot.assignedWeightId = weightId;
    this.notifyStateChange();
    return true;
  }

  canUnlockAreaTrial(targetArea: AreaId): { ok: boolean; reason?: string } {
    if (this.activeTrial) return { ok: false, reason: '突破試練が進行中です' };
    if (targetArea <= this.save.maxUnlockedArea) {
      return { ok: false, reason: 'このエリアは既に解放済みです' };
    }
    if (targetArea !== this.save.maxUnlockedArea + 1) {
      return { ok: false, reason: '前のエリアを先に突破してください' };
    }
    const spec = AREAS[targetArea];
    if (!spec) return { ok: false, reason: '無効なエリアです' };

    if (this.getProgressionStrength() < spec.trialStrengthReq) {
      return { ok: false, reason: '実効筋力が不足しています' };
    }
    if (this.save.pumpEnergy < spec.trialPumpCost) {
      return { ok: false, reason: 'パンプエナジーが不足しています（手動リフトで獲得）' };
    }
    return { ok: true };
  }

  startAreaTrial(targetArea: AreaId): boolean {
    const check = this.canUnlockAreaTrial(targetArea);
    if (!check.ok) return false;
    const spec = AREAS[targetArea];
    const trialWeight = WEIGHT_BY_ID[spec.trialWeightId];
    if (!trialWeight) return false;

    this.save.pumpEnergy -= spec.trialPumpCost;
    this.trialSavedGravityMode = this.save.gravityMode;
    this.save.gravityMode = 1.0;

    this.activeTrial = {
      areaTarget: targetArea,
      weightId: spec.trialWeightId,
      repsDone: 0,
      targetReps: spec.trialTargetReps,
      timeRemaining: spec.trialTimeLimit,
      timeLimit: spec.trialTimeLimit,
      previousRigId: this.save.selectedWeightId,
      previousCustomRig: this.save.activeCustomRig,
    };

    this.activeRig = buildComputedRigFromWeight(trialWeight);
    this.resetLiftTransientState();
    this.physics.gravityMode = 1.0;
    this.physics.effectiveGravity = 1.0;

    this.emitEvent({
      type: 'trial_started',
      areaId: targetArea,
      areaName: spec.name,
      weightName: trialWeight.name,
    });
    this.notifyStateChange();
    return true;
  }

  cancelAreaTrial(): void {
    if (!this.activeTrial) return;
    this.failActiveTrial('突破試練を中断しました');
    this.notifyStateChange();
  }

  canPrestige(): boolean {
    return this.getPendingCores() > 0;
  }

  getPendingCores(): number {
    return computePrestigeCoresPending(this.save);
  }

  executePrestige(): number {
    const pending = this.getPendingCores();
    if (pending <= 0) return 0;

    const { nextSave, coresGained } = applyPrestigeReset(this.save, this.nowProvider());
    this.save = nextSave;
    this.activeTrial = null;
    this.trialSavedGravityMode = null;
    this.repReboundLatched = false;
    this.physics = createInitialPhysicsState();
    this.activeRig = this.computeCurrentRig();
    this.cloneAccumulators = [0, 0, 0, 0];
    this.unlockEligibleWeights();
    this.saveNow();

    this.emitEvent({
      type: 'prestige_complete',
      coresGained,
      totalCores: this.save.hyperCores,
    });
    this.notifyStateChange();
    return coresGained;
  }

  buyPrestigePerk(id: PrestigePerkId): boolean {
    if (this.save.prestigePerks.includes(id)) return false;
    const spec = PRESTIGE_PERKS.find((p) => p.id === id);
    if (!spec) return false;
    if (this.save.hyperCores < spec.costCores) return false;

    this.save.hyperCores -= spec.costCores;
    this.save.prestigePerks.push(id);
    if (id === 'instant_automators') {
      this.save.cloneSlots[0].unlocked = true;
      this.save.cloneSlots[1].unlocked = true;
    }
    this.notifyStateChange();
    return true;
  }

  setSoundSettings(partial: { soundMuted?: boolean; bgmVolume?: number; sfxVolume?: number }): void {
    if (typeof partial.soundMuted === 'boolean') {
      this.save.soundMuted = partial.soundMuted;
    }
    if (typeof partial.bgmVolume === 'number' && Number.isFinite(partial.bgmVolume)) {
      this.save.bgmVolume = Math.max(0, Math.min(1, partial.bgmVolume));
    }
    if (typeof partial.sfxVolume === 'number' && Number.isFinite(partial.sfxVolume)) {
      this.save.sfxVolume = Math.max(0, Math.min(1, partial.sfxVolume));
    }
    this.notifyStateChange();
  }

  saveNow(): void {
    if (this.trialSavedGravityMode !== null) {
      const toWrite: SaveDataV1 = { ...this.save, gravityMode: this.trialSavedGravityMode };
      const stamped = saveGameToStorage(toWrite, this.storage, this.nowProvider());
      this.save.savedAt = stamped.savedAt;
    } else {
      this.save = saveGameToStorage(this.save, this.storage, this.nowProvider());
    }
  }

  resetAllData(): void {
    clearSaveStorage(this.storage);
    this.save = createInitialSaveData(this.nowProvider());
    this.physics = createInitialPhysicsState();
    this.activeTrial = null;
    this.trialSavedGravityMode = null;
    this.repReboundLatched = false;
    this.offlineReport = null;
    this.activeRig = this.computeCurrentRig();
    this.cloneAccumulators = [0, 0, 0, 0];
    this.notifyStateChange();
  }

  exportTransferCode(): string {
    this.saveNow();
    const snapshot: SaveDataV1 =
      this.trialSavedGravityMode !== null
        ? { ...this.save, gravityMode: this.trialSavedGravityMode }
        : this.save;
    return encodeTransferCode(snapshot);
  }

  previewTransferCode(code: string): { ok: true; save: SaveDataV1 } | { ok: false; error: string } {
    return decodeTransferCode(code, this.nowProvider());
  }

  importTransferCode(code: string): { ok: true; save: SaveDataV1 } | { ok: false; error: string } {
    const res = decodeTransferCode(code, this.nowProvider());
    if (!res.ok) return res;

    this.save = res.save;
    this.activeTrial = null;
    this.trialSavedGravityMode = null;
    this.offlineReport = null;
    this.cloneAccumulators = [0, 0, 0, 0];
    this.activeRig = this.computeCurrentRig();
    this.resetLiftTransientState();
    this.saveNow();
    this.notifyStateChange();
    return { ok: true, save: this.save };
  }

  getDebugApi(): GameDebugApi {
    return {
      jumpToArea: (areaId: AreaId) => {
        if (areaId > this.save.maxUnlockedArea) {
          this.save.maxUnlockedArea = areaId;
        }
        this.save.currentArea = areaId;
        const area = AREAS[areaId];
        if (area && this.save.strength < area.trialStrengthReq) {
          this.save.strength = Math.max(this.save.strength, area.trialStrengthReq * 1.5);
        }
        this.unlockEligibleWeights();
        const areaWeights = WEIGHTS.filter((w) => w.areaId === areaId);
        if (areaWeights.length > 0) {
          this.save.selectedWeightId = areaWeights[0].id;
          this.save.activeCustomRig = null;
          this.activeRig = this.computeCurrentRig();
        }
        this.notifyStateChange();
      },
      grantResources: ({ strength, muscleMass, pumpEnergy }) => {
        if (typeof strength === 'number' && Number.isFinite(strength)) {
          this.save.strength += strength;
        }
        if (typeof muscleMass === 'number' && Number.isFinite(muscleMass)) {
          this.save.muscleMass += muscleMass;
        }
        if (typeof pumpEnergy === 'number' && Number.isFinite(pumpEnergy)) {
          this.save.pumpEnergy += pumpEnergy;
        }
        this.unlockEligibleWeights();
        this.notifyStateChange();
      },
      simulateOfflineSeconds: (seconds: number) => {
        const now = this.nowProvider();
        const pastSave: SaveDataV1 = {
          ...this.save,
          savedAt: now - Math.max(0, seconds) * 1000,
        };
        const report = computeOfflineReport(pastSave, now);
        if (report) {
          this.applyOfflineReport(report);
          this.offlineReport = report;
          this.unlockEligibleWeights();
          this.notifyStateChange();
        }
        return report;
      },
      forceCompleteRep: (opts) => {
        const quality = opts?.quality ?? 'perfect';
        const usedRebound = opts?.usedRebound ?? false;
        this.physics.comboCount += 1;
        this.handleRepCompletion({
          quality,
          isCritical: quality === 'perfect',
          usedRebound,
          usedPulseSync: this.physics.pulseActive,
          cleanSlosh: this.hasTrait('liquid_slosh'),
          featherSpeedMs: this.physics.featherweightMode ? 120 : 0,
          droppedCan: this.hasTrait('rattling_cans') && quality === 'perfect',
          formScore: 1,
          tiltAbs: 0,
          effectiveGravityAtLockout: this.physics.effectiveGravity,
        });
        this.notifyStateChange();
      },
      getSnapshot: () => ({
        save: this.save,
        physics: this.physics,
        activeRig: this.activeRig,
        effectiveStrength: this.getEffectiveStrength(),
        activeTrial: this.activeTrial ? { ...this.activeTrial } : null,
      }),
    };
  }
}
