import * as THREE from 'three';

/**
 * Safely disposes all geometries, materials, and non-shared textures
 * within an Object3D hierarchy to prevent GPU memory leaks.
 */
export function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const anyObj = obj as THREE.Object3D & {
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
    };

    if (anyObj.geometry) {
      anyObj.geometry.dispose();
    }

    if (anyObj.material) {
      const mats = Array.isArray(anyObj.material) ? anyObj.material : [anyObj.material];
      for (const mat of mats) {
        disposeMaterial(mat);
      }
    }
  });
}

function disposeMaterial(mat: THREE.Material): void {
  const rec = mat as unknown as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    const val = rec[key];
    if (val instanceof THREE.Texture && !val.userData?.shared) {
      val.dispose();
    }
  }
  mat.dispose();
}

export function createCanvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  options?: { srgb?: boolean; repeatX?: number; repeatY?: number; shared?: boolean }
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    draw(ctx, width, height);
  }
  const tex = new THREE.CanvasTexture(canvas);
  if (options?.srgb !== false) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  if (options?.repeatX || options?.repeatY) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(options.repeatX ?? 1, options.repeatY ?? 1);
  }
  tex.userData = { shared: Boolean(options?.shared) };
  tex.needsUpdate = true;
  return tex;
}

/**
 * Gracefully attempts to load an optional texture URL via THREE.TextureLoader
 * while never throwing or emitting console errors if missing/unavailable.
 */
export function loadOptionalTexture(
  url: string,
  onSuccess: (texture: THREE.Texture) => void,
  options?: { srgb?: boolean; repeatX?: number; repeatY?: number }
): void {
  try {
    const loader = new THREE.TextureLoader();
    loader.load(
      url,
      (tex) => {
        if (!tex || !tex.image) return;
        if (options?.srgb !== false) {
          tex.colorSpace = THREE.SRGBColorSpace;
        }
        if (options?.repeatX || options?.repeatY) {
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
          tex.repeat.set(options.repeatX ?? 1, options.repeatY ?? 1);
        }
        tex.needsUpdate = true;
        onSuccess(tex);
      },
      undefined,
      () => {
        // Silent fallback: procedural CanvasTexture remains active.
      }
    );
  } catch {
    // Silent fallback.
  }
}

export function createGymFloorFallbackTexture(): THREE.CanvasTexture {
  return createCanvasTexture(
    512,
    512,
    (ctx, w, h) => {
      ctx.fillStyle = '#21293a';
      ctx.fillRect(0, 0, w, h);

      const tile = w / 4;
      for (let gx = 0; gx < 4; gx++) {
        for (let gy = 0; gy < 4; gy++) {
          const isAlt = (gx + gy) % 2 === 0;
          ctx.fillStyle = isAlt ? '#273146' : '#1f2738';
          ctx.fillRect(gx * tile + 4, gy * tile + 4, tile - 8, tile - 8);

          ctx.strokeStyle = 'rgba(255, 123, 41, 0.16)';
          ctx.lineWidth = 2;
          ctx.strokeRect(gx * tile + 4, gy * tile + 4, tile - 8, tile - 8);
        }
      }

      // Rubber speckles for crisp floor texture
      for (let i = 0; i < 480; i++) {
        const sx = (i * 97) % w;
        const sy = (i * 193) % h;
        ctx.fillStyle = i % 3 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.14)';
        ctx.fillRect(sx, sy, 3, 3);
      }
    },
    { repeatX: 6, repeatY: 6, shared: true }
  );
}

export function createMuscleAuraFallbackTexture(): THREE.CanvasTexture {
  return createCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      const cx = w / 2;
      const cy = h / 2;
      ctx.clearRect(0, 0, w, h);

      const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, cx);
      grad.addColorStop(0, 'rgba(255, 245, 180, 0.95)');
      grad.addColorStop(0.38, 'rgba(255, 168, 45, 0.55)');
      grad.addColorStop(0.72, 'rgba(76, 201, 240, 0.22)');
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Stylized arcade starburst rays
      ctx.save();
      ctx.translate(cx, cy);
      for (let i = 0; i < 16; i++) {
        ctx.rotate((Math.PI * 2) / 16);
        ctx.beginPath();
        ctx.moveTo(0, -10);
        ctx.lineTo(10, -cx * 0.92);
        ctx.lineTo(-10, -cx * 0.92);
        ctx.closePath();
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 232, 125, 0.32)' : 'rgba(255, 130, 50, 0.2)';
        ctx.fill();
      }
      ctx.restore();
    },
    { shared: true }
  );
}

