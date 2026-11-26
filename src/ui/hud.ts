import { AREAS, EXERCISES, EXERCISE_ORDER, UPGRADES, WEIGHTS, WEIGHT_BY_ID } from '../data/catalog';
import type { AreaId, ExerciseId, GravityMode, PhysicsLiftState, UpgradeId } from '../types/game';
import type { IGameStore, ISoundManager } from '../types/interfaces';
import { formatDuration, formatHeight, formatMass, formatNumber } from '../utils/format';
import { iconSvg, type IconName } from './icons';
import type { ToastTone } from './overlays';

export type DrawerKind = 'weights' | 'upgrades' | 'clones' | 'codex';
export type PopupVariant = 'perfect' | 'good' | 'feather' | 'momentum' | 'drop' | 'gain' | 'can';

interface PopupItem {
  el: HTMLDivElement;
  active: boolean;
  age: number;
  maxAge: number;
  startX: number;
  startY: number;
  driftX: number;
}

type GoalAction =
  | { kind: 'equip_weight'; weightId: string; weightName: string; traitHint: string }
  | { kind: 'buy_upgrade'; upgradeId: UpgradeId; upgradeName: string }
  | { kind: 'start_trial'; areaId: AreaId }
  | { kind: 'none' };

export interface HudCallbacks {
  onToggleDrawer: (kind: DrawerKind) => void;
  onOpenTitle: () => void;
  onOpenGuide: () => void;
  onToast: (title: string, detail: string, tone?: ToastTone, icon?: IconName) => void;
  getPopupAnchor: () => { x: number; y: number };
}

const EVOLUTION_LABELS = [
  'Lv.1 細身ルーキー',
  'Lv.2 鋼鉄フィジーク',
  'Lv.3 ヘビータイタン',
  'Lv.4 巨神コロッサス',
  'Lv.5 星球オーバーロード',
  'Lv.6 銀河アセンダント',
];

const EXERCISE_ICONS: Record<ExerciseId, IconName> = {
  curl: 'arms',
  press: 'chest',
  deadlift: 'core',
  squat: 'legs',
};

const GRAVITY_MODES: GravityMode[] = [0.5, 1.0, 2.5];
const DIEGETIC_CIRC = 2 * Math.PI * 32; // ~201.06

export class HudView {
  readonly root: HTMLElement;
  private readonly store: IGameStore;
  private readonly sound: ISoundManager;
  private readonly callbacks: HudCallbacks;

  // Top-left stats
  private elStrVal!: HTMLElement;
  private elMusVal!: HTMLElement;
  private elPumpVal!: HTMLElement;
  private elHeightVal!: HTMLElement;
  private elEvoBadge!: HTMLElement;
  private elSynergyBadge!: HTMLElement;

  // Top-center area, Next-Goal navigator & trial
  private elAreaPill!: HTMLElement;
  private elAreaName!: HTMLElement;
  private elAreaSub!: HTMLElement;
  private elTrialReadyBtn!: HTMLButtonElement;
  private elGoalBar!: HTMLElement;
  private elGoalText!: HTMLElement;
  private elGoalMeta!: HTMLElement;
  private elGoalFill!: HTMLElement;
  private elGoalActionBtn!: HTMLButtonElement;
  private currentGoalAction: GoalAction = { kind: 'none' };
  private elTrialBanner!: HTMLElement;
  private elTrialTitle!: HTMLElement;
  private elTrialReps!: HTMLElement;
  private elTrialTimer!: HTMLElement;
  private elTrialFill!: HTMLElement;
  private elTrialCancelBtn!: HTMLButtonElement;

  // Top-right utility
  private elGravityCluster!: HTMLElement;
  private gravityBtns = new Map<GravityMode, HTMLButtonElement>();
  private elLimitBreakBtn!: HTMLButtonElement;
  private elLimitBreakLabel!: HTMLElement;
  private elLimitBreakRing!: HTMLElement;
  private elGuideBtn!: HTMLButtonElement;
  private elMuteBtn!: HTMLButtonElement;
  private elAudioBadge!: HTMLElement;
  private elMenuBtn!: HTMLButtonElement;

  // Diegetic On-Hero Timing Ring
  private elDiegeticRing!: HTMLElement;
  private elDiegeticArc!: SVGElement;
  private elDiegeticCue!: HTMLElement;
  private elDiegeticArrowLeft!: HTMLElement;
  private elDiegeticArrowRight!: HTMLElement;

  // Onboarding micro-hint
  private elOnboardHint!: HTMLElement;
  private elOnboardStepText!: HTMLElement;

  // Diegetic lift telemetry strip
  private elTelemetry!: HTMLElement;
  private elWeightName!: HTMLElement;
  private elWeightMass!: HTMLElement;
  private elTraitTag!: HTMLElement;
  private elLoadBadge!: HTMLElement;
  private elPulseBeacon!: HTMLElement;
  private elComboChip!: HTMLElement;

  // Balance & lift gauges
  private elBalanceBlock!: HTMLElement;
  private elMiniCol!: HTMLElement;
  private elSweetZone!: HTMLElement;
  private elTiltNeedle!: HTMLElement;
  private elSloshDot!: HTMLElement;
  private elLiftFill!: HTMLElement;
  private elLockoutZone!: HTMLElement;
  private elLockoutReady!: HTMLElement;
  private elReboundFill!: HTMLElement;
  private elFatigueFill!: HTMLElement;
  private elPumpFill!: HTMLElement;
  private elFeverBadge!: HTMLElement;

  // Bottom deck: exercises, controls, dock
  private exerciseBtns = new Map<ExerciseId, HTMLButtonElement>();
  private exerciseBars = new Map<ExerciseId, HTMLElement>();
  private elBtnSteerLeft!: HTMLButtonElement;
  private elBtnLiftHold!: HTMLButtonElement;
  private elLiftHoldLabel!: HTMLElement;
  private elBtnSteerRight!: HTMLButtonElement;
  private dockBtns = new Map<DrawerKind, HTMLButtonElement>();
  private dockBadges = new Map<DrawerKind, HTMLElement>();

  // Popup pool
  private elPopupLayer!: HTMLElement;
  private popupPool: PopupItem[] = [];
  private lastPopupTimeByVariant = new Map<PopupVariant, number>();
  private popupCycleIndex = 0;

  // Steer/hold state
  private liftHoldPointerId: number | null = null;
  private liftHoldStartMs = 0;
  private steerLeftPointerId: number | null = null;
  private steerRightPointerId: number | null = null;
  private lastMuteState: boolean | null = null;
  private lastAudioUnlocked: boolean | null = null;
  private lastBadgeCheck = 0;
  private lastTapNudgeMs = 0;

  constructor(
    parent: HTMLElement,
    store: IGameStore,
    sound: ISoundManager,
    callbacks: HudCallbacks
  ) {
    this.store = store;
    this.sound = sound;
    this.callbacks = callbacks;
    this.root = document.createElement('div');
    this.root.id = 'hud-layer';
    this.root.className = 'hud-layer';
    this.buildDom();
    parent.appendChild(this.root);
    this.bindEvents();
  }

