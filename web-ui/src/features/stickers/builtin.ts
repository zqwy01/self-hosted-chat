/** Built-in sticker pack: small transparent PNGs in public/stickers, precached with the app shell (offline-ready). */
export interface StickerItem {
  id: string;
  source: 'builtin' | 'custom';
  name: string;
  url: string;
  packId?: string;
}

/** Order matches the grid in the picker. `hint` is a compact visual cue for tooltips / screen readers. */
export const BUILTIN_STICKERS: readonly { id: string; hint: string }[] = [
  { id: 'smile', hint: '😊' },
  { id: 'hello', hint: '👋' },
  { id: 'love', hint: '❤️' },
  { id: 'laugh', hint: '😂' },
  { id: 'cry', hint: '😢' },
  { id: 'wow', hint: '😮' },
  { id: 'angry', hint: '😠' },
  { id: 'sleep', hint: '😴' },
  { id: 'thumbsup', hint: '👍' },
  { id: 'ok', hint: '👌' },
  { id: 'fire', hint: '🔥' },
  { id: 'party', hint: '🎉' },
  { id: 'coffee', hint: '☕' },
  { id: 'heart', hint: '💖' },
  { id: 'star', hint: '⭐' },
  { id: 'shrug', hint: '🤷' },
];

export const BUILTIN_IDS: ReadonlySet<string> = new Set(BUILTIN_STICKERS.map((s) => s.id));
export const builtinUrl = (id: string): string => `/stickers/${id}.png`;
export const builtinItems = (): StickerItem[] => BUILTIN_STICKERS.map((s) => ({ id: s.id, source: 'builtin', name: s.hint, url: builtinUrl(s.id) }));