export function createRadialAlphaMaskTexture(): THREE.CanvasTexture {
  return createCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      const cx = w / 2;
      const cy = h / 2;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, w, h);

      const grad = ctx.createRadialGradient(cx, cy, cx * 0.08, cx, cy, cx * 0.96);
      grad.addColorStop(0.0, '#ffffff');
      grad.addColorStop(0.38, '#d4d4d4');
      grad.addColorStop(0.7, '#555555');
      grad.addColorStop(0.94, '#080808');
      grad.addColorStop(1.0, '#000000');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    },
    { srgb: false, shared: true }
  );
}

export function createEarthSurfaceTexture(): THREE.CanvasTexture {
  return createCanvasTexture(
    512,
    256,
    (ctx, w, h) => {
      const ocean = ctx.createLinearGradient(0, 0, 0, h);
      ocean.addColorStop(0, '#38bdf8');
      ocean.addColorStop(0.2, '#1d4ed8');
      ocean.addColorStop(0.5, '#2563eb');
      ocean.addColorStop(0.8, '#1e40af');
      ocean.addColorStop(1, '#60a5fa');
      ctx.fillStyle = ocean;
      ctx.fillRect(0, 0, w, h);

      // Stylized Neo-Pop continents
      const drawContinent = (points: [number, number][], fill: string) => {
        ctx.beginPath();
        points.forEach(([x, y], idx) => {
          if (idx === 0) ctx.moveTo(x * w, y * h);
          else ctx.lineTo(x * w, y * h);
        });
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#86efac';
        ctx.stroke();
      };

      // Americas
      drawContinent(
        [
          [0.14, 0.18],
          [0.27, 0.16],
          [0.28, 0.34],
          [0.23, 0.48],
          [0.32, 0.56],
          [0.34, 0.78],
          [0.26, 0.86],
          [0.22, 0.62],
          [0.16, 0.44],
        ],
        '#22c55e'
      );

      // Eurasia + Africa
      drawContinent(
        [
          [0.45, 0.2],
          [0.74, 0.15],
          [0.86, 0.28],
          [0.76, 0.46],
          [0.64, 0.44],
          [0.62, 0.64],
          [0.54, 0.82],
          [0.47, 0.62],
          [0.44, 0.42],
        ],
        '#16a34a'
      );

      // Australia / Oceania
      drawContinent(
        [
          [0.76, 0.58],
          [0.89, 0.56],
          [0.91, 0.72],
          [0.78, 0.74],
        ],
        '#4ade80'
      );

      // Polar ice caps
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, 0, w, h * 0.1);
      ctx.fillRect(0, h * 0.9, w, h * 0.1);
    },
    { shared: true }
  );
}

