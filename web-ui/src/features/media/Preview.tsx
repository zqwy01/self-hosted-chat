import { useEffect, useRef, useState } from 'preact/hooks';
import { toast } from '../../app/toast';
import { MAX_ALBUM, MAX_MEDIA_SIZE } from '../../engine/body';
import { currentLang, t } from '../../i18n';
import { fileKind, formatBytes, sanitizeFileName, videoMimeFromName } from '../../media/filename';
import { classify, fmtLimit, mediaLimits, refreshLimits, ttlHours } from '../../media/limits';
import { type Processed, processOne } from '../../media/photos';
import { openOverlay } from '../../ui/overlays';
import { IconClose, IconPlus, IconSend } from '../../ui/Icons';
import { IconAlert, IconFileKind } from './icons';
import { takeReply } from '../messages/reply';
import { sender } from './sender';
import { isVideoFile, probeVideo } from '../../media/video';
import { type VideoQuality, compressSupported, compressVideo, compressedMime, estimateCompressedSize } from '../../media/compress';
import { etaText } from './progress';

export interface PreviewArgs {
  chatId: string;
  files: File[];
  mode: 'photo' | 'file' | 'video';
}

type VideoChoice = 'original' | VideoQuality;
const isCompressed = (c: VideoChoice): c is VideoQuality => c !== 'original';

export function openPreview(a: PreviewArgs): void {
  if (!a.files.length) return;
  openOverlay({
    id: 'media-preview',
    label: t(a.mode === 'photo' ? 'media.photo' : a.mode === 'video' ? 'media.video' : 'media.file'),
    render: (close) => <Preview {...a} close={close} />,
  });
}

interface Item {
  id: number;
  file: File;
  state: 'processing' | 'ready' | 'error' | 'asfile';
  res?: Extract<Processed, { ok: true }>['result'];
  url?: string;
  vmeta?: { w: number; h: number; duration: number; thumb?: string };
  vprobing?: boolean;
  /** A probe that returned no metadata (unsupported codec/container) is not retried in a loop. */
  vprobeFail?: boolean;
  /** Original vs compressed attachment (only in video mode). */
  choice: VideoChoice;
}

interface CompressJob {
  id: number;
  p: number;
  eta: string;
}

let uid = 0;

