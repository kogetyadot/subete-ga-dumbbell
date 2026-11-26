import { describe, expect, it } from 'vitest';
import { EXERCISES, WEIGHT_BY_ID } from '../src/data/catalog';
import {
  buildComputedRigFromCustom,
  buildComputedRigFromWeight,
  matchComboRecipe,
} from '../src/engine/combiner';
import { GameStore } from '../src/engine/gameStore';
import { createInitialPhysicsState, stepLiftPhysics } from '../src/engine/physics';
import {
  OFFLINE_MAX_SECONDS,
  computeBodySynergyMult,
  computeBodyVisualProfile,
  computeEffectiveStrength,
  computeOfflineReport,
  createInitialSaveData,
  loadGameFromStorage,
  saveGameToStorage,
} from '../src/engine/progression';
import type { GameEvent, PhysicsLiftState, UpgradeId } from '../src/types/game';

function defaultUpgrades(): Record<UpgradeId, number> {
  return {
    fiber_density: 0,
    explosive_rebound: 0,
    core_stability: 0,
    recovery_lungs: 0,
    pump_amplifier: 0,
    mastery_insight: 0,
    clone_efficiency: 0,
  };
}

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe('Physics & Lift Mechanics', () => {
  it('completes a normal lift and triggers PERFECT LOCKOUT with fatigue dump & pump gain', () => {
    const store = new GameStore({ skipStorage: true });
    const events: GameEvent[] = [];
    store.onEvent((e) => events.push(e));

    // Give enough strength for clean curl of 10kg iron dumbbell
    store.setInput({ liftHeld: true, steerAxis: 0 });
    let peaked = false;
    for (let i = 0; i < 80; i++) {
      store.step(0.03);
      if (store.getPhysics().height >= 0.9 && !peaked) {
        peaked = true;
        store.triggerLockoutTap();
        store.step(0.016);
        break;
      }
    }

    expect(peaked).toBe(true);
    const repEv = events.find((e) => e.type === 'rep_complete');
    expect(repEv).toBeDefined();
    if (repEv && repEv.type === 'rep_complete') {
      expect(repEv.quality).toBe('perfect');
      expect(repEv.isCritical).toBe(true);
      expect(repEv.pumpGain).toBeGreaterThan(0);
    }
    expect(store.getSave().strength).toBeGreaterThan(12);
    expect(store.getSave().records.totalReps).toBe(1);
  });

  it('enables Ego Lifting (>1.0 loadRatio) ONLY via dip-rebound MOMENTUM BOUNCE', () => {
    const barbell = buildComputedRigFromWeight(WEIGHT_BY_ID['olympic_barbell']); // 120 kg
    const squat = EXERCISES.squat; // 1.55x reboundMult
    const heavyRig = buildComputedRigFromWeight(WEIGHT_BY_ID['olympic_barbell']);
    // 120kg / 100 str => loadRatio = 1.20 (> 1.0!)
    const egoStrength = 100;

    // 1) Pure dead-pull from bottom without dip fails to reach lockout (stalls below 0.5)
    let deadPullState: PhysicsLiftState = createInitialPhysicsState();
    let maxHeightNoBounce = 0;
    for (let i = 0; i < 90; i++) {
      const res = stepLiftPhysics({
        state: deadPullState,
        input: { liftHeld: true, steerAxis: 0, pulseTap: false },
        rig: heavyRig,
        exercise: squat,
        effectiveStrength: egoStrength,
        gravityMode: 1.0,
        upgrades: defaultUpgrades(),
        hasHyperRebound: false,
        dt: 0.03,
        elapsedTime: i * 0.03,
      });
      deadPullState = res.state;
      maxHeightNoBounce = Math.max(maxHeightNoBounce, deadPullState.height);
    }
    expect(deadPullState.loadRatio).toBeGreaterThan(1.0);
    expect(maxHeightNoBounce).toBeLessThan(0.5);

    // 2) Dipping into rebound zone (height < 0.25 with downward velocity) -> pull triggers MOMENTUM BOUNCE & locks out!
    let bounceState: PhysicsLiftState = {
      ...createInitialPhysicsState(),
      height: 0.24,
      velocity: -0.9,
    };
    let t = 0;
    let bounceFired = false;
    let repDone = false;

    // Phase A: let it drop briefly into bottom rebound zone to build reboundCharge
    for (let i = 0; i < 12; i++) {
      t += 0.03;
      const res = stepLiftPhysics({
        state: bounceState,
        input: { liftHeld: false, steerAxis: 0, pulseTap: false },
        rig: barbell,
        exercise: squat,
        effectiveStrength: egoStrength,
        gravityMode: 1.0,
        upgrades: { ...defaultUpgrades(), explosive_rebound: 2 },
        hasHyperRebound: false,
        dt: 0.03,
        elapsedTime: t,
      });
      bounceState = res.state;
    }
    expect(bounceState.reboundCharge).toBeGreaterThanOrEqual(0.25);

    // Phase B: snap upward pull -> fires momentumBouncePower & clears lockout!
    for (let i = 0; i < 60; i++) {
      t += 0.03;
      const res = stepLiftPhysics({
        state: bounceState,
        input: { liftHeld: true, steerAxis: 0, pulseTap: bounceState.height >= 0.89 },
        rig: barbell,
        exercise: squat,
        effectiveStrength: egoStrength,
        gravityMode: 1.0,
        upgrades: { ...defaultUpgrades(), explosive_rebound: 2 },
        hasHyperRebound: false,
        dt: 0.03,
        elapsedTime: t,
      });
      bounceState = res.state;
      if (res.momentumBouncePower !== null) bounceFired = true;
      if (res.repCompleted !== null) {
        repDone = true;
        break;
      }
    }

    expect(bounceFired).toBe(true);
    expect(repDone).toBe(true);
  });

  it('counter-steers tiltAngle in the exact requested direction (Left -1 reduces positive right lean)', () => {
    const fridge = buildComputedRigFromWeight(WEIGHT_BY_ID['retro_fridge']);
    let stateNoSteer: PhysicsLiftState = {
      ...createInitialPhysicsState(),
      height: 0.45,
      tiltAngle: 0.25,
      angularVel: 0.2,
    };
    let stateSteerLeft: PhysicsLiftState = { ...stateNoSteer };

    for (let i = 0; i < 12; i++) {
      stateNoSteer = stepLiftPhysics({
        state: stateNoSteer,
        input: { liftHeld: true, steerAxis: 0, pulseTap: false },
        rig: fridge,
        exercise: EXERCISES.press,
        effectiveStrength: 450,
        gravityMode: 1.0,
        upgrades: defaultUpgrades(),
        hasHyperRebound: false,
        dt: 0.03,
        elapsedTime: i * 0.03,
      }).state;

      stateSteerLeft = stepLiftPhysics({
        state: stateSteerLeft,
        input: { liftHeld: true, steerAxis: -1, pulseTap: false },
        rig: fridge,
        exercise: EXERCISES.press,
        effectiveStrength: 450,
        gravityMode: 1.0,
        upgrades: defaultUpgrades(),
        hasHyperRebound: false,
        dt: 0.03,
        elapsedTime: i * 0.03,
      }).state;
    }

    // Pressing Left (-1) pulls tiltAngle left (lower than unsteered right-lean)
    expect(stateSteerLeft.tiltAngle).toBeLessThan(stateNoSteer.tiltAngle);
    expect(stateSteerLeft.tiltAngle).toBeLessThan(0.25);

    // Pressing Right (+1) from neutral applies positive torque (tilts right)
    const rightRes = stepLiftPhysics({
      state: { ...createInitialPhysicsState(), height: 0.4 },
      input: { liftHeld: true, steerAxis: 1, pulseTap: false },
      rig: buildComputedRigFromWeight(WEIGHT_BY_ID['iron_dumbbell']),
      exercise: EXERCISES.curl,
      effectiveStrength: 20,
      gravityMode: 1.0,
      upgrades: defaultUpgrades(),
      hasHyperRebound: false,
      dt: 0.05,
      elapsedTime: 0.05,
    }).state;
    expect(rightRes.tiltAngle).toBeGreaterThan(0);
  });

  it('latches rebound across the full rep, clears lockoutWindow below 0.88, and completes held-through-peak reps with fatigue relief', () => {
    const barbell = buildComputedRigFromWeight(WEIGHT_BY_ID['olympic_barbell']);
    const store = new GameStore({ skipStorage: true });
    const dbg = store.getDebugApi();
    dbg.grantResources({ strength: 300 });
    store.selectWeight('olympic_barbell');

    // Lift into mid-range (>0.25), then release until descending inside rebound zone (<0.25)
    expect(store.selectWeight('olympic_barbell')).toBe(true);
    store.setInput({ liftHeld: true, steerAxis: 0 });
    for (let i = 0; i < 30 && store.getPhysics().height < 0.26; i++) {
      store.step(0.03);
    }
    expect(store.getPhysics().height).toBeGreaterThanOrEqual(0.24);
    store.setInput({ liftHeld: false });
    for (let i = 0; i < 60; i++) {
      store.step(0.03);
      if (store.getPhysics().reboundCharge >= 0.3) break;
    }
    expect(store.getPhysics().reboundCharge).toBeGreaterThan(0.25);

    store.setInput({ liftHeld: true });
    let completed = false;
    for (let i = 0; i < 70; i++) {
      store.step(0.03);
      if (store.getSave().records.totalReps > 0) {
        completed = true;
        break;
      }
    }
    expect(completed).toBe(true);
    expect(store.getSave().challengeProgress['ch_rebound_5'] ?? 0).toBeGreaterThanOrEqual(1);

    // Stale lockoutWindow below 0.88 must immediately reset to 0
    const belowRes = stepLiftPhysics({
      state: {
        ...createInitialPhysicsState(),
        height: 0.82,
        hasPeaked: true,
        lockoutWindow: 0.75,
        isHolding: true,
      },
      input: { liftHeld: true, steerAxis: 0, pulseTap: false },
      rig: barbell,
      exercise: EXERCISES.squat,
      effectiveStrength: 500,
      gravityMode: 1.0,
      upgrades: defaultUpgrades(),
      hasHyperRebound: false,
      dt: 0.03,
      elapsedTime: 1.0,
    });
    expect(belowRes.state.lockoutWindow).toBe(0);

    // Held-through-peak at 0.92 with expired lockoutWindow grants normal/good completion and fatigue relief (-0.15)
    const heldRes = stepLiftPhysics({
      state: {
        ...createInitialPhysicsState(),
        height: 0.93,
        velocity: 0.4,
        hasPeaked: true,
        lockoutWindow: 0.01,
        fatigue: 0.6,
        isHolding: true,
      },
      input: { liftHeld: true, steerAxis: 0, pulseTap: false },
      rig: barbell,
      exercise: EXERCISES.squat,
      effectiveStrength: 500,
      gravityMode: 1.0,
      upgrades: defaultUpgrades(),
      hasHyperRebound: false,
      dt: 0.03,
      elapsedTime: 1.2,
    });
    expect(heldRes.repCompleted).not.toBeNull();
    expect(heldRes.state.fatigue).toBeLessThan(0.5);
  });

  it('activates featherweight mode when loadRatio < 0.25 for rapid effortless lifts', () => {
    const iron = buildComputedRigFromWeight(WEIGHT_BY_ID['iron_dumbbell']); // 10kg
    let state = createInitialPhysicsState();
    let reps = 0;
    for (let i = 0; i < 60; i++) {
      const res = stepLiftPhysics({
        state,
        input: { liftHeld: true, steerAxis: 0, pulseTap: false },
        rig: iron,
        exercise: EXERCISES.curl,
        effectiveStrength: 200, // loadRatio = 10 / 200 = 0.05 (< 0.25)
        gravityMode: 1.0,
        upgrades: defaultUpgrades(),
        hasHyperRebound: false,
        dt: 0.03,
        elapsedTime: i * 0.03,
      });
      state = res.state;
      if (res.repCompleted) reps++;
    }
    expect(state.featherweightMode).toBe(true);
    expect(state.loadRatio).toBeLessThan(0.25);
    expect(reps).toBeGreaterThanOrEqual(1);
  });

  it('handles comedic drop crash and clean automatic recovery without breaking progress', () => {
    const fridge = buildComputedRigFromWeight(WEIGHT_BY_ID['retro_fridge']);
    let state: PhysicsLiftState = {
      ...createInitialPhysicsState(),
      height: 0.55,
      tiltAngle: 0.58,
      angularVel: 2.5,
      comboCount: 4,
    };

    let crashed = false;
    for (let i = 0; i < 15; i++) {
      const res = stepLiftPhysics({
        state,
        input: { liftHeld: true, steerAxis: 0, pulseTap: false },
        rig: fridge,
        exercise: EXERCISES.press,
        effectiveStrength: 400,
        gravityMode: 1.0,
        upgrades: defaultUpgrades(),
        hasHyperRebound: false,
        dt: 0.03,
        elapsedTime: i * 0.03,
      });
      state = res.state;
      if (res.dropCrashIntensity !== null) {
        crashed = true;
        break;
      }
    }

    expect(crashed).toBe(true);
    expect(state.isDropping).toBe(true);
    expect(state.comboCount).toBe(0);

    // Advance up to 1.0s and capture the recovery frame
    let recovered = false;
    for (let i = 0; i < 35; i++) {
      const res = stepLiftPhysics({
        state,
        input: { liftHeld: false, steerAxis: 0, pulseTap: false },
        rig: fridge,
        exercise: EXERCISES.press,
        effectiveStrength: 400,
        gravityMode: 1.0,
        upgrades: defaultUpgrades(),
        hasHyperRebound: false,
        dt: 0.03,
        elapsedTime: (15 + i) * 0.03,
      });
      state = res.state;
      if (!state.isDropping) {
        recovered = true;
        break;
      }
    }
    expect(recovered).toBe(true);
    expect(state.isDropping).toBe(false);
    expect(state.height).toBe(0);
    expect(state.tiltAngle).toBe(0);
  });

  it('produces genuinely distinct behavior for liquid_slosh, elastic_whip, offset_com, rattling_cans, tidal_drag, and solar_flare', () => {
    // liquid_slosh: shifts sloshOffset as tilt changes
    const jugRig = buildComputedRigFromWeight(WEIGHT_BY_ID['water_jug_bar']);
    let sloshState: PhysicsLiftState = {
      ...createInitialPhysicsState(),
      height: 0.4,
      tiltAngle: 0.25,
    };
    for (let i = 0; i < 10; i++) {
      sloshState = stepLiftPhysics({
        state: sloshState,
        input: { liftHeld: true, steerAxis: 0, pulseTap: false },
        rig: jugRig,
        exercise: EXERCISES.curl,
        effectiveStrength: 80,
        gravityMode: 1.0,
        upgrades: defaultUpgrades(),
        hasHyperRebound: false,
        dt: 0.03,
        elapsedTime: i * 0.03,
      }).state;
    }
    expect(Math.abs(sloshState.sloshOffset)).toBeGreaterThan(0.05);

    // elastic_whip: bends barFlex dynamically under load/bounce
    const whipRig = buildComputedRigFromWeight(WEIGHT_BY_ID['olympic_barbell']);
    const whipRes = stepLiftPhysics({
      state: createInitialPhysicsState(),
      input: { liftHeld: true, steerAxis: 0, pulseTap: false },
      rig: whipRig,
      exercise: EXERCISES.deadlift,
      effectiveStrength: 240,
      gravityMode: 1.0,
      upgrades: defaultUpgrades(),
      hasHyperRebound: false,
      dt: 0.03,
      elapsedTime: 0.03,
    });
    expect(Math.abs(whipRes.state.barFlex)).toBeGreaterThan(0.01);

    // offset_com: pulls tiltAngle consistently toward offset direction without steering
    const fridgeRig = buildComputedRigFromWeight(WEIGHT_BY_ID['retro_fridge']);
    let offsetState: PhysicsLiftState = {
      ...createInitialPhysicsState(),
      height: 0.45,
      tiltAngle: 0,
      angularVel: 0,
    };
    for (let i = 0; i < 30; i++) {
      offsetState = stepLiftPhysics({
        state: offsetState,
        input: { liftHeld: true, steerAxis: 0, pulseTap: false },
        rig: fridgeRig,
        exercise: EXERCISES.press,
        effectiveStrength: 500,
        gravityMode: 1.0,
        upgrades: defaultUpgrades(),
        hasHyperRebound: false,
        dt: 0.03,
        elapsedTime: i * 0.03,
      }).state;
    }
    expect(offsetState.tiltAngle).toBeGreaterThan(0.05);

    // rattling_cans: perfect lockout drops bonus energy can
    const venderRig = buildComputedRigFromWeight(WEIGHT_BY_ID['vending_machine']);
    const canRes = stepLiftPhysics({
      state: {
        ...createInitialPhysicsState(),
        height: 0.93,
        hasPeaked: true,
        lockoutWindow: 0.9,
        isHolding: true,
      },
      input: { liftHeld: false, steerAxis: 0, pulseTap: true },
      rig: venderRig,
      exercise: EXERCISES.press,
      effectiveStrength: 1200,
      gravityMode: 1.0,
      upgrades: defaultUpgrades(),
      hasHyperRebound: false,
      dt: 0.02,
      elapsedTime: 1.0,
    });
    expect(canRes.repCompleted?.droppedCan).toBe(true);

    // tidal_drag: oscillates effectiveGravity across time
    const moonRig = buildComputedRigFromWeight(WEIGHT_BY_ID['the_moon']);
    const g1 = stepLiftPhysics({
      state: createInitialPhysicsState(),
      input: { liftHeld: true, steerAxis: 0, pulseTap: false },
      rig: moonRig,
      exercise: EXERCISES.deadlift,
      effectiveStrength: 1e23,
      gravityMode: 1.0,
      upgrades: defaultUpgrades(),
      hasHyperRebound: false,
      dt: 0.03,
      elapsedTime: Math.PI / (2 * 1.45), // sin = +1
    }).state.effectiveGravity;
    const g2 = stepLiftPhysics({
      state: createInitialPhysicsState(),
      input: { liftHeld: true, steerAxis: 0, pulseTap: false },
      rig: moonRig,
      exercise: EXERCISES.deadlift,
      effectiveStrength: 1e23,
      gravityMode: 1.0,
      upgrades: defaultUpgrades(),
      hasHyperRebound: false,
      dt: 0.03,
      elapsedTime: (3 * Math.PI) / (2 * 1.45), // sin = -1
    }).state.effectiveGravity;
    expect(g1).toBeGreaterThan(1.25);
    expect(g2).toBeLessThan(0.75);

    // solar_flare: heats fatigue faster AND grants 3x strength on lockout
    const sunRig = buildComputedRigFromWeight(WEIGHT_BY_ID['sun_star']);
    const balancedRig = buildComputedRigFromWeight(WEIGHT_BY_ID['iron_dumbbell']);
    const sunFatigue = stepLiftPhysics({
      state: { ...createInitialPhysicsState(), height: 0.3 },
      input: { liftHeld: true, steerAxis: 0, pulseTap: false },
      rig: sunRig,
      exercise: EXERCISES.squat,
      effectiveStrength: 1.989e30,
      gravityMode: 1.0,
      upgrades: defaultUpgrades(),
      hasHyperRebound: false,
      dt: 0.05,
      elapsedTime: 0.5,
    }).state.fatigue;
    const normalFatigue = stepLiftPhysics({
      state: { ...createInitialPhysicsState(), height: 0.3 },
      input: { liftHeld: true, steerAxis: 0, pulseTap: false },
      rig: balancedRig,
      exercise: EXERCISES.squat,
      effectiveStrength: 10,
      gravityMode: 1.0,
      upgrades: defaultUpgrades(),
      hasHyperRebound: false,
      dt: 0.05,
      elapsedTime: 0.5,
    }).state.fatigue;
    expect(sunFatigue).toBeGreaterThan(normalFatigue);

    // Verify 3x solar_flare reward in GameStore vs identical-area baseline
    const storeSun = new GameStore({ skipStorage: true });
    const dbgSun = storeSun.getDebugApi();
    dbgSun.jumpToArea(5);
    dbgSun.grantResources({ strength: 1e31 });
    storeSun.selectWeight('sun_star');
    const beforeSun = storeSun.getSave().strength;
    dbgSun.forceCompleteRep({ quality: 'good' });
    const sunGain = storeSun.getSave().strength - beforeSun;
    // sun_star (1.989e30) with solar_flare 3x reward yields much more than raw mass * 0.25
    expect(sunGain).toBeGreaterThan(WEIGHT_BY_ID['sun_star'].massKg * 0.9);

    // wave_roll & hydro_surge dynamically drive sloshOffset for 3D ship roll & dam surge hooks
    const shipRig = buildComputedRigFromWeight(WEIGHT_BY_ID['cargo_ship']);
    const damRig = buildComputedRigFromWeight(WEIGHT_BY_ID['hydro_dam']);
    let shipState = createInitialPhysicsState();
    let damState = createInitialPhysicsState();
    for (let i = 1; i <= 15; i++) {
      shipState = stepLiftPhysics({
        state: shipState,
        input: { liftHeld: true, steerAxis: 0, pulseTap: false },
        rig: shipRig,
        exercise: EXERCISES.deadlift,
        effectiveStrength: 5e7,
        gravityMode: 1.0,
        upgrades: defaultUpgrades(),
        hasHyperRebound: false,
        dt: 0.03,
        elapsedTime: i * 0.03,
      }).state;
      damState = stepLiftPhysics({
        state: damState,
        input: { liftHeld: true, steerAxis: 0, pulseTap: false },
        rig: damRig,
        exercise: EXERCISES.deadlift,
        effectiveStrength: 5e10,
        gravityMode: 1.0,
        upgrades: defaultUpgrades(),
        hasHyperRebound: false,
        dt: 0.03,
        elapsedTime: i * 0.03,
      }).state;
    }
    expect(Math.abs(shipState.sloshOffset)).toBeGreaterThan(0.05);
    expect(Math.abs(damState.sloshOffset)).toBeGreaterThan(0.05);
  });

  it('steps all 21 PhysicsTraits cleanly without NaN or Infinity', () => {
    const allTraits = [
      'balanced',
      'liquid_slosh',
      'elastic_whip',
      'offset_com',
      'rattling_cans',
      'suspension_bounce',
      'high_inertia',
      'spinning_gyro',
      'shifting_cargo',
      'pendulum_hook',
      'wave_roll',
      'top_heavy',
      'hydro_surge',
      'magma_pulse',
      'multi_chain',
      'crustal_snap',
      'tidal_drag',
      'ring_precession',
      'solar_flare',
      'ultra_dense',
      'galactic_vortex',
    ] as const;

    for (const trait of allTraits) {
      const rig = buildComputedRigFromWeight({
        ...WEIGHT_BY_ID['iron_dumbbell'],
        trait,
        massKg: 100,
      });
      let state = createInitialPhysicsState();
      for (let i = 0; i < 20; i++) {
        state = stepLiftPhysics({
          state,
          input: { liftHeld: true, steerAxis: 0.2, pulseTap: false },
          rig,
          exercise: EXERCISES.press,
          effectiveStrength: 150,
          gravityMode: 1.0,
          upgrades: defaultUpgrades(),
          hasHyperRebound: false,
          dt: 0.03,
          elapsedTime: i * 0.03,
        }).state;
      }
      expect(Number.isFinite(state.height)).toBe(true);
      expect(Number.isFinite(state.tiltAngle)).toBe(true);
      expect(Number.isFinite(state.effectiveGravity)).toBe(true);
    }
  });

  it('handles extreme cosmic mass (Spiral Galaxy 2.98e42 kg) with zero NaN or Infinity', () => {
    const galaxy = WEIGHT_BY_ID['spiral_galaxy'];
    const rig = buildComputedRigFromWeight(galaxy);
    let state = createInitialPhysicsState();

    for (let i = 0; i < 60; i++) {
      const res = stepLiftPhysics({
        state,
        input: { liftHeld: true, steerAxis: i % 2 === 0 ? 0.1 : -0.1, pulseTap: i === 40 },
        rig,
        exercise: EXERCISES.deadlift,
        effectiveStrength: 3.5e42,
        gravityMode: 2.5,
        upgrades: defaultUpgrades(),
        hasHyperRebound: true,
        dt: 0.04,
        elapsedTime: i * 0.04,
      });
      state = res.state;
      for (const value of Object.values(state)) {
        if (typeof value === 'number') {
          expect(Number.isFinite(value)).toBe(true);
        }
      }
    }

    const store = new GameStore({ skipStorage: true });
    const events: GameEvent[] = [];
    store.onEvent((e) => events.push(e));
    const dbg = store.getDebugApi();
    dbg.jumpToArea(5);
    dbg.grantResources({ strength: 4e42 });
    expect(store.selectWeight('spiral_galaxy')).toBe(true);
    dbg.forceCompleteRep({ quality: 'perfect' });

    expect(events.some((e) => e.type === 'cosmic_victory')).toBe(true);
    expect(Number.isFinite(store.getSave().strength)).toBe(true);
    expect(Number.isFinite(store.getBodyProfile().heroHeightMeters)).toBe(true);
  });
});

