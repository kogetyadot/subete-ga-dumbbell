import type {
  ComputedRig,
  ControlInputState,
  ExerciseSpec,
  GravityMode,
  PhysicsLiftState,
  PhysicsTrait,
  RepQuality,
  UpgradeId,
} from '../types/game';

export interface PhysicsStepParams {
  state: PhysicsLiftState;
  input: ControlInputState;
  rig: ComputedRig;
  exercise: ExerciseSpec;
  effectiveStrength: number;
  gravityMode: GravityMode;
  upgrades: Record<UpgradeId, number>;
  hasHyperRebound: boolean;
  dt: number;
  elapsedTime: number;
  reboundLatched?: boolean;
}

export interface PhysicsRepCompletion {
  quality: RepQuality;
  isCritical: boolean;
  usedRebound: boolean;
  usedPulseSync: boolean;
  cleanSlosh: boolean;
  featherSpeedMs: number;
  droppedCan: boolean;
  formScore: number;
  tiltAbs: number;
  effectiveGravityAtLockout: number;
}

export interface PhysicsStepResult {
  state: PhysicsLiftState;
  momentumBouncePower: number | null;
  dropCrashIntensity: number | null;
  feverStarted: boolean;
  repCompleted: PhysicsRepCompletion | null;
  reboundLatched: boolean;
}

const reboundLatchByState = new WeakMap<PhysicsLiftState, boolean>();

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function finiteOr(v: number, fallback: number): number {
  return Number.isFinite(v) ? v : fallback;
}

function traitWeight(rig: ComputedRig, trait: PhysicsTrait): number {
  if (rig.primaryTrait === trait) return 1.0;
  if (rig.bonusTraits.includes(trait)) return 0.6;
  return 0;
}

export function createInitialPhysicsState(): PhysicsLiftState {
  return {
    height: 0,
    velocity: 0,
    tiltAngle: 0,
    angularVel: 0,
    failAngle: 0.62,
    barFlex: 0,
    sloshPhase: 0,
    sloshOffset: 0,
    pendulumAngle: 0,
    pulsePhase: 0,
    pulseActive: false,
    loadRatio: 0.8,
    reboundCharge: 0,
    lockoutWindow: 0,
    fatigue: 0,
    tremor: 0,
    pumpGauge: 0,
    feverTimer: 0,
    limitBreakTimer: 0,
    limitBreakCooldown: 0,
    isHolding: false,
    isDropping: false,
    dropTimer: 0,
    formScore: 1,
    comboCount: 0,
    featherweightMode: false,
    gravityMode: 1.0,
    effectiveGravity: 1.0,
    hasPeaked: false,
    repStartTime: 0,
  };
}