  private buildDom(): void {
    const exerciseButtonsHtml = EXERCISE_ORDER.map((id) => {
      const ex = EXERCISES[id];
      return `
        <button type="button" class="exercise-pill" data-exercise="${id}" id="btn-ex-${id}" title="${ex.description}">
          <span class="ex-key">${ex.keyHint}</span>
          <span class="ex-icon">${iconSvg(EXERCISE_ICONS[id])}</span>
          <span class="ex-meta">
            <span class="ex-name">${ex.shortName}</span>
            <span class="ex-bar-track"><span class="ex-bar-fill" data-ex-bar="${id}"></span></span>
          </span>
        </button>
      `;
    }).join('');

    this.root.innerHTML = `
      <div class="hud-top">
        <!-- Top-Left: Compact Core Stats -->
        <section class="hud-panel hud-stats" aria-label="ステータス">
          <div class="stat-grid">
            <div class="stat-chip stat-str" title="持ち上げられる重さの上限">
              <span class="stat-ico">${iconSvg('dumbbell')}</span>
              <span class="stat-body">
                <span class="stat-lbl">筋力</span>
                <span class="stat-val" id="hud-str-val">0</span>
              </span>
            </div>
            <div class="stat-chip stat-mus" title="強化・パワーアップに使用">
              <span class="stat-ico">${iconSvg('arms')}</span>
              <span class="stat-body">
                <span class="stat-lbl">筋肉量</span>
                <span class="stat-val" id="hud-mus-val">0</span>
              </span>
            </div>
            <div class="stat-chip stat-pump" title="エリア昇格試験・超能力解放に使用">
              <span class="stat-ico">${iconSvg('pump')}</span>
              <span class="stat-body">
                <span class="stat-lbl">パンプ</span>
                <span class="stat-val" id="hud-pump-val">0</span>
              </span>
            </div>
            <div class="stat-chip stat-height" title="現在の身長・スケール">
              <span class="stat-ico">${iconSvg('crown')}</span>
              <span class="stat-body">
                <span class="stat-lbl">体格</span>
                <span class="stat-val" id="hud-height-val">1.7 m</span>
              </span>
            </div>
          </div>
          <div class="stat-subrow">
            <span class="evo-badge" id="hud-evo-badge">Lv.1 細身ルーキー</span>
            <span class="synergy-badge hidden" id="hud-synergy-badge">全身調和 x1.00</span>
          </div>
        </section>

        <!-- Top-Center: Area Pill + Next-Goal 1-Click Navigator + Trial Banner -->
        <section class="hud-center-cluster">
          <div class="hud-panel area-pill" id="hud-area-pill">
            <span class="area-ico">${iconSvg('globe')}</span>
            <div class="area-meta">
              <span class="area-name" id="hud-area-name">自室・町ジム</span>
              <span class="area-sub" id="hud-area-sub">HOME &amp; LOCAL GYM</span>
            </div>
            <button type="button" class="btn-trial-ready hidden" id="btn-trial-ready">
              ${iconSvg('bolt')}
              <span>昇格試験へ</span>
            </button>
          </div>

          <!-- Always-Clear Next Goal Navigator -->
          <div class="hud-panel goal-bar" id="hud-goal-bar" role="status">
            <div class="goal-head">
              <span class="goal-tag">目標</span>
              <span class="goal-text" id="hud-goal-text">まずは1回！長押しで上げて、光ったら離そう</span>
              <span class="goal-meta" id="hud-goal-meta">0%</span>
              <button type="button" class="btn-goal-action hidden" id="btn-goal-action">実行</button>
            </div>
            <div class="goal-track">
              <div class="goal-fill" id="hud-goal-fill"></div>
            </div>
          </div>

          <div class="hud-panel trial-banner hidden" id="hud-trial-banner" role="status">
            <div class="trial-head">
              <span class="trial-tag">${iconSvg('flame')} 昇格試験</span>
              <span class="trial-title" id="hud-trial-title">試練</span>
              <span class="trial-reps" id="hud-trial-reps">0 / 2</span>
              <span class="trial-timer" id="hud-trial-timer">24秒</span>
              <button type="button" class="btn-trial-cancel" id="btn-trial-cancel" title="試験を中断">
                ${iconSvg('close')}
              </button>
            </div>
            <div class="trial-track">
              <div class="trial-fill" id="hud-trial-fill"></div>
            </div>
          </div>
        </section>

        <!-- Top-Right: Utilities (Gravity, Limit Break, Guide, Audio, Menu) -->
        <section class="hud-panel hud-utils" aria-label="ユーティリティ">
          <div class="gravity-cluster hidden" id="hud-gravity-cluster" title="重力モード切替 [G]">
            <span class="util-ico">${iconSvg('gravity')}</span>
            ${GRAVITY_MODES.map(
              (g) =>
                `<button type="button" class="btn-grav" data-gravity="${g}">${g.toFixed(1)}G</button>`
            ).join('')}
          </div>

          <button type="button" class="btn-limit-break hidden" id="btn-limit-break" title="ビッグバン・パンプ発動 [Q]">
            <span class="lb-ring" id="hud-lb-ring"></span>
            <span class="lb-ico">${iconSvg('flame')}</span>
            <span class="lb-label" id="hud-lb-label">覚醒</span>
          </button>

          <button type="button" class="btn-util" id="btn-open-guide" title="遊び方ガイド">
            ${iconSvg('help')}
            <span class="util-txt">遊び方</span>
          </button>

          <button type="button" class="btn-util" id="btn-sound-toggle" title="サウンド切替 [M]">
            <span class="sound-ico-slot">${iconSvg('soundOn')}</span>
            <span class="audio-dot" id="hud-audio-dot" title="Audio Status"></span>
          </button>

          <button type="button" class="btn-util" id="btn-open-title" title="タイトル画面">
            ${iconSvg('refresh')}
            <span class="util-txt">TITLE</span>
          </button>
        </section>
      </div>

      <!-- Diegetic On-Hero Timing Ring & Lean Arrows (projected over 3D weight) -->
      <div class="diegetic-ring" id="hud-diegetic-ring" aria-hidden="true">
        <span class="diegetic-arrow left hidden" id="hud-diegetic-arrow-left">${iconSvg('arrowLeft')} 左へ</span>
        <div class="diegetic-core">
          <svg class="diegetic-svg" viewBox="0 0 80 80">
            <circle class="diegetic-track" cx="40" cy="40" r="32" />
            <circle class="diegetic-sweet" cx="40" cy="40" r="32" stroke-dasharray="40 162" stroke-dashoffset="-156" />
            <circle class="diegetic-progress" id="hud-diegetic-arc" cx="40" cy="40" r="32" stroke-dasharray="${DIEGETIC_CIRC.toFixed(1)}" stroke-dashoffset="${DIEGETIC_CIRC.toFixed(1)}" />
          </svg>
          <span class="diegetic-cue" id="hud-diegetic-cue">長押しで上げろ!</span>
        </div>
        <span class="diegetic-arrow right hidden" id="hud-diegetic-arrow-right">右へ ${iconSvg('arrowRight')}</span>
      </div>

      <!-- Popup Pool Layer (3D Projected) -->
      <div class="popup-layer" id="hud-popup-layer" aria-hidden="true"></div>

      <!-- Bottom Deck: Diegetic Telemetry + Exercises + Tactile Controls + Arcade Dock -->
      <div class="hud-bottom">
        <!-- Floating Heavy Bounce / Tip Micro-Hint -->
        <div class="onboard-hint hidden" id="hud-onboard-hint">
          <span class="onboard-ico">${iconSvg('bolt')}</span>
          <span class="onboard-txt" id="hud-onboard-text">長押しで引き上げ → 頂点の黄金ゾーンで離す！</span>
        </div>

        <section class="hud-panel telemetry-strip" id="hud-telemetry">
          <div class="tel-header">
            <div class="tel-weight-info">
              <span class="tel-weight-name" id="hud-weight-name">鋳鉄ダンベル</span>
              <span class="tel-weight-mass" id="hud-weight-mass">10 kg</span>
              <span class="tel-trait-chip" id="hud-trait-tag">標準バランス</span>
            </div>
            <div class="tel-badges">
              <span class="pulse-beacon hidden" id="hud-pulse-beacon">${iconSvg('bolt')} 今だ同期!</span>
              <span class="combo-chip hidden" id="hud-combo-chip">0 COMBO</span>
              <span class="load-badge" id="hud-load-badge">ちょうどいい重さ</span>
            </div>
          </div>

          <div class="tel-gauges">
            <!-- Horizontal Balance Arc/Bar -->
            <div class="gauge-block gauge-balance" id="hud-balance-block">
              <span class="gauge-lbl">バランス（傾き）</span>
              <div class="balance-track">
                <div class="balance-danger left"></div>
                <div class="balance-danger right"></div>
                <div class="balance-sweet" id="hud-sweet-zone"></div>
                <div class="balance-center-line"></div>
                <div class="slosh-dot hidden" id="hud-slosh-dot"></div>
                <div class="tilt-needle" id="hud-tilt-needle"></div>
              </div>
            </div>

            <!-- Lift Arc + Lockout Sweet Spot -->
            <div class="gauge-block gauge-lift">
              <span class="gauge-lbl">引き上げゲージ（黄金ゾーンで離す！）</span>
              <div class="lift-track">
                <div class="lift-lockout-zone" id="hud-lockout-zone"></div>
                <div class="lift-fill" id="hud-lift-fill"></div>
                <span class="lockout-ready-pill hidden" id="hud-lockout-ready">今だ！離す！</span>
              </div>
            </div>

            <!-- Secondary Mini Telemetry Bars (progressive disclosure after 3 reps) -->
            <div class="gauge-mini-col hidden" id="hud-mini-col">
              <div class="mini-meter" title="反動チャージ">
                <span class="mini-lbl">反動</span>
                <span class="mini-track"><span class="mini-fill rebound" id="hud-rebound-fill"></span></span>
              </div>
              <div class="mini-meter" title="疲労度">
                <span class="mini-lbl">疲労</span>
                <span class="mini-track"><span class="mini-fill fatigue" id="hud-fatigue-fill"></span></span>
              </div>
              <div class="mini-meter" title="パンプフィーバー">
                <span class="mini-lbl" id="hud-fever-badge">パンプ</span>
                <span class="mini-track"><span class="mini-fill pump" id="hud-pump-fill"></span></span>
              </div>
            </div>
          </div>
        </section>

        <div class="action-deck">
          <!-- Exercise Quick-Select -->
          <div class="hud-panel exercise-row" role="group" aria-label="トレーニング種目">
            ${exerciseButtonsHtml}
          </div>

          <!-- Primary Tactile Lift Controls -->
          <div class="lift-controls" role="group" aria-label="リフト操作">
            <button type="button" class="btn-steer" id="btn-steer-left" title="左へバランス補正 [A / ←]">
              ${iconSvg('arrowLeft')}
              <span class="steer-lbl">左</span>
            </button>
            <button type="button" class="btn-lift-hold" id="btn-lift-hold" title="長押しで持ち上げ / 光ったら離す [Space]">
              <span class="lift-hold-ico">${iconSvg('dumbbell')}</span>
              <span class="lift-hold-label" id="hud-lift-hold-label">長押しで持ち上げ</span>
            </button>
            <button type="button" class="btn-steer" id="btn-steer-right" title="右へバランス補正 [D / →]">
              <span class="steer-lbl">右</span>
              ${iconSvg('arrowRight')}
            </button>
          </div>

          <!-- Arcade Drawer Dock -->
          <nav class="hud-panel arcade-dock" aria-label="メニュー">
            <button type="button" class="dock-btn" id="btn-dock-weights" data-drawer="weights" title="器具・工房">
              <span class="dock-ico">${iconSvg('forge')}</span>
              <span class="dock-txt">器具・工房</span>
              <span class="dock-dot hidden" id="dot-weights"></span>
            </button>
            <button type="button" class="dock-btn" id="btn-dock-upgrades" data-drawer="upgrades" title="強化・超能力">
              <span class="dock-ico">${iconSvg('bolt')}</span>
              <span class="dock-txt">強化・超能力</span>
              <span class="dock-dot hidden" id="dot-upgrades"></span>
            </button>
            <button type="button" class="dock-btn" id="btn-dock-clones" data-drawer="clones" title="分身オート">
              <span class="dock-ico">${iconSvg('clones')}</span>
              <span class="dock-txt">分身オート</span>
              <span class="dock-dot hidden" id="dot-clones"></span>
            </button>
            <button type="button" class="dock-btn" id="btn-dock-codex" data-drawer="codex" title="図鑑・転生">
              <span class="dock-ico">${iconSvg('codex')}</span>
              <span class="dock-txt">図鑑・転生</span>
              <span class="dock-dot hidden" id="dot-codex"></span>
            </button>
          </nav>
        </div>
      </div>
    `;

    this.cacheRefs();
    this.initPopupPool();
  }

