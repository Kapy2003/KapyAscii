// Zero-asset procedural looping scene (4s exact period) rendered into an offscreen canvas.
export const DEMO_DURATION = 4;
export const DEMO_WIDTH = 220;
export const DEMO_HEIGHT = 140;

let imageData: ImageData | null = null;

function clamp(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/**
 * Renders a smooth, high-contrast rotating sculptural torus with subtle
 * cool-slate / warm-bone studio lighting so Mono, Color, Blocks, Braille,
 * and Phrase modes all read crisply on first load.
 */
export function renderDemoFrame(ctx: CanvasRenderingContext2D, timeSeconds: number): void {
  if (!imageData || imageData.width !== DEMO_WIDTH || imageData.height !== DEMO_HEIGHT) {
    imageData = ctx.createImageData(DEMO_WIDTH, DEMO_HEIGHT);
  }
  const data = imageData.data;
  const phase = ((timeSeconds % DEMO_DURATION) / DEMO_DURATION) * Math.PI * 2;

  const cosA = Math.cos(phase);
  const sinA = Math.sin(phase);
  const cosB = Math.cos(phase * 0.5 + 0.55);
  const sinB = Math.sin(phase * 0.5 + 0.55);

  // Subtle key & rim lights for clean sculptural contrast.
  const lx = 0.62;
  const ly = -0.58;
  const lz = 0.53;
  const rx = -0.7;
  const ry = 0.25;
  const rz = 0.66;

  const aspect = DEMO_WIDTH / DEMO_HEIGHT;
  const R = 1.08;
  const r = 0.47;
  const camZ = 2.72;

  const sdf = (x: number, y: number, z: number): number => {
    const qx = Math.hypot(x, z) - R;
    const angle = Math.atan2(z, x);
    const ripple = Math.sin(angle * 3 + phase) * 0.055;
    return Math.hypot(qx, y) - (r + ripple);
  };

  for (let py = 0; py < DEMO_HEIGHT; py++) {
    const ny = (1 - (2 * (py + 0.5)) / DEMO_HEIGHT) * 1.1;
    for (let px = 0; px < DEMO_WIDTH; px++) {
      const nx = (((2 * (px + 0.5)) / DEMO_WIDTH) - 1) * 1.1 * aspect;

      // Subtle architectural backdrop halo so empty areas carry depth.
      const rad = Math.hypot(nx, ny);
      let outR = 7 + Math.max(0, 1 - rad * 0.62) * 14;
      let outG = 8 + Math.max(0, 1 - rad * 0.62) * 16;
      let outB = 10 + Math.max(0, 1 - rad * 0.62) * 20;

      const invLen = 1 / Math.hypot(nx, ny, -1.9);
      const ddx = nx * invLen;
      const ddy = ny * invLen;
      const ddz = -1.9 * invLen;

      let t = 0.7;
      let hit = false;
      let hx = 0;
      let hy = 0;
      let hz = 0;

      for (let s = 0; s < 32; s++) {
        const wx = ddx * t;
        const wy = ddy * t;
        const wz = camZ + ddz * t;

        // Rotate into torus local space (X then Y).
        const y1 = wy * cosB - wz * sinB;
        const z1 = wy * sinB + wz * cosB;
        const x2 = wx * cosA + z1 * sinA;
        const z2 = -wx * sinA + z1 * cosA;

        const dist = sdf(x2, y1, z2);
        if (dist < 0.004) {
          hit = true;
          hx = x2;
          hy = y1;
          hz = z2;
          break;
        }
        t += dist * 0.72;
        if (t > 6.5) break;
      }

      if (hit) {
        // Finite-difference normal matches rippled surface smoothly.
        const eps = 0.004;
        let nnx = sdf(hx + eps, hy, hz) - sdf(hx - eps, hy, hz);
        let nny = sdf(hx, hy + eps, hz) - sdf(hx, hy - eps, hz);
        let nnz = sdf(hx, hy, hz + eps) - sdf(hx, hy, hz - eps);
        const nLen = Math.max(0.0001, Math.hypot(nnx, nny, nnz));
        nnx /= nLen;
        nny /= nLen;
        nnz /= nLen;

        // Rotate normal back into world space.
        const wx1 = nnx * cosA - nnz * sinA;
        const wz1 = nnx * sinA + nnz * cosA;
        const wy2 = nny * cosB + wz1 * sinB;
        const wz2 = -nny * sinB + wz1 * cosB;

        const diff = Math.max(0, wx1 * lx + wy2 * ly + wz2 * lz);
        const spec = Math.pow(Math.max(0, wx1 * 0.35 + wy2 * -0.4 + wz2 * 0.85), 14);
        const rim = Math.pow(Math.max(0, 1 - Math.abs(wz2)), 2.2) * Math.max(0, wx1 * rx + wy2 * ry + wz2 * rz + 0.45);
        const band = 0.5 + 0.5 * Math.sin(Math.atan2(hz, hx) * 4 + phase * 2 + hy * 4);

        const shade = 0.1 + diff * 0.82 + spec * 0.65 + rim * 0.55;
        // Restrained editorial duotone: warm bone highlights, cool slate shadows.
        outR = clamp(shade * (215 + band * 34) + rim * 55);
        outG = clamp(shade * (206 + band * 26) + spec * 28);
        outB = clamp(shade * (198 - band * 34) + rim * 95 + (1 - diff) * 28);
      }

      const idx = (py * DEMO_WIDTH + px) * 4;
      data[idx] = outR;
      data[idx + 1] = outG;
      data[idx + 2] = outB;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(imageData, 0, 0);
}
