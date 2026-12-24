import './style.css';
import { DEMO_DURATION, DEMO_HEIGHT, DEMO_WIDTH, renderDemoFrame } from './demo.ts';
import {
  DEFAULT_SETTINGS,
  frameToText,
  isColorActive,
  renderSourceToCanvas,
  type AsciiFrame,
  type AsciiMode,
  type DetailMode,
  type FontChoice,
  type FramePreset,
  type RampId,
  type RenderSettings,
} from './engine.ts';
import type { DecodedVideo, ExportJob } from './export.ts';

type SourceKind = 'demo' | 'image' | 'video';

interface AppState {
  source: SourceKind;
  sourceName: string;
  sourceW: number;
  sourceH: number;
  imageEl: HTMLImageElement | null;
  videoEl: HTMLVideoElement | null;
  decodedVideo: DecodedVideo | null;
  decodedCanvas: HTMLCanvasElement | OffscreenCanvas | null;
  decodedFrameTime: number;
  decodeInFlight: boolean;
  videoFile: File | null;
  videoUrl: string | null;
  videoHasAudio: boolean;
  keepVideoAudio: boolean;
  attachedAudioFile: File | null;
  attachedAudioEl: HTMLAudioElement | null;
  attachedAudioUrl: string | null;
  audioVolume: number;
  audioOffset: number;
  photoDuration: number;
  playing: boolean;
  loop: boolean;
  speed: number;
  exportFps: number;
  demoTime: number;
  duration: number;
  settings: RenderSettings;
  lastFrame: AsciiFrame | null;
  exportAbort: AbortController | null;
}

function el<T extends Element>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as unknown as T;
}

const stageCanvas = el<HTMLCanvasElement>('stage-canvas');
const demoCanvas = document.createElement('canvas');
demoCanvas.width = DEMO_WIDTH;
demoCanvas.height = DEMO_HEIGHT;
const demoCtxRaw = demoCanvas.getContext('2d', { alpha: false });
if (!demoCtxRaw) throw new Error('Demo canvas context unavailable');
const demoCtx: CanvasRenderingContext2D = demoCtxRaw;

const samplerCanvas = document.createElement('canvas');

const sourceLabel = el<HTMLSpanElement>('source-label');
const btnLogo = el<HTMLButtonElement>('btn-logo');
const btnUpload = el<HTMLButtonElement>('btn-upload');
const btnDemo = el<HTMLButtonElement>('btn-demo');
const btnCopyTxt = el<HTMLButtonElement>('btn-copy-txt');
const btnExpTxt = el<HTMLButtonElement>('btn-exp-txt');
const btnExpPng = el<HTMLButtonElement>('btn-exp-png');
const btnExpGif = el<HTMLButtonElement>('btn-exp-gif');
const btnExpWebm = el<HTMLButtonElement>('btn-exp-webm');
const btnExpMp4 = el<HTMLButtonElement>('btn-exp-mp4');
const toastEl = el<HTMLDivElement>('toast');
const exportBar = el<HTMLDivElement>('export-bar');
const exportStatus = el<HTMLSpanElement>('export-status');
const exportProgress = el<HTMLDivElement>('export-progress');
const btnCancelExport = el<HTMLButtonElement>('btn-cancel-export');
const dropOverlay = el<HTMLDivElement>('drop-overlay');

const transportMedia = el<HTMLDivElement>('transport-media');
const transportPhoto = el<HTMLDivElement>('transport-photo');
const photoMeta = el<HTMLSpanElement>('photo-meta');
const btnPlay = el<HTMLButtonElement>('btn-play');
const iconPause = el<SVGElement>('icon-pause');
const iconPlay = el<SVGElement>('icon-play');
const timecodeEl = el<HTMLSpanElement>('timecode');
const scrubEl = el<HTMLInputElement>('scrub');
const btnLoop = el<HTMLButtonElement>('btn-loop');
const selSpeed = el<HTMLSelectElement>('sel-speed');
const selFps = el<HTMLSelectElement>('sel-fps');

const rowRamp = el<HTMLDivElement>('row-ramp');
const selRamp = el<HTMLSelectElement>('sel-ramp');
const rowPalette = el<HTMLDivElement>('row-palette');
const btnPalTint = el<HTMLButtonElement>('btn-pal-tint');
const btnPalColor = el<HTMLButtonElement>('btn-pal-color');
const groupPhrase = el<HTMLDivElement>('group-phrase');
const inpPhrase = el<HTMLTextAreaElement>('inp-phrase');
const valPhraseLen = el<HTMLSpanElement>('val-phrase-len');
const btnLoadTxt = el<HTMLButtonElement>('btn-load-txt');
const btnClearPhrase = el<HTMLButtonElement>('btn-clear-phrase');
const rngCutoff = el<HTMLInputElement>('rng-cutoff');
const valCutoff = el<HTMLSpanElement>('val-cutoff');

const btnResetLook = el<HTMLButtonElement>('btn-reset-look');
const btnSwapColors = el<HTMLButtonElement>('btn-swap-colors');
const rngCols = el<HTMLInputElement>('rng-cols');
const valCols = el<HTMLSpanElement>('val-cols');
const rngContrast = el<HTMLInputElement>('rng-contrast');
const valContrast = el<HTMLSpanElement>('val-contrast');
const rngBrightness = el<HTMLInputElement>('rng-brightness');
const valBrightness = el<HTMLSpanElement>('val-brightness');
const rowSaturation = el<HTMLDivElement>('row-saturation');
const rngSaturation = el<HTMLInputElement>('rng-saturation');
const valSaturation = el<HTMLSpanElement>('val-saturation');
const selDetail = el<HTMLSelectElement>('sel-detail');
const chkInvert = el<HTMLButtonElement>('chk-invert');
const colBg = el<HTMLInputElement>('col-bg');
const hexBg = el<HTMLInputElement>('hex-bg');
const colTint = el<HTMLInputElement>('col-tint');
const hexTint = el<HTMLInputElement>('hex-tint');

