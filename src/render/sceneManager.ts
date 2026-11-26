import * as THREE from 'three';
import type {
  AreaId,
  BodyVisualProfile,
  CloneSlotState,
  ComputedRig,
  ExerciseId,
  GameEvent,
  PhysicsLiftState,
  SaveDataV1,
} from '../types/game';
import { CharacterRig } from './characterRig';
import { EnvironmentManager } from './environments';
import { VfxManager } from './vfx';
import { WeightFactory } from './weightFactory';

export interface SceneUpdateState {
  save: SaveDataV1;
  physics: PhysicsLiftState;
  rig: ComputedRig;
  body: BodyVisualProfile;
  clones: CloneSlotState[];
  titleMode?: boolean;
  drawerOpen?: boolean;
  areaId?: AreaId;
  exercise?: ExerciseId;
  offhandWeightId?: string | null;
}

export class SceneManager {
  private readonly container: HTMLElement;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer | null;

  private readonly characterRig: CharacterRig;
  private readonly weightFactory: WeightFactory;
  private readonly environments: EnvironmentManager;
  private readonly vfx: VfxManager;

  private titleShowcaseActive = false;
  private showcaseTime = 0;
  private lastHeroScale = 1;
  private lastWeightPos = new THREE.Vector3(0, 1.5, 0);
  private lastAnchorPos = new THREE.Vector3(0, 2.1, 0);

  private readonly camCurrentPos = new THREE.Vector3(0.4, 2.3, 6.2);
  private readonly camCurrentTarget = new THREE.Vector3(0, 1.35, 0);
  private readonly tmpShake = new THREE.Vector3();
  private readonly tmpHeadPos = new THREE.Vector3();
  private readonly tmpProj = new THREE.Vector3();
  private readonly tmpDropAxis = new THREE.Vector3(0, 0, 1);
  private readonly tmpDropQuat = new THREE.Quaternion();

  private disposed = false;

