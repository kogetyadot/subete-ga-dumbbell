import * as THREE from 'three';
import { WEIGHT_BY_ID } from '../data/catalog';
import type {
  BodyVisualProfile,
  CloneSlotState,
  ExerciseId,
  PhysicsLiftState,
  WeightSpec,
} from '../types/game';
import {
  createMuscleAuraFallbackTexture,
  createRadialAlphaMaskTexture,
  disposeObject3D,
  loadOptionalTexture,
} from './renderUtils';

export interface GripAnchor {
  center: THREE.Vector3;
  leftHand: THREE.Vector3;
  rightHand: THREE.Vector3;
  quaternion: THREE.Quaternion;
  handSpan: number;
}

interface ArmLimb {
  shoulder: THREE.Group;
  bicepMesh: THREE.Mesh;
  deltoidMesh: THREE.Mesh;
  elbow: THREE.Group;
  forearmMesh: THREE.Mesh;
  wristband: THREE.Mesh;
  handAnchor: THREE.Object3D;
  fistMesh: THREE.Mesh;
}

interface LegLimb {
  hip: THREE.Group;
  thighMesh: THREE.Mesh;
  knee: THREE.Group;
  calfMesh: THREE.Mesh;
  ankle: THREE.Group;
  shoeGroup: THREE.Group;
}

interface CloneUnit {
  root: THREE.Group;
  torsoPivot: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftForearm: THREE.Group;
  rightForearm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  weightMount: THREE.Group;
  weightMesh: THREE.Object3D | null;
  assignedWeightId: string | null;
  material: THREE.MeshStandardMaterial;
  ring: THREE.Mesh;
}

const EVOLUTION_PALETTES = [
  // 0: Everyday casual tee & shorts
  {
    skin: 0xffc6a0,
    top: 0xff6b35,
    shorts: 0x2b3a55,
    band: 0xef4444,
    shoes: 0xf8fafc,
    veinColor: 0x000000,
    veinEmissive: 0.0,
    halo: false,
    aurora: false,
  },
  // 1: Gym tank top & wristbands
  {
    skin: 0xfbb88c,
    top: 0x1d4ed8,
    shorts: 0x1e293b,
    band: 0xffbe0b,
    shoes: 0xff595e,
    veinColor: 0xff9f1c,
    veinEmissive: 0.15,
    halo: false,
    aurora: false,
  },
  // 2: Shredded street strongman + champion belt
  {
    skin: 0xf3a374,
    top: 0x111827,
    shorts: 0x991b1b,
    band: 0x00f5d4,
    shoes: 0xfbbf24,
    veinColor: 0xff7b29,
    veinEmissive: 0.35,
    halo: false,
    aurora: false,
  },
  // 3: Kaiju titan with glowing veins
  {
    skin: 0xe6845c,
    top: 0x2e1065,
    shorts: 0x0f172a,
    band: 0x38bdf8,
    shoes: 0x00f5d4,
    veinColor: 0xff5500,
    veinEmissive: 1.4,
    halo: false,
    aurora: false,
  },
  // 4: Planetary colossus with aurora aura
  {
    skin: 0x67e8f9,
    top: 0x0f172a,
    shorts: 0x1e1b4b,
    band: 0xfde047,
    shoes: 0x38bdf8,
    veinColor: 0x00f5d4,
    veinEmissive: 1.9,
    halo: true,
    aurora: true,
  },
  // 5: Cosmic muscle deity with starlight halo & nebula sheen
  {
    skin: 0xc084fc,
    top: 0x31105f,
    shorts: 0x170d33,
    band: 0xffd166,
    shoes: 0xfef08a,
    veinColor: 0xfde047,
    veinEmissive: 2.6,
    halo: true,
    aurora: true,
  },
] as const;

export class CharacterRig {
  public readonly group = new THREE.Group();
  public readonly clonesGroup = new THREE.Group();

  private readonly heroRoot = new THREE.Group();
  private readonly pelvis = new THREE.Group();
  private readonly torso = new THREE.Group();
  private readonly headGroup = new THREE.Group();

  private readonly leftArm: ArmLimb;
  private readonly rightArm: ArmLimb;
  private readonly leftLeg: LegLimb;
  private readonly rightLeg: LegLimb;

  // Sculpted torso muscle meshes
  private readonly chestL: THREE.Mesh;
  private readonly chestR: THREE.Mesh;
  private readonly latsMesh: THREE.Mesh;
  private readonly trapsMesh: THREE.Mesh;
  private readonly absCluster: THREE.Group;
  private readonly abBlocks: THREE.Mesh[] = [];
  private readonly waistMesh: THREE.Mesh;
  private readonly shirtTorsoMesh: THREE.Mesh;
  private readonly sleeveL: THREE.Mesh;
  private readonly sleeveR: THREE.Mesh;

  // Accessories & evolution props
  private readonly beltGroup = new THREE.Group();
  private readonly beltBuckle: THREE.Mesh;
  private readonly headbandTailL: THREE.Mesh;
  private readonly headbandTailR: THREE.Mesh;
  private readonly browL: THREE.Mesh;
  private readonly browR: THREE.Mesh;
  private readonly mouthMesh: THREE.Mesh;
  private readonly veinLines: THREE.Mesh[] = [];
  private readonly haloGroup = new THREE.Group();
  private readonly haloStars: THREE.Mesh[] = [];
  private readonly auraSprite: THREE.Sprite;
  private readonly auroraRing: THREE.Mesh;

  // Materials
  private readonly skinMat: THREE.MeshStandardMaterial;
  private readonly topMat: THREE.MeshStandardMaterial;
  private readonly shortsMat: THREE.MeshStandardMaterial;
  private readonly bandMat: THREE.MeshStandardMaterial;
  private readonly shoeMat: THREE.MeshStandardMaterial;
  private readonly veinMat: THREE.MeshStandardMaterial;
  private readonly beltMat: THREE.MeshStandardMaterial;
  private readonly hairMat: THREE.MeshStandardMaterial;
  private readonly auraSpriteMat: THREE.SpriteMaterial;
  private readonly auraAlphaMask: THREE.CanvasTexture;
  private readonly auraFallbackTex: THREE.CanvasTexture;
  private readonly auroraMat: THREE.MeshStandardMaterial;

  // Clones
  private readonly clones: CloneUnit[] = [];

  // Reusable scratch objects to avoid GC
  private readonly tmpLeft = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpCenter = new THREE.Vector3();
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpUpAxis = new THREE.Vector3();
  private readonly tmpFwdAxis = new THREE.Vector3();
  private readonly tmpZAxis = new THREE.Vector3(0, 0, 1);
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpTiltQuat = new THREE.Quaternion();

  private animTime = 0;
  private lastStage = -1;
  private lastGolden = false;
  private smoothHeight = 0;
  private smoothTilt = 0;
  private overheadCarryBlend = 0;

