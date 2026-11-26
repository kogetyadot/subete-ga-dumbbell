import { AREAS } from '../data/catalog';
import type { IGameStore, ISoundManager } from '../types/interfaces';
import { formatDuration, formatMass, formatNumber } from '../utils/format';
import { iconSvg, type IconName } from './icons';

export type ToastTone = 'gold' | 'cyan' | 'amber' | 'danger';

export interface OverlaysCallbacks {
  onStartPlay: () => void;
  onOpenPrestigeDrawer: () => void;
}

export class OverlaysView {
  readonly root: HTMLElement;
  private readonly store: IGameStore;
  private readonly sound: ISoundManager;
  private readonly callbacks: OverlaysCallbacks;

  private elTitleScreen!: HTMLElement;
  private elTitleVideo!: HTMLVideoElement;
  private elStartBtn!: HTMLButtonElement;
  private elStartLabel!: HTMLElement;
  private elTitleTransferBtn!: HTMLButtonElement;

  private elTransferModal!: HTMLElement;
  private elTransferInput!: HTMLTextAreaElement;
  private elTransferStatus!: HTMLElement;
  private elTransferCancel!: HTMLButtonElement;
  private elTransferConfirm!: HTMLButtonElement;

  private elGuideModal!: HTMLElement;
  private elGuideClose!: HTMLButtonElement;

  private elOfflineModal!: HTMLElement;
  private elOfflineDuration!: HTMLElement;
  private elOfflineReps!: HTMLElement;
  private elOfflineStr!: HTMLElement;
  private elOfflineMus!: HTMLElement;
  private elOfflineBtn!: HTMLButtonElement;

  private elVictoryModal!: HTMLElement;
  private elVictoryMaxLift!: HTMLElement;
  private elVictoryReps!: HTMLElement;
  private elVictoryTonnage!: HTMLElement;
  private elVictoryContinue!: HTMLButtonElement;
  private elVictoryPrestige!: HTMLButtonElement;

  private elToastStack!: HTMLElement;
  private titleVisible = true;

  constructor(
    parent: HTMLElement,
    store: IGameStore,
    sound: ISoundManager,
    callbacks: OverlaysCallbacks
  ) {
    this.store = store;
    this.sound = sound;
    this.callbacks = callbacks;

    this.root = document.createElement('div');
    this.root.className = 'overlays-root';
    this.buildDom();
    parent.appendChild(this.root);
    this.bindEvents();
    this.syncTitleCopy();
  }