const selFont = el<HTMLSelectElement>('sel-font');
const rngFontsize = el<HTMLInputElement>('rng-fontsize');
const valFontsize = el<HTMLSpanElement>('val-fontsize');
const rngTracking = el<HTMLInputElement>('rng-tracking');
const valTracking = el<HTMLSpanElement>('val-tracking');
const rngLeading = el<HTMLInputElement>('rng-leading');
const valLeading = el<HTMLSpanElement>('val-leading');

const rowKeepAudio = el<HTMLDivElement>('row-keep-audio');
const chkKeepAudio = el<HTMLButtonElement>('chk-keep-audio');
const btnAttachAudio = el<HTMLButtonElement>('btn-attach-audio');
const audioTrack = el<HTMLDivElement>('audio-track');
const audioName = el<HTMLSpanElement>('audio-name');
const btnRemoveAudio = el<HTMLButtonElement>('btn-remove-audio');
const inpYt = el<HTMLInputElement>('inp-yt');
const btnYtGo = el<HTMLButtonElement>('btn-yt-go');
const ytPreview = el<HTMLDivElement>('yt-preview');
const ytFrame = el<HTMLIFrameElement>('yt-frame');
const btnYtClose = el<HTMLButtonElement>('btn-yt-close');
const rowPhotoDur = el<HTMLDivElement>('row-photo-dur');
const rngPhotoDur = el<HTMLInputElement>('rng-photo-dur');
const valPhotoDur = el<HTMLSpanElement>('val-photo-dur');
const rngVolume = el<HTMLInputElement>('rng-volume');
const valVolume = el<HTMLSpanElement>('val-volume');
const rngOffset = el<HTMLInputElement>('rng-offset');
const valOffset = el<HTMLSpanElement>('val-offset');

const splashEl = el<HTMLDivElement>('splash');
const btnSplashUpload = el<HTMLButtonElement>('btn-splash-upload');
const btnSplashDemo = el<HTMLButtonElement>('btn-splash-demo');
const chkHideSplash = el<HTMLInputElement>('chk-hide-splash');

const fileInput = el<HTMLInputElement>('file-input');
const audioInput = el<HTMLInputElement>('audio-input');
const txtInput = el<HTMLInputElement>('txt-input');

const modeButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-mode]'));
const presetButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-preset]'));
const frameButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-frame]'));
const scaleButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-scale]'));
const videoResButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-video-res]'));

const SPLASH_KEY = 'kapascii_hide_splash';

const PRESETS: Record<string, Partial<RenderSettings>> = {
  editorial: { mode: 'mono', ramp: 'standard', contrast: 26, brightness: 0, detail: 'none', background: '#0a0a0a', tint: '#ededec', invert: false },
  amber: { mode: 'mono', ramp: 'dense', contrast: 22, brightness: 4, detail: 'bayer', background: '#0c0a08', tint: '#e0a958', invert: false },
  braille: { mode: 'braille', useColor: false, contrast: 28, brightness: 6, detail: 'edge', background: '#0a0a0a', tint: '#ededec', invert: false },
  poster: { mode: 'blocks', useColor: true, contrast: 24, brightness: 0, saturation: 135, detail: 'none', background: '#0a0a0a', invert: false },
};

const state: AppState = {
  source: 'demo',
  sourceName: 'kapascii-demo',
  sourceW: DEMO_WIDTH,
  sourceH: DEMO_HEIGHT,
  imageEl: null,
  videoEl: null,
  decodedVideo: null,
  decodedCanvas: null,
  decodedFrameTime: -1,
  decodeInFlight: false,
  videoFile: null,
  videoUrl: null,
  videoHasAudio: false,
  keepVideoAudio: true,
  attachedAudioFile: null,
  attachedAudioEl: null,
  attachedAudioUrl: null,
  audioVolume: 1,
  audioOffset: 0,
  photoDuration: 10,
  playing: true,
  loop: true,
  speed: 1,
  exportFps: 24,
  demoTime: 0,
  duration: DEMO_DURATION,
  settings: { ...DEFAULT_SETTINGS },
  lastFrame: null,
  exportAbort: null,
};

let toastTimer: number | null = null;
let rafId = 0;
let lastTick = performance.now();
let draggingScrub = false;
let dirty = true;
let dragDepth = 0;

function showToast(message: string, ms = 2400): void {
  toastEl.textContent = message;
  toastEl.hidden = false;
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.hidden = true;
    toastTimer = null;
  }, ms);
}

function fmtTime(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

function stripExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
}

function isHexColor(v: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(v.trim());
}

function hasActiveTimeline(): boolean {
  return state.source !== 'image' || Boolean(state.attachedAudioFile);
}

