import * as THREE from 'three';
import { WEIGHT_BY_ID } from '../data/catalog';
import type { ComputedRig, PhysicsLiftState, WeightSpec } from '../types/game';
import {
  createCloudLayerTexture,
  createEarthSurfaceTexture,
  createGlowSpriteTexture,
  createMoonSurfaceTexture,
  createSaturnRingTexture,
  createSkyscraperWindowTexture,
  createSpiralGalaxyDiscTexture,
  createSunSurfaceTexture,
  disposeObject3D,
} from './renderUtils';

interface WeightAnimHooks {
  barFlexSegments?: { left: THREE.Object3D; right: THREE.Object3D; baseAngle: number }[];
  sloshContents?: THREE.Object3D[];
  mixerDrums?: THREE.Object3D[];
  pendulumHooks?: THREE.Object3D[];
  chainPendulums?: { obj: THREE.Object3D; phaseBias: number }[];
  fridgeDoors?: THREE.Object3D[];
  volcanoCores?: THREE.Mesh[];
  pulseTargets?: {
    mat: THREE.MeshStandardMaterial;
    baseIntensity: number;
    peakIntensity: number;
  }[];
  spinTargets?: { obj: THREE.Object3D; speedX?: number; speedY?: number; speedZ?: number }[];
  waterfalls?: THREE.Mesh[];
  cargoRigs?: THREE.Object3D[];
  stackTowers?: { layers: THREE.Object3D[] }[];
  linkFlexBars?: { leftEnd: THREE.Object3D; rightEnd: THREE.Object3D; centerBow: THREE.Object3D }[];
}

interface BuiltWeightMesh {
  group: THREE.Group;
  hooks: WeightAnimHooks;
  heightExtent: number;
}

export class WeightFactory {
  public readonly mainGroup = new THREE.Group();
  public readonly offhandGroup = new THREE.Group();

  private currentMainSignature = '';
  private currentOffhandId: string | null = null;
  private mainBuilt: BuiltWeightMesh | null = null;
  private offhandBuilt: BuiltWeightMesh | null = null;
  private animTime = 0;

  // Shared procedural textures for celestial / skyscraper weights
  private readonly earthTex = createEarthSurfaceTexture();
  private readonly cloudTex = createCloudLayerTexture();
  private readonly moonTex = createMoonSurfaceTexture();
  private readonly sunTex = createSunSurfaceTexture();
  private readonly windowTex = createSkyscraperWindowTexture();
  private readonly ringTex = createSaturnRingTexture();
  private readonly glowTex = createGlowSpriteTexture();
  private readonly galaxyDiscTex = createSpiralGalaxyDiscTexture();

  constructor() {
    this.mainGroup.name = 'active_weight_main';
    this.offhandGroup.name = 'active_weight_offhand';
  }

  public syncRig(rig: ComputedRig, offhandWeightId: string | null): void {
    const sig = `${rig.id}|${rig.isCustom ? rig.mode : 'std'}|${rig.items.map((i) => i.id).join(',')}|${rig.visualScale.toFixed(2)}`;
    if (sig !== this.currentMainSignature) {
      this.clearMain();
      this.currentMainSignature = sig;
      this.mainBuilt = this.buildComputedRig(rig);
      this.mainGroup.add(this.mainBuilt.group);
    }

    const effectiveOffhand = !rig.isCustom && offhandWeightId ? offhandWeightId : null;
    if (effectiveOffhand !== this.currentOffhandId) {
      this.clearOffhand();
      this.currentOffhandId = effectiveOffhand;
      if (effectiveOffhand && WEIGHT_BY_ID[effectiveOffhand]) {
        const spec = WEIGHT_BY_ID[effectiveOffhand];
        const hooks = this.createEmptyHooks();
        const built = this.buildSpecMesh(spec, hooks);
        // Normalize offhand scale nicely in left hand
        const offScale = Math.min(0.65, Math.max(0.32, spec.visualScale * 0.42));
        built.scale.setScalar(offScale);
        const wrapper = new THREE.Group();
        wrapper.add(built);
        this.offhandBuilt = { group: wrapper, hooks, heightExtent: 0.6 * offScale };
        this.offhandGroup.add(wrapper);
      }
    }
  }

  public getMainHeightExtent(): number {
    return this.mainBuilt?.heightExtent ?? 0.9;
  }

  public updateWeightAnimation(dt: number, physics: PhysicsLiftState, rig: ComputedRig): void {
    this.animTime += dt;
    if (this.mainBuilt) {
      this.animateHooks(this.mainBuilt.hooks, dt, physics, rig);
    }
    if (this.offhandBuilt) {
      this.animateHooks(this.offhandBuilt.hooks, dt, physics, rig);
    }
  }

  private animateHooks(
    hooks: WeightAnimHooks,
    dt: number,
    physics: PhysicsLiftState,
    _rig: ComputedRig
  ): void {
    const flexVal = physics.barFlex;
    if (hooks.barFlexSegments) {
      // Negative barFlex (downward pull/load) drops outer ends (-Y):
      // right (+X) rotates negative Z, left (-X) rotates positive Z.
      for (const seg of hooks.barFlexSegments) {
        seg.left.rotation.z = seg.baseAngle - flexVal * 0.24;
        seg.right.rotation.z = -seg.baseAngle + flexVal * 0.24;
      }
    }

    if (hooks.linkFlexBars) {
      for (const bar of hooks.linkFlexBars) {
        bar.leftEnd.rotation.z = -flexVal * 0.22;
        bar.leftEnd.position.y = flexVal * 0.14;
        bar.rightEnd.rotation.z = flexVal * 0.22;
        bar.rightEnd.position.y = flexVal * 0.14;
        bar.centerBow.position.y = -flexVal * 0.08;
      }
    }

    if (hooks.sloshContents) {
      for (const liquid of hooks.sloshContents) {
        liquid.position.x = physics.sloshOffset * 0.12;
        liquid.rotation.z = -physics.sloshOffset * 0.34 - physics.tiltAngle * 0.45;
      }
    }

    if (hooks.mixerDrums) {
      const spinSpeed = physics.pulseActive ? 6.5 : 2.2 + physics.velocity * 1.5;
      for (const drum of hooks.mixerDrums) {
        drum.rotation.x += dt * spinSpeed;
      }
    }

    if (hooks.pendulumHooks) {
      for (const hook of hooks.pendulumHooks) {
        hook.rotation.z = physics.pendulumAngle * 1.35 + Math.sin(this.animTime * 2.5) * 0.06;
      }
    }

    if (hooks.chainPendulums) {
      for (const item of hooks.chainPendulums) {
        const wave = physics.pendulumAngle * 0.65 + Math.sin(this.animTime * 3.8 + item.phaseBias) * 0.09;
        item.obj.rotation.z = -wave;
        item.obj.position.y = Math.abs(wave) * 0.08;
      }
    }

    if (hooks.fridgeDoors) {
      const rattle = Math.abs(physics.velocity) * 0.16 + physics.tremor * 0.25;
      for (const door of hooks.fridgeDoors) {
        door.rotation.y = Math.max(0, Math.sin(this.animTime * 22) * rattle);
      }
    }

    if (hooks.volcanoCores) {
      const pulse = physics.pulseActive ? 2.8 : 1.0 + Math.sin(this.animTime * 5.2) * 0.45;
      for (const core of hooks.volcanoCores) {
        const mat = core.material as THREE.MeshStandardMaterial;
        mat.emissiveIntensity = pulse;
        core.scale.setScalar(1 + (pulse - 1) * 0.12);
      }
    }

    if (hooks.pulseTargets) {
      const pulseBoost = physics.pulseActive ? 1.0 : 0.15 + 0.15 * Math.sin(this.animTime * 4.2);
      for (const target of hooks.pulseTargets) {
        const nextIntensity =
          target.baseIntensity + (target.peakIntensity - target.baseIntensity) * pulseBoost;
        target.mat.emissiveIntensity += (nextIntensity - target.mat.emissiveIntensity) * Math.min(1, dt * 10);
      }
    }

    if (hooks.spinTargets) {
      for (const target of hooks.spinTargets) {
        if (target.speedX) target.obj.rotation.x += dt * target.speedX;
        if (target.speedY) target.obj.rotation.y += dt * target.speedY;
        if (target.speedZ) target.obj.rotation.z += dt * target.speedZ;
      }
    }

    if (hooks.waterfalls) {
      for (const wf of hooks.waterfalls) {
        const scaleWave = 1 + Math.sin(this.animTime * 9) * 0.08 + Math.abs(physics.sloshOffset) * 0.18;
        wf.scale.set(1, scaleWave, 1);
      }
    }

    if (hooks.cargoRigs) {
      for (const cargo of hooks.cargoRigs) {
        cargo.position.x = Math.sin(physics.tiltAngle) * 0.16 + physics.sloshOffset * 0.08;
      }
    }

    if (hooks.stackTowers) {
      for (const tower of hooks.stackTowers) {
        for (let i = 1; i < tower.layers.length; i++) {
          const sway = (physics.tiltAngle * 0.28 + physics.barFlex * 0.12) * i;
          // Negative Z rotation leans +Y toward +X so rotation matches positive X displacement
          tower.layers[i].rotation.z = -sway;
          tower.layers[i].position.x = Math.sin(sway) * 0.15 * i;
        }
      }
    }
  }

