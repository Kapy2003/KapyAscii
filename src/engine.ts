export type AsciiMode = 'mono' | 'color' | 'blocks' | 'braille' | 'phrase';
export type RampId = 'standard' | 'dense' | 'minimal';
export type DetailMode = 'none' | 'bayer' | 'edge';
export type FramePreset = 'original' | '1:1' | '9:16' | '16:9';
export type FontChoice = 'jetbrains' | 'ibm' | 'system';

export interface RenderSettings {
  mode: AsciiMode;
  ramp: RampId;
  useColor: boolean;
  phrase: string;
  phraseCutoff: number; // 0..0.9
  cols: number;
  contrast: number; // -100..100
  brightness: number; // -100..100
  saturation: number; // 0..200 (%)
  invert: boolean;
  detail: DetailMode;
  background: string;
  tint: string;
  font: FontChoice;
  fontSize: number;
  tracking: number;
  leading: number;
  frame: FramePreset;
  pngScale: 1 | 2;
  videoMaxEdge: 720 | 1080;
}

export const DEFAULT_SETTINGS: RenderSettings = {
  mode: 'color',
  ramp: 'standard',
  useColor: true,
  phrase: 'kapascii ',
  phraseCutoff: 0.14,
  cols: 110,
  contrast: 18,
  brightness: 0,
  saturation: 115,
  invert: false,
  detail: 'none',
  background: '#0a0a0a',
  tint: '#ededec',
  font: 'jetbrains',
  fontSize: 12,
  tracking: 0,
  leading: 1.0,
  frame: 'original',
  pngScale: 1,
  videoMaxEdge: 1080,
};

export const RAMPS: Record<RampId, string> = {
  standard: ' .:-=+*#%@',
  dense: " .'`^\",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$",
  minimal: ' .-+*#',
};

const SHADE_RAMP = ' ░▒▓█';

export const FONT_STACKS: Record<FontChoice, string> = {
  jetbrains: '"JetBrains Mono", ui-monospace, "Cascadia Mono", "SFMono-Regular", Consolas, monospace',
  ibm: '"IBM Plex Mono", ui-monospace, "Cascadia Mono", "SFMono-Regular", Consolas, monospace',
  system: 'ui-monospace, "Cascadia Mono", "SFMono-Regular", Consolas, "Liberation Mono", monospace',
};

// Normalized Bayer 4x4 ordered threshold matrix (-0.5..+0.5)
const BAYER_4X4 = [
  0 / 16 - 0.5, 8 / 16 - 0.5, 2 / 16 - 0.5, 10 / 16 - 0.5,
  12 / 16 - 0.5, 4 / 16 - 0.5, 14 / 16 - 0.5, 6 / 16 - 0.5,
  3 / 16 - 0.5, 11 / 16 - 0.5, 1 / 16 - 0.5, 9 / 16 - 0.5,
  15 / 16 - 0.5, 7 / 16 - 0.5, 13 / 16 - 0.5, 5 / 16 - 0.5,
];

// Unicode Braille bit positions by [row][col]
const BRAILLE_BITS: readonly (readonly [number, number])[] = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
];

export interface FrameLayout {
  outW: number;
  outH: number;
  drawX: number;
  drawY: number;
  drawW: number;
  drawH: number;
}

export interface AsciiFrame {
  cols: number;
  rows: number;
  chars: string[];
  /** Parallel plain-text glyph override for dual-color half-blocks when exporting .txt. */
  textChars: string[] | null;
  /** Packed RGB bytes (length cols * rows * 3). */
  fg: Uint8Array;
  /** Packed RGB bytes for cell backgrounds (half-block color mode). */
  bg: Uint8Array | null;
  /** 1 when cell uses `bg` fill. */
  hasBg: Uint8Array | null;
  /** True when every cell shares `settings.tint` and has no per-cell background. */
  uniformTint: boolean;
}

export interface CellMetrics {
  cellW: number;
  cellH: number;
  glyphW: number;
  fontString: string;
}

export function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function parseHexColor(hex: string, fallback: [number, number, number] = [10, 10, 10]): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return fallback;
}

function even(n: number): number {
  return Math.max(2, Math.floor(n / 2) * 2);
}

