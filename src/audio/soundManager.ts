import type {
  AreaId,
  ComputedRig,
  GameEvent,
  PhysicsLiftState,
  RepQuality,
} from '../types/game';
import type { ISoundManager } from '../types/interfaces';

type BgmTrack = 'gym' | 'cosmic';

interface ContinuousRigNodes {
  oscLow: OscillatorNode;
  oscStrain: OscillatorNode;
  filter: BiquadFilterNode;
  gain: GainNode;
}

const BGM_URLS: Record<BgmTrack, string> = {
  gym: './assets/audio/bgm_gym.mp3',
  cosmic: './assets/audio/bgm_cosmic.mp3',
};

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

export class SoundManager implements ISoundManager {
  private ctx: AudioContext | null = null;
  private sfxMaster: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private continuousNodes: ContinuousRigNodes | null = null;

  private unlocked = false;
  private muted = false;
  private bgmVolume = 0.55;
  private sfxVolume = 0.75;

  private currentTrack: BgmTrack | null = null;
  private desiredTrack: BgmTrack = 'gym';
  private bgmElements: Partial<Record<BgmTrack, HTMLAudioElement>> = {};
  private trackFadeWeights: Record<BgmTrack, number> = { gym: 0, cosmic: 0 };
  private fadeTimer: number | null = null;

  private lastAutoRepTime = 0;
  private lastUiClickTime = 0;

  public unlock(): void {
    this.unlocked = true;
    this.ensureAudioContext();

    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    if (this.currentTrack === null) {
      this.currentTrack = this.desiredTrack;
    }
    this.startActiveBgmPlayback();
  }