  constructor() {
    this.group.name = 'hero_rig_root';
    this.clonesGroup.name = 'shadow_clones_group';

    this.skinMat = new THREE.MeshStandardMaterial({
      color: 0xffc6a0,
      roughness: 0.45,
      metalness: 0.05,
    });
    this.topMat = new THREE.MeshStandardMaterial({
      color: 0xff6b35,
      roughness: 0.55,
      metalness: 0.08,
    });
    this.shortsMat = new THREE.MeshStandardMaterial({
      color: 0x2b3a55,
      roughness: 0.62,
      metalness: 0.08,
    });
    this.bandMat = new THREE.MeshStandardMaterial({
      color: 0xef4444,
      roughness: 0.4,
      metalness: 0.1,
    });
    this.shoeMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.45,
      metalness: 0.12,
    });
    this.veinMat = new THREE.MeshStandardMaterial({
      color: 0xff6b35,
      emissive: 0xff5500,
      emissiveIntensity: 0,
      roughness: 0.3,
      metalness: 0.2,
    });
    this.beltMat = new THREE.MeshStandardMaterial({
      color: 0xffbe0b,
      emissive: 0x553300,
      emissiveIntensity: 0.25,
      roughness: 0.22,
      metalness: 0.85,
    });
    this.hairMat = new THREE.MeshStandardMaterial({
      color: 0x1a1d26,
      roughness: 0.72,
      metalness: 0.05,
    });

    this.auraFallbackTex = createMuscleAuraFallbackTexture();
    this.auraAlphaMask = createRadialAlphaMaskTexture();
    this.auraSpriteMat = new THREE.SpriteMaterial({
      map: this.auraFallbackTex,
      alphaMap: this.auraAlphaMask,
      color: 0xffcc4d,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    loadOptionalTexture('./assets/images/muscle_aura_tex.png', (tex) => {
      this.auraSpriteMat.map = tex;
      this.auraSpriteMat.alphaMap = this.auraAlphaMask;
      this.auraSpriteMat.needsUpdate = true;
    });

    this.auraSprite = new THREE.Sprite(this.auraSpriteMat);
    this.auraSprite.position.set(0, 1.15, -0.15);
    this.auraSprite.scale.set(2.8, 2.8, 1);
    this.heroRoot.add(this.auraSprite);

    this.auroraMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x00f5d4,
      emissiveIntensity: 1.4,
      roughness: 0.2,
      metalness: 0.5,
      transparent: true,
      opacity: 0.65,
    });
    this.auroraRing = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.045, 10, 36), this.auroraMat);
    this.auroraRing.rotation.x = Math.PI / 2;
    this.auroraRing.position.y = 0.06;
    this.auroraRing.visible = false;
    this.heroRoot.add(this.auroraRing);

    // Pelvis (root of body posture, around y=0.92 in neutral standing)
    this.pelvis.position.set(0, 0.92, 0);
    this.heroRoot.add(this.pelvis);

    const pelvisMesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.19, 0.16, 6, 14),
      this.shortsMat
    );
    pelvisMesh.rotation.z = Math.PI / 2;
    pelvisMesh.position.y = -0.02;
    pelvisMesh.castShadow = true;
    this.pelvis.add(pelvisMesh);

    // Champion Belt (evolves visible at stage >= 2)
    const beltBand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.245, 0.245, 0.11, 18),
      this.shortsMat
    );
    beltBand.position.y = 0.05;
    this.beltGroup.add(beltBand);

    this.beltBuckle = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.14, 0.08), this.beltMat);
    this.beltBuckle.position.set(0, 0.05, 0.23);
    this.beltBuckle.castShadow = true;
    this.beltGroup.add(this.beltBuckle);
    this.beltGroup.visible = false;
    this.pelvis.add(this.beltGroup);

    // Torso pivot sits slightly above pelvis
    this.torso.position.set(0, 0.08, 0);
    this.pelvis.add(this.torso);

    // Core waist & shirt shell
    this.waistMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.19, 0.34, 14), this.skinMat);
    this.waistMesh.position.y = 0.15;
    this.waistMesh.castShadow = true;
    this.torso.add(this.waistMesh);

    this.shirtTorsoMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.29, 0.22, 0.56, 16),
      this.topMat
    );
    this.shirtTorsoMesh.position.y = 0.32;
    this.shirtTorsoMesh.castShadow = true;
    this.torso.add(this.shirtTorsoMesh);

    // Lats / V-taper back
    this.latsMesh = new THREE.Mesh(new THREE.SphereGeometry(0.28, 16, 12), this.topMat);
    this.latsMesh.scale.set(1.22, 0.95, 0.72);
    this.latsMesh.position.set(0, 0.44, -0.05);
    this.latsMesh.castShadow = true;
    this.torso.add(this.latsMesh);

    // Traps
    this.trapsMesh = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.26, 14), this.skinMat);
    this.trapsMesh.position.set(0, 0.62, -0.02);
    this.trapsMesh.scale.set(1.25, 0.8, 0.8);
    this.trapsMesh.castShadow = true;
    this.torso.add(this.trapsMesh);

    // Sculpted Left & Right Pectorals (embedded naturally at Stage 0, swelling with chestBulk)
    const pecGeo = new THREE.SphereGeometry(0.145, 14, 12);
    this.chestL = new THREE.Mesh(pecGeo, this.topMat);
    this.chestL.scale.set(1.02, 0.74, 0.56);
    this.chestL.position.set(-0.115, 0.46, 0.11);
    this.chestL.castShadow = true;
    this.torso.add(this.chestL);

    this.chestR = new THREE.Mesh(pecGeo, this.topMat);
    this.chestR.scale.set(1.02, 0.74, 0.56);
    this.chestR.position.set(0.115, 0.46, 0.11);
    this.chestR.castShadow = true;
    this.torso.add(this.chestR);

    // Six-pack abs cluster
    this.absCluster = new THREE.Group();
    this.absCluster.position.set(0, 0.22, 0.17);
    const abGeo = new THREE.SphereGeometry(0.055, 10, 8);
    for (let row = 0; row < 3; row++) {
      for (let side of [-1, 1]) {
        const ab = new THREE.Mesh(abGeo, this.skinMat);
        ab.scale.set(1.05, 0.78, 0.65);
        ab.position.set(side * 0.058, (1 - row) * 0.088, 0);
        this.absCluster.add(ab);
        this.abBlocks.push(ab);
      }
    }
    this.torso.add(this.absCluster);

    // Glowing muscle veins (visible in evolution stages 3..5)
    for (let i = 0; i < 6; i++) {
      const vein = new THREE.Mesh(new THREE.CapsuleGeometry(0.012, 0.18, 4, 6), this.veinMat);
      vein.visible = false;
      this.veinLines.push(vein);
    }
    this.veinLines[0].position.set(-0.12, 0.48, 0.26);
    this.veinLines[0].rotation.z = 0.45;
    this.veinLines[1].position.set(0.12, 0.48, 0.26);
    this.veinLines[1].rotation.z = -0.45;
    this.veinLines[2].position.set(-0.08, 0.24, 0.22);
    this.veinLines[2].rotation.z = 0.15;
    this.veinLines[3].position.set(0.08, 0.24, 0.22);
    this.veinLines[3].rotation.z = -0.15;
    this.torso.add(this.veinLines[0], this.veinLines[1], this.veinLines[2], this.veinLines[3]);

    // Head + Neck + Expressive Face + Headband
    this.headGroup.position.set(0, 0.66, 0.02);
    this.torso.add(this.headGroup);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.105, 0.14, 12), this.skinMat);
    neck.position.y = 0.04;
    this.headGroup.add(neck);

    const headSphere = new THREE.Mesh(new THREE.SphereGeometry(0.205, 18, 16), this.skinMat);
    headSphere.scale.set(0.95, 1.05, 0.96);
    headSphere.position.y = 0.22;
    headSphere.castShadow = true;
    this.headGroup.add(headSphere);

    // Stylized spiky hair crown
    const hairBase = new THREE.Mesh(
      new THREE.SphereGeometry(0.212, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
      this.hairMat
    );
    hairBase.position.set(0, 0.245, -0.02);
    hairBase.rotation.x = -0.22;
    this.headGroup.add(hairBase);

    const spikeOffsets: [number, number, number, number][] = [
      [0, 0.46, 0.04, 0.2],
      [-0.09, 0.43, 0.02, 0.42],
      [0.09, 0.43, 0.02, -0.42],
      [0, 0.41, -0.09, -0.35],
    ];
    for (const [sx, sy, sz, rz] of spikeOffsets) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.17, 7), this.hairMat);
      spike.position.set(sx, sy, sz);
      spike.rotation.z = rz;
      this.headGroup.add(spike);
    }

    // Sweatband + fluttering tails
    const headband = new THREE.Mesh(
      new THREE.TorusGeometry(0.202, 0.032, 8, 22),
      this.bandMat
    );
    headband.rotation.x = Math.PI / 2 - 0.12;
    headband.position.set(0, 0.305, 0);
    this.headGroup.add(headband);

    const tailGeo = new THREE.BoxGeometry(0.045, 0.22, 0.018);
    tailGeo.translate(0, -0.1, 0);
    this.headbandTailL = new THREE.Mesh(tailGeo, this.bandMat);
    this.headbandTailL.position.set(-0.06, 0.29, -0.2);
    this.headbandTailL.rotation.set(0.45, 0, -0.3);
    this.headGroup.add(this.headbandTailL);

    this.headbandTailR = new THREE.Mesh(tailGeo, this.bandMat);
    this.headbandTailR.position.set(0.06, 0.29, -0.2);
    this.headbandTailR.rotation.set(0.45, 0, 0.3);
    this.headGroup.add(this.headbandTailR);

    // Eyes + Expressive Brows + Mouth
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.2 });
    const scleraMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 });
    for (const side of [-1, 1]) {
      const eyeWhite = new THREE.Mesh(new THREE.SphereGeometry(0.036, 10, 8), scleraMat);
      eyeWhite.scale.set(1.1, 0.9, 0.5);
      eyeWhite.position.set(side * 0.074, 0.23, 0.18);
      this.headGroup.add(eyeWhite);

      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 8), eyeMat);
      pupil.position.set(side * 0.074, 0.23, 0.195);
      this.headGroup.add(pupil);
    }

    const browGeo = new THREE.BoxGeometry(0.078, 0.022, 0.024);
    this.browL = new THREE.Mesh(browGeo, this.hairMat);
    this.browL.position.set(-0.076, 0.278, 0.19);
    this.headGroup.add(this.browL);

    this.browR = new THREE.Mesh(browGeo, this.hairMat);
    this.browR.position.set(0.076, 0.278, 0.19);
    this.headGroup.add(this.browR);

    this.mouthMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.088, 0.028, 0.02),
      new THREE.MeshStandardMaterial({ color: 0x7f1d1d, roughness: 0.5 })
    );
    this.mouthMesh.position.set(0, 0.145, 0.188);
    this.headGroup.add(this.mouthMesh);

    // Cosmic Starlight Halo (Stage >= 4)
    const haloRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.72, 0.028, 8, 32),
      new THREE.MeshStandardMaterial({
        color: 0xffd166,
        emissive: 0xffaa00,
        emissiveIntensity: 1.5,
        roughness: 0.2,
      })
    );
    this.haloGroup.add(haloRing);
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const star = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.065, 0),
        new THREE.MeshStandardMaterial({
          color: i % 2 === 0 ? 0xfef08a : 0x38bdf8,
          emissive: i % 2 === 0 ? 0xffd166 : 0x00f5d4,
          emissiveIntensity: 1.8,
        })
      );
      star.position.set(Math.cos(ang) * 0.72, Math.sin(ang) * 0.72, 0);
      this.haloGroup.add(star);
      this.haloStars.push(star);
    }
    this.haloGroup.position.set(0, 0.55, -0.28);
    this.haloGroup.visible = false;
    this.torso.add(this.haloGroup);

    // Sleeves (hidden when tank/shirtless stages >= 1)
    const sleeveGeo = new THREE.CylinderGeometry(0.115, 0.105, 0.16, 12);
    this.sleeveL = new THREE.Mesh(sleeveGeo, this.topMat);
    this.sleeveR = new THREE.Mesh(sleeveGeo, this.topMat);

    // Build Articulated Arms
    this.leftArm = this.buildArm(-1, this.sleeveL);
    this.rightArm = this.buildArm(1, this.sleeveR);
    this.torso.add(this.leftArm.shoulder, this.rightArm.shoulder);

    // Attach forearm veins on stage 3+
    this.veinLines[4].position.set(0, -0.15, 0.08);
    this.veinLines[5].position.set(0, -0.15, 0.08);
    this.leftArm.shoulder.add(this.veinLines[4]);
    this.rightArm.shoulder.add(this.veinLines[5]);

    // Build Articulated Legs
    this.leftLeg = this.buildLeg(-1);
    this.rightLeg = this.buildLeg(1);
    this.pelvis.add(this.leftLeg.hip, this.rightLeg.hip);

    this.group.add(this.heroRoot);

    // Build 4 Shadow Clones in a rear arc
    for (let i = 0; i < 4; i++) {
      const clone = this.buildCloneUnit(i);
      this.clones.push(clone);
      this.clonesGroup.add(clone.root);
    }

    this.applyEvolutionStage(0, false);
  }

  private buildArm(side: -1 | 1, sleeveMesh: THREE.Mesh): ArmLimb {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.34, 0.54, 0);

    const deltoidMesh = new THREE.Mesh(new THREE.SphereGeometry(0.125, 14, 12), this.skinMat);
    deltoidMesh.scale.set(1.05, 1.0, 1.0);
    deltoidMesh.castShadow = true;
    shoulder.add(deltoidMesh);

    sleeveMesh.position.set(0, -0.07, 0);
    sleeveMesh.castShadow = true;
    shoulder.add(sleeveMesh);

    const bicepMesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.086, 0.18, 6, 12),
      this.skinMat
    );
    bicepMesh.position.set(0, -0.17, 0);
    bicepMesh.castShadow = true;
    shoulder.add(bicepMesh);

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.33, 0);
    shoulder.add(elbow);

    const forearmMesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.072, 0.18, 6, 12),
      this.skinMat
    );
    forearmMesh.position.set(0, -0.15, 0);
    forearmMesh.castShadow = true;
    elbow.add(forearmMesh);

    const wristband = new THREE.Mesh(
      new THREE.CylinderGeometry(0.084, 0.084, 0.065, 12),
      this.bandMat
    );
    wristband.position.set(0, -0.25, 0);
    elbow.add(wristband);

    const fistMesh = new THREE.Mesh(new THREE.SphereGeometry(0.076, 12, 10), this.skinMat);
    fistMesh.scale.set(1.0, 0.9, 1.1);
    fistMesh.position.set(0, -0.31, 0.02);
    fistMesh.castShadow = true;
    elbow.add(fistMesh);

    const handAnchor = new THREE.Object3D();
    handAnchor.position.set(0, -0.32, 0.04);
    elbow.add(handAnchor);

    return {
      shoulder,
      bicepMesh,
      deltoidMesh,
      elbow,
      forearmMesh,
      wristband,
      handAnchor,
      fistMesh,
    };
  }

  private buildLeg(side: -1 | 1): LegLimb {
    const hip = new THREE.Group();
    hip.position.set(side * 0.155, -0.06, 0);

    const thighMesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.112, 0.25, 6, 12),
      this.shortsMat
    );
    thighMesh.position.set(0, -0.21, 0);
    thighMesh.castShadow = true;
    hip.add(thighMesh);

    const knee = new THREE.Group();
    knee.position.set(0, -0.43, 0);
    hip.add(knee);

    const calfMesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.084, 0.25, 6, 12),
      this.skinMat
    );
    calfMesh.position.set(0, -0.2, 0);
    calfMesh.castShadow = true;
    knee.add(calfMesh);

    const ankle = new THREE.Group();
    ankle.position.set(0, -0.4, 0);
    knee.add(ankle);

    const shoeGroup = new THREE.Group();
    const shoeBody = new THREE.Mesh(new THREE.BoxGeometry(0.155, 0.095, 0.27), this.shoeMat);
    shoeBody.position.set(0, -0.03, 0.055);
    shoeBody.castShadow = true;
    shoeGroup.add(shoeBody);

    const shoeSole = new THREE.Mesh(
      new THREE.BoxGeometry(0.168, 0.032, 0.285),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.8 })
    );
    shoeSole.position.set(0, -0.072, 0.055);
    shoeGroup.add(shoeSole);

    const shoeStripe = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.025, 0.12), this.bandMat);
    shoeStripe.position.set(0, -0.025, 0.05);
    shoeGroup.add(shoeStripe);

    ankle.add(shoeGroup);

    return { hip, thighMesh, knee, calfMesh, ankle, shoeGroup };
  }

  private buildCloneUnit(index: number): CloneUnit {
    const root = new THREE.Group();
    const angle = -Math.PI * 0.72 + (index / 3) * (Math.PI * 0.44) + Math.PI;
    const radius = 2.45;
    root.position.set(Math.sin(angle) * radius, 0, Math.cos(angle) * radius - 0.5);
    root.rotation.y = Math.atan2(-root.position.x, -root.position.z) * 0.35;
    root.scale.setScalar(0.68);
    root.visible = false;

    const isGold = index >= 2;
    const material = new THREE.MeshStandardMaterial({
      color: isGold ? 0xffd166 : 0x38bdf8,
      emissive: isGold ? 0xff9f1c : 0x00f5d4,
      emissiveIntensity: 0.75,
      roughness: 0.25,
      metalness: 0.35,
      transparent: true,
      opacity: 0.56,
    });

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.56, 0.76, 28),
      new THREE.MeshBasicMaterial({
        color: isGold ? 0xffd166 : 0x00f5d4,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.78,
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.025;
    root.add(ring);

    const floorDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.56, 24),
      new THREE.MeshBasicMaterial({
        color: isGold ? 0xffaa00 : 0x38bdf8,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.22,
      })
    );
    floorDisc.rotation.x = -Math.PI / 2;
    floorDisc.position.y = 0.018;
    root.add(floorDisc);

    const torsoPivot = new THREE.Group();
    torsoPivot.position.set(0, 0.9, 0);
    root.add(torsoPivot);

    const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.32, 6, 10), material);
    chest.position.y = 0.28;
    torsoPivot.add(chest);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), material);
    head.position.y = 0.72;
    torsoPivot.add(head);

    const makeCloneArm = (side: -1 | 1) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.3, 0.48, 0);
      const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.22, 4, 8), material);
      upper.position.y = -0.15;
      shoulder.add(upper);

      const forearm = new THREE.Group();
      forearm.position.y = -0.3;
      const lower = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.22, 4, 8), material);
      lower.position.y = -0.15;
      forearm.add(lower);
      shoulder.add(forearm);
      torsoPivot.add(shoulder);
      return { shoulder, forearm };
    };

    const armL = makeCloneArm(-1);
    const armR = makeCloneArm(1);

    const makeCloneLeg = (side: -1 | 1) => {
      const leg = new THREE.Group();
      leg.position.set(side * 0.14, 0.9, 0);
      const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.65, 4, 8), material);
      mesh.position.y = -0.42;
      leg.add(mesh);
      root.add(leg);
      return leg;
    };

    const leftLeg = makeCloneLeg(-1);
    const rightLeg = makeCloneLeg(1);

    const weightMount = new THREE.Group();
    weightMount.position.set(0, 1.35, 0.38);
    root.add(weightMount);

    return {
      root,
      torsoPivot,
      leftArm: armL.shoulder,
      rightArm: armR.shoulder,
      leftForearm: armL.forearm,
      rightForearm: armR.forearm,
      leftLeg,
      rightLeg,
      weightMount,
      weightMesh: null,
      assignedWeightId: null,
      material,
      ring,
    };
  }

  private buildMiniCloneWeight(spec: WeightSpec, material: THREE.Material): THREE.Object3D {
    const g = new THREE.Group();
    const s = Math.min(0.6, Math.max(0.35, spec.visualScale * 0.42));

    if (spec.areaId >= 4) {
      const sphere = new THREE.Mesh(new THREE.SphereGeometry(s * 0.72, 12, 10), material);
      g.add(sphere);
      if (spec.id === 'saturn_ringed' || spec.id === 'spiral_galaxy') {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(s * 1.1, 0.04, 6, 18), material);
        ring.rotation.x = Math.PI * 0.42;
        g.add(ring);
      }
    } else if (spec.id.includes('barbell') || spec.id.includes('bridge') || spec.id.includes('train') || spec.id.includes('shinkansen')) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, s * 2.4, 8), material);
      bar.rotation.z = Math.PI / 2;
      g.add(bar);
      for (const side of [-1, 1]) {
        const plate = new THREE.Mesh(new THREE.CylinderGeometry(s * 0.45, s * 0.45, 0.14, 12), material);
        plate.rotation.z = Math.PI / 2;
        plate.position.x = side * s * 0.95;
        g.add(plate);
      }
    } else {
      const box = new THREE.Mesh(new THREE.BoxGeometry(s * 1.4, s * 0.95, s * 0.9), material);
      g.add(box);
    }

    return g;
  }

  public update(
    dt: number,
    exercise: ExerciseId,
    physics: PhysicsLiftState,
    body: BodyVisualProfile,
    clones: CloneSlotState[],
    forceOverheadHands = false
  ): void {
    this.animTime += dt;

    // 1. Evolution Tier & Golden Prestige Skin
    if (body.evolutionStage !== this.lastStage || body.goldenAura !== this.lastGolden) {
      this.applyEvolutionStage(body.evolutionStage, body.goldenAura);
    }

    // 2. Stage Scale Growth (smoothly grows within area)
    const stageScale = Math.max(0.75, Math.min(2.35, body.stageHeightFactor));
    this.heroRoot.scale.setScalar(stageScale);

    // 3. Hypertrophy Morphing from BodyVisualProfile
    this.applyHypertrophyMorph(body, physics);

    // 4. Smooth Physics-Driven Exercise Pose & Overhead Atlas Carry Blend
    const lerpRate = 1 - Math.exp(-18 * Math.min(dt, 0.05));
    this.smoothHeight += (physics.height - this.smoothHeight) * lerpRate;
    this.smoothTilt += (physics.tiltAngle - this.smoothTilt) * lerpRate;
    const targetCarry = forceOverheadHands && exercise !== 'deadlift' ? 1 : 0;
    this.overheadCarryBlend += (targetCarry - this.overheadCarryBlend) * (1 - Math.exp(-12 * Math.min(dt, 0.05)));

    this.applyExercisePose(exercise, this.smoothHeight, this.smoothTilt, physics, body);

    // 5. Facial Effort, Headband Flutter, Aura & Halo Animation
    this.updateFaceAndAura(physics, body, dt);

    // 6. Shadow Clones
    this.updateClones(clones, stageScale);
  }

  private applyEvolutionStage(stage: number, goldenAura: boolean): void {
    this.lastStage = stage;
    this.lastGolden = goldenAura;

    const clamped = Math.max(0, Math.min(5, Math.round(stage)));
    const pal = EVOLUTION_PALETTES[clamped];

    if (goldenAura) {
      this.skinMat.color.setHex(0xffd66b);
      this.skinMat.emissive.setHex(0x664000);
      this.skinMat.emissiveIntensity = 0.25;
      this.skinMat.metalness = 0.42;
      this.skinMat.roughness = 0.26;
    } else {
      this.skinMat.color.setHex(pal.skin);
      this.skinMat.emissive.setHex(clamped >= 4 ? pal.veinColor : 0x000000);
      this.skinMat.emissiveIntensity = clamped === 5 ? 0.22 : clamped === 4 ? 0.14 : 0;
      this.skinMat.metalness = clamped >= 4 ? 0.25 : 0.05;
      this.skinMat.roughness = clamped >= 4 ? 0.3 : 0.45;
    }

    this.topMat.color.setHex(pal.top);
    this.shortsMat.color.setHex(pal.shorts);
    this.bandMat.color.setHex(pal.band);
    this.shoeMat.color.setHex(pal.shoes);

    this.veinMat.color.setHex(goldenAura ? 0xfff3b0 : pal.veinColor);
    this.veinMat.emissive.setHex(goldenAura ? 0xffaa00 : pal.veinColor);
    this.veinMat.emissiveIntensity = goldenAura ? Math.max(1.1, pal.veinEmissive) : pal.veinEmissive;

    // Sleeves visible only on Stage 0 (casual tee)
    const showSleeves = clamped === 0;
    this.sleeveL.visible = showSleeves;
    this.sleeveR.visible = showSleeves;

    // Shirt vs Bare Shredded Chest (absCluster only shown on bare torso stages >= 2 to prevent Z-fighting)
    this.absCluster.visible = clamped >= 2;
    if (clamped >= 2) {
      // Bare chest/abs showcase for strongman -> cosmic deity
      this.shirtTorsoMesh.visible = false;
      this.chestL.material = this.skinMat;
      this.chestR.material = this.skinMat;
      this.latsMesh.material = this.skinMat;
    } else if (clamped === 1) {
      // Tank top straps look: narrow shirt, bare upper shoulders/pecs rim
      this.shirtTorsoMesh.visible = true;
      this.chestL.material = this.topMat;
      this.chestR.material = this.topMat;
      this.latsMesh.material = this.topMat;
    } else {
      this.shirtTorsoMesh.visible = true;
      this.chestL.material = this.topMat;
      this.chestR.material = this.topMat;
      this.latsMesh.material = this.topMat;
    }

    // Champion belt at Stage >= 2
    this.beltGroup.visible = clamped >= 2;
    // Veins at Stage >= 3
    const showVeins = clamped >= 3 || goldenAura;
    for (const v of this.veinLines) {
      v.visible = showVeins;
    }
    // Halo & Aurora at Stage >= 4
    this.haloGroup.visible = pal.halo;
    this.auroraRing.visible = pal.aurora || goldenAura;
  }

  private applyHypertrophyMorph(body: BodyVisualProfile, physics: PhysicsLiftState): void {
    // Allow progressive superhuman bulking smoothly compressed via log/pow curve
    const morphCurve = (v: number) => {
      const clamped = Math.max(0, v);
      if (clamped <= 1) return clamped * 0.72;
      return 0.72 + Math.min(1.1, Math.log10(clamped) * 0.45);
    };

    const armB = morphCurve(body.armsBulk);
    const chestB = morphCurve(body.chestBulk);
    const coreB = morphCurve(body.coreBulk);
    const legB = morphCurve(body.legsBulk);

    // Pump swell during high pump/fever
    const pumpSwell = 1 + physics.pumpGauge * 0.08 + (physics.feverTimer > 0 ? 0.08 : 0);

    // Arms: deltoid + bicep + forearm
    const armWidth = (1 + armB * 0.55) * pumpSwell;
    for (const arm of [this.leftArm, this.rightArm]) {
      arm.deltoidMesh.scale.set(1 + armB * 0.58, 1 + armB * 0.42, 1 + armB * 0.52);
      arm.bicepMesh.scale.set(armWidth, 1, armWidth * 1.05);
      arm.forearmMesh.scale.set(1 + armB * 0.36, 1, 1 + armB * 0.36);
      arm.fistMesh.scale.setScalar(1 + armB * 0.22);
    }

    // Chest + Lats + Traps (Stage 0 stays embedded smoothly in tee; swells dramatically with chestBulk & stages)
    const chestScale = (1 + chestB * 0.62) * pumpSwell;
    const stageChestReveal = body.evolutionStage === 0 ? 0.56 : 0.74;
    this.chestL.scale.set(
      chestScale * (body.evolutionStage === 0 ? 0.98 : 1.05),
      0.72 + chestB * 0.34,
      stageChestReveal + chestB * 0.64
    );
    this.chestR.scale.set(
      chestScale * (body.evolutionStage === 0 ? 0.98 : 1.05),
      0.72 + chestB * 0.34,
      stageChestReveal + chestB * 0.64
    );
    this.chestL.position.x = -(0.112 + chestB * 0.042);
    this.chestR.position.x = 0.112 + chestB * 0.042;

    this.latsMesh.scale.set(1.18 + chestB * 0.45, 0.95 + coreB * 0.15, 0.72 + chestB * 0.28);
    this.trapsMesh.scale.set(1.2 + (chestB + coreB) * 0.3, 0.78 + coreB * 0.28, 0.82 + chestB * 0.2);

    // Widen shoulders with chest & arm mass
    const shoulderHalfSpan = 0.34 + chestB * 0.11 + armB * 0.04;
    this.leftArm.shoulder.position.x = -shoulderHalfSpan;
    this.rightArm.shoulder.position.x = shoulderHalfSpan;

    // Core & Abs + proportional shirtTorsoMesh sizing so Stage 0/1 shirts never Z-fight with skin
    const coreW = 1 + coreB * 0.38;
    const stage = Math.max(0, Math.min(5, Math.round(body.evolutionStage)));
    if (stage < 2) {
      this.waistMesh.scale.set(coreW * 0.9, 1, 0.85 + coreB * 0.26);
      if (stage === 1) {
        this.shirtTorsoMesh.scale.set(0.92 * coreW, 0.94, 1.02 + coreB * 0.36);
      } else {
        this.shirtTorsoMesh.scale.set(1.0 * coreW, 1.0, 1.02 + coreB * 0.34);
      }
    } else {
      this.waistMesh.scale.set(coreW, 1, 0.92 + coreB * 0.32);
    }
    this.absCluster.position.z = 0.165 + coreB * 0.065;
    for (const ab of this.abBlocks) {
      ab.scale.set(1 + coreB * 0.32, 0.8 + coreB * 0.2, 0.65 + coreB * 0.45);
    }

    // Legs: quads & calves
    const thighW = (1 + legB * 0.58) * pumpSwell;
    const calfW = 1 + legB * 0.44;
    for (const leg of [this.leftLeg, this.rightLeg]) {
      leg.thighMesh.scale.set(thighW, 1, thighW * 1.06);
      leg.calfMesh.scale.set(calfW, 1, calfW * 1.08);
    }
    const hipHalf = 0.155 + legB * 0.045;
    this.leftLeg.hip.position.x = -hipHalf;
    this.rightLeg.hip.position.x = hipHalf;
  }

  private applyExercisePose(
    exercise: ExerciseId,
    h: number,
    tilt: number,
    physics: PhysicsLiftState,
    body: BodyVisualProfile
  ): void {
    const ch = Math.max(0, Math.min(1.22, h));
    const tremorMag = physics.tremor * 0.042;
    const tremorX = Math.sin(this.animTime * 46) * tremorMag;
    const tremorZ = Math.cos(this.animTime * 39) * tremorMag;

    // Featherweight jaunty bounce when weight is light
    const featherBounce = physics.featherweightMode
      ? Math.sin(this.animTime * 8.5) * 0.03 * (0.4 + ch)
      : 0;

    // Drop/crash recoil crouch
    const dropRecoil = physics.isDropping ? Math.min(1, physics.dropTimer * 1.4) : 0;

    let pelvisY = 0.92 + featherBounce - dropRecoil * 0.22;
    let torsoPitch = 0;
    let leftHipPitch = 0;
    let rightHipPitch = 0;
    let leftKneePitch = 0;
    let rightKneePitch = 0;

    let shoulderPitchL = 0;
    let shoulderPitchR = 0;
    let shoulderRollL = 0;
    let shoulderRollR = 0;
    let elbowPitchL = 0;
    let elbowPitchR = 0;

    if (exercise === 'curl') {
      // Standing strong bicep curl: chest proud, elbows pinned then flexing smoothly overhead-ish at peak
      const kneeBend = 0.14 - ch * 0.08 + dropRecoil * 0.45;
      pelvisY -= Math.sin(kneeBend) * 0.18;
      leftHipPitch = -kneeBend * 0.8;
      rightHipPitch = -kneeBend * 0.8;
      leftKneePitch = kneeBend * 1.6;
      rightKneePitch = kneeBend * 1.6;

      torsoPitch = 0.08 - ch * 0.12 + dropRecoil * 0.28;
      shoulderPitchL = -0.15 - ch * 0.55;
      shoulderPitchR = -0.15 - ch * 0.55;
      shoulderRollL = 0.16;
      shoulderRollR = -0.16;
      elbowPitchL = -0.28 - ch * 1.45;
      elbowPitchR = -0.28 - ch * 1.45;
    } else if (exercise === 'press') {
      // Overhead press: rack at shoulders (h=0) -> full extension skyward (h=1+)
      const dip = ch < 0.22 ? (0.22 - ch) * 0.45 : 0;
      const kneeBend = 0.12 + dip * 0.7 + dropRecoil * 0.4;
      pelvisY -= Math.sin(kneeBend) * 0.2;
      leftHipPitch = -kneeBend * 0.75;
      rightHipPitch = -kneeBend * 0.75;
      leftKneePitch = kneeBend * 1.5;
      rightKneePitch = kneeBend * 1.5;

      torsoPitch = 0.05 - ch * 0.09 + dropRecoil * 0.24;
      const pressArmPitch = -1.15 - ch * 1.88;
      shoulderPitchL = pressArmPitch;
      shoulderPitchR = pressArmPitch;
      shoulderRollL = 0.22 - ch * 0.14;
      shoulderRollR = -0.22 + ch * 0.14;
      elbowPitchL = -1.65 + ch * 1.52;
      elbowPitchR = -1.65 + ch * 1.52;
    } else if (exercise === 'deadlift') {
      // Hinge at hips & knees at h=0 -> snap tall & triumphant pull at h=1
      const hinge = Math.max(0, 1 - ch * 0.92);
      const kneeBend = 0.1 + hinge * 0.62 + dropRecoil * 0.35;
      pelvisY = 0.92 - hinge * 0.24 - dropRecoil * 0.18;
      leftHipPitch = -kneeBend * 0.95;
      rightHipPitch = -kneeBend * 0.95;
      leftKneePitch = kneeBend * 1.42;
      rightKneePitch = kneeBend * 1.42;

      torsoPitch = 0.04 + hinge * 0.88;
      // Arms hang vertically toward floor at bottom, retract back & slightly up at lockout
      shoulderPitchL = -torsoPitch * 0.85 - 0.18 * ch;
      shoulderPitchR = -torsoPitch * 0.85 - 0.18 * ch;
      shoulderRollL = 0.12;
      shoulderRollR = -0.12;
      elbowPitchL = -0.12 - ch * 0.28;
      elbowPitchR = -0.12 - ch * 0.28;
    } else {
      // Titan Squat: deep squat at h=0 -> explosive standing lockout at h=1
      const depth = Math.max(0, 1 - ch * 0.96);
      const kneeBend = 0.08 + depth * 1.15 + dropRecoil * 0.3;
      pelvisY = 0.92 - depth * 0.42 - dropRecoil * 0.15;
      leftHipPitch = -kneeBend * 0.85;
      rightHipPitch = -kneeBend * 0.85;
      leftKneePitch = kneeBend * 1.68;
      rightKneePitch = kneeBend * 1.68;

      torsoPitch = 0.04 + depth * 0.42;
      // Hands rack high near shoulders / front-rack grip
      shoulderPitchL = -1.35 - ch * 0.55;
      shoulderPitchR = -1.35 - ch * 0.55;
      shoulderRollL = 0.32;
      shoulderRollR = -0.32;
      elbowPitchL = -1.45 + ch * 0.25;
      elbowPitchR = -1.45 + ch * 0.25;
    }

    // Blend arms smoothly into heroic Atlas overhead support posture when carrying bulky ground objects
    if (this.overheadCarryBlend > 0.001 && exercise !== 'deadlift') {
      const b = this.overheadCarryBlend;
      const atlasShoulderPitch = -2.35 - ch * 0.68;
      const atlasShoulderRollL = 0.26 - ch * 0.08;
      const atlasShoulderRollR = -0.26 + ch * 0.08;
      const atlasElbowPitch = -0.68 + ch * 0.62;

      shoulderPitchL += (atlasShoulderPitch - shoulderPitchL) * b;
      shoulderPitchR += (atlasShoulderPitch - shoulderPitchR) * b;
      shoulderRollL += (atlasShoulderRollL - shoulderRollL) * b;
      shoulderRollR += (atlasShoulderRollR - shoulderRollR) * b;
      elbowPitchL += (atlasElbowPitch - elbowPitchL) * b;
      elbowPitchR += (atlasElbowPitch - elbowPitchR) * b;
    }

    // Apply balance tilt leaning + tremor
    const bodyLeanZ = -tilt * 0.42 + tremorZ;
    this.pelvis.position.set(tremorX * 0.5, pelvisY, 0);
    this.pelvis.rotation.set(0, 0, bodyLeanZ * 0.35);

    this.torso.rotation.set(torsoPitch + tremorX * 0.4, 0, bodyLeanZ * 0.65);

    // Apply leg kinematics and keep shoes flat on stage floor
    this.leftLeg.hip.rotation.set(leftHipPitch, 0, 0.08);
    this.rightLeg.hip.rotation.set(rightHipPitch, 0, -0.08);
    this.leftLeg.knee.rotation.set(leftKneePitch, 0, 0);
    this.rightLeg.knee.rotation.set(rightKneePitch, 0, 0);
    this.leftLeg.ankle.rotation.set(-(leftHipPitch + leftKneePitch), 0, -0.08);
    this.rightLeg.ankle.rotation.set(-(rightHipPitch + rightKneePitch), 0, 0.08);

    // Apply arm kinematics
    const armBalanceOffset = tilt * 0.32;
    this.leftArm.shoulder.rotation.set(
      shoulderPitchL + tremorX,
      0,
      shoulderRollL + armBalanceOffset
    );
    this.rightArm.shoulder.rotation.set(
      shoulderPitchR - tremorX,
      0,
      shoulderRollR + armBalanceOffset
    );
    this.leftArm.elbow.rotation.set(elbowPitchL, 0, 0);
    this.rightArm.elbow.rotation.set(elbowPitchR, 0, 0);

    // Head looks slightly up when pressing overhead, or forward with intensity
    const headLookUp = exercise === 'press' || this.overheadCarryBlend > 0.35 ? -0.18 * (0.4 + 0.6 * ch) : -0.06 * ch;
    this.headGroup.rotation.set(-torsoPitch * 0.55 + headLookUp, 0, -bodyLeanZ * 0.45);

    // Ensure hero feet remain grounded around y = 0 regardless of stageScale
    this.heroRoot.position.y = 0;

    // Slight chest expansion when locking out (stays embedded inside Stage 0 tee until chestBulk grows)
    const baseChestZ = body.evolutionStage === 0 ? 0.105 : 0.138;
    const lockoutExpand = 1 + Math.max(0, ch - 0.75) * 0.12;
    const chestBulkZ = Math.min(0.085, body.chestBulk * 0.038);
    this.chestL.position.z = baseChestZ * lockoutExpand + chestBulkZ;
    this.chestR.position.z = baseChestZ * lockoutExpand + chestBulkZ;
  }

  private updateFaceAndAura(
    physics: PhysicsLiftState,
    body: BodyVisualProfile,
    dt: number
  ): void {
    const strain = Math.min(1, physics.fatigue * 0.65 + physics.loadRatio * 0.32 + physics.tremor * 0.4);
    // Furrowed determination eyebrows
    const browAngle = 0.18 + strain * 0.42;
    this.browL.rotation.z = -browAngle;
    this.browR.rotation.z = browAngle;
    this.browL.position.y = 0.278 - strain * 0.016;
    this.browR.position.y = 0.278 - strain * 0.016;

    // Mouth opens in shout during peak strain, fever, or limit break
    const shouting =
      physics.feverTimer > 0 || physics.limitBreakTimer > 0 || strain > 0.68 || physics.hasPeaked;
    this.mouthMesh.scale.set(
      shouting ? 1.25 : 0.85,
      shouting ? 1.85 + Math.sin(this.animTime * 18) * 0.25 : 0.75,
      1
    );

    // Flutter headband tails
    const flutter = Math.sin(this.animTime * (7 + strain * 11)) * (0.14 + strain * 0.22);
    this.headbandTailL.rotation.x = 0.48 + flutter;
    this.headbandTailR.rotation.x = 0.48 - flutter * 0.8;

    // Aura sprite intensity
    const isFever = physics.feverTimer > 0;
    const isLimit = physics.limitBreakTimer > 0;
    const stageGlow = body.evolutionStage >= 4 ? 0.35 : body.evolutionStage === 3 ? 0.18 : 0;
    const targetAuraOpacity = isLimit
      ? 0.92
      : isFever
        ? 0.72
        : body.goldenAura
          ? Math.max(0.32, stageGlow)
          : Math.max(stageGlow, physics.pumpGauge * 0.35);

    this.auraSpriteMat.opacity += (targetAuraOpacity - this.auraSpriteMat.opacity) * Math.min(1, dt * 8);
    if (isLimit) {
      this.auraSpriteMat.color.setHex(0xffd166);
      this.auraSprite.scale.setScalar(3.3 + Math.sin(this.animTime * 14) * 0.25);
    } else if (isFever) {
      this.auraSpriteMat.color.setHex(0xff7b29);
      this.auraSprite.scale.setScalar(2.7 + Math.sin(this.animTime * 12) * 0.18);
    } else if (body.goldenAura) {
      this.auraSpriteMat.color.setHex(0xffe066);
      this.auraSprite.scale.setScalar(2.4 + Math.sin(this.animTime * 4) * 0.1);
    } else {
      this.auraSpriteMat.color.setHex(body.evolutionStage >= 5 ? 0xc084fc : 0x38bdf8);
      this.auraSprite.scale.setScalar(2.2 + Math.sin(this.animTime * 3.5) * 0.08);
    }

    // Rotate cosmic halo & aurora ring
    if (this.haloGroup.visible) {
      this.haloGroup.rotation.z += dt * (isLimit ? 2.6 : 0.75);
      for (let i = 0; i < this.haloStars.length; i++) {
        this.haloStars[i].rotation.y += dt * 2.5;
        this.haloStars[i].rotation.x += dt * 1.8;
      }
    }

    if (this.auroraRing.visible) {
      this.auroraRing.rotation.z -= dt * 1.2;
      const pulse = 1 + Math.sin(this.animTime * 4.5) * 0.08;
      this.auroraRing.scale.setScalar(pulse);
      this.auroraMat.color.setHex(body.goldenAura ? 0xffd166 : 0x38bdf8);
      this.auroraMat.emissive.setHex(body.goldenAura ? 0xffaa00 : 0x00f5d4);
    }
  }

  private updateClones(clones: CloneSlotState[], heroScale: number): void {
    // Spread shadow clones wide in a rear semicircle (x ±2.2..3.0+) so silhouettes never tangle with hero hip
    const spreadScale = Math.max(1.05, Math.min(1.75, heroScale * 0.92));

    for (let i = 0; i < this.clones.length; i++) {
      const unit = this.clones[i];
      const slot = clones[i];
      if (!slot || !slot.unlocked) {
        unit.root.visible = false;
        continue;
      }

      unit.root.visible = true;
      const lanePositions: [number, number][] = [
        [-2.25, -1.35],
        [2.25, -1.35],
        [-2.95, -2.25],
        [2.95, -2.25],
      ];
      const [lx, lz] = lanePositions[i] ?? [-2.4, -1.5];
      unit.root.position.set(lx * spreadScale, 0, lz * spreadScale);
      unit.root.rotation.y = Math.atan2(-unit.root.position.x, -unit.root.position.z) * 0.35;
      unit.root.scale.setScalar(0.62 * Math.max(0.85, heroScale * 0.72));

      // Rebuild miniature weight mesh when assignedWeightId changes
      if (slot.assignedWeightId !== unit.assignedWeightId) {
        if (unit.weightMesh) {
          unit.weightMount.remove(unit.weightMesh);
          disposeObject3D(unit.weightMesh);
          unit.weightMesh = null;
        }
        unit.assignedWeightId = slot.assignedWeightId;
        if (slot.assignedWeightId && WEIGHT_BY_ID[slot.assignedWeightId]) {
          unit.weightMesh = this.buildMiniCloneWeight(
            WEIGHT_BY_ID[slot.assignedWeightId],
            unit.material
          );
          unit.weightMount.add(unit.weightMesh);
        }
      }

      // Animate clone lifting cycle smoothly from slot.phase (0..1)
      const liftWave = slot.assignedWeightId
        ? 0.5 - 0.5 * Math.cos(slot.phase * Math.PI * 2)
        : 0.25 + 0.1 * Math.sin(this.animTime * 2 + i);

      unit.torsoPivot.position.y = 0.9 - (1 - liftWave) * 0.08;
      unit.leftArm.rotation.set(-0.6 - liftWave * 1.9, 0, 0.18);
      unit.rightArm.rotation.set(-0.6 - liftWave * 1.9, 0, -0.18);
      unit.leftForearm.rotation.set(-1.35 + liftWave * 1.1, 0, 0);
      unit.rightForearm.rotation.set(-1.35 + liftWave * 1.1, 0, 0);
      unit.leftLeg.rotation.set(-(1 - liftWave) * 0.18, 0, 0);
      unit.rightLeg.rotation.set(-(1 - liftWave) * 0.18, 0, 0);

      unit.weightMount.position.set(0, 1.08 + liftWave * 0.72, 0.36 - liftWave * 0.14);
      unit.weightMount.rotation.y = this.animTime * 0.8 + i;
      unit.ring.rotation.z = this.animTime * 1.2 + i;
    }
  }

  /**
   * Computes world-space attachment transforms for both hands and their midpoint,
   * oriented level horizontally in X/Y (preventing double-stacked torso lean) and
   * rotated by -tiltAngle around +Z so positive tiltAngle leans the weight RIGHT (+X).
   */
  public getGripAnchor(tiltAngle: number): GripAnchor {
    this.group.updateMatrixWorld(true);

    this.leftArm.handAnchor.getWorldPosition(this.tmpLeft);
    this.rightArm.handAnchor.getWorldPosition(this.tmpRight);
    this.tmpCenter.addVectors(this.tmpLeft, this.tmpRight).multiplyScalar(0.5);

    this.tmpDir.subVectors(this.tmpRight, this.tmpLeft);
    const handSpan = Math.max(0.35, this.tmpDir.length());

    // Project hand-to-hand vector onto horizontal plane so torso lean doesn't double-stack with tiltAngle
    this.tmpDir.y = 0;
    if (this.tmpDir.lengthSq() < 0.0001) {
      this.tmpDir.set(1, 0, 0);
    } else {
      this.tmpDir.normalize();
    }

    const worldForward = this.tmpVec.set(0, 0, 1);
    this.tmpUpAxis.crossVectors(worldForward, this.tmpDir);
    if (this.tmpUpAxis.lengthSq() < 0.001) {
      this.tmpUpAxis.copy(this.tmpUp);
    } else {
      this.tmpUpAxis.normalize();
    }
    this.tmpFwdAxis.crossVectors(this.tmpDir, this.tmpUpAxis).normalize();

    this.tmpMat.makeBasis(this.tmpDir, this.tmpUpAxis, this.tmpFwdAxis);
    this.tmpQuat.setFromRotationMatrix(this.tmpMat);

    // Negative Z rotation tilts +Y local top toward +X (right), matching hero lean and HUD needle
    this.tmpTiltQuat.setFromAxisAngle(this.tmpZAxis, -tiltAngle);
    this.tmpQuat.multiply(this.tmpTiltQuat);

    return {
      center: this.tmpCenter.clone(),
      leftHand: this.tmpLeft.clone(),
      rightHand: this.tmpRight.clone(),
      quaternion: this.tmpQuat.clone(),
      handSpan,
    };
  }

  public getHeadWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    this.group.updateMatrixWorld(true);
    this.headGroup.getWorldPosition(out);
    return out;
  }

  public dispose(): void {
    disposeObject3D(this.group);
    disposeObject3D(this.clonesGroup);
    this.auraFallbackTex.dispose();
    this.auraAlphaMask.dispose();
  }
}
