import { applyPalette, GIFEncoder, quantize } from 'gifenc';
import {
  AudioBufferSource,
  BlobSource,
  BufferTarget,
  CanvasSink,
  CanvasSource,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
  Input,
  MATROSKA,
  MP4,
  Mp4OutputFormat,
  Output,
  QTFF,
  Quality,
  WEBM,
  WebMOutputFormat,
} from 'mediabunny';
import { DEMO_HEIGHT, DEMO_WIDTH, renderDemoFrame } from './demo.ts';
import { renderSourceToCanvas, type RenderSettings } from './engine.ts';

export interface DecodedVideo {
  codec: string;
  width: number;
  height: number;
  duration: number;
  hasAudio: boolean;
  getFrame: (timeSec: number) => Promise<HTMLCanvasElement | OffscreenCanvas | null>;
  dispose: () => void;
}

export interface InspectVideoResult {
  codec: string | null;
  decoded: DecodedVideo | null;
  error: string | null;
}

/**
 * Inspects a video container via mediabunny and returns a WebCodecs frame decoder
 * when supported — used when native `<video>` cannot decode HEVC/H.265/MOV/MKV.
 */
export async function inspectAndDecodeVideo(file: File): Promise<InspectVideoResult> {
  const input = new Input({
    source: new BlobSource(file),
    formats: [MP4, QTFF, MATROSKA, WEBM],
  });

  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) {
      input.dispose();
      return { codec: null, decoded: null, error: 'No video track found in that file.' };
    }
    const codec = await track.getCodec();
    let canDecode = typeof VideoDecoder !== 'undefined' && (await track.canDecode());
    let useSoftware = false;
    if (!canDecode && typeof VideoDecoder !== 'undefined') {
      const cfg = await track.getDecoderConfig();
      if (cfg) {
        try {
          const sw = await VideoDecoder.isConfigSupported({ ...cfg, hardwareAcceleration: 'prefer-software' });
          if (sw.supported) {
            canDecode = true;
            useSoftware = true;
          }
        } catch {
          // ignore unsupported software probe
        }
      }
    }
    if (!canDecode) {
      const param = await track.getCodecParameterString();
      input.dispose();
      const tag = param ? ` (${param})` : '';
      let error: string;
      if (codec === 'avc' && param && /^avc[13]\.(6e|7a|f4)/i.test(param)) {
        error = `H.264 / AVC${tag} uses 10-bit or 4:2:2/4:4:4 chroma that this browser can't decode. Re-encode as 8-bit yuv420p H.264 MP4 or WebM (VP9).`;
      } else if (codec === 'avc') {
        error = `H.264 / AVC${tag} isn't decodable in this browser. Convert to WebM (VP9), or open in Chrome / Edge / Safari.`;
      } else if (codec === 'hevc') {
        error = `HEVC / H.265${tag} isn't decodable in this browser. Convert to 8-bit H.264 MP4 or WebM (VP9), or open in Safari / Edge with the HEVC extension.`;
      } else {
        const label = codec ? codec.toUpperCase() : 'This video codec';
        error = `${label}${tag} isn't decodable in this browser. Convert to WebM (VP9) or 8-bit H.264 MP4.`;
      }
      return { codec, decoded: null, error };
    }

    const width = (await track.getDisplayWidth()) || 640;
    const height = (await track.getDisplayHeight()) || 360;
    const metaDur = await track.getDurationFromMetadata();
    const duration =
      metaDur && Number.isFinite(metaDur) && metaDur > 0 ? metaDur : await track.computeDuration();
    const hasAudio = Boolean(await input.getPrimaryAudioTrack());
    const sink = new CanvasSink(
      track,
      useSoftware ? { poolSize: 2, decoderOptions: { hardwareAcceleration: 'prefer-software' } } : { poolSize: 2 },
    );

    return {
      codec,
      decoded: {
        codec: codec ?? 'unknown',
        width,
        height,
        duration: Number.isFinite(duration) && duration > 0 ? duration : 1,
        hasAudio,
        getFrame: async (timeSec: number) => {
          const clamped = Math.max(0, Math.min(Math.max(0, duration - 0.005), timeSec));
          const wrapped = await sink.getCanvas(clamped);
          return wrapped ? wrapped.canvas : null;
        },
        dispose: () => input.dispose(),
      },
      error: null,
    };
  } catch {
    input.dispose();
    return {
      codec: null,
      decoded: null,
      error: 'Could not read that video container in this browser. Try converting to H.264 MP4.',
    };
  }
}

