import { useEffect, useRef, useState } from 'preact/hooks';
import type { MessageView } from '../../engine';
import type { FileBody } from '../../engine/body';
import { currentLang, t } from '../../i18n';
import { fileKind, formatBytes, formatDuration, sanitizeFileName } from '../../media/filename';
import { MediaError } from '../../media/errors';
import { mediaCache } from '../../media/cache';
import { saveBlob } from '../../media/save';
import { openSaveSink } from '../../media/filesink';
import { classify, mediaLimits, refreshLimits, ttlHours } from '../../media/limits';
import { player } from '../../media/player';
import { IconAlert, IconCheck, IconDownload, IconExpand, IconFileKind, IconPlay, Ring } from './icons';
import { fetchMediaBlob, limited, streamMedia } from './net';
import { etaText } from './progress';
import { openVideoViewer } from './VideoViewer';
import { releaseVideo, takeVideo } from './videoPlay';
import { cs } from '../cards/ui/strings';

type St = { s: 'idle' | 'loading' | 'done' | 'error' | 'expired'; p: number; err?: string };
/** From this size a file is written to disk as it arrives instead of being collected in memory first. */
const STREAM_FROM = 64 * 1024 * 1024;
/** Videos up to this size can be decrypted for inline playback (kept in memory as a blob URL).
 * Kept at STREAM_FROM so we never force-download a video that would be loaded into memory anyway. */
const MAX_INLINE_VIDEO = STREAM_FROM;

