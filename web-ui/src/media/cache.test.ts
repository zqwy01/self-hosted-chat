import { beforeEach, describe, expect, it, vi } from 'vitest';
const store = vi.hoisted(() => {
  const m = new Map<string, Blob>();
  return {
    m,
    getBlob: vi.fn(async (id: string) => m.get(id)),
    putBlob: vi.fn(async (id: string, b: Blob) => { m.set(id, b); }),
    deleteBlob: vi.fn(async (id: string) => { m.delete(id); }),
    clearBlobs: vi.fn(async () => { m.clear(); }),
  };
});
vi.mock('./blobStore', () => store);
import { MediaCache } from './cache';
import { MediaError } from './errors';

const mk = (o: { maxBytes?: number; maxEntries?: number } = {}) => {
  const revoked: string[] = [];
  let n = 0;
  const c = new MediaCache({ maxBytes: o.maxBytes ?? 100, maxEntries: o.maxEntries ?? 10, env: { makeUrl: () => `blob:${++n}`, revoke: (u) => revoked.push(u) } });
  return { c, revoked };
};
const blob = (n: number) => new Blob([new Uint8Array(n)]);

beforeEach(() => store.m.clear());

describe('decrypted media LRU', () => {
  it('evicts the least recently used by bytes and revokes its URL', () => {
    const { c, revoked } = mk({ maxBytes: 100 });
    c.put('a', blob(40));
    c.put('b', blob(40));
    c.get('a'); // a is now the most recent
    c.put('c', blob(40));
    expect(c.has('b')).toBe(false);
    expect(c.has('a') && c.has('c')).toBe(true);
    expect(revoked).toEqual(['blob:2']);
    expect(c.totalBytes).toBe(80);
  });
  it('evicts by entry count', () => {
    const { c, revoked } = mk({ maxEntries: 2, maxBytes: 1e9 });
    c.put('a', blob(1));
    c.put('b', blob(1));
    c.put('c', blob(1));
    expect(c.size).toBe(2);
    expect(revoked).toEqual(['blob:1']);
  });
  it('retained entries survive normal pressure but not the hard 2x cap', () => {
    const { c, revoked } = mk({ maxBytes: 100 });
    c.put('a', blob(60));
    c.retain('a');
    c.put('b', blob(60)); // 120 > 100: a is retained, b is the newest -> nothing evictable
    expect(c.has('a') && c.has('b')).toBe(true);
    c.put('c', blob(150)); // b goes first (unretained); 210 > 200 still: the hard cap evicts the retained a too
    expect(c.has('a')).toBe(false);
    expect(revoked).toContain('blob:1');
    c.release('b');
  });
  it('the newest entry is never evicted by its own insert', () => {
    const { c } = mk({ maxBytes: 10 });
    c.put('big', blob(50));
    expect(c.has('big')).toBe(true);
  });
  it('dedupes concurrent loads and caches the result', async () => {
    const { c } = mk();
    let calls = 0;
    const loader = async () => (calls++, blob(5));
    const [x, y] = await Promise.all([c.load('k', loader), c.load('k', loader)]);
    expect(x).toBe(y);
    expect(await c.load('k', loader)).toBe(x);
    expect(calls).toBe(1);
  });
  it('a failed load is not cached and can be retried', async () => {
    const { c } = mk();
    await expect(c.load('k', async () => { throw new Error('x'); })).rejects.toThrow();
    expect(await c.load('k', async () => blob(1))).toMatch(/^blob:/);
  });
  it('clear revokes everything', () => {
    const { c, revoked } = mk();
    c.put('a', blob(1));
    c.put('b', blob(1));
    c.clear();
    expect(revoked.length).toBe(2);
    expect(c.size).toBe(0);
  });
});

describe('deleted or locked while downloading', () => {
  it('a download that finishes after the purge is dropped: no URL is made, the loader caller gets "canceled"', async () => {
    const made: string[] = [];
    const c = new MediaCache({ maxBytes: 100, maxEntries: 10, env: { makeUrl: () => (made.push('u'), 'blob:x'), revoke: () => undefined } });
    let finish!: (b: Blob) => void;
    const p = c.load('m1', () => new Promise<Blob>((r) => (finish = r)));
    await new Promise((r) => setTimeout(r, 0)); // let the persistent-cache lookup start the download
    c.purge('m1'); // delete-for-everyone arrives while the bytes are on their way
    finish(blob(5));
    await expect(p).rejects.toBeInstanceOf(MediaError);
    await expect(p).rejects.toMatchObject({ code: 'canceled' });
    expect(c.has('m1')).toBe(false);
    expect(made).toEqual([]);
    // and a later request for the purged id never downloads again
    let called = false;
    await expect(c.load('m1', async () => ((called = true), blob(1)))).rejects.toMatchObject({ code: 'canceled' });
    expect(called).toBe(false);
  });
  it('purge also drops an already cached blob and revokes its URL', () => {
    const { c, revoked } = mk();
    c.put('a', blob(5));
    c.purge('a');
    expect(c.has('a')).toBe(false);
    expect(revoked).toEqual(['blob:1']);
    expect(c.isPurged('a')).toBe(true);
  });
  it('clear() (app lock) revokes everything and a download that was started before it does not come back', async () => {
    const { c, revoked } = mk();
    c.put('a', blob(5));
    let finish!: (b: Blob) => void;
    const p = c.load('b', () => new Promise<Blob>((r) => (finish = r)));
    await new Promise((r) => setTimeout(r, 0)); // let the persistent-cache lookup start the download
    c.clear();
    finish(blob(5));
    await expect(p).rejects.toMatchObject({ code: 'canceled' });
    expect(c.size).toBe(0);
    expect(revoked).toEqual(['blob:1']);
    // media loaded after the lock/unlock cycle works normally
    await expect(c.load('b', async () => blob(5))).resolves.toBe('blob:2');
  });
});

describe('persistent media cache', () => {
  it('reuses a previously opened video after a reload without re-downloading it', async () => {
    store.m.clear();
    const { c } = mk();
    let calls = 0;
    const loader = async () => (calls++, blob(42));
    await c.load('v1', loader);
    expect(calls).toBe(1);
    expect(store.m.has('v1')).toBe(true);

    // a reload creates a fresh in-memory cache
    const fresh = mk().c;
    await expect(fresh.load('v1', loader)).resolves.toMatch(/^blob:/);
    expect(fresh.getBlob('v1')?.size).toBe(42);
    expect(calls).toBe(1);
  });
  it('purge and clear also drop the persistent copy, while memory LRU eviction keeps it', async () => {
    store.m.clear();
    const { c } = mk({ maxBytes: 10 });
    await c.load('v1', async () => blob(9));
    c.put('v2', blob(9)); // v1 evicted from memory only
    expect(c.has('v1')).toBe(false);
    expect(store.m.has('v1')).toBe(true);
    c.purge('v1');
    expect(store.m.has('v1')).toBe(false);
    c.clear();
    expect(store.m.size).toBe(0);
  });
});
