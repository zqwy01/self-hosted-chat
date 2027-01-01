import type { MessageView } from '../../engine';
import type { GifBody, MediaCommon } from '../../engine/body';
import { t } from '../../i18n';
import { useMediaUrl, useVisible } from '../media/hooks';
import { IconRetry } from '../media/icons';

const EMPTY: MediaCommon = { mediaId: '', key: '', noncePrefix: '', ctSha256: '', mime: 'image/gif', size: 0 };

/** An animated GIF plays inline from the decrypted blob URL (looping), with a small time/tick badge and retry on failure. */
export function GifBubble({ msg }: { msg: MessageView }) {
  const b = msg.body as GifBody | null;
  const ok = !!b && b.t === 'gif';
  const [ref, seen] = useVisible<HTMLDivElement>();
  const m = useMediaUrl(ok ? b! : EMPTY, seen && ok);
  const w = ok ? b!.w : 128;
  const h = ok ? b!.h : 128;
  return (
    <div ref={ref} class={`gif-img${m.url ? ' loaded' : ''}`} style={{ aspectRatio: `${w} / ${h}` }}>
      {m.url && <img src={m.url} alt={ok && b!.name ? b!.name : t('msg.gif')} decoding="async" draggable={false} />}
      {m.error && (
        <button type="button" class="stk-err" aria-label={t('media.retry')} onClick={m.retry}>
          <IconRetry />
        </button>
      )}
    </div>
  );
}