export interface ExportJob {
  source: 'demo' | 'image' | 'video';
  sourceName: string;
  sourceW: number;
  sourceH: number;
  imageEl: HTMLImageElement | null;
  videoFile: File | null;
  videoUrl: string | null;
  useWebCodecsDecode: boolean;
  demoTime: number;
  videoTime: number;
  duration: number;
  fps: number;
  settings: RenderSettings;
  audioFile: File | null;
  keepVideoAudio: boolean;
  audioVolume: number;
  audioOffset: number;
}

type ProgressFn = (progress: number, status: string) => void;

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadText(text: string, baseName: string): void {
  downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), `${baseName}.txt`);
}

export async function copyText(text: string): Promise<void> {
  if (!navigator.clipboard?.writeText) {
    throw new Error('Clipboard API unavailable');
  }
  await navigator.clipboard.writeText(text);
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new DOMException('Export canceled', 'AbortError');
  }
}

async function openSeekVideo(url: string, signal: AbortSignal): Promise<HTMLVideoElement> {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;

  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      video.onloadeddata = null;
      video.onerror = null;
      signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      cleanup();
      video.src = '';
      reject(new DOMException('Export canceled', 'AbortError'));
    };
    video.onloadeddata = () => {
      cleanup();
      resolve();
    };
    video.onerror = () => {
      cleanup();
      reject(new Error('Failed to load video for export.'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });

  return video;
}

async function seekVideo(video: HTMLVideoElement, timeSec: number, signal: AbortSignal): Promise<void> {
  const clamped = Math.max(0, Math.min(Math.max(0, (video.duration || 0) - 0.005), timeSec));
  if (Math.abs(video.currentTime - clamped) < 0.001 && video.readyState >= 2) return;

  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      video.onseeked = null;
      video.onerror = null;
      signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException('Export canceled', 'AbortError'));
    };
    video.onseeked = () => {
      cleanup();
      resolve();
    };
    video.onerror = () => {
      cleanup();
      reject(new Error('Video seek failed during export.'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    video.currentTime = clamped;
  });
}

function makeDemoCanvas(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = DEMO_WIDTH;
  canvas.height = DEMO_HEIGHT;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Demo canvas context unavailable');
  return { canvas, ctx };
}

async function canvasToBlob(canvas: HTMLCanvasElement, mime: string): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode image.'));
    }, mime);
  });
}

export async function exportPng(job: ExportJob): Promise<void> {
  const outCanvas = document.createElement('canvas');
  const samplerCanvas = document.createElement('canvas');
  const scale = job.settings.pngScale;

  if (job.source === 'image' && job.imageEl) {
    renderSourceToCanvas(job.imageEl, job.sourceW, job.sourceH, job.settings, outCanvas, samplerCanvas, 3840, scale);
  } else if (job.source === 'demo') {
    const demo = makeDemoCanvas();
    renderDemoFrame(demo.ctx, job.demoTime);
    renderSourceToCanvas(demo.canvas, DEMO_WIDTH, DEMO_HEIGHT, job.settings, outCanvas, samplerCanvas, 3840, scale);
  } else if (job.source === 'video' && job.useWebCodecsDecode && job.videoFile) {
    const res = await inspectAndDecodeVideo(job.videoFile);
    if (!res.decoded) throw new Error(res.error ?? 'Failed to decode video.');
    try {
      const frame = await res.decoded.getFrame(job.videoTime);
      if (!frame) throw new Error('Could not decode that video frame.');
      renderSourceToCanvas(frame, job.sourceW, job.sourceH, job.settings, outCanvas, samplerCanvas, 3840, scale);
    } finally {
      res.decoded.dispose();
    }
  } else if (job.source === 'video' && job.videoUrl) {
    const controller = new AbortController();
    const video = await openSeekVideo(job.videoUrl, controller.signal);
    try {
      await seekVideo(video, job.videoTime, controller.signal);
      renderSourceToCanvas(video, job.sourceW, job.sourceH, job.settings, outCanvas, samplerCanvas, 3840, scale);
    } finally {
      video.src = '';
    }
  } else {
    throw new Error('Nothing to export.');
  }

  const blob = await canvasToBlob(outCanvas, 'image/png');
  downloadBlob(blob, `${job.sourceName}.png`);
}

