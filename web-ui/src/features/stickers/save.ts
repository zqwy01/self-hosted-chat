/**
 * Saving a received chat sticker into the user's personal "My stickers" pack.
 * Called from the message context menu (right-click / tap / keyboard), never from a button inside the bubble.
 */
import type { MessageView } from '../../engine';
import type { StickerBody } from '../../engine/body';
import { mediaCache } from '../../media/cache';
import { fetchMediaBlob, limited } from '../media/net';
import { addReceived } from './store';

/** True when the message context menu should offer "Save sticker". */
export const canSaveSticker = (m: MessageView): boolean =>
  m.state === 'ok' && !m.deleted && m.kind === 'sticker' && !m.outgoing && m.body?.t === 'sticker' && !!m.body.mediaId;

/** Takes the decrypted bytes from the media cache, or decrypts them on demand, and stores them locally. */
export async function saveSticker(m: MessageView): Promise<boolean> {
  const b = m.body as StickerBody | null;
  if (!canSaveSticker(m) || !b || b.t !== 'sticker') return false;
  // `fetch(blob:...)` is refused by the strict CSP `connect-src 'self'`, so use the Blob directly.
  const blob = mediaCache.getBlob(b.mediaId) ?? (await limited(() => fetchMediaBlob(b)));
  return addReceived(blob, b.name);
}
