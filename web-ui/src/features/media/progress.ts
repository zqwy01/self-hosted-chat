import { formatDuration } from '../../media/filename';

/** Rough remaining time from bytes already downloaded/decrypted and elapsed wall-clock time. */
export function etaText(loaded: number, total: number, elapsedMs: number): string {
  if (loaded <= 0 || loaded >= total || elapsedMs < 400) return '';
  const sec = Math.ceil((total - loaded) / (loaded / (elapsedMs / 1000)));
  return Number.isFinite(sec) && sec > 0 ? formatDuration(sec) : '';
}
