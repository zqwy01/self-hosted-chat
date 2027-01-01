import { toast } from '../../app/toast';
import { GIF_MAX_SIZE, type Extras } from '../../engine/body';
import { t } from '../../i18n';
import { imageDims } from '../media/dims';
import { sender } from '../media/sender';
import type { GifItem } from './builtin';
import { getItem } from './store';

/** Sends a built-in or personal GIF through the normal encrypted upload-then-enqueue pipeline. */
export async function sendGif(chatId: string, g: GifItem, extras: Extras = {}): Promise<boolean> {
  try {
    let blob: Blob | undefined;
    if (g.source === 'custom') {
      blob = (await getItem(g.id))?.blob;
    } else {
      const r = await fetch(g.url);
      if (!r.ok) throw new Error('missing');
      blob = r.headers.get('content-type') === 'image/gif' ? await r.blob() : new Blob([await r.arrayBuffer()], { type: 'image/gif' });
    }
    if (!blob || blob.size <= 0 || blob.size > GIF_MAX_SIZE) throw new Error('bad gif');
    const d = await imageDims(blob);
    sender().gif(chatId, blob, { w: d.w, h: d.h, id: g.source === 'custom' ? undefined : g.id, name: (g.name || 'gif').slice(0, 80) }, extras);
    return true;
  } catch {
    toast(t('gif.failed'));
    return false;
  }
}