/**
 * Computes output canvas size and centered contain rectangle.
 * Output width/height are forced even for H.264 WebCodecs compatibility.
 */
export function computeFrameLayout(
  srcW: number,
  srcH: number,
  preset: FramePreset,
  maxEdge: number,
): FrameLayout {
  const safeSrcW = Math.max(1, srcW);
  const safeSrcH = Math.max(1, srcH);
  const srcRatio = safeSrcW / safeSrcH;

  let targetRatio = srcRatio;
  if (preset === '1:1') targetRatio = 1;
  else if (preset === '9:16') targetRatio = 9 / 16;
  else if (preset === '16:9') targetRatio = 16 / 9;

  let outW: number;
  let outH: number;
  if (targetRatio >= 1) {
    outW = even(maxEdge);
    outH = even(maxEdge / targetRatio);
  } else {
    outH = even(maxEdge);
    outW = even(maxEdge * targetRatio);
  }

  let drawW: number;
  let drawH: number;
  if (srcRatio > targetRatio) {
    drawW = outW;
    drawH = Math.max(1, Math.round(outW / srcRatio));
  } else {
    drawH = outH;
    drawW = Math.max(1, Math.round(outH * srcRatio));
  }

  return {
    outW,
    outH,
    drawX: Math.round((outW - drawW) / 2),
    drawY: Math.round((outH - drawH) / 2),
    drawW,
    drawH,
  };
}

export function getSampleDimensions(mode: AsciiMode, useColor: boolean, cols: number, rows: number): { w: number; h: number } {
  if (mode === 'braille') return { w: cols * 2, h: rows * 4 };
  if (mode === 'blocks' && useColor) return { w: cols, h: rows * 2 };
  return { w: cols, h: rows };
}

export function computeRowCount(drawW: number, drawH: number, cols: number, cellW: number, cellH: number): number {
  if (drawW <= 0 || drawH <= 0 || cellW <= 0 || cellH <= 0) return 1;
  return Math.max(1, Math.round((drawH / drawW) * cols * (cellW / cellH)));
}

export function measureCell(ctx: CanvasRenderingContext2D, settings: RenderSettings): CellMetrics {
  const fontString = `${settings.fontSize}px ${FONT_STACKS[settings.font]}`;
  ctx.font = fontString;
  const glyphW = Math.max(1, ctx.measureText('M').width);
  const cellW = Math.max(1, glyphW + settings.tracking);
  const cellH = Math.max(1, settings.fontSize * settings.leading);
  return { cellW, cellH, glyphW, fontString };
}

/**
 * Applies contrast, brightness, invert, and saturation to raw RGBA bytes.
 * Returns graded RGB bytes plus Rec. 709 luminance in [0, 1].
 */
export function gradeBuffer(
  pixels: Uint8ClampedArray,
  w: number,
  h: number,
  settings: RenderSettings,
): { rgb: Uint8Array; lum: Float32Array } {
  const count = w * h;
  const rgb = new Uint8Array(count * 3);
  const lum = new Float32Array(count);

  const c = Math.max(-255, Math.min(255, settings.contrast * 2.55));
  const factor = (259 * (c + 255)) / (255 * (259 - c));
  const bright = settings.brightness * 1.6;
  const sat = Math.max(0, settings.saturation / 100);
  const inv = settings.invert;

  for (let i = 0; i < count; i++) {
    const p4 = i * 4;
    const p3 = i * 3;
    const alpha = pixels[p4 + 3] / 255;

    let r = pixels[p4] * alpha;
    let g = pixels[p4 + 1] * alpha;
    let b = pixels[p4 + 2] * alpha;

    r = factor * (r - 128) + 128 + bright;
    g = factor * (g - 128) + 128 + bright;
    b = factor * (b - 128) + 128 + bright;

    r = r < 0 ? 0 : r > 255 ? 255 : r;
    g = g < 0 ? 0 : g > 255 ? 255 : g;
    b = b < 0 ? 0 : b > 255 ? 255 : b;

    if (inv) {
      r = 255 - r;
      g = 255 - g;
      b = 255 - b;
    }

    const baseLum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (sat !== 1) {
      r = baseLum + (r - baseLum) * sat;
      g = baseLum + (g - baseLum) * sat;
      b = baseLum + (b - baseLum) * sat;
    }

    const cr = clampByte(r);
    const cg = clampByte(g);
    const cb = clampByte(b);
    rgb[p3] = cr;
    rgb[p3 + 1] = cg;
    rgb[p3 + 2] = cb;
    lum[i] = clamp01(baseLum / 255);
  }

  if (settings.detail === 'edge' && w >= 3 && h >= 3) {
    const boosted = new Float32Array(lum);
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const tl = lum[row - w + x - 1];
        const tc = lum[row - w + x];
        const tr = lum[row - w + x + 1];
        const ml = lum[row + x - 1];
        const mr = lum[row + x + 1];
        const bl = lum[row + w + x - 1];
        const bc = lum[row + w + x];
        const br = lum[row + w + x + 1];
        const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
        const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
        const mag = Math.min(1, Math.hypot(gx, gy) * 1.1);
        boosted[row + x] = clamp01(lum[row + x] + mag * 0.55);
      }
    }
    return { rgb, lum: boosted };
  }

  return { rgb, lum };
}