// ponytail: holds full encoded GIF in memory and caps longest edge at 640px for shareable files.
export async function exportGif(
  job: ExportJob,
  signal: AbortSignal,
  onProgress: ProgressFn,
): Promise<string | void> {
  const outCanvas = document.createElement('canvas');
  const samplerCanvas = document.createElement('canvas');
  const encoder = GIFEncoder();
  const maxEdge = 640;

  if (job.source === 'image' && job.imageEl) {
    onProgress(0.3, 'Quantizing frame…');
    renderSourceToCanvas(job.imageEl, job.sourceW, job.sourceH, job.settings, outCanvas, samplerCanvas, maxEdge, 1);
    const ctx = outCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas context unavailable');
    const { data, width, height } = ctx.getImageData(0, 0, outCanvas.width, outCanvas.height);
    const palette = quantize(data, 128);
    const indexed = applyPalette(data, palette);
    encoder.writeFrame(indexed, width, height, { palette, delay: 100, repeat: 0 });
    encoder.finish();
    downloadBlob(new Blob([encoder.bytes() as Uint8Array<ArrayBuffer>], { type: 'image/gif' }), `${job.sourceName}.gif`);
    onProgress(1, 'Done');
    return;
  }

  const fps = Math.min(24, Math.max(6, job.fps));
  const totalFrames = Math.max(1, Math.round(job.duration * fps));
  const delayMs = Math.round(1000 / fps);
  const demo = job.source === 'demo' ? makeDemoCanvas() : null;
  const decodedRes =
    job.source === 'video' && job.useWebCodecsDecode && job.videoFile
      ? await inspectAndDecodeVideo(job.videoFile)
      : null;
  if (decodedRes && !decodedRes.decoded) throw new Error(decodedRes.error ?? 'Failed to decode video.');
  const decoded = decodedRes?.decoded ?? null;
  const video =
    job.source === 'video' && !job.useWebCodecsDecode && job.videoUrl
      ? await openSeekVideo(job.videoUrl, signal)
      : null;

  try {
    for (let i = 0; i < totalFrames; i++) {
      throwIfAborted(signal);
      const t = i / fps;
      let src: CanvasImageSource;
      if (demo) {
        renderDemoFrame(demo.ctx, t);
        src = demo.canvas;
      } else if (decoded) {
        const frame = await decoded.getFrame(t);
        if (!frame) continue;
        src = frame;
      } else if (video) {
        await seekVideo(video, t, signal);
        src = video;
      } else {
        throw new Error('No animated source available.');
      }

      renderSourceToCanvas(src, job.sourceW, job.sourceH, job.settings, outCanvas, samplerCanvas, maxEdge, 1);
      const ctx = outCanvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Canvas context unavailable');
      const { data, width, height } = ctx.getImageData(0, 0, outCanvas.width, outCanvas.height);
      const palette = quantize(data, 128);
      const indexed = applyPalette(data, palette);
      encoder.writeFrame(indexed, width, height, { palette, delay: delayMs, repeat: 0 });

      onProgress((i + 1) / totalFrames, `GIF frame ${i + 1} / ${totalFrames}`);
      if (i % 3 === 2) await new Promise((r) => window.setTimeout(r, 0));
    }

    encoder.finish();
    downloadBlob(new Blob([encoder.bytes() as Uint8Array<ArrayBuffer>], { type: 'image/gif' }), `${job.sourceName}.gif`);
    return `GIF saved (${totalFrames} frames).`;
  } finally {
    if (decoded) decoded.dispose();
    if (video) video.src = '';
  }
}