  public setMuted(muted: boolean): void {
    this.muted = Boolean(muted);
    this.applyBgmVolumes();
    if (this.ctx && this.sfxMaster) {
      const now = this.ctx.currentTime;
      this.sfxMaster.gain.setTargetAtTime(this.muted ? 0 : this.sfxVolume, now, 0.02);
    }
    if (this.muted && this.continuousNodes && this.ctx) {
      this.continuousNodes.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03);
    }
    if (!this.muted && this.unlocked) {
      this.startActiveBgmPlayback();
    }
  }

  public setVolumes(bgm: number, sfx: number): void {
    this.bgmVolume = clamp01(bgm);
    this.sfxVolume = clamp01(sfx);
    this.applyBgmVolumes();
    if (this.ctx && this.sfxMaster) {
      const now = this.ctx.currentTime;
      this.sfxMaster.gain.setTargetAtTime(this.muted ? 0 : this.sfxVolume, now, 0.02);
    }
  }

  public setTrack(track: BgmTrack): void {
    this.desiredTrack = track;
    const prev = this.currentTrack;
    this.currentTrack = track;

    this.ensureBgmElements();

    if (!this.unlocked) {
      this.clearFadeTimer();
      this.trackFadeWeights = { gym: 0, cosmic: 0 };
      this.applyBgmVolumes();
      return;
    }

    if (prev === null || prev === track) {
      this.startActiveBgmPlayback();
      return;
    }

    const nextEl = this.bgmElements[track];
    if (nextEl && nextEl.paused) {
      nextEl.play().catch(() => {});
    }

    this.startCrossfade(track);
  }

  public playGameEvent(ev: GameEvent, areaId: AreaId, rig: ComputedRig): void {
    if (this.muted || !this.unlocked) return;
    const ctx = this.ensureAudioContext();
    if (!ctx || !this.sfxMaster) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const massKg = ev.type === 'rep_complete' ? ev.massKg : rig.totalMassKg;
    const scale = this.computeScaleProfile(areaId, massKg);

    switch (ev.type) {
      case 'rep_complete':
        this.playRepComplete(ctx, ev.quality, ev.combo, ev.isCritical, ev.droppedCan, areaId, scale);
        break;
      case 'momentum_bounce':
        this.playMomentumBounce(ctx, ev.power, areaId, scale);
        break;
      case 'drop_crash':
        this.playDropCrash(ctx, ev.intensity, areaId, scale);
        break;
      case 'fever_start':
        this.playFeverStart(ctx, areaId);
        break;
      case 'limit_break_start':
        this.playLimitBreakStart(ctx, scale);
        break;
      case 'mastery_up':
        this.playMasteryUp(ctx, ev.level);
        break;
      case 'weight_unlocked':
        this.playRecipeDiscovered(ctx);
        break;
      case 'recipe_discovered':
        this.playRecipeDiscovered(ctx);
        break;
      case 'area_unlocked':
        this.playBrassFanfare(ctx, areaId, true);
        break;
      case 'trial_started':
        this.playTrialStarted(ctx, areaId);
        break;
      case 'trial_success':
        this.playBrassFanfare(ctx, areaId, false);
        break;
      case 'trial_failed':
        this.playTrialFailed(ctx);
        break;
      case 'ability_unlocked':
        this.playAbilityUnlocked(ctx);
        break;
      case 'challenge_completed':
        this.playChallengeCompleted(ctx);
        break;
      case 'upgrade_bought':
        this.playUpgradeBought(ctx, ev.level);
        break;
      case 'cosmic_victory':
        this.playCosmicVictory(ctx);
        break;
      case 'prestige_complete':
        this.playPrestigeComplete(ctx);
        break;
      case 'auto_rep':
        this.playAutoRep(ctx, scale);
        break;
    }
  }

  public updateContinuous(physics: PhysicsLiftState, areaId: AreaId): void {
    if (!this.unlocked || this.muted || !this.ctx || !this.sfxMaster) {
      if (this.continuousNodes && this.ctx) {
        this.continuousNodes.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
      }
      return;
    }

    if (this.ctx.state !== 'running') return;

    const active = physics.isHolding && !physics.isDropping && physics.height > 0.02;
    if (!active) {
      if (this.continuousNodes) {
        this.continuousNodes.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
      }
      return;
    }

    const nodes = this.ensureContinuousNodes(this.ctx);
    if (!nodes) return;

    const now = this.ctx.currentTime;
    const loadNorm = clamp01((physics.loadRatio - 0.18) / 1.25);
    const tremor = clamp01(physics.tremor);
    const tiltFactor = clamp01(Math.abs(physics.tiltAngle) / Math.max(0.15, physics.failAngle));
    const strain = clamp01(loadNorm * 0.65 + tremor * 0.25 + tiltFactor * 0.3);

    const areaShift = 1 - areaId * 0.09;
    const baseFreq = (48 + strain * 34 + physics.height * 16) * areaShift;
    const harmonicFreq = baseFreq * (2 + Math.abs(physics.barFlex) * 0.25 + tremor * 0.15);
    const cutoff = 120 + strain * 420 + (areaId >= 4 ? 180 : 0);
    const targetGain = 0.012 + strain * 0.052;

    nodes.oscLow.frequency.setTargetAtTime(Math.max(28, baseFreq), now, 0.06);
    nodes.oscStrain.frequency.setTargetAtTime(Math.max(52, harmonicFreq), now, 0.06);
    nodes.filter.frequency.setTargetAtTime(cutoff, now, 0.06);
    nodes.gain.gain.setTargetAtTime(targetGain, now, 0.06);
  }

  public playUiClick(kind: 'tap' | 'confirm' | 'error' | 'drawer' = 'tap'): void {
    if (this.muted || !this.unlocked) return;
    const ctx = this.ensureAudioContext();
    if (!ctx || !this.sfxMaster) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const nowMs = performance.now();
    if (nowMs - this.lastUiClickTime < 28) return;
    this.lastUiClickTime = nowMs;

    const now = ctx.currentTime;
    if (kind === 'error') {
      this.playTone(ctx, 'sawtooth', 195, 125, now, 0.12, 0.14, 700);
      return;
    }
    if (kind === 'confirm') {
      this.playTone(ctx, 'triangle', 620, 740, now, 0.065, 0.13);
      this.playTone(ctx, 'triangle', 930, 930, now + 0.045, 0.09, 0.14);
      return;
    }
    if (kind === 'drawer') {
      this.playFilteredNoise(ctx, now, 0.08, 900, 2400, 0.07, 'bandpass');
      this.playTone(ctx, 'sine', 420, 620, now, 0.06, 0.08);
      return;
    }
    this.playTone(ctx, 'triangle', 680, 940, now, 0.038, 0.1);
  }

  public getAudioStatus(): {
    unlocked: boolean;
    muted: boolean;
    currentTrack: string | null;
    bgmPlaying: boolean;
    bgmReadyState: number;
  } {
    const activeEl = this.currentTrack ? this.bgmElements[this.currentTrack] : undefined;
    return {
      unlocked: this.unlocked,
      muted: this.muted,
      currentTrack: this.currentTrack,
      bgmPlaying: !this.muted && Boolean(activeEl && !activeEl.paused && !activeEl.ended),
      bgmReadyState: activeEl ? activeEl.readyState : 0,
    };
  }

  // =========================================================================
  // BGM Management
  // =========================================================================

  private ensureBgmElements(): void {
    if (typeof Audio === 'undefined') return;
    for (const track of ['gym', 'cosmic'] as const) {
      if (this.bgmElements[track]) continue;
      try {
        const audio = new Audio(BGM_URLS[track]);
        audio.loop = true;
        audio.preload = 'auto';
        audio.volume = 0;
        audio.addEventListener('error', () => {
          // Suppress uncaught media errors in headless/offline environments
        });
        this.bgmElements[track] = audio;
      } catch {
        // Ignore environments without HTMLAudio support
      }
    }
  }

  private clearFadeTimer(): void {
    if (this.fadeTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.fadeTimer);
      this.fadeTimer = null;
    }
  }

  private startActiveBgmPlayback(): void {
    this.ensureBgmElements();
    const track = this.currentTrack ?? this.desiredTrack;
    this.currentTrack = track;
    const el = this.bgmElements[track];
    this.applyBgmVolumes();
    if (el && el.paused) {
      el.play().catch(() => {});
    }
    if (this.trackFadeWeights[track] < 0.99) {
      this.startCrossfade(track);
    }
  }

  private startCrossfade(target: BgmTrack): void {
    if (typeof window === 'undefined') return;
    this.clearFadeTimer();

    const other: BgmTrack = target === 'gym' ? 'cosmic' : 'gym';
    const startTarget = this.trackFadeWeights[target];
    const startOther = this.trackFadeWeights[other];
    const durationMs = 850;
    const startMs = performance.now();

    this.fadeTimer = window.setInterval(() => {
      const t = clamp01((performance.now() - startMs) / durationMs);
      const eased = t * t * (3 - 2 * t);
      this.trackFadeWeights[target] = startTarget + (1 - startTarget) * eased;
      this.trackFadeWeights[other] = startOther * (1 - eased);
      this.applyBgmVolumes();

      if (t >= 1) {
        this.clearFadeTimer();
        const otherEl = this.bgmElements[other];
        if (otherEl && !otherEl.paused) {
          otherEl.pause();
        }
      }
    }, 30);
  }

  private applyBgmVolumes(): void {
    const master = this.muted ? 0 : this.bgmVolume;
    for (const track of ['gym', 'cosmic'] as const) {
      const el = this.bgmElements[track];
      if (!el) continue;
      el.volume = clamp01(master * this.trackFadeWeights[track]);
    }
  }

  // =========================================================================
  // Web Audio Context & Primitives
  // =========================================================================

  private ensureAudioContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof window === 'undefined') return null;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    try {
      const ctx = new AudioCtx();
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.16;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : this.sfxVolume;

      master.connect(compressor);
      compressor.connect(ctx.destination);

      this.ctx = ctx;
      this.sfxMaster = master;
      this.noiseBuffer = this.createNoiseBuffer(ctx);
      return ctx;
    } catch {
      return null;
    }
  }

  private ensureContinuousNodes(ctx: AudioContext): ContinuousRigNodes | null {
    if (this.continuousNodes) return this.continuousNodes;
    if (!this.sfxMaster) return null;
    try {
      const oscLow = ctx.createOscillator();
      oscLow.type = 'triangle';
      oscLow.frequency.value = 55;

      const oscStrain = ctx.createOscillator();
      oscStrain.type = 'sawtooth';
      oscStrain.frequency.value = 110;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 220;
      filter.Q.value = 2.4;

      const gain = ctx.createGain();
      gain.gain.value = 0;

      oscLow.connect(filter);
      oscStrain.connect(filter);
      filter.connect(gain);
      gain.connect(this.sfxMaster);

      oscLow.start();
      oscStrain.start();

      this.continuousNodes = { oscLow, oscStrain, filter, gain };
      return this.continuousNodes;
    } catch {
      return null;
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const sampleRate = ctx.sampleRate || 44100;
    const length = Math.floor(sampleRate * 1.5);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.04 * white) / 1.04;
      data[i] = white * 0.55 + lastOut * 1.6;
    }
    return buffer;
  }

  private computeScaleProfile(
    areaId: AreaId,
    massKg: number
  ): { massNorm: number; pitchScale: number; subPunch: number; cosmicBlend: number } {
    const massLog = Math.log10(Math.max(10, massKg));
    const massNorm = clamp01((massLog - 1) / 41);
    const areaNorm = areaId / 5;
    const pitchScale = 1.05 - massNorm * 0.52 - areaNorm * 0.12;
    const subPunch = 0.16 + massNorm * 0.52 + areaNorm * 0.32;
    const cosmicBlend = clamp01((areaId - 2.5) / 2.5);
    return { massNorm, pitchScale: Math.max(0.38, pitchScale), subPunch, cosmicBlend };
  }

  private playTone(
    ctx: AudioContext,
    type: OscillatorType,
    freqStart: number,
    freqEnd: number,
    startTime: number,
    duration: number,
    peakGain: number,
    lowpassHz?: number
  ): void {
    if (!this.sfxMaster) return;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freqStart), startTime);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), startTime + duration);
    }

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.012, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    if (lowpassHz) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(lowpassHz, startTime);
      osc.connect(filter);
      filter.connect(gain);
    } else {
      osc.connect(gain);
    }

    gain.connect(this.sfxMaster);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  private playFilteredNoise(
    ctx: AudioContext,
    startTime: number,
    duration: number,
    freqStart: number,
    freqEnd: number,
    peakGain: number,
    filterType: BiquadFilterType = 'lowpass'
  ): void {
    if (!this.sfxMaster || !this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(Math.max(30, freqStart), startTime);
    if (freqEnd !== freqStart) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), startTime + duration);
    }
    filter.Q.value = filterType === 'bandpass' ? 2.2 : 0.9;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxMaster);
    src.start(startTime);
    src.stop(startTime + duration + 0.02);
  }

  // =========================================================================
  // Event SFX Synthesizers
  // =========================================================================

  private playRepComplete(
    ctx: AudioContext,
    quality: RepQuality,
    combo: number,
    isCritical: boolean,
    droppedCan: boolean,
    areaId: AreaId,
    scale: { massNorm: number; pitchScale: number; subPunch: number; cosmicBlend: number }
  ): void {
    const now = ctx.currentTime;
    const comboSemitones = Math.min(combo, 16) * 0.45;
    const comboMult = Math.pow(2, comboSemitones / 12);

    // 1. Area-scaled physical lockout body
    if (areaId <= 1) {
      // Crisp iron clank + gym rack snap
      const clankFreq = 980 * scale.pitchScale;
      this.playTone(ctx, 'triangle', clankFreq, clankFreq * 0.72, now, 0.11, 0.2);
      this.playTone(ctx, 'square', clankFreq * 1.48, clankFreq * 1.32, now, 0.06, 0.09, 2600);
      this.playTone(ctx, 'sine', 130 * scale.pitchScale, 54, now, 0.12, 0.18 * scale.subPunch);
    } else if (areaId <= 3) {
      // Deep hydraulic thud + resonant steel ring
      const steelFreq = 520 * scale.pitchScale;
      this.playTone(ctx, 'sine', 115 * scale.pitchScale, 36, now, 0.24, 0.32 * scale.subPunch);
      this.playTone(ctx, 'sawtooth', steelFreq, steelFreq * 0.94, now, 0.18, 0.11, 1400);
      this.playFilteredNoise(ctx, now, 0.14, 1400, 320, 0.16, 'bandpass');
    } else {
      // Seismic planetary sub-lock + crystalline cosmic resonance
      this.playTone(ctx, 'sine', 96 * scale.pitchScale, 28, now, 0.36, 0.42 * scale.subPunch);
      this.playTone(ctx, 'triangle', 660 * comboMult, 1320 * comboMult, now, 0.28, 0.11);
      this.playTone(ctx, 'sine', 990 * comboMult, 1485 * comboMult, now + 0.02, 0.32, 0.09);
      this.playFilteredNoise(ctx, now, 0.22, 650, 180, 0.18, 'lowpass');
    }

    // 2. Quality reward chime
    if (quality === 'perfect') {
      const root = 523.25 * comboMult;
      this.playTone(ctx, 'triangle', root, root, now, 0.16, 0.18);
      this.playTone(ctx, 'triangle', root * 1.25, root * 1.25, now + 0.045, 0.18, 0.18);
      this.playTone(ctx, 'sine', root * 1.5, root * 1.5, now + 0.09, 0.26, 0.2);
    } else if (quality === 'good') {
      const root = 440 * comboMult;
      this.playTone(ctx, 'triangle', root, root, now, 0.14, 0.15);
      this.playTone(ctx, 'sine', root * 1.5, root * 1.5, now + 0.05, 0.18, 0.14);
    } else if (quality === 'feather') {
      this.playTone(ctx, 'sine', 780 * comboMult, 1560 * comboMult, now, 0.14, 0.17);
      this.playFilteredNoise(ctx, now, 0.12, 1600, 4200, 0.09, 'bandpass');
    } else if (quality === 'chaos') {
      const root = 392 * comboMult;
      this.playTone(ctx, 'sawtooth', root, root * 1.414, now, 0.14, 0.12, 2200);
      this.playTone(ctx, 'triangle', root * 1.75, root * 2.1, now + 0.05, 0.18, 0.15);
    } else {
      const root = 330 * comboMult;
      this.playTone(ctx, 'triangle', root, root * 1.12, now, 0.11, 0.12);
    }

    // 3. Critical hit brass accent
    if (isCritical) {
      this.playTone(ctx, 'sawtooth', 261.6 * comboMult, 261.6 * comboMult, now, 0.24, 0.12, 1900);
      this.playTone(ctx, 'sawtooth', 392 * comboMult, 392 * comboMult, now + 0.02, 0.24, 0.11, 2200);
    }

    // 4. Vending machine / energy can drop bonus clink
    if (droppedCan) {
      this.playFilteredNoise(ctx, now + 0.06, 0.045, 2200, 4800, 0.11, 'bandpass');
      this.playTone(ctx, 'sine', 1980, 1940, now + 0.09, 0.09, 0.14);
      this.playTone(ctx, 'sine', 2460, 2410, now + 0.15, 0.11, 0.12);
    }
  }

  private playMomentumBounce(
    ctx: AudioContext,
    power: number,
    areaId: AreaId,
    scale: { pitchScale: number; subPunch: number }
  ): void {
    const now = ctx.currentTime;
    const p = clamp01(power);
    const startHz = (areaId >= 4 ? 95 : 155) * scale.pitchScale;
    const endHz = startHz * (2.1 + p * 1.2);

    // Elastic spring twang + upward whoosh
    this.playTone(ctx, 'triangle', startHz, endHz, now, 0.19, 0.22);
    this.playTone(ctx, 'sine', startHz * 1.5, endHz * 1.35, now + 0.02, 0.17, 0.14);
    this.playFilteredNoise(ctx, now, 0.16, 360, 1800 + p * 1200, 0.11, 'bandpass');
  }

  private playDropCrash(
    ctx: AudioContext,
    intensity: number,
    areaId: AreaId,
    scale: { pitchScale: number; subPunch: number }
  ): void {
    const now = ctx.currentTime;
    const hit = 0.45 + clamp01(intensity) * 0.55;

    // Floor impact thud scaled from iron clank -> seismic boom
    const subStart = (areaId >= 4 ? 85 : areaId >= 2 ? 110 : 145) * scale.pitchScale;
    const dur = 0.26 + areaId * 0.07;

    this.playTone(ctx, 'sine', subStart, 24, now, dur, 0.42 * hit * (0.65 + scale.subPunch * 0.5));
    this.playTone(ctx, 'triangle', subStart * 1.6, 42, now, dur * 0.7, 0.22 * hit);

    if (areaId <= 1) {
      // Metallic rack bounce clank
      this.playTone(ctx, 'square', 640 * scale.pitchScale, 320, now, 0.12, 0.13 * hit, 1800);
      this.playTone(ctx, 'triangle', 890 * scale.pitchScale, 510, now + 0.07, 0.09, 0.09 * hit);
      this.playFilteredNoise(ctx, now, 0.18, 1600, 260, 0.2 * hit, 'lowpass');
    } else if (areaId <= 3) {
      // Industrial ground crack
      this.playFilteredNoise(ctx, now, 0.34, 1100, 140, 0.3 * hit, 'lowpass');
      this.playTone(ctx, 'sawtooth', 180 * scale.pitchScale, 48, now, 0.26, 0.16 * hit, 750);
    } else {
      // Planetary/seismic shockwave
      this.playFilteredNoise(ctx, now, 0.55, 850, 75, 0.38 * hit, 'lowpass');
      this.playTone(ctx, 'sawtooth', 120 * scale.pitchScale, 30, now, 0.45, 0.22 * hit, 480);
    }
  }

  private playFeverStart(ctx: AudioContext, areaId: AreaId): void {
    const now = ctx.currentTime;
    const notes = areaId >= 3 ? [440, 554.37, 659.25, 880, 1108.73] : [392, 493.88, 587.33, 783.99, 987.77];
    notes.forEach((hz, idx) => {
      const t = now + idx * 0.055;
      this.playTone(ctx, 'sawtooth', hz, hz * 1.01, t, 0.34, 0.11, 2600);
      this.playTone(ctx, 'triangle', hz * 2, hz * 2, t, 0.3, 0.09);
    });
    this.playFilteredNoise(ctx, now, 0.28, 600, 3800, 0.12, 'bandpass');
  }

  private playLimitBreakStart(
    ctx: AudioContext,
    scale: { pitchScale: number; subPunch: number }
  ): void {
    const now = ctx.currentTime;
    // Cosmic bass drop
    this.playTone(ctx, 'sine', 165 * scale.pitchScale, 28, now, 0.72, 0.48);
    this.playTone(ctx, 'sawtooth', 110, 36, now, 0.55, 0.18, 420);
    this.playFilteredNoise(ctx, now, 0.45, 1800, 120, 0.24, 'lowpass');

    // Choir / cosmic shimmer chord
    const chord = [261.63, 392.0, 523.25, 659.25, 783.99, 1046.5];
    chord.forEach((hz, i) => {
      this.playTone(ctx, i % 2 === 0 ? 'triangle' : 'sine', hz * 0.99, hz * 1.005, now + 0.08, 0.78, 0.085);
    });
  }

  private playMasteryUp(ctx: AudioContext, level: number): void {
    const now = ctx.currentTime;
    const shift = Math.pow(2, Math.min(level, 10) * 0.02);
    const seq = [523.25, 659.25, 783.99, 1046.5];
    seq.forEach((hz, idx) => {
      this.playTone(ctx, 'triangle', hz * shift, hz * shift, now + idx * 0.06, 0.22, 0.16);
    });
  }

  private playRecipeDiscovered(ctx: AudioContext): void {
    const now = ctx.currentTime;
    const seq = [440, 554.37, 659.25, 830.61, 1108.73];
    seq.forEach((hz, idx) => {
      this.playTone(ctx, 'sine', hz, hz, now + idx * 0.07, 0.26, 0.16);
      this.playTone(ctx, 'triangle', hz * 0.5, hz * 0.5, now + idx * 0.07, 0.22, 0.09);
    });
  }

  private playBrassFanfare(ctx: AudioContext, areaId: AreaId, isAreaUnlock: boolean): void {
    const now = ctx.currentTime;
    const root = areaId >= 4 ? 293.66 : 261.63;
    const pattern = isAreaUnlock
      ? [
          { mult: 1, delay: 0, dur: 0.16 },
          { mult: 1.25, delay: 0.12, dur: 0.16 },
          { mult: 1.5, delay: 0.24, dur: 0.18 },
          { mult: 2.0, delay: 0.38, dur: 0.58 },
        ]
      : [
          { mult: 1, delay: 0, dur: 0.14 },
          { mult: 1.5, delay: 0.11, dur: 0.16 },
          { mult: 2.0, delay: 0.24, dur: 0.48 },
        ];

    for (const n of pattern) {
      const hz = root * n.mult;
      this.playTone(ctx, 'sawtooth', hz, hz, now + n.delay, n.dur, 0.14, 2100);
      this.playTone(ctx, 'sawtooth', hz * 1.006, hz * 1.006, now + n.delay, n.dur, 0.1, 2100);
      this.playTone(ctx, 'triangle', hz * 0.5, hz * 0.5, now + n.delay, n.dur, 0.14);
    }
    this.playTone(ctx, 'sine', 95, 34, now + 0.24, 0.36, 0.26);
  }

  private playTrialStarted(ctx: AudioContext, areaId: AreaId): void {
    const now = ctx.currentTime;
    const base = 130.81 * (1 - areaId * 0.04);
    this.playTone(ctx, 'sine', base, base * 0.5, now, 0.45, 0.28);
    this.playTone(ctx, 'sawtooth', base * 2, base * 2, now + 0.04, 0.36, 0.12, 1200);
    this.playTone(ctx, 'sawtooth', base * 3, base * 3, now + 0.08, 0.4, 0.1, 1500);
  }

  private playTrialFailed(ctx: AudioContext): void {
    const now = ctx.currentTime;
    const notes = [246.94, 207.65, 164.81];
    notes.forEach((hz, i) => {
      const t = now + i * 0.14;
      this.playTone(ctx, 'sawtooth', hz, hz * 0.92, t, 0.22, 0.14, 850);
      this.playTone(ctx, 'triangle', hz * 0.5, hz * 0.46, t, 0.24, 0.14);
    });
  }

  private playAbilityUnlocked(ctx: AudioContext): void {
    const now = ctx.currentTime;
    this.playFilteredNoise(ctx, now, 0.22, 500, 3600, 0.1, 'bandpass');
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((hz, i) => {
      this.playTone(ctx, 'triangle', hz, hz, now + i * 0.05, 0.26, 0.14);
    });
  }

  private playChallengeCompleted(ctx: AudioContext): void {
    const now = ctx.currentTime;
    [349.23, 440, 523.25, 698.46].forEach((hz, i) => {
      this.playTone(ctx, 'triangle', hz, hz, now + i * 0.06, 0.24, 0.16);
      this.playTone(ctx, 'sine', hz * 2, hz * 2, now + i * 0.06, 0.2, 0.08);
    });
  }

  private playUpgradeBought(ctx: AudioContext, level: number): void {
    const now = ctx.currentTime;
    const mult = 1 + Math.min(level, 25) * 0.015;
    this.playTone(ctx, 'triangle', 480 * mult, 720 * mult, now, 0.06, 0.14);
    this.playTone(ctx, 'sine', 960 * mult, 960 * mult, now + 0.04, 0.11, 0.14);
  }

  private playCosmicVictory(ctx: AudioContext): void {
    const now = ctx.currentTime;
    this.playTone(ctx, 'sine', 120, 32, now, 0.85, 0.38);
    const fanfare = [
      { hz: 261.63, t: 0, d: 0.22 },
      { hz: 329.63, t: 0.14, d: 0.22 },
      { hz: 392.0, t: 0.28, d: 0.22 },
      { hz: 523.25, t: 0.44, d: 0.85 },
      { hz: 659.25, t: 0.44, d: 0.85 },
      { hz: 783.99, t: 0.44, d: 0.85 },
      { hz: 1046.5, t: 0.56, d: 0.9 },
    ];
    for (const f of fanfare) {
      this.playTone(ctx, 'sawtooth', f.hz, f.hz, now + f.t, f.d, 0.12, 2600);
      this.playTone(ctx, 'triangle', f.hz, f.hz, now + f.t, f.d, 0.14);
    }
  }

  private playPrestigeComplete(ctx: AudioContext): void {
    const now = ctx.currentTime;
    this.playFilteredNoise(ctx, now, 0.45, 300, 4200, 0.14, 'bandpass');
    [329.63, 415.3, 493.88, 659.25, 987.77].forEach((hz, i) => {
      this.playTone(ctx, 'sine', hz * 0.98, hz, now + 0.08 + i * 0.06, 0.65, 0.12);
    });
  }

  private playAutoRep(
    ctx: AudioContext,
    scale: { pitchScale: number }
  ): void {
    const nowMs = performance.now();
    if (nowMs - this.lastAutoRepTime < 180) return;
    this.lastAutoRepTime = nowMs;

    const now = ctx.currentTime;
    const hz = 540 * scale.pitchScale;
    this.playTone(ctx, 'sine', hz, hz * 1.25, now, 0.045, 0.04);
  }
}
