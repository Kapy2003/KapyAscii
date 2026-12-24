import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS,
  buildAsciiFrame,
  computeFrameLayout,
  frameToText,
  getSampleDimensions,
  sanitizePhrase,
  type RenderSettings,
} from '../src/engine.ts';

function solidPixels(w: number, h: number, r: number, g: number, b: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = 255;
  }
  return out;
}

// 1. Frame layout math produces even sizes and proper contain margins.
{
  const sq = computeFrameLayout(1920, 1080, '1:1', 1001);
  assert.equal(sq.outW % 2, 0);
  assert.equal(sq.outH % 2, 0);
  assert.equal(sq.outW, sq.outH);
  assert.equal(sq.drawW, sq.outW);
  assert.ok(sq.drawH < sq.outH && sq.drawY > 0);

  const vert = computeFrameLayout(1920, 1080, '9:16', 1080);
  assert.equal(vert.outW % 2, 0);
  assert.equal(vert.outH % 2, 0);
  assert.ok(vert.outH > vert.outW);

  const wide = computeFrameLayout(1000, 1000, '16:9', 1280);
  assert.ok(wide.outW > wide.outH);
  assert.ok(wide.drawX > 0);
}

// 2. Mono ramp ordering & invert flip.
{
  const s: RenderSettings = { ...DEFAULT_SETTINGS, mode: 'mono', ramp: 'standard', contrast: 0, brightness: 0, invert: false };
  const dark = buildAsciiFrame(solidPixels(2, 1, 0, 0, 0), 2, 1, s);
  const bright = buildAsciiFrame(solidPixels(2, 1, 255, 255, 255), 2, 1, s);
  assert.equal(dark.chars[0], ' ');
  assert.equal(bright.chars[0], '@');

  const inverted = buildAsciiFrame(solidPixels(2, 1, 255, 255, 255), 2, 1, { ...s, invert: true });
  assert.equal(inverted.chars[0], ' ');
}

// 3. Bayer determinism & edge-boost reaction to sharp edge.
{
  const w = 6;
  const h = 6;
  const img = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = x < 3 ? 20 : 200;
      const p = (y * w + x) * 4;
      img[p] = v;
      img[p + 1] = v;
      img[p + 2] = v;
      img[p + 3] = 255;
    }
  }
  const bayerSettings: RenderSettings = { ...DEFAULT_SETTINGS, mode: 'mono', detail: 'bayer', contrast: 0 };
  const run1 = frameToText(buildAsciiFrame(img, w, h, bayerSettings));
  const run2 = frameToText(buildAsciiFrame(img, w, h, bayerSettings));
  assert.equal(run1, run2, 'Bayer dithering must be deterministic');

  const plain = buildAsciiFrame(img, w, h, { ...DEFAULT_SETTINGS, mode: 'mono', detail: 'none', contrast: 0 });
  const edged = buildAsciiFrame(img, w, h, { ...DEFAULT_SETTINGS, mode: 'mono', detail: 'edge', contrast: 0 });
  assert.notEqual(frameToText(plain), frameToText(edged), 'Edge boost should alter sharp boundary cells');
}

// 4. Color saturation = 0 produces neutral gray RGB.
{
  const s: RenderSettings = { ...DEFAULT_SETTINGS, mode: 'color', saturation: 0, contrast: 0, brightness: 0 };
  const frame = buildAsciiFrame(solidPixels(2, 1, 240, 40, 10), 2, 1, s);
  assert.equal(frame.fg[0], frame.fg[1]);
  assert.equal(frame.fg[1], frame.fg[2]);
}

// 5. Blocks dual-color half-blocks map top pixel to fg, bottom to bg, and shade ramp for .txt.
{
  const s: RenderSettings = { ...DEFAULT_SETTINGS, mode: 'blocks', useColor: true, contrast: 0, brightness: 0 };
  const { w, h } = getSampleDimensions('blocks', true, 1, 1);
  assert.equal(w, 1);
  assert.equal(h, 2);
  const px = new Uint8ClampedArray([
    255, 0, 0, 255,
    0, 0, 255, 255,
  ]);
  const frame = buildAsciiFrame(px, 1, 1, s);
  assert.equal(frame.chars[0], '▀');
  assert.ok(frame.bg && frame.hasBg && frame.hasBg[0] === 1);
  assert.equal(frame.fg[0], 255);
  assert.equal(frame.bg[2], 255);
  assert.notEqual(frameToText(frame), '▀');
}

// 6. Braille bit mapping: full = 0x28FF, empty = 0x2800, top-left only = 0x2801, bottom-right only = 0x2880.
{
  const s: RenderSettings = { ...DEFAULT_SETTINGS, mode: 'braille', useColor: false, contrast: 0, brightness: 0 };
  assert.equal(buildAsciiFrame(solidPixels(2, 4, 255, 255, 255), 1, 1, s).chars[0], '\u28ff');
  assert.equal(buildAsciiFrame(solidPixels(2, 4, 0, 0, 0), 1, 1, s).chars[0], '\u2800');

  const topLeft = solidPixels(2, 4, 0, 0, 0);
  topLeft[0] = topLeft[1] = topLeft[2] = 255;
  assert.equal(buildAsciiFrame(topLeft, 1, 1, s).chars[0], '\u2801');

  const botRight = solidPixels(2, 4, 0, 0, 0);
  const idx = (3 * 2 + 1) * 4;
  botRight[idx] = botRight[idx + 1] = botRight[idx + 2] = 255;
  assert.equal(buildAsciiFrame(botRight, 1, 1, s).chars[0], '\u2880');
}

// 7. Repeat-phrase aligns to grid, wraps, and blanks below cutoff.
{
  const s: RenderSettings = {
    ...DEFAULT_SETTINGS,
    mode: 'phrase',
    useColor: false,
    phrase: 'HI!',
    phraseCutoff: 0.5,
    contrast: 0,
    brightness: 0,
  };
  const px = new Uint8ClampedArray([
    0, 0, 0, 255,       // below cutoff -> blank
    255, 255, 255, 255, // index 1 -> 'I' (grid-aligned!)
    255, 255, 255, 255, // index 2 -> '!'
    255, 255, 255, 255, // index 3 -> wraps to 'H'
  ]);
  const frame = buildAsciiFrame(px, 4, 1, s);
  assert.equal(frame.chars.join(''), ' I!H');
}

// 8. Phrase sanitization collapses newlines/tabs so Canvas never draws missing-glyph boxes.
{
  assert.equal(sanitizePhrase('line1\r\n\tline2   line3'), 'line1 line2 line3');
  assert.equal(sanitizePhrase(''), 'kapascii ');
  const s: RenderSettings = {
    ...DEFAULT_SETTINGS,
    mode: 'phrase',
    useColor: false,
    phrase: 'A\nB\tC',
    phraseCutoff: 0,
    contrast: 0,
    brightness: 0,
  };
  const frame = buildAsciiFrame(solidPixels(5, 1, 255, 255, 255), 5, 1, s);
  assert.equal(frame.chars.join(''), 'A B C');
}

console.log('check-engine: all 8 assertion groups passed');
