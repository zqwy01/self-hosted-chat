/**
 * Keeps `--app-h` / `--app-top` / `--vvh` in sync with the visual viewport so the composer stays above the on-screen keyboard
 * (iOS Safari: layout viewport does not shrink; Android Chrome: visual viewport shrinks). One rAF-throttled update.
 */
export function initViewport(): () => void {
  const root = document.documentElement;
  const vv = window.visualViewport;
  let raf = 0;
  const apply = () => {
    raf = 0;
    const h = vv ? vv.height : innerHeight;
    const top = vv ? vv.offsetTop : 0;
    root.style.setProperty('--app-h', `${Math.round(h)}px`);
    root.style.setProperty('--vvh', `${Math.round(h)}px`);
    root.style.setProperty('--app-top', `${Math.round(top)}px`);
    const kb = innerHeight - h > 120;
    if (kb) root.setAttribute('data-kb', '1');
    else root.removeAttribute('data-kb');
  };
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(apply);
  };
  // Android soft keyboard: some browsers update the visual viewport without a reliable resize event sequence around focus.
  const nudge = () => {
    // Android sometimes scrolls the layout viewport when the keyboard opens; keep it pinned.
    if (window.scrollY !== 0 || window.scrollX !== 0) window.scrollTo(0, 0);
  };
  const onFocus = (e: FocusEvent) => {
    const t = e.target as HTMLElement | null;
    if (!t || !(t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t.isContentEditable)) return;
    schedule();
    nudge();
    setTimeout(() => { schedule(); nudge(); }, 50);
    setTimeout(() => { schedule(); nudge(); t.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }, 150);
    setTimeout(() => { schedule(); nudge(); }, 300);
    setTimeout(() => { schedule(); nudge(); }, 500);
  };
  apply();
  vv?.addEventListener('resize', schedule);
  vv?.addEventListener('scroll', () => { schedule(); nudge(); });
  addEventListener('resize', schedule);
  addEventListener('orientationchange', schedule);
  document.addEventListener('focusin', onFocus);
  document.addEventListener('focusout', () => { schedule(); setTimeout(() => { schedule(); nudge(); }, 60); });
  return () => {
    vv?.removeEventListener('resize', schedule);
    vv?.removeEventListener('scroll', schedule);
    removeEventListener('resize', schedule);
    removeEventListener('orientationchange', schedule);
    document.removeEventListener('focusin', onFocus);
    document.removeEventListener('focusout', schedule);
  };
}
