import { useEffect, useRef, useState } from 'preact/hooks';
import type { FileBody } from '../../engine/body';
import { currentLang, t } from '../../i18n';
import { mediaCache } from '../../media/cache';
import { MediaError } from '../../media/errors';
import { formatBytes, formatDuration, sanitizeFileName } from '../../media/filename';
import { mediaLimits, ttlHours } from '../../media/limits';
import { player } from '../../media/player';
import { openOverlay } from '../../ui/overlays';
import { IconClose } from '../../ui/Icons';
import { IconExpand } from './icons';
import { fetchMediaBlob, limited } from './net';
import { etaText } from './progress';
import { Ring } from './icons';
import { pauseVideos, releaseVideo, takeVideo } from './videoPlay';

/** Full-screen video player: on a narrow phone the inline bubble is too small for the browser's native controls / fullscreen button. */
export function openVideoViewer(b: FileBody): void {
  openOverlay({
    id: `video-viewer:${b.mediaId}`,
    label: t('media.videoViewer'),
    render: (close) => <VideoViewer b={b} close={close} />,
  });
}

export function VideoViewer({ b, close }: { b: FileBody; close: () => void }) {
  const v = useRef<HTMLVideoElement>(null);
  const ctl = useRef<AbortController | null>(null);
  const [url, setUrl] = useState<string | undefined>(() => mediaCache.get(b.mediaId));
  const [loaded, setLoaded] = useState(0);
  const [started, setStarted] = useState(0);
  const [loading, setLoading] = useState(() => !mediaCache.get(b.mediaId));
  const [err, setErr] = useState<string | null>(null);
  const [fsErr, setFsErr] = useState(false);

  useEffect(() => {
    pauseVideos();
    player().pause();
    let live = true;
    let retained = false;
    const c = (ctl.current = new AbortController());
    const load = () => {
      setStarted(Date.now());
      mediaCache
        .load(b.mediaId, () => limited(() => fetchMediaBlob(b, { signal: c.signal, onProgress: (n) => live && setLoaded(n) })))
        .then((u) => {
          if (!live) return;
          mediaCache.retain(b.mediaId);
          retained = true;
          setUrl(u);
          setLoading(false);
        })
        .catch((e) => {
          if (!live || (e instanceof MediaError && e.code === 'canceled')) return;
          setErr(e instanceof MediaError ? e.code : 'error');
          setLoading(false);
        });
    };
    if (mediaCache.has(b.mediaId)) {
      mediaCache.retain(b.mediaId);
      retained = true;
    } else load();
    return () => {
      live = false;
      c.abort();
      const el = v.current;
      if (el) {
        el.pause();
        releaseVideo(el);
        el.removeAttribute('src');
        el.load();
      }
      if (retained) mediaCache.release(b.mediaId);
    };
  }, [b.mediaId]);

  const name = sanitizeFileName(b.name);
  const poster = b.thumb ? `data:image/jpeg;base64,${b.thumb}` : undefined;
  const dur = typeof b.duration === 'number' && b.duration > 0 ? formatDuration(b.duration) : '';
  const pct = b.size ? Math.min(1, loaded / b.size) : 0;
  const eta = loading ? etaText(loaded, b.size, Date.now() - started) : '';

  const full = async () => {
    const el = v.current;
    if (!el) return;
    const ext = el as HTMLVideoElement & { webkitEnterFullscreen?: () => void; webkitRequestFullscreen?: () => Promise<void> };
    try {
      if (el.requestFullscreen) await el.requestFullscreen();
      else if (ext.webkitEnterFullscreen) ext.webkitEnterFullscreen(); // iOS
      else if (ext.webkitRequestFullscreen) await ext.webkitRequestFullscreen();
      else setFsErr(true);
    } catch {
      setFsErr(true);
    }
  };

  return (
    <div class="vv">
      <div class="vv-top">
        <span class="vv-title" title={name}>
          <bdi>{name}</bdi>
          <small>{formatBytes(b.size, currentLang())}{dur ? ` · ${dur}` : ''}</small>
        </span>
        <div class="vv-btns">
          {url && (
            <button type="button" class="icon-btn vv-btn" aria-label={t('media.videoFullscreen')} onClick={() => void full()}>
              <IconExpand />
            </button>
          )}
          <button type="button" class="icon-btn vv-btn" aria-label={t('common.close')} onClick={close}>
            <IconClose />
          </button>
        </div>
      </div>
      <div class="vv-stage">
        {url ? (
          <video
            ref={v}
            class="vv-video"
            src={url}
            controls
            playsInline
            webkit-playsinline="true"
            preload="auto"
            poster={poster}
            onPlay={() => {
              takeVideo(v.current);
              player().pause();
            }}
            onPause={() => releaseVideo(v.current)}
            onEnded={() => releaseVideo(v.current)}
            onError={() => setErr('error')}
          />
        ) : poster ? (
          <img class="vv-poster" src={poster} alt="" />
        ) : null}
        {loading && (
          <button type="button" class="vv-loading" aria-label={t('common.cancel')} onClick={close}>
            <Ring value={pct} size={56} />
            <span class="vfb-loading-pct">{Math.round(pct * 100)}%</span>
          </button>
        )}
        {loading && (
          <span class="vv-note">
            {t('common.loading')} {formatBytes(loaded, currentLang())} / {formatBytes(b.size, currentLang())} ({Math.round(pct * 100)}%)
            {eta ? ` · ${t('media.openEta', { left: eta })}` : ''}
          </span>
        )}
        {err && <div class="vv-err">{err === 'expired' ? t('media.bigExpired', { h: String(ttlHours(mediaLimits.value)) }) : t('msg.unsupported')}</div>}
        {fsErr && <span class="vv-note">{t('msg.unsupported')}</span>}
      </div>
    </div>
  );
}