  private cacheRefs(): void {
    const q = <T extends HTMLElement>(sel: string): T => {
      const el = this.root.querySelector<T>(sel);
      if (!el) throw new Error(`HUD element missing: ${sel}`);
      return el;
    };

    this.elStrVal = q('#hud-str-val');
    this.elMusVal = q('#hud-mus-val');
    this.elPumpVal = q('#hud-pump-val');
    this.elHeightVal = q('#hud-height-val');
    this.elEvoBadge = q('#hud-evo-badge');
    this.elSynergyBadge = q('#hud-synergy-badge');

    this.elAreaPill = q('#hud-area-pill');
    this.elAreaName = q('#hud-area-name');
    this.elAreaSub = q('#hud-area-sub');
    this.elTrialReadyBtn = q<HTMLButtonElement>('#btn-trial-ready');
    this.elGoalBar = q('#hud-goal-bar');
    this.elGoalText = q('#hud-goal-text');
    this.elGoalMeta = q('#hud-goal-meta');
    this.elGoalFill = q('#hud-goal-fill');
    this.elGoalActionBtn = q<HTMLButtonElement>('#btn-goal-action');
    this.elTrialBanner = q('#hud-trial-banner');
    this.elTrialTitle = q('#hud-trial-title');
    this.elTrialReps = q('#hud-trial-reps');
    this.elTrialTimer = q('#hud-trial-timer');
    this.elTrialFill = q('#hud-trial-fill');
    this.elTrialCancelBtn = q<HTMLButtonElement>('#btn-trial-cancel');

    this.elGravityCluster = q('#hud-gravity-cluster');
    this.root.querySelectorAll<HTMLButtonElement>('.btn-grav').forEach((btn) => {
      const val = Number(btn.dataset.gravity) as GravityMode;
      this.gravityBtns.set(val, btn);
    });
    this.elLimitBreakBtn = q<HTMLButtonElement>('#btn-limit-break');
    this.elLimitBreakLabel = q('#hud-lb-label');
    this.elLimitBreakRing = q('#hud-lb-ring');
    this.elGuideBtn = q<HTMLButtonElement>('#btn-open-guide');
    this.elMuteBtn = q<HTMLButtonElement>('#btn-sound-toggle');
    this.elAudioBadge = q('#hud-audio-dot');
    this.elMenuBtn = q<HTMLButtonElement>('#btn-open-title');

    this.elDiegeticRing = q('#hud-diegetic-ring');
    const arcEl = this.root.querySelector<SVGElement>('#hud-diegetic-arc');
    if (!arcEl) throw new Error('HUD element missing: #hud-diegetic-arc');
    this.elDiegeticArc = arcEl;
    this.elDiegeticCue = q('#hud-diegetic-cue');
    this.elDiegeticArrowLeft = q('#hud-diegetic-arrow-left');
    this.elDiegeticArrowRight = q('#hud-diegetic-arrow-right');

    this.elOnboardHint = q('#hud-onboard-hint');
    this.elOnboardStepText = q('#hud-onboard-text');

    this.elTelemetry = q('#hud-telemetry');
    this.elWeightName = q('#hud-weight-name');
    this.elWeightMass = q('#hud-weight-mass');
    this.elTraitTag = q('#hud-trait-tag');
    this.elLoadBadge = q('#hud-load-badge');
    this.elPulseBeacon = q('#hud-pulse-beacon');
    this.elComboChip = q('#hud-combo-chip');

    this.elBalanceBlock = q('#hud-balance-block');
    this.elMiniCol = q('#hud-mini-col');
    this.elSweetZone = q('#hud-sweet-zone');
    this.elTiltNeedle = q('#hud-tilt-needle');
    this.elSloshDot = q('#hud-slosh-dot');
    this.elLiftFill = q('#hud-lift-fill');
    this.elLockoutZone = q('#hud-lockout-zone');
    this.elLockoutReady = q('#hud-lockout-ready');
    this.elReboundFill = q('#hud-rebound-fill');
    this.elFatigueFill = q('#hud-fatigue-fill');
    this.elPumpFill = q('#hud-pump-fill');
    this.elFeverBadge = q('#hud-fever-badge');

    for (const id of EXERCISE_ORDER) {
      this.exerciseBtns.set(id, q<HTMLButtonElement>(`#btn-ex-${id}`));
      this.exerciseBars.set(id, q<HTMLElement>(`[data-ex-bar="${id}"]`));
    }

    this.elBtnSteerLeft = q<HTMLButtonElement>('#btn-steer-left');
    this.elBtnLiftHold = q<HTMLButtonElement>('#btn-lift-hold');
    this.elLiftHoldLabel = q('#hud-lift-hold-label');
    this.elBtnSteerRight = q<HTMLButtonElement>('#btn-steer-right');

    (['weights', 'upgrades', 'clones', 'codex'] as DrawerKind[]).forEach((kind) => {
      this.dockBtns.set(kind, q<HTMLButtonElement>(`#btn-dock-${kind}`));
      this.dockBadges.set(kind, q<HTMLElement>(`#dot-${kind}`));
    });

    this.elPopupLayer = q('#hud-popup-layer');
  }

