import {
  ABILITIES,
  AREAS,
  CHALLENGES,
  COMBO_RECIPES,
  PRESTIGE_PERKS,
  UPGRADES,
  UPGRADE_ORDER,
  WEIGHTS,
  WEIGHT_BY_ID,
  getAreaWeights,
} from '../data/catalog';
import { buildComputedRigFromCustom, matchComboRecipe } from '../engine/combiner';
import type {
  AreaId,
  CombineMode,
  CustomRigConfig,
  PrestigePerkId,
  UpgradeId,
  WeightSpec,
} from '../types/game';
import type { IGameStore, ISoundManager } from '../types/interfaces';
import { formatMass, formatNumber } from '../utils/format';
import type { DrawerKind } from './hud';
import { iconSvg } from './icons';

type WeightsTab = 'catalog' | 'forge';
type CodexTab = 'collection' | 'recipes' | 'challenges' | 'prestige';

const COMBINE_MODES: { id: CombineMode; label: string; desc: string }[] = [
  { id: 'stack', label: 'タワー積み', desc: '縦積載・高重心ハイリスク超倍率' },
  { id: 'link', label: 'バーベル連結', desc: '左右連結・非対称でも長尺しなり大' },
  { id: 'pack', label: 'コンテナ詰め', desc: '母艦に詰め込み安定&熟練共鳴' },
];

export class DrawersView {
  readonly root: HTMLElement;
  private readonly store: IGameStore;
  private readonly sound: ISoundManager;
  private readonly onCloseCb: () => void;

  private activeDrawer: DrawerKind | null = null;
  private weightsTab: WeightsTab = 'catalog';
  private selectedAreaTab: AreaId = 0;
  private codexTab: CodexTab = 'collection';

  // Custom Rig Builder state
  private forgeMode: CombineMode = 'stack';
  private forgeItemIds: string[] = ['iron_dumbbell', 'water_jug_bar'];

  // DOM refs
  private elPanel!: HTMLElement;
  private elHeaderTitle!: HTMLElement;
  private elBody!: HTMLElement;
  private elCloseBtn!: HTMLButtonElement;

  private dirty = true;
  private refreshAccum = 0;
  private lastSnapshotKey = '';
  private pointerInteracting = false;
  private transferExportedCode = '';
  private transferStatus = '';
  private transferStatusError = false;

  constructor(
    parent: HTMLElement,
    store: IGameStore,
    sound: ISoundManager,
    onClose: () => void
  ) {
    this.store = store;
    this.sound = sound;
    this.onCloseCb = onClose;

    this.root = document.createElement('aside');
    this.root.className = 'drawer-shell hidden';
    this.root.setAttribute('aria-hidden', 'true');
    this.root.innerHTML = `
      <div class="drawer-backdrop" id="drawer-backdrop"></div>
      <div class="drawer-panel" id="drawer-panel" role="dialog" aria-modal="false">
        <header class="drawer-header">
          <div class="drawer-title-group">
            <span class="drawer-title-ico" id="drawer-title-ico">${iconSvg('forge')}</span>
            <h2 class="drawer-title" id="drawer-title">メニュー</h2>
          </div>
          <button type="button" class="drawer-close" id="btn-drawer-close" aria-label="閉じる">
            ${iconSvg('close')}
          </button>
        </header>
        <div class="drawer-body" id="drawer-body"></div>
      </div>
    `;

    parent.appendChild(this.root);

    this.elPanel = this.root.querySelector('#drawer-panel')!;
    this.elHeaderTitle = this.root.querySelector('#drawer-title')!;
    this.elBody = this.root.querySelector('#drawer-body')!;
    this.elCloseBtn = this.root.querySelector('#btn-drawer-close')!;

    this.elCloseBtn.addEventListener('click', () => {
      this.sound.playUiClick('tap');
      this.close();
    });
    this.root.querySelector('#drawer-backdrop')?.addEventListener('click', () => {
      this.sound.playUiClick('tap');
      this.close();
    });

    this.elPanel.addEventListener('pointerdown', () => {
      this.pointerInteracting = true;
    });
    const endPointer = (): void => {
      this.pointerInteracting = false;
    };
    window.addEventListener('pointerup', endPointer);
    window.addEventListener('pointercancel', endPointer);

    this.bindDelegatedActions();
  }

  getActive(): DrawerKind | null {
    return this.activeDrawer;
  }

  isOpen(): boolean {
    return this.activeDrawer !== null;
  }

  open(kind: DrawerKind, initialCodexTab?: CodexTab): void {
    if (this.activeDrawer === kind && !initialCodexTab) {
      this.close();
      return;
    }
    this.activeDrawer = kind;
    if (kind === 'codex' && initialCodexTab) {
      this.codexTab = initialCodexTab;
    }
    this.selectedAreaTab = this.store.getSave().currentArea;
    this.syncForgeDefaults();
    this.dirty = true;
    this.root.classList.remove('hidden');
    this.root.setAttribute('aria-hidden', 'false');
    this.elPanel.classList.add('is-open');
    this.renderIfNeeded(true);
  }

  close(): void {
    if (!this.activeDrawer) return;
    this.activeDrawer = null;
    this.pointerInteracting = false;
    this.elPanel.classList.remove('is-open');
    this.root.classList.add('hidden');
    this.root.setAttribute('aria-hidden', 'true');
    this.onCloseCb();
  }

  markDirty(): void {
    this.dirty = true;
  }

