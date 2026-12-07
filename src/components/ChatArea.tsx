import React, { useRef, useEffect, useState } from 'react';
import {
  Menu,
  Cpu,
  Globe,
  Code,
  PenTool,
  Copy,
  Check,
  Volume2,
  VolumeX,
  ExternalLink,
  Download,
  FileCode,
  ChevronRight,
  Info,
  ShieldAlert,
  Crown,
  RefreshCw,
  Radio,
  MessageSquare,
  Edit3,
  FileText,
  GraduationCap,
  Bot,
  Pause,
  Play,
  Square,
  X,
  Loader2,
  Eye,
} from 'lucide-react';
import {
  ChatSession,
  Message,
  Artifact,
  AIMode,
  LatencyMetrics,
  ContextCompassState,
  AgentRunState,
} from '../types';
import { MarkdownRenderer } from './MarkdownRenderer';
import { formatTimestamp, estimateReadingTime } from '../utils/ai-helpers';
import { useNeuralVoice, KYRON_VOICE_PROFILES } from '../hooks/useNeuralVoice';
import { LiveStreamMetrics } from './PerformanceMonitor';
import { KyronLogo, KyronLoader } from './KyronLogo';
import { AgentExecutionPanel } from './AgentExecutionPanel';

interface ChatAreaProps {
  session: ChatSession;
  isLoading: boolean;
  onSendMessage: (content: string, attachments: any[], mode: AIMode, aspectRatio?: string) => void;
  onEditMessage: (messageId: string, newContent: string) => void;
  onOpenArtifact: (artifact: Artifact) => void;
  isArtifactPanelOpen: boolean;
  onToggleArtifactPanel: () => void;
  onToggleSidebar: () => void;
  voiceName: string;
  isPerfMonitorOpen: boolean;
  onTogglePerfMonitor: () => void;
  lastMetrics?: LatencyMetrics;
  liveMetrics: LiveStreamMetrics;
  currentMode: AIMode;
  onModeChange: (mode: AIMode) => void;
  sessionStats: {
    totalResponses: number;
    avgTtftMs: number;
    avgTokensPerSec: number;
    fastestTtftMs: number;
    errorCount: number;
    errorRatePct: number;
  };
  onOpenSubscription?: () => void;
  onOpenVoiceModal?: () => void;
  conversationMode?: 'chat' | 'voice';
  onToggleConversationMode?: (mode: 'chat' | 'voice') => void;
  onUpdateCompass: (next: ContextCompassState) => void;
  onClearCompass: () => void;
  activeAgentRun?: AgentRunState | null;
  isAgentActionBusy?: boolean;
  onPauseAgent?: (runId: string) => void;
  onResumeAgent?: (runId: string) => void;
  onCancelAgent?: (runId: string) => void;
  onResolveAgentApproval?: (runId: string, approvalId: string, approved: boolean) => void;
  onDismissAgentPanel?: () => void;
  getAgentHeaders?: () => Promise<Record<string, string>>;
  isFirebaseSignedIn?: boolean;
  subtitlesEnabled?: boolean;
}

interface ChatMessageItemProps {
  message: Message;
  isLatestAssistant: boolean;
  isLoading: boolean;
  isCopied: boolean;
  onCopy: (content: string, id: string) => void;
  onEditMessage: (messageId: string, newContent: string) => void;
  onOpenArtifact: (artifact: Artifact) => void;
  isLoadingThis: boolean;
  isSpeakingThis: boolean;
  isPausedThis: boolean;
  onSpeak: (id: string, content: string) => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  rate: number;
  onSetRate: (r: number) => void;
  isArtifactPanelOpen: boolean;
  onToggleArtifactPanel: () => void;
  onOpenSubscription?: () => void;
  subtitlesEnabled?: boolean;
  onDownloadMessagePdf?: (message: Message) => void;
  onPreviewMessagePdf?: (message: Message) => void;
  downloadingPdfMsgId?: string | null;
}

