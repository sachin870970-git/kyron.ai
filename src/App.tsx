import React, { useState, useEffect, useRef } from 'react';
import { Sidebar } from './components/Sidebar';
import { ChatArea } from './components/ChatArea';
import { ChatInput } from './components/ChatInput';
import { ArtifactPanel } from './components/ArtifactPanel';
import { SettingsModal } from './components/SettingsModal';
import { ImageStudio } from './components/ImageStudio';
import { VideoStudio } from './components/VideoStudio';
import { VideoEditor } from './components/VideoEditor';
import { SubscriptionModal } from './components/SubscriptionModal';
import { AdminDashboard } from './components/AdminDashboard';
import { Multiverse } from './components/Multiverse';
import { ScientificEngine } from './components/ScientificEngine';
import { PrivacyCenter } from './components/PrivacyCenter';
import { MemoryCenter } from './components/MemoryCenter';
import { VoiceChatModal } from './components/VoiceChatModal';
import { AuthModal } from './components/AuthModal';
import { AuthGate } from './components/AuthGate';
import { KyronLogo } from './components/KyronLogo';
import { PerformanceMonitor, LiveStreamMetrics } from './components/PerformanceMonitor';
import { useAuth } from './hooks/useAuth';
import { useNeuralVoice } from './hooks/useNeuralVoice';
import {
  ChatSession,
  Message,
  Artifact,
  AIMode,
  UserSettings,
  Attachment,
  LatencyMetrics,
  WorkspaceTab,
  SubscriptionState,
  AdminConfig,
  ContextCompassState,
  CreditWallet,
  AgentRunState,
  AgentStreamEvent,
  PendingMemoryCandidate,
  DailyUsageSummary,
  PlanTier,
  BillingInterval,
  PdfArtifact,
} from './types';
import { parseArtifacts, extractCitations, isImageGenerationRequest, extractImagePrompt } from './utils/ai-helpers';
import { createDefaultCompassState, deriveContextCompass } from './utils/context-compass';
import {
  DEFAULT_INACTIVITY_TIMEOUT_MS,
  shouldStartNewChatAfterInactivity,
  resolveInactivitySessionTransition,
} from './utils/inactivity';
import {
  isFeatureUnlockedForCaller,
  type PremiumFeatureId,
} from './utils/feature-locks';
import {
  parseSubtitleCommand,
  persistSubtitlePreferences,
  readStoredSubtitlePreferences,
  SubtitleLanguagePref,
} from './utils/subtitle-preferences';
import { saveVoicePreferencesToFirestore, updateFirebaseUserDisplayName } from './lib/firebase';
import {
  MessageSquare,
  Image as ImageIcon,
  Film,
  Scissors,
  ShieldAlert,
  Settings,
  Menu,
  Orbit,
  Calculator,
  Lock,
  ChevronDown,
  Check,
  X,
  Brain,
} from 'lucide-react';

const STORAGE_KEY_SESSIONS_PREFIX = 'kyron_chats_v3_';
const STORAGE_KEY_WORKSPACE_PREFIX = 'kyron_workspace_session_id_';
const STORAGE_KEY_ACTIVITY_PREFIX = 'kyron_last_activity_v1_';
const STORAGE_KEY_SUBSCRIPTION_PREFIX = 'kyron_subscription_v3_';
const STORAGE_KEY_SETTINGS = 'ultimate_ai_settings_v2';
const STORAGE_KEY_PERF_MONITOR = 'ultimate_ai_perf_monitor_v2';
const STORAGE_KEY_ADMIN = 'ultimate_ai_admin_v2';

function getAccountScopeKey(user: { isAuthenticated: boolean; id?: string; authMethod?: string }): string {
  if (
    !user.isAuthenticated ||
    user.authMethod === 'guest' ||
    !user.id ||
    user.id === 'guest' ||
    user.id.startsWith('guest-')
  ) {
    return 'guest';
  }
  const safeUid = user.id.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `acct_${safeUid}`;
}

function getScopedSessionsStorageKey(user: { isAuthenticated: boolean; id?: string; authMethod?: string }): string {
  return `${STORAGE_KEY_SESSIONS_PREFIX}${getAccountScopeKey(user)}`;
}

function getScopedWorkspaceSessionKey(user: { isAuthenticated: boolean; id?: string; authMethod?: string }): string {
  return `${STORAGE_KEY_WORKSPACE_PREFIX}${getAccountScopeKey(user)}`;
}

function getScopedActivityStorageKey(user: { isAuthenticated: boolean; id?: string; authMethod?: string }): string {
  return `${STORAGE_KEY_ACTIVITY_PREFIX}${getAccountScopeKey(user)}`;
}

function getScopedSubscriptionStorageKey(user: { isAuthenticated: boolean; id?: string; authMethod?: string }): string {
  return `${STORAGE_KEY_SUBSCRIPTION_PREFIX}${getAccountScopeKey(user)}`;
}

const DEFAULT_SETTINGS: UserSettings = {
  defaultMode: 'immediate',
  theme: 'dark',
  voice: 'Kore',
  temperature: 0.7,
  customSystemPrompt: '',
  preferredModel: 'gemini-3.5-flash-lite',
  contextTurnLimit: 8,
  subtitlesEnabled: false,
  subtitleLanguage: 'english',
};

function getCurrentUtcDateKeyClient(): string {
  return new Date().toISOString().slice(0, 10);
}

const DEFAULT_SUBSCRIPTION: SubscriptionState = {
  plan: 'free',
  interval: 'monthly',
  status: 'active',
  renewalDate: new Date(Date.now() + 30 * 86400 * 1000).toISOString().split('T')[0],
  dailyMessagesUsed: 0,
  dailyMessagesDate: getCurrentUtcDateKeyClient(),
  dailyMessageLimit: 50,
  imageGenerationsUsed: 0,
  videoGenerationsUsed: 0,
};

const DEFAULT_CREDITS: CreditWallet = {
  userId: 'guest',
  balance: 100,
  monthlyAllowance: 100,
  totalSpent: 0,
  voiceSecondsUsed: 0,
  updatedAt: Date.now(),
};

const DEFAULT_ADMIN_CONFIG: AdminConfig = {
  freeDailyMessages: 50,
  freeDailyImages: 5,
  proPriceMonthly: 9,
  proPriceYearly: 90,
  proDailyMessages: 1000,
  proDailyImages: 100,
  ultraPriceMonthly: 29,
  ultraPriceYearly: 290,
  ultraDailyMessages: -1,
  ultraDailyImages: 500,
  activeModelOverride: 'gemini-3.5-flash-lite',
  maintenanceMode: false,
  watermarkConfig: {
    enabled: true,
    text: 'KYRON.AI',
    placement: 'bottom-right',
    opacity: 0.85,
    style: 'subtle',
    fontSize: 16,
  },
};

export interface StudioModuleOption {
  id: WorkspaceTab;
  name: string;
  badge: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
  color: string;
  dotColor: string;
}

const STUDIO_MODULES: StudioModuleOption[] = [
  {
    id: 'chat',
    name: 'AI Chat Studio',
    badge: 'CORE',
    desc: 'Multi-turn conversational intelligence, search & code synthesis',
    icon: MessageSquare,
    color: 'text-indigo-400 bg-indigo-500/10 border-indigo-500/30',
    dotColor: 'bg-indigo-400',
  },
  {
    id: 'image-studio',
    name: 'Image Studio',
    badge: '4K HD',
    desc: 'SDXL & Imagen prompt generation, negative prompts & styles',
    icon: ImageIcon,
    color: 'text-rose-400 bg-rose-500/10 border-rose-500/30',
    dotColor: 'bg-rose-400',
  },
  {
    id: 'video-studio',
    name: 'Video Studio',
    badge: 'VEO 2.0',
    desc: 'Cinematic video generation from text prompts and keyframe images',
    icon: Film,
    color: 'text-purple-400 bg-purple-500/10 border-purple-500/30',
    dotColor: 'bg-purple-400',
  },
  {
    id: 'video-editor',
    name: 'Video Editor',
    badge: 'TIMELINE',
    desc: 'Cut, trim, splice and export clips with audio & visual effects',
    icon: Scissors,
    color: 'text-fuchsia-400 bg-fuchsia-500/10 border-fuchsia-500/30',
    dotColor: 'bg-fuchsia-400',
  },
  {
    id: 'multiverse',
    name: 'Multiverse Lab',
    badge: 'QUANTUM',
    desc: 'Branch conversations into parallel timelines and alternate theories',
    icon: Orbit,
    color: 'text-cyan-400 bg-cyan-500/10 border-cyan-500/30',
    dotColor: 'bg-cyan-400',
  },
  {
    id: 'scientific-engine',
    name: 'Scientific Engine',
    badge: 'ANALYSIS',
    desc: 'Deep LaTeX formulas, physics simulations & multi-step theorem proofs',
    icon: Calculator,
    color: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
    dotColor: 'bg-emerald-400',
  },
  {
    id: 'memory-center',
    name: 'Memory Center',
    badge: 'PERSONAL',
    desc: 'Persistent cross-session memory, preferences, search & privacy controls',
    icon: Brain,
    color: 'text-indigo-400 bg-indigo-500/10 border-indigo-500/30',
    dotColor: 'bg-indigo-400',
  },
  {
    id: 'privacy-center',
    name: 'Privacy & Security Center',
    badge: 'AES-256',
    desc: 'Zero data retention, local encryption keys, sessions & audit trails',
    icon: Lock,
    color: 'text-amber-400 bg-amber-500/10 border-amber-500/30',
    dotColor: 'bg-amber-400',
  },
];