  private createEmptyHooks(): WeightAnimHooks {
    return {
      barFlexSegments: [],
      sloshContents: [],
      mixerDrums: [],
      pendulumHooks: [],
      chainPendulums: [],
      fridgeDoors: [],
      volcanoCores: [],
      pulseTargets: [],
      spinTargets: [],
      waterfalls: [],
      cargoRigs: [],
      stackTowers: [],
      linkFlexBars: [],
    };
  }

  private buildComputedRig(rig: ComputedRig): BuiltWeightMesh {
    const hooks = this.createEmptyHooks();

    if (!rig.isCustom || rig.items.length <= 1) {
      const spec = rig.items[0] ?? WEIGHT_BY_ID.iron_dumbbell;
      const root = new THREE.Group();
      const mesh = this.buildSpecMesh(spec, hooks);
      const normScale = Math.max(0.6, Math.min(1.55, spec.visualScale * 0.85));
      mesh.scale.setScalar(normScale);
      root.add(mesh);

      const box = new THREE.Box3().setFromObject(root);
      const measuredHeight = Number.isFinite(box.max.y) ? Math.max(0.6, box.max.y) : 0.9;
      return {
        group: root,
        hooks,
        heightExtent: Math.max(measuredHeight, spec.comHeight * normScale * 1.1),
      };
    }

    // Custom Rig modes: stack, link, pack
    if (rig.mode === 'stack') {
      return this.buildStackCustomRig(rig, hooks);
    }
    if (rig.mode === 'link') {
      return this.buildLinkCustomRig(rig, hooks);
    }
    return this.buildPackCustomRig(rig, hooks);
  }