const ChatMessageItem: React.FC<ChatMessageItemProps> = React.memo(
  ({
    message,
    isLoading,
    isCopied,
    onCopy,
    onEditMessage,
    onOpenArtifact,
    isLoadingThis,
    isSpeakingThis,
    isPausedThis,
    onSpeak,
    onPause,
    onResume,
    onStop,
    rate,
    onSetRate,
    isArtifactPanelOpen,
    onToggleArtifactPanel,
    onOpenSubscription,
    subtitlesEnabled = false,
    onDownloadMessagePdf,
    onPreviewMessagePdf,
    downloadingPdfMsgId,
  }) => {
    const isUser = message.role === 'user';
    const readingTime = estimateReadingTime(message.content);
    const [approachView, setApproachView] = useState<'both' | 'hard' | 'smart'>('both');
    const [isEditing, setIsEditing] = useState(false);
    const [editDraft, setEditDraft] = useState(message.content);

    useEffect(() => {
      setEditDraft(message.content);
    }, [message.content]);

    // Detect KYRON AI Dual-Approach Intelligence (Hard Work & Smart Work)
    const hasHardWork = /###\s*(?:🔨\s*)?HARD WORK/i.test(message.content);
    const hasSmartWork = /###\s*(?:⚡\s*)?SMART WORK/i.test(message.content);
    const isDualApproach = !isUser && hasHardWork && hasSmartWork;

    let displayContent = message.content;
    if (isDualApproach) {
      const parts = message.content.split(/(?=###\s*(?:🔨\s*)?HARD WORK|###\s*(?:⚡\s*)?SMART WORK)/i);
      const prelude = parts[0] && !/###/i.test(parts[0]) ? parts[0] : '';
      const hardPart = parts.find((p) => /###\s*(?:🔨\s*)?HARD WORK/i.test(p)) || '';
      const smartPart = parts.find((p) => /###\s*(?:⚡\s*)?SMART WORK/i.test(p)) || '';

      if (approachView === 'hard') {
        displayContent = (prelude ? prelude + '\n\n' : '') + hardPart;
      } else if (approachView === 'smart') {
        displayContent = (prelude ? prelude + '\n\n' : '') + smartPart;
      }
    }

    const subtitleLabel =
      message.caption?.language === 'hindi'
        ? 'हिन्दी Subtitle'
        : message.caption?.language === 'hinglish'
        ? 'Hinglish Subtitle'
        : 'English Subtitle';

    const saveEdit = () => {
      const trimmed = editDraft.trim();
      if (!trimmed) return;
      setIsEditing(false);
      onEditMessage(message.id, trimmed);
    };

    return (
      <div
        className={`max-w-4xl mx-auto w-full flex gap-3 sm:gap-4 ${
          isUser ? 'justify-end' : 'justify-start items-start'
        }`}
      >
        {!isUser && (
          <div className="shrink-0 mt-0.5">
            <KyronLogo size={30} variant="icon" animated={false} />
          </div>
        )}

        <div
          className={`flex flex-col ${
            isUser ? 'items-end max-w-[85%] sm:max-w-[75%]' : 'items-start flex-1 min-w-0'
          }`}
        >
          <div className={isUser ? 'w-full text-right text-slate-900 dark:text-slate-100' : 'w-full text-slate-800 dark:text-slate-100'}>
            {/* User Attached Files Preview */}
            {message.attachments && message.attachments.length > 0 && (
              <div className={`flex flex-wrap gap-2 mb-2.5 ${isUser ? 'justify-end' : 'justify-start'}`}>
                {message.attachments.map((att) => (
                  <div
                    key={att.id}
                    className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700/80 bg-slate-100 dark:bg-slate-900"
                  >
                    {att.mimeType.startsWith('image/') && att.data ? (
                      <img
                        src={att.data}
                        alt={att.name}
                        className="max-h-48 max-w-xs object-cover rounded-lg"
                      />
                    ) : (
                      <div className="p-2 text-xs flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                        <FileCode className="w-4 h-4 shrink-0" />
                        <span className="truncate max-w-[200px]">{att.name}</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Citations if available from Web Research */}
            {message.citations && message.citations.length > 0 && (
              <div className="mb-3.5 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 mb-2">
                  <Globe className="w-3.5 h-3.5" />
                  <span>Grounded Web Sources &amp; Citations</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {message.citations.map((cite, i) => (
                    <a
                      key={i}
                      href={cite.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700/60 transition-colors"
                    >
                      <span className="font-medium text-emerald-700 dark:text-emerald-300 truncate max-w-[160px]">
                        {cite.title || cite.domain}
                      </span>
                      <ExternalLink className="w-3 h-3 text-slate-400 shrink-0" />
                    </a>
                  ))}
                </div>
              </div>
            )}

            {/* Image Output if generated */}
            {message.imageOutput && (
              <div className="mb-4 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700/80 bg-slate-950">
                <img
                  src={message.imageOutput.imageUrl}
                  alt={message.imageOutput.prompt}
                  className="w-full max-h-[500px] object-contain bg-black"
                />
                <div className="p-3 bg-slate-900 border-t border-slate-800 flex items-center justify-between text-xs">
                  <span className="text-slate-300 truncate max-w-md">
                    Prompt: &quot;{message.imageOutput.prompt}&quot;
                  </span>
                  <a
                    href={message.imageOutput.imageUrl}
                    download="kyron-ai-generated.png"
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-600/30 text-violet-200 hover:bg-violet-600 hover:text-white transition-colors whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download PNG</span>
                  </a>
                </div>
              </div>
            )}

            {/* Interactive Dual Approach Segmented Selector */}
            {isDualApproach && (
              <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-950/90 border border-slate-200 dark:border-slate-800 mb-3.5 w-fit">
                <button
                  type="button"
                  onClick={() => setApproachView('both')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    approachView === 'both'
                      ? 'bg-violet-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Dual Perspective
                </button>
                <button
                  type="button"
                  onClick={() => setApproachView('hard')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    approachView === 'hard'
                      ? 'bg-amber-600 text-white shadow-sm'
                      : 'text-amber-700 dark:text-amber-400/90'
                  }`}
                >
                  <span>Hard Work (Fundamentals)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setApproachView('smart')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    approachView === 'smart'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-emerald-700 dark:text-emerald-400/90'
                  }`}
                >
                  <span>Smart Work (Accelerated)</span>
                </button>
              </div>
            )}

            {/* Message Content or User Inline Edit */}
            {isUser ? (
              isEditing ? (
                <div className="space-y-2 min-w-[240px] sm:min-w-[360px] text-left">
                  <textarea
                    value={editDraft}
                    onChange={(e) => setEditDraft(e.target.value)}
                    rows={3}
                    className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 resize-y"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setIsEditing(false);
                        setEditDraft(message.content);
                      }}
                      className="px-2.5 py-1 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={saveEdit}
                      disabled={!editDraft.trim() || isLoading}
                      className="px-3 py-1 rounded-lg text-xs font-semibold bg-violet-600 hover:bg-violet-500 text-white disabled:opacity-50 cursor-pointer"
                    >
                      Save &amp; Re-run
                    </button>
                  </div>
                </div>
              ) : (
                <div className="whitespace-pre-wrap text-[15px] leading-relaxed text-slate-900 dark:text-slate-100">
                  {message.content}
                </div>
              )
            ) : !message.content && message.isStreaming ? (
              <div className="py-1">
                <KyronLoader label="Streaming real-time response..." />
              </div>
            ) : (
              <MarkdownRenderer
                content={displayContent}
                onOpenArtifact={(art) => {
                  onOpenArtifact(art);
                  if (!isArtifactPanelOpen) onToggleArtifactPanel();
                }}
              />
            )}

            {/* Voice Mode Captions — strictly OFF unless explicitly enabled by user */}
            {subtitlesEnabled && message.caption && (
              <div className="mt-2.5 pt-2 border-t border-slate-200/70 dark:border-slate-800/70 flex flex-col sm:flex-row items-start sm:items-center gap-2 text-xs">
                <div className="flex items-center gap-1.5 shrink-0 px-2 py-0.5 rounded-md bg-violet-500/12 text-violet-700 dark:text-cyan-300 border border-violet-500/30 text-[10px] font-mono font-semibold">
                  <span>CC • {subtitleLabel}</span>
                </div>
                <div className="flex-1 text-slate-700 dark:text-slate-200">
                  <p className="italic">&quot;{message.caption.text}&quot;</p>
                </div>
              </div>
            )}

            {/* Error display */}
            {message.error &&
              (() => {
                const isQuotaError =
                  message.error.includes('limit has been reached') ||
                  message.error.includes('RESOURCE_EXHAUSTED') ||
                  message.error.includes('429') ||
                  message.error.includes('quota');

                if (isQuotaError) {
                  return (
                    <div className="mt-3 p-4 rounded-2xl bg-amber-50 dark:bg-gradient-to-r dark:from-amber-950/40 dark:via-slate-900 dark:to-violet-950/40 border border-amber-500/40 text-amber-900 dark:text-amber-200 shadow-sm">
                      <div className="flex items-start gap-3">
                        <div className="p-2 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0">
                          <ShieldAlert className="w-5 h-5" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-1">
                            <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                              QUOTA REACHED
                            </span>
                            <span className="text-[11px] text-slate-600 dark:text-slate-400">
                              Resets: Midnight UTC
                            </span>
                          </div>
                          <p className="text-sm font-semibold leading-relaxed">
                            Your AI request limit has been reached. Please review your plan limits or try again later.
                          </p>
                          <div className="flex flex-wrap items-center gap-2 mt-3">
                            {onOpenSubscription && (
                              <button
                                type="button"
                                onClick={onOpenSubscription}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold cursor-pointer"
                              >
                                <Crown className="w-3.5 h-3.5" />
                                <span>View Plans</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                }

                return (
                  <div className="mt-2 p-2.5 rounded-lg bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
                    <Info className="w-4 h-4 shrink-0 text-rose-500 dark:text-rose-400" />
                    <span>{message.error}</span>
                  </div>
                );
              })()}

          </div>

          {/* User Edit Trigger */}
          {isUser && !isEditing && !isLoading && (
            <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              <span>{formatTimestamp(message.timestamp)}</span>
              <button
                type="button"
                onClick={() => setIsEditing(true)}
                className="flex items-center gap-1 hover:text-violet-600 dark:hover:text-cyan-400 transition-colors cursor-pointer"
                aria-label="Edit message"
              >
                <Edit3 className="w-3 h-3" />
                <span>Edit</span>
              </button>
            </div>
          )}

          {/* Conditional PDF Document Preview & Download Card */}
          {!isUser && !message.isStreaming && message.pdfArtifact?.downloadUrl && (
            <div className="mt-3 w-full max-w-xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/75 p-3 sm:p-3.5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="p-2 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 shrink-0">
                  <FileText className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {message.pdfArtifact.title || 'KYRON AI Document'}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {message.pdfArtifact.fileName}
                    {typeof message.pdfArtifact.pageCount === 'number'
                      ? ` • ${message.pdfArtifact.pageCount} ${message.pdfArtifact.pageCount === 1 ? 'page' : 'pages'}`
                      : ''}
                    {typeof message.pdfArtifact.sizeBytes === 'number'
                      ? ` • ${Math.max(1, Math.round(message.pdfArtifact.sizeBytes / 1024))} KB`
                      : ''}
                  </div>
                  {message.pdfArtifact.previewExcerpt && (
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-1 mt-1">
                      {message.pdfArtifact.previewExcerpt}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {onPreviewMessagePdf && (
                  <button
                    type="button"
                    onClick={() => onPreviewMessagePdf(message)}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    aria-label="Preview generated PDF"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Preview</span>
                  </button>
                )}
                {onDownloadMessagePdf && (
                  <button
                    type="button"
                    onClick={() => onDownloadMessagePdf(message)}
                    disabled={downloadingPdfMsgId === message.id}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 text-xs font-semibold inline-flex items-center gap-1.5 transition-opacity cursor-pointer disabled:opacity-50"
                    aria-label="Download generated PDF document"
                  >
                    {downloadingPdfMsgId === message.id ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Preparing...</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-3.5 h-3.5" />
                        <span>Download PDF</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Assistant Bottom Action Bar: Time, Word count, Copy, Listen */}
          {!isUser && !message.isStreaming && (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 mt-2 px-1 text-[11px] text-slate-500 dark:text-slate-400">
              <span>{formatTimestamp(message.timestamp)}</span>
              <span>•</span>
              <span>{readingTime.words} words</span>
              <span>•</span>

              {/* Copy */}
              <button
                type="button"
                onClick={() => onCopy(message.content, message.id)}
                className="min-h-[30px] px-1.5 hover:text-slate-900 dark:hover:text-slate-200 transition-colors flex items-center gap-1 cursor-pointer"
                aria-label="Copy assistant answer"
              >
                {isCopied ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-500" />
                    <span className="text-emerald-600 dark:text-emerald-400">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>Copy</span>
                  </>
                )}
              </button>

              {/* Listen / Playback Controls */}
              <button
                type="button"
                onClick={() => onSpeak(message.id, message.content)}
                disabled={!message.content.trim()}
                className={`min-h-[30px] transition-all flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-medium ${
                  !message.content.trim()
                    ? 'opacity-40 cursor-not-allowed text-slate-400'
                    : isLoadingThis || isSpeakingThis || isPausedThis
                    ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300 ring-1 ring-violet-500/40 cursor-pointer'
                    : 'hover:text-violet-600 dark:hover:text-cyan-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/80 cursor-pointer'
                }`}
                aria-label={
                  isLoadingThis
                    ? 'Cancel loading audio'
                    : isSpeakingThis || isPausedThis
                    ? 'Stop reading aloud'
                    : 'Listen to response'
                }
              >
                {isLoadingThis ? (
                  <>
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>Generating...</span>
                  </>
                ) : isSpeakingThis || isPausedThis ? (
                  <>
                    <Square className="w-3 h-3 fill-current" />
                    <span>Stop</span>
                  </>
                ) : (
                  <>
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>Listen</span>
                  </>
                )}
              </button>

              {(isSpeakingThis || isPausedThis) && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => (isPausedThis ? onResume() : onPause())}
                    className="flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 text-[11px] font-medium cursor-pointer"
                    aria-label={isPausedThis ? 'Resume speech' : 'Pause speech'}
                  >
                    {isPausedThis ? (
                      <>
                        <Play className="w-3 h-3 fill-current text-emerald-500" />
                        <span>Resume</span>
                      </>
                    ) : (
                      <>
                        <Pause className="w-3 h-3 fill-current text-amber-500" />
                        <span>Pause</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={onStop}
                    className="flex items-center gap-1 px-1.5 py-0.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300 hover:bg-rose-500/20 text-[11px] font-medium cursor-pointer"
                    aria-label="Stop speech"
                  >
                    <VolumeX className="w-3 h-3" />
                  </button>
                  <div className="flex items-center gap-0.5 bg-slate-100 dark:bg-slate-900 px-1 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[10px]">
                    {[1.0, 1.25, 1.5].map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => onSetRate(s)}
                        className={`px-1 rounded cursor-pointer ${
                          rate === s
                            ? 'bg-violet-600 text-white font-bold'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {s}x
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }
);

export const ChatArea: React.FC<ChatAreaProps> = ({
  session,
  isLoading,
  onSendMessage,
  onEditMessage,
  onOpenArtifact,
  isArtifactPanelOpen,
  onToggleArtifactPanel,
  onToggleSidebar,
  isPerfMonitorOpen,
  onTogglePerfMonitor,
  lastMetrics,
  currentMode,
  onOpenSubscription,
  onOpenVoiceModal,
  conversationMode = 'chat',
  onToggleConversationMode,
  onUpdateCompass,
  onClearCompass,
  activeAgentRun,
  isAgentActionBusy,
  onPauseAgent,
  onResumeAgent,
  onCancelAgent,
  onResolveAgentApproval,
  onDismissAgentPanel,
  getAgentHeaders,
  isFirebaseSignedIn = false,
  subtitlesEnabled = false,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [downloadingPdfMsgId, setDownloadingPdfMsgId] = useState<string | null>(null);
  const [pdfDownloadError, setPdfDownloadError] = useState<string | null>(null);
  const [previewPdfModal, setPreviewPdfModal] = useState<{
    message: Message;
    blobUrl: string | null;
    isLoading: boolean;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (previewPdfModal?.blobUrl) {
        URL.revokeObjectURL(previewPdfModal.blobUrl);
      }
    };
  }, [previewPdfModal?.blobUrl]);

  const {
    voiceGender,
    voiceOutputMode,
    isLoadingAudio,
    isSpeaking,
    isPaused,
    isMuted,
    isPreviewing,
    currentMessageId,
    activeLanguage,
    activeTier,
    ttsError,
    fallbackNotice,
    canRetryAudio,
    speak,
    previewVoice,
    setVoiceGender,
    setVoiceOutputMode,
    dismissFallbackPrompt,
    retryAudio,
    pause,
    resume,
    stop,
    toggleMute,
    unlock,
    clearError,
    rate,
    setRate,
  } = useNeuralVoice();

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const sessionMessages = session?.messages || [];
  const prevMsgCountRef = useRef(sessionMessages.length);

  useEffect(() => {
    const isNewMessage = sessionMessages.length !== prevMsgCountRef.current;
    prevMsgCountRef.current = sessionMessages.length;

    if (isNewMessage) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    } else if (isLoading && scrollContainerRef.current) {
      const container = scrollContainerRef.current;
      const isNearBottom =
        container.scrollHeight - container.scrollTop - container.clientHeight < 200;
      if (isNearBottom) {
        container.scrollTop = container.scrollHeight;
      }
    }
  }, [sessionMessages, isLoading]);

  useEffect(() => {
    if (isLoading) stop();
  }, [isLoading, stop]);

  useEffect(() => {
    stop();
  }, [session?.id, stop]);

  const handleCopy = (content: string, id: string) => {
    navigator.clipboard.writeText(content);
    setCopiedMsgId(id);
    setTimeout(() => setCopiedMsgId(null), 2000);
  };

  const handleDownloadMessagePdf = async (message: Message) => {
    const downloadUrl = message.pdfArtifact?.downloadUrl;
    if (!downloadUrl) return;
    setPdfDownloadError(null);
    setDownloadingPdfMsgId(message.id);
    try {
      const headers = getAgentHeaders ? await getAgentHeaders().catch(() => ({})) : {};
      const res = await fetch(downloadUrl, { headers, credentials: 'include' });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `PDF download failed (HTTP ${res.status})`);
      }
      const blob = await res.blob();
      if (!blob || blob.size === 0) {
        throw new Error('Generated PDF was empty.');
      }
      const pdfBlob =
        blob.type === 'application/pdf' ? blob : new Blob([blob], { type: 'application/pdf' });
      const objUrl = URL.createObjectURL(pdfBlob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = message.pdfArtifact?.fileName || 'kyron-document.pdf';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
    } catch (err: any) {
      setPdfDownloadError(err?.message || 'Unable to download PDF right now.');
    } finally {
      setDownloadingPdfMsgId(null);
    }
  };

  const handleClosePdfPreview = () => {
    setPreviewPdfModal((prev) => {
      if (prev?.blobUrl) URL.revokeObjectURL(prev.blobUrl);
      return null;
    });
  };

  const handleOpenPdfPreview = async (message: Message) => {
    const downloadUrl = message.pdfArtifact?.downloadUrl;
    if (!downloadUrl) return;
    setPreviewPdfModal((prev) => {
      if (prev?.blobUrl) URL.revokeObjectURL(prev.blobUrl);
      return { message, blobUrl: null, isLoading: true, error: null };
    });
    try {
      const headers = getAgentHeaders ? await getAgentHeaders().catch(() => ({})) : {};
      const inlineUrl = `${downloadUrl}${downloadUrl.includes('?') ? '&' : '?'}inline=1`;
      const res = await fetch(inlineUrl, { headers, credentials: 'include' });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Unable to load PDF preview (HTTP ${res.status})`);
      }
      const blob = await res.blob();
      const pdfBlob =
        blob.type === 'application/pdf' ? blob : new Blob([blob], { type: 'application/pdf' });
      const blobUrl = URL.createObjectURL(pdfBlob);
      setPreviewPdfModal({ message, blobUrl, isLoading: false, error: null });
    } catch (err: any) {
      setPreviewPdfModal({
        message,
        blobUrl: null,
        isLoading: false,
        error: err?.message || 'Unable to render inline preview. Use Download PDF below.',
      });
    }
  };

  const lastModelMsgId = [...sessionMessages].reverse().find((m) => m.role === 'model')?.id;

  return (
    <div className="flex-1 flex flex-col h-full bg-slate-50 dark:bg-slate-950 overflow-hidden relative transition-colors">
      {/* Top Session Header */}
      <div className="h-12 sm:h-14 border-b border-slate-200 dark:border-slate-800/80 px-2.5 sm:px-4 flex items-center justify-between gap-2 shrink-0 bg-white/90 dark:bg-slate-950/90 backdrop-blur-sm z-10">
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 overflow-hidden">
          <button
            type="button"
            onClick={onToggleSidebar}
            aria-label="Toggle sidebar"
            className="p-2 min-w-[42px] min-h-[42px] flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors cursor-pointer shrink-0"
          >
            <Menu className="w-5 h-5" />
          </button>
          <div className="min-w-0 truncate">
            <h2 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {session.title || 'New Workspace Session'}
            </h2>
            <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="capitalize font-mono truncate">
                {!session.mode || session.mode === 'immediate' || session.mode === 'standard'
                  ? 'Chat mode'
                  : `${session.mode} mode`}
              </span>
              <span className="hidden sm:inline">•</span>
              <span className="hidden sm:inline">{session.messages.length} messages</span>
            </div>
          </div>
        </div>

        {/* Right Header Actions */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          {/* Chat / Voice Mode Switcher */}
          <div className="flex items-center bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-0.5">
            <button
              type="button"
              onClick={() => onToggleConversationMode?.('chat')}
              className={`flex items-center justify-center gap-1.5 min-w-[38px] min-h-[36px] sm:min-h-[32px] px-2 sm:px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                conversationMode === 'chat'
                  ? 'bg-violet-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Text Chat Mode"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Chat</span>
            </button>
            <button
              type="button"
              onClick={() => {
                unlock();
                onToggleConversationMode?.('voice');
                onOpenVoiceModal?.();
              }}
              className={`flex items-center justify-center gap-1.5 min-w-[38px] min-h-[36px] sm:min-h-[32px] px-2 sm:px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                conversationMode === 'voice'
                  ? 'bg-cyan-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Voice Mode"
            >
              <Radio className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Voice</span>
            </button>
          </div>
        </div>
      </div>

      {/* Neural Voice Mode Controls Bar (Male / Female Selector, Previews, Mute, Pause, Resume, Stop) */}
      {(conversationMode === 'voice' ||
        isLoadingAudio ||
        isSpeaking ||
        isPaused ||
        isPreviewing !== null ||
        fallbackNotice ||
        ttsError) && (
        <div className="border-b border-slate-200 dark:border-slate-800/80 px-3 sm:px-4 py-2 bg-cyan-50/70 dark:bg-slate-900/90 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0 z-10">
          <div className="flex items-center gap-2 min-w-0">
            {isLoadingAudio ? (
              <Loader2 className="w-3.5 h-3.5 shrink-0 text-cyan-500 animate-spin" />
            ) : (
              <Radio
                className={`w-3.5 h-3.5 shrink-0 ${
                  isSpeaking
                    ? 'text-cyan-500 animate-pulse'
                    : isPaused
                    ? 'text-amber-500'
                    : isMuted
                    ? 'text-slate-400'
                    : 'text-emerald-500'
                }`}
              />
            )}
            <span
              className={`font-semibold ${
                ttsError
                  ? 'text-amber-700 dark:text-amber-300 leading-snug'
                  : 'text-slate-800 dark:text-slate-100 truncate'
              }`}
            >
              {ttsError
                ? ttsError
                : isPreviewing
                ? isLoadingAudio
                  ? `Loading ${KYRON_VOICE_PROFILES[isPreviewing].label} preview...`
                  : `Playing ${KYRON_VOICE_PROFILES[isPreviewing].label} (${KYRON_VOICE_PROFILES[isPreviewing].personaName})`
                : isLoadingAudio
                ? `Generating natural ${KYRON_VOICE_PROFILES[voiceGender].label}...`
                : isSpeaking
                ? `Speaking (${KYRON_VOICE_PROFILES[voiceGender].personaName}${
                    activeLanguage === 'hindi'
                      ? ' • Hindi'
                      : activeLanguage === 'hinglish'
                      ? ' • Hinglish'
                      : activeLanguage === 'english'
                      ? ' • English'
                      : ''
                  })`
                : isPaused
                ? 'Speech paused'
                : isMuted
                ? 'Voice output muted'
                : voiceOutputMode === 'text_only'
                ? 'Voice output: Text Only (audio disabled)'
                : `Voice Mode (${KYRON_VOICE_PROFILES[voiceGender].personaName}) — free voice active`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {canRetryAudio && activeTier === 'text_only_fallback' && (
              <button
                type="button"
                onClick={() => retryAudio()}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Retry Voice</span>
              </button>
            )}

            {/* Compact Voice Output Mode Switcher */}
            <div className="flex items-center bg-white dark:bg-slate-950/90 p-0.5 rounded-xl border border-slate-200 dark:border-slate-800 text-[10px]">
              {(
                [
                  { id: 'premium', label: 'Neural Voice' },
                  { id: 'text_only', label: 'Text Only' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setVoiceOutputMode(m.id)}
                  className={`px-2 py-1 rounded-lg font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    voiceOutputMode === m.id
                      ? m.id === 'premium'
                        ? 'bg-violet-600 text-white'
                        : 'bg-slate-700 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                  title={
                    m.id === 'text_only'
                      ? 'Disable spoken voice output cleanly'
                      : 'Natural Neural Voice (Aarav & Kavya)'
                  }
                >
                  {m.label}
                </button>
              ))}
            </div>

            {/* Instant Male / Female Voice Selector + Preview */}
            <div className="flex items-center gap-1 bg-white dark:bg-slate-950/90 p-0.5 rounded-xl border border-slate-200 dark:border-slate-800">
              {(['male', 'female'] as const).map((g) => {
                const profile = KYRON_VOICE_PROFILES[g];
                const isSelected = voiceGender === g;
                const isPrevThis = isPreviewing === g;
                return (
                  <div key={g} className="flex items-center rounded-lg overflow-hidden">
                    <button
                      type="button"
                      onClick={() => {
                        unlock();
                        setVoiceGender(g, {
                          getAuthHeaders: getAgentHeaders,
                          isFirebaseSignedIn,
                        });
                      }}
                      className={`px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        isSelected
                          ? g === 'female'
                            ? 'bg-violet-600 text-white'
                            : 'bg-cyan-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                      title={`${profile.label} (${profile.personaName}): ${profile.tagline}`}
                    >
                      {g === 'male' ? 'Male' : 'Female'}
                    </button>
                    <button
                      type="button"
                      onClick={() => previewVoice(g)}
                      className={`px-1.5 py-1 text-[10px] font-medium border-l transition-colors cursor-pointer flex items-center gap-0.5 ${
                        isPrevThis
                          ? 'bg-rose-600 text-white border-rose-500'
                          : isSelected
                          ? g === 'female'
                            ? 'bg-violet-700 text-violet-100 border-violet-500/40 hover:bg-violet-500'
                            : 'bg-cyan-700 text-cyan-100 border-cyan-500/40 hover:bg-cyan-500'
                          : 'text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-800 hover:text-slate-900 dark:hover:text-white'
                      }`}
                      title={`Preview ${profile.label} (${profile.personaName})`}
                      aria-label={`Preview ${profile.label}`}
                    >
                      {isPrevThis && isLoadingAudio ? (
                        <Loader2 className="w-2.5 h-2.5 animate-spin" />
                      ) : isPrevThis ? (
                        <Square className="w-2.5 h-2.5 fill-current" />
                      ) : (
                        <Play className="w-2.5 h-2.5 fill-current" />
                      )}
                    </button>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={toggleMute}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium transition-colors cursor-pointer ${
                isMuted
                  ? 'bg-amber-500/15 border border-amber-500/40 text-amber-700 dark:text-amber-300'
                  : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
              title={isMuted ? 'Unmute voice output' : 'Mute voice output'}
            >
              {isMuted ? (
                <>
                  <VolumeX className="w-3.5 h-3.5" />
                  <span>Unmute</span>
                </>
              ) : (
                <>
                  <Volume2 className="w-3.5 h-3.5 text-cyan-500" />
                  <span>Mute</span>
                </>
              )}
            </button>

            {isSpeaking && !isPaused && (
              <button
                type="button"
                onClick={pause}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 font-medium cursor-pointer"
                title="Pause speech"
              >
                <Pause className="w-3.5 h-3.5 text-amber-500" />
                <span>Pause</span>
              </button>
            )}

            {isPaused && (
              <button
                type="button"
                onClick={resume}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium cursor-pointer"
                title="Resume speech"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Resume</span>
              </button>
            )}

            {(isLoadingAudio || isSpeaking || isPaused || isPreviewing !== null) && (
              <button
                type="button"
                onClick={stop}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-medium cursor-pointer"
                title="Stop speech"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>Stop</span>
              </button>
            )}

            {ttsError && (
              <button
                type="button"
                onClick={() => {
                  clearError();
                  dismissFallbackPrompt();
                }}
                className="p-1 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                title="Dismiss voice alert"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {pdfDownloadError && (
        <div className="border-b border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-600 dark:text-rose-300 flex items-center justify-between gap-2 shrink-0">
          <span>{pdfDownloadError}</span>
          <button
            type="button"
            onClick={() => setPdfDownloadError(null)}
            className="p-1 rounded hover:bg-rose-500/20 cursor-pointer"
            aria-label="Dismiss PDF notice"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* KYRON 3.0 AUTONOMOUS AGENT MONITOR */}
      {activeAgentRun && onPauseAgent && onResumeAgent && onCancelAgent && onResolveAgentApproval && (
        <AgentExecutionPanel
          run={activeAgentRun}
          isBusy={isAgentActionBusy}
          onPause={onPauseAgent}
          onResume={onResumeAgent}
          onCancel={onCancelAgent}
          onResolveApproval={onResolveAgentApproval}
          onDismiss={onDismissAgentPanel}
          getAgentHeaders={getAgentHeaders}
        />
      )}

      {/* Messages Scroll Area */}
      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto px-3 sm:px-4 py-6 space-y-6">
        {sessionMessages.length === 0 ? (
          <div className="max-w-2xl mx-auto py-8 flex flex-col items-center text-center">
            <div className="mb-4">
              <KyronLogo size={68} variant="icon" animated={true} />
            </div>

            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight mb-2">
              KYRON AI
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 max-w-lg mb-8 leading-relaxed">
              Multilingual intelligence for direct answers, live web research, deep mathematical reasoning, software engineering, creative drafting, and document analysis.
            </p>

            {/* Starter Cards for genuinely supported modes */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full text-left">
              {[
                {
                  mode: 'research' as AIMode,
                  icon: <Globe className="w-4 h-4 text-emerald-500" />,
                  title: 'Live Web Research',
                  prompt: 'Research and summarize the latest milestones in grid-scale battery storage.',
                },
                {
                  mode: 'deep-reasoning' as AIMode,
                  icon: <Cpu className="w-4 h-4 text-violet-500" />,
                  title: 'Step-by-Step Reasoning',
                  prompt: 'Give a step-by-step proof of why the square root of 2 is irrational.',
                },
                {
                  mode: 'code' as AIMode,
                  icon: <Code className="w-4 h-4 text-amber-500" />,
                  title: 'Code & Engineering',
                  prompt: 'Write a clean TypeScript rate-limiter utility using a sliding window algorithm with unit tests.',
                },
                {
                  mode: 'study' as AIMode,
                  icon: <GraduationCap className="w-4 h-4 text-cyan-500" />,
                  title: 'Study & Bilingual Coach',
                  prompt: 'Explain how transformer attention works in simple Hinglish with a clear analogy.',
                },
                {
                  mode: 'creative' as AIMode,
                  icon: <PenTool className="w-4 h-4 text-fuchsia-500" />,
                  title: 'Creative Writing',
                  prompt: 'Write a concise sci-fi opening scene set inside an orbital telescope station.',
                },
              ].map((card, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onSendMessage(card.prompt, [], card.mode)}
                  className="group p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 hover:bg-slate-50 dark:hover:bg-slate-900 hover:border-violet-400/50 dark:hover:border-violet-500/40 transition-all text-left flex flex-col justify-between shadow-sm cursor-pointer"
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800">
                        {card.icon}
                      </div>
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {card.title}
                      </span>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-violet-500 dark:group-hover:text-cyan-400 transition-colors" />
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
                    {card.prompt}
                  </p>
                </button>
              ))}

              <button
                type="button"
                onClick={() =>
                  onSendMessage(
                    'Analyze the trade-offs of microservices vs modular monolith for a growing SaaS backend, plan a migration checklist, and summarize key recommendations.',
                    [],
                    'agent'
                  )
                }
                className="group p-3.5 rounded-2xl border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/60 dark:bg-indigo-950/20 hover:border-indigo-400 dark:hover:border-indigo-400/60 transition-all text-left flex flex-col justify-between shadow-sm cursor-pointer"
              >
                <div className="flex items-center justify-between mb-1.5">
                  <div className="flex items-center gap-2">
                    <div className="p-1.5 rounded-lg bg-indigo-500/15 text-indigo-600 dark:text-indigo-300">
                      <Bot className="w-4 h-4" />
                    </div>
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Autonomous Agent Mode
                    </span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                      KYRON 3.0
                    </span>
                  </div>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-indigo-500 shrink-0 transition-colors" />
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
                  Decompose multi-step goals, execute tools safely with pause/resume/approval controls, and verify completion.
                </p>
              </button>
            </div>
          </div>
        ) : (
          sessionMessages.map((message) => (
            <ChatMessageItem
              key={message.id}
              message={message}
              isLatestAssistant={message.id === lastModelMsgId}
              isLoading={isLoading}
              isCopied={copiedMsgId === message.id}
              onCopy={handleCopy}
              onEditMessage={onEditMessage}
              onOpenArtifact={onOpenArtifact}
              isLoadingThis={isLoadingAudio && currentMessageId === message.id}
              isSpeakingThis={isSpeaking && currentMessageId === message.id}
              isPausedThis={isPaused && currentMessageId === message.id}
              onSpeak={(id, content) => speak(id, content, { getAuthHeaders: getAgentHeaders })}
              onPause={pause}
              onResume={resume}
              onStop={stop}
              rate={rate}
              onSetRate={(r) => {
                setRate(r);
                speak(message.id, message.content, { speed: r, getAuthHeaders: getAgentHeaders });
              }}
              isArtifactPanelOpen={isArtifactPanelOpen}
              onToggleArtifactPanel={onToggleArtifactPanel}
              onOpenSubscription={onOpenSubscription}
              subtitlesEnabled={subtitlesEnabled}
              onDownloadMessagePdf={handleDownloadMessagePdf}
              onPreviewMessagePdf={handleOpenPdfPreview}
              downloadingPdfMsgId={downloadingPdfMsgId}
            />
          ))
        )}

        {isLoading && !sessionMessages.some((m) => m.role === 'model' && m.isStreaming) && (
          <div className="max-w-4xl mx-auto w-full flex gap-3 sm:gap-4 items-start">
            <div className="shrink-0 mt-0.5">
              <KyronLogo size={30} variant="icon" animated={false} />
            </div>
            <div className="py-1.5">
              <KyronLoader label="Synthesizing response..." />
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* In-App PDF Document Preview Modal */}
      {previewPdfModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-2.5 sm:p-5">
          <div className="w-full max-w-4xl h-[90dvh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/80 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <FileText className="w-4 h-4 text-rose-500 shrink-0" />
                <div className="min-w-0">
                  <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                    {previewPdfModal.message.pdfArtifact?.title || 'PDF Preview'}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {previewPdfModal.message.pdfArtifact?.fileName}
                    {typeof previewPdfModal.message.pdfArtifact?.pageCount === 'number'
                      ? ` • ${previewPdfModal.message.pdfArtifact.pageCount} ${
                          previewPdfModal.message.pdfArtifact.pageCount === 1 ? 'page' : 'pages'
                        }`
                      : ''}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleDownloadMessagePdf(previewPdfModal.message)}
                  disabled={downloadingPdfMsgId === previewPdfModal.message.id}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download PDF</span>
                </button>
                <button
                  type="button"
                  onClick={handleClosePdfPreview}
                  aria-label="Close PDF preview"
                  className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 p-3 sm:p-4 bg-slate-100 dark:bg-slate-950 flex flex-col gap-3 overflow-y-auto">
              {previewPdfModal.isLoading ? (
                <div className="flex-1 flex items-center justify-center text-xs text-slate-500 dark:text-slate-400 gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Loading PDF preview...</span>
                </div>
              ) : previewPdfModal.error || !previewPdfModal.blobUrl ? (
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-300 space-y-2">
                  <p>{previewPdfModal.error || 'Preview unavailable in this browser view.'}</p>
                  <button
                    type="button"
                    onClick={() => void handleDownloadMessagePdf(previewPdfModal.message)}
                    className="min-h-[38px] px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download PDF</span>
                  </button>
                </div>
              ) : (
                <iframe
                  src={previewPdfModal.blobUrl}
                  title={previewPdfModal.message.pdfArtifact?.title || 'KYRON PDF Preview'}
                  className="w-full flex-1 min-h-[420px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
