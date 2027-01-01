import { toast } from '../../app/toast';
import { STICKER_MAX_SIZE, type Extras } from '../../engine/body';
import { t } from '../../i18n';
import { imageDims } from '../media/dims';
import { sender } from '../media/sender';
import { builtinUrl, type StickerItem } from './builtin';
import { getItem } from './store';

/** Sends a built-in or personal sticker through the normal encrypted upload-then-enqueue pipeline. */
export async function sendSticker(chatId: string, s: StickerItem, extras: Extras = {}): Promise<boolean> {
  try {
    let blob: Blob | undefined;
    if (s.source === 'builtin') {
      const r = await fetch(builtinUrl(s.id));
      if (!r.ok) throw new Error('missing');
      blob = r.headers.get('content-type')?.startsWith('image/') ? await r.blob() : new Blob([await r.arrayBuffer()], { type: 'image/png' });
    } else {
      blob = (await getItem(s.id))?.blob;
    }
    if (!blob || !blob.type.startsWith('image/') || blob.size > STICKER_MAX_SIZE) throw new Error('bad sticker');
    const d = await imageDims(blob);
    sender().sticker(chatId, blob, { w: d.w, h: d.h, id: s.source === 'builtin' ? s.id : undefined, name: s.name }, extras);
    return true;
  } catch {
    toast(t('sticker.failed'));
    return false;
  }
}