  private initPopupPool(): void {
    for (let i = 0; i < 14; i++) {
      const el = document.createElement('div');
      el.className = 'arcade-popup hidden';
      this.elPopupLayer.appendChild(el);
      this.popupPool.push({
        el,
        active: false,
        age: 0,
        maxAge: 0.9,
        startX: 0,
        startY: 0,
        driftX: 0,
      });
    }
  }

  private bindEvents(): void {
    // Exercise select
    for (const [id, btn] of this.exerciseBtns.entries()) {
      btn.addEventListener('click', () => {
        this.sound.unlock();
        this.store.selectExercise(id);
        this.sound.playUiClick('tap');
      });
    }

    // Dock drawers
    for (const [kind, btn] of this.dockBtns.entries()) {
      btn.addEventListener('click', () => {
        this.sound.unlock();
        this.sound.playUiClick('drawer');
        this.callbacks.onToggleDrawer(kind);
      });
    }

    // 1-Click Next-Goal Action Button!
    this.elGoalActionBtn.addEventListener('click', () => {
      this.sound.unlock();
      const act = this.currentGoalAction;
      if (act.kind === 'equip_weight') {
        if (this.store.selectWeight(act.weightId)) {
          this.sound.playUiClick('confirm');
          this.callbacks.onToast(`「${act.weightName}」に持ち替え！`, act.traitHint, 'cyan', 'dumbbell');
        }
      } else if (act.kind === 'buy_upgrade') {
        if (this.store.buyUpgrade(act.upgradeId)) {
          this.sound.playUiClick('confirm');
          this.spawnPopup(`強化! ${act.upgradeName}`, 'good', this.callbacks.getPopupAnchor());
        }
      } else if (act.kind === 'start_trial') {
        if (this.store.startAreaTrial(act.areaId)) {
          this.sound.playUiClick('confirm');
        } else {
          this.sound.playUiClick('error');
        }
      }
    });

    // Area trial launch CTA
    this.elTrialReadyBtn.addEventListener('click', () => {
      this.sound.unlock();
      const save = this.store.getSave();
      const nextArea = Math.min(5, save.maxUnlockedArea + 1) as AreaId;
      if (this.store.startAreaTrial(nextArea)) {
        this.sound.playUiClick('confirm');
      } else {
        this.sound.playUiClick('error');
      }
    });

    this.elTrialCancelBtn.addEventListener('click', () => {
      this.store.cancelAreaTrial();
      this.sound.playUiClick('tap');
    });

    // Gravity buttons
    for (const [mode, btn] of this.gravityBtns.entries()) {
      btn.addEventListener('click', () => {
        this.sound.unlock();
        if (this.store.setGravityMode(mode)) {
          this.sound.playUiClick('confirm');
        }
      });
    }

    // Limit break
    this.elLimitBreakBtn.addEventListener('click', () => {
      this.sound.unlock();
      if (this.store.activateLimitBreak()) {
        this.sound.playUiClick('confirm');
      } else {
        this.sound.playUiClick('error');
      }
    });

    // Quick Guide modal
    this.elGuideBtn.addEventListener('click', () => {
      this.sound.unlock();
      this.sound.playUiClick('drawer');
      this.callbacks.onOpenGuide();
    });

    // Sound toggle
    this.elMuteBtn.addEventListener('click', () => {
      this.sound.unlock();
      const nextMuted = !this.store.getSave().soundMuted;
      this.store.setSoundSettings({ soundMuted: nextMuted });
      this.sound.playUiClick('tap');
    });

    // Return to title
    this.elMenuBtn.addEventListener('click', () => {
      this.sound.playUiClick('tap');
      this.callbacks.onOpenTitle();
    });

    // Tactile Lift Hold button (supports mouse + multi-touch pointer)
    this.elBtnLiftHold.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.sound.unlock();
      this.liftHoldPointerId = e.pointerId;
      this.liftHoldStartMs = performance.now();
      this.elBtnLiftHold.setPointerCapture?.(e.pointerId);
      this.elBtnLiftHold.classList.add('is-pressed');
      this.store.setInput({ liftHeld: true });
    });

    const releaseLift = (e: PointerEvent): void => {
      if (this.liftHoldPointerId !== e.pointerId) return;
      this.liftHoldPointerId = null;
      this.elBtnLiftHold.classList.remove('is-pressed');
      const heldMs = performance.now() - this.liftHoldStartMs;
      const p = this.store.getPhysics();
      if (p.lockoutWindow > 0.15) {
        this.store.triggerLockoutTap();
      } else if (heldMs < 320 && p.height < 0.38 && !p.hasPeaked && !p.featherweightMode) {
        const now = performance.now();
        if (now - this.lastTapNudgeMs > 1200) {
          this.lastTapNudgeMs = now;
          this.spawnPopup('長押しで上まで持ち上げよう！', 'momentum', this.callbacks.getPopupAnchor());
        }
      }
      this.store.setInput({ liftHeld: false });
    };

    this.elBtnLiftHold.addEventListener('pointerup', releaseLift);
    this.elBtnLiftHold.addEventListener('pointercancel', releaseLift);

    // Steer left / right
    this.elBtnSteerLeft.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.sound.unlock();
      this.steerLeftPointerId = e.pointerId;
      this.elBtnSteerLeft.setPointerCapture?.(e.pointerId);
      this.elBtnSteerLeft.classList.add('is-pressed');
      this.syncTouchSteer();
    });
    const endLeft = (e: PointerEvent): void => {
      if (this.steerLeftPointerId !== e.pointerId) return;
      this.steerLeftPointerId = null;
      this.elBtnSteerLeft.classList.remove('is-pressed');
      this.syncTouchSteer();
    };
    this.elBtnSteerLeft.addEventListener('pointerup', endLeft);
    this.elBtnSteerLeft.addEventListener('pointercancel', endLeft);

    this.elBtnSteerRight.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.sound.unlock();
      this.steerRightPointerId = e.pointerId;
      this.elBtnSteerRight.setPointerCapture?.(e.pointerId);
      this.elBtnSteerRight.classList.add('is-pressed');
      this.syncTouchSteer();
    });
    const endRight = (e: PointerEvent): void => {
      if (this.steerRightPointerId !== e.pointerId) return;
      this.steerRightPointerId = null;
      this.elBtnSteerRight.classList.remove('is-pressed');
      this.syncTouchSteer();
    };
    this.elBtnSteerRight.addEventListener('pointerup', endRight);
    this.elBtnSteerRight.addEventListener('pointercancel', endRight);

    window.addEventListener('blur', () => this.resetPointerInputs());
  }

  private resetPointerInputs(): void {
    const hadLift = this.liftHoldPointerId !== null;
    const hadSteer = this.steerLeftPointerId !== null || this.steerRightPointerId !== null;
    this.liftHoldPointerId = null;
    this.steerLeftPointerId = null;
    this.steerRightPointerId = null;
    this.elBtnLiftHold.classList.remove('is-pressed');
    this.elBtnSteerLeft.classList.remove('is-pressed');
    this.elBtnSteerRight.classList.remove('is-pressed');
    if (hadLift) {
      this.store.setInput({ liftHeld: false });
    }
    if (hadSteer) {
      this.store.setInput({ steerAxis: 0 });
    }
  }

  private syncTouchSteer(): void {
    const l = this.steerLeftPointerId !== null ? -1 : 0;
    const r = this.steerRightPointerId !== null ? 1 : 0;
    this.store.setInput({ steerAxis: l + r });
  }

  setVisible(visible: boolean): void {
    if (!visible) {
      this.resetPointerInputs();
    }
    this.root.classList.toggle('hidden', !visible);
  }

  setActiveDrawer(active: DrawerKind | null): void {
    this.root.classList.toggle('has-drawer-open', active !== null);
    for (const [kind, btn] of this.dockBtns.entries()) {
      btn.classList.toggle('is-active', kind === active);
    }
  }

  private clampPopupX(x: number): number {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const minX = 84;
    const maxX = Math.max(minX, vw - 84);
    return Math.max(minX, Math.min(maxX, x));
  }

  spawnPopup(text: string, variant: PopupVariant, anchor: { x: number; y: number }): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (variant === 'momentum') {
      const last = this.lastPopupTimeByVariant.get('momentum') ?? -Infinity;
      if (now - last < 420) {
        return;
      }
    }
    this.lastPopupTimeByVariant.set(variant, now);

    let slot = this.popupPool.find((p) => !p.active);
    if (!slot) {
      slot = this.popupPool.reduce((oldest, cur) => (cur.age > oldest.age ? cur : oldest), this.popupPool[0]);
    }
    const ySlots = [-18, 0, 18];
    const yStagger = ySlots[this.popupCycleIndex % ySlots.length];
    this.popupCycleIndex = (this.popupCycleIndex + 1) % 300;

    slot.active = true;
    slot.age = 0;
    slot.maxAge = variant === 'perfect' || variant === 'feather' ? 1.05 : 0.85;
    slot.startX = this.clampPopupX(anchor.x + (Math.random() - 0.5) * 24);
    slot.startY = Math.max(82, anchor.y - 46 + yStagger);
    slot.driftX = (Math.random() - 0.5) * 20;
    slot.el.textContent = text;
    slot.el.className = `arcade-popup variant-${variant}`;
    slot.el.style.transform = `translate3d(calc(${slot.startX.toFixed(1)}px - 50%), ${slot.startY.toFixed(1)}px, 0) scale(0.75)`;
    slot.el.style.opacity = '1';
  }

  update(dt: number): void {
    const save = this.store.getSave();
    const physics = this.store.getPhysics();
    const rig = this.store.getActiveRig();
    const body = this.store.getBodyProfile();
    const trial = this.store.getActiveTrial();

    // Update floating popups
    for (const p of this.popupPool) {
      if (!p.active) continue;
      p.age += dt;
      const t = p.age / p.maxAge;
      if (t >= 1) {
        p.active = false;
        p.el.classList.add('hidden');
      } else {
        const y = p.startY - t * 62;
        const x = this.clampPopupX(p.startX + p.driftX * t);
        const scale = t < 0.16 ? 0.78 + (t / 0.16) * 0.34 : 1.12 - (t - 0.16) * 0.18;
        const alpha = t > 0.65 ? Math.max(0, 1 - (t - 0.65) / 0.35) : 1;
        p.el.style.transform = `translate3d(calc(${x.toFixed(1)}px - 50%), ${y.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
        p.el.style.opacity = alpha.toFixed(2);
      }
    }

    // Core stat readouts
    this.elStrVal.textContent = formatNumber(this.store.getEffectiveStrength());
    this.elMusVal.textContent = formatNumber(save.muscleMass);
    this.elPumpVal.textContent = formatNumber(save.pumpEnergy);
    this.elHeightVal.textContent = formatHeight(body.heroHeightMeters);
    this.elEvoBadge.textContent = EVOLUTION_LABELS[body.evolutionStage] ?? `Lv.${body.evolutionStage + 1}`;
    const showAdvanced =
      save.records.totalReps >= 3 ||
      save.maxUnlockedArea > 0 ||
      physics.reboundCharge > 0.1 ||
      physics.fatigue > 0.28 ||
      physics.pumpGauge > 0.1;
    this.elSynergyBadge.classList.toggle('hidden', !showAdvanced);
    this.elSynergyBadge.textContent = `全身調和 x${body.synergyMult.toFixed(2)}`;
    this.elMiniCol.classList.toggle('hidden', !showAdvanced);
    this.root.classList.toggle('is-rep-zero', save.records.totalReps === 0 && save.maxUnlockedArea === 0);

    // Area pill, Next-Goal navigator & Trial readiness
    const area = AREAS[save.currentArea] ?? AREAS[0];
    this.elAreaName.textContent = area.name;
    this.elAreaSub.textContent = area.subtitle;
    this.elAreaPill.style.setProperty('--area-accent', area.accentColor);

    if (trial) {
      const tArea = AREAS[trial.areaTarget] ?? area;
      const wSpec = WEIGHT_BY_ID[trial.weightId];
      this.elTrialBanner.classList.remove('hidden');
      this.elGoalBar.classList.add('hidden');
      this.elTrialReadyBtn.classList.add('hidden');
      this.elTrialTitle.textContent = `${tArea.name} (${wSpec?.name ?? trial.weightId})`;
      this.elTrialReps.textContent = `${trial.repsDone} / ${trial.targetReps} 回`;
      this.elTrialTimer.textContent = formatDuration(trial.timeRemaining);
      const pct = Math.max(0, Math.min(100, (trial.timeRemaining / Math.max(1, trial.timeLimit)) * 100));
      this.elTrialFill.style.width = `${pct.toFixed(1)}%`;
    } else {
      this.elTrialBanner.classList.add('hidden');
      this.elGoalBar.classList.remove('hidden');
      const nextArea = (save.maxUnlockedArea + 1) as AreaId;
      if (save.maxUnlockedArea < 5) {
        const check = this.store.canUnlockAreaTrial(nextArea);
        this.elTrialReadyBtn.classList.toggle('hidden', !check.ok);
      } else {
        this.elTrialReadyBtn.classList.add('hidden');
      }
      this.updateGoalBar(physics);
    }

    // Gravity control visibility & active state
    const hasGrav = save.abilities.includes('gravity_control');
    this.elGravityCluster.classList.toggle('hidden', !hasGrav);
    if (hasGrav) {
      for (const [mode, btn] of this.gravityBtns.entries()) {
        btn.classList.toggle('is-active', save.gravityMode === mode);
      }
    }

    // Cosmic Limit Break button
    const hasLB = save.abilities.includes('cosmic_limit_break');
    this.elLimitBreakBtn.classList.toggle('hidden', !hasLB);
    if (hasLB) {
      if (physics.limitBreakTimer > 0) {
        this.elLimitBreakBtn.classList.add('is-active');
        this.elLimitBreakBtn.classList.remove('is-cooldown');
        this.elLimitBreakLabel.textContent = `${physics.limitBreakTimer.toFixed(1)}s`;
        this.elLimitBreakRing.style.setProperty('--cd-pct', '100%');
      } else if (physics.limitBreakCooldown > 0) {
        this.elLimitBreakBtn.classList.remove('is-active');
        this.elLimitBreakBtn.classList.add('is-cooldown');
        this.elLimitBreakLabel.textContent = `${Math.ceil(physics.limitBreakCooldown)}s`;
        const pct = Math.max(0, 100 - (physics.limitBreakCooldown / 30) * 100);
        this.elLimitBreakRing.style.setProperty('--cd-pct', `${pct.toFixed(0)}%`);
      } else {
        this.elLimitBreakBtn.classList.remove('is-active', 'is-cooldown');
        this.elLimitBreakLabel.textContent = '覚醒 Q';
        this.elLimitBreakRing.style.setProperty('--cd-pct', '100%');
      }
    }

    // Audio toggle status
    const audioStatus = this.sound.getAudioStatus();
    const muteChanged = this.lastMuteState !== save.soundMuted;
    if (muteChanged) {
      this.lastMuteState = save.soundMuted;
      const slot = this.elMuteBtn.querySelector('.sound-ico-slot');
      if (slot) {
        slot.innerHTML = iconSvg(save.soundMuted ? 'soundOff' : 'soundOn');
      }
      this.elMuteBtn.classList.toggle('is-muted', save.soundMuted);
    }
    if (muteChanged || this.lastAudioUnlocked !== audioStatus.unlocked) {
      this.lastAudioUnlocked = audioStatus.unlocked;
      this.elAudioBadge.classList.toggle('is-live', audioStatus.unlocked && !save.soundMuted);
    }

    // Only show urgent situational micro-hint (heavy bounce or severe tilt) so there's ZERO Rep-0 instruction echo!
    const stalledHeavy =
      physics.loadRatio > 0.98 &&
      physics.height < 0.42 &&
      physics.isHolding &&
      Math.abs(physics.velocity) < 0.28 &&
      !physics.isDropping;

    if (stalledHeavy) {
      this.elOnboardHint.classList.remove('hidden');
      this.elOnboardStepText.textContent = '重すぎるときは一瞬離して反動バウンス！';
    } else if (Math.abs(physics.tiltAngle) > physics.failAngle * 0.56 && !physics.isDropping) {
      this.elOnboardHint.classList.remove('hidden');
      this.elOnboardStepText.textContent = '傾いた！「← 左 / 右 →」ボタンで支えよう！';
    } else {
      this.elOnboardHint.classList.add('hidden');
    }

    // Weight telemetry header
    this.elWeightName.textContent = rig.name;
    this.elWeightMass.textContent = formatMass(rig.totalMassKg);
    const primarySpec = rig.items[0];
    this.elTraitTag.textContent = rig.recipeName
      ? `${rig.recipeName}`
      : primarySpec?.traitName ?? rig.primaryTrait;

    this.updateLoadBadge(physics);

    this.elPulseBeacon.classList.toggle('hidden', !physics.pulseActive);
    if (physics.comboCount >= 2) {
      this.elComboChip.classList.remove('hidden');
      this.elComboChip.textContent = `${physics.comboCount} 連続!`;
    } else {
      this.elComboChip.classList.add('hidden');
    }

    // Balance gauge & directional steer guide glow
    const failAngle = Math.max(0.1, physics.failAngle);
    const normTilt = Math.max(-1, Math.min(1, physics.tiltAngle / failAngle));
    const needlePct = 50 + normTilt * 48;
    this.elTiltNeedle.style.left = `${needlePct.toFixed(1)}%`;
    const inDanger = Math.abs(normTilt) > 0.68;
    this.elTiltNeedle.classList.toggle('is-danger', inDanger);
    this.elSweetZone.style.width = '36%';

    const balanceCalm =
      rig.primaryTrait === 'balanced' && Math.abs(normTilt) < 0.25 && save.records.totalReps < 3;
    this.elBalanceBlock.classList.toggle('is-calm', balanceCalm);

    // Glow the exact counter-steer button when tilting so players react instinctively!
    const needLeftSteer = normTilt > 0.34;
    const needRightSteer = normTilt < -0.34;
    this.elBtnSteerLeft.classList.toggle('is-guided', needLeftSteer);
    this.elBtnSteerRight.classList.toggle('is-guided', needRightSteer);

    if (Math.abs(physics.sloshOffset) > 0.04) {
      this.elSloshDot.classList.remove('hidden');
      const sloshPct = 50 + Math.max(-1, Math.min(1, physics.sloshOffset)) * 42;
      this.elSloshDot.style.left = `${sloshPct.toFixed(1)}%`;
    } else {
      this.elSloshDot.classList.add('hidden');
    }

    // Lift & lockout gauge
    const liftPct = Math.max(0, Math.min(100, (physics.height / 1.1) * 100));
    this.elLiftFill.style.width = `${liftPct.toFixed(1)}%`;
    const inLockout = physics.lockoutWindow > 0.15;
    this.elLockoutReady.classList.toggle('hidden', !inLockout);
    this.elTelemetry.classList.toggle('is-lockout', inLockout);
    this.elTelemetry.classList.toggle('is-fever', physics.feverTimer > 0);
    this.elTelemetry.classList.toggle('is-dropping', physics.isDropping);
    this.elLockoutZone.classList.toggle('is-lit', inLockout);

    // Update Diegetic On-Hero Timing Ring cleanly positioned to the upper-right of the hero (never over face!)
    this.updateDiegeticRing(physics, inLockout, normTilt, stalledHeavy, save.records.totalReps);

    // Lift hold button visual sync (pure intuitive Japanese)
    if (inLockout && physics.isHolding) {
      this.elBtnLiftHold.classList.add('is-release-ready');
      this.elBtnLiftHold.classList.remove('is-invite-pulse');
      this.elLiftHoldLabel.textContent = '今だ！離す！';
    } else if (physics.isHolding) {
      this.elBtnLiftHold.classList.remove('is-release-ready', 'is-invite-pulse');
      this.elLiftHoldLabel.textContent = physics.featherweightMode ? '羽根連打！' : 'そのまま上げる！';
    } else {
      this.elBtnLiftHold.classList.remove('is-release-ready');
      this.elBtnLiftHold.classList.toggle('is-invite-pulse', save.records.totalReps === 0);
      this.elLiftHoldLabel.textContent = '長押しで持ち上げ';
    }

    // Secondary meters
    this.elReboundFill.style.width = `${Math.min(100, physics.reboundCharge * 100).toFixed(0)}%`;
    this.elFatigueFill.style.width = `${Math.min(100, physics.fatigue * 100).toFixed(0)}%`;
    if (physics.feverTimer > 0) {
      const feverMax = Math.max(1, 10 + 0.3 * (save.upgrades.pump_amplifier ?? 0));
      this.elPumpFill.style.width = `${Math.min(100, (physics.feverTimer / feverMax) * 100).toFixed(0)}%`;
      this.elFeverBadge.textContent = 'フィーバー!';
      this.elFeverBadge.classList.add('is-fever');
    } else {
      this.elPumpFill.style.width = `${Math.min(100, physics.pumpGauge * 100).toFixed(0)}%`;
      this.elFeverBadge.textContent = 'パンプ';
      this.elFeverBadge.classList.remove('is-fever');
    }

    // Exercise active pill & hypertrophy meters
    const maxPart = Math.max(
      1,
      save.muscleParts.arms,
      save.muscleParts.chest,
      save.muscleParts.core,
      save.muscleParts.legs
    );
    for (const id of EXERCISE_ORDER) {
      const btn = this.exerciseBtns.get(id);
      const bar = this.exerciseBars.get(id);
      if (btn) btn.classList.toggle('is-active', save.currentExercise === id);
      if (bar) {
        const partVal = save.muscleParts[EXERCISES[id].targetPart];
        const ratio = Math.max(8, Math.min(100, (partVal / maxPart) * 100));
        bar.style.width = `${ratio.toFixed(0)}%`;
      }
    }

    // Throttled badge notification check (~2Hz)
    this.lastBadgeCheck += dt;
    if (this.lastBadgeCheck >= 0.45) {
      this.lastBadgeCheck = 0;
      this.updateDockDots();
    }
  }

  private updateDiegeticRing(
    physics: PhysicsLiftState,
    inLockout: boolean,
    normTilt: number,
    stalledHeavy: boolean,
    totalReps: number
  ): void {
    const showStarter = totalReps < 1 && !physics.isDropping;
    const showActive =
      physics.isHolding || physics.height > 0.06 || inLockout || Math.abs(normTilt) > 0.45;
    const visible = showStarter || showActive;

    this.elDiegeticRing.classList.toggle('is-visible', visible);
    if (!visible) return;

    const anchor = this.callbacks.getPopupAnchor();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const isShortLand = vh <= 460 && vw > vh;
    const isNarrow = vw <= 520;
    // Offset cleanly to the upper-right of the hero so the hero's face & popups are NEVER obscured!
    const offsetX = isNarrow ? 94 : isShortLand ? 116 : 138;
    const offsetY = isShortLand ? -14 : -22;
    const clampedX = Math.max(96, Math.min(vw - 88, anchor.x + offsetX));
    const clampedY = Math.max(isShortLand ? 96 : 148, Math.min(vh - (isShortLand ? 158 : 225), anchor.y + offsetY));
    this.elDiegeticRing.style.transform = `translate3d(calc(${clampedX.toFixed(1)}px - 50%), calc(${clampedY.toFixed(1)}px - 50%), 0)`;

    const progress = Math.max(0, Math.min(1, physics.height / 0.94));
    const dashOffset = DIEGETIC_CIRC * (1 - progress);
    this.elDiegeticArc.style.strokeDashoffset = dashOffset.toFixed(1);

    this.elDiegeticRing.classList.toggle('is-lockout', inLockout);
    this.elDiegeticRing.classList.toggle('is-starter', totalReps === 0 && !physics.isHolding);
    this.elDiegeticRing.classList.toggle('is-heavy', stalledHeavy);

    this.elDiegeticArrowLeft.classList.toggle('hidden', normTilt <= 0.42);
    this.elDiegeticArrowRight.classList.toggle('hidden', normTilt >= -0.42);

    if (inLockout && physics.isHolding) {
      this.elDiegeticCue.textContent = '今だ！離す！';
    } else if (stalledHeavy) {
      this.elDiegeticCue.textContent = '一瞬離して反動！';
    } else if (physics.isHolding) {
      this.elDiegeticCue.textContent = physics.featherweightMode
        ? '羽根リフト！'
        : `${Math.round(progress * 100)}%`;
    } else {
      this.elDiegeticCue.textContent = '長押しで上げろ！';
    }
  }

  private updateGoalBar(physics: PhysicsLiftState): void {
    const save = this.store.getSave();
    const rig = this.store.getActiveRig();
    const areaWeights = WEIGHTS.filter((w) => w.areaId <= save.maxUnlockedArea);
    const unlockedStronger = areaWeights
      .filter((w) => save.unlockedWeightIds.includes(w.id) && w.massKg > rig.totalMassKg * 1.15)
      .sort((a, b) => b.massKg - a.massKg)[0];

    const nextArea = (save.maxUnlockedArea + 1) as AreaId;
    const trialReady = save.maxUnlockedArea < 5 && this.store.canUnlockAreaTrial(nextArea).ok;

    // 1. Newly unlocked stronger weight waiting to be equipped!
    if (unlockedStronger && !save.activeCustomRig) {
      this.currentGoalAction = {
        kind: 'equip_weight',
        weightId: unlockedStronger.id,
        weightName: unlockedStronger.name,
        traitHint: `${unlockedStronger.traitName}：${unlockedStronger.traitHint}`,
      };
      this.elGoalText.textContent = `新ダンベル解禁！「${unlockedStronger.name} (${formatMass(unlockedStronger.massKg)})」`;
      this.elGoalMeta.textContent = '';
      this.elGoalFill.style.width = '100%';
      this.elGoalBar.className = 'hud-panel goal-bar is-action-ready tone-cyan';
      this.elGoalActionBtn.textContent = '今すぐ装備！';
      this.elGoalActionBtn.classList.remove('hidden');
      return;
    }

    // 2. Area Breakthrough Trial ready!
    if (trialReady) {
      const targetAreaSpec = AREAS[nextArea];
      this.currentGoalAction = { kind: 'start_trial', areaId: nextArea };
      this.elGoalText.textContent = `次の世界「${targetAreaSpec.name}」昇格試験に挑戦可能！`;
      this.elGoalMeta.textContent = '';
      this.elGoalFill.style.width = '100%';
      this.elGoalBar.className = 'hud-panel goal-bar is-action-ready tone-gold';
      this.elGoalActionBtn.textContent = '試験開始！';
      this.elGoalActionBtn.classList.remove('hidden');
      return;
    }

    // 3. First quick upgrade ready (instant dopamine teaching of Muscle Mass -> Strength!)
    const fiberCost = this.store.getUpgradeCost('fiber_density');
    if (save.records.totalReps >= 1 && save.muscleMass >= fiberCost && save.upgrades.fiber_density < 3) {
      this.currentGoalAction = {
        kind: 'buy_upgrade',
        upgradeId: 'fiber_density',
        upgradeName: UPGRADES.fiber_density.name,
      };
      this.elGoalText.textContent = `筋肉量で強化！「${UPGRADES.fiber_density.name}」Lv.${save.upgrades.fiber_density + 1}`;
      this.elGoalMeta.textContent = `${formatNumber(fiberCost)} 筋肉`;
      this.elGoalFill.style.width = '100%';
      this.elGoalBar.className = 'hud-panel goal-bar is-action-ready tone-amber';
      this.elGoalActionBtn.textContent = '今すぐ強化！';
      this.elGoalActionBtn.classList.remove('hidden');
      return;
    }

    // Passive progress goals (no action button)
    this.currentGoalAction = { kind: 'none' };
    this.elGoalActionBtn.classList.add('hidden');
    this.elGoalBar.className = 'hud-panel goal-bar';

    // 4. First rep tutorial goal
    if (save.records.totalReps === 0) {
      const pct = Math.max(0, Math.min(100, (physics.height / 0.92) * 100));
      this.elGoalText.textContent = 'まずは1回！長押しで上げて、光ったら離そう';
      this.elGoalMeta.textContent = '0 / 1 回';
      this.elGoalFill.style.width = `${pct.toFixed(0)}%`;
      return;
    }

    // 5. Next locked weight in current area
    const nextLockedWeight = WEIGHTS.find(
      (w) => w.areaId <= save.maxUnlockedArea && !save.unlockedWeightIds.includes(w.id)
    );
    if (nextLockedWeight) {
      const curStr = this.store.getEffectiveStrength();
      const pct = Math.max(4, Math.min(99, (curStr / Math.max(1, nextLockedWeight.unlockStrength)) * 100));
      this.elGoalText.textContent = `次の器具「${nextLockedWeight.name} (${formatMass(nextLockedWeight.massKg)})」まで`;
      this.elGoalMeta.textContent = `筋力 ${formatNumber(curStr)} / ${formatNumber(nextLockedWeight.unlockStrength)}`;
      this.elGoalFill.style.width = `${pct.toFixed(1)}%`;
      return;
    }

    // 6. Next area progress
    if (save.maxUnlockedArea < 5) {
      const nextSpec = AREAS[nextArea];
      const strRatio = Math.min(1, save.strength / Math.max(1, nextSpec.trialStrengthReq));
      const pumpRatio = Math.min(1, save.pumpEnergy / Math.max(1, nextSpec.trialPumpCost));
      const pct = Math.max(4, Math.min(99, ((strRatio + pumpRatio) * 0.5) * 100));
      this.elGoalText.textContent = `次の世界「${nextSpec.name}」まで`;
      this.elGoalMeta.textContent =
        strRatio < 1
          ? `筋力 ${formatNumber(save.strength)} / ${formatNumber(nextSpec.trialStrengthReq)}`
          : `パンプ ${formatNumber(save.pumpEnergy)} / ${nextSpec.trialPumpCost}`;
      this.elGoalFill.style.width = `${pct.toFixed(1)}%`;
      return;
    }

    // 7. Cosmic Endgame Goal
    const galaxy = WEIGHT_BY_ID['spiral_galaxy'];
    const curStr = this.store.getEffectiveStrength();
    const pct = Math.max(4, Math.min(100, (Math.log10(Math.max(10, curStr)) / Math.log10(galaxy.massKg)) * 100));
    this.elGoalText.textContent = save.records.cosmicCleared
      ? '宇宙制覇達成！エンドレス強化＆宇宙転生へ'
      : '最終目標「渦巻銀河」を持ち上げよう！';
    this.elGoalMeta.textContent = `${Math.round(pct)}%`;
    this.elGoalFill.style.width = `${pct.toFixed(0)}%`;
  }

  private updateLoadBadge(physics: PhysicsLiftState): void {
    if (physics.featherweightMode) {
      this.elLoadBadge.textContent = '羽根みたいに軽い！';
      this.elLoadBadge.className = 'load-badge badge-feather';
    } else if (physics.loadRatio <= 0.85) {
      this.elLoadBadge.textContent = 'ちょうどいい重さ';
      this.elLoadBadge.className = 'load-badge badge-sweet';
    } else if (physics.loadRatio <= 1.25) {
      this.elLoadBadge.textContent = '重い！反動で上げろ';
      this.elLoadBadge.className = 'load-badge badge-ego';
    } else {
      this.elLoadBadge.textContent = 'まだ重すぎる';
      this.elLoadBadge.className = 'load-badge badge-heavy';
    }
  }

  private updateDockDots(): void {
    const save = this.store.getSave();
    const effStr = this.store.getEffectiveStrength();

    // Check upgrades or abilities or trial available
    let upgradeAvail = false;
    for (const key of ['fiber_density', 'explosive_rebound', 'core_stability', 'recovery_lungs', 'pump_amplifier', 'mastery_insight', 'clone_efficiency'] as const) {
      if (save.muscleMass >= this.store.getUpgradeCost(key)) {
        upgradeAvail = true;
        break;
      }
    }
    this.dockBadges.get('upgrades')?.classList.toggle('hidden', !upgradeAvail);

    // Clone unlockable
    let cloneAvail = false;
    for (let i = 0; i < 4; i++) {
      const slot = save.cloneSlots[i];
      if (slot && !slot.unlocked) {
        const cost = this.store.getCloneSlotCost(i);
        const needAbility = i >= 2 && !save.abilities.includes('shadow_clones');
        if (!needAbility && effStr >= cost.strengthReq && save.pumpEnergy >= cost.pumpCost) {
          cloneAvail = true;
          break;
        }
      }
    }
    this.dockBadges.get('clones')?.classList.toggle('hidden', !cloneAvail);

    // Prestige ready
    this.dockBadges.get('codex')?.classList.toggle('hidden', !this.store.canPrestige());
  }
}