  update(dt: number): void {
    if (!this.activeDrawer) return;
    if (this.pointerInteracting) return;
    const focused = document.activeElement;
    if (
      focused instanceof HTMLElement &&
      this.elPanel.contains(focused) &&
      (focused.tagName === 'TEXTAREA' || focused.tagName === 'INPUT')
    ) {
      return;
    }
    this.refreshAccum += dt;
    if (this.dirty) {
      this.refreshAccum = 0;
      this.renderIfNeeded(false);
    } else if (this.refreshAccum >= 1.0) {
      this.refreshAccum = 0;
      this.renderIfNeeded(false);
    }
  }

  private syncForgeDefaults(): void {
    const save = this.store.getSave();
    const valid = this.forgeItemIds.filter((id) => save.unlockedWeightIds.includes(id));
    if (valid.length < 2) {
      this.forgeItemIds = save.unlockedWeightIds.slice(0, Math.min(2, save.unlockedWeightIds.length));
      if (this.forgeItemIds.length === 1) {
        this.forgeItemIds.push(this.forgeItemIds[0]);
      }
    }
  }

  private computeSnapshotKey(): string {
    const save = this.store.getSave();
    const upgradeAffordMask =
      this.activeDrawer === 'upgrades'
        ? UPGRADE_ORDER.map((id) => (save.muscleMass >= this.store.getUpgradeCost(id) ? '1' : '0')).join('')
        : '';
    return [
      this.activeDrawer,
      this.weightsTab,
      this.selectedAreaTab,
      this.codexTab,
      this.forgeMode,
      this.forgeItemIds.join(','),
      save.currentArea,
      save.maxUnlockedArea,
      save.selectedWeightId,
      save.offhandWeightId ?? '-',
      save.activeCustomRig?.id ?? '-',
      save.savedCustomRigs.length,
      formatNumber(save.strength),
      this.activeDrawer === 'upgrades' ? formatNumber(save.muscleMass) : '',
      upgradeAffordMask,
      Math.floor(save.pumpEnergy),
      save.unlockedWeightIds.length,
      save.abilities.join(','),
      save.completedChallenges.length,
      save.discoveredRecipes.length,
      save.hyperCores,
      save.prestigePerks.join(','),
      save.cloneSlots.map((c) => `${c.unlocked ? 1 : 0}:${c.assignedWeightId ?? '-'}`).join('|'),
      Object.values(save.upgrades).join(','),
      Object.values(save.weightMasteryLevel).join(','),
    ].join('#');
  }

  private renderIfNeeded(force: boolean): void {
    if (!this.activeDrawer) return;
    const key = this.computeSnapshotKey();
    this.dirty = false;
    if (!force && key === this.lastSnapshotKey) {
      return;
    }
    this.lastSnapshotKey = key;

    const prevScroll = this.elBody.scrollTop;
    const icoEl = this.root.querySelector('#drawer-title-ico');
    if (this.activeDrawer === 'weights') {
      this.elHeaderTitle.textContent = '重量物・カスタム工房';
      if (icoEl) icoEl.innerHTML = iconSvg('forge');
      this.renderWeightsDrawer();
    } else if (this.activeDrawer === 'upgrades') {
      this.elHeaderTitle.textContent = '筋力強化・超能力';
      if (icoEl) icoEl.innerHTML = iconSvg('bolt');
      this.renderUpgradesDrawer();
    } else if (this.activeDrawer === 'clones') {
      this.elHeaderTitle.textContent = '残像分身オート';
      if (icoEl) icoEl.innerHTML = iconSvg('clones');
      this.renderClonesDrawer();
    } else if (this.activeDrawer === 'codex') {
      this.elHeaderTitle.textContent = '図鑑・挑戦・宇宙転生';
      if (icoEl) icoEl.innerHTML = iconSvg('codex');
      this.renderCodexDrawer();
    }
    this.elBody.scrollTop = prevScroll;
  }

