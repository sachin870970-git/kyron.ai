import React, { useState, useRef, useEffect } from 'react';
import {
  ArrowUp,
  Square,
  Paperclip,
  Sparkles,
  Cpu,
  Globe,
  Code,
  X,
  AlertCircle,
  Zap,
  BookOpen,
  Palette,
  Bot,
  Plus,
  Radio,
  Image as ImageIcon,
  Film,
  Scissors,
  Orbit,
  Calculator,
  Brain,
  Lock,
  Crown,
} from 'lucide-react';
import { AIMode, Attachment, PlanTier, WorkspaceTab } from '../types';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';
import { useNeuralVoice } from '../hooks/useNeuralVoice';
import { AdvancedMicButton, MicButtonState } from './AdvancedMicButton';
import { validateAttachmentFile, MAX_ATTACHMENTS_PER_MESSAGE } from '../utils/ai-helpers';
import {
  featureLockKey,
  isFeatureUnlockedForCaller,
  type PremiumFeatureId,
} from '../utils/feature-locks';

interface ChatInputProps {
  onSendMessage: (content: string, attachments: Attachment[], mode: AIMode, aspectRatio?: string) => void;
  isLoading: boolean;
  onStop: () => void;
  currentMode: AIMode;
  onModeChange: (mode: AIMode) => void;
  onOpenVoiceModal?: () => void;
  activeWorkspaceTab?: WorkspaceTab;
  onSelectWorkspaceTab?: (tab: WorkspaceTab) => void;
  onOpenSubscription?: () => void;
  isAdmin?: boolean;
  unlockedFeatures?: string[];
  userPlan?: PlanTier;
  onUnlockFeature?: (key: string) => Promise<void> | void;
  unlockingKey?: string | null;
  onTypingActivityChange?: (isTyping: boolean) => void;
}

const SUPPORTED_MODES: {
  id: AIMode;
  label: string;
  title: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'immediate', label: 'Instant', title: 'Instant Mode: Lowest latency direct response', icon: Zap },
  { id: 'standard', label: 'Fast', title: 'Fast Mode: Balanced everyday intelligence', icon: Sparkles },
  { id: 'deep-reasoning', label: 'Reasoning', title: 'Reasoning Mode: Step-by-step analysis & proofs', icon: Cpu },
  { id: 'research', label: 'Research', title: 'Research Mode: Live web search grounding & citations', icon: Globe },
  { id: 'code', label: 'Coding', title: 'Coding Mode: Architecture, debugging & runnable code', icon: Code },
  { id: 'agent', label: 'Agent', title: 'Agent Mode: Autonomous multi-step planning, execution & verification', icon: Bot },
  { id: 'creative', label: 'Creative', title: 'Creative Mode: Expressive storytelling & ideation', icon: Palette },
  { id: 'study', label: 'Study', title: 'Study Mode: Step-by-step tutoring & quizzes', icon: BookOpen },
];

const MOBILE_SPEECH_LANGUAGES = [
  { code: 'en-US', short: 'EN', label: 'English (US)' },
  { code: 'hi-IN', short: 'HI', label: 'Hindi' },
  { code: 'en-GB', short: 'UK', label: 'English (UK)' },
  { code: 'es-ES', short: 'ES', label: 'Spanish' },
  { code: 'fr-FR', short: 'FR', label: 'French' },
];

const MOBILE_STUDIOS: {
  id: WorkspaceTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
}[] = [
  { id: 'image-studio', label: 'Image Studio', icon: ImageIcon, accent: 'text-rose-500' },
  { id: 'video-studio', label: 'Video Studio', icon: Film, accent: 'text-violet-500' },
  { id: 'video-editor', label: 'Video Editor', icon: Scissors, accent: 'text-fuchsia-500' },
  { id: 'multiverse', label: 'Multiverse Lab', icon: Orbit, accent: 'text-cyan-500' },
  { id: 'scientific-engine', label: 'Scientific Engine', icon: Calculator, accent: 'text-emerald-500' },
  { id: 'memory-center', label: 'Memory Center', icon: Brain, accent: 'text-indigo-500' },
  { id: 'privacy-center', label: 'Privacy Vault', icon: Lock, accent: 'text-amber-500' },
];

