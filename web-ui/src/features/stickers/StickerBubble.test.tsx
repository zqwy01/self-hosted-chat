import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setEngineForTests } from '../../app/state';
import { toasts } from '../../app/toast';
import type { Engine, MessageView } from '../../engine';
import { setDict } from '../../i18n';
import en from '../../i18n/en.json';
import { mediaCache } from '../../media/cache';
import { bubbleKinds } from '../../ui/extensions';
import { closeMenu } from '../messages/actions';
import { Bubble } from '../messages/Bubble';
import { MessageMenuHost } from '../messages/menuHost';
import { StickerBubble } from './StickerBubble';

const MID = '00000000-0000-4000-8000-000000000001';
const png = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' });
const addReceived = vi.fn().mockResolvedValue(true);

vi.mock('../media/hooks', () => ({
  useVisible: () => [() => undefined, true],
  useMediaUrl: () => ({ url: 'blob:https://chat.example/s1', blob: png, error: false, loading: false, retry: vi.fn() }),
}));
vi.mock('./store', () => ({ addReceived: (b: Blob, n?: string): Promise<boolean> => addReceived(b, n) }));

bubbleKinds.register('sticker', StickerBubble);

const msg = {
  key: 'c:1',
  chatId: 'c',
  seq: 1,
  clientMsgId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  senderUserId: 'u',
  outgoing: false,
  ts: 1_700_000_000_000,
  kind: 'sticker',
  body: { v: 1, t: 'sticker', mediaId: MID, key: '', noncePrefix: '', ctSha256: '', mime: 'image/png', size: 4, w: 192, h: 192, name: 'smile' },
  state: 'ok',
  deleted: false,
} as unknown as MessageView;

describe('received sticker', () => {
  beforeEach(() => {
    addReceived.mockClear();
    addReceived.mockResolvedValue(true);
    toasts.value = [];
    setDict(en, 'en');
    setEngineForTests({ getChat: () => ({ state: 'active' }) } as unknown as Engine);
    if (!URL.createObjectURL) Object.defineProperty(URL, 'createObjectURL', { value: () => 'blob:test', configurable: true });
    if (!URL.revokeObjectURL) Object.defineProperty(URL, 'revokeObjectURL', { value: () => undefined, configurable: true });
    mediaCache.put(MID, png);
  });
  afterEach(() => {
    closeMenu(false);
    mediaCache.delete(MID);
  });

  it('is frameless with no focusable button and no hover/focus highlight', () => {
    const { container } = render(<StickerBubble msg={msg} />);
    expect(container.querySelectorAll('button')).toHaveLength(0);
    expect(container.querySelector('.stk-save')).toBeNull();
    expect(container.querySelector('.stk.loaded img')).not.toBeNull();
  });

  it('saves from the right-click context menu using the cached decrypted Blob, never fetch(blob:...)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { container } = render(
      <div>
        <Bubble msg={msg} first last fresh={false} sender={null} locale="en" />
        <MessageMenuHost />
      </div>,
    );
    fireEvent.contextMenu(container.querySelector('.bubble')!, { clientX: 40, clientY: 40 });
    const menuEl = await screen.findByRole('menu');
    const saveBtn = within(menuEl).getByRole('menuitem', { name: 'Save sticker' });
    fireEvent.click(saveBtn);
    await waitFor(() => expect(addReceived).toHaveBeenCalledWith(png, 'smile'));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(toasts.value[0]?.text).toBe('Saved to My stickers');
    fetchSpy.mockRestore();
  });

  it('shows a failure toast when the pack rejects the image', async () => {
    addReceived.mockResolvedValueOnce(false);
    const { container } = render(
      <div>
        <Bubble msg={msg} first last fresh={false} sender={null} locale="en" />
        <MessageMenuHost />
      </div>,
    );
    fireEvent.contextMenu(container.querySelector('.bubble')!, { clientX: 40, clientY: 40 });
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Save sticker' }));
    await waitFor(() => expect(toasts.value[0]?.text).toBe('Could not save sticker'));
  });
});