  private renderWeightsDrawer(): void {
    const save = this.store.getSave();
    const effStr = this.store.getEffectiveStrength();
    const hasDualWield = save.abilities.includes('dual_wield');

    const tabsHtml = `
      <div class="drawer-subtabs">
        <button type="button" class="subtab-btn ${this.weightsTab === 'catalog' ? 'is-active' : ''}" data-action="weights-tab" data-tab="catalog">
          ${iconSvg('dumbbell')} 器具リスト
        </button>
        <button type="button" class="subtab-btn ${this.weightsTab === 'forge' ? 'is-active' : ''}" data-action="weights-tab" data-tab="forge">
          ${iconSvg('forge')} カスタムリグ工房
        </button>
      </div>
    `;

    if (this.weightsTab === 'forge') {
      this.elBody.innerHTML = tabsHtml + this.buildForgeHtml();
      return;
    }

    const areaChips = AREAS.map((area) => {
      const unlocked = area.id <= save.maxUnlockedArea;
      const active = this.selectedAreaTab === area.id;
      const currentBadge = save.currentArea === area.id ? '・現在' : '';
      return `
        <button type="button"
          class="area-chip ${active ? 'is-active' : ''} ${unlocked ? '' : 'is-locked'}"
          data-action="select-area-tab" data-area="${area.id}">
          ${unlocked ? '' : iconSvg('lock', 'mini-ico')}
          <span>${area.name}${currentBadge}</span>
        </button>
      `;
    }).join('');

    const areaSpec = AREAS[this.selectedAreaTab] ?? AREAS[0];
    const areaUnlocked = areaSpec.id <= save.maxUnlockedArea;
    const switchAreaBtn =
      areaUnlocked && save.currentArea !== areaSpec.id
        ? `<button type="button" class="btn-accent btn-sm" data-action="travel-area" data-area="${areaSpec.id}">このエリアへ移動</button>`
        : '';

    const weights = getAreaWeights(this.selectedAreaTab);
    const cardsHtml = weights
      .map((w) => {
        const isUnlocked = save.unlockedWeightIds.includes(w.id);
        const isEquipped = !save.activeCustomRig && save.selectedWeightId === w.id;
        const isOffhand = save.offhandWeightId === w.id;
        const canClaim = effStr >= w.unlockStrength;
        const mLevel = save.weightMasteryLevel[w.id] ?? 0;
        const mReps = save.weightMasteryReps[w.id] ?? 0;
        const reqReps = Math.round(w.masteryBaseReps * Math.pow(1.45, mLevel));
        const mPct = Math.min(100, (mReps / Math.max(1, reqReps)) * 100);
        const loadRatio = w.massKg / Math.max(1, effStr);
        const feelTag =
          loadRatio < 0.28 ? '羽根 FEATHER' : loadRatio <= 0.88 ? '最適 SWEET' : loadRatio <= 1.3 ? '限界挑戦' : '超重';

        let actionHtml = '';
        if (isUnlocked) {
          actionHtml = `
            <button type="button" class="btn-card ${isEquipped ? 'is-equipped' : 'btn-primary'}" data-action="equip-weight" data-weight="${w.id}">
              ${isEquipped ? `${iconSvg('check')} 装備中` : '装備する'}
            </button>
            ${
              hasDualWield && !isEquipped
                ? `<button type="button" class="btn-card ${isOffhand ? 'is-offhand' : 'btn-ghost'}" data-action="offhand-weight" data-weight="${w.id}">
                    ${isOffhand ? '左手解除' : '左手二刀流'}
                  </button>`
                : ''
            }
          `;
        } else if (areaUnlocked && canClaim) {
          actionHtml = `
            <button type="button" class="btn-card btn-gold" data-action="equip-weight" data-weight="${w.id}">
              ${iconSvg('bolt')} 解禁＆装備!
            </button>
          `;
        } else {
          actionHtml = `
            <div class="lock-req">
              ${iconSvg('lock')} 必要筋力 ${formatNumber(w.unlockStrength)}
            </div>
          `;
        }

        return `
          <article class="weight-card ${isEquipped ? 'is-equipped' : ''} ${isUnlocked ? '' : 'is-locked'}">
            <div class="wc-swatch" style="--c1:${w.primaryColor}; --c2:${w.secondaryColor}; --ca:${w.accentColor}"></div>
            <div class="wc-main">
              <div class="wc-top">
                <div>
                  <h3 class="wc-name">${w.name}</h3>
                  <span class="wc-sub">${formatMass(w.massKg)} ・ ${w.traitName}</span>
                </div>
                <span class="wc-feel">${feelTag}</span>
              </div>
              <p class="wc-hint">${w.traitHint}</p>
              <div class="wc-mastery">
                <span>熟練 Lv.${mLevel}</span>
                <span class="wc-bar"><span class="wc-bar-fill" style="width:${mPct.toFixed(0)}%"></span></span>
                <span>${mReps}/${reqReps}</span>
              </div>
              <div class="wc-actions">${actionHtml}</div>
            </div>
          </article>
        `;
      })
      .join('');

    this.elBody.innerHTML = `
      ${tabsHtml}
      <div class="area-strip">${areaChips}</div>
      <div class="area-banner">
        <div>
          <div class="ab-name">${areaSpec.name}</div>
          <div class="ab-sub">${areaSpec.subtitle}</div>
        </div>
        ${switchAreaBtn}
      </div>
      <div class="card-stack">${cardsHtml}</div>
    `;
  }

