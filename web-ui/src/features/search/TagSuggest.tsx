/** `#tag` suggestions above the composer field: recent tags of the open chat, filtered as the user types `#...`. */
import { signal } from '@preact/signals';
import { engine } from '../../app/state';
import { lang } from '../../i18n';
import { TAG_PREFIX, foldText, tokenize } from '../../search/tokenizer';
import { textOfBody } from '../../search/text';
import type { ComposerCtx } from '../../ui/extensions';
import { ts } from './strings';

export const TAG_LIST_ID = 'tag-list';
export const tagOptionId = (i: number): string => `${TAG_LIST_ID}-${i}`;

export interface TagItem {
  /** Raw tag text without `#` (what gets inserted into the field). */
  text: string;
  /** Folded index term body (what gets searched). */
  folded: string;
  count: number;
}
interface TagState {
  chatId: string;
  /** Position of `#` in the field; used to detect stale state when the caret moves. */
  at: number;
  /** Folded prefix typed after `#` (empty = show all). */
  prefix: string;
  items: TagItem[];
  index: number;
  dismissed: boolean;
}
export const tagState = signal<TagState | null>(null);

const RE_AT_CARET = /(?:^|[^\p{L}\p{N}_#])#([\p{L}\p{N}_]*)$/u;
const MAX_SUGGESTIONS = 8;
const RECENT_MSGS = 200;

function parseField(el: HTMLTextAreaElement): { at: number; raw: string; prefix: string } | null {
  const before = el.value.slice(0, el.selectionStart ?? el.value.length);
  const m = RE_AT_CARET.exec(before);
  if (!m) return null;
  const raw = m[1]!;
  return { at: before.length - 1 - raw.length, raw, prefix: foldText(raw) };
}

/** Distinct `#tags` from the chat's recent messages, most frequent first (ties: newest first), capped. */
export function collectTags(texts: string[], prefix = ''): TagItem[] {
  const found = new Map<string, TagItem>();
  for (const text of texts) {
    for (const t of tokenize(text, 4000)) {
      if (!t.term.startsWith(TAG_PREFIX)) continue;
      const folded = t.term.slice(TAG_PREFIX.length);
      if (prefix && !folded.startsWith(prefix)) continue;
      const raw = text.slice(t.start + 1, t.end); // skip '#'
      const cur = found.get(folded);
      if (cur) cur.count++;
      else found.set(folded, { text: raw, folded, count: 1 });
    }
  }
  return [...found.values()].sort((a, b) => b.count - a.count).slice(0, MAX_SUGGESTIONS);
}

let req = 0;
const loadTags = async (chatId: string, at: number, prefix: string): Promise<void> => {
  const id = ++req;
  let texts: string[];
  try {
    const page = await engine.loadLatest(chatId, RECENT_MSGS);
    texts = page.messages.map((m) => textOfBody(m.body)).filter((x): x is string => !!x);
  } catch {
    return;
  }
  const cur = tagState.peek();
  if (id !== req || !cur || cur.chatId !== chatId || cur.at !== at || cur.prefix !== prefix) return;
  const items = collectTags(texts, prefix);
  if (id !== req) return;
  tagState.value = { ...cur, items, index: Math.min(cur.index, Math.max(0, items.length - 1)) };
};

const accept = (ctx: ComposerCtx, item: TagItem): void => {
  const el = ctx.el;
  const at = tagState.peek()?.at;
  if (at === undefined) return;
  const end = el.selectionStart ?? el.value.length;
  ctx.setText(`${el.value.slice(0, at)}#${item.text} ${el.value.slice(end)}`);
  tagState.value = null;
};

export const tagPlugin = {
  onInput(ctx: ComposerCtx): void {
    const p = parseField(ctx.el);
    if (!p) {
      req++;
      tagState.value = null;
      return;
    }
    const cur = tagState.peek();
    const same = cur && cur.chatId === ctx.chatId && cur.at === p.at && cur.prefix === p.prefix;
    const dismissed = same ? cur.dismissed : false;
    tagState.value = { chatId: ctx.chatId, at: p.at, prefix: p.prefix, items: same ? cur.items : [], index: 0, dismissed };
    if (!dismissed) void loadTags(ctx.chatId, p.at, p.prefix);
  },
  onKeyDown(e: KeyboardEvent, ctx: ComposerCtx): boolean {
    const s = tagState.peek();
    if (!s || s.dismissed || s.items.length === 0 || s.chatId !== ctx.chatId) return false;
    if (!parseField(ctx.el)) {
      tagState.value = null;
      return false;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const d = e.key === 'ArrowDown' ? 1 : -1;
      tagState.value = { ...s, index: (s.index + d + s.items.length) % s.items.length };
      return true;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      accept(ctx, s.items[s.index]!);
      return true;
    }
    if (e.key === 'Escape') {
      tagState.value = { ...s, dismissed: true };
      return true;
    }
    return false;
  },
  Above: ({ ctx }: { ctx: ComposerCtx }) => {
    void lang.value;
    const s = tagState.value;
    if (!s || s.dismissed || !s.items.length || s.chatId !== ctx.chatId) return null;
    return (
      <div class="cmdpop tagpop" data-phase="open">
        <div id={TAG_LIST_ID} role="listbox" aria-label={ts('tagSuggestions')}>
          {s.items.map((it, i) => (
            <button
              key={it.folded}
              type="button"
              role="option"
              class="arow"
              id={tagOptionId(i)}
              aria-selected={i === s.index ? 'true' : 'false'}
              data-active={i === s.index ? '' : undefined}
              data-tag={it.folded}
              onPointerDown={(e) => e.preventDefault()} // the field keeps focus / on-screen keyboard
              onClick={() => accept(ctx, it)}
              onPointerEnter={() => {
                if (tagState.peek()?.index !== i) tagState.value = { ...s, index: i };
              }}
            >
              <span class="arow-cmdlead">#{it.text}</span>
            </button>
          ))}
        </div>
      </div>
    );
  },
};
