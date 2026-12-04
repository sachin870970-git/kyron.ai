import React, { useState } from 'react';
import {
  Plus,
  MessageSquare,
  Search,
  Pin,
  Trash2,
  Settings,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  Crown,
  ShieldAlert,
  Image as ImageIcon,
  Film,
  Scissors,
  Orbit,
  Calculator,
  Lock,
  Cpu,
  Globe,
  Code,
  Palette,
  BookOpen,
  Edit2,
  Zap,
  Layers,
  Activity,
  Sparkles,
  Bot,
  Brain,
} from 'lucide-react';
import { KyronLogo } from './KyronLogo';
import { AIMode, ChatSession, PlanTier, WorkspaceTab } from '../types';
import { filterChatSessions } from '../utils/ai-helpers';
import {
  featureLockKey,
  isFeatureUnlockedForCaller,
  type PremiumFeatureId,
} from '../utils/feature-locks';

interface SidebarProps {
  sessions: ChatSession[];
  activeSessionId: string;
  onSelectSession: (id: string) => void;
  onNewChat: (mode?: AIMode) => void;
  onDeleteSession: (id: string) => void;
  onRenameSession: (id: string, newTitle: string) => void;
  onTogglePin: (id: string) => void;
  currentMode: AIMode;
  onModeSelect: (mode: AIMode) => void;
  onOpenSettings: () => void;
  isOpen: boolean;
  onToggleOpen: () => void;
  activeWorkspaceTab?: WorkspaceTab;
  onSelectWorkspaceTab?: (tab: WorkspaceTab) => void;
  userPlan?: PlanTier;
  isAdmin?: boolean;
  unlockedPlans?: PlanTier[];
  unlockedFeatures?: string[];
  onUnlockFeature?: (key: string) => Promise<void> | void;
  onOpenSubscription?: () => void;
  onOpenAdmin?: () => void;
  dailyQuotaUsed?: number;
  dailyQuotaLimit?: number;
}

const AI_STUDIO_TOOLS: {
  id: WorkspaceTab;
  label: string;
  description: string;
  icon: React.ReactNode;
}[] = [
  {
    id: 'image-studio',
    label: 'Image Studio',
    description: 'Diffusion, Styles & Editing',
    icon: <ImageIcon className="w-4 h-4 text-rose-500" />,
  },
  {
    id: 'video-studio',
    label: 'Video Studio',
    description: 'Storyboards & Camera Vectors',
    icon: <Film className="w-4 h-4 text-violet-500" />,
  },
  {
    id: 'video-editor',
    label: 'Video Editor',
    description: 'Timeline, Trim & Subtitles',
    icon: <Scissors className="w-4 h-4 text-fuchsia-500" />,
  },
  {
    id: 'multiverse',
    label: 'Multiverse Lab',
    description: 'Parallel Model Council',
    icon: <Orbit className="w-4 h-4 text-cyan-500" />,
  },
  {
    id: 'scientific-engine',
    label: 'Scientific Engine',
    description: 'Math Proofs & Physics',
    icon: <Calculator className="w-4 h-4 text-emerald-500" />,
  },
  {
    id: 'memory-center',
    label: 'Memory Center',
    description: 'Persistent Context & Preferences',
    icon: <Brain className="w-4 h-4 text-indigo-500" />,
  },
  {
    id: 'privacy-center',
    label: 'Privacy Vault',
    description: 'Local-First Session Controls',
    icon: <Lock className="w-4 h-4 text-amber-500" />,
  },
];

const COGNITIVE_MODES: { id: AIMode; label: string; icon: React.ReactNode }[] = [
  { id: 'immediate', label: 'Instant', icon: <Zap className="w-3.5 h-3.5 text-cyan-500" /> },
  { id: 'standard', label: 'Fast', icon: <Sparkles className="w-3.5 h-3.5 text-violet-500" /> },
  { id: 'deep-reasoning', label: 'Reasoning', icon: <Cpu className="w-3.5 h-3.5 text-violet-500" /> },
  { id: 'research', label: 'Research', icon: <Globe className="w-3.5 h-3.5 text-emerald-500" /> },
  { id: 'code', label: 'Coding', icon: <Code className="w-3.5 h-3.5 text-amber-500" /> },
  { id: 'agent', label: 'Agent', icon: <Bot className="w-3.5 h-3.5 text-indigo-500" /> },
  { id: 'creative', label: 'Creative', icon: <Palette className="w-3.5 h-3.5 text-fuchsia-500" /> },
  { id: 'study', label: 'Study', icon: <BookOpen className="w-3.5 h-3.5 text-sky-500" /> },
];

