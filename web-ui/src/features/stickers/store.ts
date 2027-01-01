/**
 * The user's own sticker packs. Stored locally (IndexedDB, separate from the encrypted chat store: these are the user's private assets,
 * never shared with the server until a sticker is sent as a normal end-to-end encrypted attachment).
 */
import { signal } from '@preact/signals';
import { STICKER_MAX_SIZE } from '../../engine/body';

const DB = 'chat-stickers';
const VERSION = 1;
const PACKS = 'packs';
const ITEMS = 'items';
export const DEFAULT_PACK_ID = 'my';
/** Cap the local library so a huge import cannot fill the device. */
export const MAX_STICKERS = 200;
const MAX_SIDE = 256;

export interface Pack {
  id: string;
  name: string;
  at: number;
}
export interface StoredSticker {
  id: string;
  packId: string;
  name: string;
  mime: string;
  blob: Blob;
  w: number;
  h: number;
  at: number;
}

/** Bumped after every write so open pickers refresh their grid. */
export const stickersVersion = signal(0);

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  return (dbp ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB unavailable'));
    const r = indexedDB.open(DB, VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains(PACKS)) d.createObjectStore(PACKS, { keyPath: 'id' });
      if (!d.objectStoreNames.contains(ITEMS)) d.createObjectStore(ITEMS, { keyPath: 'id' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('idb open failed'));
    r.onblocked = () => reject(new Error('idb open blocked'));
  }).catch((e: unknown) => {
    dbp = null; // a transient blocked/failed open must not poison every later attempt
    throw e;
  }));
}

const wrap = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('idb request failed'));
  });

async function all<T>(store: string): Promise<T[]> {
  const d = await db();
  return wrap(d.transaction(store).objectStore(store).getAll()) as Promise<T[]>;
}
async function put<T>(store: string, value: T): Promise<void> {
  const d = await db();
  await new Promise<void>((resolve, reject) => {
    const tx = d.transaction(store, 'readwrite');
    tx.objectStore(store).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('idb write failed'));
    tx.onabort = () => reject(tx.error ?? new Error('idb write aborted'));
  });
}
async function del(store: string, key: string): Promise<void> {
  const d = await db();
  await new Promise<void>((resolve, reject) => {
    const tx = d.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('idb delete failed'));
    tx.onabort = () => reject(tx.error ?? new Error('idb delete aborted'));
  });
}

export async function listPacks(): Promise<Pack[]> {
  const packs = await all<Pack>(PACKS);
  if (!packs.some((p) => p.id === DEFAULT_PACK_ID)) {
    const def: Pack = { id: DEFAULT_PACK_ID, name: '', at: 0 };
    await put(PACKS, def);
    packs.unshift(def);
  }
  return packs.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}

export async function listStored(): Promise<StoredSticker[]> {
  return (await all<StoredSticker>(ITEMS)).sort((a, b) => b.at - a.at);
}

export async function getItem(id: string): Promise<StoredSticker | undefined> {
  const d = await db();
  return wrap(d.transaction(ITEMS).objectStore(ITEMS).get(id)) as Promise<StoredSticker | undefined>;
}

export async function createPack(name: string): Promise<Pack> {
  const p: Pack = { id: crypto.randomUUID(), name: name.trim().slice(0, 40) || ' Pack', at: Date.now() };
  await put(PACKS, p);
  stickersVersion.value++;
  return p;
}

export async function deletePack(id: string): Promise<void> {
  if (id === DEFAULT_PACK_ID) {
    // the default pack cannot be removed, only emptied
    for (const it of await listStored()) if (it.packId === id) await del(ITEMS, it.id);
  } else {
    const d = await db();
    await new Promise<void>((resolve, reject) => {
      const tx = d.transaction([PACKS, ITEMS], 'readwrite');
      tx.objectStore(PACKS).delete(id);
      const idx = tx.objectStore(ITEMS);
      const req = idx.openCursor();
      req.onsuccess = () => {
        const c = req.result;
        if (!c) return;
        if ((c.value as StoredSticker).packId === id) c.delete();
        c.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('idb delete failed'));
      tx.onabort = () => reject(tx.error ?? new Error('idb delete aborted'));
    });
  }
  stickersVersion.value++;
}

export async function deleteItem(id: string): Promise<void> {
  await del(ITEMS, id);
  stickersVersion.value++;
}

/** Downscales large imports to <= 256 px (preserving transparency) so personal packs stay small; never enlarges. */
async function normalize(file: Blob): Promise<{ blob: Blob; w: number; h: number; mime: string }> {
  if (!/^image\//.test(file.type) || file.size > STICKER_MAX_SIZE) throw new Error('bad image');
  if (typeof createImageBitmap !== 'function') return { blob: file, w: 192, h: 192, mime: file.type };
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  if (scale === 1 && file.type === 'image/png') {
    bmp.close();
    return { blob: file, w, h, mime: file.type };
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const cx = canvas.getContext('2d');
  if (!cx) {
    bmp.close();
    return { blob: file, w, h, mime: file.type };
  }
  cx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const out = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
  return out ? { blob: out, w, h, mime: 'image/png' } : { blob: file, w, h, mime: file.type };
}

/** Imports image files into a pack; returns how many were added (bad / oversized files are skipped). */
export async function addFiles(packId: string, files: File[]): Promise<number> {
  const have = await listStored();
  let used = have.length;
  let added = 0;
  for (const f of files) {
    if (used >= MAX_STICKERS) break;
    try {
      const n = await normalize(f);
      const st: StoredSticker = {
        id: crypto.randomUUID(),
        packId,
        name: f.name.slice(0, 80),
        mime: n.mime,
        blob: n.blob,
        w: n.w,
        h: n.h,
        at: Date.now() + added,
      };
      await put(ITEMS, st);
      used++;
      added++;
    } catch {
      /* skip non-images / oversized files */
    }
  }
  if (added) stickersVersion.value++;
  return added;
}

const sameBytes = async (a: Blob, b: Blob): Promise<boolean> => {
  if (a.size !== b.size) return false;
  const [x, y] = await Promise.all([a.arrayBuffer(), b.arrayBuffer()]);
  const u = new Uint8Array(x);
  const v = new Uint8Array(y);
  for (let i = 0; i < u.length; i++) if (u[i] !== v[i]) return false;
  return true;
};

/** Saves a decrypted sticker received in chat into the personal default pack (idempotent; returns false only on full library / bad image). */
export async function addReceived(blob: Blob, name?: string): Promise<boolean> {
  const have = await listStored();
  if (have.length >= MAX_STICKERS) return false;
  let n: Awaited<ReturnType<typeof normalize>>;
  try {
    n = await normalize(blob);
  } catch {
    return false;
  }
  for (const it of have) if (await sameBytes(it.blob, n.blob)) return true;
  const st: StoredSticker = {
    id: crypto.randomUUID(),
    packId: DEFAULT_PACK_ID,
    name: (name ?? '').slice(0, 80),
    mime: n.mime,
    blob: n.blob,
    w: n.w,
    h: n.h,
    at: Date.now(),
  };
  await put(ITEMS, st);
  stickersVersion.value++;
  return true;
}
