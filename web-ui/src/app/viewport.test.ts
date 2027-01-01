import { afterEach, describe, expect, it, vi } from 'vitest';
import { initViewport } from './viewport';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
  document.documentElement.removeAttribute('data-kb');
  document.documentElement.style.removeProperty('--app-h');
  document.documentElement.style.removeProperty('--app-top');
  document.documentElement.style.removeProperty('--vvh');
});

describe('viewport keyboard sizing', () => {
  it('shrinks the app to the smaller viewport height when the keyboard opens', () => {
    const listeners = new Map<string, Set<() => void>>();
    const vv = {
      height: 420,
      offsetTop: 0,
      addEventListener: (k: string, f: () => void) => listeners.set(k, (listeners.get(k) ?? new Set()).add(f)),
      removeEventListener: (k: string, f: () => void) => listeners.get(k)?.delete(f),
    };
    vi.stubGlobal('innerHeight', 800);
    Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
    cleanups.push(initViewport(), () => vi.unstubAllGlobals());

    expect(document.documentElement.style.getPropertyValue('--app-h')).toBe('420px');
    expect(document.documentElement.getAttribute('data-kb')).toBe('1');

    // layout viewport shrinks first, visualViewport.height reports the old height for a moment
    vv.height = 800;
    vi.stubGlobal('innerHeight', 420);
    listeners.get('resize')?.forEach((f) => f());
    // rAF is async; flush by calling the resize handler after the frame
    return new Promise<void>((res) => {
      requestAnimationFrame(() => {
        expect(document.documentElement.style.getPropertyValue('--app-h')).toBe('420px');
        expect(document.documentElement.getAttribute('data-kb')).toBe('1');
        res();
      });
    });
  });
});
