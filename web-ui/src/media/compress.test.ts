import { afterEach, describe, expect, it, vi } from 'vitest';
import { VIDEO_QUALITIES, compressSupported, compressVideo, compressedMime, estimateCompressedSize } from './compress';

class FakeTrack {
  stopped = false;
  constructor(public kind: string) {}
  stop() { this.stopped = true; }
}
class FakeStream {
  tracks = [new FakeTrack('video')];
  getTracks() { return this.tracks; }
  addTrack(t: FakeTrack) { this.tracks.push(t); }
}
class FakeRecorder {
  static isTypeSupported = (t: string) => t === 'video/webm;codecs=vp8,opus' || t === 'video/webm';
  static last: FakeRecorder;
  state: 'inactive' | 'recording' = 'inactive';
  mimeType: string;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public stream: FakeStream, public opts: { mimeType?: string; videoBitsPerSecond?: number }) {
    this.mimeType = opts.mimeType ?? '';
    FakeRecorder.last = this;
  }
  start() { this.state = 'recording'; }
  stop() {
    this.state = 'inactive';
    setTimeout(() => {
      this.ondataavailable?.({ data: new Blob([new Uint8Array(777)]) });
      this.onstop?.();
    }, 0);
  }
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function fakeDom(duration = 4, w = 1920, h = 1080) {
  const listeners = new Map<string, Set<() => void>>();
  let removed = false;
  const v = {
    style: { cssText: '' },
    videoWidth: w,
    videoHeight: h,
    duration,
    currentTime: 0,
    muted: false,
    playsInline: false,
    _src: '',
    get src() { return this._src; },
    set src(s: string) {
      this._src = s;
      setTimeout(() => listeners.get('loadeddata')?.forEach((f) => f()), 0);
    },
    onended: null as (() => void) | null,
    onerror: null as (() => void) | null,
    addEventListener: (k: string, f: () => void) => listeners.set(k, (listeners.get(k) ?? new Set()).add(f)),
    removeEventListener: (k: string, f: () => void) => listeners.get(k)?.delete(f),
    play: () => {
      setTimeout(() => {
        v.currentTime = duration;
        v.onended?.();
      }, 0);
      return Promise.resolve();
    },
    pause: () => undefined,
    removeAttribute: () => undefined,
    load: () => undefined,
    remove: () => { removed = true; },
    requestVideoFrameCallback: undefined as unknown,
  };
  const origCreate = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => (tag === 'video' ? v : origCreate(tag))) as typeof document.createElement);
  vi.spyOn(document.body, 'appendChild').mockImplementation(((n: Node) => n) as typeof document.body.appendChild);
  const stream = new FakeStream();
  Object.defineProperty(HTMLCanvasElement.prototype, 'captureStream', { configurable: true, value: () => stream });
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { configurable: true, value: () => ({ drawImage: () => undefined }) });
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => 'blob:test' });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => undefined });
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  vi.stubGlobal('AudioContext', undefined);
  vi.stubGlobal('webkitAudioContext', undefined);
  cleanups.push(() => {
    delete (HTMLCanvasElement.prototype as { captureStream?: unknown }).captureStream;
    delete (HTMLCanvasElement.prototype as { getContext?: unknown }).getContext;
  });
  return { v, stream, removed: () => removed };
}

describe('client-side video compression', () => {
  it('exposes quality presets, size estimate and output mime', () => {
    fakeDom();
    expect(VIDEO_QUALITIES.hd.maxSide).toBeGreaterThan(VIDEO_QUALITIES.sd.maxSide);
    expect(VIDEO_QUALITIES.hd.bitrate).toBeGreaterThan(VIDEO_QUALITIES.sd.bitrate);
    expect(estimateCompressedSize('sd', 60)).toBeLessThan(estimateCompressedSize('hd', 60));
    expect(compressedMime({ type: 'video/mp4;codecs=avc1' } as Blob)).toBe('video/mp4');
    expect(compressedMime({ type: 'video/webm;codecs=vp9' } as Blob)).toBe('video/webm');
    expect(compressedMime({ type: '' } as Blob)).toBe('video/webm');
    expect(compressSupported()).toBe(true);
    vi.stubGlobal('MediaRecorder', undefined);
    expect(compressSupported()).toBe(false);
  });

  it('records a scaled video, reports progress and cleans up the temporary element', async () => {
    const dom = fakeDom(4, 1920, 1080);
    const seen: number[] = [];
    const out = await compressVideo(new Blob(['x']), 'hd', (p) => seen.push(p));
    expect(out.w).toBe(1280);
    expect(out.h).toBe(720);
    expect(out.duration).toBe(4);
    expect(out.blob.size).toBe(777);
    expect(out.blob.type).toBe('video/webm;codecs=vp8,opus');
    expect(seen.length).toBeGreaterThan(0);
    expect(seen[seen.length - 1]).toBe(1);
    expect(dom.stream.tracks.every((t) => t.stopped)).toBe(true);
    expect(dom.removed()).toBe(true);
  });

  it('never upscales a small portrait video and keeps even dimensions', async () => {
    fakeDom(2, 360, 639);
    const out = await compressVideo(new Blob(['x']), 'sd');
    expect(out.w).toBe(360);
    expect(out.h).toBe(640);
  });

  it('aborts cleanly with an AbortError and stops the recorder', async () => {
    fakeDom(60);
    const ac = new AbortController();
    const p = compressVideo(new Blob(['x']), 'sd', undefined, ac.signal);
    await new Promise((r) => setTimeout(r, 0)); // let loadeddata start recording
    ac.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(FakeRecorder.last.state).toBe('inactive');
  });

  it('rejects when compression is unsupported', async () => {
    vi.stubGlobal('MediaRecorder', undefined);
    await expect(compressVideo(new Blob(['x']), 'hd')).rejects.toThrow('unsupported');
  });
});
