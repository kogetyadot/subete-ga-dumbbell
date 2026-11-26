import * as THREE from 'three';
import { AREAS } from '../data/catalog';
import type { AreaId, BodyVisualProfile } from '../types/game';
import {
  createCanvasTexture,
  createContainerTexture,
  createEarthSurfaceTexture,
  createGlowSpriteTexture,
  createGymFloorFallbackTexture,
  createShopFacadeTexture,
  createSkyscraperWindowTexture,
  disposeObject3D,
  loadOptionalTexture,
} from './renderUtils';

interface ScaledLandmark {
  mesh: THREE.Object3D;
  baseScale: number;
  basePos: THREE.Vector3;
}

export class EnvironmentManager {
  public readonly group = new THREE.Group();

  private readonly skyDome: THREE.Mesh;
  private readonly skyMat: THREE.ShaderMaterial;
  private readonly lightsGroup = new THREE.Group();
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;

  private readonly areaContainer = new THREE.Group();
  private readonly landmarks: ScaledLandmark[] = [];
  private readonly animatedObjects: { obj: THREE.Object3D; speedY?: number; bobAmp?: number; baseY?: number }[] = [];

  private currentArea: AreaId | null = null;
  private animTime = 0;

  // Shared floor texture (starts as clean procedural rubber mat; upgrades silently if PNG loads)
  private readonly gymFloorTex: THREE.Texture;
  private readonly gymFloorMat: THREE.MeshStandardMaterial;
  private readonly glowTex = createGlowSpriteTexture();
  private readonly earthTex = createEarthSurfaceTexture();
  private readonly skyscraperWindowTex = createSkyscraperWindowTexture();
  private titleHiddenNodes: THREE.Object3D[] = [];
  private isTitleMode = false;