function updateControlsUI(): void {
  const { mode, useColor, frame, pngScale } = state.settings;

  for (const btn of modeButtons) {
    btn.setAttribute('aria-pressed', String(btn.dataset.mode === mode));
  }
  for (const btn of frameButtons) {
    btn.setAttribute('aria-pressed', String(btn.dataset.frame === frame));
  }
  for (const btn of scaleButtons) {
    btn.setAttribute('aria-pressed', String(Number(btn.dataset.scale) === pngScale));
  }
  for (const btn of videoResButtons) {
    btn.setAttribute('aria-pressed', String(Number(btn.dataset.videoRes) === state.settings.videoMaxEdge));
  }

  rowRamp.hidden = mode !== 'mono';
  rowPalette.hidden = mode === 'mono' || mode === 'color';
  groupPhrase.hidden = mode !== 'phrase';

  btnPalTint.setAttribute('aria-pressed', String(!useColor));
  btnPalColor.setAttribute('aria-pressed', String(useColor));

  rowSaturation.classList.toggle('is-disabled', !isColorActive(state.settings));
  btnDemo.setAttribute('aria-pressed', String(state.source === 'demo'));

  const hasTimeline = hasActiveTimeline();
  transportMedia.hidden = !hasTimeline;
  transportPhoto.hidden = hasTimeline;

  // Video exports work for demo, video, and photos with attached audio.
  const exporting = state.exportAbort !== null;
  const disableVideo = exporting || !hasTimeline;
  btnExpGif.disabled = exporting;
  btnExpWebm.disabled = disableVideo;
  btnExpMp4.disabled = disableVideo;
  btnExpPng.disabled = exporting;
  btnExpTxt.disabled = exporting;
  btnCopyTxt.disabled = exporting;
  btnUpload.disabled = exporting;
  btnDemo.disabled = exporting;

  rowPhotoDur.hidden = !(state.source === 'image' && state.attachedAudioFile);
  valPhotoDur.textContent = `${state.photoDuration}s`;

  const canKeepVideoAudio = state.source === 'video' && !state.attachedAudioFile && state.videoHasAudio;
  chkKeepAudio.disabled = !canKeepVideoAudio;
  chkKeepAudio.setAttribute('aria-checked', String(state.keepVideoAudio && state.videoHasAudio && !state.attachedAudioFile));
  rowKeepAudio.hidden = state.source !== 'video';

  if (state.attachedAudioFile) {
    audioTrack.hidden = false;
    audioName.textContent = state.attachedAudioFile.name;
  } else {
    audioTrack.hidden = true;
    audioName.textContent = '';
  }

  iconPause.toggleAttribute('hidden', !state.playing);
  iconPlay.toggleAttribute('hidden', state.playing);
  btnPlay.setAttribute('aria-label', state.playing ? 'Pause' : 'Play');
  btnLoop.setAttribute('aria-pressed', String(state.loop));

  valCutoff.textContent = `${Math.round(state.settings.phraseCutoff * 100)}%`;
  valPhraseLen.textContent = `${state.settings.phrase.length.toLocaleString()} chars`;
  valCols.textContent = String(state.settings.cols);
  valContrast.textContent = String(state.settings.contrast);
  valBrightness.textContent = String(state.settings.brightness);
  valSaturation.textContent = `${state.settings.saturation}%`;
  valFontsize.textContent = `${state.settings.fontSize}px`;
  valTracking.textContent = `${state.settings.tracking}px`;
  valLeading.textContent = state.settings.leading.toFixed(2);
  valVolume.textContent = `${Math.round(state.audioVolume * 100)}%`;
  valOffset.textContent = `${state.audioOffset.toFixed(1)}s`;
  chkInvert.setAttribute('aria-checked', String(state.settings.invert));

  scrubEl.max = String(Math.max(0.1, state.duration));
}

function updateSourceLabel(): void {
  if (state.source === 'demo') {
    sourceLabel.textContent = `Demo · ${DEMO_DURATION.toFixed(1)}s loop`;
  } else if (state.source === 'image') {
    const suffix = state.attachedAudioFile ? ` · ${fmtTime(state.duration)}` : '';
    sourceLabel.textContent = `${state.sourceName} · ${state.sourceW}×${state.sourceH}${suffix}`;
  } else {
    sourceLabel.textContent = `${state.sourceName} · ${fmtTime(state.duration)}`;
  }
}

function syncAudioPreview(forceSeek = false): void {
  const activeTime = state.source === 'video' && state.videoEl ? state.videoEl.currentTime : state.demoTime;

  if (state.attachedAudioEl) {
    if (state.videoEl) state.videoEl.muted = true;
    state.attachedAudioEl.volume = state.audioVolume;
    state.attachedAudioEl.playbackRate = state.speed;
    const dur = state.attachedAudioEl.duration;
    if (Number.isFinite(dur) && dur > 0) {
      const target = (activeTime + state.audioOffset) % dur;
      if (forceSeek || Math.abs(state.attachedAudioEl.currentTime - target) > 0.3) {
        state.attachedAudioEl.currentTime = Math.max(0, Math.min(dur - 0.01, target));
      }
    }
    if (state.playing && hasActiveTimeline() && state.exportAbort === null) {
      void state.attachedAudioEl.play().catch(() => {});
    } else {
      state.attachedAudioEl.pause();
    }
  } else if (state.videoEl) {
    state.videoEl.muted = !state.keepVideoAudio;
    state.videoEl.volume = state.audioVolume;
    state.videoEl.playbackRate = state.speed;
    state.videoEl.loop = state.loop;
  }
}

function clearVideo(): void {
  if (state.videoEl) {
    state.videoEl.pause();
    state.videoEl.src = '';
    state.videoEl = null;
  }
  if (state.decodedVideo) {
    state.decodedVideo.dispose();
    state.decodedVideo = null;
  }
  state.decodedCanvas = null;
  state.decodedFrameTime = -1;
  state.decodeInFlight = false;
  if (state.videoUrl) {
    URL.revokeObjectURL(state.videoUrl);
    state.videoUrl = null;
  }
  state.videoFile = null;
  state.videoHasAudio = false;
}

function clearImage(): void {
  state.imageEl = null;
}

