import * as THREE from 'three';
import type { ComputedRig, GameEvent, PhysicsLiftState } from '../types/game';
import { createGlowSpriteTexture, disposeObject3D } from './renderUtils';

type ParticleKind = 'spark' | 'sweat' | 'dust' | 'can' | 'ember' | 'star';

interface PooledParticle {
  mesh: THREE.Mesh;
  active: boolean;
  life: number;
  maxLife: number;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  gravity: number;
  startScale: number;
  endScale: number;
  kind: ParticleKind;
}

interface ShockRing {
  mesh: THREE.Mesh;
  active: boolean;
  life: number;
  maxLife: number;
  startScale: number;
  endScale: number;
  verticalRise: number;
}

export class VfxManager {
  public readonly group = new THREE.Group();

  private readonly particles: PooledParticle[] = [];
  private readonly rings: ShockRing[] = [];
  private readonly glowSprite: THREE.Sprite;
  private readonly glowMat: THREE.SpriteMaterial;
  private readonly glowTex = createGlowSpriteTexture();

  private sweatTimer = 0;
  private feverTimer = 0;
  private shakeIntensity = 0;
  private fovKick = 0;

  constructor() {
    this.group.name = 'vfx_pool_root';

    const sphereGeo = new THREE.SphereGeometry(0.08, 8, 6);
    const boxGeo = new THREE.BoxGeometry(0.11, 0.11, 0.11);
    const canGeo = new THREE.CylinderGeometry(0.065, 0.065, 0.18, 10);
    const starGeo = new THREE.OctahedronGeometry(0.1, 0);

    // Pre-allocate pooled particles across distinct shapes (zero per-frame GC allocations)
    for (let i = 0; i < 88; i++) {
      const kind: ParticleKind =
        i < 24
          ? 'spark'
          : i < 42
            ? 'sweat'
            : i < 58
              ? 'dust'
              : i < 68
                ? 'can'
                : i < 78
                  ? 'ember'
                  : 'star';

      const geo =
        kind === 'can'
          ? canGeo
          : kind === 'star'
            ? starGeo
            : kind === 'sweat' || kind === 'dust'
              ? sphereGeo
              : boxGeo;

      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0xffffff,
        emissiveIntensity: kind === 'dust' ? 0.1 : 1.1,
        roughness: kind === 'can' ? 0.25 : 0.45,
        metalness: kind === 'can' ? 0.7 : 0.1,
        transparent: true,
        opacity: 1,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      this.group.add(mesh);

      this.particles.push({
        mesh,
        active: false,
        life: 0,
        maxLife: 1,
        vel: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        gravity: 9.8,
        startScale: 1,
        endScale: 0.1,
        kind,
      });
    }

    // Pooled shockwave / lockout rings
    const ringGeo = new THREE.TorusGeometry(0.75, 0.055, 8, 32);
    for (let i = 0; i < 12; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffd166,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.rotation.x = Math.PI / 2;
      mesh.visible = false;
      this.group.add(mesh);
      this.rings.push({
        mesh,
        active: false,
        life: 0,
        maxLife: 0.55,
        startScale: 0.4,
        endScale: 3.4,
        verticalRise: 0,
      });
    }

    this.glowMat = new THREE.SpriteMaterial({
      map: this.glowTex,
      color: 0xffd166,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.glowSprite = new THREE.Sprite(this.glowMat);
    this.glowSprite.scale.set(3.5, 3.5, 1);
    this.group.add(this.glowSprite);
  }

  public getShakeOffset(out: THREE.Vector3): THREE.Vector3 {
    if (this.shakeIntensity <= 0.001) {
      out.set(0, 0, 0);
      return out;
    }
    out.set(
      (Math.random() - 0.5) * this.shakeIntensity,
      (Math.random() - 0.5) * this.shakeIntensity * 0.8,
      (Math.random() - 0.5) * this.shakeIntensity * 0.4
    );
    return out;
  }

  public getFovKick(): number {
    return this.fovKick;
  }

  public addCameraJuice(shake: number, fovDelta = 0): void {
    this.shakeIntensity = Math.min(0.6, Math.max(this.shakeIntensity, shake));
    this.fovKick = Math.max(-4, Math.min(8, this.fovKick + fovDelta));
  }

  public update(
    dt: number,
    physics: PhysicsLiftState,
    heroHeadPos: THREE.Vector3,
    heroScale: number
  ): void {
    // Decay camera juice
    this.shakeIntensity *= Math.exp(-12 * dt);
    this.fovKick *= Math.exp(-8 * dt);
    this.glowMat.opacity *= Math.exp(-7 * dt);

    // Sweat droplets while straining
    const strain = physics.fatigue * 0.6 + physics.tremor * 0.6;
    if (strain > 0.35 && !physics.isDropping) {
      this.sweatTimer += dt * (1.5 + strain * 8);
      if (this.sweatTimer >= 1) {
        this.sweatTimer = 0;
        const side = Math.random() > 0.5 ? 1 : -1;
        this.spawnParticle(
          'sweat',
          new THREE.Vector3(
            heroHeadPos.x + side * 0.22 * heroScale,
            heroHeadPos.y + 0.1 * heroScale,
            heroHeadPos.z + 0.12
          ),
          new THREE.Vector3(side * (0.9 + Math.random()), 1.2 + Math.random(), (Math.random() - 0.5) * 0.6),
          0x7dd3fc,
          0.55,
          6.5,
          0.65 * heroScale,
          0.1
        );
      }
    }

    // Fever / Limit break rising embers
    if (physics.feverTimer > 0 || physics.limitBreakTimer > 0) {
      this.feverTimer += dt * (physics.limitBreakTimer > 0 ? 18 : 11);
      while (this.feverTimer >= 1) {
        this.feverTimer -= 1;
        const ang = Math.random() * Math.PI * 2;
        const rad = (0.45 + Math.random() * 0.85) * heroScale;
        this.spawnParticle(
          'ember',
          new THREE.Vector3(Math.cos(ang) * rad, 0.15, Math.sin(ang) * rad),
          new THREE.Vector3(Math.cos(ang) * 0.4, 2.2 + Math.random() * 1.8, Math.sin(ang) * 0.4),
          physics.limitBreakTimer > 0 ? 0xfde047 : 0xff7b29,
          0.7,
          -1.2,
          0.8 * heroScale,
          0.05
        );
      }
    }

    // Update particles
    for (const p of this.particles) {
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }
      const t = p.life / p.maxLife;
      p.vel.y -= p.gravity * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.rotation.x += p.rotVel.x * dt;
      p.mesh.rotation.y += p.rotVel.y * dt;
      p.mesh.rotation.z += p.rotVel.z * dt;

      if (p.mesh.position.y < 0.05 && p.vel.y < 0) {
        p.mesh.position.y = 0.05;
        p.vel.y *= -0.45;
        p.vel.x *= 0.72;
        p.vel.z *= 0.72;
      }

      const sc = p.startScale + (p.endScale - p.startScale) * t;
      p.mesh.scale.setScalar(Math.max(0.01, sc));
      (p.mesh.material as THREE.MeshStandardMaterial).opacity = 1 - t * t;
    }

    // Update shock rings
    for (const r of this.rings) {
      if (!r.active) continue;
      r.life += dt;
      if (r.life >= r.maxLife) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const t = r.life / r.maxLife;
      const eased = 1 - Math.pow(1 - t, 3);
      const sc = r.startScale + (r.endScale - r.startScale) * eased;
      r.mesh.scale.setScalar(sc);
      r.mesh.position.y += r.verticalRise * dt;
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - t;
    }
  }

  public handleGameEvent(
    ev: GameEvent,
    _rig: ComputedRig,
    weightPos: THREE.Vector3,
    heroScale: number
  ): void {
    const s = Math.max(0.85, heroScale);

    if (ev.type === 'rep_complete') {
      const isGolden = ev.quality === 'perfect' || ev.isCritical;
      const isFeather = ev.quality === 'feather';
      const color = isGolden
        ? 0xffd166
        : isFeather
          ? 0x38bdf8
          : ev.quality === 'chaos'
            ? 0xc084fc
            : 0xff8c42;

      this.spawnRing(
        new THREE.Vector3(weightPos.x, weightPos.y, weightPos.z),
        color,
        0.5 * s,
        (isGolden ? 3.2 : 2.1) * s,
        0.48,
        0.6
      );

      this.glowSprite.position.copy(weightPos);
      this.glowMat.color.setHex(color);
      this.glowMat.opacity = isGolden ? 0.9 : 0.45;
      this.glowSprite.scale.setScalar((isGolden ? 4.2 : 2.6) * s);

      const count = isGolden ? 14 : 7;
      for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2 + Math.random() * 0.3;
        const spd = (isGolden ? 3.8 : 2.4) + Math.random() * 1.5;
        this.spawnParticle(
          isGolden ? 'star' : 'spark',
          weightPos.clone(),
          new THREE.Vector3(Math.cos(ang) * spd, 1.5 + Math.random() * 2.2, Math.sin(ang) * spd),
          color,
          0.6,
          6.0,
          (isGolden ? 1.25 : 0.85) * s,
          0.1
        );
      }

      if (ev.droppedCan) {
        const canColors = [0x00f5d4, 0xffbe0b, 0x3a86ff, 0xff006e];
        for (let i = 0; i < 4; i++) {
          const ang = (i / 4) * Math.PI * 2 + 0.4;
          this.spawnParticle(
            'can',
            weightPos.clone(),
            new THREE.Vector3(Math.cos(ang) * 2.8, 3.6 + Math.random() * 1.4, Math.sin(ang) * 2.8),
            canColors[i % canColors.length],
            1.15,
            9.8,
            1.2 * s,
            0.9 * s
          );
        }
      }

      this.addCameraJuice(isGolden ? 0.14 : 0.05, isGolden ? 2.4 : 0.8);
    } else if (ev.type === 'momentum_bounce') {
      const power = Math.min(2, ev.power);
      this.spawnRing(
        new THREE.Vector3(0, 0.12, 0),
        0x38bdf8,
        0.5 * s,
        (2.2 + power) * s,
        0.4,
        0.1
      );
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        this.spawnParticle(
          'spark',
          new THREE.Vector3(0, 0.35 * s, 0),
          new THREE.Vector3(Math.cos(ang) * 2.8, 1.8 + Math.random(), Math.sin(ang) * 2.8),
          0x38bdf8,
          0.45,
          7.0,
          0.9 * s,
          0.1
        );
      }
      this.addCameraJuice(0.08 * power, -1.2);
    } else if (ev.type === 'drop_crash') {
      const intensity = Math.min(2.2, Math.max(0.6, ev.intensity));
      this.spawnRing(new THREE.Vector3(0, 0.08, 0), 0xff595e, 0.6 * s, 4.2 * s, 0.6, 0);
      for (let i = 0; i < 14; i++) {
        const ang = (i / 14) * Math.PI * 2 + Math.random() * 0.2;
        const spd = 2.0 + Math.random() * 2.5;
        this.spawnParticle(
          'dust',
          new THREE.Vector3(Math.cos(ang) * 0.4, 0.15, Math.sin(ang) * 0.4),
          new THREE.Vector3(Math.cos(ang) * spd, 0.9 + Math.random() * 1.3, Math.sin(ang) * spd),
          0xcbd5e1,
          0.75,
          2.5,
          1.4 * s,
          0.3
        );
      }
      this.addCameraJuice(0.28 * intensity, 3.2);
    } else if (ev.type === 'fever_start') {
      this.spawnRing(new THREE.Vector3(0, 0.25, 0), 0xff7b29, 0.6 * s, 4.5 * s, 0.65, 1.4);
      this.addCameraJuice(0.18, 3.5);
    } else if (ev.type === 'limit_break_start' || ev.type === 'cosmic_victory' || ev.type === 'area_unlocked') {
      // Supernova double shockwave + golden star burst
      this.spawnRing(new THREE.Vector3(0, 0.5 * s, 0), 0xffd166, 0.4 * s, 6.5 * s, 0.85, 0.8);
      this.spawnRing(new THREE.Vector3(0, 1.0 * s, 0), 0x00f5d4, 0.4 * s, 5.2 * s, 0.72, 1.8);
      for (let i = 0; i < 16; i++) {
        const ang = (i / 16) * Math.PI * 2;
        this.spawnParticle(
          'star',
          new THREE.Vector3(0, 1.2 * s, 0),
          new THREE.Vector3(Math.cos(ang) * 5.2, 2.5 + Math.random() * 2.5, Math.sin(ang) * 5.2),
          i % 2 === 0 ? 0xffd166 : 0x00f5d4,
          0.95,
          4.5,
          1.4 * s,
          0.1
        );
      }
      this.addCameraJuice(0.32, 5.2);
    } else if (ev.type === 'mastery_up' || ev.type === 'trial_success') {
      this.spawnRing(new THREE.Vector3(0, 0.2, 0), 0xfde047, 0.5 * s, 3.8 * s, 0.6, 1.5);
      this.addCameraJuice(0.14, 2.2);
    }
  }

  private spawnParticle(
    preferredKind: ParticleKind,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    colorHex: number,
    maxLife: number,
    gravity: number,
    startScale: number,
    endScale: number
  ): void {
    let slot = this.particles.find((p) => !p.active && p.kind === preferredKind);
    if (!slot) {
      slot = this.particles.find((p) => !p.active);
    }
    if (!slot) return;

    slot.active = true;
    slot.life = 0;
    slot.maxLife = maxLife;
    slot.vel.copy(vel);
    slot.rotVel.set((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10);
    slot.gravity = gravity;
    slot.startScale = startScale;
    slot.endScale = endScale;

    slot.mesh.position.copy(pos);
    slot.mesh.scale.setScalar(startScale);
    slot.mesh.visible = true;

    const mat = slot.mesh.material as THREE.MeshStandardMaterial;
    mat.color.setHex(colorHex);
    mat.emissive.setHex(preferredKind === 'dust' ? 0x1e293b : colorHex);
    mat.opacity = 1;
  }

  private spawnRing(
    pos: THREE.Vector3,
    colorHex: number,
    startScale: number,
    endScale: number,
    maxLife: number,
    verticalRise: number
  ): void {
    const slot = this.rings.find((r) => !r.active);
    if (!slot) return;
    slot.active = true;
    slot.life = 0;
    slot.maxLife = maxLife;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.verticalRise = verticalRise;
    slot.mesh.position.copy(pos);
    slot.mesh.scale.setScalar(startScale);
    slot.mesh.visible = true;
    const mat = slot.mesh.material as THREE.MeshBasicMaterial;
    mat.color.setHex(colorHex);
    mat.opacity = 0.95;
  }

  public dispose(): void {
    disposeObject3D(this.group);
    this.glowTex.dispose();
  }
}