  private buildDom(): void {
    this.root.innerHTML = `
      <!-- Dramatic Arcade Title Screen -->
      <section class="title-screen" id="screen-title" aria-label="タイトル画面">
        <div class="title-video-backdrop">
          <video
            id="title-attract-video"
            class="title-attract-video"
            src="./assets/video/title_attract.mp4"
            autoplay
            muted
            loop
            playsinline
            preload="auto"
          ></video>
          <div class="title-scrim"></div>
        </div>

        <div class="title-card">
          <div class="title-emblem-wrap">
            <img
              src="./assets/images/logo_emblem.png"
              alt="すべてがダンベル エンブレム"
              class="title-emblem"
            />
          </div>

          <div class="title-brand">
            <span class="title-kicker">3D物理インクリメンタル筋トレ</span>
            <h1 class="title-ja">すべてがダンベル</h1>
            <p class="title-en">EVERYTHING IS A DUMBBELL</p>
          </div>

          <div class="title-legend" aria-label="基本操作">
            <span class="legend-chip">${iconSvg('bolt')} <strong>1.</strong> 長押しで持ち上げ</span>
            <span class="legend-chip">${iconSvg('star')} <strong>2.</strong> 光ったら離す！</span>
            <span class="legend-chip">${iconSvg('globe')} <strong>3.</strong> 冷蔵庫・銀河へ進化</span>
          </div>

          <div class="title-cta-group">
            <button type="button" class="btn-start-game" id="btn-start-game">
              <span class="btn-start-ico">${iconSvg('play')}</span>
              <span id="title-start-label">トレーニング開始</span>
            </button>
            <button type="button" class="btn-title-secondary" id="btn-title-transfer">
              ${iconSvg('key')} 引き継ぎコードで復元
            </button>
          </div>
        </div>
      </section>

      <!-- Visual 3-Step Quick Guide Modal -->
      <section class="modal-backdrop hidden" id="modal-guide" role="dialog" aria-modal="true" aria-label="遊び方ガイド">
        <div class="modal-card guide-modal-card">
          <div class="modal-badge">${iconSvg('help')} HOW TO PLAY</div>
          <h2 class="modal-title">3ステップでわかる遊び方</h2>
          <div class="guide-steps">
            <div class="guide-step">
              <span class="gs-num">1</span>
              <div class="gs-body">
                <strong>長押しで持ち上げ → 光ったら離す！</strong>
                <p>画面・中央ボタン・Spaceキーを長押し。頂上の黄金ゾーンで離すと大成功＆パンプ獲得！</p>
              </div>
            </div>
            <div class="guide-step">
              <span class="gs-num">2</span>
              <div class="gs-body">
                <strong>傾いたら「← 左 / 右 →」でバランス維持</strong>
                <p>冷蔵庫やポリタンクは傾きます。光る方向のボタン（またはA・Dキー）で支えよう。重すぎる時は一瞬離して反動バウンス！</p>
              </div>
            </div>
            <div class="guide-step">
              <span class="gs-num">3</span>
              <div class="gs-body">
                <strong>上部の「次の目標」に沿って巨大化！</strong>
                <p>筋肉量で強化し、新ダンベルへ持ち替え。昇格試験を突破して商店街・大都市・宇宙・渦巻銀河へ進出しよう！</p>
              </div>
            </div>
          </div>
          <button type="button" class="btn-gold full-width" id="btn-guide-close">
            ${iconSvg('check')} さあ鍛えよう！
          </button>
        </div>
      </section>

      <!-- Title Transfer Code Restore Modal -->
      <section class="modal-backdrop hidden" id="modal-transfer" role="dialog" aria-modal="true" aria-label="引き継ぎコード復元">
        <div class="modal-card transfer-modal-card">
          <div class="modal-badge">${iconSvg('key')} DATA TRANSFER</div>
          <h2 class="modal-title">引き継ぎコードで復元</h2>
          <p class="modal-sub">発行した「SGD1-...」コードを貼り付けて復元します。</p>
          <textarea
            id="title-transfer-input"
            class="transfer-textarea"
            rows="4"
            spellcheck="false"
            autocomplete="off"
            placeholder="SGD1-... の引き継ぎコードを貼り付け"
          ></textarea>
          <p class="transfer-status hidden" id="title-transfer-status"></p>
          <div class="victory-actions">
            <button type="button" class="btn-ghost" id="btn-title-transfer-cancel">閉じる</button>
            <button type="button" class="btn-gold" id="btn-title-transfer-confirm">
              ${iconSvg('check')} 復元して反映
            </button>
          </div>
        </div>
      </section>

      <!-- Offline Gains Modal -->
      <section class="modal-backdrop hidden" id="modal-offline" role="dialog" aria-modal="true" aria-label="放置トレーニング成果">
        <div class="modal-card offline-card">
          <div class="modal-badge">${iconSvg('clones')} SHADOW CLONE REPORT</div>
          <h2 class="modal-title">分身オートトレーニング完了</h2>
          <p class="modal-sub" id="offline-duration">経過時間: 0分</p>
          <div class="modal-stats-grid">
            <div class="ms-box">
              <span>自動レップ</span>
              <strong id="offline-reps">0</strong>
            </div>
            <div class="ms-box">
              <span>獲得筋力 STR</span>
              <strong id="offline-str">+0</strong>
            </div>
            <div class="ms-box">
              <span>獲得筋肉量</span>
              <strong id="offline-mus">+0</strong>
            </div>
          </div>
          <button type="button" class="btn-gold full-width" id="btn-claim-offline">
            ${iconSvg('check')} 成果を受け取る
          </button>
        </div>
      </section>

      <!-- Cosmic Victory Modal -->
      <section class="modal-backdrop hidden" id="modal-victory" role="dialog" aria-modal="true" aria-label="銀河制覇リザルト">
        <div class="modal-card victory-card">
          <div class="victory-crest-wrap">
            <img
              src="./assets/images/logo_emblem.png"
              alt="COSMIC CHAMPION CREST"
              class="victory-crest-img"
            />
          </div>
          <div class="modal-badge victory-badge">${iconSvg('crown')} COSMIC CHAMPION</div>
          <h2 class="modal-title">渦巻銀河リフト達成！</h2>
          <p class="modal-sub">宇宙のすべてが、あなたのダンベルとなった。</p>
          <div class="modal-stats-grid">
            <div class="ms-box">
              <span>最大単発挙上</span>
              <strong id="victory-max-lift">0</strong>
            </div>
            <div class="ms-box">
              <span>累計レップ数</span>
              <strong id="victory-reps">0</strong>
            </div>
            <div class="ms-box">
              <span>累計総重量</span>
              <strong id="victory-tonnage">0</strong>
            </div>
          </div>
          <div class="victory-actions">
            <button type="button" class="btn-primary" id="btn-continue-endless">
              エンドレス継続
            </button>
            <button type="button" class="btn-gold" id="btn-victory-prestige">
              ${iconSvg('rebirth')} 宇宙転生へ
            </button>
          </div>
        </div>
      </section>

      <!-- Arcade Event Toast Stack -->
      <div class="toast-stack" id="toast-stack" aria-live="polite"></div>
    `;

    this.elTitleScreen = this.root.querySelector('#screen-title')!;
    this.elTitleVideo = this.root.querySelector('#title-attract-video')!;
    this.elStartBtn = this.root.querySelector('#btn-start-game')!;
    this.elStartLabel = this.root.querySelector('#title-start-label')!;
    this.elTitleTransferBtn = this.root.querySelector('#btn-title-transfer')!;

    this.elGuideModal = this.root.querySelector('#modal-guide')!;
    this.elGuideClose = this.root.querySelector('#btn-guide-close')!;

    this.elTransferModal = this.root.querySelector('#modal-transfer')!;
    this.elTransferInput = this.root.querySelector('#title-transfer-input')!;
    this.elTransferStatus = this.root.querySelector('#title-transfer-status')!;
    this.elTransferCancel = this.root.querySelector('#btn-title-transfer-cancel')!;
    this.elTransferConfirm = this.root.querySelector('#btn-title-transfer-confirm')!;

    this.elOfflineModal = this.root.querySelector('#modal-offline')!;
    this.elOfflineDuration = this.root.querySelector('#offline-duration')!;
    this.elOfflineReps = this.root.querySelector('#offline-reps')!;
    this.elOfflineStr = this.root.querySelector('#offline-str')!;
    this.elOfflineMus = this.root.querySelector('#offline-mus')!;
    this.elOfflineBtn = this.root.querySelector('#btn-claim-offline')!;

    this.elVictoryModal = this.root.querySelector('#modal-victory')!;
    this.elVictoryMaxLift = this.root.querySelector('#victory-max-lift')!;
    this.elVictoryReps = this.root.querySelector('#victory-reps')!;
    this.elVictoryTonnage = this.root.querySelector('#victory-tonnage')!;
    this.elVictoryContinue = this.root.querySelector('#btn-continue-endless')!;
    this.elVictoryPrestige = this.root.querySelector('#btn-victory-prestige')!;

    this.elToastStack = this.root.querySelector('#toast-stack')!;
  }

