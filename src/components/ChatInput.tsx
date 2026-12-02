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
} from 'lucide-react';
import { AIMode, Attachment } from '../types';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';
import { useNeuralVoice } from '../hooks/useNeuralVoice';
import { AdvancedMicButton, MicButtonState } from './AdvancedMicButton';
import { validateAttachmentFile, MAX_ATTACHMENTS_PER_MESSAGE } from '../utils/ai-helpers';

interface ChatInputProps {
  onSendMessage: (content: string, attachments: Attachment[], mode: AIMode, aspectRatio?: string) => void;
  isLoading: boolean;
  onStop: () => void;
  currentMode: AIMode;
  onModeChange: (mode: AIMode) => void;
  onOpenVoiceModal?: () => void;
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

export const ChatInput: React.FC<ChatInputProps> = ({
  onSendMessage,
  isLoading,
  onStop,
  currentMode,
  onModeChange,
  onOpenVoiceModal,
}) => {
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [selectedLang, setSelectedLang] = useState('en-US');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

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
    : speechStatus === 'processing'
    ? 'processing'
    : isListening
    ? 'listening'
    : 'idle';

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 200)}px`;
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

  return (
    <div className="w-full max-w-4xl mx-auto px-3 sm:px-4 pb-3 pb-safe">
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
            className="text-xs text-rose-600 dark:text-rose-300 hover:underline ml-3 whitespace-nowrap cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900/95 shadow-lg dark:shadow-2xl transition-all focus-within:border-violet-500 focus-within:ring-2 focus-within:ring-violet-500/20 relative">
        {/* Active Voice Dictation Banner */}
        {isListening && (
          <div className="flex items-center justify-between px-4 py-2 bg-rose-50 dark:bg-rose-950/40 border-b border-rose-200 dark:border-rose-500/30 rounded-t-2xl">
            <div className="flex items-center gap-2.5">
              <span className="w-2 h-2 rounded-full bg-rose-500" />
              <span className="text-xs font-medium text-rose-700 dark:text-rose-300">
                Listening... Speak your message
              </span>
            </div>

            <div className="flex items-center gap-2">
              {interimTranscript && (
                <span className="text-[11px] text-rose-600/80 dark:text-rose-300/80 italic max-w-xs truncate hidden sm:inline">
                  "{interimTranscript}"
                </span>
              )}
              <button
                type="button"
                onClick={() => stopListening()}
                className="px-2.5 py-1 rounded-lg text-xs font-medium bg-rose-600 text-white hover:bg-rose-500 transition-colors cursor-pointer"
              >
                Stop
              </button>
            </div>
          </div>
        )}

        {/* Attachment Previews */}
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 p-3 border-b border-slate-200 dark:border-slate-800">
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
                  className="p-0.5 rounded-full hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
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
              ? 'Describe a multi-step goal for KYRON Autonomous Agent to plan, execute & verify...'
              : currentMode === 'creative'
              ? 'Brainstorm stories, scripts, concepts, or persuasive writing...'
              : currentMode === 'study'
              ? 'Ask to learn a topic step-by-step or request a practice quiz...'
              : 'Message KYRON AI... (English, Hindi, Hinglish, images, PDFs, or code files)'
          }
          rows={1}
          aria-label="Prompt input"
          className="w-full bg-transparent px-4 pt-3 pb-1.5 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none resize-none min-h-[48px] max-h-[200px]"
        />

        {/* Controls Bar */}
        <div className="flex items-center justify-between gap-2 px-2.5 sm:px-3 pb-2.5 pt-1">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,.pdf,.txt,.js,.jsx,.ts,.tsx,.json,.csv,.py,.md,.html,.css,.sql,.xml,.yaml,.yml"
              onChange={handleFileUpload}
              className="hidden"
              id="file-upload-input"
            />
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
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onModeChange(m.id)}
                    title={m.title}
                    className={`min-h-[34px] px-2.5 py-1 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-violet-600 text-white font-semibold shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">{m.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Send / Stop button */}
          <div className="shrink-0">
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
    </div>
  );
};