  private buildForgeHtml(): string {
    const save = this.store.getSave();
    const unlockedSpecs = save.unlockedWeightIds
      .map((id) => WEIGHT_BY_ID[id])
      .filter((w): w is WeightSpec => Boolean(w));

    const modeButtons = COMBINE_MODES.map(
      (m) => `
      <button type="button" class="forge-mode-btn ${this.forgeMode === m.id ? 'is-active' : ''}" data-action="forge-mode" data-mode="${m.id}">
        <strong>${m.label}</strong>
        <span>${m.desc}</span>
      </button>
    `
    ).join('');

    const selectedSpecs = this.forgeItemIds
      .map((id) => WEIGHT_BY_ID[id])
      .filter((w): w is WeightSpec => Boolean(w));

    const previewRig = buildComputedRigFromCustom({
      id: 'preview',
      name: 'Preview',
      mode: this.forgeMode,
      itemIds: this.forgeItemIds,
    });
    const matchedRecipe = matchComboRecipe(this.forgeMode, this.forgeItemIds);
    const hasOverload = save.abilities.includes('overload_resonance');
    const overloadBonus = hasOverload && selectedSpecs.length >= 3 ? 1 + (selectedSpecs.length - 2) * 0.25 : 1;
    const combinedMult =
      previewRig.balanceBonusMult *
      overloadBonus *
      (matchedRecipe ? 1 + matchedRecipe.globalMultBonus : 1);

    const slotsHtml = selectedSpecs
      .map(
        (w, idx) => `
        <div class="forge-slot-chip">
          <span class="fsc-dot" style="background:${w.accentColor}"></span>
          <span class="fsc-name">${this.forgeMode === 'pack' && idx === 0 ? '[母艦] ' : ''}${w.name}</span>
          <span class="fsc-mass">${formatMass(w.massKg)}</span>
          ${
            selectedSpecs.length > 1
              ? `<button type="button" class="fsc-del" data-action="forge-remove" data-idx="${idx}">${iconSvg('close')}</button>`
              : ''
          }
        </div>
      `
      )
      .join('');

    const firstIsVessel = Boolean(selectedSpecs[0]?.canContain);
    const pickerHtml = unlockedSpecs
      .map((w) => {
        const disabled =
          this.forgeItemIds.length >= 4 ||
          (this.forgeMode === 'pack' && !firstIsVessel && !w.canContain && this.forgeItemIds.length === 0);
        const packBadge = this.forgeMode === 'pack' && w.canContain ? ' [容器]' : '';
        return `
          <button type="button" class="forge-pick-btn" data-action="forge-add" data-weight="${w.id}" ${disabled ? 'disabled' : ''}>
            <span class="fp-color" style="background:${w.primaryColor}"></span>
            <span class="fp-name">${w.name}${packBadge}</span>
            <span class="fp-mass">${formatMass(w.massKg)}</span>
            <span class="fp-plus">${iconSvg('plus')}</span>
          </button>
        `;
      })
      .join('');

    const savedRigsHtml = save.savedCustomRigs
      .map((rig) => {
        const isActive = save.activeCustomRig?.id === rig.id;
        return `
          <div class="saved-rig-row ${isActive ? 'is-active' : ''}">
            <div class="srr-info">
              <strong>${rig.name}</strong>
              <span>${rig.mode.toUpperCase()} / ${rig.itemIds.length}連結</span>
            </div>
            <div class="srr-actions">
              <button type="button" class="btn-sm ${isActive ? 'is-equipped' : 'btn-primary'}" data-action="equip-saved-rig" data-rig-id="${rig.id}">
                ${isActive ? '装備中' : '装備'}
              </button>
              <button type="button" class="btn-sm btn-ghost" data-action="delete-saved-rig" data-rig-id="${rig.id}">
                ${iconSvg('close')}
              </button>
            </div>
          </div>
        `;
      })
      .join('');

    const comRisk =
      previewRig.effectiveComHeight > 1.35
        ? '超高重心'
        : Math.abs(previewRig.effectiveComOffset) > 0.12
        ? '偏重心'
        : '安定';

    return `
      <div class="forge-wrap">
        <div class="forge-section">
          <div class="section-label">1. 合体モードを選択</div>
          <div class="forge-modes">${modeButtons}</div>
        </div>

        <div class="forge-section">
          <div class="section-label">2. 搭載パーツ (${selectedSpecs.length} / 4)</div>
          <div class="forge-slots">${slotsHtml}</div>
          <div class="forge-preview">
            <div class="fp-row"><span>合計質量</span><strong>${formatMass(previewRig.totalMassKg)}</strong></div>
            <div class="fp-row"><span>重心バランス / 総合倍率</span><strong class="text-cyan">${comRisk} / x${combinedMult.toFixed(2)}</strong></div>
            ${
              matchedRecipe
                ? `<div class="recipe-match">${iconSvg('star')} レシピ一致: ${matchedRecipe.name} (${matchedRecipe.bonusDescription})</div>`
                : `<div class="recipe-hint">特定の組み合わせで隠れコンボレシピが発動！</div>`
            }
          </div>
          <div class="forge-cta-row">
            <button type="button" class="btn-primary" data-action="forge-equip" ${selectedSpecs.length < 2 ? 'disabled' : ''}>
              ${iconSvg('bolt')} この複合リグを装備
            </button>
            <button type="button" class="btn-ghost" data-action="forge-save" ${selectedSpecs.length < 2 ? 'disabled' : ''}>
              保存
            </button>
          </div>
        </div>

        <div class="forge-section">
          <div class="section-label">3. 解禁済み重量物を追加</div>
          <div class="forge-picker">${pickerHtml}</div>
        </div>

        ${
          save.savedCustomRigs.length > 0
            ? `<div class="forge-section">
                <div class="section-label">保存済みカスタムリグ</div>
                <div class="saved-rigs-list">${savedRigsHtml}</div>
              </div>`
            : ''
        }
      </div>
    `;
  }

