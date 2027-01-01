import { useEffect, useState } from 'preact/hooks';
import { presenceVersion } from '../../app/presence';
import { connection, engine } from '../../app/state';
import type { ChatSummary } from '../../engine';
import { presenceText } from '../chats/presenceText';

/**
 * Subtitle text for a direct-chat peer, recomputed every 60 s and when the tab becomes visible again.
 * Typing is shown above the composer (TypingLine) so it never covers messages; the header keeps presence here.
 * Empty while the client is not connected, when the peer hides it, or when the server told us nothing.
 */
export function usePresenceText(userId: string | undefined, chatId?: string, chat?: ChatSummary): string {
  void presenceVersion.value;
  void chatId;
  void chat;
  const conn = connection.value;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!userId) return;
    const tick = () => setNow(Date.now());
    const id = setInterval(tick, 60_000);
    const vis = () => document.visibilityState === 'visible' && tick();
    document.addEventListener('visibilitychange', vis);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', vis);
    };
  }, [userId]);
  if (conn !== 'connected' || typeof engine?.presenceOf !== 'function') return '';
  if (!userId) return '';
  return presenceText(engine.presenceOf(userId), now);
}
