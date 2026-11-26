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
  OfflineReport,
  PhysicsLiftState,
  PrestigePerkId,
  SaveDataV1,
  UpgradeId,
} from './game';

export interface IGameStore {
  getSave(): SaveDataV1;
  getPhysics(): PhysicsLiftState;
  getActiveRig(): ComputedRig;
  getBodyProfile(): BodyVisualProfile;
  getCloneSlots(): CloneSlotState[];
  getActiveTrial(): ActiveTrialState | null;
  getEffectiveStrength(): number;
  getOfflineReport(): OfflineReport | null;
  dismissOfflineReport(): void;
  onEvent(cb: (ev: GameEvent) => void): () => void;
  onStateChange(cb: () => void): () => void;
  setInput(partial: Partial<ControlInputState>): void;
  triggerLockoutTap(): void;
  step(dt: number): void;
  selectExercise(id: ExerciseId): void;
  selectArea(areaId: AreaId): boolean;
  selectWeight(weightId: string): boolean;
  setOffhandWeight(weightId: string | null): boolean;
  equipCustomRig(config: CustomRigConfig): boolean;
  saveCustomRig(config: CustomRigConfig): boolean;
  deleteCustomRig(id: string): void;
  buyUpgrade(id: UpgradeId): boolean;
  unlockAbility(id: AbilityId): boolean;
  setGravityMode(mode: GravityMode): boolean;
  activateLimitBreak(): boolean;
  unlockCloneSlot(slotIndex: number): boolean;
  assignCloneWeight(slotIndex: number, weightId: string | null): boolean;
  startAreaTrial(targetArea: AreaId): boolean;
  cancelAreaTrial(): void;
  canPrestige(): boolean;
  getPendingCores(): number;
  executePrestige(): number;
  buyPrestigePerk(id: PrestigePerkId): boolean;
  setSoundSettings(partial: { soundMuted?: boolean; bgmVolume?: number; sfxVolume?: number }): void;
  saveNow(): void;
  resetAllData(): void;
  exportTransferCode(): string;
  previewTransferCode(code: string): { ok: true; save: SaveDataV1 } | { ok: false; error: string };
  importTransferCode(code: string): { ok: true; save: SaveDataV1 } | { ok: false; error: string };
  canUnlockAreaTrial(targetArea: AreaId): { ok: boolean; reason?: string };
  getUpgradeCost(id: UpgradeId): number;
  getCloneSlotCost(slotIndex: number): { strengthReq: number; pumpCost: number };
  isWeightAutomationReady(weightId: string): boolean;
}

export interface ISoundManager {
  unlock(): void;
  setMuted(muted: boolean): void;
  setVolumes(bgm: number, sfx: number): void;
  setTrack(track: 'gym' | 'cosmic'): void;
  playGameEvent(ev: GameEvent, areaId: AreaId, rig: ComputedRig): void;
  updateContinuous(physics: PhysicsLiftState, areaId: AreaId): void;
  playUiClick(kind?: 'tap' | 'confirm' | 'error' | 'drawer'): void;
  getAudioStatus(): {
    unlocked: boolean;
    muted: boolean;
    currentTrack: string | null;
    bgmPlaying: boolean;
    bgmReadyState: number;
  };
}