function ditherOffset(x: number, y: number, detail: DetailMode): number {
  return detail === 'bayer' ? BAYER_4X4[(y & 3) * 4 + (x & 3)] * 0.22 : 0;
}

function pickRampChar(ramp: string, value: number): string {
  const idx = Math.min(ramp.length - 1, Math.max(0, Math.round(clamp01(value) * (ramp.length - 1))));
  return ramp[idx];
}

export function isColorActive(settings: RenderSettings): boolean {
  return settings.mode === 'color' || (settings.mode !== 'mono' && settings.useColor);
}

const graphemeSegmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

/** Splits text into user-perceived grapheme clusters so Indic/Arabic/Thai marks never orphan. */
export function segmentGraphemes(text: string): string[] {
  if (!graphemeSegmenter) return Array.from(text);
  return Array.from(graphemeSegmenter.segment(text), (s) => s.segment);
}

/** Collapses line breaks and tabs so Canvas 2D never renders missing-glyph boxes in Phrase mode. */
export function sanitizePhrase(raw: string): string {
  const cleaned = raw.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ');
  return cleaned.length > 0 ? cleaned : 'kapascii ';
}

/**
 * Pure ASCII frame builder.
 * `pixels` dimensions must match `getSampleDimensions(settings.mode, settings.useColor, cols, rows)`.
 */
