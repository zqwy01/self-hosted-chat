/**
 * Client-side video compression (before E2EE encryption/upload): draws frames onto a smaller canvas and records them with MediaRecorder.
 * Runs in real time (the video plays while being recorded), so the UI shows progress and lets the user cancel or send the original.
 * No wire-format change: the result is a normal `file` attachment with poster/dimensions/duration.
 */

export type VideoQuality = 'hd' | 'sd';

export const VIDEO_QUALITIES: Record<VideoQuality, { maxSide: number; fps: number; bitrate: number }> = {
  hd: { maxSide: 1280, fps: 30, bitrate: 1_800_000 }, // ~720p
  sd: { maxSide: 854, fps: 24, bitrate: 900_000 }, // ~480p
};

/** Rough size of the compressed file from the bitrate (used only as a hint before encoding). */
export function estimateCompressedSize(q: VideoQuality, duration: number): number {
  const c = VIDEO_QUALITIES[q];
  return Math.round(((c.bitrate + 96_000) / 8) * Math.max(0.5, duration || 10));
}

export interface CompressResult {
  blob: Blob;
  w: number;
  h: number;
  duration: number;
}

const MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
];

export function compressSupported(): boolean {
  return typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function';
}

/** MIME chosen by this browser for compressed videos (used to pick the file extension). */
export function compressedMime(blob: Blob): string {
  const m = (blob.type || '').split(';')[0]!.toLowerCase();
  return m === 'video/mp4' || m === 'video/webm' ? m : 'video/webm';
}

function makeRecorder(stream: MediaStream, bitrate: number): MediaRecorder | undefined {
  for (const mimeType of [...MIME_CANDIDATES, '']) {
    try {
      if (mimeType && typeof MediaRecorder.isTypeSupported === 'function' && !MediaRecorder.isTypeSupported(mimeType)) continue;
      return new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: bitrate, audioBitsPerSecond: 96_000 } : { videoBitsPerSecond: bitrate });
    } catch {
      // some codecs only fail when constructed with the actual set of tracks
    }
  }
  return undefined;
}

/** Compress a local video file. Rejects with an AbortError when `signal` aborts. Never throws synchronously. */
export async function compressVideo(
  file: Blob,
  quality: VideoQuality,
  onProgress?: (p: number) => void,
  signal?: AbortSignal,
): Promise<CompressResult> {
  if (!compressSupported()) throw new Error('unsupported');
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const cfg = VIDEO_QUALITIES[quality];
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.playsInline = true;
  v.preload = 'auto';
  // A detached, invisible element in the document: Chrome/Android need a live element to decode frames reliably.
  v.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
  document.body.appendChild(v);

  let ac: AudioContext | undefined;
  let stream: MediaStream | undefined;
  let raf = 0;
  let rvfc = 0;
  const cancelLoop = () => {
    if (raf) cancelAnimationFrame(raf);
    if (rvfc && typeof v.cancelVideoFrameCallback === 'function') v.cancelVideoFrameCallback(rvfc);
    raf = 0;
    rvfc = 0;
  };
  let onAbort: () => void = () => undefined;
  try {
    // Create the audio context inside the user gesture (before any await) so playback/recording are allowed on mobile.
    const AC = globalThis.AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AC) {
      try {
        ac = new AC();
        void ac.resume().catch(() => undefined);
      } catch {
        ac = undefined;
      }
    }
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('timeout')), 15_000);
      const ok = () => {
        window.clearTimeout(timer);
        v.removeEventListener('loadeddata', ok);
        v.removeEventListener('error', err);
        resolve();
      };
      const err = () => {
        window.clearTimeout(timer);
        v.removeEventListener('loadeddata', ok);
        v.removeEventListener('error', err);
        reject(new Error('video'));
      };
      v.addEventListener('loadeddata', ok, { once: true });
      v.addEventListener('error', err, { once: true });
      v.src = url;
    });
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    const sw = v.videoWidth;
    const sh = v.videoHeight;
    if (!sw || !sh) throw new Error('dimensions');
    const scale = Math.min(1, cfg.maxSide / Math.max(sw, sh));
    const w = Math.max(2, Math.round((sw * scale) / 2) * 2);
    const h = Math.max(2, Math.round((sh * scale) / 2) * 2);
    const duration = Number.isFinite(v.duration) && v.duration > 0 ? Math.round(v.duration * 10) / 10 : 0;

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext('2d', { alpha: false });
    if (!g) throw new Error('canvas');
    try {
      g.drawImage(v, 0, 0, w, h);
    } catch {
      // frame may not be decoded yet; the loop will draw it
    }
    stream = canvas.captureStream(cfg.fps);
    // Audio is optional: if the browser refuses MediaElementSource, still compress the picture.
    if (ac) {
      try {
        const src = ac.createMediaElementSource(v);
        const dest = ac.createMediaStreamDestination();
        src.connect(dest);
        for (const t of dest.stream.getAudioTracks()) stream.addTrack(t);
      } catch {
        // video-only output
      }
    }
    const rec = makeRecorder(stream, cfg.bitrate);
    if (!rec) throw new Error('recorder');

    const blob = await new Promise<Blob>((resolve, reject) => {
      const chunks: Blob[] = [];
      let ended = false;
      let pendingError: unknown;
      let timer = 0;
      const cleanup = () => {
        cancelLoop();
        window.clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        v.onended = null;
        v.onerror = null;
        rec.onerror = null;
        // keep rec.ondataavailable until onstop: the last chunk arrives when stop() flushes
      };
      const stop = (err?: unknown) => {
        if (ended) return;
        ended = true;
        pendingError = err;
        if (!err) onProgress?.(1);
        cleanup();
        try {
          if (rec.state !== 'inactive') rec.stop();
          else settle();
        } catch {
          settle();
        }
      };
      const settle = () => {
        cleanup();
        rec.ondataavailable = null;
        if (pendingError) reject(pendingError);
        else {
          const b = new Blob(chunks, { type: rec.mimeType || '' });
          if (!b.size) reject(new Error('empty'));
          else resolve(b);
        }
      };
      const abort = () => stop(new DOMException('Aborted', 'AbortError'));
      onAbort = abort;
      signal?.addEventListener('abort', abort, { once: true });
      rec.ondataavailable = (e) => {
        if (e.data?.size) chunks.push(e.data);
      };
      rec.onerror = () => stop(new Error('recorder'));
      rec.onstop = settle;
      v.onended = () => stop();
      v.onerror = () => stop(new Error('video'));
      timer = window.setTimeout(() => stop(), Math.max(30_000, (duration || 60) * 3000));

      const frame = () => {
        if (ended) return;
        try {
          g.drawImage(v, 0, 0, w, h);
        } catch {
          // ignore an undecodable frame
        }
        onProgress?.(duration > 0 ? Math.min(1, v.currentTime / duration) : 0);
        if (typeof v.requestVideoFrameCallback === 'function') rvfc = v.requestVideoFrameCallback(frame);
        else raf = requestAnimationFrame(frame);
      };
      rec.start(1000);
      frame();
      // Unmuted so MediaElementSource can capture audio; without output connected to ac.destination nothing is played aloud.
      v.play().catch(() => {
        v.muted = true; // autoplay blocked: still compress the video
        return v.play();
      }).catch((e: unknown) => stop(e));
    });
    return { blob, w, h, duration };
  } finally {
    cancelLoop();
    stream?.getTracks().forEach((t) => t.stop());
    v.pause();
    v.removeAttribute('src');
    v.load();
    v.remove();
    if (url) URL.revokeObjectURL(url);
    if (ac) void ac.close().catch(() => undefined);
  }
}