function Preview({ chatId, files, mode, close }: PreviewArgs & { close: () => void }) {
  const first = files.slice(0, mode === 'photo' ? MAX_ALBUM : mode === 'video' ? 10 : 50);
  const [items, setItems] = useState<Item[]>(() => first.map((file) => ({ id: ++uid, file, state: mode === 'photo' ? 'processing' : 'asfile', choice: 'original' })));
  const [sel, setSel] = useState(0);
  const [caption, setCaption] = useState('');
  const [job, setJob] = useState<CompressJob | null>(null);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const alive = useRef(true);
  const submitting = useRef(false);
  const abort = useRef<AbortController | null>(null);
  const urls = useRef(new Set<string>());
  const more = useRef<HTMLInputElement>(null);
  const composing = useRef(false);

  const patch = (id: number, p: Partial<Item>) => setItems((cur) => cur.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const enqueue = (list: Item[]) => {
    for (const it of list) {
      chain.current = chain.current.then(async () => {
        if (!alive.current) return;
        const r = await processOne(it.file); // one photo at a time: one decoded bitmap alive
        if (!alive.current) return;
        if (r.ok) {
          const url = URL.createObjectURL(r.result.blob);
          urls.current.add(url);
          patch(it.id, { state: 'ready', res: r.result, url });
        } else patch(it.id, { state: 'error' });
      });
    }
  };

  // For video files (attached as "video" or "file"), probe poster/duration (best-effort, once per item, before send).
  useEffect(() => {
    for (const it of items) {
      if (it.state !== 'asfile' || it.vprobing || it.vmeta || it.vprobeFail || !isVideoFile(it.file)) continue;
      patch(it.id, { vprobing: true });
      void probeVideo(it.file).then((m) => {
        if (!alive.current) return;
        patch(it.id, { vprobing: false, ...(m ? { vmeta: m } : { vprobeFail: true }) });
      });
    }
  }, [items]);
  useEffect(() => {
    if (mode === 'photo') enqueue(items);
    return () => {
      alive.current = false;
      abort.current?.abort();
      for (const u of urls.current) URL.revokeObjectURL(u);
      urls.current.clear();
    };
  }, []);

  useEffect(() => void refreshLimits(), []);
  // wait for photo processing, video probing and compression so metadata is never silently lost on send
  const busy = !!job || items.some((i) => i.state === 'processing' || i.vprobing);
  const mimeOk = (f: File): boolean => {
    const mt = f.type || videoMimeFromName(f.name) || 'application/octet-stream';
    return mt.length <= 100 && /^[\w.+-]+\/[\w.+-]+(;[\w=.+, \-"]+)?$/.test(mt);
  };
  const sendable = items.filter(
    (i) =>
      (i.state === 'ready' || i.state === 'asfile') &&
      classify(i.file.size) !== 'toobig' &&
      i.file.size >= 1 &&
      i.file.size <= MAX_MEDIA_SIZE &&
      sanitizeFileName(i.file.name).length <= 255 &&
      mimeOk(i.file),
  );

  const remove = (id: number) => {
    const rest = items.filter((i) => i.id !== id);
    const gone = items.find((i) => i.id === id);
    if (gone?.url) {
      URL.revokeObjectURL(gone.url);
      urls.current.delete(gone.url);
    }
    if (!rest.length) return close();
    setItems(rest);
    setSel((s) => Math.min(s, rest.length - 1));
  };
  const addMore = (list: FileList | null) => {
    if (!list?.length) return;
    const room = MAX_ALBUM - items.length;
    const add = Array.from(list)
      .slice(0, Math.max(0, room))
      .map((file): Item => ({ id: ++uid, file, state: 'processing', choice: 'original' }));
    if (!add.length) return;
    setItems((cur) => [...cur, ...add]);
    enqueue(add);
    if (more.current) more.current.value = '';
  };

  const submit = async () => {
    if (busy || submitting.current || !sendable.length) return;
    submitting.current = true;
    const s = sender();
    const photos = sendable.filter((i) => i.state === 'ready');
    const filesToCompress = sendable.filter((i) => i.state === 'asfile' && isCompressed(i.choice));
    const outputs = new Map<number, { blob: Blob; name: string; w: number; h: number; duration: number }>();

    // Compression runs in real time, one file at a time, with progress + cancel; failures keep the preview open so the original can still be sent.
    if (filesToCompress.length) {
      try {
        for (const it of filesToCompress) {
          if (!alive.current) return;
          const ac = new AbortController();
          abort.current = ac;
          const at = Date.now();
          setJob({ id: it.id, p: 0, eta: '' });
          const r = await compressVideo(it.file, it.choice as VideoQuality, (p) => {
            setJob({ id: it.id, p, eta: p > 0 ? etaText(p * 100, 100, Date.now() - at) : '' });
          }, ac.signal);
          const mime = compressedMime(r.blob);
          const ext = mime === 'video/mp4' ? 'mp4' : 'webm';
          const base = sanitizeFileName(it.file.name).replace(/\.[^.]+$/, '') || 'video';
          outputs.set(it.id, { blob: r.blob, name: sanitizeFileName(`${base}-${it.choice}.${ext}`), w: r.w, h: r.h, duration: r.duration });
        }
      } catch (e) {
        setJob(null);
        abort.current = null;
        submitting.current = false;
        if ((e as { name?: string })?.name !== 'AbortError') toast(t('media.compressFailed'));
        return;
      }
      setJob(null);
      abort.current = null;
    }
    if (!alive.current) return;

    // the pending reply (if any) goes with the FIRST message of this batch only, and the bar is cleared like after a text
    const { extras, restore } = takeReply(chatId);
    let queued = 0;
    try {
      if (photos.length) {
        s.photos(chatId, photos.map((i) => ({ blob: i.res!.blob, w: i.res!.w, h: i.res!.h, thumb: i.res!.thumb, bg: i.res!.bg })), caption, extras);
        queued++;
      }
      for (const i of sendable.filter((x) => x.state === 'asfile')) {
        const out = outputs.get(i.id);
        const f = out ? new File([out.blob], out.name, { type: out.blob.type || 'video/webm' }) : i.file;
        const meta = out ? { w: out.w, h: out.h, duration: out.duration, thumb: i.vmeta?.thumb } : i.vmeta;
        s.file(chatId, f, sanitizeFileName(f.name), queued ? {} : extras, meta);
        queued++;
      }
    } catch (e) {
      if (!queued) restore();
      submitting.current = false;
      throw e;
    }
    if (items.some((i) => i.state === 'error')) toast(t('media.skipped'));
    close();
  };

  const cur = items[Math.min(sel, items.length - 1)]!;
  return (
    <div class="pv">
      <header class="pv-bar">
        <button type="button" class="icon-btn" aria-label={t('common.close')} onClick={close}>
          <IconClose />
        </button>
        {items.length > 1 && (
          <span class="pv-count">
            {Math.min(sel, items.length - 1) + 1} / {items.length}
          </span>
        )}
      </header>

      {mode === 'photo' ? (
        <div class="pv-stage">
          {cur.state === 'processing' && <div class="pv-skel" aria-busy="true" aria-label={t('common.loading')} />}
          {cur.state === 'ready' && cur.url && <img class="pv-img" src={cur.url} alt="" />}
          {cur.state === 'ready' && cur.res && <span class="pv-size">{formatBytes(cur.res.blob.size, currentLang())}</span>}
          {cur.state === 'error' && (
            <div class="pv-err">
              <IconAlert />
              <p>{t('media.cantCompress')}</p>
              <button type="button" class="btn primary" onClick={() => patch(cur.id, { state: 'asfile' })}>
                {t('media.sendAsFile')}
              </button>
            </div>
          )}
          {cur.state === 'asfile' && <FileRow it={cur} />}
        </div>
      ) : (
        <ul class="pv-files">
          {items.map((it) => (
            <li key={it.id}>
              <FileRow
                it={it}
                video={mode === 'video'}
                job={job?.id === it.id ? job : undefined}
                onChoice={(c) => patch(it.id, { choice: c })}
                onCancel={() => abort.current?.abort()}
              />
              {items.length > 1 && (
                <button type="button" class="icon-btn" aria-label={t('media.remove')} onClick={() => remove(it.id)}>
                  <IconClose />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {mode === 'photo' && (
        <div class="pv-strip" role="listbox" aria-label={t('media.photo')}>
          {items.map((it, i) => (
            <div key={it.id} class="pv-thumb-wrap">
              <button type="button" role="option" aria-selected={i === sel} class={`pv-thumb${i === sel ? ' sel' : ''}`} onClick={() => setSel(i)} aria-label={`${i + 1}`}>
                {it.url ? <img src={it.url} alt="" /> : it.state === 'error' || it.state === 'asfile' ? <IconAlert /> : <span class="pv-skel sm" />}
              </button>
              {items.length > 1 && (
                <button type="button" class="pv-x" aria-label={t('media.remove')} onClick={() => remove(it.id)}>
                  <IconClose width={14} height={14} />
                </button>
              )}
            </div>
          ))}
          {items.length < MAX_ALBUM && (
            <button type="button" class="pv-thumb add" aria-label={t('media.addMore')} onClick={() => more.current?.click()}>
              <IconPlus />
            </button>
          )}
          <input ref={more} type="file" accept="image/*" multiple hidden onChange={(e) => addMore((e.currentTarget as HTMLInputElement).files)} />
        </div>
      )}

      <form
        class="pv-foot"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {mode === 'photo' ? (
          <input
            class="pv-cap"
            type="text"
            maxLength={1000}
            enterKeyHint="send"
            placeholder={t('media.caption')}
            aria-label={t('media.caption')}
            value={caption}
            onInput={(e) => setCaption((e.currentTarget as HTMLInputElement).value)}
            onCompositionStart={() => (composing.current = true)}
            onCompositionEnd={() => setTimeout(() => (composing.current = false), 0)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && composing.current) e.preventDefault();
            }}
          />
        ) : (
          <span class="pv-cap-spacer" />
        )}
        <button type="submit" class="send in pv-send" aria-label={t('chat.send')} disabled={busy || !sendable.length}>
          <IconSend />
        </button>
      </form>
    </div>
  );
}

/** The line under a file that is not an ordinary small one: what happens to it on the server, or why it cannot be sent. */
function BigNote({ size }: { size: number }) {
  const l = mediaLimits.value;
  const c = classify(size, l);
  if (c === 'small') return null;
  if (c === 'toobig') return <p class="pv-note err" role="alert">{t('media.tooBig', { max: fmtLimit(l.bigMax) })}</p>;
  return (
    <p class="pv-note" role="note">
      {t('media.bigNotice', { h: String(ttlHours(l)), max: fmtLimit(l.bigMax), daily: fmtLimit(l.bigDaily), left: fmtLimit(Math.max(0, l.bigDaily - l.bigUsed)) })}
    </p>
  );
}

function FileRow({ it, video = false, job, onChoice, onCancel }: { it: Item; video?: boolean; job?: CompressJob; onChoice?: (c: VideoChoice) => void; onCancel?: () => void }) {
  const name = sanitizeFileName(it.file.name);
  const mime = it.file.type || videoMimeFromName(name) || 'application/octet-stream';
  return (
    <div class="pv-file-wrap">
      <div class="pv-file">
        <span class="fb-icon">
          <span class="fb-glyph">
            <IconFileKind kind={fileKind(mime, name)} />
          </span>
        </span>
        <span class="fb-text">
          <span class="fb-name">
            <bdi>{name}</bdi>
          </span>
          <span class="fb-size">{formatBytes(it.file.size, currentLang())}</span>
        </span>
      </div>
      <BigNote size={it.file.size} />
      {video && (compressSupported() || job) && (
        <>
          <div class="pv-opts" role="radiogroup" aria-label={t('media.video')}>
            {(['original', 'hd', 'sd'] as VideoChoice[]).map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={it.choice === c}
                disabled={!!job}
                class={`pv-opt${it.choice === c ? ' sel' : ''}`}
                onClick={() => onChoice?.(c)}
              >
                <span>{c === 'original' ? t('media.videoOriginal') : c === 'hd' ? t('media.compressHd') : t('media.compressSd')}</span>
                {c !== 'original' && it.vmeta?.duration ? (
                  <small>{t('media.videoEstimate', { size: formatBytes(estimateCompressedSize(c, it.vmeta.duration), currentLang()) })}</small>
                ) : undefined}
              </button>
            ))}
          </div>
          {it.choice !== 'original' && !job && <p class="pv-note">{t('media.compressHint')}</p>}
          {job && (
            <div class="pv-prog-wrap" role="status">
              <div class="pv-prog"><i style={{ width: `${Math.round(job.p * 100)}%` }} /></div>
              <span>{Math.round(job.p * 100)}%{job.eta ? ` · ${t('media.openEta', { left: job.eta })}` : ''}</span>
              <button type="button" class="icon-btn" aria-label={t('common.cancel')} onClick={onCancel}>
                <IconClose width={16} height={16} />
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