export function FileBubble({ msg }: { msg: MessageView }) {
  const b = msg.body as FileBody | null;
  const [st, setSt] = useState<St>({ s: 'idle', p: 0 });
  const [stStarted, setStStarted] = useState(0);
  const ctl = useRef<AbortController | null>(null);
  const vctl = useRef<AbortController | null>(null);
  const vid = useRef<HTMLVideoElement>(null);
  const held = useRef<string | null>(null);
  const [vLoading, setVLoading] = useState(false);
  const [vLoaded, setVLoaded] = useState(0);
  const [vStarted, setVStarted] = useState(0);
  const [vPlaying, setVPlaying] = useState(false);
  const [vReady, setVReady] = useState(false); // source attached / controls visible
  const [vErr, setVErr] = useState<string | null>(null);
  useEffect(
    () => () => {
      ctl.current?.abort();
      vctl.current?.abort();
      const v = vid.current;
      if (v) {
        v.pause();
        releaseVideo(v);
        v.removeAttribute('src');
        v.load();
      }
      if (held.current !== null) mediaCache.release(held.current);
      held.current = null;
    },
    [],
  );
  useEffect(() => void refreshLimits(), []); // what counts as a big file is the server's choice
  if (!b || b.t !== 'file') return <span class="muted-text">{t('msg.unsupported')}</span>;
  const name = sanitizeFileName(b.name); // the sender is not trusted
  const kind = fileKind(b.mime, name);
  const lim = mediaLimits.value;
  const big = classify(b.size, lim) !== 'small';
  // a big file is deleted from the server `ttl` after it was uploaded; the message time is close enough to tell (a grace of 10 min)
  const expired = st.s === 'expired' || (big && Date.now() - msg.ts > lim.ttl * 1000 + 600_000);
  const isVideo = kind === 'video';
  // Try inline playback for any video under the inline size limit. canPlayType() is unreliable for real-world mobile codecs/containers,
  // so we attempt playback and fall back to an error + Download button on failure instead of forcing download up front.
  const canPlay = isVideo && typeof document !== 'undefined';

  const tap = async () => {
    if (st.s === 'loading') {
      ctl.current?.abort();
      setSt({ s: 'idle', p: 0 });
      return;
    }
    const c = (ctl.current = new AbortController());
    const stream = b.size >= STREAM_FROM;
    let sink: Awaited<ReturnType<typeof openSaveSink>> | null = null;
    setSt({ s: 'loading', p: 0 });
    setStStarted(Date.now());
    try {
      // the save target is opened FIRST: the file picker / download start needs the tap's user gesture
      if (stream) sink = await openSaveSink(name, b.size);
      if (sink) {
        try {
          await streamMedia(b, sink, { signal: c.signal, onProgress: (n) => setSt({ s: 'loading', p: n / b.size }) });
          await sink.close();
        } catch (e) {
          await sink.abort();
          throw e;
        }
      } else {
        const blob = await fetchMediaBlob(b, { signal: c.signal, onProgress: (n) => setSt({ s: 'loading', p: n / b.size }) });
        saveBlob(blob, name);
      }
      setSt({ s: 'done', p: 1 });
      setTimeout(() => setSt((x) => (x.s === 'done' ? { s: 'idle', p: 0 } : x)), 1800);
    } catch (e) {
      const code = e instanceof MediaError ? e.code : undefined;
      if (code === 'canceled') setSt({ s: 'idle', p: 0 });
      else if (code === 'expired') setSt({ s: 'expired', p: 0 });
      else setSt({ s: 'error', p: 0, err: code });
    }
  };

  const note = expired ? t('media.bigExpired', { h: String(ttlHours(lim)) }) : st.s === 'error' && st.err === 'unsupported' ? t('media.cantSaveBig') : big ? t('media.bigKept', { h: String(ttlHours(lim)) }) : '';
  const isMd = /\.(md|markdown)$/i.test(name) && b.size <= 60_000 && !expired;
  const openArticle = async () => {
    try {
      const blob = await fetchMediaBlob(b, {});
      const md = (await blob.text()).slice(0, 50_000);
      const { openReader } = await import('../article/ArticleBubble');
      await openReader(name.replace(/\.(md|markdown)$/i, ''), md, `file:${msg.chatId}:${msg.senderUserId}:${msg.clientMsgId}`);
    } catch {
      setSt({ s: 'error', p: 0 });
    }
  };

  // Inline video player (for video files). Decrypts to a cached blob URL on first play; never loads above MAX_INLINE_VIDEO.
  if (isVideo) {
    const tooBigInline = !expired && b.size > MAX_INLINE_VIDEO;
    const inline = !expired && !tooBigInline && canPlay;
    const play = async () => {
      const v = vid.current;
      if (!v || !inline) return;
      if (vLoading) { // tap again cancels an in-flight decrypt
        vctl.current?.abort();
        setVLoading(false);
        setVLoaded(0);
        return;
      }
      if (!v.paused) {
        v.pause();
        return;
      }
      setVErr(null);
      // src already loaded (e.g. after decrypt): play synchronously in the user gesture (important on Android).
      if (v.getAttribute('src')) {
        takeVideo(v);
        player().pause();
        try {
          await v.play();
        } catch {
          if (v.error) {
            setVErr('error');
            setVReady(false);
            v.removeAttribute('src');
            v.load();
          }
        }
        return;
      }
      const c = (vctl.current = new AbortController());
      setVLoading(true);
      setVLoaded(0);
      setVStarted(Date.now());
      try {
        const url = await mediaCache.load(b.mediaId, () => limited(() => fetchMediaBlob(b, { signal: c.signal, onProgress: (n) => setVLoaded(n) })));
        if (held.current !== b.mediaId) {
          mediaCache.retain(b.mediaId);
          held.current = b.mediaId;
        }
        v.src = url;
        v.preload = 'auto';
        v.load();
        // Reveal controls once a source exists so Android can start playback via a real tap even if programmatic play() is blocked after the async decrypt.
        setVReady(true);
      } catch (e) {
        if (!(e instanceof MediaError && e.code === 'canceled')) {
          const code = e instanceof MediaError ? e.code : undefined;
          if (code === 'expired') setSt({ s: 'expired', p: 0 });
          else setVErr(code || 'error');
        }
        setVLoading(false);
        return;
      }
      setVLoading(false);
      // autoplay may be blocked on Android after the async decrypt (gesture lost); native controls remain as fallback.
      takeVideo(v);
      player().pause();
      try {
        await v.play();
      } catch {
        if (v.error) {
          setVErr('error');
          setVReady(false);
          v.removeAttribute('src');
          v.load();
        }
      }
    };
    const poster = b.thumb ? `data:image/jpeg;base64,${b.thumb}` : undefined;
    const dur = typeof b.duration === 'number' && b.duration > 0 ? formatDuration(b.duration) : '';
    const vPct = b.size ? Math.min(1, vLoaded / b.size) : 0;
    const vEta = vLoading ? etaText(vLoaded, b.size, Date.now() - vStarted) : '';
    const dlLoaded = st.p * b.size;
    const dlEta = st.s === 'loading' ? etaText(dlLoaded, b.size, Date.now() - stStarted) : '';
    // Clamp the preview aspect ratio (like photos) so a tall phone recording does not make a giant bubble before download.
    const raw = b.w && b.h && b.w > 0 && b.h > 0 ? b.w / b.h : 16 / 9;
    const ratio = Number.isFinite(raw) ? Math.max(0.6, Math.min(1.8, raw)) : 16 / 9;
    return (
      <div class={`vfb${vPlaying ? ' playing' : ''}${expired ? ' st-expired' : ''}`}>
        <div class="vfb-frame" style={{ aspectRatio: String(ratio) }}>
          {poster && !vPlaying && !vReady && <img class="vfb-poster" src={poster} alt="" />}
          <video
            ref={vid}
            class={`vfb-video${vReady ? ' on' : ''}`}
            playsInline
            webkit-playsinline="true"
            preload="metadata"
            controls={vReady}
            poster={poster}
            onPlay={() => {
              takeVideo(vid.current);
              player().pause();
              setVPlaying(true);
            }}
            onPause={() => {
              releaseVideo(vid.current);
              setVPlaying(false);
            }}
            onEnded={() => {
              releaseVideo(vid.current);
              setVPlaying(false);
            }}
            onLoadedMetadata={() => setVReady(true)}
            onLoadedData={() => setVReady(true)}
            onError={() => {
              if (vid.current?.getAttribute('src')) {
                setVErr('error');
                setVReady(false);
                setVLoading(false);
              }
            }}
          />
          {!vReady && !vLoading && !expired && (
            <button type="button" class="vn-btn vfb-btn" aria-label={inline ? t('vnote.play') : t('common.download')} onClick={() => void (inline ? play() : tap())}>
              {inline ? <IconPlay /> : <IconDownload />}
            </button>
          )}
          {inline && !expired && (
            <button type="button" class="vfb-expand" aria-label={t('media.videoExpand')} onClick={() => openVideoViewer(b)}>
              <IconExpand />
            </button>
          )}
          {vLoading && (
            <button type="button" class="vfb-loading" aria-label={t('common.cancel')} onClick={() => void play()}>
              <Ring value={vPct} size={56} />
              <span class="vfb-loading-pct">{Math.round(vPct * 100)}%</span>
            </button>
          )}
          {expired && <div class="vfb-expired">{t('media.bigExpired', { h: String(ttlHours(lim)) })}</div>}
        </div>
        <div class="vfb-meta">
          <span class="fb-name" title={name}><bdi>{name}</bdi></span>
          <span class="fb-size">{formatBytes(b.size, currentLang())}{dur ? ` · ${dur}` : ''}</span>
          {vLoading && <span class="fb-note fb-progress">{t('common.loading')} {formatBytes(vLoaded, currentLang())} / {formatBytes(b.size, currentLang())} ({Math.round(vPct * 100)}%){vEta ? ` · ${t('media.openEta', { left: vEta })}` : ''}</span>}
          {st.s === 'loading' && <span class="fb-note fb-progress">{t('common.loading')} {formatBytes(dlLoaded, currentLang())} / {formatBytes(b.size, currentLang())} ({Math.round(st.p * 100)}%){dlEta ? ` · ${t('media.openEta', { left: dlEta })}` : ''}</span>}
          {vErr && <span class="fb-note">{vErr === 'expired' ? t('media.bigExpired', { h: String(ttlHours(lim)) }) : t('msg.unsupported')}</span>}
          {!vErr && note && <span class="fb-note">{note}</span>}
          {!vErr && !note && tooBigInline && <span class="fb-note">{t('media.bigKept', { h: String(ttlHours(lim)) })}</span>}
        </div>
        <div class="vfb-actions">
          <button type="button" class="btn secondary vfb-dl" onClick={() => void tap()} aria-label={t('common.download') || 'Download'}>
            {st.s === 'loading' ? <Ring value={st.p} size={20} /> : st.s === 'done' ? <IconCheck /> : <IconDownload />}
            <span>{st.s === 'loading' ? `${Math.round(st.p * 100)}%` : (t('common.download') || 'Download')}</span>
          </button>
        </div>
      </div>
    );
  }

  const main = (
    <button type="button" class={`fb st-${expired ? 'expired' : st.s}`} onClick={() => void tap()} aria-label={`${name}, ${formatBytes(b.size, currentLang())}`}>
      <span class="fb-icon">
        {st.s === 'loading' && <Ring value={st.p} size={48} />}
        <span class="fb-glyph">{st.s === 'idle' ? <IconFileKind kind={kind} /> : st.s === 'done' ? <IconCheck /> : st.s === 'error' ? <IconAlert /> : <IconDownload />}</span>
      </span>
      <span class="fb-text">
        <span class="fb-name">
          <bdi>{name}</bdi>
        </span>
        <span class="fb-size">{formatBytes(b.size, currentLang())}</span>
        {note && <span class="fb-note">{note}</span>}
      </span>
      <span class="fb-dl" aria-hidden="true">
        {st.s === 'idle' && <IconDownload />}
      </span>
    </button>
  );
  return isMd ? (
    <span class="fb-wrap">
      {main}
      <button type="button" class="fb-art" onClick={() => void openArticle()}>
        {cs('artOpenAs')}
      </button>
    </span>
  ) : (
    main
  );
}