export function createCloudLayerTexture(): THREE.CanvasTexture {
  return createCanvasTexture(
    512,
    256,
    (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      const bands = [
        [0.12, 0.28, 70, 18],
        [0.35, 0.22, 90, 16],
        [0.62, 0.36, 110, 20],
        [0.82, 0.26, 68, 16],
        [0.22, 0.58, 96, 18],
        [0.52, 0.64, 88, 22],
        [0.78, 0.72, 102, 18],
      ];
      for (const [fx, fy, rx, ry] of bands) {
        ctx.beginPath();
        ctx.ellipse(fx * w, fy * h, rx, ry, 0.15, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    { shared: true }
  );
}

export function createMoonSurfaceTexture(): THREE.CanvasTexture {
  return createCanvasTexture(
    512,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(0, 0, w, h);

      // Mare patches
      const maria = [
        [0.28, 0.36, 52, 40],
        [0.54, 0.44, 68, 48],
        [0.76, 0.32, 46, 36],
        [0.42, 0.68, 56, 32],
      ];
      ctx.fillStyle = '#94a3b8';
      for (const [mx, my, rx, ry] of maria) {
        ctx.beginPath();
        ctx.ellipse(mx * w, my * h, rx, ry, 0.2, 0, Math.PI * 2);
        ctx.fill();
      }

      // Stylized craters
      for (let i = 0; i < 28; i++) {
        const cx = ((i * 83 + 29) % 100) * 0.01 * w;
        const cy = ((i * 59 + 17) % 80 + 10) * 0.01 * h;
        const r = 8 + (i % 5) * 4;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = '#64748b';
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = '#f1f5f9';
        ctx.stroke();
      }
    },
    { shared: true }
  );
}

export function createSunSurfaceTexture(): THREE.CanvasTexture {
  return createCanvasTexture(
    512,
    256,
    (ctx, w, h) => {
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#ff8800');
      grad.addColorStop(0.5, '#ffbb00');
      grad.addColorStop(1, '#ff6600');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      for (let i = 0; i < 42; i++) {
        const x = ((i * 71) % 100) * 0.01 * w;
        const y = ((i * 43) % 100) * 0.01 * h;
        const r = 12 + (i % 6) * 6;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 245, 160, 0.55)' : 'rgba(255, 72, 0, 0.45)';
        ctx.fill();
      }
    },
    { shared: true }
  );
}

export function createSkyscraperWindowTexture(): THREE.CanvasTexture {
  return createCanvasTexture(
    256,
    512,
    (ctx, w, h) => {
      ctx.fillStyle = '#182438';
      ctx.fillRect(0, 0, w, h);
      const cols = 8;
      const rows = 24;
      const cw = w / cols;
      const ch = h / rows;

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const seed = (r * 31 + c * 17) % 11;
          if (seed < 4) ctx.fillStyle = '#38bdf8';
          else if (seed < 7) ctx.fillStyle = '#fde047';
          else if (seed === 7) ctx.fillStyle = '#00f5d4';
          else ctx.fillStyle = '#253552';
          ctx.fillRect(c * cw + 5, r * ch + 4, cw - 10, ch - 8);
        }
      }
    },
    { shared: true }
  );
}

export function createSaturnRingTexture(): THREE.CanvasTexture {
  return createCanvasTexture(
    256,
    32,
    (ctx, w, h) => {
      const grad = ctx.createLinearGradient(0, 0, w, 0);
      grad.addColorStop(0.0, 'rgba(254, 243, 199, 0.0)');
      grad.addColorStop(0.15, 'rgba(253, 230, 138, 0.85)');
      grad.addColorStop(0.32, 'rgba(217, 119, 6, 0.5)');
      grad.addColorStop(0.45, 'rgba(254, 249, 195, 0.92)');
      grad.addColorStop(0.56, 'rgba(40, 25, 15, 0.12)'); // Cassini division!
      grad.addColorStop(0.65, 'rgba(252, 211, 77, 0.88)');
      grad.addColorStop(0.88, 'rgba(245, 158, 11, 0.65)');
      grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    },
    { shared: true }
  );
}

export function createGlowSpriteTexture(): THREE.CanvasTexture {
  return createCanvasTexture(
    64,
    64,
    (ctx, w, h) => {
      const grad = ctx.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
      grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
      grad.addColorStop(0.35, 'rgba(255, 255, 255, 0.72)');
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    },
    { shared: true }
  );
}