export function buildAsciiFrame(
  pixels: Uint8ClampedArray,
  cols: number,
  rows: number,
  settings: RenderSettings,
): AsciiFrame {
  const { w, h } = getSampleDimensions(settings.mode, settings.useColor, cols, rows);
  const { rgb, lum } = gradeBuffer(pixels, w, h, settings);

  const cellCount = cols * rows;
  const chars = new Array<string>(cellCount);
  const fg = new Uint8Array(cellCount * 3);
  const tintRgb = parseHexColor(settings.tint, [237, 237, 236]);
  const bgRgb = parseHexColor(settings.background, [10, 10, 10]);

  if (settings.mode === 'mono' || settings.mode === 'color') {
    const ramp = settings.mode === 'color' ? RAMPS.standard : RAMPS[settings.ramp];
    const isColor = settings.mode === 'color';
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        const p3 = i * 3;
        const v = lum[i] + ditherOffset(x, y, settings.detail);
        chars[i] = pickRampChar(ramp, v);
        if (isColor) {
          fg[p3] = rgb[p3];
          fg[p3 + 1] = rgb[p3 + 1];
          fg[p3 + 2] = rgb[p3 + 2];
        } else {
          fg[p3] = tintRgb[0];
          fg[p3 + 1] = tintRgb[1];
          fg[p3 + 2] = tintRgb[2];
        }
      }
    }
    return { cols, rows, chars, textChars: null, fg, bg: null, hasBg: null, uniformTint: !isColor };
  }

  if (settings.mode === 'blocks') {
    if (!settings.useColor) {
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = y * cols + x;
          const p3 = i * 3;
          chars[i] = pickRampChar(SHADE_RAMP, lum[i] + ditherOffset(x, y, settings.detail));
          fg[p3] = tintRgb[0];
          fg[p3 + 1] = tintRgb[1];
          fg[p3 + 2] = tintRgb[2];
        }
      }
      return { cols, rows, chars, textChars: null, fg, bg: null, hasBg: null, uniformTint: true };
    }

    // Dual-color half-blocks: 2 vertical pixels per cell using '▀'.
    const bg = new Uint8Array(cellCount * 3);
    const hasBg = new Uint8Array(cellCount);
    const textChars = new Array<string>(cellCount);
    for (let y = 0; y < rows; y++) {
      const topRow = y * 2 * w;
      const botRow = (y * 2 + 1) * w;
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        const p3 = i * 3;
        const top = topRow + x;
        const bot = botRow + x;
        const t3 = top * 3;
        const b3 = bot * 3;
        chars[i] = '▀';
        fg[p3] = rgb[t3];
        fg[p3 + 1] = rgb[t3 + 1];
        fg[p3 + 2] = rgb[t3 + 2];
        bg[p3] = rgb[b3];
        bg[p3 + 1] = rgb[b3 + 1];
        bg[p3 + 2] = rgb[b3 + 2];
        hasBg[i] = 1;
        // Plain .txt has no ANSI colors, so serialize as shade blocks.
        const avgLum = (lum[top] + lum[bot]) * 0.5 + ditherOffset(x, y, settings.detail);
        textChars[i] = pickRampChar(SHADE_RAMP, avgLum);
      }
    }
    return { cols, rows, chars, textChars, fg, bg, hasBg, uniformTint: false };
  }

  if (settings.mode === 'braille') {
    const threshold = 0.42;
    for (let cy = 0; cy < rows; cy++) {
      for (let cx = 0; cx < cols; cx++) {
        const i = cy * cols + cx;
        const p3 = i * 3;
        let mask = 0;
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let litCount = 0;

        for (let dy = 0; dy < 4; dy++) {
          const sy = cy * 4 + dy;
          const rowBase = sy * w;
          for (let dx = 0; dx < 2; dx++) {
            const sx = cx * 2 + dx;
            const sIdx = rowBase + sx;
            const v = lum[sIdx] + ditherOffset(sx, sy, settings.detail);
            if (v >= threshold) {
              mask |= BRAILLE_BITS[dy][dx];
              if (settings.useColor) {
                const s3 = sIdx * 3;
                rSum += rgb[s3];
                gSum += rgb[s3 + 1];
                bSum += rgb[s3 + 2];
                litCount++;
              }
            }
          }
        }

        chars[i] = String.fromCharCode(0x2800 + mask);
        if (settings.useColor && litCount > 0) {
          fg[p3] = clampByte(rSum / litCount);
          fg[p3 + 1] = clampByte(gSum / litCount);
          fg[p3 + 2] = clampByte(bSum / litCount);
        } else if (settings.useColor) {
          fg[p3] = bgRgb[0];
          fg[p3 + 1] = bgRgb[1];
          fg[p3 + 2] = bgRgb[2];
        } else {
          fg[p3] = tintRgb[0];
          fg[p3 + 1] = tintRgb[1];
          fg[p3 + 2] = tintRgb[2];
        }
      }
    }
    return { cols, rows, chars, textChars: null, fg, bg: null, hasBg: null, uniformTint: !settings.useColor };
  }

  // Phrase mode: keep words/sentences intact and randomize horizontal positions deterministically.
  chars.fill(' ');
  const raw = settings.phrase.trim();
  const lines = raw
    ? raw
        .split(/\r?\n/)
        .map((line) => line.replace(/\t+/g, ' ').replace(/ {2,}/g, ' ').trim())
        .filter((line) => line.length > 0)
    : [];
  const rawParts =
    lines.length === 0 ? ['kapascii'] : lines.length > 1 || lines[0].length <= 48 ? lines : lines[0].split(/\s+/);
  const tokens = rawParts.map((part) => segmentGraphemes(part)).filter((g) => g.length > 0);

  const hash = (a: number, b: number): number => {
    let h = (Math.imul(a + 1, 374761393) + Math.imul(b + 1, 668265263)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return (h ^ (h >>> 16)) >>> 0;
  };

  const cutoff = clamp01(settings.phraseCutoff);
  const span = Math.max(0.05, 1 - cutoff);
  for (let y = 0; y < rows; y++) {
    const first = tokens[hash(0, y) % tokens.length];
    const startX = first.length < cols ? hash(1, y) % Math.max(1, Math.min(cols - first.length, first.length + 6)) : 0;
    let x = startX;
    let firstPass = true;
    while (x < cols) {
      const tok = firstPass ? first : tokens[hash(x, y + 7) % tokens.length];
      firstPass = false;
      const drawX = tok.length >= cols ? 0 : x;
      if (tok.length < cols && drawX + tok.length > cols) break;
      const count = Math.min(tok.length, cols);
      for (let k = 0; k < count; k++) {
        const cx = drawX + k;
        const i = y * cols + cx;
        const p3 = i * 3;
        const v = clamp01(lum[i] + ditherOffset(cx, y, settings.detail));
        if (v < cutoff) {
          fg[p3] = bgRgb[0];
          fg[p3 + 1] = bgRgb[1];
          fg[p3 + 2] = bgRgb[2];
          continue;
        }
        chars[i] = tok[k];
        const shade = Math.min(1, Math.max(0.18, (v - cutoff) / span));
        const baseR = settings.useColor ? rgb[p3] : tintRgb[0];
        const baseG = settings.useColor ? rgb[p3 + 1] : tintRgb[1];
        const baseB = settings.useColor ? rgb[p3 + 2] : tintRgb[2];
        fg[p3] = clampByte(bgRgb[0] + (baseR - bgRgb[0]) * shade);
        fg[p3 + 1] = clampByte(bgRgb[1] + (baseG - bgRgb[1]) * shade);
        fg[p3 + 2] = clampByte(bgRgb[2] + (baseB - bgRgb[2]) * shade);
      }
      if (tok.length >= cols) break;
      x = drawX + tok.length + 1 + (hash(drawX + 3, y + 13) % 4);
    }
  }
  return { cols, rows, chars, textChars: null, fg, bg: null, hasBg: null, uniformTint: false };
}

