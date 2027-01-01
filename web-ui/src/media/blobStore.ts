/**
 * Best-effort persistent cache of decrypted media blobs (IndexedDB). MediaCache keeps object URLs in memory only, so without this
 * a video would be downloaded and decrypted again after every reload. Everything here is plaintext: lock / erase / message deletion
 * clears it (see cache.ts). Never throws — IndexedDB can be unavailable (private mode, quota, blocked storage).
 */

const DB = 'chat-media-cache';
const VERSION = 1;
const STORE = 'blobs';

interface Rec {
  id: string;
  blob: Blob;
  size: number;
  at: number;
}

/** Keep a modest budget: encrypted originals stay on the server, this is only the decoded copy of media already opened. */
function budget(): { maxBytes: number; maxItems: number } {
  const mem = (typeof navigator !== 'undefined' && (navigator as { deviceMemory?: number }).deviceMemory) || 4;
  return mem <= 2 ? { maxBytes: 48 * 1024 * 1024, maxItems: 30 } : { maxBytes: 160 * 1024 * 1024, maxItems: 80 };
}

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  return (dbp ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB unavailable'));
    const r = indexedDB.open(DB, VERSION);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'id' });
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

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then((d) => wrap(fn(d.transaction(STORE, mode).objectStore(STORE))));
}

function commit(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('idb write failed'));
    tx.onabort = () => reject(tx.error ?? new Error('idb write aborted'));
  });
}

/** Failures are ignored: a persistent cache must never break media viewing. */
async function silent<T>(p: Promise<T>): Promise<T | undefined> {
  try {
    return await p;
  } catch {
    return undefined;
  }
}

export async function getBlob(id: string): Promise<Blob | undefined> {
  const rec = await silent(run<Rec | undefined>('readonly', (s) => s.get(id)));
  return rec?.blob;
}

export async function putBlob(id: string, blob: Blob): Promise<void> {
  const d = await silent(db());
  if (!d) return;
  const { maxBytes, maxItems } = budget();
  // Store first (so a crash right after download still keeps it), then evict oldest until within budget.
  try {
    const tx = d.transaction(STORE, 'readwrite');
    const s = tx.objectStore(STORE);
    s.put({ id, blob, size: blob.size, at: Date.now() } satisfies Rec);
    await commit(tx);
  } catch {
    // Quota exceeded: drop everything and retry once with this single item.
    await clearBlobs();
    try {
      const tx = d.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put({ id, blob, size: blob.size, at: Date.now() } satisfies Rec);
      await commit(tx);
    } catch {
      return;
    }
  }
  const recs = await silent(run<Rec[]>('readonly', (s) => s.getAll()));
  if (!recs) return;
  recs.sort((a, b) => a.at - b.at);
  let total = recs.reduce((n, r) => n + (r.size || r.blob.size), 0);
  let count = recs.length;
  const drop: string[] = [];
  for (const r of recs) {
    if (total <= maxBytes && count <= maxItems) break;
    if (r.id === id) continue; // never evict what was just opened
    drop.push(r.id);
    total -= r.size || r.blob.size;
    count--;
  }
  if (!drop.length) return;
  await silent(
    new Promise<void>((resolve, reject) => {
      const tx = d.transaction(STORE, 'readwrite');
      const s = tx.objectStore(STORE);
      for (const key of drop) s.delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('idb delete failed'));
      tx.onabort = () => reject(tx.error ?? new Error('idb delete aborted'));
    }),
  );
}

export async function deleteBlob(id: string): Promise<void> {
  const d = await silent(db());
  if (!d) return;
  await silent(
    new Promise<void>((resolve, reject) => {
      const tx = d.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('idb delete failed'));
      tx.onabort = () => reject(tx.error ?? new Error('idb delete aborted'));
    }),
  );
}

export async function clearBlobs(): Promise<void> {
  const d = await silent(db());
  if (!d) return;
  await silent(
    new Promise<void>((resolve, reject) => {
      const tx = d.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('idb clear failed'));
      tx.onabort = () => reject(tx.error ?? new Error('idb clear aborted'));
    }),
  );
}
