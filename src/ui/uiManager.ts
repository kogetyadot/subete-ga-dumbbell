import type { GameEvent } from '../types/game';
import type { IGameStore, ISoundManager } from '../types/interfaces';
import { formatMass, formatNumber } from '../utils/format';
import { DrawersView } from './drawers';
import { HudView, type DrawerKind } from './hud';
import { OverlaysView } from './overlays';

export interface UIHooks {
  onStartPlay: () => void;
  onOpenTitle?: () => void;
  onDrawerChange: (open: boolean) => void;
  getPopupAnchor: () => { x: number; y: number };
}

export class UIManager {
  private readonly store: IGameStore;
  private readonly hooks: UIHooks;
  private readonly hud: HudView;
  private readonly drawers: DrawersView;
  private readonly overlays: OverlaysView;
  private readonly unsubState: () => void;

  constructor(
    root: HTMLElement,
    store: IGameStore,
    sound: ISoundManager,
    hooks: UIHooks
  ) {
    this.store = store;
    this.hooks = hooks;
    root.innerHTML = '';

    this.hud = new HudView(root, store, sound, {
      onToggleDrawer: (kind: DrawerKind) => {
        this.drawers.open(kind);
        this.hud.setActiveDrawer(this.drawers.getActive());
        this.hooks.onDrawerChange(this.drawers.isOpen());
      },
      onOpenTitle: () => {
        this.drawers.close();
        this.hud.setActiveDrawer(null);
        this.hooks.onDrawerChange(false);
        this.showTitleScreen();
      },
      onOpenGuide: () => {
        this.overlays.showGuide();
      },
      onToast: (title, detail, tone, icon) => {
        this.overlays.pushToast(title, detail, tone, icon);
      },
      getPopupAnchor: () => this.hooks.getPopupAnchor(),
    });

    this.drawers = new DrawersView(root, store, sound, () => {
      this.hud.setActiveDrawer(null);
      this.hooks.onDrawerChange(false);
    });

    this.overlays = new OverlaysView(root, store, sound, {
      onStartPlay: () => {
        this.hud.setVisible(true);
        this.hooks.onStartPlay();
      },
      onOpenPrestigeDrawer: () => {
        this.drawers.open('codex', 'prestige');
        this.hud.setActiveDrawer('codex');
        this.hooks.onDrawerChange(true);
      },
    });

    // Title screen starts visible, HUD stays clean behind it until game starts
    this.hud.setVisible(false);

    this.unsubState = this.store.onStateChange(() => {
      this.drawers.markDirty();
    });
  }

  renderFrame(dt: number): void {
    if (!this.overlays.isTitleVisible()) {
      this.hud.update(dt);
      this.drawers.update(dt);
    }
  }

  handleGameEvent(ev: GameEvent): void {
    const anchor = this.hooks.getPopupAnchor();

    switch (ev.type) {
      case 'rep_complete': {
        if (ev.quality === 'perfect') {
          this.hud.spawnPopup(
            ev.isCritical ? `大成功! 筋力 +${formatNumber(ev.strengthGain)}` : `ナイス! 筋力 +${formatNumber(ev.strengthGain)}`,
            'perfect',
            anchor
          );
        } else if (ev.quality === 'feather') {
          this.hud.spawnPopup(`羽根リフト! +${formatNumber(ev.strengthGain)}`, 'feather', anchor);
        } else if (ev.quality === 'chaos') {
          this.hud.spawnPopup(`カオス制覇! +${formatNumber(ev.strengthGain)}`, 'perfect', anchor);
        } else if (ev.quality === 'good') {
          this.hud.spawnPopup(`GOOD! 筋力 +${formatNumber(ev.strengthGain)}`, 'good', anchor);
        } else {
          this.hud.spawnPopup(`筋力 +${formatNumber(ev.strengthGain)}`, 'gain', anchor);
        }
        if (ev.droppedCan) {
          this.hud.spawnPopup(
            `缶ドロップ! +${formatNumber(ev.pumpGain)} パンプ`,
            'can',
            { x: anchor.x + 28, y: anchor.y - 24 }
          );
        }
        break;
      }
      case 'momentum_bounce':
        this.hud.spawnPopup('反動ブースト!', 'momentum', { x: anchor.x, y: anchor.y + 18 });
        break;
      case 'drop_crash':
        this.hud.spawnPopup('バランス崩壊!', 'drop', anchor);
        break;
      case 'fever_start':
        this.overlays.pushToast('パンプフィーバー発動！', '筋力・筋肉量の成長が大幅アップ中！', 'amber', 'flame');
        break;
      case 'limit_break_start':
        this.overlays.pushToast('ビッグバン・パンプ発動！', '10秒間 実効筋力5倍＆無疲労！', 'gold', 'flame');
        break;
      case 'weight_unlocked':
        this.overlays.pushToast(
          `新ダンベル解禁！`,
          `「${ev.weightName} (${formatMass(ev.massKg)})」が装備可能に！`,
          'gold',
          'dumbbell'
        );
        break;
      case 'mastery_up':
        this.overlays.pushToast(
          `熟練度アップ Lv.${ev.level}`,
          `${ev.weightName} の掌握度が上昇！`,
          'cyan',
          'star'
        );
        break;
      case 'recipe_discovered':
        this.overlays.pushToast(
          `隠れレシピ発見！`,
          `「${ev.name}」のボーナスが発動！`,
          'gold',
          'forge'
        );
        break;
      case 'area_unlocked':
        this.overlays.pushToast(
          `新エリア解放！`,
          `「${ev.areaName}」へ進出しました！`,
          'gold',
          'globe'
        );
        break;
      case 'trial_started':
        this.overlays.pushToast(
          `昇格試験開始`,
          `${ev.areaName} 試練: ${ev.weightName}`,
          'amber',
          'flame'
        );
        break;
      case 'trial_success':
        this.overlays.pushToast(
          `昇格試験突破！`,
          `${ev.areaName} の扉が開かれた！`,
          'gold',
          'crown'
        );
        break;
      case 'trial_failed':
        this.overlays.pushToast(`昇格試験失敗`, ev.reason, 'danger', 'alert');
        break;
      case 'ability_unlocked':
        this.overlays.pushToast(`超人アビリティ習得`, ev.name, 'cyan', 'bolt');
        break;
      case 'challenge_completed':
        this.overlays.pushToast(
          `挑戦課題クリア！`,
          `${ev.name} (+${ev.rewardPump} パンプ)`,
          'gold',
          'trophy'
        );
        break;
      case 'cosmic_victory':
        this.overlays.showVictoryModal(ev.maxLiftKg, ev.totalReps);
        break;
      case 'prestige_complete':
        this.overlays.pushToast(
          `宇宙転生完了！`,
          `ハイパーコア +${ev.coresGained} (合計 ${ev.totalCores})`,
          'gold',
          'rebirth'
        );
        break;
      default:
        break;
    }
  }

  showTitleScreen(): void {
    this.hud.setVisible(false);
    this.overlays.showTitle();
    this.hooks.onOpenTitle?.();
  }

  isTitleVisible(): boolean {
    return this.overlays.isTitleVisible();
  }

  isDrawerOpen(): boolean {
    return this.drawers.isOpen();
  }

  showHoldNudge(): void {
    this.hud.spawnPopup('長押しで上まで持ち上げよう！', 'momentum', this.hooks.getPopupAnchor());
  }

  dispose(): void {
    this.unsubState();
  }
}
