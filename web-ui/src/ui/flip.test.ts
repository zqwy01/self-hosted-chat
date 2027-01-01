import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFlip } from './flip';

/** A moving row gets a new glide before the previous one's timer/transitionend has fired; the older cleanup must not abort the newer glide. */
describe('createFlip', () => {
  afterEach(() => vi.useRealTimers());

  it('cancels an older cleanup when a row glides again', () => {
    vi.useFakeTimers();
    const el = document.createElement('div');
    let y = 0;
    const flip = createFlip({ durationMs: 200, top: () => y });
    const item = () => [{ id: 'a', el }];

    flip.snapshot(item());
    y = 100;
    expect(flip.play(item())).toEqual(['a']);
    expect(el.style.willChange).toBe('transform');
    const first = el.style.transition;

    vi.advanceTimersByTime(100);
    flip.snapshot(item());
    y = 200;
    expect(flip.play(item())).toEqual(['a']);
    expect(el.style.transition).toBe(first);
    expect(el.style.willChange).toBe('transform');

    // 300 ms since start: the first glide's 280 ms fallback timer would have fired and wiped the second glide's styles
    vi.advanceTimersByTime(200);
    expect(el.style.transition).toBe(first);
    expect(el.style.willChange).toBe('transform');
    el.dispatchEvent(new Event('transitionend'));
    expect(el.style.transition).toBe('');
    expect(el.style.willChange).toBe('');
  });
});
