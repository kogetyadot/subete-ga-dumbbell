import './styles.css';
import { AREAS, EXERCISE_ORDER } from './data/catalog';
import { GameStore } from './engine/gameStore';
import { SceneManager } from './render/sceneManager';
import { SoundManager } from './audio/soundManager';
import { UIManager } from './ui/uiManager';
import type { GravityMode } from './types/game';

const GRAVITY_CYCLE: GravityMode[] = [0.5, 1.0, 2.5];

declare global {
  interface Window {
    __GAME_DEBUG__?: Record<string, unknown>;
  }
}

function bootstrap(): void {
  const canvasContainer = document.getElementById('canvas-container');
  const uiRoot = document.getElementById('ui-root');
  if (!canvasContainer || !uiRoot) {
    throw new Error('Missing #canvas-container or #ui-root');
  }

  const store = new GameStore();
  const sound = new SoundManager();
  const scene = new SceneManager(canvasContainer);

  // Sync saved sound preferences
  const initialSave = store.getSave();
  sound.setMuted(initialSave.soundMuted);
  sound.setVolumes(initialSave.bgmVolume, initialSave.sfxVolume);

  let isTitleMode = true;
  let isDrawerOpen = false;
  let lastTrack: 'gym' | 'cosmic' | null = null;
  let fpsSmooth = 60;
  let frameCount = 0;

  const syncBgmTrack = (): void => {
    const area = AREAS[store.getSave().currentArea] ?? AREAS[0];
    if (area.bgmTrack !== lastTrack) {
      lastTrack = area.bgmTrack;
      sound.setTrack(area.bgmTrack);
    }
  };

  const ui = new UIManager(uiRoot, store, sound, {
    onStartPlay: () => {
      isTitleMode = false;
      scene.setTitleShowcase(false);
      sound.unlock();
      syncBgmTrack();
    },
    onOpenTitle: () => {
      isTitleMode = true;
      isDrawerOpen = false;
      keysHeld.clear();
      keyboardLiftHeld = false;
      stagePointerDown = false;
      stagePointerSteer = 0;
      store.setInput({ liftHeld: false, steerAxis: 0 });
      scene.setTitleShowcase(true);
    },
    onDrawerChange: (open: boolean) => {
      isDrawerOpen = open;
    },
    getPopupAnchor: () => scene.getProjectedPopupAnchor(),
  });

  scene.setTitleShowcase(true);

  // Subscribe to simulation events -> drive 3D VFX, Audio SFX, and UI Popups/Toasts
  store.onEvent((ev) => {
    const rig = store.getActiveRig();
    const areaId = store.getSave().currentArea;
    scene.handleGameEvent(ev, rig);
    sound.playGameEvent(ev, areaId, rig);
    ui.handleGameEvent(ev);
    if (ev.type === 'area_unlocked' || ev.type === 'prestige_complete') {
      syncBgmTrack();
    }
  });

  store.onStateChange(() => {
    const s = store.getSave();
    sound.setMuted(s.soundMuted);
    sound.setVolumes(s.bgmVolume, s.sfxVolume);
    if (!isTitleMode) {
      syncBgmTrack();
    }
  });

  // ================= Keyboard & Stage Pointer Controls =================
  const keysHeld = new Set<string>();
  let stagePointerDown = false;
  let stagePointerStartX = 0;
  let stagePointerStartMs = 0;
  let stagePointerSteer = 0;
  let keyboardLiftHeld = false;

  const syncUnifiedInput = (): void => {
    const left = keysHeld.has('KeyA') || keysHeld.has('ArrowLeft');
    const right = keysHeld.has('KeyD') || keysHeld.has('ArrowRight');
    const kbSteer = (right ? 1 : 0) - (left ? 1 : 0);
    const steer = kbSteer !== 0 ? kbSteer : stagePointerDown ? stagePointerSteer : 0;
    const held = keyboardLiftHeld || stagePointerDown;
    store.setInput({ liftHeld: held, steerAxis: steer });
  };

  const isInteractiveTarget = (target: EventTarget | null): boolean => {
    if (!(target instanceof HTMLElement)) return false;
    return Boolean(target.closest('button, input, select, textarea, a, .drawer-panel, .modal-card'));
  };

  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
      return;
    }

    if (isTitleMode) {
      const transferModal = document.getElementById('modal-transfer');
      if (transferModal && !transferModal.classList.contains('hidden')) {
        if (e.code === 'Escape') {
          transferModal.classList.add('hidden');
        }
        return;
      }
      if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault();
        const btn = document.getElementById('btn-start-game');
        btn?.click();
      }
      return;
    }

    sound.unlock();

    if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
      e.preventDefault();
      if (!e.repeat) {
        keyboardLiftHeld = true;
        syncUnifiedInput();
      }
      return;
    }

    if (e.code === 'KeyA' || e.code === 'ArrowLeft' || e.code === 'KeyD' || e.code === 'ArrowRight') {
      e.preventDefault();
      keysHeld.add(e.code);
      syncUnifiedInput();
      return;
    }

    if (!e.repeat) {
      if (e.code === 'Digit1') {
        store.selectExercise(EXERCISE_ORDER[0]);
        sound.playUiClick('tap');
      } else if (e.code === 'Digit2') {
        store.selectExercise(EXERCISE_ORDER[1]);
        sound.playUiClick('tap');
      } else if (e.code === 'Digit3') {
        store.selectExercise(EXERCISE_ORDER[2]);
        sound.playUiClick('tap');
      } else if (e.code === 'Digit4') {
        store.selectExercise(EXERCISE_ORDER[3]);
        sound.playUiClick('tap');
      } else if (e.code === 'KeyG') {
        const save = store.getSave();
        if (save.abilities.includes('gravity_control')) {
          const idx = GRAVITY_CYCLE.indexOf(save.gravityMode);
          const next = GRAVITY_CYCLE[(idx + 1) % GRAVITY_CYCLE.length];
          store.setGravityMode(next);
          sound.playUiClick('confirm');
        }
      } else if (e.code === 'KeyQ' || e.code === 'KeyE') {
        if (store.activateLimitBreak()) {
          sound.playUiClick('confirm');
        }
      } else if (e.code === 'KeyM') {
        const nextMuted = !store.getSave().soundMuted;
        store.setSoundSettings({ soundMuted: nextMuted });
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
      if (keyboardLiftHeld) {
        keyboardLiftHeld = false;
        const p = store.getPhysics();
        if (!stagePointerDown && p.lockoutWindow > 0.15) {
          store.triggerLockoutTap();
        }
        syncUnifiedInput();
      }
      return;
    }

    if (e.code === 'KeyA' || e.code === 'ArrowLeft' || e.code === 'KeyD' || e.code === 'ArrowRight') {
      keysHeld.delete(e.code);
      syncUnifiedInput();
    }
  });

  window.addEventListener('blur', () => {
    keysHeld.clear();
    keyboardLiftHeld = false;
    stagePointerDown = false;
    stagePointerSteer = 0;
    store.setInput({ liftHeld: false, steerAxis: 0 });
  });

  // Direct stage pointer hold + horizontal drag steering
  canvasContainer.addEventListener('pointerdown', (e) => {
    if (isTitleMode || isInteractiveTarget(e.target)) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    sound.unlock();
    stagePointerDown = true;
    stagePointerStartX = e.clientX;
    stagePointerStartMs = performance.now();
    stagePointerSteer = 0;
    canvasContainer.setPointerCapture?.(e.pointerId);
    syncUnifiedInput();
  });

  canvasContainer.addEventListener('pointermove', (e) => {
    if (!stagePointerDown || isTitleMode) return;
    const dx = e.clientX - stagePointerStartX;
    stagePointerSteer = Math.max(-1, Math.min(1, dx / 70));
    syncUnifiedInput();
  });

  const endStagePointer = (): void => {
    if (!stagePointerDown) return;
    stagePointerDown = false;
    stagePointerSteer = 0;
    const heldMs = performance.now() - stagePointerStartMs;
    const p = store.getPhysics();
    if (!keyboardLiftHeld && p.lockoutWindow > 0.15) {
      store.triggerLockoutTap();
    } else if (!keyboardLiftHeld && heldMs < 320 && p.height < 0.38 && !p.hasPeaked && !p.featherweightMode) {
      ui.showHoldNudge();
    }
    syncUnifiedInput();
  };

  canvasContainer.addEventListener('pointerup', endStagePointer);
  canvasContainer.addEventListener('pointercancel', endStagePointer);

  window.addEventListener('resize', () => {
    scene.resize();
  });

  let dirtyPlaySave = false;
  let unloadSaveSuspended = false;

  const flushSave = (): void => {
    if (unloadSaveSuspended || !dirtyPlaySave || isTitleMode) return;
    dirtyPlaySave = false;
    store.saveNow();
  };
  window.addEventListener('beforeunload', flushSave);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushSave();
    }
  });

  // Expose debug/telemetry interface for automated verification
  window.__GAME_DEBUG__ = {
    store: store.getDebugApi(),
    actions: {
      selectWeight: (id: string) => store.selectWeight(id),
      setOffhandWeight: (id: string | null) => store.setOffhandWeight(id),
      unlockAbility: (id: Parameters<typeof store.unlockAbility>[0]) => store.unlockAbility(id),
      unlockCloneSlot: (idx: number) => store.unlockCloneSlot(idx),
      assignCloneWeight: (idx: number, id: string | null) => store.assignCloneWeight(idx, id),
      equipCustomRig: (cfg: Parameters<typeof store.equipCustomRig>[0]) => store.equipCustomRig(cfg),
      saveNow: () => {
        dirtyPlaySave = false;
        store.saveNow();
      },
      pauseBeforeUnloadSave: () => {
        unloadSaveSuspended = true;
        dirtyPlaySave = false;
      },
    },
    getAudioStatus: () => sound.getAudioStatus(),
    getPerf: () => ({ fps: Math.round(fpsSmooth), frames: frameCount }),
    isTitleMode: () => isTitleMode,
    getPopupAnchor: () => scene.getProjectedPopupAnchor(),
  };

  // ================= Main Animation Loop =================
  let lastTime = performance.now();

  const tick = (now: number): void => {
    const rawDt = Math.max(0.001, (now - lastTime) / 1000);
    lastTime = now;
    const dt = Math.min(rawDt, 0.05);

    frameCount += 1;
    fpsSmooth = fpsSmooth * 0.92 + (1 / rawDt) * 0.08;

    if (!isTitleMode) {
      store.step(dt);
      if (!unloadSaveSuspended) {
        dirtyPlaySave = true;
      }
      sound.updateContinuous(store.getPhysics(), store.getSave().currentArea);
    }

    const activeSave = store.getSave();
    scene.update(dt, {
      save: activeSave,
      physics: store.getPhysics(),
      rig: store.getActiveRig(),
      body: store.getBodyProfile(),
      clones: store.getCloneSlots(),
      titleMode: isTitleMode,
      drawerOpen: isDrawerOpen,
    });

    ui.renderFrame(dt);

    requestAnimationFrame(tick);
  };

  requestAnimationFrame(tick);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