export const Sidebar: React.FC<SidebarProps> = ({
  sessions,
  activeSessionId,
  onSelectSession,
  onNewChat,
  onDeleteSession,
  onRenameSession,
  onTogglePin,
  currentMode,
  onModeSelect,
  onOpenSettings,
  isOpen,
  onToggleOpen,
  activeWorkspaceTab = 'chat',
  onSelectWorkspaceTab,
  userPlan = 'free',
  isAdmin = false,
  unlockedPlans = [],
  unlockedFeatures = [],
  onUnlockFeature,
  onOpenSubscription,
  onOpenAdmin,
  dailyQuotaUsed = 0,
  dailyQuotaLimit = 50,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');

  const [isAiToolsExpanded, setIsAiToolsExpanded] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem('ultimate_ai_tools_expanded');
      return stored !== null ? stored === 'true' : false;
    } catch {
      return false;
    }
  });

  const toggleAiTools = () => {
    setIsAiToolsExpanded((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('ultimate_ai_tools_expanded', String(next));
      } catch {}
      return next;
    });
  };

  const filtered = filterChatSessions(sessions, searchQuery);
  const pinnedSessions = filtered.filter((s) => s.isPinned);
  const regularSessions = filtered.filter((s) => !s.isPinned);

  const startEditing = (s: ChatSession, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingSessionId(s.id);
    setEditingTitle(s.title);
  };

  const saveEditing = (id: string, e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (editingTitle.trim()) {
      onRenameSession(id, editingTitle.trim());
    }
    setEditingSessionId(null);
  };

  const getStudioFeatureId = (tabId: WorkspaceTab): PremiumFeatureId | null => {
    if (tabId === 'image-studio') return 'image_studio';
    if (tabId === 'video-studio') return 'video_studio';
    if (tabId === 'video-editor') return 'video_editor';
    if (tabId === 'multiverse') return 'multiverse';
    if (tabId === 'scientific-engine') return 'scientific_engine';
    return null;
  };

  const getModeFeatureId = (modeId: AIMode): PremiumFeatureId | null => {
    if (modeId === 'deep-reasoning') return 'deep_reasoning';
    if (modeId === 'research') return 'research_mode';
    return null;
  };

  const isToolLocked = (tabId: WorkspaceTab): boolean => {
    const fId = getStudioFeatureId(tabId);
    if (!fId) return false;
    return !isFeatureUnlockedForCaller({
      featureId: fId,
      isAdmin,
      currentPlan: userPlan,
      unlockedFeatures,
    });
  };

  const isModeLocked = (modeId: AIMode): boolean => {
    const fId = getModeFeatureId(modeId);
    if (!fId) return false;
    return !isFeatureUnlockedForCaller({
      featureId: fId,
      isAdmin,
      currentPlan: userPlan,
      unlockedFeatures,
    });
  };

  const handleToolClick = (toolId: WorkspaceTab) => {
    if (onSelectWorkspaceTab) {
      onSelectWorkspaceTab(toolId);
    }
    if (window.innerWidth < 768) {
      onToggleOpen();
    }
  };

  const handleSessionClick = (id: string) => {
    onSelectSession(id);
    if (onSelectWorkspaceTab) {
      onSelectWorkspaceTab('chat');
    }
    if (window.innerWidth < 768) {
      onToggleOpen();
    }
  };

  const renderSessionItem = (session: ChatSession) => {
    const isActive = session.id === activeSessionId && activeWorkspaceTab === 'chat';
    const isEditing = editingSessionId === session.id;

    return (
      <div
        key={session.id}
        onClick={() => !isEditing && handleSessionClick(session.id)}
        className={`group relative flex items-center justify-between min-h-[44px] md:min-h-0 px-2.5 py-2 rounded-xl text-left cursor-pointer transition-colors ${
          isActive
            ? 'bg-violet-600/12 dark:bg-violet-600/20 text-violet-900 dark:text-white border border-violet-300 dark:border-violet-500/40'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-900/80 border border-transparent'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <MessageSquare
            className={`w-3.5 h-3.5 shrink-0 transition-colors ${
              isActive ? 'text-violet-600 dark:text-cyan-400' : 'text-slate-400 dark:text-slate-500'
            }`}
          />
          {isEditing ? (
            <form onSubmit={(e) => saveEditing(session.id, e)} className="flex-1 min-w-0">
              <input
                type="text"
                value={editingTitle}
                onChange={(e) => setEditingTitle(e.target.value)}
                onBlur={() => saveEditing(session.id)}
                autoFocus
                className="w-full bg-white dark:bg-slate-900 border border-violet-500 rounded px-1.5 py-1 text-xs text-slate-900 dark:text-white focus:outline-none"
              />
            </form>
          ) : (
            <span className="text-xs truncate font-medium">{session.title || 'New Conversation'}</span>
          )}
        </div>

        <div className="flex items-center gap-0.5 opacity-80 md:opacity-0 md:group-hover:opacity-100 transition-opacity shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onTogglePin(session.id);
            }}
            className={`p-2 md:p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer ${
              session.isPinned ? 'text-amber-500' : 'text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
            title={session.isPinned ? 'Unpin' : 'Pin chat'}
          >
            <Pin className="w-3.5 h-3.5 md:w-3 md:h-3" />
          </button>
          <button
            type="button"
            onClick={(e) => startEditing(session, e)}
            className="p-2 md:p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
            title="Rename chat"
          >
            <Edit2 className="w-3.5 h-3.5 md:w-3 md:h-3" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDeleteSession(session.id);
            }}
            className="p-2 md:p-1.5 rounded hover:bg-rose-500/15 text-slate-400 hover:text-rose-500 cursor-pointer"
            title="Delete chat"
          >
            <Trash2 className="w-3.5 h-3.5 md:w-3 md:h-3" />
          </button>
        </div>
      </div>
    );
  };

  if (!isOpen) {
    return (
      <div className="hidden md:flex flex-col items-center py-4 px-2 w-16 bg-slate-50 dark:bg-slate-950 border-r border-slate-200 dark:border-slate-800/80 shrink-0 justify-between select-none">
        <div className="flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={onToggleOpen}
            aria-label="Expand sidebar"
            className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
            title="Expand sidebar"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => onNewChat(currentMode)}
            aria-label="Start new chat"
            className="p-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white shadow-sm transition-colors cursor-pointer"
            title="New Conversation"
          >
            <Plus className="w-4 h-4" />
          </button>

          <div className="w-8 h-px bg-slate-200 dark:bg-slate-800 my-1" />

          <button
            type="button"
            onClick={() => handleToolClick('chat')}
            className={`p-2.5 rounded-xl transition-colors cursor-pointer ${
              activeWorkspaceTab === 'chat'
                ? 'bg-violet-600 text-white'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
            title="Chat Assistant"
          >
            <MessageSquare className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => handleToolClick('image-studio')}
            className={`p-2.5 rounded-xl transition-colors cursor-pointer ${
              activeWorkspaceTab === 'image-studio'
                ? 'bg-rose-600 text-white'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
            title="Image Studio"
          >
            <ImageIcon className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => handleToolClick('video-studio')}
            className={`p-2.5 rounded-xl transition-colors cursor-pointer ${
              activeWorkspaceTab === 'video-studio'
                ? 'bg-violet-600 text-white'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
            title="Video Studio"
          >
            <Film className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => handleToolClick('memory-center')}
            className={`p-2.5 rounded-xl transition-colors cursor-pointer ${
              activeWorkspaceTab === 'memory-center'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
            title="Personal Memory Center"
          >
            <Brain className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-col items-center gap-2">
          {onOpenSubscription && (
            <button
              type="button"
              onClick={onOpenSubscription}
              aria-label="Subscription"
              className="p-2.5 text-amber-500 hover:text-amber-400 rounded-xl hover:bg-slate-200/70 dark:hover:bg-slate-900 transition-colors cursor-pointer"
              title="Subscription Plan"
            >
              <Crown className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Settings"
            className="p-2.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-xl hover:bg-slate-200/70 dark:hover:bg-slate-900 transition-colors cursor-pointer"
            title="Settings"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40 md:hidden"
        onClick={onToggleOpen}
        aria-hidden="true"
      />

      <aside
        aria-label="Main navigation sidebar"
        className="fixed md:static inset-y-0 left-0 w-72 lg:w-80 h-full bg-slate-50 dark:bg-slate-950 border-r border-slate-200 dark:border-slate-800/80 flex flex-col shrink-0 select-none z-50 shadow-2xl md:shadow-none"
      >
        {/* Brand Header */}
        <div className="p-4 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between shrink-0">
          <KyronLogo size={34} animated={true} variant="sidebar" />
          <button
            type="button"
            onClick={onToggleOpen}
            aria-label="Collapse sidebar"
            className="min-w-[42px] min-h-[42px] md:min-w-0 md:min-h-0 flex items-center justify-center p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-900 transition-colors cursor-pointer"
            title="Collapse sidebar"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        </div>

        {/* New Chat Button */}
        <div className="p-3 pb-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              onNewChat(currentMode);
              if (onSelectWorkspaceTab) onSelectWorkspaceTab('chat');
              if (window.innerWidth < 768) onToggleOpen();
            }}
            className="w-full min-h-[44px] md:min-h-[40px] flex items-center justify-between py-2 px-3.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-semibold text-xs shadow-sm transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <Plus className="w-4 h-4" />
              <span>New Chat</span>
            </div>
            <kbd className="hidden sm:inline-block text-[10px] font-mono bg-white/15 px-1.5 py-0.5 rounded text-white">
              ⌘K
            </kbd>
          </button>
        </div>

        {/* Expandable AI Tools & Cognitive Modes Accordion */}
        <div className="px-3 py-1 shrink-0">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 overflow-hidden">
            <button
              type="button"
              onClick={toggleAiTools}
              className="w-full min-h-[44px] md:min-h-0 flex items-center justify-between px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-violet-600 dark:text-cyan-400" />
                <span>AI Studios &amp; Modes</span>
              </div>
              {isAiToolsExpanded ? (
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
              )}
            </button>

            {isAiToolsExpanded && (
              <div className="p-1.5 pt-1 space-y-0.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50">
                {AI_STUDIO_TOOLS.map((tool) => {
                  const isActive = activeWorkspaceTab === tool.id;
                  const locked = isToolLocked(tool.id);
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => handleToolClick(tool.id)}
                      className={`w-full min-h-[44px] md:min-h-0 flex items-center justify-between gap-2 px-2.5 py-2 md:py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-violet-600/15 text-violet-900 dark:text-white font-medium border border-violet-300 dark:border-violet-500/40'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-900 border border-transparent'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="shrink-0">{tool.icon}</span>
                        <div className="min-w-0">
                          <p className="text-xs font-medium leading-none truncate">{tool.label}</p>
                          <p className="text-[10px] text-slate-500 truncate mt-0.5">{tool.description}</p>
                        </div>
                      </div>
                      {locked && <Lock className="w-3 h-3 text-amber-500 shrink-0" />}
                    </button>
                  );
                })}

                <div className="pt-2 mt-1 border-t border-slate-200 dark:border-slate-800 px-1 pb-1">
                  <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5">
                    AI Modes
                  </p>
                  <div className="grid grid-cols-2 gap-1">
                    {COGNITIVE_MODES.filter((m) => m.id !== 'immediate' && m.id !== 'standard').map((m) => {
                      const isModeActive = currentMode === m.id && activeWorkspaceTab === 'chat';
                      const locked = isModeLocked(m.id);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={async () => {
                            const fId = getModeFeatureId(m.id);
                            if (fId && locked) {
                              if (isAdmin && onUnlockFeature) {
                                await onUnlockFeature(featureLockKey(fId));
                              } else {
                                onOpenSubscription?.();
                                return;
                              }
                            }
                            onModeSelect(m.id);
                            if (onSelectWorkspaceTab) onSelectWorkspaceTab('chat');
                          }}
                          className={`min-h-[40px] md:min-h-0 flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-md text-[11px] transition-colors whitespace-nowrap cursor-pointer ${
                            isModeActive
                              ? 'bg-violet-600/15 dark:bg-violet-600/30 text-violet-800 dark:text-violet-200 border border-violet-300 dark:border-violet-500/40 font-semibold'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-900'
                          }`}
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            <span className="shrink-0">{m.icon}</span>
                            <span className="truncate">{m.label}</span>
                          </span>
                          {locked && <Lock className="w-3 h-3 text-amber-500 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Search Chat History */}
        <div className="px-3 pt-2 pb-1 shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search chats..."
              aria-label="Search conversation history"
              className="w-full bg-white dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-800 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-violet-500"
            />
          </div>
        </div>

        {/* Scrollable Chat Sessions List */}
        <div className="flex-1 overflow-y-auto px-2 py-1 space-y-3 min-h-0">
          {pinnedSessions.length > 0 && (
            <div>
              <div className="flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-semibold text-amber-600 dark:text-amber-400 uppercase tracking-wider">
                <Pin className="w-3 h-3" />
                <span>Pinned ({pinnedSessions.length})</span>
              </div>
              <div className="space-y-0.5 mt-0.5">
                {pinnedSessions.map((session) => renderSessionItem(session))}
              </div>
            </div>
          )}

          <div>
            <div className="px-2.5 py-1 text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Recent Chats ({regularSessions.length})
            </div>
            <div className="space-y-0.5 mt-0.5">
              {regularSessions.length === 0 ? (
                <div className="px-3 py-6 text-center text-xs text-slate-500">
                  {searchQuery ? 'No matching conversations' : 'No chats yet. Start a conversation.'}
                </div>
              ) : (
                regularSessions.map((session) => renderSessionItem(session))
              )}
            </div>
          </div>
        </div>

        {/* Bottom Quota & Controls */}
        <footer className="p-3 border-t border-slate-200 dark:border-slate-800/80 bg-slate-50 dark:bg-slate-950 shrink-0 flex flex-col gap-2">
          {(() => {
            const isUnlimited =
              dailyQuotaLimit <= 0 || userPlan === 'ultra-max' || userPlan === 'enterprise';
            const safeLimit = Math.max(1, dailyQuotaLimit || 50);
            return (
              <div className="bg-white dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 rounded-xl p-2.5">
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1">
                    <Activity className="w-3 h-3 text-violet-600 dark:text-cyan-400" />
                    <span>Daily Usage</span>
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                    {isUnlimited ? 'Unlimited' : `${dailyQuotaUsed} / ${safeLimit}`}
                  </span>
                </div>
                {!isUnlimited && (
                  <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full transition-all rounded-full ${
                        dailyQuotaUsed >= safeLimit
                          ? 'bg-rose-500'
                          : dailyQuotaUsed / safeLimit > 0.75
                          ? 'bg-amber-500'
                          : 'bg-violet-600'
                      }`}
                      style={{ width: `${Math.min(100, (dailyQuotaUsed / safeLimit) * 100)}%` }}
                    />
                  </div>
                )}
              </div>
            );
          })()}

          {onOpenSubscription && (
            <button
              type="button"
              onClick={onOpenSubscription}
              className="w-full min-h-[44px] md:min-h-0 flex items-center justify-between p-2 rounded-xl bg-amber-500/10 border border-amber-500/30 hover:border-amber-500/50 transition-colors text-left cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Crown className="w-4 h-4 text-amber-500 shrink-0" />
                <span className="text-[11px] font-bold text-amber-700 dark:text-amber-300 uppercase tracking-wider truncate">
                  {isAdmin ? 'Admin Plan Controls' : `${userPlan} Tier`}
                </span>
              </div>
              <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-300 shrink-0">
                {isAdmin
                  ? `${unlockedPlans.length} UNLOCKED`
                  : userPlan === 'free'
                  ? 'UPGRADE'
                  : 'MANAGE'}
              </span>
            </button>
          )}

          <div className="flex items-center justify-between pt-0.5">
            <button
              type="button"
              onClick={onOpenSettings}
              className="min-h-[42px] md:min-h-0 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-900 transition-colors cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>Settings</span>
            </button>

            {onOpenAdmin && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="min-h-[42px] md:min-h-0 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-rose-600 dark:text-rose-300 hover:bg-rose-500/10 transition-colors cursor-pointer"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>Admin</span>
              </button>
            )}
          </div>
        </footer>
      </aside>
    </>
  );
};
