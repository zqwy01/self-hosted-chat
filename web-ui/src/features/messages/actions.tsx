/**
 * Message actions: a small menu opened by a single tap (touch, pen), a long press (touch/pen), right-click, or the keyboard
 * (Enter / Space / Menu key / Shift+F10 on the focused bubble). The menu itself and the dialogs are in menuHost.tsx (loaded on first use);
 * this file holds the gestures and the open / close state. "Select" in that menu enters selection mode (selection.ts); a swipe to the right is the shortcut for Reply.
 * See docs/UX.md "Message actions".
 */
import { signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { onLock } from '../../app/lockCleanup';
import { DELETABLE, type MessageView } from '../../engine';
import { canReplyIn, startReply } from './reply';
import { startSelect } from './selection';

/** Own or received text / photo / file / voice message that is stored (has a seq) and not already deleted. Calls, system rows, tombstones: no actions. */
export const canAct = (m: MessageView): boolean => m.seq !== null && m.state === 'ok' && !m.deleted && DELETABLE.has(m.kind);

interface MenuState {
  msg: MessageView;
  x: number;
  y: number;
  /** Where focus returns to when the menu closes. */
  opener: HTMLElement | null;
  /** Keyboard / mouse opens move focus into the menu. A touch tap does not: it would close the on-screen keyboard (and with it resize the screen under the menu). */
  focus: boolean;
  /** Viewport rectangle of the tapped bubble: the menu is placed next to it (below, else above), never on top of it. null: at the pointer (mouse right-click). */
  anchor: { left: number; right: number; top: number; bottom: number } | null;
  /** Viewport rectangle of the bubble the menu belongs to (always set when there is an opener): the scrim leaves it undimmed. */
  target: { left: number; right: number; top: number; bottom: number } | null;
}
export const menu = signal<MenuState | null>(null);
onLock(() => (menu.value = null)); // holds the message the menu was opened on

export function openMenu(msg: MessageView, at: { x: number; y: number }, opener: HTMLElement | null, focus = true, anchored = false): void {
  const r = opener?.getBoundingClientRect();
  const box = r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom } : null;
  menu.value = { msg, x: at.x, y: at.y, opener, focus, anchor: anchored ? box : null, target: box };
}
export function closeMenu(restoreFocus: boolean): void {
  const m = menu.peek();
  if (!m) return;
  menu.value = null;
  if (restoreFocus) m.opener?.focus({ preventScroll: true });
}

/** Shorter than Android's native long-press (~500 ms) so our timer wins before the browser takes over. */
const LONG_PRESS_MS = 420;
const MOVE_PX = 10;
const SWIPE_START_PX = 14;
const SWIPE_DONE_PX = 64;
const SWIPE_EDGE_PX = 24; // the browser's own back swipe starts at the screen edge
/** A tap on these keeps its own meaning (open a link / photo / file, play, jump to the quoted message, retry): it never opens the menu. */
const INTERACTIVE = 'a, button, input, textarea, select, audio, video, [role="button"], [role="slider"], [data-retry], .quote.go';
/** When the menu was last closed by a tap elsewhere: the click that ends that same tap must not open it again on another bubble. */
let outsideAt = -1e9;
export const noteOutsideTap = (): void => {
  outsideAt = performance.now();
};

interface GestureState {
  timer?: ReturnType<typeof setTimeout>;
  el?: HTMLElement;
  x: number;
  y: number;
  fired: boolean;
  swipe: boolean;
  moved: boolean;
  dx: number;
  pt: string;
  touchAt: number;
}

/**
 * Props for the bubble element: single tap (touch, pen), a long touch press, right-click, or Menu key / Enter / Space on the focused bubble open the menu
 * (the menu offers "Select"); a swipe to the right replies. A plain left click with a mouse does nothing.
 */