function clearAttachedAudio(): void {
  if (state.attachedAudioEl) {
    state.attachedAudioEl.pause();
    state.attachedAudioEl.src = '';
    state.attachedAudioEl = null;
  }
  if (state.attachedAudioUrl) {
    URL.revokeObjectURL(state.attachedAudioUrl);
    state.attachedAudioUrl = null;
  }
  state.attachedAudioFile = null;
  if (state.source === 'image') {
    state.playing = false;
    state.duration = 0;
    state.demoTime = 0;
  }
  syncAudioPreview();
  updateSourceLabel();
  updateControlsUI();
}

function switchToDemo(): void {
  if (state.exportAbort) return;
  clearVideo();
  clearImage();
  state.source = 'demo';
  state.sourceName = 'kapascii-demo';
  state.sourceW = DEMO_WIDTH;
  state.sourceH = DEMO_HEIGHT;
  state.duration = DEMO_DURATION;
  state.demoTime = 0;
  state.playing = true;
  syncAudioPreview(true);
  updateSourceLabel();
  updateControlsUI();
  dirty = true;
}

function detectVideoHasAudio(video: HTMLVideoElement): boolean {
  const probe = video as HTMLVideoElement & {
    mozHasAudio?: boolean;
    webkitAudioDecodedByteCount?: number;
    audioTracks?: { length: number };
  };
  if (typeof probe.mozHasAudio === 'boolean') return probe.mozHasAudio;
  if (probe.audioTracks && typeof probe.audioTracks.length === 'number') {
    return probe.audioTracks.length > 0;
  }
  if (typeof probe.webkitAudioDecodedByteCount === 'number' && probe.webkitAudioDecodedByteCount > 0) {
    return true;
  }
  return true;
}

function loadImageFile(file: File): void {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    clearVideo();
    clearImage();
    state.imageEl = img;
    state.source = 'image';
    state.sourceName = stripExt(file.name) || 'image';
    state.sourceW = img.naturalWidth || 1;
    state.sourceH = img.naturalHeight || 1;
    state.playing = false;
    state.demoTime = 0;
    state.duration = state.attachedAudioFile ? state.photoDuration : 0;
    syncAudioPreview(true);
    updateSourceLabel();
    updateControlsUI();
    dirty = true;
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    showToast('Could not read that image file.');
  };
  img.src = url;
}

async function tryWebCodecsVideo(file: File): Promise<void> {
  try {
    const { inspectAndDecodeVideo } = await import('./export.ts');
    const res = await inspectAndDecodeVideo(file);
    if (!res.decoded) {
      showToast(res.error ?? 'Could not decode that video format in this browser.', 5200);
      return;
    }

    clearVideo();
    clearImage();
    state.decodedVideo = res.decoded;
    state.videoFile = file;
    state.source = 'video';
    state.sourceName = stripExt(file.name) || 'video';
    state.sourceW = res.decoded.width;
    state.sourceH = res.decoded.height;
    state.duration = res.decoded.duration;
    state.videoHasAudio = res.decoded.hasAudio;
    state.demoTime = 0;
    state.playing = true;
    state.decodedCanvas = await res.decoded.getFrame(0);
    state.decodedFrameTime = 0;
    syncAudioPreview(true);
    updateSourceLabel();
    updateControlsUI();
    dirty = true;
    const codecLabel = res.decoded.codec === 'hevc' ? 'HEVC / H.265' : res.decoded.codec.toUpperCase();
    const audioNote = res.decoded.hasAudio && !state.attachedAudioFile ? ' · original audio included on export' : '';
    showToast(`Loaded via WebCodecs (${codecLabel})${audioNote}.`, 3800);
  } catch (err) {
    console.error(err);
    showToast('Could not decode that video format in this browser.', 4000);
  }
}

function loadVideoFile(file: File): void {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.preload = 'auto';
  video.playsInline = true;
  video.crossOrigin = 'anonymous';
  video.loop = state.loop;
  let fellBack = false;

  const fallbackToWebCodecs = () => {
    if (fellBack) return;
    fellBack = true;
    video.onloadedmetadata = null;
    video.onerror = null;
    video.src = '';
    URL.revokeObjectURL(url);
    void tryWebCodecsVideo(file);
  };

  video.onloadedmetadata = () => {
    // Some browsers silently play AAC audio from HEVC/H.265 MP4s with videoWidth === 0.
    if (video.videoWidth === 0 || video.videoHeight === 0) {
      fallbackToWebCodecs();
      return;
    }
    clearVideo();
    clearImage();
    state.videoEl = video;
    state.videoFile = file;
    state.videoUrl = url;
    state.source = 'video';
    state.sourceName = stripExt(file.name) || 'video';
    state.sourceW = video.videoWidth;
    state.sourceH = video.videoHeight;
    state.duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
    state.videoHasAudio = detectVideoHasAudio(video);
    state.playing = true;
    video.playbackRate = state.speed;
    syncAudioPreview(true);
    void video.play().catch(() => {
      state.playing = false;
      updateControlsUI();
    });
    updateSourceLabel();
    updateControlsUI();
    dirty = true;
  };

  video.onerror = fallbackToWebCodecs;

  video.onended = () => {
    if (!state.loop) {
      state.playing = false;
      syncAudioPreview();
      updateControlsUI();
    }
  };

  video.src = url;
}

