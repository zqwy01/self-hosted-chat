import { presenceVersion } from '../../app/presence';
import { engine } from '../../app/state';
import type { ChatSummary } from '../../engine';
import { t } from '../../i18n';

export function TypingLine({ chat }: { chat: ChatSummary }) {
  void presenceVersion.value;
  if (chat.state !== 'active' || !engine?.typingUsers) return null;
  const ids = engine.typingUsers(chat.chatId).slice(0, 3);
  if (!ids.length) return null;
  const names = ids.map((id) => chat.members.find((m) => m.userId === id)?.name || t('common.unknown'));
  const text = names.length === 1 ? t('chat.typingOne', { name: names[0]! }) : t('chat.typingMany', { names: names.join(', ') });
  return (
    <div class="typing-slot" aria-live="polite">
      <div class="typing-line">
        <span class="typing-dots" aria-hidden="true"><i /><i /><i /></span>
        <span class="typing-text">{text}</span>
      </div>
    </div>
  );
}