export function useBubbleGestures(msg: MessageView, enabled: boolean) {
  const st = useRef<GestureState>({ x: 0, y: 0, fired: false, swipe: false, moved: false, dx: 0, pt: '', touchAt: -1e9 });
  const stop = () => clearTimeout(st.current.timer);
  useEffect(() => stop, []);
  const arm = (el: HTMLElement, x: number, y: number) => {
    stop();
    st.current.el = el;
    st.current.x = x;
    st.current.y = y;
    st.current.timer = setTimeout(() => {
      if (st.current.fired) return;
      st.current.fired = true;
      navigator.vibrate?.(12);
      if (el.isConnected) openMenu(msg, { x: st.current.x, y: st.current.y }, el, false, true);
    }, LONG_PRESS_MS);
  };
  const endSwipe = (el: HTMLElement, commit: boolean) => {
    if (!st.current.swipe) return;
    st.current.swipe = false;
    st.current.fired = true; // the click that may follow must not open a link or photo
    el.style.transform = '';
    el.closest('.msg')?.classList.remove('swiping');
    if (commit && st.current.dx * 0.6 >= SWIPE_DONE_PX * 0.9 && canReplyIn(msg.chatId)) startReply(msg);
  };
  const openTouchMenu = (el: HTMLElement, x: number, y: number) => {
    if (st.current.fired) return;
    stop();
    st.current.fired = true;
    const r = el.getBoundingClientRect();
    openMenu(msg, { x: x || st.current.x || r.left + 16, y: y || st.current.y || r.bottom }, el, false, true);
  };
  const isRecentTouch = () => st.current.pt !== '' && st.current.pt !== 'mouse' && performance.now() - st.current.touchAt < 2000;
  if (!enabled) return {};
  return {
    onContextMenu(e: MouseEvent) {
      if ((e.target as HTMLElement).closest('a')) return; // links keep the browser's own menu
      e.preventDefault();
      const el = e.currentTarget as HTMLElement;
      const pe = e as MouseEvent & { pointerType?: string };
      const touch = pe.pointerType === 'touch' || pe.pointerType === 'pen' || isRecentTouch();
      if (touch) {
        // Android's own long-press contextmenu: open our menu here even if pointer events were cancelled or never delivered.
        openTouchMenu(el, e.clientX, e.clientY);
        return;
      }
      const r = el.getBoundingClientRect();
      const fromKeyboard = e.clientX === 0 && e.clientY === 0;
      openMenu(msg, fromKeyboard ? { x: r.left + 16, y: r.bottom } : { x: e.clientX, y: e.clientY }, el, true, fromKeyboard);
    },
    onKeyDown(e: KeyboardEvent) {
      if (e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey) return;
      if (!(e.key === 'Enter' || e.key === ' ' || e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return;
      e.preventDefault();
      const el = e.currentTarget as HTMLElement;
      const r = el.getBoundingClientRect();
      openMenu(msg, { x: msg.outgoing ? r.right - 248 : r.left + 16, y: r.bottom }, el, true, true);
    },
    onPointerDown(e: PointerEvent) {
      st.current.pt = e.pointerType;
      if (e.pointerType === 'touch' || e.pointerType === 'pen') st.current.touchAt = performance.now();
      if (e.pointerType === 'mouse' || e.button !== 0) return;
      stop();
      st.current.fired = false;
      st.current.swipe = false;
      st.current.moved = false;
      st.current.dx = 0;
      arm(e.currentTarget as HTMLElement, e.clientX, e.clientY);
    },
    /** Touch events as a fallback: some Android browsers/WebViews cancel or skip pointer events on long press. */
    onTouchStart(e: TouchEvent) {
      const t = e.touches[0];
      if (!t) return;
      st.current.pt = 'touch';
      st.current.touchAt = performance.now();
      st.current.fired = false;
      st.current.swipe = false;
      st.current.moved = false;
      st.current.dx = 0;
      arm(e.currentTarget as HTMLElement, t.clientX, t.clientY);
    },
    onTouchMove(e: TouchEvent) {
      const t = e.touches[0];
      if (!t) return;
      if (Math.abs(t.clientX - st.current.x) > MOVE_PX || Math.abs(t.clientY - st.current.y) > MOVE_PX) {
        st.current.moved = true;
        stop();
      }
    },
    onTouchEnd() {
      // A short tap leaves the timer to be handled by onClick; if the long press already fired, keep `fired` to swallow the following click.
      if (!st.current.fired) stop();
    },
    onTouchCancel() {
      // Android may cancel touch events when the native long-press/contextmenu takes over; don't kill the menu before it opens.
      if (st.current.moved || st.current.fired) stop();
    },
    /** Touch / pen: keep the composer focused (a tabindex'ed bubble would take focus and close the on-screen keyboard). */
    onMouseDown(e: MouseEvent) {
      if (st.current.pt && st.current.pt !== 'mouse') e.preventDefault();
    },
    /** Android long-press on text can emit selectstart instead of contextmenu; prevent native text selection. */
    onSelectStart(e: Event) {
      if (!isRecentTouch()) return;
      e.preventDefault();
    },
    onPointerMove(e: PointerEvent) {
      const moved = Math.abs(e.clientX - st.current.x) > MOVE_PX || Math.abs(e.clientY - st.current.y) > MOVE_PX;
      if (moved && !st.current.swipe) {
        st.current.moved = true;
        stop();
      }
      if (e.pointerType === 'mouse' || !canReplyIn(msg.chatId)) return;
      const dx = e.clientX - st.current.x;
      const dy = e.clientY - st.current.y;
      const el = e.currentTarget as HTMLElement;
      if (!st.current.swipe) {
        // a clearly horizontal move to the right, not starting at the screen edge
        if (dx > SWIPE_START_PX && dx > Math.abs(dy) * 2 && st.current.x > SWIPE_EDGE_PX) {
          st.current.swipe = true;
          stop();
          try {
            el.setPointerCapture(e.pointerId);
          } catch {
            /* synthetic or already released pointer */
          }
          el.closest('.msg')?.classList.add('swiping');
        } else return;
      }
      st.current.dx = dx;
      el.style.transform = `translateX(${Math.max(0, Math.min(dx * 0.6, SWIPE_DONE_PX))}px)`;
    },
    onPointerUp(e: PointerEvent) {
      stop();
      endSwipe(e.currentTarget as HTMLElement, true);
    },
    onPointerCancel(e: PointerEvent) {
      // Android often fires pointercancel when it takes over for native long-press/scroll.
      // If finger didn't move, keep the long-press timer (or contextmenu fallback) alive.
      if (!(e.pointerType !== 'mouse' && !st.current.fired && !st.current.swipe && !st.current.moved)) stop();
      endSwipe(e.currentTarget as HTMLElement, false);
    },
    /** The click that follows a long press / swipe must not open a link / photo underneath. */
    onClickCapture(e: MouseEvent) {
      if (!st.current.fired) return;
      st.current.fired = false;
      e.preventDefault();
      e.stopPropagation();
    },
    /** A single tap (touch, pen) on the bubble itself. Mouse clicks and clicks on interactive content are left alone. */
    onClick(e: MouseEvent) {
      const pt = st.current.pt;
      st.current.pt = '';
      if (!pt || pt === 'mouse') return;
      if ((e.target as HTMLElement).closest(INTERACTIVE)) return;
      if (typeof getSelection === 'function' && getSelection()?.toString()) return; // the user is selecting text
      if (performance.now() - outsideAt < 400) return;
      openMenu(msg, { x: e.clientX, y: e.clientY }, e.currentTarget as HTMLElement, false, true);
    },
  };
}

/**
 * Long press on the row margin (next to the bubble, outside it) starts selection mode with this message selected.
 * Events originating inside the bubble belong to useBubbleGestures (which opens the menu), so they are ignored here.
 */
export function useRowSelectGesture(msg: MessageView, enabled: boolean) {
  const st = useRef<{ timer?: ReturnType<typeof setTimeout>; x: number; y: number; fired: boolean; moved: boolean; pt: string }>({ x: 0, y: 0, fired: false, moved: false, pt: '' });
  const stop = () => clearTimeout(st.current.timer);
  useEffect(() => stop, []);
  if (!enabled) return {};
  const onBubble = (e: Event) => !!(e.target as HTMLElement).closest?.('.bubble, .sel-check, a, button');
  const arm = (x: number, y: number) => {
    stop();
    st.current.x = x;
    st.current.y = y;
    st.current.moved = false;
    st.current.fired = false;
    st.current.timer = setTimeout(() => {
      if (st.current.fired) return;
      st.current.fired = true;
      navigator.vibrate?.(12);
      startSelect(msg, true);
    }, LONG_PRESS_MS);
  };
  return {
    onPointerDown(e: PointerEvent) {
      st.current.pt = e.pointerType;
      if (e.pointerType === 'mouse' || e.button !== 0 || onBubble(e)) return;
      arm(e.clientX, e.clientY);
    },
    onTouchStart(e: TouchEvent) {
      st.current.pt = 'touch';
      if (onBubble(e)) return;
      const t = e.touches[0];
      if (t) arm(t.clientX, t.clientY);
    },
    onTouchMove(e: TouchEvent) {
      const t = e.touches[0];
      if (t && (Math.abs(t.clientX - st.current.x) > MOVE_PX || Math.abs(t.clientY - st.current.y) > MOVE_PX)) {
        st.current.moved = true;
        stop();
      }
    },
    onTouchEnd() {
      if (!st.current.fired) stop();
    },
    onTouchCancel() {
      if (st.current.moved || st.current.fired) stop();
    },
    onPointerMove(e: PointerEvent) {
      if (Math.abs(e.clientX - st.current.x) > MOVE_PX || Math.abs(e.clientY - st.current.y) > MOVE_PX) {
        st.current.moved = true;
        stop();
      }
    },
    onPointerUp() {
      stop();
    },
    onPointerCancel(e: PointerEvent) {
      // Android may cancel pointer events when its native contextmenu takes over; don't kill the timer unless the finger moved.
      if (e.pointerType === 'mouse' || st.current.moved || st.current.fired) stop();
    },
    onContextMenu(e: MouseEvent) {
      if (onBubble(e)) return;
      const pe = e as MouseEvent & { pointerType?: string };
      if (pe.pointerType !== 'touch' && pe.pointerType !== 'pen' && st.current.pt !== 'touch') return;
      e.preventDefault();
      if (st.current.fired) return;
      stop();
      st.current.fired = true;
      startSelect(msg, true);
    },
    onClickCapture(e: MouseEvent) {
      if (!st.current.fired) return;
      st.current.fired = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}