  constructor(container: HTMLElement) {
    this.container = container;
    this.scene = new THREE.Scene();

    const width = Math.max(1, container.clientWidth || window.innerWidth || 1280);
    const height = Math.max(1, container.clientHeight || window.innerHeight || 720);
    this.camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 240);
    this.camera.position.copy(this.camCurrentPos);
    this.camera.lookAt(this.camCurrentTarget);

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
        alpha: false,
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.12;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      container.appendChild(renderer.domElement);
    } catch {
      renderer = null;
    }
    this.renderer = renderer;

    this.environments = new EnvironmentManager();
    this.characterRig = new CharacterRig();
    this.weightFactory = new WeightFactory();
    this.vfx = new VfxManager();

    this.scene.add(this.environments.group);
    this.scene.add(this.characterRig.clonesGroup);
    this.scene.add(this.characterRig.group);
    this.scene.add(this.weightFactory.mainGroup);
    this.scene.add(this.weightFactory.offhandGroup);
    this.scene.add(this.vfx.group);

    this.resize();
  }

  public setTitleShowcase(active: boolean): void {
    this.titleShowcaseActive = active;
    this.environments.setTitleMode(active);
  }

  public resize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth || window.innerWidth || 1280);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight || 720);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (this.renderer) {
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setSize(width, height);
    }
  }

  public update(dt: number, state: SceneUpdateState): void {
    if (this.disposed) return;
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    this.showcaseTime += safeDt;

    if (typeof state.titleMode === 'boolean') {
      this.titleShowcaseActive = state.titleMode;
      this.environments.setTitleMode(state.titleMode);
    }

    const areaId = state.areaId ?? state.save.currentArea;
    const exercise = state.exercise ?? state.save.currentExercise;
    const offhandWeightId =
      state.offhandWeightId !== undefined ? state.offhandWeightId : state.save.offhandWeightId;

    // 1. Sync environment biome & relative-scale landmarks
    this.environments.syncArea(areaId, this.scene);
    this.environments.update(safeDt, state.body);

    // 2. Sync weights & custom rigs
    this.weightFactory.syncRig(state.rig, offhandWeightId);
    this.weightFactory.updateWeightAnimation(safeDt, state.physics, state.rig);

    // Determine ground-origin bulky weights vs already-elevated disc objects (saturn/galaxy)
    const primaryId = state.rig.items[0]?.id ?? '';
    const isBulkyGround =
      (state.rig.isCustom && state.rig.mode === 'stack') ||
      primaryId === 'retro_fridge' ||
      primaryId === 'vending_machine' ||
      primaryId === 'skyscraper' ||
      primaryId === 'planet_earth' ||
      primaryId === 'the_moon' ||
      primaryId === 'sun_star' ||
      primaryId === 'mt_fuji' ||
      primaryId === 'hydro_dam' ||
      primaryId === 'cargo_ship' ||
      primaryId === 'gantry_crane' ||
      primaryId === 'tectonic_plate' ||
      primaryId === 'island_archipelago';

    const isElevatedDisc =
      primaryId === 'spiral_galaxy' || primaryId === 'saturn_ringed';

    const isBulkyAtlasCarry = (isBulkyGround || isElevatedDisc) && exercise !== 'deadlift';

    // 3. Update character pose, hypertrophy, evolution tier, shadow clones, and Atlas overhead carry arms
    this.characterRig.update(
      safeDt,
      exercise,
      state.physics,
      state.body,
      state.clones,
      isBulkyAtlasCarry
    );

    const heroScale = Math.max(0.75, Math.min(2.35, state.body.stageHeightFactor));
    this.lastHeroScale = heroScale;

    // 4. Attach main & offhand weights accurately to character grip anchors
    const grip = this.characterRig.getGripAnchor(state.physics.tiltAngle);
    const hasOffhand = !state.rig.isCustom && Boolean(offhandWeightId);
    const mainWeightScale = heroScale * (hasOffhand ? 0.84 : 0.9);
    this.weightFactory.mainGroup.scale.setScalar(mainWeightScale);

    const isSphericalOrWide =
      isElevatedDisc ||
      primaryId === 'planet_earth' ||
      primaryId === 'sun_star' ||
      primaryId === 'the_moon' ||
      primaryId === 'mt_fuji';

    // Keep Z clearance modest so the 3/4 camera separates hero & weight cleanly in depth
    let exerciseZOffset =
      exercise === 'curl'
        ? 0.14 * heroScale
        : exercise === 'deadlift'
          ? 0.12 * heroScale
          : 0.06 * heroScale;
    if (isSphericalOrWide) {
      exerciseZOffset += 0.18 * heroScale;
    } else if (state.rig.isCustom && state.rig.mode === 'pack') {
      exerciseZOffset += 0.14 * heroScale;
    }

    const baseAttachPos = hasOffhand ? grip.rightHand : grip.center;
    const mainXBase = baseAttachPos.x + (hasOffhand ? 0.12 * heroScale : 0);

    // Clamp ground-origin bulky weights cleanly above the hero's hair crown (+0.60 * heroScale above headGroup)
    // while keeping already-elevated disc objects (saturn/galaxy) framed modestly above the head
    this.characterRig.getHeadWorldPosition(this.tmpHeadPos);
    const crownClearanceY = isBulkyGround
      ? this.tmpHeadPos.y + 0.6 * heroScale
      : isElevatedDisc
        ? this.tmpHeadPos.y + 0.14 * heroScale
        : -99;

    let mainX = mainXBase;
    let mainY = Math.max(
      0.05,
      exercise !== 'deadlift' && (isBulkyGround || isElevatedDisc)
        ? Math.max(baseAttachPos.y, crownClearanceY)
        : baseAttachPos.y
    );
    const mainZ = baseAttachPos.z + exerciseZOffset;

    this.weightFactory.mainGroup.quaternion.copy(grip.quaternion);

    // Smooth drop-to-floor progress when losing balance (0 = just started falling -> 1 = landed)
    if (state.physics.isDropping) {
      const dropProgress = Math.min(1, Math.max(0, 1 - state.physics.dropTimer / 0.72));
      const dropCurve = 1 - Math.pow(1 - dropProgress, 2.2);
      mainY = Math.max(0.05, mainY * (1 - dropCurve * 0.92));
      const tiltDir = state.physics.tiltAngle >= 0 ? 1 : -1;
      mainX += tiltDir * dropCurve * 0.35 * heroScale;
      this.tmpDropQuat.setFromAxisAngle(
        this.tmpDropAxis,
        -state.physics.tiltAngle * (0.4 + dropCurve * 0.55)
      );
      this.weightFactory.mainGroup.quaternion.multiply(this.tmpDropQuat);
    }

    this.weightFactory.mainGroup.position.set(mainX, mainY, mainZ);
    this.lastWeightPos.copy(this.weightFactory.mainGroup.position);

    // Dual-wield offhand weight cleanly anchored on left hand with zero overlap
    if (hasOffhand) {
      this.weightFactory.offhandGroup.visible = true;
      this.weightFactory.offhandGroup.scale.setScalar(heroScale * 0.78);
      const offY = state.physics.isDropping
        ? Math.max(
            0.05,
            grip.leftHand.y * (1 - Math.min(1, Math.max(0, 1 - state.physics.dropTimer / 0.72)) * 0.9)
          )
        : Math.max(0.05, grip.leftHand.y);
      this.weightFactory.offhandGroup.position.set(
        grip.leftHand.x - 0.14 * heroScale,
        offY,
        grip.leftHand.z + exerciseZOffset * 0.95
      );
      this.weightFactory.offhandGroup.quaternion.copy(this.weightFactory.mainGroup.quaternion);
    } else {
      this.weightFactory.offhandGroup.visible = false;
    }

    // 5. Update pooled VFX
    this.vfx.update(safeDt, state.physics, this.tmpHeadPos, heroScale);

    // Popup anchor floats cleanly above the lifted weight / head
    const weightTop =
      this.weightFactory.mainGroup.position.y +
      this.weightFactory.getMainHeightExtent() * mainWeightScale * 0.78;
    this.lastAnchorPos.set(
      this.weightFactory.mainGroup.position.x,
      Math.max(this.tmpHeadPos.y + 0.45 * heroScale, weightTop + 0.22),
      this.weightFactory.mainGroup.position.z
    );

    // 6. Responsive Camera Framing (Heroic 3/4 Dynamic Angle + Desktop + Mobile Portrait + Mobile Landscape + Drawer + Title)
    this.updateCamera(safeDt, state, heroScale);

    // 7. Render frame
    if (this.renderer) {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private updateCamera(dt: number, state: SceneUpdateState, heroScale: number): void {
    const aspect = this.camera.aspect || 1;
    const containerHeight = this.container.clientHeight || window.innerHeight || 720;
    const isPortrait = aspect < 0.92;
    const isShortLandscape = aspect > 1.7 && containerHeight <= 460;
    const isPortraitDrawerOpen = Boolean(state.drawerOpen) && aspect < 0.9;

    const weightExtent = this.weightFactory.getMainHeightExtent() * heroScale;
    const totalVerticalSpan = Math.max(2.2 * heroScale, 1.8 * heroScale + weightExtent * 0.9);

    // Base FOV wider on portrait mobile so tall overhead lifts & wide barbells never clip
    const baseFov = isPortrait ? 54 : 44;
    const targetFov = baseFov + this.vfx.getFovKick();
    this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 10);
    this.camera.updateProjectionMatrix();

    // Distance scales with hero & weight size and aspect ratio
    const aspectPullback = isPortrait ? 1.48 : Math.max(1.0, 1.18 / Math.min(1.6, aspect));
    const liftZoom = state.physics.height * 0.4 * heroScale;
    const drawerZoom = isPortraitDrawerOpen ? 1.18 : 1.0;
    const landscapeZoom = isShortLandscape ? 1.12 : 1.0;
    const baseDist =
      (4.8 + totalVerticalSpan * 1.14 + liftZoom) * aspectPullback * drawerZoom * landscapeZoom;

    // On portrait mobile with bottom-sheet drawer open, lower lookAt.y slightly and lift camera
    // so the hero & overhead weight frame cleanly in the visible upper ~50% of screen.
    // On short Mobile Landscape, nudge lookY down slightly so shoes stay clearly above bottom HUD.
    const targetY = isPortraitDrawerOpen
      ? totalVerticalSpan * 0.16
      : isPortrait
        ? totalVerticalSpan * 0.45
        : totalVerticalSpan * 0.5 - (isShortLandscape ? 0.28 * heroScale : 0);

    // Shift camera/target slightly on desktop when right-side drawer is open
    const drawerShiftX = !isPortrait && state.drawerOpen ? 0.95 * heroScale : 0;

    let desiredX: number;
    let desiredY: number;
    let desiredZ: number;
    let lookX: number;
    let lookY: number;

    if (this.titleShowcaseActive) {
      // Title showcase: place orbiting hero prominently on the right third on desktop,
      // and cleanly in the upper half on portrait mobile so the bottom title card never crops the hero!
      const orbitAngle = 0.45 + Math.sin(this.showcaseTime * 0.36) * 0.42;
      const portraitTitlePull = isPortrait ? 1.12 : 0.86;
      desiredX = Math.sin(orbitAngle) * baseDist * (isPortrait ? 0.55 : 0.78) - (isPortrait ? 0 : 0.75 * heroScale);
      desiredZ = Math.cos(orbitAngle) * baseDist * portraitTitlePull;
      desiredY = isPortrait ? targetY + 0.95 * heroScale : targetY + 0.5 * heroScale;
      lookX = isPortrait ? 0 : -0.85 * heroScale;
      lookY = isPortrait ? totalVerticalSpan * 0.14 : targetY + 0.08 * heroScale;
    } else {
      // Heroic 3/4 dynamic angle separates hero face/chest/arms and weight cleanly in depth
      const angleCamX = (isPortrait ? 1.25 : 1.65) * heroScale;
      desiredX = drawerShiftX + angleCamX;
      desiredY = targetY + (isPortraitDrawerOpen ? 0.85 : 0.46) * heroScale;
      desiredZ = baseDist * 0.96;
      lookX = drawerShiftX + 0.1 * heroScale;
      lookY = targetY;
    }

    const camLerp = 1 - Math.exp(-6.5 * dt);
    this.camCurrentPos.x += (desiredX - this.camCurrentPos.x) * camLerp;
    this.camCurrentPos.y += (desiredY - this.camCurrentPos.y) * camLerp;
    this.camCurrentPos.z += (desiredZ - this.camCurrentPos.z) * camLerp;

    this.camCurrentTarget.x += (lookX - this.camCurrentTarget.x) * camLerp;
    this.camCurrentTarget.y += (lookY - this.camCurrentTarget.y) * camLerp;
    this.camCurrentTarget.z += (0 - this.camCurrentTarget.z) * camLerp;

    this.vfx.getShakeOffset(this.tmpShake);
    this.camera.position.copy(this.camCurrentPos).add(this.tmpShake);
    this.camera.lookAt(
      this.camCurrentTarget.x + this.tmpShake.x * 0.4,
      this.camCurrentTarget.y + this.tmpShake.y * 0.4,
      this.camCurrentTarget.z
    );
  }

  public handleGameEvent(ev: GameEvent, rig: ComputedRig): void {
    if (this.disposed) return;
    this.vfx.handleGameEvent(ev, rig, this.lastWeightPos, this.lastHeroScale);
  }

  public getProjectedPopupAnchor(): { x: number; y: number } {
    const width = Math.max(1, this.container.clientWidth || window.innerWidth || 1280);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight || 720);

    this.camera.updateMatrixWorld();
    this.tmpProj.copy(this.lastAnchorPos).project(this.camera);

    const x = (this.tmpProj.x * 0.5 + 0.5) * width;
    const y = (-this.tmpProj.y * 0.5 + 0.5) * height;

    return {
      x: Math.max(48, Math.min(width - 48, x)),
      y: Math.max(64, Math.min(height - 120, y)),
    };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.characterRig.dispose();
    this.weightFactory.dispose();
    this.environments.dispose();
    this.vfx.dispose();

    if (this.renderer) {
      this.renderer.dispose();
      const canvas = this.renderer.domElement;
      if (canvas.parentElement === this.container) {
        this.container.removeChild(canvas);
      }
    }
  }
}