export function frameToText(frame: AsciiFrame): string {
  const source = frame.textChars ?? frame.chars;
  const lines = new Array<string>(frame.rows);
  for (let y = 0; y < frame.rows; y++) {
    const start = y * frame.cols;
    lines[y] = source.slice(start, start + frame.cols).join('');
  }
  return lines.join('\n');
}

export function drawAsciiFrame(
  ctx: CanvasRenderingContext2D,
  frame: AsciiFrame,
  settings: RenderSettings,
  metrics: CellMetrics,
  outW: number,
  outH: number,
  drawX: number,
  drawY: number,
  drawW: number,
  drawH: number,
): void {
  ctx.fillStyle = settings.background;
  ctx.fillRect(0, 0, outW, outH);

  ctx.font = metrics.fontString;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';

  const gridW = frame.cols * metrics.cellW;
  const gridH = frame.rows * metrics.cellH;
  const originX = drawX + (drawW - gridW) / 2;
  const originY = drawY + (drawH - gridH) / 2;

  if (frame.uniformTint && settings.tracking === 0 && settings.mode === 'mono') {
    ctx.fillStyle = settings.tint;
    for (let y = 0; y < frame.rows; y++) {
      const start = y * frame.cols;
      const line = frame.chars.slice(start, start + frame.cols).join('');
      ctx.fillText(line, originX, originY + y * metrics.cellH);
    }
    return;
  }

  let lastStyle = '';
  const hasBg = frame.hasBg;
  const bg = frame.bg;

  if (hasBg && bg) {
    // Slightly overlap rects by 0.6px to prevent subpixel hairlines between rows.
    const rw = metrics.cellW + 0.6;
    const rh = metrics.cellH + 0.6;
    for (let y = 0; y < frame.rows; y++) {
      const py = originY + y * metrics.cellH;
      for (let x = 0; x < frame.cols; x++) {
        const i = y * frame.cols + x;
        if (!hasBg[i]) continue;
        const p3 = i * 3;
        const style = `rgb(${bg[p3]},${bg[p3 + 1]},${bg[p3 + 2]})`;
        if (style !== lastStyle) {
          ctx.fillStyle = style;
          lastStyle = style;
        }
        ctx.fillRect(originX + x * metrics.cellW - 0.2, py - 0.2, rw, rh);
      }
    }
  }

  for (let y = 0; y < frame.rows; y++) {
    const py = originY + y * metrics.cellH;
    for (let x = 0; x < frame.cols; x++) {
      const i = y * frame.cols + x;
      const ch = frame.chars[i];
      if (ch === ' ' || ch === '\u2800') continue;
      const p3 = i * 3;
      const style = `rgb(${frame.fg[p3]},${frame.fg[p3 + 1]},${frame.fg[p3 + 2]})`;
      if (style !== lastStyle) {
        ctx.fillStyle = style;
        lastStyle = style;
      }
      ctx.fillText(ch, originX + x * metrics.cellW, py);
    }
  }
}