  private bindEvents(): void {
    // Graceful video handling if missing or autoplay blocked
    this.elTitleVideo.addEventListener('error', () => {
      this.elTitleVideo.classList.add('hidden');
    });
    this.elTitleVideo.addEventListener('loadeddata', () => {
      if (!this.titleVisible) return;
      this.elTitleVideo.classList.add('is-ready');
      this.elTitleVideo.play().catch(() => {
        /* autoplay blocked in headless/restricted context - silent fallback */
      });
    });

    this.elStartBtn.addEventListener('click', () => {
      this.sound.unlock();
      this.sound.playUiClick('confirm');
      this.hideTitle();
      this.callbacks.onStartPlay();
      this.checkOfflineModal();
    });

    this.elGuideClose.addEventListener('click', () => {
      this.sound.playUiClick('tap');
      this.elGuideModal.classList.add('hidden');
    });
    this.elGuideModal.addEventListener('click', (e) => {
      if (e.target === this.elGuideModal) {
        this.sound.playUiClick('tap');
        this.elGuideModal.classList.add('hidden');
      }
    });

    this.elTitleTransferBtn.addEventListener('click', () => {
      this.sound.unlock();
      this.sound.playUiClick('drawer');
      this.elTransferInput.value = '';
      this.elTransferStatus.textContent = '';
      this.elTransferStatus.className = 'transfer-status hidden';
      this.elTransferModal.classList.remove('hidden');
      this.elTransferInput.focus();
    });

    this.elTransferCancel.addEventListener('click', () => {
      this.sound.playUiClick('tap');
      this.elTransferModal.classList.add('hidden');
    });

    this.elTransferConfirm.addEventListener('click', () => {
      const code = this.elTransferInput.value;
      const res = this.store.importTransferCode(code);
      if (!res.ok) {
        this.sound.playUiClick('error');
        this.elTransferStatus.textContent = res.error;
        this.elTransferStatus.className = 'transfer-status is-error';
        return;
      }
      this.sound.playUiClick('confirm');
      this.syncTitleCopy();
      this.elTransferModal.classList.add('hidden');
      const areaName = AREAS[res.save.currentArea]?.name ?? '自室・町ジム';
      this.pushToast(
        'セーブデータを復元しました',
        `${areaName} / 筋力 ${formatNumber(res.save.strength)}`,
        'cyan',
        'check'
      );
    });

    this.elOfflineBtn.addEventListener('click', () => {
      this.sound.playUiClick('confirm');
      this.store.dismissOfflineReport();
      this.elOfflineModal.classList.add('hidden');
    });

    this.elVictoryContinue.addEventListener('click', () => {
      this.sound.playUiClick('confirm');
      this.elVictoryModal.classList.add('hidden');
    });

    this.elVictoryPrestige.addEventListener('click', () => {
      this.sound.playUiClick('confirm');
      this.elVictoryModal.classList.add('hidden');
      this.callbacks.onOpenPrestigeDrawer();
    });
  }

