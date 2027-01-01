import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { t } from '../../i18n';
import { builtinGifs, type GifItem } from './builtin';
import { addFiles, deleteItem, gifsVersion, listStored, type StoredGif } from './store';
import '../stickers/stickers.css';
import './gifs.css';

function useStoredUrls(items: StoredGif[]): Map<string, string> {
  const [urls, setUrls] = useState<Map<string, string>>(() => new Map());
  const urlsRef = useRef<Map<string, string>>(urls);
  urlsRef.current = urls;
  useEffect(() => {
    const next = new Map<string, string>();
    for (const it of items) {
      const prev = urlsRef.current.get(it.id);
      next.set(it.id, prev ?? URL.createObjectURL(it.blob));
    }
    for (const [id, u] of urlsRef.current) if (!next.has(id)) URL.revokeObjectURL(u);
    urlsRef.current = next;
    setUrls(next);
    return () => { for (const u of next.values()) URL.revokeObjectURL(u); };
  }, [items]);
  return urls;
}

/** GIF tab of the unified emoji/sticker/GIF picker: built-in + user's own GIFs. */
export function GifPanel({ onPick }: { onPick(it: GifItem): void }) {
  const [tab, setTab] = useState<'builtin' | 'my'>('builtin');
  const [stored, setStored] = useState<StoredGif[]>([]);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const gifs = useMemo(builtinGifs, []);

  useEffect(() => {
    void listStored().then(setStored).catch(() => undefined);
  }, [gifsVersion.value]);

  const urls = useStoredUrls(stored);
  const myItems = useMemo<GifItem[]>(
    () => stored.map((s) => ({ id: s.id, name: s.name || 'gif', url: urls.get(s.id) ?? '', source: 'custom' })),
    [stored, urls],
  );

  const importFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      await addFiles(Array.from(files));
      setStored(await listStored());
      setTab('my');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <>
      <div class="stk-tabs">
        <button type="button" class={`stk-tab${tab === 'builtin' ? ' on' : ''}`} onClick={() => setTab('builtin')}>{t('gif.builtin')}</button>
        <button type="button" class={`stk-tab${tab === 'my' ? ' on' : ''}`} onClick={() => setTab('my')}>{t('gif.my')}</button>
      </div>
      <div class="gif-scroll">
        {tab === 'builtin' ? (
          <>
            <div class="gif-grid">
              {gifs.map((g) => (
                <button key={g.id} type="button" class="gif-cell" title={g.name} aria-label={g.name} onClick={() => onPick(g)}>
                  <img src={g.url} alt="" loading="lazy" draggable={false} />
                </button>
              ))}
            </div>
            <p class="gif-hint">{t('gif.builtinHint')}</p>
          </>
        ) : (
          <>
            <div class="stk-tools">
              <button type="button" class="stk-tool" disabled={busy} onClick={() => fileRef.current?.click()}>{t('gif.import')}</button>
              <span class="stk-count">{t('gif.count', { n: myItems.length })}</span>
            </div>
            {myItems.length ? (
              <div class="gif-grid">
                {myItems.map((it) => (
                  <div key={it.id} class="stk-wrap">
                    <button type="button" class="gif-cell" title={it.name} aria-label={it.name} onClick={() => onPick(it)}>
                      <img src={it.url} alt="" loading="lazy" draggable={false} />
                    </button>
                    <button type="button" class="stk-del" title={t('sticker.remove')} aria-label={t('sticker.remove')} onClick={() => void deleteItem(it.id)}>×</button>
                  </div>
                ))}
              </div>
            ) : (
              <p class="gif-hint">{t('gif.empty')}</p>
            )}
          </>
        )}
      </div>
      <input ref={fileRef} type="file" accept="image/gif" multiple hidden onChange={(e) => void importFiles((e.currentTarget as HTMLInputElement).files)} />
    </>
  );
}