async function prepareAudioBuffer(
  file: File,
  offsetSec: number,
  durationSec: number,
  volume: number,
  loopAudio: boolean,
): Promise<{ buffer: AudioBuffer | null; warning: string | null }> {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx || typeof OfflineAudioContext === 'undefined') {
    return { buffer: null, warning: 'Web Audio unavailable; exported without audio.' };
  }

  // Resample to 48 kHz stereo so both AAC and Opus WebCodecs encoders always accept the buffer.
  const targetRate = 48000;
  const ctx = new AudioCtx();
  try {
    const raw = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(raw.slice(0));
    const outFrames = Math.max(1, Math.round(durationSec * targetRate));
    const offline = new OfflineAudioContext(2, outFrames, targetRate);
    const srcNode = offline.createBufferSource();
    srcNode.buffer = decoded;
    srcNode.loop = loopAudio;
    const gain = offline.createGain();
    gain.gain.value = volume;
    srcNode.connect(gain);
    gain.connect(offline.destination);
    const safeOffset =
      decoded.duration > 0
        ? loopAudio
          ? Math.max(0, offsetSec) % decoded.duration
          : Math.max(0, offsetSec)
        : 0;
    if (loopAudio || safeOffset < decoded.duration) {
      srcNode.start(0, safeOffset);
    }
    const rendered = await offline.startRendering();
    return { buffer: rendered, warning: null };
  } catch {
    return { buffer: null, warning: 'Audio track could not be decoded; exported video only.' };
  } finally {
    await ctx.close().catch(() => {});
  }
}

async function exportWithMediaRecorder(
  job: ExportJob,
  signal: AbortSignal,
  onProgress: ProgressFn,
  audioBuffer: AudioBuffer | null,
  notePrefix: string,
): Promise<string> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('This browser supports neither WebCodecs nor MediaRecorder video export.');
  }

  const outCanvas = document.createElement('canvas');
  const samplerCanvas = document.createElement('canvas');
  const demo = job.source === 'demo' ? makeDemoCanvas() : null;
  const video = job.source === 'video' && job.videoUrl ? await openSeekVideo(job.videoUrl, signal) : null;

  const maxEdge = job.settings.videoMaxEdge || 1080;
  let imageDrawn = false;
  const drawAt = (t: number) => {
    if (demo) {
      renderDemoFrame(demo.ctx, t);
      renderSourceToCanvas(demo.canvas, DEMO_WIDTH, DEMO_HEIGHT, job.settings, outCanvas, samplerCanvas, maxEdge, 1);
    } else if (video) {
      renderSourceToCanvas(video, job.sourceW, job.sourceH, job.settings, outCanvas, samplerCanvas, maxEdge, 1);
    } else if (job.imageEl && !imageDrawn) {
      renderSourceToCanvas(job.imageEl, job.sourceW, job.sourceH, job.settings, outCanvas, samplerCanvas, maxEdge, 1);
      imageDrawn = true;
    }
  };

  drawAt(0);
  const stream = outCanvas.captureStream(job.fps);

  let audioCtx: AudioContext | null = null;
  let audioSrc: AudioBufferSourceNode | null = null;
  if (audioBuffer) {
    audioCtx = new AudioContext();
    await audioCtx.resume().catch(() => {});
    const dest = audioCtx.createMediaStreamDestination();
    audioSrc = audioCtx.createBufferSource();
    audioSrc.buffer = audioBuffer;
    audioSrc.connect(dest);
    for (const track of dest.stream.getAudioTracks()) {
      stream.addTrack(track);
    }
  }

  const mimeCandidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
  const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data.size > 0) chunks.push(ev.data);
  };

  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = () => reject(new Error('MediaRecorder failed.'));
  });

  try {
    recorder.start();
    if (audioSrc) audioSrc.start();
    if (video) {
      video.currentTime = 0;
      await video.play();
    }

    const start = performance.now();
    await new Promise<void>((resolve, reject) => {
      const step = () => {
        if (signal.aborted) {
          reject(new DOMException('Export canceled', 'AbortError'));
          return;
        }
        const elapsed = (performance.now() - start) / 1000;
        const t = Math.min(job.duration, elapsed);
        drawAt(video ? video.currentTime : t);
        onProgress(t / job.duration, `Recording WebM ${t.toFixed(1)}s / ${job.duration.toFixed(1)}s`);
        if (elapsed >= job.duration) resolve();
        else window.requestAnimationFrame(step);
      };
      window.requestAnimationFrame(step);
    });

    recorder.stop();
    await stopped;
    downloadBlob(new Blob(chunks, { type: mimeType || 'video/webm' }), `${job.sourceName}.webm`);
    return notePrefix ? `${notePrefix} WebM saved.` : 'WebM saved.';
  } finally {
    if (recorder.state !== 'inactive') recorder.stop();
    if (video) {
      video.pause();
      video.src = '';
    }
    if (audioSrc) {
      try {
        audioSrc.stop();
      } catch {
        // already stopped
      }
    }
    if (audioCtx) await audioCtx.close().catch(() => {});
  }
}