describe('Custom Rig Combiner', () => {
  it('supports Stack mode with tower synergy, raised CoM, and recipe matching', () => {
    const recipe = matchComboRecipe('stack', ['vending_machine', 'retro_fridge']);
    expect(recipe?.id).toBe('appliance_tower');

    const rig = buildComputedRigFromCustom({
      id: 'test_stack',
      name: '',
      mode: 'stack',
      itemIds: ['retro_fridge', 'vending_machine'],
    });
    const baseMass = WEIGHT_BY_ID['retro_fridge'].massKg + WEIGHT_BY_ID['vending_machine'].massKg;
    expect(rig.totalMassKg).toBeCloseTo(baseMass * 1.18, 2);
    expect(rig.effectiveComHeight).toBeGreaterThan(WEIGHT_BY_ID['vending_machine'].comHeight);
    expect(rig.balanceBonusMult).toBeGreaterThan(1.3);
    expect(rig.recipeId).toBe('appliance_tower');
  });

  it('supports Link mode for balanced barbell and asymmetric Chaos Rig (+60% muscle)', () => {
    const balanced = buildComputedRigFromCustom({
      id: 'bal_link',
      name: 'Balanced',
      mode: 'link',
      itemIds: ['water_jug_bar', 'water_jug_bar'],
    });
    expect(Math.abs(balanced.effectiveComOffset)).toBeLessThan(0.05);
    expect(balanced.effectiveFlexibility).toBeGreaterThanOrEqual(0.58);

    const chaos = buildComputedRigFromCustom({
      id: 'chaos_link',
      name: 'Chaos',
      mode: 'link',
      itemIds: ['iron_dumbbell', 'kei_truck'], // 10kg vs 2400kg
    });
    expect(chaos.effectiveComOffset).toBeGreaterThanOrEqual(0.14);
    expect(chaos.muscleBonusMult).toBeGreaterThanOrEqual(1.6);

    // Even when natural item offset opposes massRatio, Chaos Rig guarantees >= 0.14 offset & preserves 'chaos' quality
    const opposingChaos = buildComputedRigFromCustom({
      id: 'chaos_oppose',
      name: 'Opposing Chaos',
      mode: 'link',
      itemIds: ['iron_dumbbell', 'kei_truck'], // kei_truck has comOffset -0.14, opposing +massRatio
    });
    expect(Math.abs(opposingChaos.effectiveComOffset)).toBeGreaterThanOrEqual(0.14);
    const chaosRep = stepLiftPhysics({
      state: {
        ...createInitialPhysicsState(),
        height: 0.94,
        hasPeaked: true,
        lockoutWindow: 0.85,
        isHolding: true,
      },
      input: { liftHeld: false, steerAxis: 0, pulseTap: true },
      rig: opposingChaos,
      exercise: EXERCISES.deadlift,
      effectiveStrength: 5000,
      gravityMode: 1.0,
      upgrades: defaultUpgrades(),
      hasHyperRebound: false,
      dt: 0.02,
      elapsedTime: 1.0,
    }).repCompleted;
    expect(chaosRep?.quality).toBe('chaos');
  });

  it('supports Pack mode with Legacy Reuse Resonance and inherited bonusTraits', () => {
    const rig = buildComputedRigFromCustom({
      id: 'pack_ship',
      name: 'Packed Ship',
      mode: 'pack',
      itemIds: ['cargo_ship', 'vending_machine', 'water_jug_bar'],
    });

    const carrierMass = WEIGHT_BY_ID['cargo_ship'].massKg; // 2.9e7
    // Each packed item contributes at least 15% of carrier mass!
    expect(rig.totalMassKg).toBeCloseTo(carrierMass * 1.3, -2);
    expect(rig.primaryTrait).toBe('wave_roll');
    expect(rig.bonusTraits).toContain('rattling_cans');
    expect(rig.bonusTraits).toContain('liquid_slosh');
    expect(rig.recipeId).toBe('floating_vender_ship');
  });
});