export interface RenderedOutput {
  frame: AsciiFrame;
  layout: FrameLayout;
}

/**
 * Shared render pipeline used identically by live preview and PNG/GIF/WebM/MP4 export.
 * Scales typography proportionally when natural dimensions exceed `maxEdge`.
 */
export function renderSourceToCanvas(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  settings: RenderSettings,
  targetCanvas: HTMLCanvasElement,
  samplerCanvas: HTMLCanvasElement,
  maxEdge: number,
  scaleFactor = 1,
): RenderedOutput {
  const ctx = targetCanvas.getContext('2d', { alpha: false });
  const sCtx = samplerCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || !sCtx) {
    throw new Error('Canvas 2D context unavailable');
  }

  let effectiveSettings: RenderSettings =
    scaleFactor === 1
      ? settings
      : {
          ...settings,
          fontSize: Math.max(4, settings.fontSize * scaleFactor),
          tracking: settings.tracking * scaleFactor,
        };
  let metrics = measureCell(ctx, effectiveSettings);

  // Derive natural output box from Columns + Font Size + Tracking so every slider scales cleanly.
  const srcRatio = Math.max(1, srcW) / Math.max(1, srcH);
  const presetRatio =
    settings.frame === '1:1'
      ? 1
      : settings.frame === '9:16'
        ? 9 / 16
        : settings.frame === '16:9'
          ? 16 / 9
          : srcRatio;

  const gridPixelW = settings.cols * metrics.cellW;
  const naturalOutW = srcRatio > presetRatio ? gridPixelW : gridPixelW * (presetRatio / srcRatio);
  const naturalOutH = naturalOutW / presetRatio;
  const naturalMax = Math.max(naturalOutW, naturalOutH);

  let targetMax = Math.max(64, naturalMax);
  if (naturalMax > maxEdge) {
    const capScale = maxEdge / naturalMax;
    targetMax = maxEdge;
    effectiveSettings = {
      ...effectiveSettings,
      fontSize: Math.max(4, effectiveSettings.fontSize * capScale),
      tracking: effectiveSettings.tracking * capScale,
    };
    metrics = measureCell(ctx, effectiveSettings);
  }

  const layout = computeFrameLayout(srcW, srcH, settings.frame, targetMax);
  if (targetCanvas.width !== layout.outW || targetCanvas.height !== layout.outH) {
    targetCanvas.width = layout.outW;
    targetCanvas.height = layout.outH;
  }

  const rows = computeRowCount(layout.drawW, layout.drawH, settings.cols, metrics.cellW, metrics.cellH);
  const sample = getSampleDimensions(settings.mode, settings.useColor, settings.cols, rows);
  if (samplerCanvas.width !== sample.w || samplerCanvas.height !== sample.h) {
    samplerCanvas.width = sample.w;
    samplerCanvas.height = sample.h;
  }

  sCtx.fillStyle = settings.background;
  sCtx.fillRect(0, 0, sample.w, sample.h);
  sCtx.drawImage(source, 0, 0, sample.w, sample.h);
  const pixels = sCtx.getImageData(0, 0, sample.w, sample.h).data;

  const frame = buildAsciiFrame(pixels, settings.cols, rows, effectiveSettings);
  drawAsciiFrame(
    ctx,
    frame,
    effectiveSettings,
    metrics,
    layout.outW,
    layout.outH,
    layout.drawX,
    layout.drawY,
    layout.drawW,
    layout.drawH,
  );

  return { frame, layout };
}