export const ChatInput: React.FC<ChatInputProps> = ({
  onSendMessage,
  isLoading,
  onStop,
  currentMode,
  onModeChange,
  onOpenVoiceModal,
  activeWorkspaceTab,
  onSelectWorkspaceTab,
  onOpenSubscription,
  isAdmin = false,
  unlockedFeatures = [],
  userPlan = 'free',
  onUnlockFeature,
  unlockingKey = null,
  onTypingActivityChange,
}) => {
  const [input, setInput] = useState('');
  const [isInputFocused, setIsInputFocused] = useState(false);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [selectedLang, setSelectedLang] = useState('en-US');
  const [isMobileToolsOpen, setIsMobileToolsOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    onTypingActivityChange?.(isInputFocused || input.trim().length > 0 || attachments.length > 0);
  }, [isInputFocused, input, attachments.length, onTypingActivityChange]);

  const { isLoadingAudio, isSpeaking, isPaused, stop: stopSpeaking, unlock: unlockSpeech } = useNeuralVoice();

  const {
    status: speechStatus,
    isListening,
    interimTranscript,
    error: speechError,
    errorDetails,
    audioLevel,
    requestPermission,
    startListening,
    stopListening,
    toggleListening,
  } = useSpeechRecognition({
    lang: selectedLang,
    onTranscriptChange: (text) => {
      setInput(text);
    },
  });

  const micButtonState: MicButtonState = speechError || errorDetails
    ? 'error'
    : isSpeaking || isPaused
    ? 'speaking'
    : isLoading || isLoadingAudio
    ? 'thinking'
    : speechStatus === 'requesting_permission'
    ? 'requesting_permission'
    : speechStatus === 'paused'
    ? 'paused'
    : speechStatus === 'processing'
    ? 'processing'
    : isListening
    ? 'listening'
    : 'idle';

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 180)}px`;
    }
  }, [input]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        toggleListening(input);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [input, toggleListening]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setUploadError(null);
    const incoming = Array.from(files);

    if (attachments.length + incoming.length > MAX_ATTACHMENTS_PER_MESSAGE) {
      setUploadError(`You can attach up to ${MAX_ATTACHMENTS_PER_MESSAGE} files per message.`);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    incoming.forEach((file) => {
      const check = validateAttachmentFile({
        name: file.name,
        size: file.size,
        mimeType: file.type || 'application/octet-stream',
      });
      if (!check.valid) {
        setUploadError(check.reason || 'Unsupported file.');
        return;
      }

      const reader = new FileReader();
      reader.onload = () => {
        const result = reader.result as string;
        setAttachments((prev) => [
          ...prev,
          {
            id: `att-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
            name: file.name,
            size: file.size,
            mimeType: file.type || 'application/octet-stream',
            data: result,
          },
        ]);
      };
      reader.readAsDataURL(file);
    });

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const removeAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isLoading) return;
    if (!input.trim() && attachments.length === 0) return;

    unlockSpeech();
    if (isListening) {
      stopListening();
    }

    setUploadError(null);
    onSendMessage(input, attachments, currentMode, '1:1');
    setInput('');
    setAttachments([]);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const activeModeMeta = SUPPORTED_MODES.find(
    (m) => m.id === currentMode && m.id !== 'immediate' && m.id !== 'standard'
  );
  const ActiveModeIcon = activeModeMeta?.icon;

  const getModeFeatureId = (modeId: AIMode): PremiumFeatureId | null => {
    if (modeId === 'deep-reasoning') return 'deep_reasoning';
    if (modeId === 'research') return 'research_mode';
    return null;
  };

  const getStudioFeatureId = (tabId: WorkspaceTab): PremiumFeatureId | null => {
    if (tabId === 'image-studio') return 'image_studio';
    if (tabId === 'video-studio') return 'video_studio';
    if (tabId === 'video-editor') return 'video_editor';
    if (tabId === 'multiverse') return 'multiverse';
    if (tabId === 'scientific-engine') return 'scientific_engine';
    return null;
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

  const handleSelectMode = (modeId: AIMode) => {
    const fId = getModeFeatureId(modeId);
    if (fId && isModeLocked(modeId)) {
      onOpenSubscription?.();
      return;
    }
    onModeChange(modeId);
  };

  return (
    <div className="w-full max-w-4xl mx-auto px-2.5 sm:px-4 pb-2.5 sm:pb-3 pb-safe">
      {/* Hidden shared file input */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,.pdf,.txt,.js,.jsx,.ts,.tsx,.json,.csv,.py,.md,.html,.css,.sql,.xml,.yaml,.yml"
        onChange={handleFileUpload}
        className="hidden"
        id="file-upload-input"
      />

      {/* Error Banners (Speech or Upload Validation) */}
      {(speechError || uploadError) && (
        <div className="mb-2 p-2.5 rounded-xl bg-rose-500/12 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex items-center justify-between shadow-sm">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
            <span className="truncate">{uploadError || speechError}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setUploadError(null);
              if (speechError) stopListening();
            }}
            className="text-xs text-rose-600 dark:text-rose-300 hover:underline ml-3 whitespace-nowrap cursor-pointer min-h-[32px] px-1"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900/95 shadow-lg dark:shadow-2xl transition-all focus-within:border-violet-500 focus-within:ring-2 focus-within:ring-violet-500/20 relative">
        {/* Active Voice Dictation Banner */}
        {isListening && (
          <div className="flex items-center justify-between px-3 sm:px-4 py-2 bg-rose-50 dark:bg-rose-950/40 border-b border-rose-200 dark:border-rose-500/30 rounded-t-2xl">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
              <span className="text-xs font-medium text-rose-700 dark:text-rose-300 truncate">
                {speechStatus === 'processing' ? 'Transcribing audio...' : 'Listening... Speak your message'}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {interimTranscript && (
                <span className="text-[11px] text-rose-600/80 dark:text-rose-300/80 italic max-w-xs truncate hidden sm:inline">
                  "{interimTranscript}"
                </span>
              )}
              <button
                type="button"
                onClick={() => stopListening()}
                className="px-3 py-1 min-h-[34px] rounded-lg text-xs font-medium bg-rose-600 text-white hover:bg-rose-500 transition-colors cursor-pointer"
              >
                Stop
              </button>
            </div>
          </div>
        )}

        {/* Attachment Previews */}
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 p-2.5 sm:p-3 border-b border-slate-200 dark:border-slate-800">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="relative flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-200"
              >
                {att.mimeType.startsWith('image/') ? (
                  <img
                    src={att.data}
                    alt={att.name}
                    className="w-7 h-7 rounded object-cover border border-slate-300 dark:border-slate-600"
                  />
                ) : (
                  <Paperclip className="w-4 h-4 text-violet-600 dark:text-cyan-400" />
                )}
                <span className="max-w-[140px] truncate text-xs">{att.name}</span>
                <button
                  type="button"
                  onClick={() => removeAttachment(att.id)}
                  aria-label={`Remove ${att.name}`}
                  className="p-1 rounded-full hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Input Textarea */}
        <textarea
          ref={textareaRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onFocus={() => setIsInputFocused(true)}
          onBlur={() => setIsInputFocused(false)}
          onKeyDown={handleKeyDown}
          placeholder={
            isListening
              ? 'Transcribing speech in real time...'
              : currentMode === 'research'
              ? 'Ask anything requiring live web search & verified citations...'
              : currentMode === 'deep-reasoning'
              ? 'Pose a complex logic, math, architecture, or proof problem...'
              : currentMode === 'code'
              ? 'Ask for code, debugging, refactoring, or architecture...'
              : currentMode === 'agent'
              ? 'Describe a multi-step goal for KYRON Autonomous Agent...'
              : currentMode === 'creative'
              ? 'Brainstorm stories, scripts, or concepts...'
              : currentMode === 'study'
              ? 'Ask to learn a topic step-by-step or request a quiz...'
              : 'Message KYRON AI...'
          }
          rows={1}
          aria-label="Prompt input"
          className="w-full bg-transparent px-3.5 sm:px-4 pt-3 pb-1.5 text-[15px] sm:text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none resize-none min-h-[46px] max-h-[180px]"
        />

        {/* Controls Bar */}
        <div className="flex items-center justify-between gap-2 px-2 sm:px-3 pb-2 pt-1">
          {/* Mobile Clean Essential Controls (< 768px) */}
          <div className="flex md:hidden items-center gap-1.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setIsMobileToolsOpen(true)}
              aria-label="Open attachments, AI modes, and tools"
              title="Attachments, AI Modes & Tools"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors shrink-0 cursor-pointer"
            >
              <Plus className="w-5 h-5" />
            </button>

            {activeModeMeta && ActiveModeIcon && (
              <div className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 min-h-[36px] rounded-xl bg-violet-600/12 dark:bg-violet-600/25 border border-violet-500/35 text-violet-700 dark:text-violet-200 text-xs font-semibold min-w-0">
                <button
                  type="button"
                  onClick={() => setIsMobileToolsOpen(true)}
                  className="inline-flex items-center gap-1.5 truncate cursor-pointer"
                >
                  <ActiveModeIcon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{activeModeMeta.label}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onModeChange('immediate')}
                  aria-label={`Reset ${activeModeMeta.label} mode`}
                  className="p-1 rounded-lg hover:bg-violet-500/20 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}
          </div>

          {/* Desktop Full Controls (>= 768px) */}
          <div className="hidden md:flex items-center gap-1.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Attach image, PDF, or code/text document (max 15MB)"
              aria-label="Attach file"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
            >
              <Paperclip className="w-4 h-4" />
            </button>

            <AdvancedMicButton
              state={micButtonState}
              audioLevel={audioLevel}
              onClick={() => {
                unlockSpeech();
                toggleListening(input);
              }}
              onOpenVoiceHub={() => {
                unlockSpeech();
                onOpenVoiceModal?.();
              }}
              errorDetails={errorDetails}
              onRetryPermission={async () => {
                unlockSpeech();
                await requestPermission();
                startListening(input);
              }}
              selectedLang={selectedLang}
              onSelectLang={(lang) => setSelectedLang(lang)}
              onStopSpeaking={() => stopSpeaking()}
            />

            {/* Visible AI Modes (Fast & Instant hidden from UI while preserved internally) */}
            <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800/90 p-0.5 rounded-xl border border-slate-200 dark:border-slate-700/70 text-xs overflow-x-auto scrollbar-none min-w-0">
              {SUPPORTED_MODES.filter((m) => m.id !== 'immediate' && m.id !== 'standard').map((m) => {
                const Icon = m.icon;
                const active = currentMode === m.id;
                const locked = isModeLocked(m.id);
                const fId = getModeFeatureId(m.id);
                const isUnlocking = fId ? unlockingKey === featureLockKey(fId) : false;
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={isUnlocking}
                    onClick={() => void handleSelectMode(m.id)}
                    title={
                      locked
                        ? isAdmin
                          ? `${m.label} is locked — Select and confirm a plan to unlock`
                          : `${m.label} requires upgrade`
                        : m.title
                    }
                    className={`min-h-[34px] px-2.5 py-1 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-violet-600 text-white font-semibold shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{isUnlocking ? 'Unlocking...' : m.label}</span>
                    {locked && <Lock className="w-3 h-3 text-amber-500 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Essential Actions: Mobile Mic + Send/Stop */}
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="md:hidden">
              <AdvancedMicButton
                compactMobile={true}
                state={micButtonState}
                audioLevel={audioLevel}
                onClick={() => {
                  unlockSpeech();
                  toggleListening(input);
                }}
                onOpenVoiceHub={() => {
                  unlockSpeech();
                  onOpenVoiceModal?.();
                }}
                errorDetails={errorDetails}
                onRetryPermission={async () => {
                  unlockSpeech();
                  await requestPermission();
                  startListening(input);
                }}
                selectedLang={selectedLang}
                onSelectLang={(lang) => setSelectedLang(lang)}
                onStopSpeaking={() => stopSpeaking()}
              />
            </div>

            {isLoading ? (
              <button
                type="button"
                onClick={onStop}
                title="Stop generation"
                aria-label="Stop generating response"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-rose-600 text-white hover:bg-rose-500 transition-colors shadow-sm cursor-pointer"
              >
                <Square className="w-4 h-4 fill-white" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleSubmit()}
                disabled={!input.trim() && attachments.length === 0}
                title="Send message (Enter)"
                aria-label="Send message"
                className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl transition-all ${
                  input.trim() || attachments.length > 0
                    ? 'bg-violet-600 text-white hover:bg-violet-500 shadow-sm cursor-pointer active:scale-95'
                    : 'bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
                }`}
              >
                <ArrowUp className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      <p className="hidden sm:block text-center text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 font-sans">
        Verify critical facts and citations. Press Enter to send or Ctrl+M for voice dictation.
      </p>

      {/* Mobile Categorized Tools, Modes & Studios Bottom Sheet */}
      {isMobileToolsOpen && (
        <div
          className="fixed inset-0 z-50 md:hidden flex items-end justify-center bg-black/60 backdrop-blur-sm"
          onClick={() => setIsMobileToolsOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Chat tools and AI modes"
        >
          <div
            className="w-full max-w-lg rounded-t-3xl bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 shadow-2xl p-4 pb-6 max-h-[84dvh] overflow-y-auto space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drag handle & Header */}
            <div className="flex flex-col items-center">
              <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mb-3" />
              <div className="w-full flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Tools, Modes &amp; Voice
                </h3>
                <button
                  type="button"
                  onClick={() => setIsMobileToolsOpen(false)}
                  aria-label="Close tools menu"
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* 1. Attachments */}
            <section>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                Attachments
              </p>
              <button
                type="button"
                onClick={() => {
                  setIsMobileToolsOpen(false);
                  fileInputRef.current?.click();
                }}
                className="w-full min-h-[46px] px-3.5 py-2.5 rounded-2xl bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 flex items-center justify-between text-sm font-medium text-slate-800 dark:text-slate-100 cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  <Paperclip className="w-4 h-4 text-violet-600 dark:text-cyan-400" />
                  <span>Upload Image, PDF, or Code File</span>
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Max 15MB</span>
              </button>
            </section>

            {/* 2. AI Modes */}
            <section>
              <div className="flex items-center justify-between mb-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  AI Modes
                </p>
                {currentMode !== 'immediate' && currentMode !== 'standard' && (
                  <button
                    type="button"
                    onClick={() => {
                      onModeChange('immediate');
                      setIsMobileToolsOpen(false);
                    }}
                    className="text-xs font-medium text-violet-600 dark:text-cyan-400 cursor-pointer"
                  >
                    Default Chat
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {SUPPORTED_MODES.filter((m) => m.id !== 'immediate' && m.id !== 'standard').map((m) => {
                  const Icon = m.icon;
                  const active = currentMode === m.id;
                  const locked = isModeLocked(m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        if (locked) {
                          setIsMobileToolsOpen(false);
                          void handleSelectMode(m.id);
                          return;
                        }
                        onModeChange(active ? 'immediate' : m.id);
                        setIsMobileToolsOpen(false);
                      }}
                      className={`min-h-[46px] px-3 py-2 rounded-2xl border flex items-center justify-between gap-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
                        active
                          ? 'bg-violet-600 border-violet-500 text-white shadow-sm'
                          : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700/80 text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{m.label}</span>
                      </span>
                      {locked && <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* 3. Voice & Speech Language */}
            <section className="space-y-2.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Voice &amp; Speech Language
              </p>
              {onOpenVoiceModal && (
                <button
                  type="button"
                  onClick={() => {
                    unlockSpeech();
                    setIsMobileToolsOpen(false);
                    onOpenVoiceModal();
                  }}
                  className="w-full min-h-[46px] px-3.5 py-2.5 rounded-2xl bg-cyan-600/12 dark:bg-cyan-600/20 border border-cyan-500/35 flex items-center justify-between text-xs font-semibold text-cyan-800 dark:text-cyan-200 cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    <Radio className="w-4 h-4 text-cyan-500" />
                    <span>Open Live Voice Conversation Studio</span>
                  </span>
                  <span className="text-[10px] font-mono uppercase">Free</span>
                </button>
              )}

              <div className="flex flex-wrap gap-1.5">
                {MOBILE_SPEECH_LANGUAGES.map((l) => {
                  const active = selectedLang === l.code;
                  return (
                    <button
                      key={l.code}
                      type="button"
                      onClick={() => setSelectedLang(l.code)}
                      className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                        active
                          ? 'bg-violet-600 border-violet-500 text-white'
                          : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {l.short} · {l.label}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* 4. Workspaces & Plans */}
            {onSelectWorkspaceTab && (
              <section className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Studios &amp; Workspace
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {MOBILE_STUDIOS.map((st) => {
                    const Icon = st.icon;
                    const active = activeWorkspaceTab === st.id;
                    const fId = getStudioFeatureId(st.id);
                    const studioLocked = fId
                      ? !isFeatureUnlockedForCaller({
                          featureId: fId,
                          isAdmin,
                          currentPlan: userPlan,
                          unlockedFeatures,
                        })
                      : false;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => {
                          onSelectWorkspaceTab(st.id);
                          setIsMobileToolsOpen(false);
                        }}
                        className={`min-h-[44px] px-3 py-2 rounded-2xl border flex items-center justify-between gap-2 text-xs font-medium cursor-pointer ${
                          active
                            ? 'bg-violet-600/15 border-violet-500/40 text-violet-700 dark:text-violet-200 font-semibold'
                            : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <Icon className={`w-4 h-4 shrink-0 ${st.accent}`} />
                          <span className="truncate">{st.label}</span>
                        </span>
                        {studioLocked && <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
                      </button>
                    );
                  })}
                  {onOpenSubscription && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsMobileToolsOpen(false);
                        onOpenSubscription();
                      }}
                      className="min-h-[44px] px-3 py-2 rounded-2xl border border-amber-500/35 bg-amber-500/10 flex items-center gap-2 text-xs font-semibold text-amber-700 dark:text-amber-300 cursor-pointer"
                    >
                      <Crown className="w-4 h-4 shrink-0 text-amber-500" />
                      <span className="truncate">Plans &amp; Usage</span>
                    </button>
                  )}
                </div>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
