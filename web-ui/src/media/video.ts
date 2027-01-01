/** Client-side video metadata/poster extraction for file attachments (E2EE: runs before upload). */

export interface VideoMeta {
  thumb?: string; // base64 jpeg (no data: prefix)
  w: number;
  h: number;
  duration: number; // seconds
}

const JPEG_PREFIX = 'data:image/jpeg;base64,';
const MAX_THUMB_B64 = 2900;
const THUMB_SIDE = 320; // poster shown in bubble (kept small)

function encodeThumb(c: { toDataURL(type: string, q: number): string }): string | undefined {
  for (const q of [0.72, 0.55, 0.4]) {
    const url = c.toDataURL('image/jpeg', q);
    if (!url.startsWith(JPEG_PREFIX)) return undefined;
    const b64 = url.slice(JPEG_PREFIX.length);
    if (b64.length <= MAX_THUMB_B64) return b64;
  }
  return undefined;
}

function avgLuma(g: CanvasRenderingContext2D, w: number, h: number): number {
  try {
    const d = g.getImageData(0, 0, w, h).data;
    let sum = 0;
    let n = 0;
    for (let i = 0; i + 2 < d.length; i += 4) {
      sum += 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!;
      n++;
    }
    return n ? sum / n : 255;
  } catch {
    return 255;
  }
}

/** Extract poster + dimensions/duration from a local video file. Never throws. */
export async function probeVideo(file: Blob, timeoutMs = 4000): Promise<VideoMeta | undefined> {
  if (typeof document === 'undefined') return undefined;
  let url = '';
  const v = document.createElement('video');
  try {
    url = URL.createObjectURL(file);
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    const end = Date.now() + timeoutMs;
    const once = (ev: string, cap: number) =>
      new Promise<void>((res, rej) => {
        const left = Math.max(80, Math.min(cap, end - Date.now()));
        const ok = (): void => {
          window.clearTimeout(id);
          v.removeEventListener(ev, ok);
          v.removeEventListener('error', err);
          res();
        };
        const err = (): void => {
          window.clearTimeout(id);
          v.removeEventListener(ev, ok);
          v.removeEventListener('error', err);
          rej(new Error('error'));
        };
        const id = window.setTimeout(() => {
          v.removeEventListener(ev, ok);
          v.removeEventListener('error', err);
          rej(new Error('timeout'));
        }, left);
        v.addEventListener(ev, ok, { once: true });
        v.addEventListener('error', err, { once: true });
      });
    const meta = once('loadeddata', timeoutMs);
    v.src = url;
    await meta;
    const w = v.videoWidth || 0;
    const h = v.videoHeight || 0;
    const duration = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
    if (!w || !h) return { w: 0, h: 0, duration, thumb: undefined };
    const scale = Math.min(1, THUMB_SIDE / Math.max(w, h));
    const tw = Math.max(1, Math.round(w * scale));
    const th = Math.max(1, Math.round(h * scale));
    const c = document.createElement('canvas');
    c.width = tw;
    c.height = th;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (!g) return { w, h, duration, thumb: undefined };
    let best: { luma: number; b64: string } | undefined;
    const seeks = [0.1, 0.4, 1.0, 2.0];
    if (duration > 4) seeks.push(duration / 2);
    for (const t of seeks) {
      const target = Math.min(t, duration > 0 ? Math.max(0, duration - 0.05) : t);
      if (Math.abs(v.currentTime - target) >= 0.05) {
        try {
          const seeked = once('seeked', 1200);
          seeked.catch(() => undefined);
          v.currentTime = target;
          await seeked;
        } catch {
          break;
        }
      }
      g.drawImage(v, 0, 0, tw, th);
      const luma = avgLuma(g, tw, th);
      const b64 = encodeThumb(c);
      if (!b64) continue;
      if (!best || luma > best.luma) best = { luma, b64 };
      if (luma > 30) break;
    }
    // fallback: draw current frame even if dark
    if (!best) {
      try {
        g.drawImage(v, 0, 0, tw, th);
        best = { luma: avgLuma(g, tw, th), b64: encodeThumb(c) || '' };
      } catch {
        // a frame may not be decodable yet
      }
    }
    return { w, h, duration: Math.round(duration * 10) / 10, thumb: best?.b64 || undefined };
  } catch {
    // metadata might still be useful
    const w = v.videoWidth || 0;
    const h = v.videoHeight || 0;
    const duration = Number.isFinite(v.duration) && v.duration > 0 ? Math.round(v.duration * 10) / 10 : 0;
    if (w && h) return { w, h, duration, thumb: undefined };
    return undefined;
  } finally {
    v.pause();
    v.removeAttribute('src');
    v.load();
    if (url) URL.revokeObjectURL(url);
  }
}

export function isVideoFile(file: { type?: string; name?: string }): boolean {
  const t = (file.type || '').toLowerCase();
  if (t.startsWith('video/')) return true;
  const name = (file.name || '').toLowerCase();
  return /\.(mp4|m4v|mov|webm|ogv|mkv|avi|3gp)$/i.test(name);
}
