/**
 * Keeps `--app-h` / `--app-top` / `--vvh` in sync with the visual viewport so the composer stays above the on-screen keyboard
 * (iOS Safari: layout viewport does not shrink; Android Chrome: visual viewport shrinks, with `interactive-widget=resizes-content`
 * also shrinking the layout viewport). One rAF-throttled update; rescheduled around focus because Android reports keyboard height late.
 */
export function initViewport(): () => void {
  const root = document.documentElement;
  const vv = window.visualViewport;
  let raf = 0;
  const apply = () => {
    raf = 0;
    // Whichever viewport noticed the keyboard wins: on Android the layout viewport may shrink while visualViewport.height lags (or vice versa).
    const h = vv ? Math.min(vv.height, innerHeight) : innerHeight;
    const top = vv ? Math.max(0, vv.offsetTop) : 0;
    root.style.setProperty('--app-h', `${Math.round(h)}px`);
    root.style.setProperty('--vvh', `${Math.round(h)}px`);
    root.style.setProperty('--app-top', `${Math.round(top)}px`);
    const full = Math.max(vv ? vv.height : 0, innerHeight);
    const kb = full - h > 120;
    if (kb) root.setAttribute('data-kb', '1');
    else root.removeAttribute('data-kb');
  };
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(apply);
  };
  const onFocus = (e: FocusEvent) => {
    const t = e.target as HTMLElement | null;
    if (!t || !(t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t.isContentEditable)) return;
    schedule();
    setTimeout(schedule, 50);
    setTimeout(schedule, 150);
    setTimeout(schedule, 300);
    setTimeout(schedule, 500);
  };
  apply();
  vv?.addEventListener('resize', schedule);
  vv?.addEventListener('scroll', schedule);
  addEventListener('resize', schedule);
  addEventListener('orientationchange', schedule);
  document.addEventListener('focusin', onFocus);
  document.addEventListener('focusout', () => { schedule(); setTimeout(schedule, 60); });
  return () => {
    vv?.removeEventListener('resize', schedule);
    vv?.removeEventListener('scroll', schedule);
    removeEventListener('resize', schedule);
    removeEventListener('orientationchange', schedule);
    document.removeEventListener('focusin', onFocus);
    document.removeEventListener('focusout', schedule);
  };
}