function createInitialSession(mode: AIMode = 'immediate'): ChatSession {
  return {
    id: `session-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    title: 'New Conversation',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    messages: [],
    mode,
    compass: createDefaultCompassState(mode),
  };
}

export default function App() {
  const [sessions, setSessions] = useState<ChatSession[]>(() => [createInitialSession()]);
  const [activeSessionId, setActiveSessionId] = useState<string>('');
  const [currentMode, setCurrentMode] = useState<AIMode>('immediate');
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>('chat');

  // Inter-studio payload transport
  const [videoStudioInitialImage, setVideoStudioInitialImage] = useState<{ url: string; prompt: string } | null>(null);
  const [videoEditorInitialUrl, setVideoEditorInitialUrl] = useState<string | null>(null);
  const [videoEditorInitialTitle, setVideoEditorInitialTitle] = useState<string>('');
  const [pendingMemoryConsent, setPendingMemoryConsent] = useState<PendingMemoryCandidate | null>(null);
  const [memoryConsentBusy, setMemoryConsentBusy] = useState(false);

  const [isLoading, setIsLoading] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [isArtifactPanelOpen, setIsArtifactPanelOpen] = useState(false);
  const [activeArtifact, setActiveArtifact] = useState<Artifact | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isSubscriptionOpen, setIsSubscriptionOpen] = useState(false);
  const [isAdminOpen, setIsAdminOpen] = useState(false);
  const [isVoiceModalOpen, setIsVoiceModalOpen] = useState(false);
  const [conversationMode, setConversationMode] = useState<'chat' | 'voice'>('chat');
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const {
    speakCompletedResponse,
    stop: stopSpeaking,
    unlock: unlockSpeech,
    loadSavedPreference: loadSavedVoicePreference,
  } = useNeuralVoice();

  const conversationModeRef = useRef(conversationMode);
  const isVoiceModalOpenRef = useRef(isVoiceModalOpen);
  useEffect(() => {
    conversationModeRef.current = conversationMode;
    if (conversationMode === 'chat') {
      stopSpeaking();
    }
  }, [conversationMode, stopSpeaking]);
  useEffect(() => {
    isVoiceModalOpenRef.current = isVoiceModalOpen;
  }, [isVoiceModalOpen]);

  // Authentication & Security state
  const {
    user: authUser,
    isAuthInitializing,
    isFirebaseSignedIn,
    isEmailVerified,
    ownerVerificationRequired,
    isAccountAuthenticated,
    needsDisplayNameSetup,
    activeSessions: authSessions,
    getAuthHeaders,
    loginWithGoogle: authGoogleLogin,
    sendEmailOtp: authSendEmailOtp,
    verifyEmailOtp: authVerifyEmailOtp,
    resendVerificationEmail: authResendVerificationEmail,
    saveDisplayName,
    dismissDisplayNameSetup,
    guestLogin: authGuestLogin,
    logout: authLogout,
    updateProfile: authUpdateProfile,
    updatePrivacySettings: authUpdatePrivacy,
    revokeOtherSessions: authRevokeSessions,
  } = useAuth();

  // Strictly owner-only Admin UI gate (verified Firebase owner email confirmed by server; Email OTP never grants Admin)
  const isOwnerAdmin = Boolean(
    authUser.isAuthenticated &&
    isFirebaseSignedIn &&
    isEmailVerified &&
    authUser.authMethod === 'firebase' &&
    authUser.role === 'admin'
  );

  useEffect(() => {
    if (!isOwnerAdmin && isAdminOpen) {
      setIsAdminOpen(false);
    }
  }, [isOwnerAdmin, isAdminOpen]);

  // Unified Studio Hub dropdown open/close state
  const [isStudioDropdownOpen, setIsStudioDropdownOpen] = useState(false);
  const [toastBanner, setToastBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [activeAgentRun, setActiveAgentRun] = useState<AgentRunState | null>(null);
  const [isAgentActionBusy, setIsAgentActionBusy] = useState(false);
  const agentStreamAbortRef = useRef<AbortController | null>(null);
  const agentMsgTargetRef = useRef<{ runId: string; sessionId: string; messageId: string } | null>(null);

  const authUserRef = useRef(authUser);
  const isAccountAuthenticatedRef = useRef(isAccountAuthenticated);
  const accountLoadSeqRef = useRef(0);
  const hydratedScopeRef = useRef<string | null>(null);
  const lastSyncedSessionSnapRef = useRef<Map<string, string>>(new Map());
  const lastActivityAtRef = useRef<number>(Date.now());
  const isTypingActiveRef = useRef<boolean>(false);
  const isLoadingRef = useRef<boolean>(false);
  const activeSessionIdRef = useRef<string>(activeSessionId);
  const currentModeRef = useRef<AIMode>(currentMode);

  useEffect(() => {
    authUserRef.current = authUser;
    isAccountAuthenticatedRef.current = isAccountAuthenticated;
  }, [authUser, isAccountAuthenticated]);

  useEffect(() => {
    isLoadingRef.current = isLoading;
  }, [isLoading]);

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  useEffect(() => {
    currentModeRef.current = currentMode;
  }, [currentMode]);

  const showToast = (text: string, type: 'success' | 'error' = 'success') => {
    setToastBanner({ type, text });
    setTimeout(() => setToastBanner(null), 4000);
  };

  // Subscription state (Strict default: 'free'; always hydrated per authenticated account)
  const [subscription, setSubscription] = useState<SubscriptionState>(DEFAULT_SUBSCRIPTION);
  const [credits, setCredits] = useState<CreditWallet>(DEFAULT_CREDITS);
  const [entitlements, setEntitlements] = useState<{
    unlockedPlans: PlanTier[];
    unlockedFeatures: string[];
  }>({ unlockedPlans: [], unlockedFeatures: [] });
  const [unlockingKey, setUnlockingKey] = useState<string | null>(null);

  // Admin settings state
  const [adminConfig, setAdminConfig] = useState<AdminConfig>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY_ADMIN);
      if (stored) return { ...DEFAULT_ADMIN_CONFIG, ...JSON.parse(stored) };
    } catch {}
    return DEFAULT_ADMIN_CONFIG;
  });

  // Developer Telemetry HUD (closed by default; strictly restricted to verified owner)
  const [isPerfMonitorOpen, setIsPerfMonitorOpen] = useState<boolean>(false);

  const [liveMetrics, setLiveMetrics] = useState<LiveStreamMetrics>({
    isStreaming: false,
    elapsedMs: 0,
    tokenCount: 0,
    ttftMs: null,
    liveTokensPerSec: 0,
    model: 'gemini-3.5-flash-lite',
  });

  const [settings, setSettings] = useState<UserSettings>(() => {
    const storedSubs = readStoredSubtitlePreferences();
    try {
      const stored = localStorage.getItem(STORAGE_KEY_SETTINGS);
      if (stored) {
        const parsed = JSON.parse(stored);
        return {
          ...DEFAULT_SETTINGS,
          ...parsed,
          subtitlesEnabled:
            typeof parsed.subtitlesEnabled === 'boolean'
              ? parsed.subtitlesEnabled
              : storedSubs.enabled,
          subtitleLanguage: parsed.subtitleLanguage || storedSubs.language || 'english',
        };
      }
    } catch {}
    return {
      ...DEFAULT_SETTINGS,
      subtitlesEnabled: storedSubs.enabled,
      subtitleLanguage: storedSubs.language || 'english',
    };
  });

  const abortControllerRef = useRef<AbortController | null>(null);

  const touchUserActivity = () => {
    const now = Date.now();
    lastActivityAtRef.current = now;
    const current = authUserRef.current;
    if (current.isAuthenticated) {
      try {
        localStorage.setItem(getScopedActivityStorageKey(current), String(now));
      } catch {}
    }
  };

  // Strict Per-Account Chat Hydration, Account Switch Wipe & Inactivity Check
  useEffect(() => {
    if (isAuthInitializing) return;

    const seq = ++accountLoadSeqRef.current;
    const scopeKey = getAccountScopeKey(authUser);
    hydratedScopeRef.current = null;
    lastSyncedSessionSnapRef.current.clear();

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    if (agentStreamAbortRef.current) {
      agentStreamAbortRef.current.abort();
      agentStreamAbortRef.current = null;
    }
    setIsLoading(false);
    setActiveAgentRun(null);
    agentMsgTargetRef.current = null;
    setPendingMemoryConsent(null);
    setActiveArtifact(null);
    setIsArtifactPanelOpen(false);
    setWorkspaceTab('chat');
    setEntitlements({ unlockedPlans: [], unlockedFeatures: [] });
    setCredits({ ...DEFAULT_CREDITS, userId: authUser.id || 'guest' });
    setSubscription({
      ...DEFAULT_SUBSCRIPTION,
      dailyMessagesDate: getCurrentUtcDateKeyClient(),
    });

    if (!authUser.isAuthenticated) {
      const fresh = createInitialSession(currentModeRef.current);
      setSessions([fresh]);
      setActiveSessionId(fresh.id);
      return;
    }

    // Restore scoped subscription cache (plan always starts 'free' until server confirms)
    try {
      const storedSub = localStorage.getItem(getScopedSubscriptionStorageKey(authUser));
      if (storedSub) {
        const parsed = JSON.parse(storedSub);
        const todayUtc = getCurrentUtcDateKeyClient();
        const sameUtcDay = parsed?.dailyMessagesDate === todayUtc;
        setSubscription({
          ...DEFAULT_SUBSCRIPTION,
          ...parsed,
          plan: 'free',
          isOwnerUnlimited: false,
          dailyMessagesDate: todayUtc,
          dailyMessagesUsed: sameUtcDay ? Math.max(0, Number(parsed?.dailyMessagesUsed) || 0) : 0,
        });
      }
    } catch {}

    let localSessions: ChatSession[] = [];
    try {
      const stored = localStorage.getItem(getScopedSessionsStorageKey(authUser));
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          localSessions = parsed.filter((s) => s && typeof s.id === 'string');
        }
      }
    } catch {}

    (async () => {
      let mergedSessions: ChatSession[] = localSessions;

      if (isAccountAuthenticated) {
        try {
          const headers = await getAuthHeaders();
          const res = await fetch('/api/chats', {
            headers,
            credentials: 'same-origin',
            cache: 'no-store',
          });
          if (seq !== accountLoadSeqRef.current) return;
          if (res.ok) {
            const payload = await res.json().catch(() => null);
            const serverChats: any[] = Array.isArray(payload?.chats) ? payload.chats : [];
            if (seq !== accountLoadSeqRef.current) return;

            const byId = new Map<string, ChatSession>();
            for (const s of localSessions) {
              if (s?.id) byId.set(s.id, s);
            }
            for (const rec of serverChats) {
              const id = String(rec?.conversationId || rec?.id || '').trim();
              if (!id) continue;
              const serverMsgs = Array.isArray(rec.messages) ? rec.messages : [];
              const mapped: ChatSession = {
                id,
                title: typeof rec.title === 'string' && rec.title ? rec.title : 'New Conversation',
                createdAt: Number(rec.createdAt) || Date.now(),
                updatedAt: Number(rec.updatedAt) || Date.now(),
                messages: serverMsgs,
                mode: (rec.mode || 'immediate') as AIMode,
                isPinned: Boolean(rec.isPinned),
                compass: rec.compass || createDefaultCompassState((rec.mode || 'immediate') as AIMode),
              };
              lastSyncedSessionSnapRef.current.set(
                id,
                `${mapped.updatedAt}:${mapped.title}:${Boolean(mapped.isPinned)}:${mapped.messages.length}`
              );
              const existing = byId.get(id);
              if (!existing || mapped.updatedAt >= (existing.updatedAt || 0)) {
                byId.set(id, mapped);
              }
            }
            mergedSessions = Array.from(byId.values()).sort(
              (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)
            );
          }
        } catch {}
      }

      if (seq !== accountLoadSeqRef.current) return;

      if (mergedSessions.length === 0) {
        mergedSessions = [createInitialSession(currentModeRef.current)];
      }

      let targetActiveId = mergedSessions[0].id;
      let storedLastActivity = 0;
      try {
        storedLastActivity = Number(localStorage.getItem(getScopedActivityStorageKey(authUser)) || 0);
      } catch {}

      if (
        storedLastActivity > 0 &&
        shouldStartNewChatAfterInactivity({
          lastActivityAt: storedLastActivity,
          now: Date.now(),
          timeoutMs: DEFAULT_INACTIVITY_TIMEOUT_MS,
          isTyping: false,
          isGenerating: false,
        })
      ) {
        const transition = resolveInactivitySessionTransition(mergedSessions, targetActiveId, () =>
          createInitialSession(currentModeRef.current)
        );
        mergedSessions = transition.sessions;
        targetActiveId = transition.activeSessionId;
      }

      const now = Date.now();
      lastActivityAtRef.current = now;
      try {
        localStorage.setItem(getScopedActivityStorageKey(authUser), String(now));
      } catch {}

      setSessions(mergedSessions);
      setActiveSessionId(targetActiveId);
      hydratedScopeRef.current = scopeKey;
    })();
  }, [
    isAuthInitializing,
    authUser.isAuthenticated,
    authUser.id,
    authUser.authMethod,
    isAccountAuthenticated,
    getAuthHeaders,
  ]);

  // Debounce saving sessions to scoped localStorage + backend /api/chats
  const saveSessionsTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  useEffect(() => {
    if (saveSessionsTimeoutRef.current) {
      clearTimeout(saveSessionsTimeoutRef.current);
    }
    saveSessionsTimeoutRef.current = setTimeout(() => {
      if (authUser.incognitoMode || !authUser.isAuthenticated) {
        return;
      }
      const expectedScope = getAccountScopeKey(authUser);
      if (hydratedScopeRef.current !== expectedScope) {
        return;
      }

      const scopedStorageKey = getScopedSessionsStorageKey(authUser);
      try {
        localStorage.setItem(scopedStorageKey, JSON.stringify(sessions));
      } catch (e: any) {
        console.error('Failed to persist sessions:', e);
        if (
          e?.name === 'QuotaExceededError' ||
          e?.code === 22 ||
          (typeof e?.message === 'string' && e.message.includes('quota'))
        ) {
          try {
            const pruned = sessions.slice(0, 10).map((s, sIdx) => ({
              ...s,
              messages: s.messages.slice(-25).map((m, mIdx) => ({
                ...m,
                attachments: m.attachments?.map((a) => ({
                  ...a,
                  data: sIdx > 0 || mIdx < s.messages.length - 2 ? '' : a.data,
                })),
              })),
            }));
            localStorage.setItem(scopedStorageKey, JSON.stringify(pruned));
          } catch (inner) {
            console.warn('Unable to persist even pruned sessions:', inner);
          }
        }
      }

      if (isAccountAuthenticated) {
        void (async () => {
          try {
            const headers = await getAuthHeaders();
            if (!headers.Authorization) return;
            for (const s of sessions) {
              if (!s.messages || s.messages.length === 0) continue;
              if (s.messages.some((m) => m.isStreaming)) continue;
              const snap = `${s.updatedAt}:${s.title}:${Boolean(s.isPinned)}:${s.messages.length}`;
              if (lastSyncedSessionSnapRef.current.get(s.id) === snap) continue;
              lastSyncedSessionSnapRef.current.set(s.id, snap);
              await fetch(`/api/chats/${encodeURIComponent(s.id)}`, {
                method: 'PUT',
                headers: { ...headers, 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({
                  id: s.id,
                  conversationId: s.id,
                  title: s.title,
                  mode: s.mode,
                  messages: s.messages,
                  isPinned: Boolean(s.isPinned),
                  compass: s.compass,
                  createdAt: s.createdAt,
                  updatedAt: s.updatedAt,
                }),
              }).catch(() => {});
            }
          } catch {}
        })();
      }
    }, 500);

    return () => {
      if (saveSessionsTimeoutRef.current) {
        clearTimeout(saveSessionsTimeoutRef.current);
      }
    };
  }, [
    sessions,
    authUser.incognitoMode,
    authUser.isAuthenticated,
    authUser.id,
    authUser.authMethod,
    isAccountAuthenticated,
    getAuthHeaders,
  ]);

  // Ensure sessions is never empty
  useEffect(() => {
    if (!sessions || sessions.length === 0) {
      const fresh = createInitialSession();
      setSessions([fresh]);
      setActiveSessionId(fresh.id);
    }
  }, [sessions]);

  // Auto New Chat After Inactivity (30 minutes) on return/focus/visibility change
  useEffect(() => {
    let lastTouchWriteMs = 0;
    const onUserActivity = () => {
      const now = Date.now();
      lastActivityAtRef.current = now;
      if (now - lastTouchWriteMs > 5000) {
        lastTouchWriteMs = now;
        const current = authUserRef.current;
        if (current.isAuthenticated) {
          try {
            localStorage.setItem(getScopedActivityStorageKey(current), String(now));
          } catch {}
        }
      }
    };

    const checkInactivityOnReturn = () => {
      if (document.visibilityState && document.visibilityState !== 'visible') return;
      const current = authUserRef.current;
      if (!current.isAuthenticated) return;
      if (hydratedScopeRef.current !== getAccountScopeKey(current)) return;

      if (
        shouldStartNewChatAfterInactivity({
          lastActivityAt: lastActivityAtRef.current,
          now: Date.now(),
          timeoutMs: DEFAULT_INACTIVITY_TIMEOUT_MS,
          isTyping: isTypingActiveRef.current,
          isGenerating: isLoadingRef.current,
        })
      ) {
        let nextActiveId = '';
        setSessions((prev) => {
          const transition = resolveInactivitySessionTransition(
            prev,
            activeSessionIdRef.current,
            () => createInitialSession(currentModeRef.current)
          );
          nextActiveId = transition.activeSessionId;
          return transition.sessions;
        });
        if (nextActiveId) {
          setActiveSessionId(nextActiveId);
          setWorkspaceTab('chat');
        }
        touchUserActivity();
      }
    };

    window.addEventListener('pointerdown', onUserActivity, { passive: true });
    window.addEventListener('keydown', onUserActivity, { passive: true });
    document.addEventListener('visibilitychange', checkInactivityOnReturn);
    window.addEventListener('focus', checkInactivityOnReturn);
    return () => {
      window.removeEventListener('pointerdown', onUserActivity);
      window.removeEventListener('keydown', onUserActivity);
      document.removeEventListener('visibilitychange', checkInactivityOnReturn);
      window.removeEventListener('focus', checkInactivityOnReturn);
    };
  }, []);

  // Sync settings to localStorage and apply Tailwind v4 dark/light theme classes properly
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(settings));
    } catch (e) {
      console.error('Failed to persist settings:', e);
    }

    const root = document.documentElement;
    const applyTheme = (themeSetting: UserSettings['theme']) => {
      root.classList.remove('theme-light', 'theme-midnight', 'theme-dark', 'dark');
      const prefersDark =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-color-scheme: dark)').matches;
      const isDark =
        themeSetting === 'dark' ||
        themeSetting === 'midnight' ||
        (themeSetting === 'system' && prefersDark);

      if (isDark) {
        root.classList.add('dark');
        root.classList.add(themeSetting === 'midnight' ? 'theme-midnight' : 'theme-dark');
      } else {
        root.classList.add('theme-light');
      }
    };

    applyTheme(settings.theme);

    if (settings.theme === 'system' && typeof window !== 'undefined') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = () => applyTheme('system');
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
  }, [settings]);

  // Sync subscription to scoped localStorage
  useEffect(() => {
    if (!authUser.isAuthenticated) return;
    if (hydratedScopeRef.current !== getAccountScopeKey(authUser)) return;
    try {
      localStorage.setItem(getScopedSubscriptionStorageKey(authUser), JSON.stringify(subscription));
    } catch (e) {
      console.error('Failed to persist subscription:', e);
    }
  }, [subscription, authUser.isAuthenticated, authUser.id, authUser.authMethod]);

  // Sync admin config to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_ADMIN, JSON.stringify(adminConfig));
    } catch (e) {
      console.error('Failed to persist admin config:', e);
    }
  }, [adminConfig]);

  // Sync real server subscription, authoritative daily usage & saved voice/subtitle prefs
  useEffect(() => {
    if (isAuthInitializing) return;
    let cancelled = false;
    (async () => {
      try {
        const headers = await getAuthHeaders();
        const res = await fetch('/api/subscription/status', {
          headers,
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (cancelled) return;
        const serverUsage: DailyUsageSummary | undefined = data.dailyUsage;
        const unlockedPlans: PlanTier[] = Array.isArray(data.unlockedPlans)
          ? data.unlockedPlans
          : Array.isArray(data.entitlements?.unlockedPlans)
          ? data.entitlements.unlockedPlans
          : [];
        const unlockedFeatures: string[] = Array.isArray(data.unlockedFeatures)
          ? data.unlockedFeatures
          : Array.isArray(data.entitlements?.unlockedFeatures)
          ? data.entitlements.unlockedFeatures
          : [];
        setEntitlements({ unlockedPlans, unlockedFeatures });

        if (data.authenticated && data.subscription?.plan) {
          setSubscription((prev) => ({
            ...prev,
            plan: data.subscription.plan,
            interval: data.subscription.interval || prev.interval,
            status: data.subscription.status || 'active',
            renewalDate: data.subscription.renewalDate || prev.renewalDate,
            expiryDateMs: data.subscription.expiryDateMs,
            gateway: data.subscription.gateway,
            isOwnerUnlimited: false,
            ...(serverUsage
              ? {
                  dailyMessagesUsed: serverUsage.used,
                  dailyMessagesDate: serverUsage.utcDate,
                  dailyMessageLimit: serverUsage.limit,
                }
              : {}),
          }));
        } else if (!isAccountAuthenticated) {
          setSubscription((prev) => ({
            ...prev,
            plan: 'free',
            status: 'active',
            isOwnerUnlimited: false,
            ...(serverUsage
              ? {
                  dailyMessagesUsed: serverUsage.used,
                  dailyMessagesDate: serverUsage.utcDate,
                  dailyMessageLimit: serverUsage.limit,
                }
              : {}),
          }));
        }
        if (data.credits) {
          setCredits(data.credits);
        }
      } catch {}
    })();
    void loadSavedVoicePreference({
      getAuthHeaders,
      isFirebaseSignedIn,
    }).then((pref) => {
      if (!cancelled && pref && typeof pref.subtitlesEnabled === 'boolean') {
        setSettings((prev) => ({
          ...prev,
          subtitlesEnabled: pref.subtitlesEnabled === true,
          subtitleLanguage: pref.subtitleLanguage || prev.subtitleLanguage || 'english',
        }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    isAuthInitializing,
    isFirebaseSignedIn,
    isAccountAuthenticated,
    authUser.id,
    authUser.authMethod,
    getAuthHeaders,
    loadSavedVoicePreference,
  ]);

  // Handle redirect callback verification from Cashfree / PhonePe / Stripe
  useEffect(() => {
    if (typeof window === 'undefined' || !isAccountAuthenticated) return;
    const params = new URLSearchParams(window.location.search);
    const orderId = params.get('order_id');
    const gatewayParam = params.get('payment_gateway');
    const sessionId = params.get('session_id');
    const isCancelled = params.get('cancelled') === 'true';
    if (!orderId || !gatewayParam) return;

    let isCancelledEffect = false;

    (async () => {
      try {
        const headers = await getAuthHeaders();
        if (isCancelled) {
          await fetch('/api/payment/cancel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify({ orderId }),
          }).catch(() => {});
          if (!isCancelledEffect) {
            showToast('Checkout was cancelled before payment. Your plan was not charged.', 'error');
          }
          return;
        }
        const q = sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : '';
        let latestResOk = false;
        let data: any = null;

        for (let attempt = 0; attempt < 6; attempt++) {
          if (isCancelledEffect) return;
          const reqHeaders = attempt === 0 ? headers : await getAuthHeaders();
          const res = await fetch(`/api/payment/status/${encodeURIComponent(orderId)}${q}`, {
            headers: reqHeaders,
          });
          latestResOk = res.ok;
          data = await res.json().catch(() => ({}));
          if (
            !res.ok ||
            data.status === 'paid' ||
            data.status === 'failed' ||
            data.status === 'cancelled' ||
            data.status === 'refunded'
          ) {
            break;
          }
          if (data.status === 'pending' || data.status === 'pending_webhook' || data.status === 'created') {
            await new Promise((resolve) => setTimeout(resolve, 1500));
            continue;
          }
          break;
        }

        if (isCancelledEffect) return;

        if (latestResOk && data?.status === 'paid') {
          if (data.subscription?.plan) {
            setSubscription((prev) => ({
              ...prev,
              plan: data.subscription.plan,
              interval: data.subscription.interval || prev.interval,
              status: data.subscription.status || 'active',
              renewalDate: data.subscription.renewalDate || prev.renewalDate,
            }));
          }
          if (data.credits) setCredits(data.credits);
          showToast('Payment cryptographically verified! Your KYRON plan is now active.', 'success');
        } else if (data?.status === 'failed' || data?.status === 'cancelled' || data?.status === 'refunded') {
          showToast(data.reason || `Payment ${data.status}. Plan was not charged.`, 'error');
        } else {
          showToast('Payment awaiting gateway webhook confirmation. Check Wallet & Invoices shortly.', 'error');
        }
      } catch {
        if (!isCancelledEffect) {
          showToast('Could not verify payment return URL. Please check Wallet & Invoices.', 'error');
        }
      } finally {
        const cleanUrl = window.location.pathname + window.location.hash;
        window.history.replaceState({}, document.title, cleanUrl);
      }
    })();

    return () => {
      isCancelledEffect = true;
    };
  }, [isAccountAuthenticated, getAuthHeaders]);

  // Sync perf monitor preference to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_PERF_MONITOR, JSON.stringify(isPerfMonitorOpen));
    } catch (e) {
      console.error('Failed to persist perf monitor setting:', e);
    }
  }, [isPerfMonitorOpen]);

  // Global Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        handleNewChat(currentMode);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setIsSidebarOpen((prev) => !prev);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'p' && isOwnerAdmin) {
        e.preventDefault();
        setIsPerfMonitorOpen((prev) => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentMode, isOwnerAdmin]);

  const activeSession = (sessions && sessions.length > 0 ? (sessions.find((s) => s.id === activeSessionId) || sessions[0]) : null) || createInitialSession();

  // Aggregated real-time session latency and error statistics (no fake defaults)
  const modelMessages = (activeSession?.messages || []).filter((m) => m.role === 'model' && !m.isStreaming);
  const assistantMessagesWithLatency = modelMessages.filter(
    (m) => m.latency && typeof m.latency.ttftMs === 'number'
  );
  const totalResponses = modelMessages.length;
  const errorCount = modelMessages.filter((m) => Boolean(m.error)).length;
  const errorRatePct =
    totalResponses > 0 ? Math.round((errorCount / totalResponses) * 1000) / 10 : 0;

  const avgTtftMs =
    assistantMessagesWithLatency.length > 0
      ? Math.round(
          assistantMessagesWithLatency.reduce((acc, m) => acc + (m.latency?.ttftMs || 0), 0) /
            assistantMessagesWithLatency.length
        )
      : 0;
  const avgTokensPerSec =
    assistantMessagesWithLatency.length > 0
      ? Math.round(
          (assistantMessagesWithLatency.reduce(
            (acc, m) => acc + (m.latency?.tokensPerSec || 0),
            0
          ) /
            assistantMessagesWithLatency.length) *
            10
        ) / 10
      : 0;
  const fastestTtftMs =
    assistantMessagesWithLatency.length > 0
      ? Math.min(...assistantMessagesWithLatency.map((m) => m.latency?.ttftMs || 999999))
      : 0;
  const sessionStats = {
    totalResponses,
    avgTtftMs,
    avgTokensPerSec,
    fastestTtftMs: fastestTtftMs === 999999 ? 0 : fastestTtftMs,
    errorCount,
    errorRatePct,
  };
  const lastAssistantMessage = [...(activeSession?.messages || [])]
    .reverse()
    .find((m) => m.role === 'model' && !m.isStreaming);

  const handleSelectSession = (id: string) => {
    touchUserActivity();
    stopSpeaking();
    setActiveSessionId(id);
    const target = sessions.find((s) => s.id === id);
    if (target?.mode) {
      setCurrentMode(target.mode);
    }
  };

  const handleNewChat = (mode?: AIMode) => {
    touchUserActivity();
    stopSpeaking();
    const newSession = createInitialSession(mode || currentMode);
    setSessions((prev) => [newSession, ...prev]);
    setActiveSessionId(newSession.id);
    if (mode) setCurrentMode(mode);
    setWorkspaceTab('chat');
    if (window.innerWidth < 768) {
      setIsSidebarOpen(false);
    }
  };

  const handleDeleteSession = (id: string) => {
    touchUserActivity();
    lastSyncedSessionSnapRef.current.delete(id);
    if (isAccountAuthenticatedRef.current) {
      void getAuthHeaders()
        .then((hdrs) => {
          if (!hdrs.Authorization) return;
          return fetch(`/api/chats/${encodeURIComponent(id)}`, {
            method: 'DELETE',
            headers: hdrs,
            credentials: 'same-origin',
          });
        })
        .catch(() => {});
    }
    setSessions((prev) => {
      const filtered = prev.filter((s) => s.id !== id);
      if (filtered.length === 0) {
        const fresh = createInitialSession();
        setActiveSessionId(fresh.id);
        return [fresh];
      }
      if (activeSessionId === id) {
        setActiveSessionId(filtered[0].id);
      }
      return filtered;
    });
  };

  const handleRenameSession = (id: string, newTitle: string) => {
    setSessions((prev) =>
      prev.map((s) => (s.id === id ? { ...s, title: newTitle, updatedAt: Date.now() } : s))
    );
  };

  const handleTogglePin = (id: string) => {
    setSessions((prev) =>
      prev.map((s) => (s.id === id ? { ...s, isPinned: !s.isPinned } : s))
    );
  };

  const getAgentHeaders = async (): Promise<Record<string, string>> => {
    const authHeaders = await getAuthHeaders();
    const scopedKey = getScopedWorkspaceSessionKey(authUserRef.current);
    let sessionId = 'kyron_ws_default_session';
    try {
      const existing = localStorage.getItem(scopedKey);
      if (existing && /^[a-zA-Z0-9_-]{12,64}$/.test(existing)) {
        sessionId = existing;
      } else {
        sessionId = `kws_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        localStorage.setItem(scopedKey, sessionId);
      }
    } catch {}
    return {
      ...authHeaders,
      'X-Kyron-Session-Id': sessionId,
    };
  };

  const applyFinalAgentReportToMessage = (run: AgentRunState) => {
    const target = agentMsgTargetRef.current;
    if (!target || target.runId !== run.runId) return;
    const reportMarkdown =
      run.finalReport?.summaryMarkdown ||
      `Agent execution finished with status \`${run.status}\`.`;
    const isTerminal =
      run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled';

    setSessions((prev) =>
      prev.map((s) => {
        if (s.id !== target.sessionId) return s;
        const updatedMessages = s.messages.map((m) =>
          m.id === target.messageId
            ? {
                ...m,
                content: reportMarkdown,
                isStreaming: !isTerminal,
                modelUsed: 'KYRON Agent Orchestrator 3.0',
                error: run.error,
              }
            : m
        );
        return {
          ...s,
          updatedAt: Date.now(),
          messages: updatedMessages,
          compass: isTerminal ? deriveContextCompass(updatedMessages, 'agent', s.compass) : s.compass,
        };
      })
    );
    if (isTerminal) {
      setIsLoading(false);
      if (
        run.status === 'completed' &&
        conversationModeRef.current === 'voice' &&
        !isVoiceModalOpenRef.current &&
        reportMarkdown.trim()
      ) {
        speakCompletedResponse(target.messageId, reportMarkdown, {
          voiceModeEnabled: conversationModeRef.current === 'voice',
          getAuthHeaders: getAgentHeaders,
        });
      }
    }
  };

  const watchAgentRunStream = async (runId: string) => {
    if (agentStreamAbortRef.current) {
      agentStreamAbortRef.current.abort();
    }
    const controller = new AbortController();
    agentStreamAbortRef.current = controller;

    try {
      const headers = await getAgentHeaders();
      const res = await fetch(`/api/agent/runs/${encodeURIComponent(runId)}/stream`, {
        headers: { ...headers, Accept: 'text/event-stream' },
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        throw new Error(`Unable to stream agent execution (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let reachedTerminal = false;

      const handleEvent = (evt: AgentStreamEvent) => {
        if (evt.type === 'snapshot' || evt.type === 'done') {
          const runData = evt.data as AgentRunState;
          setActiveAgentRun(runData);
          if (
            runData.status === 'completed' ||
            runData.status === 'failed' ||
            runData.status === 'cancelled'
          ) {
            reachedTerminal = true;
            applyFinalAgentReportToMessage(runData);
          } else if (runData.status === 'waiting_approval' || runData.status === 'paused') {
            setIsLoading(false);
          }
          return;
        }

        // For incremental events, fetch full synchronized snapshot cleanly or update state
        setActiveAgentRun((prev) => {
          if (!prev || prev.runId !== evt.runId) return prev;
          if (evt.type === 'phase') {
            const d = evt.data as any;
            return {
              ...prev,
              currentPhase: d.phase,
              progressPct: typeof d.progressPct === 'number' ? d.progressPct : prev.progressPct,
              iteration: typeof d.iteration === 'number' ? d.iteration : prev.iteration,
            };
          }
          if (evt.type === 'plan') {
            return { ...prev, plan: evt.data as any };
          }
          if (evt.type === 'step_update') {
            const updatedStep = evt.data as any;
            return {
              ...prev,
              plan: {
                ...prev.plan,
                steps: prev.plan.steps.map((s) => (s.id === updatedStep.id ? updatedStep : s)),
              },
            };
          }
          if (evt.type === 'log') {
            const logEntry = evt.data as any;
            if (prev.logs.some((l) => l.id === logEntry.id)) return prev;
            return { ...prev, logs: [...prev.logs, logEntry].slice(-120) };
          }
          if (evt.type === 'approval_required') {
            return {
              ...prev,
              status: 'waiting_approval',
              pendingApproval: evt.data as any,
            };
          }
          if (evt.type === 'status') {
            const d = evt.data as any;
            return {
              ...prev,
              status: d.status || prev.status,
              progressPct: typeof d.progressPct === 'number' ? d.progressPct : prev.progressPct,
            };
          }
          if (evt.type === 'report') {
            return { ...prev, finalReport: evt.data as any };
          }
          return prev;
        });
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data: ')) continue;
          try {
            const evt = JSON.parse(trimmed.slice(6)) as AgentStreamEvent;
            handleEvent(evt);
          } catch {}
        }
      }

      if (!reachedTerminal) {
        const syncRes = await fetch(`/api/agent/runs/${encodeURIComponent(runId)}`, { headers });
        if (syncRes.ok) {
          const payload = await syncRes.json();
          if (payload.run) {
            setActiveAgentRun(payload.run);
            applyFinalAgentReportToMessage(payload.run);
          }
        }
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        console.warn('Agent stream warning:', err?.message || err);
      }
    }
  };

  const handlePauseAgentRun = async (runId: string) => {
    setIsAgentActionBusy(true);
    try {
      const headers = await getAgentHeaders();
      const res = await fetch(`/api/agent/runs/${encodeURIComponent(runId)}/pause`, {
        method: 'POST',
        headers,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to pause run');
      setActiveAgentRun(data.run);
      setIsLoading(false);
    } catch (err: any) {
      showToast(err.message || 'Could not pause agent run', 'error');
    } finally {
      setIsAgentActionBusy(false);
    }
  };

  const handleResumeAgentRun = async (runId: string) => {
    setIsAgentActionBusy(true);
    try {
      const headers = await getAgentHeaders();
      const res = await fetch(`/api/agent/runs/${encodeURIComponent(runId)}/resume`, {
        method: 'POST',
        headers,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to resume run');
      setActiveAgentRun(data.run);
      setIsLoading(true);
      void watchAgentRunStream(runId);
    } catch (err: any) {
      showToast(err.message || 'Could not resume agent run', 'error');
    } finally {
      setIsAgentActionBusy(false);
    }
  };

  const handleCancelAgentRun = async (runId: string) => {
    setIsAgentActionBusy(true);
    try {
      const headers = await getAgentHeaders();
      const res = await fetch(`/api/agent/runs/${encodeURIComponent(runId)}/cancel`, {
        method: 'POST',
        headers,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to cancel run');
      setActiveAgentRun(data.run);
      applyFinalAgentReportToMessage(data.run);
      setIsLoading(false);
    } catch (err: any) {
      showToast(err.message || 'Could not cancel agent run', 'error');
    } finally {
      setIsAgentActionBusy(false);
    }
  };

  const handleResolveAgentApproval = async (
    runId: string,
    approvalId: string,
    approved: boolean
  ) => {
    setIsAgentActionBusy(true);
    try {
      const headers = await getAgentHeaders();
      const res = await fetch(`/api/agent/runs/${encodeURIComponent(runId)}/approve`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ approvalId, approved }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to submit approval decision');
      setActiveAgentRun(data.run);
      setIsLoading(true);
      void watchAgentRunStream(runId);
    } catch (err: any) {
      showToast(err.message || 'Authorization action failed', 'error');
    } finally {
      setIsAgentActionBusy(false);
    }
  };

  const handleStop = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    if (
      activeAgentRun &&
      activeAgentRun.status !== 'completed' &&
      activeAgentRun.status !== 'failed' &&
      activeAgentRun.status !== 'cancelled'
    ) {
      void handleCancelAgentRun(activeAgentRun.runId);
    }
    stopSpeaking();
    setIsLoading(false);
  };

  const streamAssistantForMessages = async (
    targetSessionId: string,
    conversationUpToUser: Message[],
    userPromptContent: string,
    mode: AIMode,
    aspectRatio: string,
    assistantPlaceholderId: string
  ) => {
    setIsLoading(true);

    if (mode === 'agent') {
      try {
        const headers = await getAgentHeaders();
        const response = await fetch('/api/agent/runs', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            objective: userPromptContent,
            conversationContext: conversationUpToUser.slice(-6).map((m) => ({
              role: m.role,
              content: m.content,
            })),
            preferredModel: settings.preferredModel || 'gemini-3.5-flash-lite',
          }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.run) {
          throw new Error(payload.error || `Agent start failed (${response.status})`);
        }

        const run: AgentRunState = payload.run;
        agentMsgTargetRef.current = {
          runId: run.runId,
          sessionId: targetSessionId,
          messageId: assistantPlaceholderId,
        };
        setActiveAgentRun(run);
        setSessions((prev) =>
          prev.map((s) =>
            s.id === targetSessionId
              ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === assistantPlaceholderId
                      ? {
                          ...m,
                          content: `Running autonomous execution plan (${run.plan.steps.length} steps)... Use Pause, Resume, or Cancel controls above anytime.`,
                          isStreaming: true,
                          modelUsed: 'KYRON Agent Orchestrator 3.0',
                        }
                      : m
                  ),
                }
              : s
          )
        );
        await watchAgentRunStream(run.runId);
      } catch (err: any) {
        setSessions((prev) =>
          prev.map((s) =>
            s.id === targetSessionId
              ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === assistantPlaceholderId
                      ? {
                          ...m,
                          content: `**Agent failed:** ${err.message || 'Unable to execute objective.'}`,
                          error: err.message || 'Agent failed',
                          isStreaming: false,
                        }
                      : m
                  ),
                }
              : s
          )
        );
        setIsLoading(false);
      }
      return;
    }

    if (mode === 'image' || isImageGenerationRequest(userPromptContent)) {
      setSubscription((prev) => ({
        ...prev,
        imageGenerationsUsed: prev.imageGenerationsUsed + 1,
      }));

      try {
        const cleanPrompt = extractImagePrompt(userPromptContent);
        const hdrs = await getAgentHeaders();
        const imgRes = await fetch('/api/generate-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...hdrs },
          body: JSON.stringify({ prompt: cleanPrompt, aspectRatio }),
        });

        if (!imgRes.ok) {
          const errData = await imgRes.json().catch(() => ({}));
          throw new Error(errData.error || `Image generation failed with status ${imgRes.status}`);
        }

        const imgData = await imgRes.json();

        setSessions((prev) =>
          prev.map((s) => {
            if (s.id === targetSessionId) {
              return {
                ...s,
                messages: s.messages.map((m) =>
                  m.id === assistantPlaceholderId
                    ? {
                        ...m,
                        content: `Image generated for **"${cleanPrompt}"**\n\n${imgData.description || ''}`,
                        imageOutput: {
                          imageUrl: imgData.imageUrl,
                          prompt: cleanPrompt,
                          aspectRatio: imgData.aspectRatio || aspectRatio,
                        },
                        isStreaming: false,
                      }
                    : m
                ),
              };
            }
            return s;
          })
        );
        setIsLoading(false);
        if (conversationModeRef.current === 'voice' && !isVoiceModalOpenRef.current) {
          const spokenSummary = `Image generated for ${cleanPrompt}. ${imgData.description || ''}`.trim();
          speakCompletedResponse(assistantPlaceholderId, spokenSummary, {
            voiceModeEnabled: conversationModeRef.current === 'voice',
            getAuthHeaders: getAgentHeaders,
          });
        }
        return;
      } catch (err: any) {
        setSessions((prev) =>
          prev.map((s) => {
            if (s.id === targetSessionId) {
              return {
                ...s,
                messages: s.messages.map((m) =>
                  m.id === assistantPlaceholderId
                    ? {
                        ...m,
                        content: `Image generation failed: ${err.message}`,
                        error: err.message,
                        isStreaming: false,
                      }
                    : m
                ),
              };
            }
            return s;
          })
        );
        setIsLoading(false);
        return;
      }
    }

    const requestStartTime = performance.now();
    let ttftRecorded: number | null = null;
    let accumulatedText = '';
    let accumulatedGrounding: any = null;
    let accumulatedPdfArtifact: PdfArtifact | null = null;
    let tokenCount = 0;
    let lastRenderTimestamp = 0;
    let activeModel = settings.preferredModel || 'gemini-3.5-flash-lite';

    setLiveMetrics({
      isStreaming: true,
      elapsedMs: 0,
      tokenCount: 0,
      ttftMs: null,
      liveTokensPerSec: 0,
      model: activeModel,
    });

    try {
      const controller = new AbortController();
      abortControllerRef.current = controller;

      const lastTurnIdx = conversationUpToUser.length - 1;
      const outboundMessages = conversationUpToUser.map((m, idx) => ({
        role: m.role,
        content: m.content,
        attachments: idx === lastTurnIdx ? m.attachments : undefined,
      }));

      const memoryHeaders = await getAgentHeaders();
      const subtitlesEnabledForChat = settings.subtitlesEnabled === true;
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: {
          ...memoryHeaders,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({
          messages: outboundMessages,
          mode,
          customSystemPrompt: settings.customSystemPrompt,
          temperature: settings.temperature,
          preferredModel: settings.preferredModel || 'gemini-3.5-flash-lite',
          contextTurnLimit: settings.contextTurnLimit || 8,
          aspectRatio,
          sessionId: targetSessionId,
          skipMemory: Boolean(authUser.incognitoMode),
          subtitlesEnabled: subtitlesEnabledForChat,
          captionLanguage: subtitlesEnabledForChat
            ? settings.subtitleLanguage || 'english'
            : 'none',
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        if (response.status === 413) {
          throw new Error('Attachment payload exceeds the 4.5 MB serverless upload limit. Please attach smaller files (under 3 MB).');
        }
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || `Server returned ${response.status}`);
      }

      const reader = response.body?.getReader();
      if (!reader) throw new Error('No readable stream available from server.');

      const decoder = new TextDecoder();
      let buffer = '';
      let receivedUsageFromServer = false;

      const processSseLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data: ')) return;

        const dataPayload = trimmed.slice(6);
        if (dataPayload === '[DONE]') return;

        let parsed: any = null;
        try {
          parsed = JSON.parse(dataPayload);
        } catch {
          return;
        }

        if (parsed.type === 'start') {
          if (parsed.model) activeModel = parsed.model;
          return;
        }

        if (parsed.type === 'chunk' && parsed.text) {
          if (ttftRecorded === null) {
            ttftRecorded = Math.max(1, Math.round(performance.now() - requestStartTime));
          }

          accumulatedText += parsed.text;
          tokenCount += Math.ceil(parsed.text.length / 3.5);

          const now = performance.now();
          const elapsedSec = (now - requestStartTime) / 1000;
          const liveTokensPerSec = elapsedSec > 0 ? Math.round((tokenCount / elapsedSec) * 10) / 10 : 0;

          setLiveMetrics({
            isStreaming: true,
            elapsedMs: Math.round(now - requestStartTime),
            tokenCount,
            ttftMs: ttftRecorded,
            liveTokensPerSec,
            model: activeModel,
          });

          if (lastRenderTimestamp === 0 || now - lastRenderTimestamp > 16) {
            lastRenderTimestamp = now;
            const currentTextSnapshot = accumulatedText;
            setSessions((prev) =>
              prev.map((s) => {
                if (s.id === targetSessionId) {
                  return {
                    ...s,
                    messages: s.messages.map((m) =>
                      m.id === assistantPlaceholderId
                        ? { ...m, content: currentTextSnapshot, isStreaming: true }
                        : m
                    ),
                  };
                }
                return s;
              })
            );
          }
        } else if (parsed.type === 'grounding' && parsed.groundingMetadata) {
          accumulatedGrounding = parsed.groundingMetadata;
        } else if (parsed.type === 'pdf_artifact' && parsed.pdfArtifact) {
          accumulatedPdfArtifact = parsed.pdfArtifact as PdfArtifact;
          setSessions((prev) =>
            prev.map((s) =>
              s.id === targetSessionId
                ? {
                    ...s,
                    messages: s.messages.map((m) =>
                      m.id === assistantPlaceholderId
                        ? { ...m, pdfArtifact: accumulatedPdfArtifact || undefined }
                        : m
                    ),
                  }
                : s
            )
          );
        } else if (parsed.type === 'memory_event') {
          if (Array.isArray(parsed.pendingConsent) && parsed.pendingConsent.length > 0) {
            setPendingMemoryConsent(parsed.pendingConsent[0]);
          }
        } else if (parsed.type === 'usage' && parsed.dailyUsage) {
          receivedUsageFromServer = true;
          const usage = parsed.dailyUsage as DailyUsageSummary;
          setSubscription((prev) => ({
            ...prev,
            dailyMessagesUsed: usage.used,
            dailyMessagesDate: usage.utcDate,
            dailyMessageLimit: usage.limit,
          }));
        } else if (parsed.type === 'done' && parsed.model) {
          activeModel = parsed.model;
        } else if (parsed.type === 'error') {
          throw new Error(parsed.error || 'Server stream failed');
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          processSseLine(line);
        }
      }

      buffer += decoder.decode();
      if (buffer.trim()) {
        for (const line of buffer.split('\n')) {
          processSseLine(line);
        }
      }

      if (!accumulatedText.trim()) {
        throw new Error('Empty response received from AI engine. Please try again.');
      }

      if (!receivedUsageFromServer) {
        const todayUtc = getCurrentUtcDateKeyClient();
        setSubscription((prev) => ({
          ...prev,
          dailyMessagesDate: todayUtc,
          dailyMessagesUsed:
            prev.dailyMessagesDate === todayUtc ? prev.dailyMessagesUsed + 1 : 1,
        }));
      }

      const totalRequestDurationMs = Math.max(1, Math.round(performance.now() - requestStartTime));
      const totalSec = totalRequestDurationMs / 1000;
      const finalTokensPerSec = totalSec > 0 ? Math.round((tokenCount / totalSec) * 10) / 10 : 0;

      const latency: LatencyMetrics = {
        ttftMs: ttftRecorded ?? totalRequestDurationMs,
        totalMs: totalRequestDurationMs,
        tokensPerSec: finalTokensPerSec,
      };

      const extractedArtifacts = parseArtifacts(accumulatedText);
      const extractedCitations = extractCitations(accumulatedGrounding);

      setLiveMetrics({
        isStreaming: false,
        elapsedMs: totalRequestDurationMs,
        tokenCount,
        ttftMs: latency.ttftMs,
        liveTokensPerSec: finalTokensPerSec,
        model: activeModel,
      });

      setSessions((prev) =>
        prev.map((s) => {
          if (s.id === targetSessionId) {
            const updatedMessages = s.messages.map((m) =>
              m.id === assistantPlaceholderId
                ? {
                    ...m,
                    content: accumulatedText,
                    isStreaming: false,
                    modelUsed: activeModel,
                    artifacts: extractedArtifacts.length > 0 ? extractedArtifacts : undefined,
                    citations: extractedCitations.length > 0 ? extractedCitations : undefined,
                    pdfArtifact: accumulatedPdfArtifact || m.pdfArtifact,
                    latency,
                  }
                : m
            );
            return {
              ...s,
              updatedAt: Date.now(),
              messages: updatedMessages,
              compass: deriveContextCompass(updatedMessages, mode, s.compass),
            };
          }
          return s;
        })
      );

      if (extractedArtifacts.length > 0) {
        setActiveArtifact(extractedArtifacts[0]);
      }

      if (
        conversationModeRef.current === 'voice' &&
        !isVoiceModalOpenRef.current &&
        accumulatedText.trim()
      ) {
        speakCompletedResponse(assistantPlaceholderId, accumulatedText, {
          voiceModeEnabled: conversationModeRef.current === 'voice',
          getAuthHeaders: getAgentHeaders,
        });
      }
    } catch (err: any) {
      setLiveMetrics((prev) => ({ ...prev, isStreaming: false }));
      if (err.name === 'AbortError') {
        setSessions((prev) =>
          prev.map((s) => {
            if (s.id === targetSessionId) {
              return {
                ...s,
                messages: s.messages.map((m) =>
                  m.id === assistantPlaceholderId
                    ? {
                        ...m,
                        content: accumulatedText || '*(Generation stopped by user)*',
                        isStreaming: false,
                      }
                    : m
                ),
              };
            }
            return s;
          })
        );
      } else {
        console.error('Chat generation error:', err);
        setSessions((prev) =>
          prev.map((s) => {
            if (s.id === targetSessionId) {
              return {
                ...s,
                messages: s.messages.map((m) =>
                  m.id === assistantPlaceholderId
                    ? {
                        ...m,
                        content: `**Request failed:** ${err.message || 'Unable to complete response. Please verify your connection or server key.'}`,
                        error: err.message || 'Request failed',
                        isStreaming: false,
                      }
                    : m
                ),
              };
            }
            return s;
          })
        );
      }
    } finally {
      setIsLoading(false);
      abortControllerRef.current = null;
    }
  };

  const syncSubtitlePrefsAcrossClientsAndCloud = async (next: {
    enabled: boolean;
    language: SubtitleLanguagePref;
  }) => {
    persistSubtitlePreferences({
      enabled: next.enabled,
      language: next.language,
      updatedAt: Date.now(),
    });
    setSettings((prev) => ({
      ...prev,
      subtitlesEnabled: next.enabled,
      subtitleLanguage: next.language,
    }));
    if (isAccountAuthenticated) {
      try {
        const hdrs = await getAgentHeaders();
        const prefPayload = {
          userId: authUser.id || 'current',
          preferredVoiceId: settings.voice === 'Fenrir' ? 'gemini:Fenrir' : 'gemini:Kore',
          preferredProvider: 'gemini' as const,
          language: 'en-IN',
          accent: 'Indian',
          gender: settings.voice === 'Fenrir' ? ('male' as const) : ('female' as const),
          tone: 'warm' as const,
          speed: settings.speechSpeed || 1.0,
          pitch: 1.0,
          volume: 1.0,
          autoLanguageDetect: true,
          autoPunctuation: true,
          autoPlay: settings.autoSpeak ?? true,
          subtitlesEnabled: next.enabled,
          subtitleLanguage: next.language,
          updatedAt: Date.now(),
        };
        const tasks: Promise<unknown>[] = [
          fetch('/api/voice/preferences', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', ...hdrs },
            body: JSON.stringify(prefPayload),
          }),
        ];
        if (isFirebaseSignedIn) {
          tasks.push(saveVoicePreferencesToFirestore(prefPayload));
        }
        await Promise.allSettled(tasks);
      } catch {}
    }
  };

  const handleSendMessage = async (
    content: string,
    attachments: Attachment[] = [],
    mode: AIMode = currentMode,
    aspectRatio: string = '1:1'
  ) => {
    if (isLoading) return;
    if (!content.trim() && attachments.length === 0) return;

    touchUserActivity();
    stopSpeaking();
    if (conversationModeRef.current === 'voice') {
      unlockSpeech();
    }

    let effectiveContent = content.trim();
    if (authUser.piiMasking && effectiveContent) {
      effectiveContent = effectiveContent
        .replace(/\b(?:\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g, '[REDACTED-PHONE]')
        .replace(/\b(?:\d{4}[-\s]?){3}\d{4}\b/g, '[REDACTED-CARD]');
    }

    // Explicit Subtitle Command Handling (without counting against AI chat quota or calling /api/chat)
    if (attachments.length === 0) {
      const subCmd = parseSubtitleCommand(effectiveContent);
      if (subCmd.matched) {
        const nextEnabled = Boolean(subCmd.enabled);
        const nextLang: SubtitleLanguagePref =
          subCmd.language || settings.subtitleLanguage || 'english';
        await syncSubtitlePrefsAcrossClientsAndCloud({
          enabled: nextEnabled,
          language: nextLang,
        });
        const replyText =
          subCmd.replyMessage ||
          (nextEnabled ? 'Subtitles are now ON.' : 'Subtitles are now OFF.');
        const userMessage: Message = {
          id: `msg-${Date.now()}-user`,
          role: 'user',
          content: effectiveContent,
          timestamp: Date.now(),
          mode,
        };
        const confirmId = `msg-${Date.now() + 1}-model`;
        const confirmMessage: Message = {
          id: confirmId,
          role: 'model',
          content: replyText,
          timestamp: Date.now() + 1,
          mode,
          isStreaming: false,
        };
        setSessions((prev) =>
          prev.map((s) =>
            s.id === activeSession.id
              ? {
                  ...s,
                  updatedAt: Date.now(),
                  messages: [...s.messages, userMessage, confirmMessage],
                }
              : s
          )
        );
        if (conversationModeRef.current === 'voice' && !isVoiceModalOpenRef.current) {
          speakCompletedResponse(confirmId, replyText, {
            voiceModeEnabled: true,
            getAuthHeaders: getAgentHeaders,
          });
        }
        return;
      }
    }

    const userMessage: Message = {
      id: `msg-${Date.now()}-user`,
      role: 'user',
      content: effectiveContent,
      timestamp: Date.now(),
      attachments,
      mode,
    };

    const currentMessages = activeSession.messages;
    const isFirstMessage = currentMessages.length === 0;
    const sessionTitle = isFirstMessage
      ? effectiveContent.slice(0, 36).trim() || 'Multimodal Request'
      : activeSession.title;

    const assistantPlaceholderId = `msg-${Date.now()}-model`;
    const assistantMessage: Message = {
      id: assistantPlaceholderId,
      role: 'model',
      content: '',
      timestamp: Date.now(),
      mode,
      isStreaming: true,
    };

    const nextMessages = [...currentMessages, userMessage];

    setSessions((prev) =>
      prev.map((s) =>
        s.id === activeSession.id
          ? {
              ...s,
              title: sessionTitle,
              mode,
              updatedAt: Date.now(),
              messages: [...nextMessages, assistantMessage],
            }
          : s
      )
    );

    await streamAssistantForMessages(
      activeSession.id,
      nextMessages,
      effectiveContent,
      mode,
      aspectRatio,
      assistantPlaceholderId
    );
  };

  const handleEditMessage = async (messageId: string, newContent: string) => {
    if (isLoading) return;
    const idx = activeSession.messages.findIndex((m) => m.id === messageId && m.role === 'user');
    if (idx === -1) return;

    const editedUserMsg: Message = {
      ...activeSession.messages[idx],
      content: newContent.trim(),
      timestamp: Date.now(),
    };
    const truncatedHistory = [...activeSession.messages.slice(0, idx), editedUserMsg];
    const mode = editedUserMsg.mode || currentMode;
    const assistantPlaceholderId = `msg-${Date.now()}-model`;
    const assistantPlaceholder: Message = {
      id: assistantPlaceholderId,
      role: 'model',
      content: '',
      timestamp: Date.now(),
      mode,
      isStreaming: true,
    };

    setSessions((prev) =>
      prev.map((s) =>
        s.id === activeSession.id
          ? {
              ...s,
              updatedAt: Date.now(),
              messages: [...truncatedHistory, assistantPlaceholder],
            }
          : s
      )
    );

    await streamAssistantForMessages(
      activeSession.id,
      truncatedHistory,
      editedUserMsg.content,
      mode,
      '1:1',
      assistantPlaceholderId
    );
  };

  const handleUpdateCompass = (nextCompass: ContextCompassState) => {
    setSessions((prev) =>
      prev.map((s) => (s.id === activeSession.id ? { ...s, compass: nextCompass } : s))
    );
  };

  const handleClearCompass = () => {
    setSessions((prev) =>
      prev.map((s) =>
        s.id === activeSession.id
          ? { ...s, compass: createDefaultCompassState(s.mode || currentMode) }
          : s
      )
    );
  };

  const handleAddVoiceTurn = (
    userContent: string,
    assistantContent: string,
    captionMeta?: {
      text: string;
      language: 'english' | 'hindi' | 'hinglish';
      promptLanguage?: 'english' | 'hinglish' | 'hindi';
    },
    dailyUsage?: DailyUsageSummary
  ) => {
    if (!userContent.trim()) return;
    const userMsg: Message = {
      id: `msg-${Date.now()}-user`,
      role: 'user',
      content: userContent.trim(),
      timestamp: Date.now(),
      mode: currentMode,
    };
    const assistantMsg: Message = {
      id: `msg-${Date.now() + 1}-model`,
      role: 'model',
      content: assistantContent.trim(),
      timestamp: Date.now() + 1,
      mode: currentMode,
      isStreaming: false,
      caption: settings.subtitlesEnabled === true ? captionMeta : undefined,
    };
    if (dailyUsage) {
      setSubscription((prev) => ({
        ...prev,
        dailyMessagesUsed: dailyUsage.used,
        dailyMessagesDate: dailyUsage.utcDate,
        dailyMessageLimit: dailyUsage.limit,
      }));
    }
    setSessions((prev) =>
      prev.map((s) => {
        if (s.id === activeSession.id) {
          const isFirstMessage = s.messages.length === 0;
          const sessionTitle = isFirstMessage ? userContent.slice(0, 36).trim() : s.title;
          const updatedMessages = [...s.messages, userMsg, assistantMsg];
          return {
            ...s,
            title: sessionTitle,
            updatedAt: Date.now(),
            messages: updatedMessages,
            compass: deriveContextCompass(updatedMessages, currentMode, s.compass),
          };
        }
        return s;
      })
    );
  };

  const handleClearAllChats = () => {
    touchUserActivity();
    lastSyncedSessionSnapRef.current.clear();
    try {
      localStorage.removeItem(getScopedSessionsStorageKey(authUserRef.current));
    } catch {}
    if (isAccountAuthenticatedRef.current) {
      void getAuthHeaders()
        .then((hdrs) => {
          if (!hdrs.Authorization) return;
          return fetch('/api/chats', {
            method: 'DELETE',
            headers: hdrs,
            credentials: 'same-origin',
          });
        })
        .catch(() => {});
    }
    const fresh = createInitialSession();
    setSessions([fresh]);
    setActiveSessionId(fresh.id);
  };

  const handleExportData = () => {
    const dataStr = JSON.stringify({ sessions, settings, exportedAt: new Date().toISOString() }, null, 2);
    const blob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ultimate-ai-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const handleImportData = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const parsed = JSON.parse(event.target?.result as string);
        if (parsed.sessions && Array.isArray(parsed.sessions)) {
          setSessions(parsed.sessions);
          if (parsed.sessions.length > 0) {
            setActiveSessionId(parsed.sessions[0].id);
          }
        }
        if (parsed.settings) {
          setSettings((prev) => ({ ...prev, ...parsed.settings }));
        }
        showToast('Backup data imported successfully.', 'success');
      } catch {
        showToast('Invalid JSON backup file format.', 'error');
      }
    };
    reader.readAsText(file);
  };

  // Cross-studio handoffs
  const handleSendImageToVideoStudio = (imageUrl: string, promptText: string) => {
    setVideoStudioInitialImage({ url: imageUrl, prompt: promptText });
    setWorkspaceTab('video-studio');
  };

  const handleSendVideoToEditor = (videoUrl: string, title: string) => {
    setVideoEditorInitialUrl(videoUrl);
    setVideoEditorInitialTitle(title);
    setWorkspaceTab('video-editor');
  };

  const handleSyncAdminUnlocks = (payload: {
    unlockedPlans?: PlanTier[];
    unlockedFeatures?: string[];
    subscription?: any;
    credits?: any;
  }) => {
    setEntitlements((prev) => ({
      unlockedPlans: Array.isArray(payload.unlockedPlans) ? payload.unlockedPlans : prev.unlockedPlans,
      unlockedFeatures: Array.isArray(payload.unlockedFeatures)
        ? payload.unlockedFeatures
        : prev.unlockedFeatures,
    }));
    if (payload.subscription?.plan) {
      setSubscription((prev) => ({
        ...prev,
        plan: payload.subscription.plan,
        status: payload.subscription.status || 'active',
      }));
    }
    if (payload.credits) {
      setCredits(payload.credits);
    }
  };

  const handleUnlockKey = async (key: string) => {
    if (!isOwnerAdmin) return;
    setUnlockingKey(key);
    try {
      const headers = await getAgentHeaders();
      const res = await fetch('/api/admin/unlock-feature', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ key }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to unlock feature.');
      }
      handleSyncAdminUnlocks(data);
      showToast(`Unlocked ${key.replace(/^(plan|feature):/, '').replace(/_/g, ' ')} for free.`, 'success');
    } catch (err: any) {
      showToast(err?.message || 'Unable to unlock right now.', 'error');
    } finally {
      setUnlockingKey(null);
    }
  };

  const handleActivateAdminPlan = async (
    plan: PlanTier,
    interval: BillingInterval = subscription.interval
  ) => {
    if (!isOwnerAdmin) return;
    setUnlockingKey(`plan:${plan}`);
    try {
      const headers = await getAgentHeaders();
      const res = await fetch('/api/admin/activate-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        credentials: 'same-origin',
        body: JSON.stringify({ plan, interval, confirm: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to update Admin active plan.');
      }
      handleSyncAdminUnlocks(data);
      if (data.dailyUsage) {
        setSubscription((prev) => ({
          ...prev,
          plan: data.subscription?.plan || plan,
          interval: data.subscription?.interval || interval,
          status: 'active',
          isOwnerUnlimited: false,
          dailyMessagesUsed: data.dailyUsage.used,
          dailyMessagesDate: data.dailyUsage.utcDate,
          dailyMessageLimit: data.dailyUsage.limit,
        }));
      }
      showToast(
        plan === 'free'
          ? 'Paid plan deactivated. Admin returned to Free (all paid plans locked).'
          : `${plan.toUpperCase()} plan activated cleanly. Only ${plan.toUpperCase()} features are unlocked.`,
        'success'
      );
    } catch (err: any) {
      showToast(err?.message || 'Unable to activate Admin plan right now.', 'error');
    } finally {
      setUnlockingKey(null);
    }
  };

  const checkFeatureUnlocked = (featureId: PremiumFeatureId) =>
    isFeatureUnlockedForCaller({
      featureId,
      isAdmin: isOwnerAdmin,
      currentPlan: subscription.plan,
      unlockedFeatures: entitlements.unlockedFeatures,
    });

  // Auth Initialization Guard: Prevent AuthGate flashing while restoring session
  if (isAuthInitializing) {
    return (
      <div className="h-[100dvh] w-full flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 gap-4">
        <KyronLogo size={44} variant="compact" animated={true} />
        <p className="text-xs font-medium tracking-wide text-slate-500 dark:text-slate-400">
          Restoring your KYRON workspace...
        </p>
      </div>
    );
  }

  // User Authentication Gate: Email OTP, Google Sign-In, Guest access, or first-time profile step
  if (!authUser.isAuthenticated || (needsDisplayNameSetup && !isAuthModalOpen)) {
    const toggleAuthTheme = () => {
      const prefersDark =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-color-scheme: dark)').matches;
      const currentlyDark =
        settings.theme === 'dark' ||
        settings.theme === 'midnight' ||
        (settings.theme === 'system' && prefersDark);
      setSettings((prev) => ({
        ...prev,
        theme: currentlyDark ? 'light' : 'dark',
      }));
    };

    return (
      <AuthGate
        onGoogleLogin={authGoogleLogin}
        onSendEmailOtp={authSendEmailOtp}
        onVerifyEmailOtp={authVerifyEmailOtp}
        onGuestAccess={authGuestLogin}
        needsDisplayNameSetup={needsDisplayNameSetup}
        onSaveDisplayName={saveDisplayName}
        onSkipDisplayName={dismissDisplayNameSetup}
        theme={settings.theme}
        onToggleTheme={toggleAuthTheme}
      />
    );
  }

  const currentStudio = STUDIO_MODULES.find((m) => m.id === workspaceTab) || STUDIO_MODULES[0];
  const CurrentStudioIcon = currentStudio.icon;

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-sans transition-colors">
      {/* Inline Status Toast */}
      {toastBanner && (
        <div
          className={`fixed top-16 right-4 z-50 flex items-center gap-2 px-3.5 py-2.5 rounded-xl border text-xs font-medium shadow-lg ${
            toastBanner.type === 'error'
              ? 'bg-rose-50 dark:bg-rose-950/90 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
              : 'bg-emerald-50 dark:bg-emerald-950/90 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
          }`}
        >
          <span>{toastBanner.text}</span>
          <button
            type="button"
            onClick={() => setToastBanner(null)}
            aria-label="Dismiss notification"
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Sidebar Navigation */}
      <Sidebar
        sessions={sessions}
        activeSessionId={activeSessionId}
        onSelectSession={handleSelectSession}
        onNewChat={handleNewChat}
        onDeleteSession={handleDeleteSession}
        onRenameSession={handleRenameSession}
        onTogglePin={handleTogglePin}
        currentMode={currentMode}
        onModeSelect={(m) => {
          setCurrentMode(m);
          setSessions((prev) =>
            prev.map((s) => (s.id === activeSession.id && s.messages.length === 0 ? { ...s, mode: m } : s))
          );
        }}
        onOpenSettings={() => setIsSettingsOpen(true)}
        isOpen={isSidebarOpen}
        onToggleOpen={() => setIsSidebarOpen((prev) => !prev)}
        activeWorkspaceTab={workspaceTab}
        onSelectWorkspaceTab={(tab) => setWorkspaceTab(tab)}
        userPlan={subscription.plan}
        isAdmin={isOwnerAdmin}
        unlockedPlans={entitlements.unlockedPlans}
        unlockedFeatures={entitlements.unlockedFeatures}
        onUnlockFeature={(key) => handleUnlockKey(key)}
        onOpenSubscription={() => setIsSubscriptionOpen(true)}
        onOpenAdmin={isOwnerAdmin ? () => setIsAdminOpen(true) : undefined}
        dailyQuotaUsed={subscription.dailyMessagesUsed}
        dailyQuotaLimit={
          typeof subscription.dailyMessageLimit === 'number'
            ? subscription.dailyMessageLimit
            : subscription.plan === 'basic'
            ? 300
            : subscription.plan === 'pro'
            ? adminConfig.proDailyMessages || 1000
            : subscription.plan === 'premium' || subscription.plan === 'ultra'
            ? 5000
            : subscription.plan === 'ultra-max' || subscription.plan === 'enterprise'
            ? -1
            : adminConfig.freeDailyMessages || 50
        }
      />

      {/* Main Workspace Frame */}
      <div className="flex-1 flex flex-col h-full min-w-0 overflow-hidden relative">
        {/* Top Master Workspace Switcher Bar */}
        <header className="h-13 border-b border-slate-200 dark:border-slate-800/80 bg-white/95 dark:bg-slate-950/95 backdrop-blur px-2.5 sm:px-4 flex items-center justify-between gap-2 shrink-0 z-30">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            {!isSidebarOpen && (
              <button
                type="button"
                onClick={() => setIsSidebarOpen(true)}
                aria-label="Open sidebar"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center p-2 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white shrink-0 cursor-pointer"
              >
                <Menu className="w-4 h-4" />
              </button>
            )}

            {/* KYRON AI Brand Mark */}
            <div className="flex items-center gap-2 shrink-0">
              <KyronLogo size={30} variant="compact" animated={false} />
            </div>

            {/* Unified Studio Hub Dropdown Button */}
            <div className="relative min-w-0">
              <button
                type="button"
                onClick={() => setIsStudioDropdownOpen((prev) => !prev)}
                className="min-h-[38px] flex items-center gap-1.5 sm:gap-2 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 hover:border-violet-500/50 text-xs font-semibold text-slate-800 dark:text-slate-200 transition-all shadow-sm min-w-0 cursor-pointer"
                title="Integrated Studio Hub — Click to switch workspace"
              >
                <CurrentStudioIcon className="w-3.5 h-3.5 text-violet-600 dark:text-cyan-400 shrink-0" />
                <span className="font-medium truncate max-w-[104px] sm:max-w-none">{currentStudio.name}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${
                    isStudioDropdownOpen ? 'rotate-180 text-violet-500' : ''
                  }`}
                />
              </button>

              {isStudioDropdownOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setIsStudioDropdownOpen(false)}
                  />
                  <div className="absolute left-0 mt-2 w-[calc(100vw-1.5rem)] max-w-80 rounded-2xl bg-white dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700/80 shadow-2xl backdrop-blur-xl p-2 z-50">
                    <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 text-[10px] uppercase font-mono tracking-wider text-slate-500 dark:text-slate-400 flex items-center justify-between">
                      <span>Unified Studio Suite</span>
                      <span className="text-violet-600 dark:text-cyan-400 font-bold">7 Engines</span>
                    </div>
                    <div className="space-y-1 mt-1 max-h-96 overflow-y-auto">
                      {STUDIO_MODULES.map((item) => {
                        const Icon = item.icon;
                        const isSelected = workspaceTab === item.id;
                        const studioFeatureMap: Partial<Record<WorkspaceTab, PremiumFeatureId>> = {
                          'image-studio': 'image_studio',
                          'video-studio': 'video_studio',
                          'video-editor': 'video_editor',
                          multiverse: 'multiverse',
                          'scientific-engine': 'scientific_engine',
                        };
                        const mappedFeature = studioFeatureMap[item.id];
                        const isLocked = mappedFeature ? !checkFeatureUnlocked(mappedFeature) : false;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              setWorkspaceTab(item.id);
                              setIsStudioDropdownOpen(false);
                            }}
                            className={`w-full flex items-start gap-3 p-2.5 rounded-xl text-left transition-all cursor-pointer ${
                              isSelected
                                ? 'bg-violet-500/15 border border-violet-500/40 text-slate-900 dark:text-white'
                                : 'hover:bg-slate-100 dark:hover:bg-slate-800/80 text-slate-700 dark:text-slate-300 border border-transparent'
                            }`}
                          >
                            <div className={`p-2 rounded-lg border shrink-0 ${item.color}`}>
                              <Icon className="w-4 h-4" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-semibold flex items-center gap-1.5">
                                  <span>{item.name}</span>
                                  {isLocked && <Lock className="w-3 h-3 text-amber-500 shrink-0" />}
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                                    {item.badge}
                                  </span>
                                  {isSelected && <Check className="w-3.5 h-3.5 text-violet-500" />}
                                </div>
                              </div>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                                {item.desc}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Right Header Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {authUser.incognitoMode && (
              <span className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-violet-500/15 text-violet-700 dark:text-violet-300 border border-violet-500/30 text-[10px] font-mono font-bold">
                <span>INCOGNITO</span>
              </span>
            )}

            <button
              type="button"
              onClick={() => setIsAuthModalOpen(true)}
              className="min-h-[38px] flex items-center gap-2 pl-1.5 pr-2 sm:pr-2.5 py-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 text-xs text-slate-800 dark:text-slate-200 transition-all cursor-pointer"
              title="Account & Security"
            >
              <div className="w-6 h-6 rounded-lg bg-gradient-to-tr from-violet-600 to-cyan-500 flex items-center justify-center text-white text-[11px] font-bold">
                {authUser.name ? authUser.name.charAt(0).toUpperCase() : 'K'}
              </div>
              <div className="hidden md:flex flex-col text-left">
                <span className="text-[11px] font-bold leading-tight">
                  {authUser.name.split(' ')[0]}
                </span>
                <span className="text-[9px] text-slate-500 dark:text-slate-400 leading-tight">
                  {authUser.isAuthenticated ? 'Signed In' : 'Sign In'}
                </span>
              </div>
            </button>

            {isOwnerAdmin && (
              <button
                type="button"
                onClick={() => setIsAdminOpen(true)}
                className="flex items-center gap-1.5 min-h-[38px] px-2 sm:px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-medium transition-colors cursor-pointer"
                title="Owner Admin & Quota Controls"
                aria-label="Open Owner Admin Dashboard"
              >
                <ShieldAlert className="w-3.5 h-3.5 text-rose-500" />
                <span className="hidden sm:inline">Admin</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsSettingsOpen(true)}
              className="min-w-[40px] min-h-[40px] flex items-center justify-center p-2 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-xl hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors cursor-pointer"
              title="Preferences"
              aria-label="Open Settings"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Sensitive Personal Memory Explicit Permission Banner */}
        {pendingMemoryConsent && (
          <div className="px-4 py-2.5 bg-amber-500/10 border-b border-amber-500/30 flex flex-wrap items-center justify-between gap-3 text-xs shrink-0 z-20">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <Brain className="w-4 h-4 text-amber-500 shrink-0" />
              <span className="truncate">
                <strong>Permission to remember ({pendingMemoryConsent.sensitiveLabel}):</strong>{' '}
                {pendingMemoryConsent.content}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={memoryConsentBusy}
                onClick={async () => {
                  setMemoryConsentBusy(true);
                  try {
                    const hdrs = await getAgentHeaders();
                    await fetch('/api/memory', {
                      method: 'POST',
                      headers: { ...hdrs, 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        candidateId: pendingMemoryConsent.candidateId,
                        content: pendingMemoryConsent.content,
                        confirmSensitive: true,
                      }),
                    });
                    setPendingMemoryConsent(null);
                  } finally {
                    setMemoryConsentBusy(false);
                  }
                }}
                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
              >
                Save Memory
              </button>
              <button
                type="button"
                onClick={() => setWorkspaceTab('memory-center')}
                className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200/50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Review
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = pendingMemoryConsent.candidateId;
                  setPendingMemoryConsent(null);
                  try {
                    const hdrs = await getAgentHeaders();
                    await fetch(`/api/memory/pending/${encodeURIComponent(id)}/dismiss`, {
                      method: 'POST',
                      headers: hdrs,
                    });
                  } catch {}
                }}
                className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                title="Dismiss"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Dynamic Workspace Views */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
          {workspaceTab === 'chat' && (
            <main className="flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden relative">
              <ChatArea
                session={activeSession}
                isLoading={isLoading}
                onSendMessage={handleSendMessage}
                onEditMessage={handleEditMessage}
                onOpenArtifact={(art) => {
                  setActiveArtifact(art);
                  setIsArtifactPanelOpen(true);
                }}
                isArtifactPanelOpen={isArtifactPanelOpen}
                onToggleArtifactPanel={() => setIsArtifactPanelOpen((prev) => !prev)}
                onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)}
                voiceName={settings.voice}
                isPerfMonitorOpen={isPerfMonitorOpen}
                onTogglePerfMonitor={() => setIsPerfMonitorOpen((prev) => !prev)}
                lastMetrics={lastAssistantMessage?.latency}
                liveMetrics={liveMetrics}
                currentMode={currentMode}
                onModeChange={(m) => {
                  setCurrentMode(m);
                  setSessions((prev) =>
                    prev.map((s) => (s.id === activeSession.id && s.messages.length === 0 ? { ...s, mode: m } : s))
                  );
                }}
                sessionStats={sessionStats}
                onOpenSubscription={() => setIsSubscriptionOpen(true)}
                onOpenVoiceModal={() => {
                  unlockSpeech();
                  setIsVoiceModalOpen(true);
                }}
                conversationMode={conversationMode}
                onToggleConversationMode={(m) => {
                  if (m === 'voice') {
                    unlockSpeech();
                  } else {
                    stopSpeaking();
                  }
                  setConversationMode(m);
                }}
                onUpdateCompass={handleUpdateCompass}
                onClearCompass={handleClearCompass}
                activeAgentRun={activeAgentRun}
                isAgentActionBusy={isAgentActionBusy}
                onPauseAgent={handlePauseAgentRun}
                onResumeAgent={handleResumeAgentRun}
                onCancelAgent={handleCancelAgentRun}
                onResolveAgentApproval={handleResolveAgentApproval}
                onDismissAgentPanel={() => setActiveAgentRun(null)}
                getAgentHeaders={getAgentHeaders}
                isFirebaseSignedIn={isFirebaseSignedIn}
                subtitlesEnabled={settings.subtitlesEnabled === true}
              />

              <ChatInput
                onSendMessage={handleSendMessage}
                isLoading={isLoading}
                onStop={handleStop}
                currentMode={currentMode}
                onModeChange={(m) => {
                  setCurrentMode(m);
                  setSessions((prev) =>
                    prev.map((s) => (s.id === activeSession.id && s.messages.length === 0 ? { ...s, mode: m } : s))
                  );
                }}
                onOpenVoiceModal={() => setIsVoiceModalOpen(true)}
                activeWorkspaceTab={workspaceTab}
                onSelectWorkspaceTab={(tab) => setWorkspaceTab(tab)}
                onOpenSubscription={() => setIsSubscriptionOpen(true)}
                isAdmin={isOwnerAdmin}
                unlockedFeatures={entitlements.unlockedFeatures}
                userPlan={subscription.plan}
                onUnlockFeature={(key) => handleUnlockKey(key)}
                unlockingKey={unlockingKey}
                onTypingActivityChange={(typing) => {
                  isTypingActiveRef.current = typing;
                  if (typing) touchUserActivity();
                }}
              />
            </main>
          )}

          {workspaceTab === 'image-studio' && (
            <ImageStudio
              userPlan={subscription.plan}
              onUpgradePrompt={() => setIsSubscriptionOpen(true)}
              onSendToVideoStudio={handleSendImageToVideoStudio}
              watermarkConfig={adminConfig.watermarkConfig}
              isAdmin={isOwnerAdmin}
              isUnlocked={checkFeatureUnlocked('image_studio')}
              isUnlocking={unlockingKey === 'feature:image_studio'}
              onUnlockFeature={() => handleUnlockKey('feature:image_studio')}
              is4kUnlocked={checkFeatureUnlocked('image_4k')}
              isUnlocking4k={unlockingKey === 'feature:image_4k'}
              onUnlock4k={() => handleUnlockKey('feature:image_4k')}
              getAuthHeaders={getAgentHeaders}
            />
          )}

          {workspaceTab === 'video-studio' && (
            <VideoStudio
              initialImage={videoStudioInitialImage}
              userPlan={subscription.plan}
              onSendToVideoEditor={handleSendVideoToEditor}
              watermarkConfig={adminConfig.watermarkConfig}
              isAdmin={isOwnerAdmin}
              isUnlocked={checkFeatureUnlocked('video_studio')}
              isUnlocking={unlockingKey === 'feature:video_studio'}
              onUnlockFeature={() => handleUnlockKey('feature:video_studio')}
              onUpgradePrompt={() => setIsSubscriptionOpen(true)}
              getAuthHeaders={getAgentHeaders}
            />
          )}

          {workspaceTab === 'video-editor' && (
            <VideoEditor
              initialVideoUrl={videoEditorInitialUrl}
              initialTitle={videoEditorInitialTitle}
              userPlan={subscription.plan}
              isAdmin={isOwnerAdmin}
              isUnlocked={checkFeatureUnlocked('video_editor')}
              isUnlocking={unlockingKey === 'feature:video_editor'}
              onUnlockFeature={() => handleUnlockKey('feature:video_editor')}
              onUpgradePrompt={() => setIsSubscriptionOpen(true)}
              getAuthHeaders={getAgentHeaders}
            />
          )}

          {workspaceTab === 'multiverse' && (
            <Multiverse
              onSendToVideoStudio={handleSendImageToVideoStudio}
              onSendToImageStudio={() => setWorkspaceTab('image-studio')}
              isAdmin={isOwnerAdmin}
              isUnlocked={checkFeatureUnlocked('multiverse')}
              isUnlocking={unlockingKey === 'feature:multiverse'}
              onUnlockFeature={() => handleUnlockKey('feature:multiverse')}
              onUpgradePrompt={() => setIsSubscriptionOpen(true)}
              getAuthHeaders={getAgentHeaders}
            />
          )}

          {workspaceTab === 'scientific-engine' && (
            <ScientificEngine
              isAdmin={isOwnerAdmin}
              isUnlocked={checkFeatureUnlocked('scientific_engine')}
              isUnlocking={unlockingKey === 'feature:scientific_engine'}
              onUnlockFeature={() => handleUnlockKey('feature:scientific_engine')}
              onUpgradePrompt={() => setIsSubscriptionOpen(true)}
            />
          )}

          {workspaceTab === 'memory-center' && (
            <MemoryCenter
              getAgentHeaders={getAgentHeaders}
              isFirebaseSignedIn={isFirebaseSignedIn}
            />
          )}

          {workspaceTab === 'privacy-center' && (
            <PrivacyCenter
              user={authUser}
              onOpenAuthModal={() => setIsAuthModalOpen(true)}
              onUpdatePrivacySettings={authUpdatePrivacy}
              onLogout={authLogout}
              activeSessions={authSessions}
              onRevokeOtherSessions={authRevokeSessions}
            />
          )}
        </div>
      </div>

      {/* Artifact Studio Split Panel */}
      {isArtifactPanelOpen && (
        <ArtifactPanel
          artifact={activeArtifact}
          onClose={() => setIsArtifactPanelOpen(false)}
        />
      )}

      {/* System Settings & Customization Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={settings}
        onSaveSettings={(newSettings) => {
          setSettings(newSettings);
          void syncSubtitlePrefsAcrossClientsAndCloud({
            enabled: newSettings.subtitlesEnabled === true,
            language: newSettings.subtitleLanguage || 'english',
          });
        }}
        onClearAllChats={handleClearAllChats}
        onExportData={handleExportData}
        onImportData={handleImportData}
        onOpenMemoryCenter={() => {
          setIsSettingsOpen(false);
          setWorkspaceTab('memory-center');
        }}
        onOpenPrivacyCenter={() => {
          setIsSettingsOpen(false);
          setWorkspaceTab('privacy-center');
        }}
        onOpenSubscription={() => {
          setIsSettingsOpen(false);
          setIsSubscriptionOpen(true);
        }}
        user={authUser}
        isFirebaseSignedIn={isFirebaseSignedIn}
        isAdmin={isOwnerAdmin}
        subscription={subscription}
        credits={credits}
        activeSessionsCount={authSessions.length}
        onUpdateProfile={async (name) => {
          authUpdateProfile({ name });
          if (name && isAccountAuthenticated) {
            await saveDisplayName(name).catch(() => {});
          }
          if (name && isFirebaseSignedIn) {
            await updateFirebaseUserDisplayName(name).catch(() => {});
          }
        }}
        onUpdatePrivacy={authUpdatePrivacy}
        onLogout={authLogout}
        onOpenAuthModal={() => setIsAuthModalOpen(true)}
      />

      {/* Real-Time AI Voice Chat Modal */}
      <VoiceChatModal
        isOpen={isVoiceModalOpen}
        onClose={() => {
          stopSpeaking();
          setIsVoiceModalOpen(false);
        }}
        onSwitchToChatMode={() => {
          stopSpeaking();
          setConversationMode('chat');
          setIsVoiceModalOpen(false);
        }}
        onSendMessage={handleSendMessage}
        onAddVoiceTurn={handleAddVoiceTurn}
        sessionMessages={activeSession.messages}
        currentMode={currentMode}
        activeSessionTitle={activeSession.title}
        defaultVoice={settings.voice}
        getAuthHeaders={getAuthHeaders}
        creditBalance={credits.balance}
        onCreditsUpdated={(nextBal) => setCredits((prev) => ({ ...prev, balance: nextBal }))}
        isFirebaseSignedIn={isFirebaseSignedIn}
        subtitlesEnabled={settings.subtitlesEnabled === true}
        subtitleLanguage={settings.subtitleLanguage || 'english'}
        onUpdateSubtitlePrefs={(next) => {
          void syncSubtitlePrefsAcrossClientsAndCloud(next);
        }}
        onDailyUsageUpdated={(usage) => {
          setSubscription((prev) => ({
            ...prev,
            dailyMessagesUsed: usage.used,
            dailyMessagesDate: usage.utcDate,
            dailyMessageLimit: usage.limit,
          }));
        }}
      />

      {/* Premium Subscription & Billing Modal */}
      <SubscriptionModal
        isOpen={isSubscriptionOpen}
        onClose={() => setIsSubscriptionOpen(false)}
        subscription={subscription}
        credits={credits}
        onUpdateSubscription={(newPlan, interval, status) => {
          setSubscription((prev) => ({
            ...prev,
            plan: newPlan,
            interval,
            status: status || 'active',
          }));
        }}
        onCreditsUpdated={(wallet) => setCredits(wallet)}
        getAuthHeaders={getAuthHeaders}
        isFirebaseSignedIn={isFirebaseSignedIn}
        isSignedIn={isAccountAuthenticated}
        authMethod={authUser.authMethod}
        isAdmin={isOwnerAdmin}
        unlockedPlans={entitlements.unlockedPlans}
        onUnlockPlan={(planId) => handleActivateAdminPlan(planId, subscription.interval)}
        onActivateAdminPlan={handleActivateAdminPlan}
        isUnlockingKey={unlockingKey}
        onOpenAuthModal={() => setIsAuthModalOpen(true)}
        userEmail={authUser.email}
        userName={authUser.name}
      />

      {/* Owner-Only Admin Dashboard Console Modal */}
      {isOwnerAdmin && isAdminOpen && (
        <AdminDashboard
          isOpen={isAdminOpen}
          onClose={() => setIsAdminOpen(false)}
          config={adminConfig}
          onSaveConfig={(newConfig) => setAdminConfig(newConfig)}
          getAuthHeaders={getAuthHeaders}
          isFirebaseSignedIn={isFirebaseSignedIn}
          isAdmin={isOwnerAdmin}
          onOpenAuthModal={() => setIsAuthModalOpen(true)}
          dailyQuotaLimit={subscription.dailyMessageLimit}
          onUnlocksUpdated={handleSyncAdminUnlocks}
          activePlan={subscription.plan}
          onActivateAdminPlan={handleActivateAdminPlan}
        />
      )}

      {/* User Authentication & Security Credentials Modal */}
      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        user={authUser}
        onGoogleLogin={authGoogleLogin}
        onSendEmailOtp={authSendEmailOtp}
        onVerifyEmailOtp={authVerifyEmailOtp}
        needsDisplayNameSetup={needsDisplayNameSetup}
        onSaveDisplayName={saveDisplayName}
        onSkipDisplayName={dismissDisplayNameSetup}
        onLogout={authLogout}
        onUpdatePrivacySettings={authUpdatePrivacy}
        isFirebaseSignedIn={isFirebaseSignedIn}
        ownerVerificationRequired={ownerVerificationRequired}
        onResendVerificationEmail={authResendVerificationEmail}
      />

      {/* Owner-Only Telemetry HUD */}
      {isOwnerAdmin && (
        <PerformanceMonitor
          isOpen={isPerfMonitorOpen}
          onClose={() => setIsPerfMonitorOpen(false)}
          lastMetrics={lastAssistantMessage?.latency || lastAssistantMessage?.metrics}
          lastModelUsed={lastAssistantMessage?.modelUsed}
          liveMetrics={liveMetrics}
          currentMode={currentMode}
          onModeChange={(m) => {
            setCurrentMode(m);
            setSessions((prev) =>
              prev.map((s) => (s.id === activeSession.id && s.messages.length === 0 ? { ...s, mode: m } : s))
            );
          }}
          sessionStats={sessionStats}
        />
      )}
    </div>
  );
}