// ponytail: BufferTarget holds full encoded video in RAM (ideal for short clips); swap to StreamTarget for long 4K exports.
export async function exportVideo(
  job: ExportJob,
  requestedFormat: 'mp4' | 'webm',
  signal: AbortSignal,
  onProgress: ProgressFn,
): Promise<string> {
  if (job.source === 'image' && !job.imageEl) {
    throw new Error('No image loaded to export.');
  }
  if (job.source === 'image' && !job.audioFile) {
    throw new Error('Attach an audio file to export a photo as video.');
  }

  const fps = Math.max(6, Math.min(30, job.fps));
  const frameDuration = 1 / fps;
  const totalFrames = Math.max(1, Math.round(job.duration * fps));
  const notes: string[] = [];

  // 1. Decode optional audio source (attached file overrides video audio).
  const audioFile = job.audioFile ?? (job.keepVideoAudio ? job.videoFile : null);
  let audioBuffer: AudioBuffer | null = null;
  if (audioFile) {
    onProgress(0.02, 'Decoding audio…');
    const res = await prepareAudioBuffer(
      audioFile,
      job.audioFile ? job.audioOffset : 0,
      job.duration,
      job.audioVolume,
      Boolean(job.audioFile),
    );
    audioBuffer = res.buffer;
    if (res.warning && (job.audioFile || job.keepVideoAudio)) {
      // Only warn loudly for user-attached audio; silent videos simply have no audio track.
      if (job.audioFile) notes.push(res.warning);
    }
  }
  throwIfAborted(signal);

  // 2. Render frame 0 to obtain exact even output dimensions before probing codec support.
  const outCanvas = document.createElement('canvas');
  const samplerCanvas = document.createElement('canvas');
  const demo = job.source === 'demo' ? makeDemoCanvas() : null;
  const decodedRes =
    job.source === 'video' && job.useWebCodecsDecode && job.videoFile
      ? await inspectAndDecodeVideo(job.videoFile)
      : null;
  if (decodedRes && !decodedRes.decoded) throw new Error(decodedRes.error ?? 'Failed to decode video.');
  const decoded = decodedRes?.decoded ?? null;
  const video =
    job.source === 'video' && !job.useWebCodecsDecode && job.videoUrl
      ? await openSeekVideo(job.videoUrl, signal)
      : null;

  const maxEdge = job.settings.videoMaxEdge || 1080;
  try {
    if (demo) {
      renderDemoFrame(demo.ctx, 0);
      renderSourceToCanvas(demo.canvas, DEMO_WIDTH, DEMO_HEIGHT, job.settings, outCanvas, samplerCanvas, maxEdge, 1);
    } else if (decoded) {
      const frame = await decoded.getFrame(0);
      if (frame) renderSourceToCanvas(frame, job.sourceW, job.sourceH, job.settings, outCanvas, samplerCanvas, maxEdge, 1);
    } else if (video) {
      await seekVideo(video, 0, signal);
      renderSourceToCanvas(video, job.sourceW, job.sourceH, job.settings, outCanvas, samplerCanvas, maxEdge, 1);
    } else if (job.imageEl) {
      renderSourceToCanvas(job.imageEl, job.sourceW, job.sourceH, job.settings, outCanvas, samplerCanvas, maxEdge, 1);
    }

    const width = outCanvas.width;
    const height = outCanvas.height;
    const quality = new Quality('high');

    let actualFormat: 'mp4' | 'webm' = requestedFormat;
    let videoCodec =
      typeof VideoEncoder === 'undefined'
        ? null
        : await getFirstEncodableVideoCodec(requestedFormat === 'mp4' ? ['avc', 'hevc'] : ['vp9', 'vp8'], {
            width,
            height,
            quality,
            frameRate: fps,
          });
    if (videoCodec === 'hevc') {
      notes.push('encoded as HEVC / H.265');
    }

    if (!videoCodec && requestedFormat === 'mp4' && typeof VideoEncoder !== 'undefined') {
      const fallbackCodec = await getFirstEncodableVideoCodec(['vp9', 'vp8'], {
        width,
        height,
        quality,
        frameRate: fps,
      });
      if (fallbackCodec) {
        actualFormat = 'webm';
        videoCodec = fallbackCodec;
        notes.push('H.264/HEVC encoder unavailable — exported WebM.');
      }
    }

    if (!videoCodec) {
      if (decoded) decoded.dispose();
      if (video) video.src = '';
      if (decoded) {
        throw new Error('This browser lacks WebCodecs video encoding for fallback-decoded videos.');
      }
      const prefix = requestedFormat === 'mp4' ? 'WebCodecs unavailable — fell back to WebM.' : '';
      return await exportWithMediaRecorder(job, signal, onProgress, audioBuffer, prefix);
    }

    const format = actualFormat === 'mp4' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat();
    const target = new BufferTarget();
    const output = new Output({ format, target });

    const videoSource = new CanvasSource(outCanvas, { codec: videoCodec, quality });
    output.addVideoTrack(videoSource, { frameRate: fps });

    let audioSource: AudioBufferSource | null = null;
    if (audioBuffer) {
      const audioCodec =
        typeof AudioEncoder === 'undefined'
          ? null
          : await getFirstEncodableAudioCodec(actualFormat === 'mp4' ? ['aac', 'opus'] : ['opus'], {
              numberOfChannels: audioBuffer.numberOfChannels,
              sampleRate: audioBuffer.sampleRate,
              quality: new Quality('high'),
            });
      if (audioCodec) {
        audioSource = new AudioBufferSource({ codec: audioCodec, quality: new Quality('high') });
        output.addAudioTrack(audioSource);
      } else {
        notes.push(`${actualFormat.toUpperCase()} audio encoder unavailable — video only.`);
      }
    }

    await output.start();

    try {
      if (audioSource && audioBuffer) {
        onProgress(0.06, 'Encoding audio…');
        await audioSource.add(audioBuffer);
        audioSource.close();
      }

      for (let i = 0; i < totalFrames; i++) {
        throwIfAborted(signal);
        const t = i / fps;
        if (i > 0) {
          if (demo) {
            renderDemoFrame(demo.ctx, t);
            renderSourceToCanvas(demo.canvas, DEMO_WIDTH, DEMO_HEIGHT, job.settings, outCanvas, samplerCanvas, maxEdge, 1);
          } else if (decoded) {
            const frame = await decoded.getFrame(t);
            if (frame) renderSourceToCanvas(frame, job.sourceW, job.sourceH, job.settings, outCanvas, samplerCanvas, maxEdge, 1);
          } else if (video) {
            await seekVideo(video, t, signal);
            renderSourceToCanvas(video, job.sourceW, job.sourceH, job.settings, outCanvas, samplerCanvas, maxEdge, 1);
          }
          // Static image already painted once onto outCanvas on frame 0.
        }
        await videoSource.add(t, frameDuration);
        const pct = 0.08 + ((i + 1) / totalFrames) * 0.88;
        onProgress(pct, `${actualFormat.toUpperCase()} frame ${i + 1} / ${totalFrames}`);
      }

      videoSource.close();
      onProgress(0.98, `Finalizing ${actualFormat.toUpperCase()}…`);
      await output.finalize();

      const buffer = target.buffer;
      if (!buffer) throw new Error('Encoder produced an empty file.');

      downloadBlob(
        new Blob([buffer], { type: actualFormat === 'mp4' ? 'video/mp4' : 'video/webm' }),
        `${job.sourceName}.${actualFormat}`,
      );
      return notes.length > 0 ? `${actualFormat.toUpperCase()} saved (${notes.join(' ')})` : `${actualFormat.toUpperCase()} saved.`;
    } catch (err) {
      await output.cancel().catch(() => {});
      throw err;
    }
  } finally {
    if (decoded) decoded.dispose();
    if (video) video.src = '';
  }
}
