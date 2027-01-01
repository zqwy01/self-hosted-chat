import { Blob as NodeBlob } from 'node:buffer';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { STICKER_MAX_SIZE } from '../../engine/body';

// jsdom's Blob is not structured-cloneable by fake-indexeddb; Node's Blob faithfully models real IndexedDB blob storage.
const png = (tag: string) => new NodeBlob([new TextEncoder().encode(`PNG-${tag}`)], { type: 'image/png' }) as unknown as Blob;

// `store.ts` caches the opened IDB connection, so each test gets a fresh module with a fresh database.
let store: typeof import('./store');
beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('Blob', NodeBlob);
  store = await import('./store');
});

describe('personal sticker pack', () => {
  it('saves a received decrypted sticker into "My stickers" and is idempotent by bytes', async () => {
    expect(await store.addReceived(png('smile'), 'Смайлик')).toBe(true);
    expect(await store.addReceived(png('smile'), 'Смайлик')).toBe(true); // tapping the same sticker twice adds one item
    expect(await store.addReceived(png('other'), 'Другой')).toBe(true);
    const items = await store.listStored();
    expect(items).toHaveLength(2);
    expect(items.find((x) => x.name === 'Смайлик')).toMatchObject({ packId: store.DEFAULT_PACK_ID, mime: 'image/png', w: 192, h: 192 });
    expect(items.map((x) => x.name)).toContain('Другой');
  });

  it('rejects non-image or oversized blobs so a tap cannot poison the pack', async () => {
    expect(await store.addReceived(new Blob(['hi'], { type: 'text/plain' }))).toBe(false);
    expect(await store.addReceived(new Blob([new Uint8Array(STICKER_MAX_SIZE + 1)], { type: 'image/png' }))).toBe(false);
    expect(await store.listStored()).toHaveLength(0);
  });

  it('imports files into the default pack and exposes them to the picker', async () => {
    const n = await store.addFiles(store.DEFAULT_PACK_ID, [Object.assign(png('a'), { name: 'a.png' }) as File]);
    expect(n).toBe(1);
    expect((await store.listStored())[0]?.name).toBe('a.png');
    expect((await store.listPacks()).some((p) => p.id === store.DEFAULT_PACK_ID)).toBe(true);
  });
});
