/**
 * User's own GIFs. Stored locally (IndexedDB). GIFs are sent as normal end-to-end encrypted attachments.
 */
import { signal } from '@preact/signals';
import { GIF_MAX_SIZE } from '../../engine/body';

const DB = 'chat-gifs';
const VERSION = 1;
const ITEMS = 'items';
export const MAX_GIFS = 100;

export interface StoredGif {
  id: string;
  name: string;
  mime: string;
  blob: Blob;
  w: number;
  h: number;
  at: number;
}

export const gifsVersion = signal(0);

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  return (dbp ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB unavailable'));
    const r = indexedDB.open(DB, VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains(ITEMS)) d.createObjectStore(ITEMS, { keyPath: 'id' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('idb open failed'));
    r.onblocked = () => reject(new Error('idb open blocked'));
  }).catch((e: unknown) => {
    dbp = null;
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

export async function listStored(): Promise<StoredGif[]> {
  return (await all<StoredGif>(ITEMS)).sort((a, b) => b.at - a.at);
}

export async function getItem(id: string): Promise<StoredGif | undefined> {
  const d = await db();
  return wrap(d.transaction(ITEMS).objectStore(ITEMS).get(id)) as Promise<StoredGif | undefined>;
}

export async function deleteItem(id: string): Promise<void> {
  await del(ITEMS, id);
  gifsVersion.value++;
}

async function dims(file: Blob): Promise<{ w: number; h: number }> {
  if (typeof createImageBitmap === 'function') {
    const bmp = await createImageBitmap(file);
    const d = { w: bmp.width, h: bmp.height };
    bmp.close();
    return d;
  }
  return await new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve({ w: img.naturalWidth || 128, h: img.naturalHeight || 128 }); };
    img.onerror = () => { URL.revokeObjectURL(url); resolve({ w: 128, h: 128 }); };
    img.src = url;
  });
}

export async function addFiles(files: File[]): Promise<number> {
  const have = await listStored();
  let used = have.length;
  let added = 0;
  for (const f of files) {
    if (used >= MAX_GIFS) break;
    if (f.type !== 'image/gif' && !/\.gif$/i.test(f.name)) continue;
    if (f.size <= 0 || f.size > GIF_MAX_SIZE) continue;
    try {
      const d = await dims(f);
      const st: StoredGif = { id: crypto.randomUUID(), name: f.name.slice(0, 80), mime: 'image/gif', blob: f, w: d.w, h: d.h, at: Date.now() + added };
      await put(ITEMS, st);
      used++;
      added++;
    } catch {
      /* skip bad file */
    }
  }
  if (added) gifsVersion.value++;
  return added;
}