  private renderUpgradesDrawer(): void {
    const save = this.store.getSave();
    const effStr = this.store.getEffectiveStrength();

    // Next Area Breakthrough Trial Card
    let trialCardHtml = '';
    if (save.maxUnlockedArea < 5) {
      const nextArea = (save.maxUnlockedArea + 1) as AreaId;
      const spec = AREAS[nextArea];
      const trialCheck = this.store.canUnlockAreaTrial(nextArea);
      const trialWeight = WEIGHT_BY_ID[spec.trialWeightId];
      trialCardHtml = `
        <section class="trial-launch-card ${trialCheck.ok ? 'is-ready' : ''}">
          <div class="tlc-head">
            <span class="tlc-badge">${iconSvg('crown')} エリア昇格試験</span>
            <span class="tlc-target">NEXT: ${spec.name}</span>
          </div>
          <p class="tlc-desc">試練重量物「${trialWeight?.name ?? spec.trialWeightId}」を ${spec.trialTimeLimit}秒以内に ${spec.trialTargetReps}レップ 挙げ切れ！</p>
          <div class="tlc-reqs">
            <span>必要筋力: ${formatNumber(spec.trialStrengthReq)}</span>
            <span>消費パンプ: ${formatNumber(spec.trialPumpCost)}</span>
          </div>
          <button type="button" class="btn-gold full-width" data-action="start-trial" data-area="${nextArea}" ${trialCheck.ok ? '' : 'disabled'}>
            ${trialCheck.ok ? `${iconSvg('flame')} 昇格試験に挑戦！` : trialCheck.reason ?? '条件未達'}
          </button>
        </section>
      `;
    }

    const upgradesHtml = UPGRADE_ORDER.map((id) => {
      const spec = UPGRADES[id];
      const level = save.upgrades[id] ?? 0;
      const maxed = level >= spec.maxLevel;
      const cost = this.store.getUpgradeCost(id);
      const affordable = !maxed && save.muscleMass >= cost;
      return `
        <div class="upgrade-card ${affordable ? 'is-affordable' : ''} ${maxed ? 'is-maxed' : ''}">
          <div class="up-info">
            <div class="up-title">
              <strong>${spec.name}</strong>
              <span class="up-lvl">Lv.${level}/${spec.maxLevel}</span>
            </div>
            <div class="up-desc">${spec.shortDesc}</div>
            <div class="up-eff">${spec.effectPerLevel}</div>
          </div>
          <button type="button" class="btn-upgrade ${affordable ? 'btn-primary' : 'btn-ghost'}" data-action="buy-upgrade" data-upgrade="${id}" ${affordable ? '' : 'disabled'}>
            ${maxed ? 'MAX' : `<span>筋肉 ${formatNumber(cost)}</span>`}
          </button>
        </div>
      `;
    }).join('');

    const abilitiesHtml = ABILITIES.map((ab) => {
      const owned = save.abilities.includes(ab.id);
      const areaOk = save.maxUnlockedArea >= ab.areaReq;
      const strOk = effStr >= ab.strengthReq;
      const pumpOk = save.pumpEnergy >= ab.pumpCost;
      const canBuy = !owned && areaOk && strOk && pumpOk;
      const reqAreaName = AREAS[ab.areaReq]?.name ?? `Area ${ab.areaReq}`;
      return `
        <div class="ability-card ${owned ? 'is-owned' : ''} ${canBuy ? 'is-affordable' : ''}">
          <div class="ab-head">
            <strong>${iconSvg('bolt')} ${ab.name}</strong>
            <span class="ab-tag">${owned ? '習得済み' : `パンプ ${formatNumber(ab.pumpCost)}`}</span>
          </div>
          <p class="ab-short">${ab.shortDesc}</p>
          <p class="ab-detail">${ab.detail}</p>
          ${
            owned
              ? `<div class="ab-owned-pill">${iconSvg('check')} ACTIVE</div>`
              : `<div class="ab-footer">
                  <span class="ab-reqs">${reqAreaName}以降 / 筋力 ${formatNumber(ab.strengthReq)}</span>
                  <button type="button" class="btn-sm ${canBuy ? 'btn-gold' : 'btn-ghost'}" data-action="unlock-ability" data-ability="${ab.id}" ${canBuy ? '' : 'disabled'}>
                    解放する
                  </button>
                </div>`
          }
        </div>
      `;
    }).join('');

    this.elBody.innerHTML = `
      ${trialCardHtml}
      <div class="section-label">基礎肉体強化 (筋肉量で強化)</div>
      <div class="card-stack">${upgradesHtml}</div>
      <div class="section-label mt-md">超人アビリティ (パンプ消費)</div>
      <div class="card-stack">${abilitiesHtml}</div>
    `;
  }

  private renderClonesDrawer(): void {
    const save = this.store.getSave();
    const effStr = this.store.getEffectiveStrength();
    const liveSlots = this.store.getCloneSlots();
    const masteredWeights = WEIGHTS.filter(
      (w) => save.unlockedWeightIds.includes(w.id) && this.store.isWeightAutomationReady(w.id)
    );

    const slotsHtml = liveSlots
      .map((slot) => {
        const i = slot.slotIndex;
        const cost = this.store.getCloneSlotCost(i);
        const needShadow = i >= 2 && !save.abilities.includes('shadow_clones');
        const canUnlock = !slot.unlocked && !needShadow && effStr >= cost.strengthReq && save.pumpEnergy >= cost.pumpCost;

        if (!slot.unlocked) {
          return `
            <div class="clone-card is-locked">
              <div class="cc-head">
                <strong>${iconSvg('clones')} 分身スロット #${i + 1}</strong>
                <span class="cc-status">未解放</span>
              </div>
              <p class="cc-desc">
                ${
                  needShadow
                    ? '超人アビリティ「残像分身トレーニング」の習得が必要です。'
                    : `必要筋力 ${formatNumber(cost.strengthReq)} / 消費パンプ ${formatNumber(cost.pumpCost)}`
                }
              </p>
              <button type="button" class="btn-gold" data-action="unlock-clone" data-slot="${i}" ${canUnlock ? '' : 'disabled'}>
                ${needShadow ? 'アビリティ未習得' : '分身を召喚解放'}
              </button>
            </div>
          `;
        }

        const assigned = slot.assignedWeightId ? WEIGHT_BY_ID[slot.assignedWeightId] : null;
        const optionsHtml = [
          `<option value="">-- 待機中 (器具を選択) --</option>`,
          ...masteredWeights.map(
            (w) =>
              `<option value="${w.id}" ${slot.assignedWeightId === w.id ? 'selected' : ''}>${w.name} (${formatMass(w.massKg)})</option>`
          ),
        ].join('');

        return `
          <div class="clone-card is-unlocked">
            <div class="cc-head">
              <strong>${iconSvg('clones')} 分身 #${i + 1}</strong>
              <span class="cc-output">${assigned ? `+${formatNumber(slot.strPerSec)} STR/s` : '待機中'}</span>
            </div>
            <div class="cc-rate">
              ${assigned ? `担当: ${assigned.name} (${slot.repsPerSec.toFixed(2)} reps/s)` : '熟練度Lv2以上の重量物を割り当てて自動トレーニング'}
            </div>
            <select class="clone-select" data-action="assign-clone" data-slot="${i}">
              ${optionsHtml}
            </select>
          </div>
        `;
      })
      .join('');

    this.elBody.innerHTML = `
      <div class="info-callout">
        ${iconSvg('bolt')}
        <span>分身は<strong>熟練済みの重量物</strong>を3Dステージで自動反復し筋力と筋肉量を稼ぎます。パンプと昇格試験は手動リフトで獲得！</span>
      </div>
      <div class="card-stack">${slotsHtml}</div>
    `;
  }