function loadAudioFile(file: File): void {
  const url = URL.createObjectURL(file);
  const audio = new Audio(url);
  audio.loop = true;
  audio.preload = 'auto';
  audio.onloadedmetadata = () => {
    if (state.attachedAudioEl) {
      state.attachedAudioEl.pause();
      state.attachedAudioEl.src = '';
    }
    if (state.attachedAudioUrl) {
      URL.revokeObjectURL(state.attachedAudioUrl);
    }
    state.attachedAudioFile = file;
    state.attachedAudioEl = audio;
    state.attachedAudioUrl = url;
    const maxOffset = Number.isFinite(audio.duration) ? Math.max(10, Math.floor(audio.duration)) : 60;
    rngOffset.max = String(maxOffset);
    if (state.audioOffset > maxOffset) {
      state.audioOffset = 0;
      rngOffset.value = '0';
    }
    if (state.source === 'image') {
      const rem = Number.isFinite(audio.duration) ? Math.max(1, Math.round(audio.duration - state.audioOffset)) : 10;
      state.photoDuration = Math.min(30, rem);
      rngPhotoDur.value = String(state.photoDuration);
      state.duration = state.photoDuration;
      state.demoTime = 0;
    }
    syncAudioPreview(true);
    updateSourceLabel();
    updateControlsUI();
    showToast(
      state.source === 'image'
        ? `Audio attached: ${file.name} — MP4/WebM export unlocked.`
        : `Audio attached: ${file.name}`,
    );
  };
  audio.onerror = () => {
    URL.revokeObjectURL(url);
    showToast('Could not read that audio file.');
  };
}

function syncInspectorInputs(): void {
  const s = state.settings;
  selRamp.value = s.ramp;
  inpPhrase.value = s.phrase;
  rngCutoff.value = String(Math.round(s.phraseCutoff * 100));
  rngCols.value = String(s.cols);
  rngContrast.value = String(s.contrast);
  rngBrightness.value = String(s.brightness);
  rngSaturation.value = String(s.saturation);
  selDetail.value = s.detail;
  colBg.value = s.background;
  hexBg.value = s.background;
  colTint.value = s.tint;
  hexTint.value = s.tint;
  selFont.value = s.font;
  rngFontsize.value = String(s.fontSize);
  rngTracking.value = String(s.tracking);
  rngLeading.value = String(s.leading);
  updateControlsUI();
}

function readSplashPref(): boolean {
  try {
    return window.localStorage.getItem(SPLASH_KEY) === '1';
  } catch {
    return false;
  }
}

function closeSplash(): void {
  splashEl.hidden = true;
  try {
    if (chkHideSplash.checked) window.localStorage.setItem(SPLASH_KEY, '1');
    else window.localStorage.removeItem(SPLASH_KEY);
  } catch {
    // storage unavailable
  }
}

function extractYouTubeId(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const host = u.hostname.replace(/^(www|m)\./, '');
    let id: string | null = null;
    if (host === 'youtu.be') {
      id = u.pathname.slice(1).split('/')[0] ?? null;
    } else if (host === 'youtube.com' || host === 'music.youtube.com') {
      id =
        u.pathname === '/watch'
          ? u.searchParams.get('v')
          : (u.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1] ?? null);
    }
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