export function createShopFacadeTexture(
  wallHex: string,
  accentHex: string,
  signLabel: string
): THREE.CanvasTexture {
  return createCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = wallHex;
    ctx.fillRect(0, 0, w, h);

    // Subtle horizontal siding / brickwork lines
    ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
    for (let y = 16; y < h; y += 22) {
      ctx.fillRect(0, y, w, 2);
    }

    // Upper floor lit apartment/office windows
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 3; col++) {
        const wx = 24 + col * 74;
        const wy = 24 + row * 56;
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(wx - 3, wy - 3, 52, 38);
        ctx.fillStyle = (row + col) % 2 === 0 ? '#fde68a' : '#7dd3fc';
        ctx.fillRect(wx, wy, 46, 32);
        ctx.fillStyle = 'rgba(255,255,255,0.4)';
        ctx.fillRect(wx + 4, wy + 4, 14, 24);
      }
    }

    // Signboard strip
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(14, 138, w - 28, 30);
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 3;
    ctx.strokeRect(14, 138, w - 28, 30);
    ctx.fillStyle = '#fef08a';
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(signLabel, w / 2, 159);

    // Ground floor glowing shop display window & entrance
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(20, 180, 130, 66);
    const shopGlow = ctx.createLinearGradient(0, 180, 0, 246);
    shopGlow.addColorStop(0, '#fef9c3');
    shopGlow.addColorStop(1, accentHex);
    ctx.fillStyle = shopGlow;
    ctx.fillRect(25, 185, 120, 56);

    ctx.fillStyle = '#1e293b';
    ctx.fillRect(172, 182, 58, 72);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(180, 190, 42, 36);
  });
}

export function createContainerTexture(baseHex: string, code: string): THREE.CanvasTexture {
  return createCanvasTexture(256, 128, (ctx, w, h) => {
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, w, h);

    // Corrugated steel vertical ribs
    for (let x = 0; x < w; x += 12) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
      ctx.fillRect(x, 6, 4, h - 12);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.fillRect(x + 4, 6, 3, h - 12);
    }

    // Top & bottom structural rails
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fillRect(0, 0, w, 8);
    ctx.fillRect(0, h - 8, w, 8);

    // Stencil cargo plate & hazard stripes
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.fillRect(22, 22, 112, 36);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 16px monospace';
    ctx.fillText(code, 30, 46);

    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(w - 58, h - 30, 42, 12);
  });
}

export function createSpiralGalaxyDiscTexture(): THREE.CanvasTexture {
  return createCanvasTexture(
    512,
    512,
    (ctx, w, h) => {
      const cx = w / 2;
      const cy = h / 2;
      ctx.clearRect(0, 0, w, h);

      // Soft outer violet-cyan nebula halo
      const outerGrad = ctx.createRadialGradient(cx, cy, 12, cx, cy, cx * 0.96);
      outerGrad.addColorStop(0.0, 'rgba(255, 248, 210, 0.95)');
      outerGrad.addColorStop(0.18, 'rgba(250, 204, 21, 0.72)');
      outerGrad.addColorStop(0.42, 'rgba(192, 132, 252, 0.44)');
      outerGrad.addColorStop(0.72, 'rgba(56, 189, 248, 0.22)');
      outerGrad.addColorStop(1.0, 'rgba(15, 23, 42, 0.0)');
      ctx.fillStyle = outerGrad;
      ctx.fillRect(0, 0, w, h);

      // 3 crisp logarithmic spiral nebula arms
      const arms = 3;
      for (let arm = 0; arm < arms; arm++) {
        const baseAngle = (arm / arms) * Math.PI * 2;
        for (let step = 0; step < 90; step++) {
          const t = step / 90;
          const r = 18 + Math.pow(t, 0.85) * (cx * 0.82);
          const ang = baseAngle + t * Math.PI * 2.15;
          const px = cx + Math.cos(ang) * r;
          const py = cy + Math.sin(ang) * r;
          const blobR = (1 - t * 0.45) * 28;

          const armGrad = ctx.createRadialGradient(px, py, 1, px, py, blobR);
          if (t < 0.3) {
            armGrad.addColorStop(0, 'rgba(254, 240, 138, 0.55)');
            armGrad.addColorStop(1, 'rgba(254, 240, 138, 0)');
          } else if (t < 0.65) {
            armGrad.addColorStop(0, 'rgba(216, 180, 254, 0.48)');
            armGrad.addColorStop(1, 'rgba(168, 85, 247, 0)');
          } else {
            armGrad.addColorStop(0, 'rgba(56, 189, 248, 0.45)');
            armGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
          }
          ctx.fillStyle = armGrad;
          ctx.beginPath();
          ctx.arc(px, py, blobR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    },
    { shared: true }
  );
}