export function stepLiftPhysics(params: PhysicsStepParams): PhysicsStepResult {
  const dt = clamp(params.dt, 0, 0.05);
  const t = finiteOr(params.elapsedTime, 0);
  const prev = params.state;
  const { rig, exercise, input, upgrades, hasHyperRebound, gravityMode } = params;

  // Clone state cleanly so function remains pure & deterministic
  const next: PhysicsLiftState = { ...prev };
  let reboundLatched = params.reboundLatched ?? reboundLatchByState.get(prev) ?? false;

  const safeStrength = Math.max(1e-6, finiteOr(params.effectiveStrength, 10));
  const safeMass = Math.max(0.1, finiteOr(rig.totalMassKg, 10));

  // Timers always tick safely
  next.feverTimer = Math.max(0, finiteOr(prev.feverTimer, 0) - dt);
  next.limitBreakTimer = Math.max(0, finiteOr(prev.limitBreakTimer, 0) - dt);
  next.limitBreakCooldown = Math.max(0, finiteOr(prev.limitBreakCooldown, 0) - dt);
  next.gravityMode = gravityMode;

  // Trait weights (primary = 1.0, inherited bonus = 0.6)
  const wBalanced = traitWeight(rig, 'balanced');
  const wSlosh = traitWeight(rig, 'liquid_slosh');
  const wWhip = traitWeight(rig, 'elastic_whip');
  const wOffset = traitWeight(rig, 'offset_com');
  const wRattle = traitWeight(rig, 'rattling_cans');
  const wSuspension = traitWeight(rig, 'suspension_bounce');
  const wInertia = traitWeight(rig, 'high_inertia');
  const wGyro = traitWeight(rig, 'spinning_gyro');
  const wCargo = traitWeight(rig, 'shifting_cargo');
  const wPendulum = traitWeight(rig, 'pendulum_hook');
  const wWave = traitWeight(rig, 'wave_roll');
  const wTopHeavy = traitWeight(rig, 'top_heavy');
  const wHydro = traitWeight(rig, 'hydro_surge');
  const wMagma = traitWeight(rig, 'magma_pulse');
  const wChain = traitWeight(rig, 'multi_chain');
  const wCrustal = traitWeight(rig, 'crustal_snap');
  const wTidal = traitWeight(rig, 'tidal_drag');
  const wRing = traitWeight(rig, 'ring_precession');
  const wSolar = traitWeight(rig, 'solar_flare');
  const wDense = traitWeight(rig, 'ultra_dense');
  const wVortex = traitWeight(rig, 'galactic_vortex');

  // Effective gravity (modulated by tidal_drag)
  let effectiveGravity: number = gravityMode;
  if (wTidal > 0) {
    effectiveGravity = gravityMode * (1 + 0.35 * wTidal * Math.sin(t * 1.45));
  }
  next.effectiveGravity = clamp(effectiveGravity, 0.25, 4.0);

  // Normalized load ratio (gravity scales physical weight demand!)
  const rawLoadRatio = (safeMass * next.effectiveGravity) / safeStrength;
  next.loadRatio = clamp(rawLoadRatio, 0.0005, 1000);
  next.featherweightMode = next.loadRatio < 0.25;

  // Upgrades
  const coreStabilityLvl = upgrades.core_stability ?? 0;
  const reboundLvl = upgrades.explosive_rebound ?? 0;
  const recoveryLvl = upgrades.recovery_lungs ?? 0;
  const pumpAmpLvl = upgrades.pump_amplifier ?? 0;

  // Fail angle calculation
  const baseFailAngle = 0.62 * (0.72 + 0.28 * exercise.stabilityMult);
  const topHeavyTighten = 1 - 0.14 * wTopHeavy;
  const stabilityUpgradeBonus = 1 + 0.045 * coreStabilityLvl;
  next.failAngle = clamp(baseFailAngle * topHeavyTighten * stabilityUpgradeBonus, 0.42, 1.05);

  // If currently recovering from drop crash
  if (prev.isDropping) {
    next.dropTimer = Math.max(0, prev.dropTimer - dt);
    next.height = Math.max(0, prev.height + prev.velocity * dt);
    next.velocity = next.height > 0 ? Math.max(-4.5, prev.velocity - 9.0 * dt) : 0;
    next.tiltAngle = prev.tiltAngle * Math.max(0, 1 - dt * 5.5);
    next.angularVel = prev.angularVel * Math.max(0, 1 - dt * 6);
    next.barFlex = prev.barFlex * Math.max(0, 1 - dt * 8);
    next.reboundCharge = 0;
    next.hasPeaked = false;
    next.lockoutWindow = 0;
    next.isHolding = input.liftHeld;

    if (next.dropTimer <= 0) {
      next.isDropping = false;
      next.height = 0;
      next.velocity = 0;
      next.tiltAngle = 0;
      next.angularVel = 0;
      next.formScore = 1;
      next.repStartTime = t;
    }

    reboundLatchByState.set(next, false);
    return {
      state: next,
      momentumBouncePower: null,
      dropCrashIntensity: null,
      feverStarted: false,
      repCompleted: null,
      reboundLatched: false,
    };
  }

  // Pulse / Periodic trait phase update
  const pulseFreq =
    wMagma > 0
      ? 0.55
      : wGyro > 0
        ? 0.95
        : wHydro > 0
          ? 0.72
          : wRing > 0
            ? 0.85
            : wVortex > 0
              ? 1.05
              : 0.65;
  next.pulsePhase = (prev.pulsePhase + dt * pulseFreq) % 1;

  const isPulseWindow =
    (wGyro > 0 && Math.sin(next.pulsePhase * Math.PI * 2) > 0.25) ||
    (wMagma > 0 && next.pulsePhase >= 0.65) ||
    (wHydro > 0 && Math.abs(Math.sin(next.pulsePhase * Math.PI * 2)) > 0.65) ||
    (wRing > 0 && Math.abs(next.tiltAngle) < next.failAngle * 0.38) ||
    (wVortex > 0 && Math.sin(next.pulsePhase * Math.PI * 2) > 0.15) ||
    (wPendulum > 0 && Math.abs(Math.sin(prev.pendulumAngle)) > 0.58) ||
    (wWave > 0 && Math.cos(t * 2.15) > 0.2);
  next.pulseActive = isPulseWindow;

  // Dynamic internal CoM traits (slosh, cargo, wave_roll, hydro_surge)
  if (wSlosh > 0) {
    const sloshAccel = (prev.tiltAngle * 4.5 + prev.angularVel * 0.9 - prev.sloshOffset * 3.2) * wSlosh;
    next.sloshPhase = prev.sloshPhase + dt * (2.6 + Math.abs(prev.velocity) * 2.2);
    const waveSlosh = Math.sin(next.sloshPhase) * 0.25 * wSlosh;
    next.sloshOffset = clamp(prev.sloshOffset + (sloshAccel + waveSlosh) * dt, -1, 1);
  } else if (wCargo > 0) {
    const slideThreshold = next.failAngle * 0.42;
    if (Math.abs(prev.tiltAngle) > slideThreshold) {
      const slideDir = Math.sign(prev.tiltAngle);
      next.sloshOffset = clamp(prev.sloshOffset + slideDir * 1.45 * wCargo * dt, -1, 1);
    } else {
      next.sloshOffset = prev.sloshOffset * Math.max(0, 1 - dt * 2.2);
    }
  } else if (wWave > 0) {
    next.sloshPhase = prev.sloshPhase + dt * 2.15;
    const waveTarget = clamp(
      Math.sin(t * 2.15) * 0.65 * wWave + prev.tiltAngle * 0.45,
      -1,
      1
    );
    next.sloshOffset = clamp(
      prev.sloshOffset + (waveTarget - prev.sloshOffset) * Math.min(1, dt * 4.5),
      -1,
      1
    );
  } else if (wHydro > 0) {
    next.sloshPhase = prev.sloshPhase + dt * 3.8;
    const surgeTarget =
      Math.sin(next.pulsePhase * Math.PI * 2) * (isPulseWindow ? 0.85 : 0.4) * wHydro;
    next.sloshOffset = clamp(
      prev.sloshOffset + (surgeTarget - prev.sloshOffset) * Math.min(1, dt * 6.0),
      -1,
      1
    );
  } else {
    next.sloshOffset = prev.sloshOffset * Math.max(0, 1 - dt * 4);
  }

  // Pendulum / Multi-chain secondary swing dynamics
  if (wPendulum > 0 || wChain > 0) {
    const drive = -prev.angularVel * 0.75 - Math.sin(prev.pendulumAngle) * 5.2;
    const chainHarmonic = wChain > 0 ? Math.sin(t * 6.4) * 1.9 * wChain : 0;
    const damp = prev.pendulumAngle * 0.65;
    next.pendulumAngle = clamp(prev.pendulumAngle + (drive + chainHarmonic - damp) * dt, -0.95, 0.95);
  } else {
    next.pendulumAngle = prev.pendulumAngle * Math.max(0, 1 - dt * 4);
  }

  // Horizontal angular dynamics
  const effectiveInertia = clamp(
    rig.effectiveInertia * (1 + 0.25 * wInertia + 0.45 * wDense),
    0.45,
    4.5
  );
  const comHeightFactor = clamp(rig.effectiveComHeight * (1 + 0.35 * wTopHeavy), 0.2, 3.6);

  // Offset CoM bias (either explicit comOffset or offset_com trait default bias)
  const baseComOffset =
    wOffset > 0 && Math.abs(rig.effectiveComOffset) < 0.05
      ? 0.16 * wOffset
      : rig.effectiveComOffset;

  let externalTorque = 0;
  // Gravity destabilizing torque scales with sin(tiltAngle) and comHeight
  externalTorque += Math.sin(prev.tiltAngle) * comHeightFactor * 2.6;
  // Asymmetric CoM bias pulls to one side when lifted off rack
  const liftEngagement = clamp(prev.height * 3.5, 0.2, 1.0);
  externalTorque += baseComOffset * 2.35 * liftEngagement;

  // Trait-specific torques
  if (wSlosh > 0) externalTorque += next.sloshOffset * 1.35 * wSlosh;
  if (wCargo > 0) externalTorque += next.sloshOffset * 1.75 * wCargo;
  if (wRattle > 0) externalTorque += Math.sin(t * 23.0) * 0.28 * wRattle;
  if (wGyro > 0) externalTorque += Math.sin(next.pulsePhase * Math.PI * 2) * 0.62 * wGyro;
  if (wPendulum > 0) externalTorque += Math.sin(prev.pendulumAngle) * 0.85 * wPendulum;
  if (wWave > 0) externalTorque += Math.sin(t * 2.15) * 0.95 * wWave;
  if (wHydro > 0) {
    const surgeSign = Math.sin(next.pulsePhase * Math.PI * 2) >= 0 ? 1 : -1;
    externalTorque += (isPulseWindow ? surgeSign * 1.15 : 0.18 * surgeSign) * wHydro;
  }
  if (wChain > 0) {
    externalTorque += (Math.sin(t * 4.2) * 0.55 + Math.cos(t * 7.8) * 0.35) * wChain;
  }
  if (wRing > 0) externalTorque += Math.cos(next.pulsePhase * Math.PI * 2) * 0.45 * wRing;
  if (wVortex > 0) {
    externalTorque +=
      (Math.sin(t * 3.6) * 0.65 + Math.cos(next.pulsePhase * Math.PI * 2) * 0.45) * wVortex;
  }

  // Fatigue & tremor jitter
  const fatigueHoldFactor = input.liftHeld ? 1 : 0;
  const solarHeatMult = 1 + 0.55 * wSolar;
  const recoveryMult = 1 / (1 + 0.1 * recoveryLvl);
  if (next.limitBreakTimer > 0) {
    next.fatigue = Math.max(0, prev.fatigue - dt * 1.5);
  } else if (fatigueHoldFactor > 0) {
    const strain = clamp((next.loadRatio - 0.3) * 0.22 * solarHeatMult * recoveryMult, 0.02, 0.38);
    next.fatigue = clamp(prev.fatigue + strain * dt, 0, 1);
  } else {
    const coolRate = (0.38 + 0.04 * recoveryLvl) * (next.height < 0.12 ? 1.6 : 1.0);
    next.fatigue = clamp(prev.fatigue - coolRate * dt, 0, 1);
  }

  next.tremor = clamp(
    Math.max(0, next.fatigue - 0.35) * 1.15 + Math.max(0, next.loadRatio - 0.95) * 0.35,
    0,
    1
  );
  if (next.tremor > 0.08 && input.liftHeld) {
    externalTorque += Math.sin(t * 21.3) * next.tremor * 0.48;
  }

  // Player steering & passive core stabilization
  const steerPower =
    (3.1 + 0.24 * coreStabilityLvl) *
    exercise.stabilityMult *
    (next.featherweightMode ? 1.45 : 1.0);
  const steerInput = clamp(finiteOr(input.steerAxis, 0), -1, 1);
  // Positive steerInput (+1 Right/D) tilts right (+torque); negative (-1 Left/A) tilts left (-torque)
  const steerTorque = steerInput * steerPower;

  // Gentle auto-corrective core resistance so centered lifts feel responsive rather than slippery
  const passiveCoreSpring =
    (1.25 + 0.14 * coreStabilityLvl + 0.35 * wBalanced) *
    exercise.stabilityMult *
    (next.featherweightMode ? 1.6 : 1.0);
  const selfRightTorque = -prev.tiltAngle * passiveCoreSpring;

  const totalAngularAccel = (externalTorque + steerTorque + selfRightTorque) / effectiveInertia;
  const angularDamping = clamp(
    (2.5 + 0.4 * wBalanced + 0.15 * coreStabilityLvl) / Math.sqrt(effectiveInertia),
    0.8,
    4.5
  );
  next.angularVel = clamp(
    prev.angularVel * Math.max(0, 1 - angularDamping * dt) + totalAngularAccel * dt,
    -4.5,
    4.5
  );
  next.tiltAngle = clamp(prev.tiltAngle + next.angularVel * dt, -1.5, 1.5);

  // Form score tracks how well the player stabilizes tilt during this rep
  const tiltRatio = Math.abs(next.tiltAngle) / Math.max(0.1, next.failAngle);
  const instantForm = clamp(1 - tiltRatio * 0.65, 0.15, 1);
  next.formScore = clamp(prev.formScore * (1 - dt * 2.5) + instantForm * (dt * 2.5), 0.1, 1);

  // Check drop crash condition!
  if (Math.abs(next.tiltAngle) >= next.failAngle && prev.height > 0.18) {
    next.isDropping = true;
    next.dropTimer = 0.72;
    next.velocity = -1.65;
    next.comboCount = 0;
    next.reboundCharge = 0;
    next.hasPeaked = false;
    next.lockoutWindow = 0;
    next.isHolding = input.liftHeld;
    reboundLatchByState.set(next, false);
    return {
      state: next,
      momentumBouncePower: null,
      dropCrashIntensity: clamp(Math.abs(next.tiltAngle) / next.failAngle, 0.8, 1.5),
      feverStarted: false,
      repCompleted: null,
      reboundLatched: false,
    };
  }

  // Rebound zone & Momentum Bounce logic
  const reboundHeightCap = wSuspension > 0 ? 0.34 : 0.25;
  const reboundUpgradeMult =
    (1 + 0.15 * reboundLvl) *
    exercise.reboundMult *
    (1 + 0.35 * wWhip + 0.4 * wSuspension) *
    (hasHyperRebound ? 2.0 : 1.0);

  if (prev.height <= reboundHeightCap && !prev.hasPeaked) {
    if (prev.velocity < -0.04 || prev.barFlex < -0.18) {
      // Dynamic dip into bottom rebound zone!
      const dipCharge = (1.75 + Math.abs(prev.velocity) * 2.8) * reboundUpgradeMult;
      next.reboundCharge = clamp(prev.reboundCharge + dipCharge * dt, 0, 1);
    } else if (!input.liftHeld && prev.height <= 0.14 && (prev.reboundCharge > 0.02 || prev.isHolding)) {
      // Quick low dip-rebound compression window after release even for low-flexibility objects
      const quickDipCharge = 1.6 * reboundUpgradeMult;
      next.reboundCharge = clamp(prev.reboundCharge + quickDipCharge * dt, 0, 0.78);
    } else if (prev.height <= 0.06 && !input.liftHeld) {
      // Brief bounce window at bottom after dipping before player re-engages pull
      next.reboundCharge = Math.max(0, prev.reboundCharge - dt * 0.35);
    }
  } else if (prev.height > reboundHeightCap + 0.12) {
    next.reboundCharge = Math.max(0, prev.reboundCharge - dt * 1.8);
  }

  // Fire Momentum Bounce when pulling upward with stored reboundCharge
  let momentumBouncePower: number | null = null;
  let bounceSurgeAccel = 0;
  if (
    input.liftHeld &&
    next.reboundCharge >= 0.25 &&
    prev.height < reboundHeightCap + 0.12 &&
    prev.velocity >= -0.22
  ) {
    const power = next.reboundCharge;
    momentumBouncePower = power;
    reboundLatched = true;
    // +45% to +85% surge (further boosted by elastic_whip / rebound upgrades / hyper_rebound)
    const surgeScale = Math.min(2.2, Math.pow(reboundUpgradeMult, 0.45));
    const surgeMult = (0.45 + 0.4 * power) * surgeScale;
    bounceSurgeAccel = 3.2 * surgeMult;
    next.velocity = Math.max(prev.velocity, 0) + (2.3 + 1.15 * power) * surgeScale;
    next.barFlex = clamp(0.55 + 0.45 * power * Math.max(0.35, rig.effectiveFlexibility), -1, 1);
    next.reboundCharge = 0;
  }

  // Vertical Force vs LoadRatio
  const feverBoost = next.feverTimer > 0 ? 1.28 + 0.04 * pumpAmpLvl : 1.0;
  const limitBreakBoost = next.limitBreakTimer > 0 ? 3.2 : 1.0;
  const fatiguePenalty = next.limitBreakTimer > 0 ? 1.0 : 1 - next.fatigue * 0.26;
  const traitAssist =
    (wMagma > 0 && next.pulseActive ? 1 + 0.45 * wMagma : 1.0) *
    (wWave > 0 && next.pulseActive ? 1 + 0.22 * wWave : 1.0) *
    (wPendulum > 0 && next.pulseActive ? 1 + 0.28 * wPendulum : 1.0) *
    (wGyro > 0 && next.pulseActive ? 1 + 0.22 * wGyro : 1.0);

  // Muscle capacity normalized so loadRatio=1.0 is the static threshold
  const effectivePullCapability =
    1.0 * feverBoost * limitBreakBoost * fatiguePenalty * traitAssist;
  const effectiveDemand = next.loadRatio;
  const surplusRatio = effectivePullCapability / Math.max(0.05, effectiveDemand);

  let verticalAccel = 0;
  if (next.featherweightMode) {
    // Featherweight mode: ultra-snappy, near-zero effort lifts!
    if (input.liftHeld) {
      verticalAccel = 6.2 * exercise.cadenceMult;
    } else {
      verticalAccel = -4.2;
    }
  } else if (input.liftHeld) {
    if (surplusRatio >= 1.0) {
      // Liftable normally!
      const speedScale = clamp(0.85 + (surplusRatio - 1.0) * 1.15, 0.85, 2.8);
      verticalAccel = 3.1 * speedScale * exercise.cadenceMult + bounceSurgeAccel;
      // Top-end lockout assist so fatigued lifts don't stall right at 0.89..0.91
      if (prev.height >= 0.86 && verticalAccel < 1.2) {
        verticalAccel = 1.2;
      }
    } else if (surplusRatio >= 0.55) {
      // Ego-lifting territory (>1.0 loadRatio): stalls around ~0.18..0.32 without Momentum Bounce!
      const stallTarget = 0.14 + (surplusRatio - 0.55) * 0.42;
      const ridingBounce = reboundLatched && (next.velocity > 0.25 || prev.barFlex > 0.18);
      if (prev.height < stallTarget) {
        verticalAccel = 1.45 * surplusRatio;
      } else if (ridingBounce) {
        // Elastic whip/momentum carry helps push past the sticking point
        const flexLift = Math.max(0.15, prev.barFlex) * 1.45 * (1 + 0.35 * wWhip);
        verticalAccel = Math.max(surplusRatio >= 0.8 ? 0.35 : -0.45, flexLift - 0.5 * (1.02 - surplusRatio));
      } else {
        // Without momentum velocity, gravity pulls back gently near sticking point
        verticalAccel = -1.65 * (1.02 - surplusRatio);
      }
      verticalAccel += bounceSurgeAccel;
    } else {
      // Way too heavy (>1.8x strength): barely budges off floor
      const microTarget = 0.08 * surplusRatio;
      verticalAccel = prev.height < microTarget ? 0.5 : -2.2;
    }
  } else {
    // Not holding lift: controlled eccentric descent under gravity
    const dropGravity = 2.6 * clamp(0.75 + next.loadRatio * 0.35, 0.75, 2.2);
    verticalAccel = -dropGravity;
  }

  const maxHeight = next.featherweightMode ? 1.18 : 1.02;
  const verticalDamping = next.featherweightMode
    ? 2.4
    : surplusRatio < 1.0 && next.velocity > 0.35 && input.liftHeld
      ? 1.15
      : 2.15;
  next.velocity = clamp(
    next.velocity * Math.max(0, 1 - verticalDamping * dt) + verticalAccel * dt,
    -3.8,
    4.2
  );
  next.height = clamp(prev.height + next.velocity * dt, 0, maxHeight);
  if (next.height <= 0 && next.velocity < 0) {
    next.velocity = 0;
  }
  if (next.height >= maxHeight && next.velocity > 0) {
    next.velocity = 0;
  }

  // Elastic bar flex simulation
  const flexAmp = Math.max(0.15, rig.effectiveFlexibility) * (1 + 0.45 * wWhip);
  const targetFlex = clamp(
    (-verticalAccel * 0.12 - next.reboundCharge * 0.7) * flexAmp,
    -1,
    1
  );
  next.barFlex = clamp(prev.barFlex + (targetFlex - prev.barFlex) * Math.min(1, dt * 11), -1, 1);

  // Lockout Window & Rep Completion Logic
  let repCompleted: PhysicsRepCompletion | null = null;
  let feverStarted = false;

  const lockoutThreshold = 0.88;
  const isChaosRig = rig.mode === 'link' && Math.abs(rig.effectiveComOffset) >= 0.12;
  if (next.height >= lockoutThreshold) {
    if (!prev.hasPeaked) {
      next.hasPeaked = true;
      next.lockoutWindow = 1.0;
    } else {
      const decayRate = hasHyperRebound ? 0.95 : 1.32;
      next.lockoutWindow = Math.max(0, prev.lockoutWindow - decayRate * dt);
    }

    const releasedAtPeak = prev.isHolding && !input.liftHeld;
    const tappedAtPeak = Boolean(input.pulseTap);
    const heldThroughPeak = input.liftHeld && next.height >= 0.92 && next.lockoutWindow <= 0.02;
    const featherSnap = next.featherweightMode && next.height >= 0.98 && input.liftHeld;

    if (tappedAtPeak || releasedAtPeak || heldThroughPeak || featherSnap) {
      const inSweetSpot = next.lockoutWindow >= (hasHyperRebound ? 0.35 : 0.48);
      const tiltAbs = Math.abs(next.tiltAngle);
      const stableForm = tiltAbs < next.failAngle * 0.68;

      let quality: RepQuality = 'normal';
      let isCritical = false;

      if (isChaosRig && stableForm) {
        quality = 'chaos';
        isCritical = inSweetSpot && (tappedAtPeak || releasedAtPeak);
      } else if (next.featherweightMode && !tappedAtPeak) {
        quality = 'feather';
        isCritical = inSweetSpot && stableForm;
      } else if ((tappedAtPeak || releasedAtPeak) && inSweetSpot && stableForm) {
        quality = 'perfect';
        isCritical = true;
      } else if (stableForm && next.height >= 0.92) {
        quality = 'good';
      }

      if (isCritical) {
        next.fatigue = Math.max(0, next.fatigue - 0.35);
      } else {
        next.fatigue = Math.max(0, next.fatigue - 0.15);
      }

      // Update combo & pump gauge
      next.comboCount = prev.comboCount + 1;

      const ringBonus = wRing > 0 && tiltAbs < next.failAngle * 0.38 ? 1 + 0.6 * wRing : 1.0;
      const crustalBonus = wCrustal > 0 ? 1 + 0.45 * wCrustal : 1.0;
      const pumpGain =
        (isCritical ? 0.34 : quality === 'good' || quality === 'chaos' ? 0.22 : 0.15) *
        (1 + 0.08 * pumpAmpLvl) *
        ringBonus *
        crustalBonus;
      next.pumpGauge = clamp(prev.pumpGauge + pumpGain, 0, 1);

      if (next.pumpGauge >= 1 && next.feverTimer <= 0) {
        next.feverTimer = 10 + 0.3 * pumpAmpLvl;
        next.pumpGauge = 0;
        feverStarted = true;
      }

      const droppedCan = wRattle > 0 && (isCritical || quality === 'perfect');
      const cleanSlosh = wSlosh > 0 && next.formScore >= 0.6;
      const featherSpeedMs = next.featherweightMode
        ? Math.max(40, Math.round((t - prev.repStartTime) * 1000))
        : 0;

      repCompleted = {
        quality,
        isCritical,
        usedRebound: reboundLatched || prev.barFlex > 0.28 || prev.reboundCharge > 0.2,
        usedPulseSync: next.pulseActive,
        cleanSlosh,
        featherSpeedMs,
        droppedCan,
        formScore: next.formScore,
        tiltAbs,
        effectiveGravityAtLockout: next.effectiveGravity,
      };

      // Reset rep cycle cleanly so next rep begins smoothly
      next.hasPeaked = false;
      next.lockoutWindow = 0;
      next.height = next.featherweightMode ? 0.18 : 0.42;
      next.velocity = next.featherweightMode ? -0.45 : -0.6;
      next.reboundCharge = 0;
      next.formScore = 1;
      next.repStartTime = t;
      reboundLatched = false;
    }
  } else {
    // Always clear lockoutWindow below 0.88 so no stale lockout glow lingers in 0.76..0.88
    next.lockoutWindow = 0;

    // If player peaked (>=0.88) and lowered back cleanly below 0.76 without releasing/tapping
    if (prev.hasPeaked && next.height < 0.76) {
      const tiltAbs = Math.abs(next.tiltAngle);
      const stableForm = tiltAbs < next.failAngle * 0.72;
      const quality: RepQuality =
        isChaosRig && stableForm
          ? 'chaos'
          : next.featherweightMode
            ? 'feather'
            : stableForm
              ? 'good'
              : 'normal';

      next.fatigue = Math.max(0, next.fatigue - 0.15);
      next.comboCount = prev.comboCount + 1;
      const pumpGain = (stableForm ? 0.2 : 0.14) * (1 + 0.08 * pumpAmpLvl);
      next.pumpGauge = clamp(prev.pumpGauge + pumpGain, 0, 1);
      if (next.pumpGauge >= 1 && next.feverTimer <= 0) {
        next.feverTimer = 10 + 0.3 * pumpAmpLvl;
        next.pumpGauge = 0;
        feverStarted = true;
      }

      repCompleted = {
        quality,
        isCritical: false,
        usedRebound: reboundLatched || prev.barFlex > 0.28,
        usedPulseSync: next.pulseActive,
        cleanSlosh: wSlosh > 0 && next.formScore >= 0.6,
        featherSpeedMs: next.featherweightMode
          ? Math.max(40, Math.round((t - prev.repStartTime) * 1000))
          : 0,
        droppedCan: false,
        formScore: next.formScore,
        tiltAbs,
        effectiveGravityAtLockout: next.effectiveGravity,
      };

      next.hasPeaked = false;
      next.lockoutWindow = 0;
      next.formScore = 1;
      next.repStartTime = t;
      reboundLatched = false;
    }
  }

  // Clear rebound latch if a failed pull settles back onto the bottom rack idle
  if (
    reboundLatched &&
    !input.liftHeld &&
    next.height <= 0.01 &&
    next.velocity === 0 &&
    prev.height > 0.05
  ) {
    reboundLatched = false;
  }

  if (prev.height <= 0.02 && next.height > 0.02 && !prev.isHolding && input.liftHeld) {
    next.repStartTime = t;
  }

  next.isHolding = input.liftHeld;
  reboundLatchByState.set(next, reboundLatched);

  return {
    state: next,
    momentumBouncePower,
    dropCrashIntensity: null,
    feverStarted,
    repCompleted,
    reboundLatched,
  };
}