function handleYouTubeAction(): void {
  const raw = inpYt.value.trim();
  if (!raw) {
    showToast('Paste a YouTube link or type a track name.');
    return;
  }
  const id = extractYouTubeId(raw);
  if (id) {
    ytFrame.src = `https://www.youtube-nocookie.com/embed/${id}?rel=0`;
    ytPreview.hidden = false;
    showToast('YouTube preview loaded (attach audio file to export).', 3200);
    return;
  }
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(`${raw} royalty free music`)}`;
  window.open(url, '_blank', 'noopener,noreferrer');
  showToast('Opened YouTube search in a new tab.');
}

async function loadTextFile(file: File): Promise<void> {
  if (file.size > 500_000) {
    showToast('Text file too large (max 500 KB).');
    return;
  }
  const text = await file.text();
  if (!text.trim()) {
    showToast('That text file is empty.');
    return;
  }
  state.settings.phrase = text;
  state.settings.mode = 'phrase';
  inpPhrase.value = text;
  updateControlsUI();
  dirty = true;
  showToast(`Loaded text: ${file.name}`);
}

function classifyAndLoad(file: File): void {
  const type = file.type.toLowerCase();
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (type.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'].includes(ext)) {
    loadImageFile(file);
  } else if (type.startsWith('video/') || ['mp4', 'webm', 'mov', 'mkv', 'm4v', 'ogv'].includes(ext)) {
    loadVideoFile(file);
  } else if (type.startsWith('audio/') || ['mp3', 'wav', 'm4a', 'ogg', 'aac', 'flac', 'opus'].includes(ext)) {
    loadAudioFile(file);
  } else if (type.startsWith('text/') || ['txt', 'md', 'csv', 'log'].includes(ext)) {
    void loadTextFile(file);
  } else {
    showToast('Unsupported file type. Use image, video, audio, or .txt.');
  }
}

function activeMediaSource(): CanvasImageSource | null {
  if (state.source === 'demo') {
    renderDemoFrame(demoCtx, state.demoTime);
    return demoCanvas;
  }
  if (state.source === 'image') return state.imageEl;
  if (state.source === 'video' && state.decodedVideo) return state.decodedCanvas;
  if (state.source === 'video' && state.videoEl && state.videoEl.readyState >= 2) return state.videoEl;
  return null;
}

function requestDecodedFrame(timeSec: number): void {
  if (!state.decodedVideo || state.decodeInFlight) return;
  if (Math.abs(timeSec - state.decodedFrameTime) < 0.02) return;
  const activeDecoder = state.decodedVideo;
  state.decodeInFlight = true;
  void activeDecoder
    .getFrame(timeSec)
    .then((canvas) => {
      if (state.decodedVideo !== activeDecoder || !canvas) return;
      state.decodedCanvas = canvas;
      state.decodedFrameTime = timeSec;
      dirty = true;
    })
    .catch(() => {})
    .finally(() => {
      if (state.decodedVideo === activeDecoder) state.decodeInFlight = false;
    });
}

function renderPreview(): void {
  const media = activeMediaSource();
  if (!media) return;
  try {
    const out = renderSourceToCanvas(
      media,
      state.sourceW,
      state.sourceH,
      state.settings,
      stageCanvas,
      samplerCanvas,
      1440,
      1,
    );
    state.lastFrame = out.frame;
    if (state.source === 'image') {
      photoMeta.textContent = `${state.sourceW}×${state.sourceH} · ${out.frame.cols}×${out.frame.rows} cells`;
    }
  } catch (err) {
    console.error(err);
  }
}

function tick(now: number): void {
  const dt = Math.min(0.1, (now - lastTick) / 1000);
  lastTick = now;

  if (state.exportAbort === null) {
    const useClock =
      state.source === 'demo' ||
      (state.source === 'image' && Boolean(state.attachedAudioFile)) ||
      (state.source === 'video' && Boolean(state.decodedVideo));

    if (useClock && state.playing) {
      const limit = state.source === 'demo' ? DEMO_DURATION : state.duration;
      state.demoTime += dt * state.speed;
      if (state.loop) {
        state.demoTime %= limit;
      } else if (state.demoTime >= limit) {
        state.demoTime = limit;
        state.playing = false;
        syncAudioPreview();
        updateControlsUI();
      }
      if (state.source === 'demo') dirty = true;
    } else if (state.source === 'video' && state.playing && state.videoEl && !state.videoEl.paused) {
      dirty = true;
    }

    if (state.source === 'video' && state.decodedVideo) {
      requestDecodedFrame(state.demoTime);
    }

    if (dirty) {
      renderPreview();
      dirty = false;
    }

    if (hasActiveTimeline()) {
      const t = state.source === 'video' && state.videoEl ? state.videoEl.currentTime : state.demoTime;
      timecodeEl.textContent = `${fmtTime(t)} / ${fmtTime(state.duration)}`;
      if (!draggingScrub) {
        scrubEl.value = String(Math.min(state.duration, t));
      }
      if (state.playing && state.attachedAudioEl) {
        syncAudioPreview(false);
      }
    }
  }

  rafId = window.requestAnimationFrame(tick);
}

function buildExportJob(): ExportJob {
  return {
    source: state.source,
    sourceName: state.sourceName,
    sourceW: state.sourceW,
    sourceH: state.sourceH,
    imageEl: state.imageEl,
    videoFile: state.videoFile,
    videoUrl: state.videoUrl,
    useWebCodecsDecode: Boolean(state.decodedVideo),
    demoTime: state.demoTime,
    videoTime: state.videoEl ? state.videoEl.currentTime : state.demoTime,
    duration: state.source === 'demo' ? DEMO_DURATION : state.duration,
    fps: state.exportFps,
    settings: { ...state.settings },
    audioFile: state.attachedAudioFile,
    keepVideoAudio: state.keepVideoAudio && state.videoHasAudio && !state.attachedAudioFile,
    audioVolume: state.audioVolume,
    audioOffset: state.audioOffset,
  };
}

async function runExport(
  label: string,
  task: (signal: AbortSignal, onProgress: (pct: number, text: string) => void) => Promise<string | void>,
): Promise<void> {
  if (state.exportAbort) return;

  const wasPlaying = state.playing;
  if (state.videoEl && !state.videoEl.paused) state.videoEl.pause();
  if (state.attachedAudioEl && !state.attachedAudioEl.paused) state.attachedAudioEl.pause();
  state.playing = false;

  const abort = new AbortController();
  state.exportAbort = abort;
  exportBar.hidden = false;
  exportStatus.textContent = `Preparing ${label}…`;
  exportProgress.style.width = '0%';
  updateControlsUI();

  try {
    const note = await task(abort.signal, (pct, text) => {
      exportStatus.textContent = text;
      exportProgress.style.width = `${Math.max(0, Math.min(100, pct * 100)).toFixed(1)}%`;
    });
    showToast(note || `${label} saved.`);
  } catch (err) {
    if (abort.signal.aborted) {
      showToast(`${label} canceled.`);
    } else {
      console.error(err);
      showToast(err instanceof Error ? err.message : `${label} export failed.`);
    }
  } finally {
    state.exportAbort = null;
    exportBar.hidden = true;
    exportProgress.style.width = '0%';
    if (wasPlaying && hasActiveTimeline()) {
      state.playing = true;
      if (state.videoEl) void state.videoEl.play().catch(() => {});
      syncAudioPreview();
    }
    dirty = true;
    updateControlsUI();
  }
}

function togglePlay(): void {
  if (!hasActiveTimeline() || state.exportAbort) return;
  state.playing = !state.playing;
  if (state.source === 'video' && state.videoEl) {
    if (state.playing) {
      if (state.videoEl.ended) state.videoEl.currentTime = 0;
      void state.videoEl.play().catch(() => {
        state.playing = false;
        updateControlsUI();
      });
    } else {
      state.videoEl.pause();
    }
  } else if (state.playing && state.demoTime >= state.duration) {
    state.demoTime = 0;
  }
  syncAudioPreview(true);
  updateControlsUI();
}

function setHexColor(
  key: 'background' | 'tint',
  picker: HTMLInputElement,
  hexInput: HTMLInputElement,
  raw: string,
): void {
  const value = raw.startsWith('#') ? raw : `#${raw}`;
  if (!isHexColor(value)) return;
  state.settings[key] = value.toLowerCase();
  picker.value = state.settings[key];
  hexInput.value = state.settings[key];
  dirty = true;
}

// --- Event wiring ---

