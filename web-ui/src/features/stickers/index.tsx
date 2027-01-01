// Stickers: built-in pack + personal packs, transported as regular end-to-end encrypted image attachments.
import { bubbleKinds } from '../../ui/extensions';
import { lazyBubble } from '../media/LazyBubble';
import { StickerBubble } from './StickerBubble';

bubbleKinds.register('sticker', lazyBubble('sticker', () => Promise.resolve(StickerBubble), () => <span class="ph-box" style={{ blockSize: '156px', inlineSize: '156px' }} />));