  showGuide(): void {
    this.elGuideModal.classList.remove('hidden');
  }

  private syncTitleCopy(): void {
    const save = this.store.getSave();
    const hasProgress = save.records.totalReps > 0 || save.strength > 15 || save.records.prestigeCount > 0;
    this.elStartLabel.textContent = hasProgress ? '続きから鍛える' : 'トレーニング開始';
  }

  showTitle(): void {
    this.titleVisible = true;
    this.syncTitleCopy();
    this.elTitleScreen.classList.remove('hidden');
    this.elTitleVideo.play?.().catch(() => {});
  }

  hideTitle(): void {
    this.titleVisible = false;
    this.elTitleScreen.classList.add('hidden');
    this.elTitleVideo.pause?.();
  }

  isTitleVisible(): boolean {
    return this.titleVisible;
  }

  checkOfflineModal(): void {
    const report = this.store.getOfflineReport();
    if (!report || (report.strengthGained <= 0 && report.repsDone <= 0)) {
      return;
    }
    this.elOfflineDuration.textContent = `放置時間: ${formatDuration(report.cappedSeconds)} (分身 ${report.activeClones}体稼働)`;
    this.elOfflineReps.textContent = formatNumber(report.repsDone);
    this.elOfflineStr.textContent = `+${formatNumber(report.strengthGained)}`;
    this.elOfflineMus.textContent = `+${formatNumber(report.muscleGained)}`;
    this.elOfflineModal.classList.remove('hidden');
  }

  showVictoryModal(maxLiftKg: number, totalReps: number): void {
    const rec = this.store.getSave().records;
    this.elVictoryMaxLift.textContent = formatMass(maxLiftKg);
    this.elVictoryReps.textContent = formatNumber(totalReps);
    this.elVictoryTonnage.textContent = formatMass(rec.totalTonnageKg);
    this.elVictoryModal.classList.remove('hidden');
  }

  pushToast(title: string, detail: string, tone: ToastTone = 'amber', icon: IconName = 'star'): void {
    const toast = document.createElement('div');
    toast.className = `arcade-toast tone-${tone}`;
    toast.innerHTML = `
      <span class="toast-ico">${iconSvg(icon)}</span>
      <div class="toast-body">
        <strong class="toast-title">${title}</strong>
        <span class="toast-detail">${detail}</span>
      </div>
    `;
    this.elToastStack.appendChild(toast);

    while (this.elToastStack.children.length > 4) {
      this.elToastStack.firstElementChild?.remove();
    }

    window.setTimeout(() => {
      toast.classList.add('is-exiting');
      window.setTimeout(() => toast.remove(), 260);
    }, 3200);
  }
}