btnLogo.addEventListener('click', () => {
  chkHideSplash.checked = readSplashPref();
  splashEl.hidden = false;
});
btnSplashDemo.addEventListener('click', closeSplash);
btnSplashUpload.addEventListener('click', () => {
  closeSplash();
  fileInput.click();
});
splashEl.addEventListener('click', (e) => {
  if (e.target === splashEl) closeSplash();
});

btnUpload.addEventListener('click', () => fileInput.click());
btnDemo.addEventListener('click', switchToDemo);
btnAttachAudio.addEventListener('click', () => audioInput.click());
btnRemoveAudio.addEventListener('click', clearAttachedAudio);
btnLoadTxt.addEventListener('click', () => txtInput.click());
btnClearPhrase.addEventListener('click', () => {
  state.settings.phrase = '';
  inpPhrase.value = '';
  updateControlsUI();
  dirty = true;
});
btnYtGo.addEventListener('click', handleYouTubeAction);
inpYt.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    handleYouTubeAction();
  }
});
btnYtClose.addEventListener('click', () => {
  ytFrame.src = '';
  ytPreview.hidden = true;
});

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file) classifyAndLoad(file);
  fileInput.value = '';
});

audioInput.addEventListener('change', () => {
  const file = audioInput.files?.[0];
  if (file) loadAudioFile(file);
  audioInput.value = '';
});

txtInput.addEventListener('change', () => {
  const file = txtInput.files?.[0];
  if (file) void loadTextFile(file);
  txtInput.value = '';
});

btnCopyTxt.addEventListener('click', async () => {
  if (!state.lastFrame) renderPreview();
  if (!state.lastFrame) return;
  try {
    const { copyText } = await import('./export.ts');
    await copyText(frameToText(state.lastFrame));
    showToast('ASCII text copied.');
  } catch {
    showToast('Clipboard blocked. Use TXT download instead.');
  }
});

btnExpTxt.addEventListener('click', async () => {
  if (!state.lastFrame) renderPreview();
  if (!state.lastFrame) return;
  const { downloadText } = await import('./export.ts');
  downloadText(frameToText(state.lastFrame), state.sourceName);
  showToast('TXT saved.');
});

btnExpPng.addEventListener('click', () => {
  void runExport('PNG', async () => {
    const { exportPng } = await import('./export.ts');
    await exportPng(buildExportJob());
  });
});

btnExpGif.addEventListener('click', () => {
  const job = buildExportJob();
  if (job.source !== 'image' && job.duration > 15) {
    showToast('Long clip: GIF capped at 640px for manageable file size.', 3000);
  }
  void runExport('GIF', async (signal, onProgress) => {
    const { exportGif } = await import('./export.ts');
    return exportGif(job, signal, onProgress);
  });
});

btnExpWebm.addEventListener('click', () => {
  void runExport('WebM', async (signal, onProgress) => {
    const { exportVideo } = await import('./export.ts');
    return exportVideo(buildExportJob(), 'webm', signal, onProgress);
  });
});

btnExpMp4.addEventListener('click', () => {
  void runExport('MP4', async (signal, onProgress) => {
    const { exportVideo } = await import('./export.ts');
    return exportVideo(buildExportJob(), 'mp4', signal, onProgress);
  });
});

btnCancelExport.addEventListener('click', () => {
  state.exportAbort?.abort();
});

btnPlay.addEventListener('click', togglePlay);
btnLoop.addEventListener('click', () => {
  state.loop = !state.loop;
  if (state.videoEl) state.videoEl.loop = state.loop;
  updateControlsUI();
});

scrubEl.addEventListener('pointerdown', () => {
  draggingScrub = true;
});
scrubEl.addEventListener('pointerup', () => {
  draggingScrub = false;
});
scrubEl.addEventListener('input', () => {
  const t = Number(scrubEl.value);
  if (state.source === 'video' && state.videoEl) {
    state.videoEl.currentTime = t;
  } else {
    state.demoTime = t;
  }
  syncAudioPreview(true);
  if (state.source === 'demo') dirty = true;
});

selSpeed.addEventListener('change', () => {
  state.speed = Number(selSpeed.value);
  syncAudioPreview();
});

selFps.addEventListener('change', () => {
  state.exportFps = Number(selFps.value);
});

for (const btn of modeButtons) {
  btn.addEventListener('click', () => {
    state.settings.mode = btn.dataset.mode as AsciiMode;
    updateControlsUI();
    dirty = true;
  });
}

for (const btn of frameButtons) {
  btn.addEventListener('click', () => {
    state.settings.frame = btn.dataset.frame as FramePreset;
    updateControlsUI();
    dirty = true;
  });
}

for (const btn of scaleButtons) {
  btn.addEventListener('click', () => {
    state.settings.pngScale = Number(btn.dataset.scale) === 2 ? 2 : 1;
    updateControlsUI();
  });
}

for (const btn of videoResButtons) {
  btn.addEventListener('click', () => {
    state.settings.videoMaxEdge = Number(btn.dataset.videoRes) === 720 ? 720 : 1080;
    updateControlsUI();
  });
}

for (const btn of presetButtons) {
  btn.addEventListener('click', () => {
    const patch = PRESETS[btn.dataset.preset ?? ''];
    if (!patch) return;
    Object.assign(state.settings, patch);
    syncInspectorInputs();
    dirty = true;
  });
}

btnResetLook.addEventListener('click', () => {
  const { mode, phrase, phraseCutoff, frame, pngScale, videoMaxEdge } = state.settings;
  state.settings = { ...DEFAULT_SETTINGS, mode, phrase, phraseCutoff, frame, pngScale, videoMaxEdge };
  syncInspectorInputs();
  dirty = true;
  showToast('Look & typography reset.');
});