describe('Progression, Economy, Anti-AFK Rules, Offline & Save/Load', () => {
  it('progresses smoothly across upgrades, abilities, body synergy, and mastery', () => {
    const store = new GameStore({ skipStorage: true });
    const dbg = store.getDebugApi();

    // First weight unlock (water_jug_bar at 24 str) reachable in ~10-15 reps from starter 12 str
    for (let i = 0; i < 12; i++) {
      dbg.forceCompleteRep({ quality: 'good' });
    }
    expect(store.getSave().unlockedWeightIds).toContain('water_jug_bar');

    // Upgrades & body synergy
    const beforeStr = store.getEffectiveStrength();
    expect(store.buyUpgrade('fiber_density')).toBe(true);
    expect(store.getEffectiveStrength()).toBeGreaterThan(beforeStr);

    const balancedMult = computeBodySynergyMult({ arms: 50, chest: 50, core: 50, legs: 50 });
    const skewedMult = computeBodySynergyMult({ arms: 200, chest: 2, core: 2, legs: 2 });
    expect(balancedMult).toBeGreaterThan(skewedMult);
  });

  it('enforces NO pure-AFK unlock rule: clones & offline never generate Pump Energy or Area unlocks', () => {
    const store = new GameStore({ skipStorage: true });
    const dbg = store.getDebugApi();
    dbg.grantResources({ strength: 5000, pumpEnergy: 50 });

    // Master iron_dumbbell up to Lv2 for automation
    for (let i = 0; i < 16; i++) {
      dbg.forceCompleteRep({ quality: 'normal' });
    }
    expect(store.isWeightAutomationReady('iron_dumbbell')).toBe(true);
    expect(store.unlockCloneSlot(0)).toBe(true);
    expect(store.assignCloneWeight(0, 'iron_dumbbell')).toBe(true);

    // Zero out pump energy and check clones cannot generate Pump or unlock Area 1
    store.getSave().pumpEnergy = 0;
    const prevMaxArea = store.getSave().maxUnlockedArea;
    for (let i = 0; i < 120; i++) {
      store.step(0.05);
    }
    expect(store.getSave().pumpEnergy).toBe(0);
    expect(store.getSave().maxUnlockedArea).toBe(prevMaxArea);

    // Offline 24h gets capped at 12h and grants Strength/Muscle + tonnage only, ZERO Pump!
    const tonnageBeforeOffline = store.getSave().records.totalTonnageKg;
    const offlineReport = dbg.simulateOfflineSeconds(24 * 3600);
    expect(offlineReport).not.toBeNull();
    expect(offlineReport!.cappedSeconds).toBe(OFFLINE_MAX_SECONDS);
    expect(offlineReport!.strengthGained).toBeGreaterThan(0);
    expect(offlineReport!.muscleGained).toBeGreaterThan(0);
    expect(store.getSave().records.totalTonnageKg).toBeGreaterThan(tonnageBeforeOffline);
    expect(store.getSave().pumpEnergy).toBe(0);
    expect(store.getSave().maxUnlockedArea).toBe(prevMaxArea);

    // Compute offline under 30s returns null
    const save = createInitialSaveData(10000);
    save.cloneSlots[0] = { unlocked: true, assignedWeightId: 'iron_dumbbell' };
    expect(computeOfflineReport(save, 10000 + 15000)).toBeNull();
  });

  it('refunds 100% trialPumpCost on cancel/fail, locks gravity to 1.0G during trials, guards equipment edits, and lets retro_fridge complete at 260 STR', () => {
    const store = new GameStore({ skipStorage: true });
    const dbg = store.getDebugApi();
    dbg.jumpToArea(0);
    store.getSave().maxUnlockedArea = 0;
    store.getSave().strength = 260;
    store.getSave().pumpEnergy = 30;
    store.getSave().abilities.push('dual_wield', 'gravity_control');
    store.setGravityMode(2.5);

    expect(store.startAreaTrial(1)).toBe(true);
    // Pump deducted while active, gravity forced to 1.0G, edits blocked
    expect(store.getSave().pumpEnergy).toBe(8);
    expect(store.getSave().gravityMode).toBe(1.0);
    expect(store.setOffhandWeight('iron_dumbbell')).toBe(false);
    expect(store.setGravityMode(2.5)).toBe(false);

    // Cancel refunds 100% of trialPumpCost (22) and restores 2.5G
    store.cancelAreaTrial();
    expect(store.getSave().pumpEnergy).toBe(30);
    expect(store.getSave().gravityMode).toBe(2.5);

    // Retry trial at 260 strength -> retro_fridge (280kg) is liftable via quick dip-rebound!
    expect(store.startAreaTrial(1)).toBe(true);
    let reps = 0;
    for (let cycle = 0; cycle < 4 && store.getActiveTrial(); cycle++) {
      store.setInput({ liftHeld: true, steerAxis: -0.7 });
      for (let i = 0; i < 6; i++) store.step(0.03);
      store.setInput({ liftHeld: false, steerAxis: -0.7 });
      for (let i = 0; i < 10; i++) store.step(0.03);
      store.setInput({ liftHeld: true, steerAxis: -0.7 });
      for (let i = 0; i < 55; i++) {
        store.step(0.03);
        if (store.getPhysics().height >= 0.89) {
          store.triggerLockoutTap();
          store.step(0.016);
          reps++;
          break;
        }
      }
    }
    expect(reps).toBeGreaterThanOrEqual(2);
    expect(store.getActiveTrial()).toBeNull();
    expect(store.getSave().maxUnlockedArea).toBe(1);
    expect(store.getSave().gravityMode).toBe(2.5);
  });

  it('scales Area 5 heroHeightMeters smoothly across 5.5e24..2.1e42 instead of saturating early', () => {
    const saveLow = createInitialSaveData();
    saveLow.currentArea = 5;
    saveLow.maxUnlockedArea = 5;
    saveLow.strength = 6e24;

    const saveMid = { ...saveLow, strength: 1e33 };
    const saveHigh = { ...saveLow, strength: 2.1e42 };

    const hLow = computeBodyVisualProfile(saveLow).heroHeightMeters;
    const hMid = computeBodyVisualProfile(saveMid).heroHeightMeters;
    const hHigh = computeBodyVisualProfile(saveHigh).heroHeightMeters;

    expect(hMid).toBeGreaterThan(hLow * 10);
    expect(hHigh).toBeGreaterThan(hMid * 10);
  });

  it('roundtrips SaveDataV1 cleanly via localStorage and supports Cosmic Prestige rebirth', () => {
    const storage = createMemoryStorage();
    const store1 = new GameStore({ storage, now: () => 1_000_000 });
    store1.getDebugApi().jumpToArea(5);
    store1.getDebugApi().grantResources({ strength: 5e42, pumpEnergy: 500 });
    store1.selectWeight('spiral_galaxy');
    store1.getDebugApi().forceCompleteRep({ quality: 'perfect' });
    store1.saveNow();

    const loaded = loadGameFromStorage(storage, 1_005_000);
    expect(loaded.version).toBe(1);
    expect(loaded.records.cosmicCleared).toBe(true);
    expect(loaded.maxUnlockedArea).toBe(5);

    // Prestige rebirth grants HyperCores and resets progress (including cosmicCleared for NG+) while keeping cores/perks
    const store2 = new GameStore({ storage, now: () => 1_005_000 });
    expect(store2.canPrestige()).toBe(true);
    const coresGained = store2.executePrestige();
    expect(coresGained).toBeGreaterThan(0);
    expect(store2.getSave().hyperCores).toBe(coresGained);
    expect(store2.getSave().maxUnlockedArea).toBe(0);
    expect(store2.getSave().records.prestigeCount).toBe(1);
    expect(store2.getSave().records.cosmicCleared).toBe(false);
    expect(store2.buyPrestigePerk('cosmic_seed')).toBe(true);
    expect(computeEffectiveStrength(store2.getSave())).toBeGreaterThan(20);

    // Verify manual saveGameToStorage helper
    const saved = saveGameToStorage(store2.getSave(), storage, 2_000_000);
    expect(saved.savedAt).toBe(2_000_000);
  });

  it('exports and imports checksummed Transfer Codes with Japanese custom rigs and cosmic numbers, rejecting tampered codes', () => {
    const storage1 = createMemoryStorage();
    const store1 = new GameStore({ storage: storage1, now: () => 5_000_000 });
    store1.getDebugApi().jumpToArea(4);
    store1.getDebugApi().grantResources({ strength: 8.5e24, muscleMass: 3.2e14, pumpEnergy: 777 });
    store1.equipCustomRig({
      id: 'jp_rig_1',
      name: '家電引っ越しタワー',
      mode: 'stack',
      itemIds: ['retro_fridge', 'vending_machine'],
    });
    store1.saveCustomRig({
      id: 'jp_rig_1',
      name: '家電引っ越しタワー',
      mode: 'stack',
      itemIds: ['retro_fridge', 'vending_machine'],
    });
    store1.getDebugApi().forceCompleteRep({ quality: 'perfect' });

    const code = store1.exportTransferCode();
    expect(code.startsWith('SGD1-')).toBe(true);

    // Tolerates whitespace / line breaks copied from chat/notes
    const wrappedCode = `${code.slice(0, 24)}\n  ${code.slice(24, 60)}\r\n${code.slice(60)} `;

    // Fresh device with empty storage
    const storage2 = createMemoryStorage();
    const store2 = new GameStore({ storage: storage2, now: () => 9_000_000 });
    expect(store2.getSave().currentArea).toBe(0);

    const preview = store2.previewTransferCode(wrappedCode);
    expect(preview.ok).toBe(true);

    const imported = store2.importTransferCode(wrappedCode);
    expect(imported.ok).toBe(true);
    expect(store2.getSave().currentArea).toBe(4);
    expect(store2.getSave().strength).toBeCloseTo(store1.getSave().strength, -18);
    expect(store2.getSave().pumpEnergy).toBe(store1.getSave().pumpEnergy);
    expect(store2.getSave().activeCustomRig?.name).toBe('家電引っ越しタワー');
    expect(store2.getSave().savedAt).toBe(9_000_000);

    // Persisted immediately into new device storage
    const reloaded = loadGameFromStorage(storage2, 9_001_000);
    expect(reloaded.currentArea).toBe(4);
    expect(reloaded.activeCustomRig?.name).toBe('家電引っ越しタワー');

    // Rejects tampered checksum, truncated string, and wrong prefix cleanly
    const tampered = `${code.slice(0, -1)}${code.endsWith('A') ? 'B' : 'A'}`;
    expect(store2.importTransferCode(tampered).ok).toBe(false);
    expect(store2.importTransferCode('INVALID-1234').ok).toBe(false);
    expect(store2.importTransferCode('   ').ok).toBe(false);
  });
});
