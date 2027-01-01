/**
 * "typing…" for direct and group chats (docs/decisions/ADR-004-typing.md). Ephemeral and in memory only: the peer's frame arms a
 * short expiry timer, nothing is stored, nothing is shown while disconnected. The SERVER enforces who may see whom (both the
 * sender and the recipient must show presence); this class additionally sends and shows nothing while our own setting is off.
 */
import type { Ctx } from './ctx';
import type { PresenceService } from './presence';

/** How long a typing signal is shown without a refresh (the sender repeats every SEND_GAP_MS while typing). */
export const TYPING_TTL_MS = 6000;
/** Minimum gap between frames we send for one chat. */
export const TYPING_SEND_GAP_MS = 3000;

export class TypingService {
  private expiry = new Map<string, Map<string, unknown>>(); // chatId -> userId -> timer
  private sentAt = new Map<string, number>(); // chatId -> when we last sent

  constructor(
    private readonly c: Ctx,
    private readonly presence: PresenceService,
  ) {}

  /** True while any peer is typing in `chatId` (never while disconnected or when we hide presence). */
  isTyping(chatId: string): boolean {
    return this.typingUsers(chatId).length > 0;
  }

  /** User ids currently typing in `chatId` (the direct peer or group members), in stable order. */
  typingUsers(chatId: string): string[] {
    if (!this.presence.showPresence || !this.c.online()) return [];
    const byUser = this.expiry.get(chatId);
    return byUser ? [...byUser.keys()].sort() : [];
  }

  /** Tells the chat that we are typing (throttled; silently does nothing when it may not or cannot be sent). */
  notify(chatId: string): void {
    if (!this.c.isActive() || !this.c.online() || !this.presence.showPresence) return;
    const chat = this.c.chats.get(chatId);
    if (!chat || (chat.kind !== 'direct' && chat.kind !== 'group') || chat.state !== 'active') return;
    const now = this.c.now();
    const last = this.sentAt.get(chatId);
    if (last !== undefined && now - last < TYPING_SEND_GAP_MS) return;
    if (this.c.send({ t: 'typing', chatId })) this.sentAt.set(chatId, now);
  }

  onFrame(f: { chatId: string; userId: string }): void {
    if (!this.presence.showPresence || typeof f.chatId !== 'string' || typeof f.userId !== 'string') return;
    const chat = this.c.chats.get(f.chatId);
    if (!chat || (chat.kind !== 'direct' && chat.kind !== 'group') || chat.state !== 'active' || f.userId === this.c.session.userId) return;
    if (!this.c.activeMembers(f.chatId).some((m) => m.userId === f.userId)) return;
    let byUser = this.expiry.get(f.chatId);
    if (!byUser) this.expiry.set(f.chatId, (byUser = new Map()));
    this.c.timers.clearTimeout(byUser.get(f.userId));
    byUser.set(
      f.userId,
      this.c.timers.setTimeout(() => {
        byUser!.delete(f.userId);
        if (!byUser!.size) this.expiry.delete(f.chatId);
        this.c.events.emit('typing', { chatId: f.chatId });
      }, TYPING_TTL_MS),
    );
    this.c.events.emit('typing', { chatId: f.chatId });
  }

  /** A message frame arrived: it ends that sender's typing (not the echo of our own message from another device). */
  onMessage(chatId: string, fromDevice: string): void {
    const member = this.c.activeMembers(chatId).find((m) => m.deviceId === fromDevice && m.userId !== this.c.session.userId);
    if (member) this.clear(chatId, member.userId);
  }

  /** Drops the signal of one user in one chat, of a whole chat or of all chats. */
  clear(chatId?: string, userId?: string): void {
    const ids = chatId === undefined ? [...this.expiry.keys()] : this.expiry.has(chatId) ? [chatId] : [];
    for (const id of ids) {
      const byUser = this.expiry.get(id);
      if (!byUser) continue;
      const users = userId === undefined ? [...byUser.keys()] : byUser.has(userId) ? [userId] : [];
      for (const u of users) {
        this.c.timers.clearTimeout(byUser.get(u));
        byUser.delete(u);
      }
      if (!byUser.size) this.expiry.delete(id);
      if (users.length) this.c.events.emit('typing', { chatId: id });
    }
  }

  reset(): void {
    this.clear();
    this.sentAt.clear();
  }
}