btnSwapColors.addEventListener('click', () => {
  const prevBg = state.settings.background;
  state.settings.background = state.settings.tint;
  state.settings.tint = prevBg;
  colBg.value = hexBg.value = state.settings.background;
  colTint.value = hexTint.value = state.settings.tint;
  dirty = true;
});

selRamp.addEventListener('change', () => {
  state.settings.ramp = selRamp.value as RampId;
  dirty = true;
});

btnPalTint.addEventListener('click', () => {
  state.settings.useColor = false;
  updateControlsUI();
  dirty = true;
});

btnPalColor.addEventListener('click', () => {
  state.settings.useColor = true;
  updateControlsUI();
  dirty = true;
});

inpPhrase.addEventListener('input', () => {
  state.settings.phrase = inpPhrase.value;
  valPhraseLen.textContent = `${state.settings.phrase.length.toLocaleString()} chars`;
  dirty = true;
});

rngCutoff.addEventListener('input', () => {
  state.settings.phraseCutoff = Number(rngCutoff.value) / 100;
  valCutoff.textContent = `${rngCutoff.value}%`;
  dirty = true;
});

rngCols.addEventListener('input', () => {
  state.settings.cols = Number(rngCols.value);
  valCols.textContent = rngCols.value;
  dirty = true;
});

rngContrast.addEventListener('input', () => {
  state.settings.contrast = Number(rngContrast.value);
  valContrast.textContent = rngContrast.value;
  dirty = true;
});

rngBrightness.addEventListener('input', () => {
  state.settings.brightness = Number(rngBrightness.value);
  valBrightness.textContent = rngBrightness.value;
  dirty = true;
});

rngSaturation.addEventListener('input', () => {
  state.settings.saturation = Number(rngSaturation.value);
  valSaturation.textContent = `${rngSaturation.value}%`;
  dirty = true;
});

selDetail.addEventListener('change', () => {
  state.settings.detail = selDetail.value as DetailMode;
  dirty = true;
});

chkInvert.addEventListener('click', () => {
  state.settings.invert = !state.settings.invert;
  updateControlsUI();
  dirty = true;
});

colBg.addEventListener('input', () => setHexColor('background', colBg, hexBg, colBg.value));
hexBg.addEventListener('input', () => setHexColor('background', colBg, hexBg, hexBg.value));
colTint.addEventListener('input', () => setHexColor('tint', colTint, hexTint, colTint.value));
hexTint.addEventListener('input', () => setHexColor('tint', colTint, hexTint, hexTint.value));

selFont.addEventListener('change', () => {
  state.settings.font = selFont.value as FontChoice;
  dirty = true;
});

rngFontsize.addEventListener('input', () => {
  state.settings.fontSize = Number(rngFontsize.value);
  valFontsize.textContent = `${rngFontsize.value}px`;
  dirty = true;
});

rngTracking.addEventListener('input', () => {
  state.settings.tracking = Number(rngTracking.value);
  valTracking.textContent = `${rngTracking.value}px`;
  dirty = true;
});

rngLeading.addEventListener('input', () => {
  state.settings.leading = Number(rngLeading.value);
  valLeading.textContent = Number(rngLeading.value).toFixed(2);
  dirty = true;
});

chkKeepAudio.addEventListener('click', () => {
  if (chkKeepAudio.disabled) return;
  state.keepVideoAudio = !state.keepVideoAudio;
  syncAudioPreview();
  updateControlsUI();
});

rngPhotoDur.addEventListener('input', () => {
  state.photoDuration = Number(rngPhotoDur.value);
  valPhotoDur.textContent = `${state.photoDuration}s`;
  if (state.source === 'image' && state.attachedAudioFile) {
    state.duration = state.photoDuration;
    if (state.demoTime > state.duration) state.demoTime = 0;
    scrubEl.max = String(state.duration);
    updateSourceLabel();
  }
});

rngVolume.addEventListener('input', () => {
  state.audioVolume = Number(rngVolume.value) / 100;
  valVolume.textContent = `${rngVolume.value}%`;
  syncAudioPreview();
});

rngOffset.addEventListener('input', () => {
  state.audioOffset = Number(rngOffset.value);
  valOffset.textContent = `${state.audioOffset.toFixed(1)}s`;
  syncAudioPreview(true);
});

// Window drag-and-drop
window.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault();
  dragDepth++;
  dropOverlay.hidden = false;
});
window.addEventListener('dragover', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault();
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.hidden = true;
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropOverlay.hidden = true;
  const file = e.dataTransfer?.files?.[0];
  if (file) classifyAndLoad(file);
});

// Clipboard paste (images / copied files)
window.addEventListener('paste', (e) => {
  const active = document.activeElement;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return;
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.kind === 'file') {
      const file = item.getAsFile();
      if (file) {
        e.preventDefault();
        classifyAndLoad(file);
        return;
      }
    }
  }
});

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!splashEl.hidden) {
      closeSplash();
      return;
    }
    if (state.exportAbort) state.exportAbort.abort();
    dragDepth = 0;
    dropOverlay.hidden = true;
    return;
  }
  const active = document.activeElement;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement) {
    return;
  }
  if (e.code === 'Space') {
    e.preventDefault();
    togglePlay();
  }
});

// Re-measure font metrics once web fonts finish loading.
if ('fonts' in document) {
  void document.fonts.ready.then(() => {
    dirty = true;
  });
}

window.addEventListener('beforeunload', () => {
  window.cancelAnimationFrame(rafId);
  clearVideo();
  clearAttachedAudio();
});

const hideSplash = readSplashPref();
chkHideSplash.checked = hideSplash;
splashEl.hidden = hideSplash;

updateSourceLabel();
syncInspectorInputs();
renderPreview();
rafId = window.requestAnimationFrame(tick);