  private buildStackCustomRig(rig: ComputedRig, hooks: WeightAnimHooks): BuiltWeightMesh {
    const root = new THREE.Group();
    const layers: THREE.Object3D[] = [];
    let cursorY = 0;

    // Sleek compact brushed-steel grip frame with glowing cyan corner clamps (never a clunky black bar)
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0xdbe4f0,
      metalness: 0.78,
      roughness: 0.22,
    });
    const clampGlowMat = new THREE.MeshStandardMaterial({
      color: 0x00f5d4,
      emissive: 0x00f5d4,
      emissiveIntensity: 0.95,
      roughness: 0.25,
    });

    const gripFrame = new THREE.Group();
    const mainBar = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.84, 12), steelMat);
    mainBar.rotation.z = Math.PI / 2;
    mainBar.position.y = 0.035;
    mainBar.castShadow = true;
    gripFrame.add(mainBar);

    for (const sx of [-0.36, 0.36]) {
      const crossRail = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.045, 0.44), steelMat);
      crossRail.position.set(sx, 0.045, 0);
      gripFrame.add(crossRail);

      const clamp = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.055, 0.11), clampGlowMat);
      clamp.position.set(sx, 0.05, 0);
      gripFrame.add(clamp);
    }
    root.add(gripFrame);
    cursorY = 0.07;

    const count = rig.items.length;
    const perItemScale = Math.max(0.45, 0.84 - count * 0.09);

    for (let i = 0; i < count; i++) {
      const item = rig.items[i];
      const layerGroup = new THREE.Group();
      const itemMesh = this.buildSpecMesh(item, hooks);
      const s = perItemScale * Math.min(1.15, Math.max(0.68, item.visualScale * 0.65));
      itemMesh.scale.setScalar(s);

      // Compute approximate bounding height
      const box = new THREE.Box3().setFromObject(itemMesh);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);

      itemMesh.position.set(-center.x, -box.min.y, -center.z);
      layerGroup.add(itemMesh);
      layerGroup.position.set(0, cursorY, 0);
      root.add(layerGroup);
      layers.push(layerGroup);

      cursorY += Math.max(0.32, size.y * 0.92);
    }

    hooks.stackTowers?.push({ layers });

    return {
      group: root,
      hooks,
      heightExtent: Math.max(1.0, cursorY),
    };
  }

  private buildLinkCustomRig(rig: ComputedRig, hooks: WeightAnimHooks): BuiltWeightMesh {
    const root = new THREE.Group();
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.88,
      roughness: 0.18,
    });
    const collarMat = new THREE.MeshStandardMaterial({
      color: 0xff7b29,
      metalness: 0.45,
      roughness: 0.32,
    });

    const centerBow = new THREE.Group();
    const centerBar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.045, 1.35, 12),
      chromeMat
    );
    centerBar.rotation.z = Math.PI / 2;
    centerBar.castShadow = true;
    centerBow.add(centerBar);
    root.add(centerBow);

    const makeWing = (side: -1 | 1, item: WeightSpec) => {
      const wing = new THREE.Group();
      wing.position.set(side * 0.65, 0, 0);

      const sleeve = new THREE.Mesh(
        new THREE.CylinderGeometry(0.052, 0.052, 0.65, 12),
        chromeMat
      );
      sleeve.rotation.z = Math.PI / 2;
      sleeve.position.x = side * 0.3;
      wing.add(sleeve);

      const collar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.085, 0.085, 0.09, 12),
        collarMat
      );
      collar.rotation.z = Math.PI / 2;
      collar.position.x = side * 0.12;
      wing.add(collar);

      const itemMesh = this.buildSpecMesh(item, hooks);
      const s = Math.min(0.85, Math.max(0.45, item.visualScale * 0.56));
      itemMesh.scale.setScalar(s);
      const box = new THREE.Box3().setFromObject(itemMesh);
      const center = new THREE.Vector3();
      box.getCenter(center);
      itemMesh.position.set(side * 0.48 - center.x, -center.y, -center.z);
      wing.add(itemMesh);

      root.add(wing);
      return wing;
    };

    const leftItem = rig.items[0];
    const rightItem = rig.items[1] ?? rig.items[0];
    const leftEnd = makeWing(-1, leftItem);
    const rightEnd = makeWing(1, rightItem);

    // Optional 3rd center-mounted weight
    if (rig.items.length >= 3) {
      const midItem = rig.items[2];
      const midMesh = this.buildSpecMesh(midItem, hooks);
      const ms = Math.min(0.68, Math.max(0.38, midItem.visualScale * 0.46));
      midMesh.scale.setScalar(ms);
      const box = new THREE.Box3().setFromObject(midMesh);
      const center = new THREE.Vector3();
      box.getCenter(center);
      midMesh.position.set(-center.x, 0.08 - box.min.y, -center.z);
      centerBow.add(midMesh);
    }

    hooks.linkFlexBars?.push({ leftEnd, rightEnd, centerBow });

    return {
      group: root,
      hooks,
      heightExtent: 0.95,
    };
  }

  private buildPackCustomRig(rig: ComputedRig, hooks: WeightAnimHooks): BuiltWeightMesh {
    const root = new THREE.Group();
    const carrierSpec = rig.items[0];
    const carrierMesh = this.buildSpecMesh(carrierSpec, hooks);
    const cs = Math.min(1.3, Math.max(0.85, carrierSpec.visualScale * 0.8));
    carrierMesh.scale.setScalar(cs);
    root.add(carrierMesh);

    const carrierBox = new THREE.Box3().setFromObject(carrierMesh);
    const carrierSize = new THREE.Vector3();
    carrierBox.getSize(carrierSize);

    // Nest packed smaller items noticeably on top/open bay of carrier
    const packedItems = rig.items.slice(1);
    for (let i = 0; i < packedItems.length; i++) {
      const pSpec = packedItems[i];
      const pMesh = this.buildSpecMesh(pSpec, hooks);
      const ps = Math.min(0.46, Math.max(0.28, pSpec.visualScale * 0.34));
      pMesh.scale.setScalar(ps);

      const offsetX = packedItems.length === 1 ? 0 : (i - (packedItems.length - 1) / 2) * 0.42;
      pMesh.position.set(
        offsetX,
        carrierBox.max.y * 0.82 + (i % 2) * 0.08,
        (i % 2 === 0 ? 1 : -1) * 0.08
      );
      pMesh.rotation.set(0.14 * (i + 1), 0.35 * i, -0.18 * (i % 2 === 0 ? 1 : -1));
      root.add(pMesh);
    }

    return {
      group: root,
      hooks,
      heightExtent: Math.max(1.0, carrierSize.y * 1.15),
    };
  }

  // =========================================================================
  // ALL 24 DISTINCT STYLIZED WEIGHT BUILDERS
  // =========================================================================
  private buildSpecMesh(spec: WeightSpec, hooks: WeightAnimHooks): THREE.Group {
    switch (spec.id) {
      case 'iron_dumbbell':
        return this.buildIronDumbbell(spec);
      case 'water_jug_bar':
        return this.buildWaterJugBar(spec, hooks);
      case 'olympic_barbell':
        return this.buildOlympicBarbell(spec, hooks);
      case 'retro_fridge':
        return this.buildRetroFridge(spec, hooks);
      case 'vending_machine':
        return this.buildVendingMachine(spec);
      case 'kei_truck':
        return this.buildKeiTruck(spec);
      case 'city_bus':
        return this.buildCityBus(spec);
      case 'concrete_mixer':
        return this.buildConcreteMixer(spec, hooks);
      case 'freight_container':
        return this.buildFreightContainer(spec, hooks);
      case 'shinkansen_car':
        return this.buildShinkansenCar(spec, hooks);
      case 'gantry_crane':
        return this.buildGantryCrane(spec, hooks);
      case 'cargo_ship':
        return this.buildCargoShip(spec, hooks);
      case 'suspension_bridge':
        return this.buildSuspensionBridge(spec, hooks);
      case 'skyscraper':
        return this.buildSkyscraper(spec);
      case 'hydro_dam':
        return this.buildHydroDam(spec, hooks);
      case 'mt_fuji':
        return this.buildMtFuji(spec, hooks);
      case 'island_archipelago':
        return this.buildArchipelago(spec, hooks);
      case 'tectonic_plate':
        return this.buildTectonicPlate(spec);
      case 'the_moon':
        return this.buildMoon(spec, hooks);
      case 'planet_earth':
        return this.buildEarth(spec, hooks);
      case 'saturn_ringed':
        return this.buildSaturn(spec, hooks);
      case 'sun_star':
        return this.buildSun(spec, hooks);
      case 'neutron_barbell':
        return this.buildNeutronBarbell(spec, hooks);
      case 'spiral_galaxy':
        return this.buildSpiralGalaxy(spec, hooks);
      default:
        return this.buildIronDumbbell(spec);
    }
  }

  private mat(color: string | number, roughness = 0.45, metalness = 0.15): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({ color, roughness, metalness });
  }

  // 1. Iron Dumbbell: classic hex plates + knurled grip + orange collars
  private buildIronDumbbell(spec: WeightSpec): THREE.Group {
    const g = new THREE.Group();
    const iron = this.mat(spec.primaryColor, 0.42, 0.72);
    const chrome = this.mat(spec.secondaryColor, 0.2, 0.9);
    const accent = this.mat(spec.accentColor, 0.35, 0.3);

    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.95, 14), chrome);
    bar.rotation.z = Math.PI / 2;
    bar.castShadow = true;
    g.add(bar);

    for (const side of [-1, 1]) {
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.07, 12), accent);
      collar.rotation.z = Math.PI / 2;
      collar.position.x = side * 0.24;
      g.add(collar);

      const innerHex = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.12, 6), iron);
      innerHex.rotation.z = Math.PI / 2;
      innerHex.position.x = side * 0.34;
      innerHex.castShadow = true;
      g.add(innerHex);

      const outerHex = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.09, 6), iron);
      outerHex.rotation.z = Math.PI / 2;
      outerHex.position.x = side * 0.46;
      outerHex.castShadow = true;
      g.add(outerHex);
    }
    return g;
  }

  // 2. Water Jug Bar: bamboo/steel pole + translucent jugs with sloshing blue water inside
  private buildWaterJugBar(spec: WeightSpec, hooks: WeightAnimHooks): THREE.Group {
    const g = new THREE.Group();
    const poleMat = this.mat('#cbd5e1', 0.35, 0.65);
    const shellMat = new THREE.MeshStandardMaterial({
      color: 0xe8f7ff,
      transparent: true,
      opacity: 0.48,
      roughness: 0.15,
      metalness: 0.1,
    });
    const waterMat = new THREE.MeshStandardMaterial({
      color: spec.primaryColor,
      emissive: 0x0066aa,
      emissiveIntensity: 0.28,
      roughness: 0.15,
    });
    const capMat = this.mat(spec.accentColor, 0.4, 0.1);

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 1.55, 12), poleMat);
    pole.rotation.z = Math.PI / 2;
    pole.castShadow = true;
    g.add(pole);

    for (const side of [-1, 1]) {
      const jugGroup = new THREE.Group();
      jugGroup.position.set(side * 0.56, -0.14, 0);

      // Rope strap around pole
      const strap = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.015, 6, 12), capMat);
      strap.rotation.y = Math.PI / 2;
      strap.position.y = 0.14;
      jugGroup.add(strap);

      const body = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.38, 0.24), shellMat);
      body.castShadow = true;
      jugGroup.add(body);

      const water = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.22, 0.2), waterMat);
      water.position.y = -0.05;
      jugGroup.add(water);
      hooks.sloshContents?.push(water);

      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.06, 10), capMat);
      cap.position.set(side * 0.06, 0.22, 0);
      jugGroup.add(cap);

      g.add(jugGroup);
    }
    return g;
  }

  // 3. Olympic Barbell: flexible articulated left/right bar halves + colorful bumper plates
  private buildOlympicBarbell(spec: WeightSpec, hooks: WeightAnimHooks): THREE.Group {
    const g = new THREE.Group();
    const steel = this.mat(spec.secondaryColor, 0.22, 0.88);
    const rubber = this.mat(spec.primaryColor, 0.55, 0.1);
    const redPlate = this.mat(spec.accentColor, 0.4, 0.15);
    const bluePlate = this.mat('#2563eb', 0.4, 0.15);

    const centerGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.72, 12), steel);
    centerGrip.rotation.z = Math.PI / 2;
    g.add(centerGrip);

    const makeSide = (side: -1 | 1) => {
      const arm = new THREE.Group();
      arm.position.set(side * 0.34, 0, 0);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.58, 12), steel);
      shaft.rotation.z = Math.PI / 2;
      shaft.position.x = side * 0.28;
      arm.add(shaft);

      const p1 = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.065, 20), redPlate);
      p1.rotation.z = Math.PI / 2;
      p1.position.x = side * 0.34;
      p1.castShadow = true;
      arm.add(p1);

      const p2 = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.055, 20), bluePlate);
      p2.rotation.z = Math.PI / 2;
      p2.position.x = side * 0.41;
      p2.castShadow = true;
      arm.add(p2);

      const p3 = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.045, 20), rubber);
      p3.rotation.z = Math.PI / 2;
      p3.position.x = side * 0.47;
      p3.castShadow = true;
      arm.add(p3);

      g.add(arm);
      return arm;
    };

    const left = makeSide(-1);
    const right = makeSide(1);
    hooks.barFlexSegments?.push({ left, right, baseAngle: 0 });
    return g;
  }

  // 4. Retro Fridge: rounded-feel mint/cream body, chrome handles, rattling hinged door + curry bowl
  private buildRetroFridge(spec: WeightSpec, hooks: WeightAnimHooks): THREE.Group {
    const g = new THREE.Group();
    const enamel = this.mat(spec.primaryColor, 0.28, 0.22);
    const trim = this.mat(spec.secondaryColor, 0.38, 0.2);
    const chrome = this.mat('#e2e8f0', 0.18, 0.9);
    const accent = this.mat(spec.accentColor, 0.4, 0.15);

    const cabinet = new THREE.Mesh(new THREE.BoxGeometry(0.72, 1.24, 0.54), enamel);
    cabinet.position.y = 0.62;
    cabinet.castShadow = true;
    g.add(cabinet);

    // Interior shelf visible when door rattles open
    const interior = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.05, 0.05), trim);
    interior.position.set(0, 0.62, 0.255);
    g.add(interior);

    // Hinged lower door
    const doorPivot = new THREE.Group();
    doorPivot.position.set(-0.36, 0.45, 0.28);
    const lowerDoor = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.74, 0.07), enamel);
    lowerDoor.position.set(0.36, 0, 0.02);
    lowerDoor.castShadow = true;
    doorPivot.add(lowerDoor);

    const handleLower = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.24, 0.06), chrome);
    handleLower.position.set(0.62, 0.12, 0.08);
    doorPivot.add(handleLower);
    g.add(doorPivot);
    hooks.fridgeDoors?.push(doorPivot);

    // Freezer upper door + badge
    const freezerDoor = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.42, 0.07), trim);
    freezerDoor.position.set(0, 1.04, 0.295);
    freezerDoor.castShadow = true;
    g.add(freezerDoor);

    const handleUpper = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.04, 0.06), chrome);
    handleUpper.position.set(0.15, 0.94, 0.35);
    g.add(handleUpper);

    const sticker = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.08, 0.02), accent);
    sticker.position.set(-0.15, 1.12, 0.335);
    g.add(sticker);

    // Top compressor bump on right side (visually matches offset CoM!)
    const compressor = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.16, 12), this.mat('#334155', 0.5, 0.7));
    compressor.position.set(0.18, 1.3, -0.06);
    g.add(compressor);

    return g;
  }

  // 5. Vending Machine: bold red chassis, glowing drink showcase, rows of colorful cans, dispense slot
  private buildVendingMachine(spec: WeightSpec): THREE.Group {
    const g = new THREE.Group();
    const redBody = this.mat(spec.primaryColor, 0.32, 0.25);
    const whitePanel = this.mat(spec.secondaryColor, 0.3, 0.1);
    const glowDisplay = new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      emissive: spec.accentColor,
      emissiveIntensity: 0.85,
      roughness: 0.18,
    });

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.84, 1.38, 0.54), redBody);
    body.position.y = 0.69;
    body.castShadow = true;
    g.add(body);

    const displayWindow = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.58, 0.05), glowDisplay);
    displayWindow.position.set(0, 0.96, 0.265);
    g.add(displayWindow);

    // Mini drink cans on 3 shelves
    const canColors = [0x00f5d4, 0xffbe0b, 0x3a86ff, 0xff006e];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 4; c++) {
        const can = new THREE.Mesh(
          new THREE.CylinderGeometry(0.036, 0.036, 0.11, 8),
          this.mat(canColors[(r + c) % canColors.length], 0.25, 0.65)
        );
        can.position.set(-0.21 + c * 0.14, 0.78 + r * 0.17, 0.3);
        g.add(can);
      }
    }

    const coinPanel = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.28, 0.04), whitePanel);
    coinPanel.position.set(0.24, 0.48, 0.27);
    g.add(coinPanel);

    const dropSlot = new THREE.Mesh(
      new THREE.BoxGeometry(0.54, 0.18, 0.06),
      this.mat(0x0f172a, 0.6, 0.3)
    );
    dropSlot.position.set(-0.08, 0.24, 0.265);
    g.add(dropSlot);

    return g;
  }

  // 6. Kei Truck: iconic Japanese mini-truck with snub cab, headlights, open cargo bed & 4 wheels
  private buildKeiTruck(spec: WeightSpec): THREE.Group {
    const g = new THREE.Group();
    const white = this.mat(spec.primaryColor, 0.35, 0.2);
    const dark = this.mat(spec.secondaryColor, 0.6, 0.25);
    const glass = this.mat('#38bdf8', 0.15, 0.4);
    const lightMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: spec.accentColor,
      emissiveIntensity: 0.9,
    });

    const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.12, 0.72), dark);
    chassis.position.y = 0.22;
    g.add(chassis);

    // Cab (slightly left / front)
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.58, 0.68), white);
    cab.position.set(-0.46, 0.56, 0);
    cab.castShadow = true;
    g.add(cab);

    const windshield = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.3, 0.58), glass);
    windshield.position.set(-0.73, 0.66, 0);
    g.add(windshield);

    for (const side of [-1, 1]) {
      const headlight = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.1, 0.12), lightMat);
      headlight.position.set(-0.74, 0.38, side * 0.22);
      g.add(headlight);
    }

    // Open flatbed
    const bedFloor = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.08, 0.7), white);
    bedFloor.position.set(0.32, 0.32, 0);
    g.add(bedFloor);

    const bedSideF = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.22, 0.05), white);
    bedSideF.position.set(0.32, 0.45, 0.33);
    g.add(bedSideF);

    const bedSideB = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.22, 0.05), white);
    bedSideB.position.set(0.32, 0.45, -0.33);
    g.add(bedSideB);

    const tailGate = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.22, 0.7), white);
    tailGate.position.set(0.76, 0.45, 0);
    g.add(tailGate);

    // 4 wheels
    const wheelGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.12, 14);
    for (const wx of [-0.48, 0.46]) {
      for (const wz of [-0.34, 0.34]) {
        const wheel = new THREE.Mesh(wheelGeo, dark);
        wheel.rotation.x = Math.PI / 2;
        wheel.position.set(wx, 0.16, wz);
        wheel.castShadow = true;
        g.add(wheel);
      }
    }

    return g;
  }

  // 7. City Bus: long teal/cream transit bus with row of tinted windows, destination sign, roof AC
  private buildCityBus(spec: WeightSpec): THREE.Group {
    const g = new THREE.Group();
    const teal = this.mat(spec.primaryColor, 0.35, 0.22);
    const cream = this.mat(spec.secondaryColor, 0.35, 0.1);
    const accent = this.mat(spec.accentColor, 0.35, 0.2);
    const winMat = this.mat('#1e293b', 0.18, 0.55);
    const tireMat = this.mat('#111827', 0.75, 0.1);

    const lowerBody = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.42, 0.66), teal);
    lowerBody.position.y = 0.38;
    lowerBody.castShadow = true;
    g.add(lowerBody);

    const upperBody = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.38, 0.64), cream);
    upperBody.position.y = 0.76;
    upperBody.castShadow = true;
    g.add(upperBody);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.07, 0.67), accent);
    stripe.position.y = 0.57;
    g.add(stripe);

    for (let i = 0; i < 6; i++) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.66), winMat);
      win.position.set(-0.7 + i * 0.28, 0.76, 0);
      g.add(win);
    }

    const frontGlass = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.36, 0.56), winMat);
    frontGlass.position.set(-0.95, 0.72, 0);
    g.add(frontGlass);

    const acPod = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.1, 0.42), cream);
    acPod.position.set(0.1, 0.99, 0);
    g.add(acPod);

    const wheelGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.13, 14);
    for (const wx of [-0.62, 0.58]) {
      for (const wz of [-0.32, 0.32]) {
        const w = new THREE.Mesh(wheelGeo, tireMat);
        w.rotation.x = Math.PI / 2;
        w.position.set(wx, 0.16, wz);
        g.add(w);
      }
    }
    return g;
  }

  // 8. Concrete Mixer: orange cab + angled spinning striped mixer drum
  private buildConcreteMixer(spec: WeightSpec, hooks: WeightAnimHooks): THREE.Group {
    const g = new THREE.Group();
    const orange = this.mat(spec.primaryColor, 0.38, 0.25);
    const slate = this.mat(spec.secondaryColor, 0.55, 0.3);
    const yellow = this.mat(spec.accentColor, 0.35, 0.2);

    const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.16, 0.68), slate);
    chassis.position.y = 0.24;
    g.add(chassis);

    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.56, 0.64), orange);
    cab.position.set(-0.56, 0.56, 0);
    cab.castShadow = true;
    g.add(cab);

    const cabGlass = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.26, 0.54), this.mat('#38bdf8', 0.2, 0.4));
    cabGlass.position.set(-0.79, 0.64, 0);
    g.add(cabGlass);

    // Spinning mixer drum tilted upward
    const drumPivot = new THREE.Group();
    drumPivot.position.set(0.22, 0.68, 0);
    drumPivot.rotation.z = -0.22;

    const drumSpin = new THREE.Group();
    const drumMain = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.26, 0.85, 16), orange);
    drumMain.rotation.z = Math.PI / 2;
    drumMain.castShadow = true;
    drumSpin.add(drumMain);

    const drumBand1 = new THREE.Mesh(new THREE.CylinderGeometry(0.335, 0.335, 0.14, 16), yellow);
    drumBand1.rotation.z = Math.PI / 2;
    drumBand1.position.x = -0.14;
    drumSpin.add(drumBand1);

    const drumBand2 = new THREE.Mesh(new THREE.CylinderGeometry(0.295, 0.295, 0.14, 16), yellow);
    drumBand2.rotation.z = Math.PI / 2;
    drumBand2.position.x = 0.22;
    drumSpin.add(drumBand2);

    const drumCap = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.28, 16), slate);
    drumCap.rotation.z = -Math.PI / 2;
    drumCap.position.x = 0.54;
    drumSpin.add(drumCap);

    drumPivot.add(drumSpin);
    g.add(drumPivot);
    hooks.mixerDrums?.push(drumSpin);

    const wheelGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.14, 12);
    for (const wx of [-0.55, 0.22, 0.58]) {
      for (const wz of [-0.32, 0.32]) {
        const w = new THREE.Mesh(wheelGeo, this.mat('#111827', 0.75, 0.1));
        w.rotation.x = Math.PI / 2;
        w.position.set(wx, 0.16, wz);
        g.add(w);
      }
    }

    return g;
  }

  // 9. Freight Container: corrugated shipping container with corner castings & shifting inner cargo
  private buildFreightContainer(spec: WeightSpec, hooks: WeightAnimHooks): THREE.Group {
    const g = new THREE.Group();
    const rustRed = this.mat(spec.primaryColor, 0.45, 0.35);
    const darkTrim = this.mat(spec.secondaryColor, 0.5, 0.4);
    const gold = this.mat(spec.accentColor, 0.3, 0.7);

    const box = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.76, 0.72), rustRed);
    box.position.y = 0.38;
    box.castShadow = true;
    g.add(box);

    // Corrugation ribs
    for (let i = -5; i <= 5; i++) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.7, 0.76), darkTrim);
      rib.position.set(i * 0.145, 0.38, 0);
      g.add(rib);
    }

    // Yellow corner locks
    for (const cx of [-0.84, 0.84]) {
      for (const cy of [0.05, 0.71]) {
        for (const cz of [-0.33, 0.33]) {
          const corner = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), gold);
          corner.position.set(cx, cy, cz);
          g.add(corner);
        }
      }
    }

    // Shifting steel coil strapped on top/inside indicator
    const cargo = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.42, 14), gold);
    cargo.rotation.x = Math.PI / 2;
    cargo.position.set(0, 0.84, 0);
    g.add(cargo);
    hooks.cargoRigs?.push(cargo);

    return g;
  }

  // 10. Shinkansen Bullet Train: sleek aerodynamic nose, blue racing stripe, pantograph, articulated whip
  private buildShinkansenCar(spec: WeightSpec, hooks: WeightAnimHooks): THREE.Group {
    const g = new THREE.Group();
    const pearl = this.mat(spec.primaryColor, 0.22, 0.32);
    const blue = this.mat(spec.secondaryColor, 0.3, 0.3);
    const cyan = this.mat(spec.accentColor, 0.25, 0.3);

    const makeCoachHalf = (side: -1 | 1) => {
      const half = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.48, 0.5), pearl);
      body.position.set(side * 0.44, 0.34, 0);
      body.castShadow = true;
      half.add(body);

      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.09, 0.52), blue);
      stripe.position.set(side * 0.44, 0.25, 0);
      half.add(stripe);

      // Sleek nose cone on both outer ends
      const nose = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.55, 14), pearl);
      nose.rotation.z = side * -Math.PI / 2;
      nose.position.set(side * 1.12, 0.28, 0);
      nose.scale.set(0.85, 1, 1.15);
      nose.castShadow = true;
      half.add(nose);

      const cockpit = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.12, 0.36), this.mat('#0f172a', 0.15, 0.6));
      cockpit.position.set(side * 0.94, 0.44, 0);
      half.add(cockpit);

      // Windows
      for (let i = 0; i < 3; i++) {
        const win = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.13, 0.52), cyan);
        win.position.set(side * (0.22 + i * 0.24), 0.42, 0);
        half.add(win);
      }

      g.add(half);
      return half;
    };

    const left = makeCoachHalf(-1);
    const right = makeCoachHalf(1);

    // Center accordion gangway + pantograph
    const gangway = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.44, 0.46), blue);
    gangway.position.y = 0.34;
    g.add(gangway);

    hooks.barFlexSegments?.push({ left, right, baseAngle: 0 });
    return g;
  }

  // 11. Harbor Gantry Crane: red A-frame giraffe legs, top boom, operator cab & swinging pendulum container hook
  private buildGantryCrane(spec: WeightSpec, hooks: WeightAnimHooks): THREE.Group {
    const g = new THREE.Group();
    const red = this.mat(spec.primaryColor, 0.35, 0.35);
    const white = this.mat(spec.secondaryColor, 0.3, 0.25);
    const yellow = this.mat(spec.accentColor, 0.3, 0.4);

    // 4 A-frame legs
    for (const lx of [-0.42, 0.42]) {
      for (const lz of [-0.26, 0.26]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.28, 0.1), red);
        leg.position.set(lx, 0.64, lz);
        leg.rotation.z = lx > 0 ? 0.1 : -0.1;
        leg.castShadow = true;
        g.add(leg);
      }
    }

    // Horizontal boom girder
    const boom = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.14, 0.44), red);
    boom.position.set(0.12, 1.28, 0);
    boom.castShadow = true;
    g.add(boom);

    const upperBeam = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.12, 0.36), white);
    upperBeam.position.set(0, 1.48, 0);
    g.add(upperBeam);

    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.22, 0.26), white);
    cab.position.set(-0.22, 1.12, 0.22);
    g.add(cab);

    // Swinging Pendulum Hook + Mini Container
    const pendulumPivot = new THREE.Group();
    pendulumPivot.position.set(0.28, 1.22, 0);

    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.56, 6), this.mat('#334155', 0.4, 0.8));
    cable.position.y = -0.28;
    pendulumPivot.add(cable);

    const spreader = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.08, 0.24), yellow);
    spreader.position.y = -0.58;
    pendulumPivot.add(spreader);

    const hangingBox = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.22, 0.22), this.mat('#2563eb', 0.4, 0.3));
    hangingBox.position.y = -0.72;
    hangingBox.castShadow = true;
    pendulumPivot.add(hangingBox);

    g.add(pendulumPivot);
    hooks.pendulumHooks?.push(pendulumPivot);

    return g;
  }

  // 12. Mega Cargo Ship: dark hull, crimson waterline, white bridge tower, stacked colorful containers
  private buildCargoShip(spec: WeightSpec, hooks: WeightAnimHooks): THREE.Group {
    const g = new THREE.Group();
    const crimson = this.mat(spec.primaryColor, 0.4, 0.25);
    const navy = this.mat(spec.secondaryColor, 0.4, 0.35);
    const white = this.mat('#f8fafc', 0.3, 0.15);

    const keel = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.18, 0.62), crimson);
    keel.position.y = 0.12;
    keel.castShadow = true;
    g.add(keel);

    const hull = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.24, 0.68), navy);
    hull.position.y = 0.32;
    hull.castShadow = true;
    g.add(hull);

    // Pointed bow
    const bow = new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.48, 4), navy);
    bow.rotation.y = Math.PI / 4;
    bow.rotation.z = -Math.PI / 2;
    bow.position.set(1.12, 0.28, 0);
    g.add(bow);

    // Bridge superstructure at stern
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.56, 0.54), white);
    bridge.position.set(-0.68, 0.68, 0);
    bridge.castShadow = true;
    g.add(bridge);

    const funnel = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.24, 10), crimson);
    funnel.position.set(-0.78, 1.02, 0);
    g.add(funnel);

    // Stacked containers on deck
    const stackGroup = new THREE.Group();
    const colors = [0xff7b29, 0x0ea5e9, 0x22c55e, 0xeab308, 0xef4444];
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 3; col++) {
        const c = new THREE.Mesh(
          new THREE.BoxGeometry(0.34, 0.16, 0.46),
          this.mat(colors[(row * 3 + col) % colors.length], 0.42, 0.25)
        );
        c.position.set(-0.22 + col * 0.38, 0.52 + row * 0.17, 0);
        c.castShadow = true;
        stackGroup.add(c);
      }
    }
    g.add(stackGroup);
    hooks.cargoRigs?.push(stackGroup);

    return g;
  }

  // 13. Suspension Bridge: twin red towers, deck span, curved steel cables & flexible whip
  private buildSuspensionBridge(spec: WeightSpec, hooks: WeightAnimHooks): THREE.Group {
    const g = new THREE.Group();
    const towerRed = this.mat(spec.primaryColor, 0.35, 0.35);
    const roadGray = this.mat(spec.secondaryColor, 0.55, 0.25);
    const cableGold = this.mat(spec.accentColor, 0.3, 0.75);

    const makeWing = (side: -1 | 1) => {
      const wing = new THREE.Group();
      const deck = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.09, 0.42), roadGray);
      deck.position.set(side * 0.52, 0.18, 0);
      deck.castShadow = true;
      wing.add(deck);

      // Main tower
      for (const tz of [-0.18, 0.18]) {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.92, 0.08), towerRed);
        pillar.position.set(side * 0.58, 0.5, tz);
        pillar.castShadow = true;
        wing.add(pillar);
      }
      const crossTop = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.08, 0.44), towerRed);
      crossTop.position.set(side * 0.58, 0.92, 0);
      wing.add(crossTop);

      // Diagonal cables
      for (const tz of [-0.18, 0.18]) {
        const cInner = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.76, 6), cableGold);
        cInner.position.set(side * 0.28, 0.58, tz);
        cInner.rotation.z = side * 0.78;
        wing.add(cInner);

        const cOuter = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.68, 6), cableGold);
        cOuter.position.set(side * 0.82, 0.56, tz);
        cOuter.rotation.z = -side * 0.72;
        wing.add(cOuter);
      }

      g.add(wing);
      return wing;
    };

    const left = makeWing(-1);
    const right = makeWing(1);
    hooks.barFlexSegments?.push({ left, right, baseAngle: 0 });
    return g;
  }

  // 14. Mega Skyscraper: tapered glass tower with lit neon window texture + spire + helipad
  private buildSkyscraper(spec: WeightSpec): THREE.Group {
    const g = new THREE.Group();
    const glassMat = new THREE.MeshStandardMaterial({
      map: this.windowTex,
      emissiveMap: this.windowTex,
      emissive: 0x67e8f9,
      emissiveIntensity: 0.45,
      roughness: 0.22,
      metalness: 0.65,
    });
    const trimMat = this.mat(spec.secondaryColor, 0.35, 0.6);
    const beaconMat = new THREE.MeshStandardMaterial({
      color: spec.accentColor,
      emissive: spec.accentColor,
      emissiveIntensity: 1.5,
    });

    const baseTier = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.78, 0.68), glassMat);
    baseTier.position.y = 0.39;
    baseTier.castShadow = true;
    g.add(baseTier);

    const midTier = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.68, 0.52), glassMat);
    midTier.position.y = 1.08;
    midTier.castShadow = true;
    g.add(midTier);

    const crown = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.24, 0.36), trimMat);
    crown.position.y = 1.52;
    g.add(crown);

    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.05, 0.46, 8), trimMat);
    spire.position.y = 1.84;
    g.add(spire);

    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), beaconMat);
    beacon.position.y = 2.08;
    g.add(beacon);

    return g;
  }

  // 15. Hydro Mega Dam: curved concrete arch wall, reservoir lake slab & cascading animated waterfall
  private buildHydroDam(spec: WeightSpec, hooks: WeightAnimHooks): THREE.Group {
    const g = new THREE.Group();
    const concrete = this.mat(spec.primaryColor, 0.65, 0.12);
    const water = new THREE.MeshStandardMaterial({
      color: spec.secondaryColor,
      emissive: 0x0284c7,
      emissiveIntensity: 0.35,
      roughness: 0.15,
    });
    const foam = new THREE.MeshStandardMaterial({
      color: spec.accentColor,
      emissive: 0x7dd3fc,
      emissiveIntensity: 0.5,
      roughness: 0.2,
    });

    // Curved concrete wall using cylinder segment
    const archWall = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95, 0.78, 0.92, 18, 1, false, -Math.PI * 0.32, Math.PI * 0.64),
      concrete
    );
    archWall.position.set(0, 0.46, -0.35);
    archWall.castShadow = true;
    g.add(archWall);

    // Reservoir block behind wall
    const lake = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.72, 0.52), water);
    lake.position.set(0, 0.42, -0.38);
    g.add(lake);

    // Twin spillway waterfalls cascading down the front
    for (const fx of [-0.22, 0.22]) {
      const cascade = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.85, 0.14), foam);
      cascade.position.set(fx, 0.42, 0.54);
      cascade.rotation.x = -0.18;
      g.add(cascade);
      hooks.waterfalls?.push(cascade);
    }
    hooks.pulseTargets?.push({ mat: foam, baseIntensity: 0.45, peakIntensity: 1.65 });

    return g;
  }

  // 16. Mt. Fuji: majestic cone silhouette, jagged snow cap & pulsing magma crater
  private buildMtFuji(spec: WeightSpec, hooks: WeightAnimHooks): THREE.Group {
    const g = new THREE.Group();
    const rock = this.mat(spec.primaryColor, 0.75, 0.08);
    const snow = this.mat(spec.secondaryColor, 0.4, 0.05);
    const lava = new THREE.MeshStandardMaterial({
      color: spec.accentColor,
      emissive: 0xff4500,
      emissiveIntensity: 1.4,
      roughness: 0.25,
    });

    const mountainBase = new THREE.Mesh(new THREE.ConeGeometry(1.02, 0.92, 18, 1, false), rock);
    mountainBase.position.y = 0.46;
    mountainBase.castShadow = true;
    g.add(mountainBase);

    const snowCap = new THREE.Mesh(new THREE.ConeGeometry(0.46, 0.42, 18), snow);
    snowCap.position.y = 0.76;
    g.add(snowCap);

    // Crater rim & glowing magma pool
    const craterRim = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.045, 8, 16), snow);
    craterRim.rotation.x = Math.PI / 2;
    craterRim.position.y = 0.95;
    g.add(craterRim);

    const magmaCore = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10), lava);
    magmaCore.scale.set(1, 0.45, 1);
    magmaCore.position.y = 0.94;
    g.add(magmaCore);
    hooks.volcanoCores?.push(magmaCore);

    return g;
  }

  // 17. Volcanic Archipelago Chain: ocean ring slab + curved chain of emerald/volcanic islands
  private buildArchipelago(spec: WeightSpec, hooks: WeightAnimHooks): THREE.Group {
    const g = new THREE.Group();
    const chainGroup = new THREE.Group();
    const sea = this.mat(spec.secondaryColor, 0.25, 0.3);
    const green = this.mat(spec.primaryColor, 0.55, 0.08);
    const gold = new THREE.MeshStandardMaterial({
      color: spec.accentColor,
      emissive: 0xf97316,
      emissiveIntensity: 0.8,
    });

    const oceanSlab = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.85, 0.14, 20), sea);
    oceanSlab.position.y = 0.12;
    oceanSlab.castShadow = true;
    chainGroup.add(oceanSlab);

    const islandSpecs: [number, number, number, number][] = [
      [-0.55, 0.24, 0.22, 0.42],
      [-0.22, -0.1, 0.28, 0.58],
      [0.14, 0.18, 0.24, 0.48],
      [0.48, -0.08, 0.2, 0.36],
    ];
    for (let i = 0; i < islandSpecs.length; i++) {
      const [ix, iz, rad, h] = islandSpecs[i];
      const peakGroup = new THREE.Group();
      peakGroup.position.set(ix, 0.18, iz);
      const peak = new THREE.Mesh(new THREE.ConeGeometry(rad, h, 8), green);
      peak.position.y = h * 0.45;
      peak.castShadow = true;
      peakGroup.add(peak);
      if (i === 1) {
        const vent = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 8), gold);
        vent.position.y = h * 0.9;
        peakGroup.add(vent);
        hooks.volcanoCores?.push(vent);
      }
      chainGroup.add(peakGroup);
      hooks.chainPendulums?.push({ obj: peakGroup, phaseBias: i * 0.9 });
    }
    g.add(chainGroup);
    hooks.chainPendulums?.push({ obj: chainGroup, phaseBias: 0 });
    return g;
  }

  // 18. Tectonic Slab: layered continental plate with green landmasses & glowing magma underside
  private buildTectonicPlate(spec: WeightSpec): THREE.Group {
    const g = new THREE.Group();
    const crust = this.mat(spec.primaryColor, 0.72, 0.12);
    const land = this.mat(spec.secondaryColor, 0.6, 0.08);
    const magma = new THREE.MeshStandardMaterial({
      color: spec.accentColor,
      emissive: 0xff4d00,
      emissiveIntensity: 1.1,
    });

    const magmaBottom = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.76, 0.12, 7), magma);
    magmaBottom.position.y = 0.12;
    g.add(magmaBottom);

    const basalt = new THREE.Mesh(new THREE.CylinderGeometry(1.02, 0.94, 0.24, 7), crust);
    basalt.position.y = 0.28;
    basalt.castShadow = true;
    g.add(basalt);

    const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.16, 0.54), land);
    ridge.position.set(-0.1, 0.45, 0.08);
    ridge.rotation.y = 0.28;
    g.add(ridge);

    const mountain = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.34, 6), crust);
    mountain.position.set(0.22, 0.56, -0.05);
    g.add(mountain);

    return g;
  }

  // 19. The Moon: cratered silver sphere with raised crater rims
  private buildMoon(_spec: WeightSpec, hooks: WeightAnimHooks): THREE.Group {
    const g = new THREE.Group();
    const moonMat = new THREE.MeshStandardMaterial({
      map: this.moonTex,
      roughness: 0.75,
      metalness: 0.08,
    });

    const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.66, 28, 22), moonMat);
    sphere.position.y = 0.66;
    sphere.castShadow = true;
    g.add(sphere);

    hooks.spinTargets?.push({ obj: sphere, speedY: 0.28 });
    return g;
  }

  // 20. Planet Earth: vibrant spinning blue/green globe + rotating cloud shell + atmospheric rim
  private buildEarth(_spec: WeightSpec, hooks: WeightAnimHooks): THREE.Group {
    const g = new THREE.Group();
    const earthMat = new THREE.MeshStandardMaterial({
      map: this.earthTex,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.15,
      roughness: 0.42,
      metalness: 0.12,
    });
    const cloudMat = new THREE.MeshStandardMaterial({
      map: this.cloudTex,
      transparent: true,
      opacity: 0.85,
      roughness: 0.6,
    });

    const earth = new THREE.Mesh(new THREE.SphereGeometry(0.7, 30, 24), earthMat);
    earth.position.y = 0.7;
    earth.castShadow = true;
    g.add(earth);

    const clouds = new THREE.Mesh(new THREE.SphereGeometry(0.735, 24, 18), cloudMat);
    clouds.position.y = 0.7;
    g.add(clouds);

    const atmo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTex,
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    atmo.position.y = 0.7;
    atmo.scale.set(2.0, 2.0, 1);
    g.add(atmo);

    hooks.spinTargets?.push({ obj: earth, speedY: 0.45 }, { obj: clouds, speedY: 0.68 });
    hooks.pulseTargets?.push({ mat: earthMat, baseIntensity: 0.12, peakIntensity: 0.78 });
    return g;
  }

  // 21. Saturn Ringed Giant: banded golden gas giant + tilted icy Cassini rings
  private buildSaturn(spec: WeightSpec, hooks: WeightAnimHooks): THREE.Group {
    const g = new THREE.Group();
    const planetMat = new THREE.MeshStandardMaterial({
      color: spec.primaryColor,
      emissive: spec.accentColor,
      emissiveIntensity: 0.12,
      roughness: 0.42,
      metalness: 0.12,
    });
    const bandMat = new THREE.MeshStandardMaterial({
      color: spec.secondaryColor,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.18,
      roughness: 0.45,
      metalness: 0.1,
    });

    const tiltGroup = new THREE.Group();
    tiltGroup.position.y = 0.68;
    tiltGroup.rotation.set(0.28, 0, 0.25);

    const core = new THREE.Mesh(new THREE.SphereGeometry(0.5, 26, 20), planetMat);
    core.castShadow = true;
    tiltGroup.add(core);

    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.51, 0.51, 0.14, 24), bandMat);
    tiltGroup.add(band);

    const ringGeo = new THREE.RingGeometry(0.68, 1.24, 48);
    // Map radial UV for Cassini division ring texture
    const pos = ringGeo.attributes.position;
    const uv = ringGeo.attributes.uv;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const r = (v.length() - 0.68) / (1.24 - 0.68);
      uv.setXY(i, r, 0.5);
    }

    const ringMat = new THREE.MeshBasicMaterial({
      map: this.ringTex,
      side: THREE.DoubleSide,
      transparent: true,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = Math.PI / 2;
    tiltGroup.add(ring);

    g.add(tiltGroup);
    hooks.spinTargets?.push({ obj: tiltGroup, speedY: 0.55 });
    hooks.pulseTargets?.push({ mat: bandMat, baseIntensity: 0.15, peakIntensity: 1.05 });
    return g;
  }

  // 22. Sun Star: blazing fusion sphere, glowing corona sprite + rotating solar flare spikes
  private buildSun(_spec: WeightSpec, hooks: WeightAnimHooks): THREE.Group {
    const g = new THREE.Group();
    const sunMat = new THREE.MeshStandardMaterial({
      map: this.sunTex,
      emissiveMap: this.sunTex,
      emissive: 0xff7700,
      emissiveIntensity: 1.55,
      roughness: 0.3,
    });

    const core = new THREE.Mesh(new THREE.SphereGeometry(0.66, 26, 20), sunMat);
    core.position.y = 0.68;
    g.add(core);

    const flareRing = new THREE.Group();
    flareRing.position.y = 0.68;
    const spikeMat = new THREE.MeshStandardMaterial({
      color: 0xffdd00,
      emissive: 0xff8800,
      emissiveIntensity: 1.4,
    });
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.32, 6), spikeMat);
      spike.position.set(Math.cos(a) * 0.72, Math.sin(a) * 0.72, 0);
      spike.rotation.z = a - Math.PI / 2;
      flareRing.add(spike);
    }
    g.add(flareRing);

    const corona = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTex,
        color: 0xffaa00,
        transparent: true,
        opacity: 0.75,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    corona.position.y = 0.68;
    corona.scale.set(2.35, 2.35, 1);
    g.add(corona);

    hooks.spinTargets?.push({ obj: core, speedY: 0.45 }, { obj: flareRing, speedZ: 0.65 });
    return g;
  }

  // 23. Neutron Barbell: dense glowing cyan-violet micro-dumbbell with spinning gravitational distortion rings
  private buildNeutronBarbell(spec: WeightSpec, hooks: WeightAnimHooks): THREE.Group {
    const g = new THREE.Group();
    const barMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: spec.primaryColor,
      emissiveIntensity: 1.35,
      metalness: 0.9,
      roughness: 0.1,
    });
    const sphereMat = new THREE.MeshStandardMaterial({
      color: spec.primaryColor,
      emissive: spec.secondaryColor,
      emissiveIntensity: 1.75,
      roughness: 0.12,
      metalness: 0.4,
    });
    const ringMat = new THREE.MeshStandardMaterial({
      color: spec.secondaryColor,
      emissive: spec.primaryColor,
      emissiveIntensity: 1.4,
      transparent: true,
      opacity: 0.85,
    });

    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1.15, 12), barMat);
    shaft.rotation.z = Math.PI / 2;
    g.add(shaft);

    for (const side of [-1, 1]) {
      const star = new THREE.Mesh(new THREE.SphereGeometry(0.24, 18, 16), sphereMat);
      star.position.x = side * 0.56;
      g.add(star);

      const warpRing1 = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.024, 8, 24), ringMat);
      warpRing1.position.x = side * 0.56;
      warpRing1.rotation.y = Math.PI / 4;
      g.add(warpRing1);

      const warpRing2 = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.016, 8, 24), ringMat);
      warpRing2.position.x = side * 0.56;
      warpRing2.rotation.x = Math.PI / 3;
      g.add(warpRing2);

      hooks.spinTargets?.push(
        { obj: warpRing1, speedX: 2.2 * side, speedZ: 1.4 },
        { obj: warpRing2, speedY: 2.6, speedX: -1.1 }
      );
    }

    return g;
  }

  // 24. Spiral Galaxy: translucent violet-gold galactic bulge, vibrant spiral nebula disc + bright swirling star arms
  private buildSpiralGalaxy(spec: WeightSpec, hooks: WeightAnimHooks): THREE.Group {
    const g = new THREE.Group();
    const tiltFrame = new THREE.Group();
    tiltFrame.position.y = 0.72;
    // Dynamic 28-deg camera-facing tilt so the spiral arms read unmistakably in 3D
    tiltFrame.rotation.set(0.49, 0.12, -0.18);

    const spinGroup = new THREE.Group();
    tiltFrame.add(spinGroup);

    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xfef3c7,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.13, 18, 14), coreMat);
    core.scale.set(1.0, 0.7, 1.0);
    spinGroup.add(core);

    const coreGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTex,
        color: 0xfde047,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    coreGlow.scale.set(0.95, 0.95, 1);
    spinGroup.add(coreGlow);

    // Translucent glowing spiral nebula disc with crisp cyan/magenta/gold arms
    const discMat = new THREE.MeshBasicMaterial({
      map: this.galaxyDiscTex,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const nebulaDisc = new THREE.Mesh(new THREE.PlaneGeometry(2.45, 2.45), discMat);
    nebulaDisc.rotation.x = -Math.PI / 2;
    spinGroup.add(nebulaDisc);

    // Vivid star-arm particles
    const starCount = 540;
    const positions = new Float32Array(starCount * 3);
    const colors = new Float32Array(starCount * 3);
    const c1 = new THREE.Color(spec.primaryColor);
    const c2 = new THREE.Color(spec.secondaryColor);
    const c3 = new THREE.Color(spec.accentColor);
    const mixed = new THREE.Color();

    const arms = 3;
    for (let i = 0; i < starCount; i++) {
      const t = i / starCount;
      const radius = 0.16 + Math.pow(t, 0.76) * 1.16;
      const armOffset = ((i % arms) / arms) * Math.PI * 2;
      const spinAngle = radius * 4.0 + armOffset + Math.sin(i * 1.7) * 0.22;
      const scatterY = ((i % 7) - 3) * 0.016 * (1 - t * 0.65);

      positions[i * 3] = Math.cos(spinAngle) * radius;
      positions[i * 3 + 1] = scatterY;
      positions[i * 3 + 2] = Math.sin(spinAngle) * radius;

      if (t < 0.28) mixed.copy(c3).lerp(c1, t / 0.28);
      else mixed.copy(c1).lerp(c2, (t - 0.28) / 0.72);
      colors[i * 3] = mixed.r;
      colors[i * 3 + 1] = mixed.g;
      colors[i * 3 + 2] = mixed.b;
    }

    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const starMat = new THREE.PointsMaterial({
      size: 0.145,
      map: this.glowTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const stars = new THREE.Points(starGeo, starMat);
    spinGroup.add(stars);

    g.add(tiltFrame);
    hooks.spinTargets?.push({ obj: spinGroup, speedY: 0.95 });
    return g;
  }

  private clearMain(): void {
    if (this.mainBuilt) {
      this.mainGroup.remove(this.mainBuilt.group);
      disposeObject3D(this.mainBuilt.group);
      this.mainBuilt = null;
    }
  }

  private clearOffhand(): void {
    if (this.offhandBuilt) {
      this.offhandGroup.remove(this.offhandBuilt.group);
      disposeObject3D(this.offhandBuilt.group);
      this.offhandBuilt = null;
    }
  }

  public dispose(): void {
    this.clearMain();
    this.clearOffhand();
    this.earthTex.dispose();
    this.cloudTex.dispose();
    this.moonTex.dispose();
    this.sunTex.dispose();
    this.windowTex.dispose();
    this.ringTex.dispose();
    this.glowTex.dispose();
    this.galaxyDiscTex.dispose();
  }
}
