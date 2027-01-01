import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { t } from '../../i18n';
import { builtinItems, type StickerItem } from './builtin';
import { addFiles, createPack, DEFAULT_PACK_ID, deleteItem, deletePack, listPacks, listStored, stickersVersion, type Pack, type StoredSticker } from './store';
import './stickers.css';

/** Holds object URLs for personal stickers and revokes them when the library changes or the panel unmounts. */
function useStoredUrls(items: StoredSticker[]): Map<string, string> {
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
    return () => {
      for (const u of next.values()) URL.revokeObjectURL(u);
    };
  }, [items]);
  return urls;
}

/** Sticker tab content of the unified emoji / sticker / GIF picker. */
export function StickerPanel({ onPick }: { onPick(it: StickerItem): void }) {
  const [tab, setTab] = useState('builtin');
  const [packs, setPacks] = useState<Pack[]>([]);
  const [stored, setStored] = useState<StoredSticker[]>([]);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void Promise.all([listPacks(), listStored()])
      .then(([p, s]) => {
        setPacks(p);
        setStored(s);
      })
      .catch(() => undefined); // no IndexedDB (private/locked-down mode): built-in stickers still work
  }, [stickersVersion.value]);

  const urls = useStoredUrls(stored);
  const builtin = useMemo(builtinItems, []);
  const customItems = useMemo<StickerItem[]>(
    () => stored.filter((s) => tab === 'all' || s.packId === tab).map((s) => ({
      id: s.id,
      source: 'custom',
      name: s.name,
      url: urls.get(s.id) ?? '',
      packId: s.packId,
    })),
    [stored, urls, tab],
  );

  const refresh = async () => {
    const [p, s] = await Promise.all([listPacks(), listStored()]);
    setPacks(p);
    setStored(s);
  };

  const importInto = async (packId: string, files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      await addFiles(packId, Array.from(files));
      await refresh();
      setTab(packId);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const newPack = async () => {
    const name = window.prompt(t('sticker.packName'))?.trim();
    if (!name) return;
    const p = await createPack(name);
    setTab(p.id);
  };

  const isBuiltin = tab === 'builtin';
  const curPack = packs.find((p) => p.id === tab);

  return (
    <>
      <div class="stk-tabs">
        <button type="button" class={`stk-tab${isBuiltin ? ' on' : ''}`} onClick={() => setTab('builtin')}>
          {t('sticker.builtin')}
        </button>
        {packs.map((p) => (
          <button key={p.id} type="button" class={`stk-tab${tab === p.id ? ' on' : ''}`} onClick={() => setTab(p.id)}>
            {p.id === DEFAULT_PACK_ID ? t('sticker.my') : p.name}
          </button>
        ))}
        <button type="button" class="stk-tab stk-add" title={t('sticker.newPack')} aria-label={t('sticker.newPack')} onClick={newPack}>
          +
        </button>
      </div>
      <div class="stk-scroll">
        {isBuiltin ? (
          <div class="stk-grid">
            {builtin.map((it) => (
              <button key={it.id} type="button" class="stk-cell" title={it.name} aria-label={it.name} onClick={() => onPick(it)}>
                <img src={it.url} alt="" loading="lazy" draggable={false} />
              </button>
            ))}
          </div>
        ) : (
          <>
            <div class="stk-tools">
              <button type="button" class="stk-tool" disabled={busy} onClick={() => fileRef.current?.click()}>
                {t('sticker.import')}
              </button>
              <button
                type="button"
                class="stk-tool"
                disabled={busy}
                onClick={() => {
                  void deletePack(tab).then(async () => {
                    await refresh();
                    setTab('builtin');
                  });
                }}
              >
                {tab === DEFAULT_PACK_ID ? t('sticker.clear') : t('sticker.deletePack')}
              </button>
              <span class="stk-count">{t('sticker.count', { n: customItems.length })}</span>
            </div>
            {customItems.length ? (
              <div class="stk-grid">
                {customItems.map((it) => (
                  <div key={it.id} class="stk-wrap">
                    <button type="button" class="stk-cell" title={it.name} aria-label={it.name} onClick={() => onPick(it)}>
                      <img src={it.url} alt="" loading="lazy" draggable={false} />
                    </button>
                    <button
                      type="button"
                      class="stk-del"
                      title={t('sticker.remove')}
                      aria-label={t('sticker.remove')}
                      onClick={() => void deleteItem(it.id)}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p class="stk-empty">{t('sticker.empty')}</p>
            )}
          </>
        )}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => void importInto(tab, (e.currentTarget as HTMLInputElement).files)}
      />
      {curPack && curPack.id !== DEFAULT_PACK_ID && <div class="stk-foot">{curPack.name}</div>}
    </>
  );
}
