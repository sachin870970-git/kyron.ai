import type { ChatSession } from '../types/index.ts';

export const DEFAULT_INACTIVITY_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes

export interface InactivityCheckParams {
  lastActivityAt: number;
  now?: number;
  timeoutMs?: number;
  isTyping?: boolean;
  isGenerating?: boolean;
}

export function shouldStartNewChatAfterInactivity(params: InactivityCheckParams): boolean {
  const {
    lastActivityAt,
    now = Date.now(),
    timeoutMs = DEFAULT_INACTIVITY_TIMEOUT_MS,
    isTyping = false,
    isGenerating = false,
  } = params;

  if (isTyping || isGenerating) return false;
  if (!Number.isFinite(lastActivityAt) || lastActivityAt <= 0) return false;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return false;

  return now - lastActivityAt >= timeoutMs;
}

export function isSessionEmpty(session: ChatSession | undefined | null): boolean {
  if (!session) return false;
  return !session.messages || session.messages.length === 0;
}

/**
 * Transitions the session list to an empty chat on inactivity without creating
 * duplicate empty conversations if an empty unpinned session already exists.
 */
export function resolveInactivitySessionTransition(
  sessions: ChatSession[],
  activeSessionId: string,
  createEmptySession: () => ChatSession
): {
  sessions: ChatSession[];
  activeSessionId: string;
  createdNew: boolean;
} {
  const currentActive = sessions.find((s) => s.id === activeSessionId);

  // If the user is already viewing a fresh empty chat, keep it without duplicating
  if (currentActive && isSessionEmpty(currentActive)) {
    return {
      sessions,
      activeSessionId: currentActive.id,
      createdNew: false,
    };
  }

  // Reuse an existing top/recent empty unpinned chat rather than stacking empty chats
  const reusableEmpty = sessions.find((s) => isSessionEmpty(s) && !s.isPinned);
  if (reusableEmpty) {
    return {
      sessions,
      activeSessionId: reusableEmpty.id,
      createdNew: false,
    };
  }

  const nextEmpty = createEmptySession();
  return {
    sessions: [nextEmpty, ...sessions],
    activeSessionId: nextEmpty.id,
    createdNew: true,
  };
}
