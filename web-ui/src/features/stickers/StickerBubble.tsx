import type { MessageView } from '../../engine';
import type { MediaCommon, StickerBody } from '../../engine/body';
import { t } from '../../i18n';
import { useMediaUrl, useVisible } from '../media/hooks';
import { IconRetry } from '../media/icons';

const EMPTY: MediaCommon = { mediaId: '', key: '', noncePrefix: '', ctSha256: '', mime: 'image/png', size: 0 };

/** A sticker is drawn without a bubble frame: just the decrypted image, with a small time/tick badge and retry on failure.
 *  Saving to "My stickers" lives in the message context menu (features/messages/menuHost.tsx -> features/stickers/save.ts),
 *  so the sticker itself has no button, focus ring or hover highlight. */
export function StickerBubble({ msg }: { msg: MessageView }) {
  const b = msg.body as StickerBody | null;
  const ok = !!b && b.t === 'sticker';
  const [ref, seen] = useVisible<HTMLDivElement>();
  const m = useMediaUrl(ok ? b! : EMPTY, seen && ok);
  const w = ok ? b!.w : 192;
  const h = ok ? b!.h : 192;
  return (
    <div ref={ref} class={`stk${m.url ? ' loaded' : ''}`} style={{ aspectRatio: `${w} / ${h}` }}>
      {m.url && <img src={m.url} alt={ok && b!.name ? b!.name : t('msg.sticker')} decoding="async" draggable={false} />}
      {m.error && (
        <button type="button" class="stk-err" aria-label={t('media.retry')} onClick={m.retry}>
          <IconRetry />
        </button>
      )}
    </div>
  );
}
