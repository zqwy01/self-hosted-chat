/** Built-in animated GIFs in public/gifs, precached with the app shell (offline-ready). */
export interface GifItem {
  id: string;
  name: string;
  url: string;
  source?: 'builtin' | 'custom';
}

export const BUILTIN_GIFS: readonly { id: string; hint: string }[] = [
  { id: 'hello', hint: '👋' },
  { id: 'love', hint: '❤️' },
  { id: 'laugh', hint: '😂' },
  { id: 'clap', hint: '👏' },
  { id: 'party', hint: '🎉' },
  { id: 'fire', hint: '🔥' },
  { id: 'dance', hint: '💃' },
  { id: 'thumbsup', hint: '👍' },
  { id: 'sleep', hint: '😴' },
  { id: 'wow', hint: '😮' },
];

export const builtinGifs = (): GifItem[] => BUILTIN_GIFS.map((g) => ({ id: g.id, name: `${g.hint} ${g.id}`, url: `/gifs/${g.id}.gif` }));
