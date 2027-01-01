import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessageView } from '../../engine';
import { mediaCache } from '../../media/cache';
import { fetchMediaBlob } from '../media/net';
import { canSaveSticker, saveSticker } from './save';
import { addReceived } from './store';

const MID = '00000000-0000-4000-8000-000000000002';
const png = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' });

vi.mock('../media/net', () => ({
  fetchMediaBlob: vi.fn(),
  limited: (fn: () => Promise<Blob>) => fn(),
}));
vi.mock('./store', () => ({ addReceived: vi.fn() }));

const msg = (over: Partial<MessageView> = {}, body: unknown = { v: 1, t: 'sticker', mediaId: MID, key: 'k', noncePrefix: 'p', ctSha256: 's', mime: 'image/png', size: 4, w: 192, h: 192, name: 'fire' }): MessageView =>
  ({ kind: 'sticker', state: 'ok', deleted: false, outgoing: false, body, ...over }) as unknown as MessageView;

describe('saveSticker', () => {
  beforeEach(() => {
    vi.mocked(fetchMediaBlob).mockReset();
    vi.mocked(addReceived).mockReset();
    vi.mocked(addReceived).mockResolvedValue(true);
    mediaCache.delete(MID);
  });

  it('offers the menu item only for received, decrypted, non-deleted stickers', () => {
    expect(canSaveSticker(msg())).toBe(true);
    expect(canSaveSticker(msg({ outgoing: true }))).toBe(false);
    expect(canSaveSticker(msg({ state: 'failed' }))).toBe(false);
    expect(canSaveSticker(msg({ deleted: true }))).toBe(false);
    expect(canSaveSticker(msg({}, { v: 1, t: 'text', text: 'hi' }))).toBe(false);
    expect(canSaveSticker(msg({}, { v: 1, t: 'sticker' }))).toBe(false);
  });

  it('reuses the decrypted Blob from the media cache', async () => {
    if (!URL.createObjectURL) Object.defineProperty(URL, 'createObjectURL', { value: () => 'blob:test', configurable: true });
    if (!URL.revokeObjectURL) Object.defineProperty(URL, 'revokeObjectURL', { value: () => undefined, configurable: true });
    mediaCache.put(MID, png);
    expect(await saveSticker(msg())).toBe(true);
    expect(fetchMediaBlob).not.toHaveBeenCalled();
    expect(addReceived).toHaveBeenCalledWith(png, 'fire');
    mediaCache.delete(MID);
  });

  it('decrypts on demand when the cache no longer holds the sticker', async () => {
    vi.mocked(fetchMediaBlob).mockResolvedValue(png);
    expect(await saveSticker(msg())).toBe(true);
    expect(fetchMediaBlob).toHaveBeenCalledTimes(1);
    expect(addReceived).toHaveBeenCalledWith(png, 'fire');
  });

  it('does not call addReceived for non-stickers', async () => {
    expect(await saveSticker(msg({}, { v: 1, t: 'text', text: 'hi' }))).toBe(false);
    expect(addReceived).not.toHaveBeenCalled();
    expect(fetchMediaBlob).not.toHaveBeenCalled();
  });
});