  constructor() {
    this.group.name = 'environments_root';

    this.gymFloorTex = createGymFloorFallbackTexture();
    this.gymFloorMat = new THREE.MeshStandardMaterial({
      map: this.gymFloorTex,
      roughness: 0.72,
      metalness: 0.1,
    });
    loadOptionalTexture(
      './assets/images/gym_floor_tex.png',
      (tex) => {
        this.gymFloorMat.map = tex;
        this.gymFloorMat.needsUpdate = true;
      },
      { repeatX: 6, repeatY: 6 }
    );

    // Gradient Sky Dome using custom shader for vivid Neo-Pop atmosphere
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: {
        topColor: { value: new THREE.Color('#1d273c') },
        bottomColor: { value: new THREE.Color('#2d3b52') },
        offset: { value: 12 },
        exponent: { value: 0.65 },
      },
      vertexShader: `
        varying vec3 vWorldPosition;
        void main() {
          vec4 worldPosition = modelMatrix * vec4(position, 1.0);
          vWorldPosition = worldPosition.xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 bottomColor;
        uniform float offset;
        uniform float exponent;
        varying vec3 vWorldPosition;
        void main() {
          float h = normalize(vWorldPosition + vec3(0.0, offset, 0.0)).y;
          gl_FragColor = vec4(mix(bottomColor, topColor, max(pow(max(h, 0.0), exponent), 0.0)), 1.0);
        }
      `,
      side: THREE.BackSide,
      depthWrite: false,
    });

    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(95, 24, 16), this.skyMat);
    this.group.add(this.skyDome);

    // Warm Key + Cool Rim + Hemisphere Arcade Lighting Rig
    this.hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.95);
    this.lightsGroup.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfff1d6, 2.2);
    this.keyLight.position.set(7.5, 14.5, 9.5);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 1;
    this.keyLight.shadow.camera.far = 42;
    const d = 14;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0005;
    this.lightsGroup.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0x38bdf8, 1.35);
    this.rimLight.position.set(-7, 6.5, -8.5);
    this.lightsGroup.add(this.rimLight);

    this.group.add(this.lightsGroup);
    this.group.add(this.areaContainer);
  }

  public syncArea(areaId: AreaId, scene: THREE.Scene): void {
    if (this.currentArea === areaId) return;
    this.currentArea = areaId;

    const spec = AREAS[areaId] ?? AREAS[0];
    this.skyMat.uniforms.topColor.value.set(spec.skyTop);
    this.skyMat.uniforms.bottomColor.value.set(spec.skyBottom);

    scene.fog = new THREE.FogExp2(spec.fogColor, areaId >= 4 ? 0.008 : 0.014);

    // Tune lighting colors per biome
    if (areaId === 0) {
      this.hemiLight.color.setHex(0xffe4c4);
      this.hemiLight.groundColor.setHex(0x1f2937);
      this.keyLight.color.setHex(0xfff0d4);
      this.rimLight.color.setHex(0xff7b29);
    } else if (areaId === 1) {
      this.hemiLight.color.setHex(0xdbeafe);
      this.hemiLight.groundColor.setHex(0x475569);
      this.keyLight.color.setHex(0xfff8e6);
      this.rimLight.color.setHex(0xffb703);
    } else if (areaId === 2) {
      this.hemiLight.color.setHex(0xffedd5);
      this.hemiLight.groundColor.setHex(0x1e293b);
      this.keyLight.color.setHex(0xffcba4);
      this.rimLight.color.setHex(0x38bdf8);
    } else if (areaId === 3) {
      this.hemiLight.color.setHex(0xe0e7ff);
      this.hemiLight.groundColor.setHex(0x1e1b4b);
      this.keyLight.color.setHex(0xfde68a);
      this.rimLight.color.setHex(0x00f5d4);
    } else if (areaId === 4) {
      this.hemiLight.color.setHex(0x93c5fd);
      this.hemiLight.groundColor.setHex(0x09152b);
      this.keyLight.color.setHex(0xffffff);
      this.rimLight.color.setHex(0x4cc9f0);
    } else {
      this.hemiLight.color.setHex(0xe9d5ff);
      this.hemiLight.groundColor.setHex(0x14072b);
      this.keyLight.color.setHex(0xfff3c4);
      this.rimLight.color.setHex(0xc084fc);
    }

    this.rebuildAreaGeometry(areaId);
  }

  public update(dt: number, body: BodyVisualProfile): void {
    this.animTime += dt;

    // Relative-Scale Landmark Shrink:
    // As body.stageHeightFactor grows within an area (0.85 -> 2.1),
    // surrounding reference landmarks shrink around the hero's feet!
    const normFactor = Math.max(0.75, body.stageHeightFactor);
    const shrinkRatio = 1 / Math.pow(normFactor, 0.85);

    for (const lm of this.landmarks) {
      const s = lm.baseScale * shrinkRatio;
      lm.mesh.scale.setScalar(s);
      // Pull props slightly inward proportionally while preserving clear foot room
      lm.mesh.position.set(
        lm.basePos.x * (0.45 + 0.55 * shrinkRatio),
        lm.basePos.y * shrinkRatio,
        lm.basePos.z * (0.45 + 0.55 * shrinkRatio)
      );
    }

    for (const item of this.animatedObjects) {
      if (item.speedY) {
        item.obj.rotation.y += dt * item.speedY;
      }
      if (item.bobAmp && item.baseY !== undefined) {
        item.obj.position.y = item.baseY + Math.sin(this.animTime * 1.4 + item.obj.position.x) * item.bobAmp;
      }
    }
  }

  public setTitleMode(active: boolean): void {
    this.isTitleMode = active;
    for (const node of this.titleHiddenNodes) {
      node.visible = !active;
    }
  }

  private clearAreaGeometry(): void {
    this.landmarks.length = 0;
    this.animatedObjects.length = 0;
    this.titleHiddenNodes.length = 0;
    while (this.areaContainer.children.length > 0) {
      const child = this.areaContainer.children[0];
      this.areaContainer.remove(child);
      disposeObject3D(child);
    }
  }

  private addLandmark(obj: THREE.Object3D, x: number, y: number, z: number, scale = 1): void {
    obj.position.set(x, y, z);
    obj.scale.setScalar(scale);
    this.areaContainer.add(obj);
    this.landmarks.push({
      mesh: obj,
      baseScale: scale,
      basePos: new THREE.Vector3(x, y, z),
    });
  }

  private rebuildAreaGeometry(areaId: AreaId): void {
    this.clearAreaGeometry();

    if (areaId === 0) this.buildHomeGym();
    else if (areaId === 1) this.buildDowntownAvenue();
    else if (areaId === 2) this.buildIndustrialHarbor();
    else if (areaId === 3) this.buildMetropolisSkyline();
    else if (areaId === 4) this.buildPlanetaryOrbit();
    else this.buildCosmicExpanse();
  }

  private buildStagePad(ringColor: number, padColor: number): void {
    const pad = new THREE.Mesh(
      new THREE.CylinderGeometry(3.2, 3.55, 0.2, 36),
      new THREE.MeshStandardMaterial({ color: padColor, roughness: 0.65, metalness: 0.18 })
    );
    pad.position.y = -0.1;
    pad.receiveShadow = true;
    this.areaContainer.add(pad);

    const glowRim = new THREE.Mesh(
      new THREE.TorusGeometry(3.25, 0.055, 8, 48),
      new THREE.MeshStandardMaterial({
        color: ringColor,
        emissive: ringColor,
        emissiveIntensity: 0.9,
      })
    );
    glowRim.rotation.x = Math.PI / 2;
    glowRim.position.y = 0.01;
    this.areaContainer.add(glowRim);
  }

  // AREA 0: Home / Local Gym
  private buildHomeGym(): void {
    const floor = new THREE.Mesh(new THREE.CircleGeometry(28, 36), this.gymFloorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.areaContainer.add(floor);
    this.buildStagePad(0xff7b29, 0x2a3650);

    // Brightened architectural gym backdrop wall + warm sconces + self-illuminated arcade banner
    // (hidden cleanly during Title Mode so it never clashes with the title attract video)
    const wallGroup = new THREE.Group();
    wallGroup.visible = !this.isTitleMode;

    const backWall = new THREE.Mesh(
      new THREE.BoxGeometry(24, 10, 0.5),
      new THREE.MeshStandardMaterial({ color: 0x3b4966, roughness: 0.72 })
    );
    backWall.position.set(0, 5, -9.5);
    backWall.receiveShadow = true;
    wallGroup.add(backWall);

    // Warm base molding trim along gym wall
    const wallTrim = new THREE.Mesh(
      new THREE.BoxGeometry(24, 0.35, 0.62),
      new THREE.MeshStandardMaterial({ color: 0xff7b29, emissive: 0xff7b29, emissiveIntensity: 0.28 })
    );
    wallTrim.position.set(0, 0.25, -9.35);
    wallGroup.add(wallTrim);

    // Warm wall sconces & light beams flanking the poster
    for (const sx of [-5.2, 5.2]) {
      const sconce = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.28, 0.36, 12),
        new THREE.MeshStandardMaterial({
          color: 0xfef3c7,
          emissive: 0xff9f1c,
          emissiveIntensity: 1.5,
        })
      );
      sconce.position.set(sx, 4.4, -9.15);
      wallGroup.add(sconce);

      const sconceGlow = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.glowTex,
          color: 0xffb703,
          transparent: true,
          opacity: 0.42,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      sconceGlow.position.set(sx, 4.6, -8.9);
      sconceGlow.scale.set(3.4, 3.4, 1);
      wallGroup.add(sconceGlow);
    }

    const posterTex = createCanvasTexture(512, 256, (ctx, w, h) => {
      const bg = ctx.createLinearGradient(0, 0, w, h);
      bg.addColorStop(0, '#162038');
      bg.addColorStop(1, '#263455');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#ff7b29';
      ctx.lineWidth = 14;
      ctx.strokeRect(10, 10, w - 20, h - 20);
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 4;
      ctx.strokeRect(24, 24, w - 48, h - 48);
      ctx.fillStyle = '#ffd166';
      ctx.font = '900 46px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('NO PAIN NO GAIN', w / 2, h / 2 - 10);
      ctx.fillStyle = '#38bdf8';
      ctx.font = 'bold 28px sans-serif';
      ctx.fillText('ALL IS DUMBBELL', w / 2, h / 2 + 44);
    });
    const poster = new THREE.Mesh(
      new THREE.PlaneGeometry(5.0, 2.5),
      new THREE.MeshStandardMaterial({
        map: posterTex,
        emissiveMap: posterTex,
        emissive: 0xffffff,
        emissiveIntensity: 0.72,
        roughness: 0.35,
      })
    );
    poster.position.set(0, 4.35, -9.15);
    wallGroup.add(poster);

    this.areaContainer.add(wallGroup);
    this.titleHiddenNodes.push(wallGroup);

    // Relative-scale Squat Rack (shrinks beside hero as you grow from 1.7m -> 3.4m!)
    const rack = new THREE.Group();
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.72, roughness: 0.28 });
    const orangeMat = new THREE.MeshStandardMaterial({
      color: 0xff7b29,
      emissive: 0xff5400,
      emissiveIntensity: 0.18,
      roughness: 0.38,
    });
    for (const rx of [-0.85, 0.85]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.55, 0.14), steelMat);
      post.position.set(rx, 1.275, 0);
      post.castShadow = true;
      rack.add(post);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.08, 0.18), orangeMat);
      cap.position.set(rx, 2.55, 0);
      rack.add(cap);
    }
    const pullupBar = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.84, 10), orangeMat);
    pullupBar.rotation.z = Math.PI / 2;
    pullupBar.position.y = 2.42;
    rack.add(pullupBar);
    this.addLandmark(rack, -4.4, 0, -3.2, 1.0);

    // Weight Bench & Dumbbell Rack landmark
    const bench = new THREE.Group();
    const pad = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.16, 0.45), orangeMat);
    pad.position.y = 0.55;
    bench.add(pad);
    const leg1 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.5, 0.38), steelMat);
    leg1.position.set(-0.5, 0.25, 0);
    const leg2 = leg1.clone();
    leg2.position.x = 0.5;
    bench.add(leg1, leg2);
    this.addLandmark(bench, 4.2, 0, -2.5, 1.0);

    // Retro mini fridge corner prop
    const miniFridge = new THREE.Mesh(
      new THREE.BoxGeometry(0.8, 1.45, 0.65),
      new THREE.MeshStandardMaterial({ color: 0xdce8e6, roughness: 0.35 })
    );
    miniFridge.position.y = 0.725;
    this.addLandmark(miniFridge, 5.2, 0, -5.2, 1.0);
  }

  // AREA 1: Downtown Avenue
  private buildDowntownAvenue(): void {
    const asphalt = new THREE.Mesh(
      new THREE.CircleGeometry(36, 40),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.85 })
    );
    asphalt.rotation.x = -Math.PI / 2;
    asphalt.receiveShadow = true;
    this.areaContainer.add(asphalt);

    // Raised sidewalk curb behind stage
    const sidewalk = new THREE.Mesh(
      new THREE.BoxGeometry(28, 0.18, 9),
      new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.78 })
    );
    sidewalk.position.set(0, 0.08, -7.8);
    sidewalk.receiveShadow = true;
    this.areaContainer.add(sidewalk);

    // Road center yellow dashes
    for (let i = -4; i <= 4; i++) {
      const dash = new THREE.Mesh(
        new THREE.BoxGeometry(1.5, 0.02, 0.22),
        new THREE.MeshStandardMaterial({ color: 0xfbbf24 })
      );
      dash.position.set(i * 3.4, 0.01, 4.2);
      this.areaContainer.add(dash);
    }

    this.buildStagePad(0xffb703, 0x1e293b);

    // Stylized shops with glowing windows, signboards & striped awnings!
    const shopSpecs: [number, number, number, number, number, string, string, string][] = [
      [-6.8, -6.5, 3.2, 4.2, 2.8, '#ea580c', '#fde047', 'PROTEIN'],
      [-2.8, -8.2, 3.6, 5.8, 3.0, '#2563eb', '#38bdf8', 'MUSCLE GYM'],
      [2.6, -8.0, 3.4, 4.8, 2.8, '#059669', '#6ee7b7', 'POWER CAFE'],
      [6.8, -6.4, 3.2, 3.8, 2.8, '#be123c', '#fda4af', 'IRON MART'],
    ];
    for (const [x, z, w, h, d, wallHex, accHex, label] of shopSpecs) {
      const shop = new THREE.Group();
      const facadeTex = createShopFacadeTexture(wallHex, accHex, label);
      const bodyMat = new THREE.MeshStandardMaterial({
        map: facadeTex,
        emissiveMap: facadeTex,
        emissive: 0xffffff,
        emissiveIntensity: 0.22,
        roughness: 0.55,
      });
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), bodyMat);
      body.position.y = h / 2;
      body.castShadow = true;
      shop.add(body);

      const roofTrim = new THREE.Mesh(
        new THREE.BoxGeometry(w + 0.16, 0.24, d + 0.16),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6 })
      );
      roofTrim.position.y = h + 0.12;
      shop.add(roofTrim);

      const awning = new THREE.Mesh(
        new THREE.BoxGeometry(w * 0.92, 0.24, 0.72),
        new THREE.MeshStandardMaterial({ color: accHex, roughness: 0.4 })
      );
      awning.position.set(0, 1.55, d / 2 + 0.3);
      awning.rotation.x = 0.18;
      shop.add(awning);
      this.addLandmark(shop, x, 0, z, 1.0);
    }

    // Street lampposts
    for (const lx of [-4.6, 4.6]) {
      const post = new THREE.Group();
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.1, 3.6, 8),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.6 })
      );
      pole.position.y = 1.8;
      post.add(pole);
      const lamp = new THREE.Mesh(
        new THREE.SphereGeometry(0.24, 10, 8),
        new THREE.MeshStandardMaterial({ color: 0xfef08a, emissive: 0xffb703, emissiveIntensity: 1.4 })
      );
      lamp.position.y = 3.65;
      post.add(lamp);
      this.addLandmark(post, lx, 0, -2.8, 1.0);
    }
  }

  // AREA 2: Industrial Harbor
  private buildIndustrialHarbor(): void {
    const sea = new THREE.Mesh(
      new THREE.CircleGeometry(45, 40),
      new THREE.MeshStandardMaterial({ color: 0x0e4d7a, roughness: 0.25, metalness: 0.35 })
    );
    sea.rotation.x = -Math.PI / 2;
    sea.position.y = -0.22;
    this.areaContainer.add(sea);

    const dock = new THREE.Mesh(
      new THREE.BoxGeometry(19, 0.32, 12.5),
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.8 })
    );
    dock.position.set(0, -0.16, -1);
    dock.receiveShadow = true;
    this.areaContainer.add(dock);

    // Hazard stripe border along dock edge
    for (let sx = -8; sx <= 8; sx += 1.6) {
      const hazard = new THREE.Mesh(
        new THREE.BoxGeometry(0.85, 0.04, 0.32),
        new THREE.MeshStandardMaterial({ color: sx % 3.2 === 0 ? 0xfbbf24 : 0x0f172a })
      );
      hazard.position.set(sx, 0.01, -7.05);
      this.areaContainer.add(hazard);
    }

    this.buildStagePad(0xff595e, 0x334155);

    // Corrugated stenciled harbor containers
    const containerDefs: [string, string][] = [
      ['#c1492b', 'DUMBBELL-01'],
      ['#2563eb', 'HEAVY-LIFT'],
      ['#16a34a', 'IRON-PORT'],
      ['#d97706', 'MEGA-CARGO'],
    ];
    for (let i = 0; i < 4; i++) {
      const [col, code] = containerDefs[i];
      const tex = createContainerTexture(col, code);
      const c = new THREE.Mesh(
        new THREE.BoxGeometry(2.4, 1.1, 1.1),
        new THREE.MeshStandardMaterial({ map: tex, roughness: 0.48, metalness: 0.28 })
      );
      c.position.y = 0.55;
      c.castShadow = true;
      this.addLandmark(c, i < 2 ? -5.8 : 5.8, 0, -4.5 + (i % 2) * 1.6, 1.0);
    }

    // Background harbor crane silhouette with truss crossbeam & hanging hook
    const crane = new THREE.Group();
    const redMat = new THREE.MeshStandardMaterial({ color: 0xe63946, roughness: 0.42, metalness: 0.35 });
    const yellowMat = new THREE.MeshStandardMaterial({ color: 0xffb703, roughness: 0.35 });
    const leg1 = new THREE.Mesh(new THREE.BoxGeometry(0.32, 5.4, 0.32), redMat);
    leg1.position.set(-0.8, 2.7, 0);
    const leg2 = leg1.clone();
    leg2.position.x = 0.8;
    const crossBrace = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.25, 0.25), redMat);
    crossBrace.position.set(0, 2.9, 0);
    const boom = new THREE.Mesh(new THREE.BoxGeometry(5.0, 0.4, 0.72), redMat);
    boom.position.set(0.65, 5.4, 0);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.55, 0.65), new THREE.MeshStandardMaterial({ color: 0xf8fafc }));
    cab.position.set(0.15, 4.9, 0.35);
    const hookBlock = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.42), yellowMat);
    hookBlock.position.set(2.4, 3.8, 0);
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.4, 6), new THREE.MeshStandardMaterial({ color: 0x1e293b }));
    cable.position.set(2.4, 4.6, 0);
    crane.add(leg1, leg2, crossBrace, boom, cab, cable, hookBlock);
    this.addLandmark(crane, -6.4, 0, -7.8, 1.0);

    // Bobbing ship landmark in harbor water with white bridge & containers
    const ship = new THREE.Group();
    const hull = new THREE.Mesh(
      new THREE.BoxGeometry(4.6, 0.85, 1.45),
      new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.45 })
    );
    hull.position.y = 0.35;
    const bridge = new THREE.Mesh(
      new THREE.BoxGeometry(0.9, 1.05, 1.15),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35 })
    );
    bridge.position.set(-1.55, 1.15, 0);
    const deckBox = new THREE.Mesh(
      new THREE.BoxGeometry(2.1, 0.55, 1.0),
      new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.45 })
    );
    deckBox.position.set(0.35, 1.02, 0);
    ship.add(hull, bridge, deckBox);
    this.addLandmark(ship, 6.2, -0.15, -8.5, 1.0);
    this.animatedObjects.push({ obj: ship, bobAmp: 0.12, baseY: -0.15 });
  }

  // AREA 3: Metropolis Skyline
  private buildMetropolisSkyline(): void {
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(48, 36),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.8 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.3;
    this.areaContainer.add(ground);

    // Helipad lifting platform
    this.buildStagePad(0x00f5d4, 0x1e293b);
    const helipadRing = new THREE.Mesh(
      new THREE.RingGeometry(1.8, 2.05, 32),
      new THREE.MeshBasicMaterial({ color: 0x00f5d4, side: THREE.DoubleSide })
    );
    helipadRing.rotation.x = -Math.PI / 2;
    helipadRing.position.y = 0.02;
    this.areaContainer.add(helipadRing);

    // Illuminated Window-Textured Skyscrapers around skyline
    const towerEmissives = [0x38bdf8, 0x00f5d4, 0xfde047, 0xc084fc];
    for (let i = 0; i < 10; i++) {
      const ang = -Math.PI * 0.88 + (i / 9) * Math.PI * 0.76 - Math.PI * 0.5;
      const dist = 9.5 + (i % 2) * 3.2;
      const h = 4.6 + (i % 4) * 2.1;
      const w = 1.65 + (i % 3) * 0.45;
      const tower = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, w),
        new THREE.MeshStandardMaterial({
          map: this.skyscraperWindowTex,
          emissiveMap: this.skyscraperWindowTex,
          emissive: towerEmissives[i % towerEmissives.length],
          emissiveIntensity: 0.55,
          roughness: 0.25,
          metalness: 0.65,
        })
      );
      body.position.y = h / 2;
      body.castShadow = true;
      tower.add(body);

      const crown = new THREE.Mesh(
        new THREE.BoxGeometry(w * 0.78, 0.18, w * 0.78),
        new THREE.MeshStandardMaterial({ color: 0x00f5d4, emissive: 0x00f5d4, emissiveIntensity: 1.3 })
      );
      crown.position.y = h + 0.09;
      tower.add(crown);

      const spire = new THREE.Mesh(
        new THREE.CylinderGeometry(0.03, 0.08, 0.85, 8),
        new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.8 })
      );
      spire.position.y = h + 0.58;
      tower.add(spire);

      this.addLandmark(tower, Math.cos(ang) * dist, 0, Math.sin(ang) * dist - 2, 1.0);
    }

    // Prominent snow-capped Mt Fuji rising cleanly above the skyline horizon
    const fuji = new THREE.Group();
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(6.8, 6.2, 20),
      new THREE.MeshStandardMaterial({ color: 0x3b4863, roughness: 0.8 })
    );
    cone.position.y = 3.1;
    const cap = new THREE.Mesh(
      new THREE.ConeGeometry(2.85, 2.5, 20),
      new THREE.MeshStandardMaterial({
        color: 0xf8fafc,
        emissive: 0xbae6fd,
        emissiveIntensity: 0.18,
        roughness: 0.45,
      })
    );
    cap.position.y = 4.98;
    fuji.add(cone, cap);
    this.addLandmark(fuji, 0, 0, -21, 1.0);
  }

  // AREA 4: Planetary Orbit
  private buildPlanetaryOrbit(): void {
    this.addStarfield(420, 0x93c5fd);

    // Energy forcefield stage disc floating in orbit
    this.buildStagePad(0x4cc9f0, 0x0c2344);

    // Giant curved Earth arc beneath hero
    const earthHorizon = new THREE.Mesh(
      new THREE.SphereGeometry(24, 36, 28),
      new THREE.MeshStandardMaterial({
        map: this.earthTex,
        roughness: 0.45,
        metalness: 0.1,
      })
    );
    earthHorizon.position.set(0, -25.6, -4);
    this.areaContainer.add(earthHorizon);
    this.animatedObjects.push({ obj: earthHorizon, speedY: 0.035 });

    // Atmospheric glow halo behind Earth horizon
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTex,
        color: 0x4cc9f0,
        transparent: true,
        opacity: 0.4,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    glow.position.set(0, -4, -14);
    glow.scale.set(28, 14, 1);
    this.areaContainer.add(glow);

    // Orbiting mini satellites & moonlets that shrink as you reach planetary scale
    for (let i = 0; i < 4; i++) {
      const sat = new THREE.Group();
      const core = new THREE.Mesh(
        new THREE.BoxGeometry(0.65, 0.5, 0.5),
        new THREE.MeshStandardMaterial({ color: 0xfacc15, metalness: 0.8, roughness: 0.25 })
      );
      const wing = new THREE.Mesh(
        new THREE.BoxGeometry(2.1, 0.05, 0.55),
        new THREE.MeshStandardMaterial({ color: 0x1d4ed8, emissive: 0x0ea5e9, emissiveIntensity: 0.4 })
      );
      sat.add(core, wing);
      const sx = i % 2 === 0 ? -5.8 - i * 0.6 : 5.8 + i * 0.6;
      const sy = 1.6 + i * 0.9;
      const sz = -4.5 - i * 1.4;
      this.addLandmark(sat, sx, sy, sz, 1.0);
      this.animatedObjects.push({ obj: sat, speedY: 0.55, bobAmp: 0.25, baseY: sy });
    }
  }

  // AREA 5: Cosmic Expanse
  private buildCosmicExpanse(): void {
    this.addStarfield(720, 0xfde047);

    // Luminous cosmic altar platform
    this.buildStagePad(0xffd166, 0x220c47);

    const outerRing = new THREE.Mesh(
      new THREE.TorusGeometry(4.4, 0.06, 8, 48),
      new THREE.MeshStandardMaterial({
        color: 0xc084fc,
        emissive: 0xa855f7,
        emissiveIntensity: 1.4,
      })
    );
    outerRing.rotation.x = Math.PI / 2;
    outerRing.position.y = -0.15;
    this.areaContainer.add(outerRing);

    // Floating background nebula orbs & mini planets shrinking beside cosmic deity
    const nebulaColors = [0xa855f7, 0x38bdf8, 0xf43f5e, 0xfacc15];
    for (let i = 0; i < 6; i++) {
      const orb = new THREE.Mesh(
        new THREE.SphereGeometry(0.68 + (i % 2) * 0.25, 16, 14),
        new THREE.MeshStandardMaterial({
          color: nebulaColors[i % nebulaColors.length],
          emissive: nebulaColors[i % nebulaColors.length],
          emissiveIntensity: 0.45,
          roughness: 0.35,
        })
      );
      const ang = -Math.PI * 0.85 + (i / 5) * Math.PI * 0.7 - Math.PI * 0.5;
      const dist = 7.5 + (i % 3) * 2.2;
      const py = 1.4 + (i % 3) * 1.1;
      this.addLandmark(orb, Math.cos(ang) * dist, py, Math.sin(ang) * dist - 2, 1.0);
      this.animatedObjects.push({ obj: orb, speedY: 0.35, bobAmp: 0.28, baseY: py });
    }
  }

  private addStarfield(count: number, tintHex: number): void {
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const base = new THREE.Color(tintHex);
    const white = new THREE.Color(0xffffff);
    const tmp = new THREE.Color();

    for (let i = 0; i < count; i++) {
      const theta = ((i * 137.5) % 360) * (Math.PI / 180);
      const phi = Math.acos(1 - (2 * ((i * 29 + 7) % count)) / count);
      const r = 36 + (i % 7) * 5;
      pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      pos[i * 3 + 1] = r * Math.cos(phi);
      pos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      tmp.copy(i % 3 === 0 ? base : white);
      col[i * 3] = tmp.r;
      col[i * 3 + 1] = tmp.g;
      col[i * 3 + 2] = tmp.b;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const stars = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        size: 0.45,
        map: this.glowTex,
        vertexColors: true,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.areaContainer.add(stars);
    this.animatedObjects.push({ obj: stars, speedY: 0.015 });
  }

  public dispose(): void {
    this.clearAreaGeometry();
    disposeObject3D(this.group);
    this.gymFloorTex.dispose();
    this.glowTex.dispose();
    this.earthTex.dispose();
    this.skyscraperWindowTex.dispose();
  }
}