  private renderCodexDrawer(): void {
    const save = this.store.getSave();
    const tabsHtml = `
      <div class="drawer-subtabs codex-tabs">
        <button type="button" class="subtab-btn ${this.codexTab === 'collection' ? 'is-active' : ''}" data-action="codex-tab" data-tab="collection">重量図鑑</button>
        <button type="button" class="subtab-btn ${this.codexTab === 'recipes' ? 'is-active' : ''}" data-action="codex-tab" data-tab="recipes">コンボ</button>
        <button type="button" class="subtab-btn ${this.codexTab === 'challenges' ? 'is-active' : ''}" data-action="codex-tab" data-tab="challenges">挑戦</button>
        <button type="button" class="subtab-btn ${this.codexTab === 'prestige' ? 'is-active' : ''}" data-action="codex-tab" data-tab="prestige">宇宙転生</button>
      </div>
    `;

    let bodyHtml = '';
    if (this.codexTab === 'collection') {
      const unlockedCount = save.unlockedWeightIds.length;
      bodyHtml = `
        <div class="section-label">発見済み重量物 (${unlockedCount} / ${WEIGHTS.length})</div>
        <div class="card-stack">
          ${WEIGHTS.map((w) => {
            const unlocked = save.unlockedWeightIds.includes(w.id);
            const lvl = save.weightMasteryLevel[w.id] ?? 0;
            return `
              <div class="codex-row ${unlocked ? '' : 'is-locked'}">
                <div class="cr-dot" style="background:${unlocked ? w.accentColor : '#334155'}"></div>
                <div class="cr-body">
                  <div class="cr-top">
                    <strong>${unlocked ? w.name : '？？？'}</strong>
                    <span>${unlocked ? `${formatMass(w.massKg)} ・ Lv.${lvl}` : `Area ${w.areaId + 1}`}</span>
                  </div>
                  <p class="cr-flavor">${unlocked ? w.flavor : `必要筋力 ${formatNumber(w.unlockStrength)} で解禁`}</p>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    } else if (this.codexTab === 'recipes') {
      bodyHtml = `
        <div class="section-label">発見済みレシピ (${save.discoveredRecipes.length} / ${COMBO_RECIPES.length})</div>
        <div class="card-stack">
          ${COMBO_RECIPES.map((r) => {
            const found = save.discoveredRecipes.includes(r.id);
            const modeLbl = COMBINE_MODES.find((m) => m.id === r.mode)?.label ?? r.mode;
            const reqNames = r.requiredIds.map((id) => WEIGHT_BY_ID[id]?.name ?? id).join(' + ');
            return `
              <div class="recipe-card ${found ? 'is-found' : ''}">
                <div class="rc-top">
                  <strong>${found ? `${iconSvg('star')} ${r.name}` : '未発見の複合レシピ'}</strong>
                  <span class="rc-mode">${modeLbl}</span>
                </div>
                <div class="rc-req">${found ? reqNames : `ヒント: ${reqNames.split(' + ')[0]} + ???`}</div>
                <div class="rc-bonus">${r.bonusDescription}</div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    } else if (this.codexTab === 'challenges') {
      bodyHtml = `
        <div class="section-label">スキル挑戦課題 (${save.completedChallenges.length} / ${CHALLENGES.length})</div>
        <div class="card-stack">
          ${CHALLENGES.map((ch) => {
            const done = save.completedChallenges.includes(ch.id);
            const cur = done ? ch.targetCount : save.challengeProgress[ch.id] ?? 0;
            const pct = Math.min(100, (cur / Math.max(1, ch.targetCount)) * 100);
            return `
              <div class="challenge-card ${done ? 'is-done' : ''}">
                <div class="ch-head">
                  <strong>${done ? iconSvg('check') : iconSvg('trophy')} ${ch.name}</strong>
                  <span class="ch-reward">+${ch.rewardPump} パンプ / 称号「${ch.rewardTitle}」</span>
                </div>
                <p class="ch-desc">${ch.description}</p>
                <div class="ch-bar-row">
                  <span class="ch-bar"><span class="ch-bar-fill" style="width:${pct.toFixed(0)}%"></span></span>
                  <span>${cur} / ${ch.targetCount}</span>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    } else {
      const pending = this.store.getPendingCores();
      const canPre = this.store.canPrestige();
      const rec = save.records;
      bodyHtml = `
        <section class="records-box">
          <div class="section-label">トレーニング記録</div>
          <div class="records-grid">
            <div><span>最大単発挙上</span><strong>${formatMass(rec.maxSingleLiftKg)}</strong></div>
            <div><span>累計挙上総重量</span><strong>${formatMass(rec.totalTonnageKg)}</strong></div>
            <div><span>累計レップ数</span><strong>${formatNumber(rec.totalReps)}</strong></div>
            <div><span>最大コンボ</span><strong>${rec.maxCombo}</strong></div>
          </div>
          ${
            rec.unlockedTitles.length > 0
              ? `<div class="titles-wrap">${rec.unlockedTitles.map((t) => `<span class="title-badge">${t}</span>`).join('')}</div>`
              : ''
          }
        </section>

        <section class="transfer-box" id="transfer-code-section">
          <div class="tb-head">
            <div class="pb-title">${iconSvg('key')} セーブデータ引き継ぎ</div>
            <span class="tb-tag">BACKUP</span>
          </div>
          <p class="tb-desc">キャッシュ消去や端末変更に備え、引き継ぎコードを発行・復元できます。</p>
          <button type="button" class="btn-primary full-width" id="btn-export-transfer" data-action="export-transfer">
            ${iconSvg('copy')} 引き継ぎコードを発行・コピー
          </button>
          ${
            this.transferExportedCode
              ? `<textarea id="transfer-code-output" class="transfer-textarea is-output" rows="3" readonly spellcheck="false" data-action="select-transfer-output">${this.transferExportedCode}</textarea>`
              : ''
          }
          <div class="tb-divider"></div>
          <label class="tb-label" for="transfer-code-input">コードから復元</label>
          <textarea id="transfer-code-input" class="transfer-textarea" rows="3" spellcheck="false" autocomplete="off" placeholder="SGD1-... の引き継ぎコードを貼り付け"></textarea>
          <button type="button" class="btn-ghost full-width" id="btn-import-transfer" data-action="import-transfer">
            ${iconSvg('refresh')} コードからデータを復元
          </button>
          ${
            this.transferStatus
              ? `<p id="transfer-status-msg" class="transfer-status ${this.transferStatusError ? 'is-error' : 'is-ok'}">${this.transferStatus}</p>`
              : ''
          }
        </section>

        <section class="prestige-box">
          <div class="pb-head">
            <div>
              <div class="pb-title">${iconSvg('rebirth')} 宇宙転生 (限界突破)</div>
              <div class="pb-cores">所持ハイパーコア: <strong>${save.hyperCores}</strong> (転生回数 ${rec.prestigeCount})</div>
            </div>
            <span class="pb-pending">+${pending} CORE</span>
          </div>
          <p class="pb-desc">衛星軌道(エリア5)到達 または 単発 1 Tt 以上リフトで宇宙転生が解放！</p>
          <button type="button" class="btn-gold full-width" data-action="execute-prestige" ${canPre ? '' : 'disabled'}>
            ${canPre ? `宇宙転生を実行 (+${pending} コア獲得)` : '衛星軌道到達または単発 1 Tt 以上で解放'}
          </button>
        </section>

        <div class="section-label mt-md">ハイパーコア恒久パーク</div>
        <div class="card-stack">
          ${PRESTIGE_PERKS.map((pk) => {
            const owned = save.prestigePerks.includes(pk.id);
            const canBuy = !owned && save.hyperCores >= pk.costCores;
            return `
              <div class="perk-card ${owned ? 'is-owned' : ''}">
                <div>
                  <strong>${pk.name}</strong>
                  <p>${pk.shortDesc}</p>
                </div>
                <button type="button" class="btn-sm ${owned ? 'is-equipped' : canBuy ? 'btn-gold' : 'btn-ghost'}" data-action="buy-perk" data-perk="${pk.id}" ${canBuy ? '' : 'disabled'}>
                  ${owned ? '解放済' : `${pk.costCores} CORE`}
                </button>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }

    this.elBody.innerHTML = tabsHtml + bodyHtml;
  }

  private bindDelegatedActions(): void {
    this.elBody.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      const btn = target?.closest<HTMLElement>('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;

      this.sound.unlock();

      if (action === 'weights-tab') {
        this.weightsTab = (btn.dataset.tab as WeightsTab) ?? 'catalog';
        this.sound.playUiClick('tap');
        this.renderIfNeeded(true);
      } else if (action === 'select-area-tab') {
        this.selectedAreaTab = Number(btn.dataset.area ?? 0) as AreaId;
        this.sound.playUiClick('tap');
        this.renderIfNeeded(true);
      } else if (action === 'travel-area') {
        const area = Number(btn.dataset.area ?? 0) as AreaId;
        if (this.store.selectArea(area)) {
          this.sound.playUiClick('confirm');
          this.renderIfNeeded(true);
        }
      } else if (action === 'equip-weight') {
        const wId = btn.dataset.weight ?? '';
        if (this.store.selectWeight(wId)) {
          this.sound.playUiClick('confirm');
          this.renderIfNeeded(true);
        } else {
          this.sound.playUiClick('error');
        }
      } else if (action === 'offhand-weight') {
        const wId = btn.dataset.weight ?? '';
        const save = this.store.getSave();
        const next = save.offhandWeightId === wId ? null : wId;
        if (this.store.setOffhandWeight(next)) {
          this.sound.playUiClick('confirm');
          this.renderIfNeeded(true);
        }
      } else if (action === 'forge-mode') {
        this.forgeMode = (btn.dataset.mode as CombineMode) ?? 'stack';
        if (this.forgeMode === 'pack') {
          const first = this.forgeItemIds[0] ? WEIGHT_BY_ID[this.forgeItemIds[0]] : undefined;
          if (!first?.canContain) {
            const containerIdx = this.forgeItemIds.findIndex((id) => WEIGHT_BY_ID[id]?.canContain);
            if (containerIdx > 0) {
              const [vessel] = this.forgeItemIds.splice(containerIdx, 1);
              this.forgeItemIds.unshift(vessel);
            }
          }
        }
        this.sound.playUiClick('tap');
        this.renderIfNeeded(true);
      } else if (action === 'forge-add') {
        const wId = btn.dataset.weight ?? '';
        if (wId && this.forgeItemIds.length < 4) {
          const firstIsVessel = this.forgeItemIds[0] ? WEIGHT_BY_ID[this.forgeItemIds[0]]?.canContain : false;
          if (this.forgeMode === 'pack' && !firstIsVessel && WEIGHT_BY_ID[wId]?.canContain) {
            this.forgeItemIds.unshift(wId);
          } else {
            this.forgeItemIds.push(wId);
          }
          this.sound.playUiClick('tap');
          this.renderIfNeeded(true);
        }
      } else if (action === 'forge-remove') {
        const idx = Number(btn.dataset.idx ?? -1);
        if (idx >= 0 && this.forgeItemIds.length > 1) {
          this.forgeItemIds.splice(idx, 1);
          this.sound.playUiClick('tap');
          this.renderIfNeeded(true);
        }
      } else if (action === 'forge-equip' || action === 'forge-save') {
        const config: CustomRigConfig = {
          id: `custom_${Date.now()}`,
          name: this.buildAutoRigName(),
          mode: this.forgeMode,
          itemIds: [...this.forgeItemIds],
        };
        const ok =
          action === 'forge-equip'
            ? this.store.equipCustomRig(config)
            : this.store.saveCustomRig(config);
        this.sound.playUiClick(ok ? 'confirm' : 'error');
        this.renderIfNeeded(true);
      } else if (action === 'equip-saved-rig') {
        const rigId = btn.dataset.rigId ?? '';
        const rig = this.store.getSave().savedCustomRigs.find((r) => r.id === rigId);
        if (rig && this.store.equipCustomRig(rig)) {
          this.sound.playUiClick('confirm');
          this.renderIfNeeded(true);
        }
      } else if (action === 'delete-saved-rig') {
        const rigId = btn.dataset.rigId ?? '';
        this.store.deleteCustomRig(rigId);
        this.sound.playUiClick('tap');
        this.renderIfNeeded(true);
      } else if (action === 'buy-upgrade') {
        const id = btn.dataset.upgrade as UpgradeId;
        if (this.store.buyUpgrade(id)) {
          this.sound.playUiClick('confirm');
          this.renderIfNeeded(true);
        } else {
          this.sound.playUiClick('error');
        }
      } else if (action === 'unlock-ability') {
        const id = btn.dataset.ability as Parameters<IGameStore['unlockAbility']>[0];
        if (this.store.unlockAbility(id)) {
          this.sound.playUiClick('confirm');
          this.renderIfNeeded(true);
        } else {
          this.sound.playUiClick('error');
        }
      } else if (action === 'start-trial') {
        const area = Number(btn.dataset.area ?? 1) as AreaId;
        if (this.store.startAreaTrial(area)) {
          this.sound.playUiClick('confirm');
          this.close();
        } else {
          this.sound.playUiClick('error');
        }
      } else if (action === 'unlock-clone') {
        const slot = Number(btn.dataset.slot ?? 0);
        if (this.store.unlockCloneSlot(slot)) {
          this.sound.playUiClick('confirm');
          this.renderIfNeeded(true);
        } else {
          this.sound.playUiClick('error');
        }
      } else if (action === 'codex-tab') {
        this.codexTab = (btn.dataset.tab as CodexTab) ?? 'collection';
        this.sound.playUiClick('tap');
        this.renderIfNeeded(true);
      } else if (action === 'execute-prestige') {
        if (this.store.executePrestige() > 0) {
          this.sound.playUiClick('confirm');
          this.renderIfNeeded(true);
        }
      } else if (action === 'buy-perk') {
        const perk = btn.dataset.perk as PrestigePerkId;
        if (this.store.buyPrestigePerk(perk)) {
          this.sound.playUiClick('confirm');
          this.renderIfNeeded(true);
        }
      } else if (action === 'export-transfer') {
        const code = this.store.exportTransferCode();
        this.transferExportedCode = code;
        this.transferStatusError = false;
        this.transferStatus = '引き継ぎコードを発行しました！下の欄をコピーして安全な場所に保管してください。';
        this.sound.playUiClick('confirm');
        this.renderIfNeeded(true);
        const outEl = this.elBody.querySelector<HTMLTextAreaElement>('#transfer-code-output');
        if (outEl) {
          outEl.focus();
          outEl.select();
        }
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          navigator.clipboard
            .writeText(code)
            .then(() => {
              this.transferStatus = 'クリップボードにコピーしました！メモ等に保管してください。';
              const statusEl = this.elBody.querySelector<HTMLElement>('#transfer-status-msg');
              if (statusEl) {
                statusEl.textContent = this.transferStatus;
                statusEl.className = 'transfer-status is-ok';
              }
            })
            .catch(() => {
              /* Clipboard permission denied - manual select fallback already focused */
            });
        }
      } else if (action === 'select-transfer-output') {
        if (btn instanceof HTMLTextAreaElement) {
          btn.select();
        }
      } else if (action === 'import-transfer') {
        const inputEl = this.elBody.querySelector<HTMLTextAreaElement>('#transfer-code-input');
        const raw = inputEl?.value ?? '';
        const res = this.store.importTransferCode(raw);
        if (!res.ok) {
          this.transferStatusError = true;
          this.transferStatus = res.error;
          this.sound.playUiClick('error');
          this.renderIfNeeded(true);
          return;
        }
        const areaName = AREAS[res.save.currentArea]?.name ?? '自室・町ジム';
        this.transferExportedCode = '';
        this.transferStatusError = false;
        this.transferStatus = `復元完了：${areaName} / 筋力 ${formatNumber(res.save.strength)}`;
        this.sound.playUiClick('confirm');
        this.renderIfNeeded(true);
      }
    });

    this.elBody.addEventListener('change', (e) => {
      const sel = e.target as HTMLSelectElement | null;
      if (!sel || sel.dataset.action !== 'assign-clone') return;
      const slot = Number(sel.dataset.slot ?? 0);
      const val = sel.value ? sel.value : null;
      this.store.assignCloneWeight(slot, val);
      this.sound.playUiClick('confirm');
      this.renderIfNeeded(true);
    });
  }

  private buildAutoRigName(): string {
    const first = WEIGHT_BY_ID[this.forgeItemIds[0]]?.name ?? 'カスタム';
    const modeLabel = COMBINE_MODES.find((m) => m.id === this.forgeMode)?.label ?? '複合';
    return `${first}・${modeLabel} (${this.forgeItemIds.length})`;
  }
}
