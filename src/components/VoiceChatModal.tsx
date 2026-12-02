import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Pause,
  X,
  Settings2,
  Globe,
  Send,
  RefreshCw,
  AlertCircle,
  MessageSquare,
  Subtitles,
  Check,
  Zap,
  Sparkles,
  Keyboard,
  Radio,
  Library,
  Play,
  Search,
  Save,
  Sliders,
  Square,
  Loader2,
  User,
} from 'lucide-react';
import {
  AIMode,
  Attachment,
  DailyUsageSummary,
  VoiceEmotionTone,
  VoiceGender,
  VoiceModelInfo,
  VoiceProviderId,
  VoiceProviderStatus,
} from '../types';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';
import { isMobileBrowser } from '../utils/microphone-manager';
import { useNeuralVoice, KYRON_VOICE_PROFILES } from '../hooks/useNeuralVoice';
import { KyronLogo } from './KyronLogo';
import {
  detectPromptLanguage,
  getSubtitleBadgeConfig,
  PromptLanguage,
  SubtitleLanguage,
} from '../utils/language-detector';
import { saveVoicePreferencesToFirestore } from '../lib/firebase';
import {
  parseSubtitleCommand,
  persistSubtitlePreferences,
  readStoredSubtitlePreferences,
  SubtitleLanguagePref,
} from '../utils/subtitle-preferences';

interface VoiceChatModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSwitchToChatMode?: () => void;
  onSendMessage?: (content: string, attachments: Attachment[], mode: AIMode) => Promise<void> | void;
  onAddVoiceTurn?: (
    userContent: string,
    assistantContent: string,
    captionMeta?: {
      text: string;
      language: SubtitleLanguage;
      promptLanguage?: PromptLanguage;
    },
    dailyUsage?: DailyUsageSummary
  ) => void;
  sessionMessages?: any[];
  currentMode: AIMode;
  activeSessionTitle?: string;
  defaultVoice?: string;
  getAuthHeaders?: () => Promise<Record<string, string>>;
  creditBalance?: number;
  onCreditsUpdated?: (newBalance: number) => void;
  isFirebaseSignedIn?: boolean;
  subtitlesEnabled?: boolean;
  subtitleLanguage?: SubtitleLanguagePref;
  onUpdateSubtitlePrefs?: (next: { enabled: boolean; language: SubtitleLanguagePref }) => void;
  onDailyUsageUpdated?: (usage: DailyUsageSummary) => void;
}

const SUPPORTED_LANGUAGES = [
  { code: 'en-IN', label: 'Hinglish / Indian English (Latin)', flag: '🇮🇳' },
  { code: 'hi-IN', label: 'हिन्दी (Hindi - Devanagari)', flag: '🇮🇳' },
  { code: 'en-US', label: 'English (Global / US)', flag: '🇺🇸' },
  { code: 'bn-IN', label: 'বাংলা (Bengali)', flag: '🇮🇳' },
  { code: 'ta-IN', label: 'தமிழ் (Tamil)', flag: '🇮🇳' },
  { code: 'te-IN', label: 'తెలుగు (Telugu)', flag: '🇮🇳' },
  { code: 'mr-IN', label: 'मराठी (Marathi)', flag: '🇮🇳' },
  { code: 'gu-IN', label: 'ગુજરાતી (Gujarati)', flag: '🇮🇳' },
  { code: 'pa-IN', label: 'ਪੰਜਾਬੀ (Punjabi)', flag: '🇮🇳' },
  { code: 'ur-IN', label: 'اردو (Urdu)', flag: '🇮🇳' },
  { code: 'es-ES', label: 'Español (Spanish)', flag: '🇪🇸' },
  { code: 'fr-FR', label: 'Français (French)', flag: '🇫🇷' },
  { code: 'de-DE', label: 'Deutsch (German)', flag: '🇩🇪' },
  { code: 'ja-JP', label: '日本語 (Japanese)', flag: '🇯🇵' },
  { code: 'ar-SA', label: 'العربية (Arabic)', flag: '🇸🇦' },
];

const ACCENT_OPTIONS = [
  'Indian',
  'Indian English',
  'Neutral Studio',
  'US',
  'UK',
];

const TONE_OPTIONS: { id: VoiceEmotionTone; label: string }[] = [
  { id: 'warm', label: 'Warm & Natural' },
  { id: 'professional', label: 'Professional Studio' },
  { id: 'cheerful', label: 'Cheerful' },
  { id: 'calm', label: 'Calm & Soothing' },
  { id: 'empathetic', label: 'Empathetic' },
  { id: 'energetic', label: 'Energetic Host' },
];

const QUICK_VOICE_PROMPTS = [
  { label: 'Hindi Greeting', prompt: 'नमस्ते! कृपया अपना परिचय दें और बताएं आप मेरी क्या मदद कर सकती हैं?', langCode: 'hi-IN', subMode: 'hindi' as const },
  { label: 'Hinglish Dialogue', prompt: 'Hello, aaj ₹999 ka Pro plan aur voice quality ke baare mein short mein batao.', langCode: 'en-IN', subMode: 'hinglish' as const },
  { label: 'English Briefing', prompt: 'Explain quantum computing simply in two clear sentences.', langCode: 'en-US', subMode: 'english' as const },
];

interface ConversationTurn {
  id: string;
  role: 'user' | 'model';
  content: string;
  captionText?: string;
  captionLang?: SubtitleLanguage;
  promptLang?: PromptLanguage;
  latencyMs?: number;
  providerUsed?: string;
}

export const VoiceChatModal: React.FC<VoiceChatModalProps> = ({
  isOpen,
  onClose,
  onSwitchToChatMode,
  onSendMessage,
  onAddVoiceTurn,
  sessionMessages = [],
  currentMode,
  activeSessionTitle,
  defaultVoice = 'Kore',
  getAuthHeaders,
  creditBalance,
  onCreditsUpdated,
  isFirebaseSignedIn = false,
  subtitlesEnabled,
  subtitleLanguage,
  onUpdateSubtitlePrefs,
  onDailyUsageUpdated,
}) => {
  const {
    voiceGender,
    voiceId: sharedVoiceId,
    provider: sharedProvider,
    voiceOutputMode,
    isLoadingAudio,
    isSpeaking,
    isPaused: isSpeechPaused,
    isMuted: isSpeechMuted,
    isPreviewing: sharedPreviewingGender,
    activeProviderUsed: sharedProviderUsed,
    activeModelUsed: sharedModelUsed,
    activeTier,
    ttsError,
    fallbackNotice,
    canRetryAudio,
    quotaResetEstimate,
    playbackProgress,
    speak: speakNeural,
    previewVoice: previewNeural,
    setVoiceGender: setSharedVoiceGender,
    setCustomVoiceProfile,
    pause: pauseSpeech,
    resume: resumeSpeech,
    stop: stopNeuralSpeech,
    toggleMute: toggleSpeechMute,
    setVoiceOutputMode,
    dismissFallbackPrompt,
    retryAudio,
    syncHealthSnapshot,
    unlock: unlockSpeech,
    clearError: clearSpeechError,
    setRate,
  } = useNeuralVoice();

  // Voice Catalog & Provider State (Strictly genuinely active providers only)
  const [voiceModels, setVoiceModels] = useState<VoiceModelInfo[]>([]);
  const [voiceProviders, setVoiceProviders] = useState<VoiceProviderStatus[]>([]);
  const [voiceHealth, setVoiceHealth] = useState<any>(null);
  const [isCheckingHealth, setIsCheckingHealth] = useState(false);
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>(sharedVoiceId || 'gemini:Kore');
  const [selectedProvider, setSelectedProvider] = useState<VoiceProviderId>(sharedProvider || 'gemini');

  // Voice Settings State
  const [selectedLang, setSelectedLang] = useState('en-IN');
  const [selectedAccent, setSelectedAccent] = useState('Indian');
  const [selectedGender, setSelectedGender] = useState<VoiceGender>(voiceGender || 'female');
  const [selectedTone, setSelectedTone] = useState<VoiceEmotionTone>('warm');
  const [speechSpeed, setSpeechSpeed] = useState(1.0);
  const [speechPitch, setSpeechPitch] = useState(1.0);
  const [speechVolume, setSpeechVolume] = useState(1.0);
  const [autoLanguageDetect, setAutoLanguageDetect] = useState(true);
  const [autoPunctuation, setAutoPunctuation] = useState(true);
  const [isAutoSpeakEnabled, setIsAutoSpeakEnabled] = useState(true);
  const [handsFreeLoop, setHandsFreeLoop] = useState(true);
  const [silenceTimeoutMs, setSilenceTimeoutMs] = useState<number>(1300);

  // Panels & Filters
  const [activeDrawer, setActiveDrawer] = useState<'none' | 'settings' | 'library'>('none');
  const [voiceSearch, setVoiceSearch] = useState('');
  const [voiceGenderFilter, setVoiceGenderFilter] = useState<'all' | 'female' | 'male'>('all');
  const [voiceLangFilter, setVoiceLangFilter] = useState<'all' | 'hindi' | 'english'>('all');
  const [previewingVoiceId, setPreviewingVoiceId] = useState<string | null>(null);
  const [prefsSavedToast, setPrefsSavedToast] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [isMuted, setIsMuted] = useState(false);

  const [showTypeBar, setShowTypeBar] = useState(false);
  const [typedPrompt, setTypedPrompt] = useState('');
  const [currentStatus, setCurrentStatus] = useState<'idle' | 'listening' | 'processing' | 'speaking'>('idle');
  const [lastResponseLatencyMs, setLastResponseLatencyMs] = useState<number | null>(null);
  const [activeProviderUsed, setActiveProviderUsed] = useState<string>('');

  // Multi-Turn Spoken Conversation History
  const [conversationTurns, setConversationTurns] = useState<ConversationTurn[]>([]);

  // Real-time Subtitle & Caption Engine States (Strictly OFF by default unless user explicitly enables)
  const storedSubPrefs = useMemo(() => readStoredSubtitlePreferences(), []);
  const [isCaptionsEnabled, setIsCaptionsEnabled] = useState<boolean>(
    typeof subtitlesEnabled === 'boolean' ? subtitlesEnabled : storedSubPrefs.enabled
  );
  const [captionFontSize, setCaptionFontSize] = useState<'sm' | 'md' | 'lg'>('md');
  const [captionMode, setCaptionMode] = useState<SubtitleLanguage | 'auto'>(
    subtitleLanguage || storedSubPrefs.language || 'english'
  );
  const [detectedPromptLang, setDetectedPromptLang] = useState<PromptLanguage>('english');
  const [activeCaptionLang, setActiveCaptionLang] = useState<SubtitleLanguage>('english');
  const [liveCaptionText, setLiveCaptionText] = useState<string>('');
  const [viewTranscriptMode, setViewTranscriptMode] = useState<'subtitle' | 'spoken'>('subtitle');

  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (typeof subtitlesEnabled === 'boolean') {
      setIsCaptionsEnabled(subtitlesEnabled);
    }
  }, [subtitlesEnabled]);

  useEffect(() => {
    if (subtitleLanguage) {
      setCaptionMode(subtitleLanguage);
    }
  }, [subtitleLanguage]);

  // Keep modal gender/voice synced cleanly with global neural voice state
  useEffect(() => {
    setSelectedGender(voiceGender);
    if (sharedVoiceId) setSelectedVoiceId(sharedVoiceId);
    if (sharedProvider) setSelectedProvider(sharedProvider);
  }, [voiceGender, sharedVoiceId, sharedProvider]);

  useEffect(() => {
    if (sharedProviderUsed) {
      setActiveProviderUsed(sharedProviderUsed);
    }
  }, [sharedProviderUsed]);

  useEffect(() => {
    if (!isLoadingAudio && !isSpeaking && !sharedPreviewingGender) {
      setPreviewingVoiceId(null);
    }
  }, [isLoadingAudio, isSpeaking, sharedPreviewingGender]);

  const loadVoiceHealth = useCallback(async (probe = false) => {
    setIsCheckingHealth(true);
    try {
      const res = await fetch(`/api/voice/health${probe ? '?probe=true' : ''}`);
      if (res.ok) {
        const data = await res.json();
        setVoiceHealth(data);
        syncHealthSnapshot(data, { probed: probe });
      }
    } catch {}
    finally {
      setIsCheckingHealth(false);
    }
  }, [syncHealthSnapshot]);

  // Load genuine voice catalog, health status & saved preferences on open
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const loadVoiceCatalogAndPrefs = async () => {
      try {
        const [modelsRes, healthRes] = await Promise.all([
          fetch('/api/voice/models'),
          fetch('/api/voice/health'),
        ]);
        if (modelsRes.ok && !cancelled) {
          const data = await modelsRes.json();
          if (Array.isArray(data.models)) setVoiceModels(data.models);
          if (Array.isArray(data.providers)) setVoiceProviders(data.providers);
        }
        if (healthRes.ok && !cancelled) {
          const hData = await healthRes.json();
          setVoiceHealth(hData);
          syncHealthSnapshot(hData, { probed: false });
        }
      } catch {}

      try {
        const headers = getAuthHeaders ? await getAuthHeaders() : {};
        const prefRes = await fetch('/api/voice/preferences', { headers });
        if (prefRes.ok && !cancelled) {
          const prefData = await prefRes.json();
          const p = prefData.preferences;
          if (p) {
            if (p.language) setSelectedLang(p.language);
            if (p.accent) setSelectedAccent(p.accent);
            if (p.tone) setSelectedTone(p.tone);
            if (typeof p.speed === 'number') setSpeechSpeed(p.speed);
            if (typeof p.pitch === 'number') setSpeechPitch(p.pitch);
            if (typeof p.volume === 'number') setSpeechVolume(p.volume);
            if (typeof p.autoLanguageDetect === 'boolean') setAutoLanguageDetect(p.autoLanguageDetect);
            if (typeof p.autoPunctuation === 'boolean') setAutoPunctuation(p.autoPunctuation);
            if (typeof p.autoPlay === 'boolean') setIsAutoSpeakEnabled(p.autoPlay);
            if (typeof p.subtitlesEnabled === 'boolean') {
              setIsCaptionsEnabled(p.subtitlesEnabled);
              const subLang: SubtitleLanguagePref =
                p.subtitleLanguage === 'hindi' ||
                p.subtitleLanguage === 'hinglish' ||
                p.subtitleLanguage === 'english' ||
                p.subtitleLanguage === 'auto'
                  ? p.subtitleLanguage
                  : 'english';
              setCaptionMode(subLang);
              persistSubtitlePreferences({
                enabled: p.subtitlesEnabled,
                language: subLang,
                updatedAt: p.updatedAt || Date.now(),
              });
            }
          }
        }
      } catch {}
    };

    void loadVoiceCatalogAndPrefs();
    return () => {
      cancelled = true;
    };
  }, [isOpen, getAuthHeaders, syncHealthSnapshot]);

  // Synchronize conversation context from active session ONLY when modal opens
  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;

    if (justOpened && sessionMessages && sessionMessages.length > 0) {
      const recent: ConversationTurn[] = sessionMessages
        .slice(-12)
        .map((m: any, idx: number) => ({
          id: m.id || `turn-${idx}`,
          role: (m.role === 'model' || m.role === 'assistant' ? 'model' : 'user') as 'user' | 'model',
          content: m.content || '',
          captionText: m.caption?.text || m.content || '',
          captionLang: m.caption?.language || 'english',
          promptLang: m.caption?.promptLanguage || 'english',
        }))
        .filter((m: any) => m.content && !m.content.startsWith('Error:'));
      setConversationTurns(recent);
    }
  }, [isOpen, sessionMessages]);

  // Spoken transcription state
  const [liveTranscript, setLiveTranscript] = useState('');
  const [lastUserSpeech, setLastUserSpeech] = useState('');
  const [lastAiResponse, setLastAiResponse] = useState('');
  const [isAiStreaming, setIsAiStreaming] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);

  // Audio playback & waveform refs
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const analyserCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);

  const chatAbortRef = useRef<AbortController | null>(null);
  const isSubmittingRef = useRef<boolean>(false);
  const isAudioPlayingRef = useRef<boolean>(false);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [conversationTurns, liveTranscript, lastAiResponse]);

  const isValidUserSpeech = (raw: string): boolean => {
    const trimmed = raw.trim();
    if (!trimmed) return false;
    const letterCount = (trimmed.match(/[\p{L}\p{N}]/gu) || []).length;
    if (letterCount < 2) return false;
    if (/^(uh|um|ah|mm|hmm|eh|er|shh|psst|ha|oops|tsk)[.?!]*$/i.test(trimmed)) return false;
    return true;
  };

  useEffect(() => {
    isAudioPlayingRef.current = isSpeaking || isLoadingAudio || currentStatus === 'speaking';
  }, [isSpeaking, isLoadingAudio, currentStatus]);

  const {
    status: speechStatus,
    captureMode,
    isListening,
    startListening,
    stopListening,
    pauseListening,
    resumeListening,
    restartListening,
    error: recognitionError,
    errorDetails,
    audioLevel: speechAudioLevel,
    requestPermission,
    resetError: resetRecognitionError,
  } = useSpeechRecognition({
    lang: selectedLang,
    silenceTimeoutMs,
    onTranscriptChange: (text) => {
      setLiveTranscript(text);
      if (text.trim()) {
        setCurrentStatus('listening');
        const detection = detectPromptLanguage(text, selectedLang);
        setDetectedPromptLang(detection.detectedLanguage);
        if (captionMode === 'auto') {
          setActiveCaptionLang(detection.targetSubtitleLanguage);
        }
      }
    },
    onFinalTranscript: (text) => {
      if (isAudioPlayingRef.current || isAiStreaming || isSubmittingRef.current) {
        return;
      }
      if (isValidUserSpeech(text)) {
        void handleSendSpokenPrompt(text);
      }
    },
  });

  useEffect(() => {
    setRate(speechSpeed);
  }, [speechSpeed, setRate]);

  // Dual-Mirror Harmonic Spectrum Visualizer (uses hook audioLevel so no competing getUserMedia stream locks Android Chrome mic)
  useEffect(() => {
    if (!isOpen) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let phase = 0;

    const render = () => {
      phase += 0.06;
      const width = canvas.width;
      const height = canvas.height;
      ctx.clearRect(0, 0, width, height);

      let energy = 0.16;
      if (isListening && !isMuted) {
        energy = Math.max(0.24, 0.28 + speechAudioLevel * 1.9);
      } else if (isSpeaking || currentStatus === 'speaking') {
        energy = 0.82 + Math.sin(phase * 3.5) * 0.35;
      } else if (isAiStreaming || currentStatus === 'processing' || speechStatus === 'processing') {
        energy = 0.55 + Math.cos(phase * 4) * 0.2;
      }

      const bars = 40;
      const barWidth = 4;
      const gap = (width - bars * barWidth) / (bars + 1);

      for (let i = 0; i < bars; i++) {
        const x = gap + i * (barWidth + gap);
        const distFromCenter = Math.abs(i - (bars - 1) / 2) / (bars / 2);
        const bellCurve = Math.exp(-distFromCenter * distFromCenter * 2.2);

        const wave = Math.sin(phase * 2.8 + i * 0.32) * 14 * energy * bellCurve;
        const barHeight = Math.max(4, Math.min(height - 6, 38 * energy * bellCurve + wave));
        const y = (height - barHeight) / 2;

        const gradient = ctx.createLinearGradient(0, y, 0, y + barHeight);
        if (isSpeaking || currentStatus === 'speaking') {
          gradient.addColorStop(0, '#38BDF8');
          gradient.addColorStop(0.5, '#818CF8');
          gradient.addColorStop(1, '#C084FC');
        } else if (isListening && !isMuted) {
          gradient.addColorStop(0, '#22D3EE');
          gradient.addColorStop(0.5, '#34D399');
          gradient.addColorStop(1, '#3B82F6');
        } else if (currentStatus === 'processing' || speechStatus === 'processing') {
          gradient.addColorStop(0, '#38BDF8');
          gradient.addColorStop(1, '#A855F7');
        } else {
          gradient.addColorStop(0, '#334155');
          gradient.addColorStop(1, '#1E293B');
        }

        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barHeight, 2);
        ctx.fill();
      }

      animationFrameRef.current = requestAnimationFrame(render);
    };

    render();
    return () => {
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
    };
  }, [isOpen, isListening, isSpeaking, isMuted, isAiStreaming, currentStatus, speechStatus, speechAudioLevel]);

  const stopAllAudioPlayback = useCallback(() => {
    isAudioPlayingRef.current = false;
    setPreviewingVoiceId(null);
    stopNeuralSpeech();
  }, [stopNeuralSpeech]);

  const startListeningRef = useRef(startListening);
  const stopListeningRef = useRef(stopListening);
  const stopAllAudioPlaybackRef = useRef(stopAllAudioPlayback);
  useEffect(() => {
    startListeningRef.current = startListening;
    stopListeningRef.current = stopListening;
    stopAllAudioPlaybackRef.current = stopAllAudioPlayback;
  }, [startListening, stopListening, stopAllAudioPlayback]);

  useEffect(() => {
    if (isOpen) {
      if (!isMobileBrowser() && typeof navigator !== 'undefined' && (navigator as any).permissions?.query) {
        (navigator as any).permissions
          .query({ name: 'microphone' })
          .then(async (res: any) => {
            if (res.state === 'granted') {
              const started = await startListeningRef.current('');
              setCurrentStatus(started ? 'listening' : 'idle');
            } else {
              setCurrentStatus('idle');
            }
          })
          .catch(() => setCurrentStatus('idle'));
      } else {
        setCurrentStatus('idle');
      }
    } else {
      if (chatAbortRef.current) {
        chatAbortRef.current.abort();
        chatAbortRef.current = null;
      }
      stopAllAudioPlaybackRef.current();
      void stopListeningRef.current();
      setCurrentStatus('idle');
      setLiveTranscript('');
      setLiveCaptionText('');
      setMicError(null);
      setVoiceError(null);
    }
  }, [isOpen]);

  // Real Neural Streaming PCM / WAV Playback Engine (No Browser SpeechSynthesis Simulation)
  const playAudioSpeech = useCallback(
    async (rawText: string, langToUse: string, onEnd?: () => void) => {
      stopAllAudioPlayback();
      setVoiceError(null);
      isAudioPlayingRef.current = true;
      stopListening();

      const hasDevanagari = /[\u0900-\u097F]/.test(rawText);
      const isHindi = hasDevanagari || langToUse.startsWith('hi');
      const resolvedLang = isHindi ? 'hi-IN' : langToUse;

      if (!rawText.trim() || isSpeechMuted) {
        isAudioPlayingRef.current = false;
        setCurrentStatus('idle');
        onEnd?.();
        return;
      }

      speakNeural(`voice-${Date.now()}`, rawText, {
        lang: resolvedLang,
        tone: selectedTone,
        speed: speechSpeed,
        pitch: speechPitch,
        volume: speechVolume,
        accent: selectedAccent,
        autoPunctuation,
        voiceIdOverride: selectedVoiceId,
        providerOverride: selectedProvider,
        genderOverride: selectedGender,
        getAuthHeaders,
        onCreditsUpdated,
        onProviderUsed: (providerName) => {
          setActiveProviderUsed(providerName);
        },
        onStart: () => {
          setCurrentStatus('speaking');
        },
        onEnd: () => {
          isAudioPlayingRef.current = false;
          setCurrentStatus('idle');
          onEnd?.();
        },
        onError: (errMsg) => {
          isAudioPlayingRef.current = false;
          setCurrentStatus('idle');
          setVoiceError(errMsg);
        },
      });
    },
    [
      autoPunctuation,
      getAuthHeaders,
      isSpeechMuted,
      onCreditsUpdated,
      selectedAccent,
      selectedGender,
      selectedProvider,
      selectedTone,
      selectedVoiceId,
      speakNeural,
      speechPitch,
      speechSpeed,
      speechVolume,
      stopAllAudioPlayback,
      stopListening,
    ]
  );

  const handleSwitchGender = useCallback(
    (gender: VoiceGender) => {
      unlockSpeech();
      const profile = KYRON_VOICE_PROFILES[gender];
      setSelectedGender(gender);
      setSelectedVoiceId(profile.voiceId);
      setSelectedProvider(profile.provider);
      setVoiceError(null);
      setSharedVoiceGender(gender, {
        getAuthHeaders,
        isFirebaseSignedIn,
        tone: selectedTone,
        speed: speechSpeed,
      });
    },
    [
      getAuthHeaders,
      isFirebaseSignedIn,
      selectedTone,
      setSharedVoiceGender,
      speechSpeed,
      unlockSpeech,
    ]
  );

  // Preview any active voice card from Voice Library
  const handlePreviewVoiceModel = async (model: VoiceModelInfo) => {
    if (previewingVoiceId === model.id) {
      stopAllAudioPlayback();
      return;
    }
    setVoiceError(null);
    setPreviewingVoiceId(model.id);
    previewNeural(model.gender, {
      tone: selectedTone,
      speed: speechSpeed,
      volume: speechVolume,
      voiceIdOverride: model.id,
    });
  };

  // Persist user's preferred voice and settings to backend API & Firestore
  const handleSavePreferences = async (
    overrideVoiceId?: string,
    overrideProvider?: VoiceProviderId,
    overrideSubEnabled?: boolean,
    overrideSubLang?: SubtitleLanguagePref
  ) => {
    const resolvedSubEnabled =
      typeof overrideSubEnabled === 'boolean' ? overrideSubEnabled : isCaptionsEnabled;
    const resolvedSubLang: SubtitleLanguagePref =
      overrideSubLang || (captionMode === 'auto' ? 'auto' : captionMode) || 'english';

    persistSubtitlePreferences({
      enabled: resolvedSubEnabled,
      language: resolvedSubLang,
      updatedAt: Date.now(),
    });

    const payload = {
      userId: 'current',
      preferredVoiceId: overrideVoiceId || selectedVoiceId,
      preferredProvider: overrideProvider || selectedProvider,
      language: selectedLang,
      accent: selectedAccent,
      gender: selectedGender,
      tone: selectedTone,
      speed: speechSpeed,
      pitch: speechPitch,
      volume: speechVolume,
      autoLanguageDetect,
      autoPunctuation,
      autoPlay: isAutoSpeakEnabled,
      subtitlesEnabled: resolvedSubEnabled,
      subtitleLanguage: resolvedSubLang,
      updatedAt: Date.now(),
    };

    try {
      const headers = getAuthHeaders ? await getAuthHeaders() : {};
      if (isFirebaseSignedIn) {
        await Promise.allSettled([
          fetch('/api/voice/preferences', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify(payload),
          }),
          saveVoicePreferencesToFirestore(payload),
        ]);
        setPrefsSavedToast('Voice preferences saved to your cloud profile!');
      } else {
        setPrefsSavedToast('Applied for this session. Sign in with Google to save permanently.');
      }
      setTimeout(() => setPrefsSavedToast(null), 2600);
    } catch {
      setPrefsSavedToast('Applied locally.');
      setTimeout(() => setPrefsSavedToast(null), 2200);
    }
  };

  const handleSelectVoiceFromLibrary = async (model: VoiceModelInfo) => {
    setSelectedVoiceId(model.id);
    setSelectedProvider(model.provider);
    setSelectedGender(model.gender);
    setCustomVoiceProfile(model.id, model.provider, model.gender);
    if (model.accent) setSelectedAccent(model.accent);
    await handleSavePreferences(model.id, model.provider);
  };

  const handleSendSpokenPrompt = useCallback(
    async (textToSend: string, overrideLangCode?: string, overrideSubMode?: SubtitleLanguage | 'auto') => {
      const query = textToSend.trim();
      if (!query || isSubmittingRef.current) return;

      // Explicit voice/text subtitle command check (e.g., "Subtitles on", "Turn off subtitles", "Subtitles on in Hinglish")
      const subCmd = parseSubtitleCommand(query);
      if (subCmd.matched) {
        const nextEnabled = Boolean(subCmd.enabled);
        const nextLang: SubtitleLanguagePref =
          subCmd.language || (captionMode === 'auto' ? 'english' : captionMode) || 'english';
        const replyText =
          subCmd.replyMessage ||
          (nextEnabled ? 'Subtitles are now ON.' : 'Subtitles are now OFF.');
        setIsCaptionsEnabled(nextEnabled);
        setCaptionMode(nextLang);
        persistSubtitlePreferences({
          enabled: nextEnabled,
          language: nextLang,
          updatedAt: Date.now(),
        });
        onUpdateSubtitlePrefs?.({ enabled: nextEnabled, language: nextLang });
        void handleSavePreferences(undefined, undefined, nextEnabled, nextLang);

        const turnId = `voice-${Date.now()}`;
        setLastUserSpeech(query);
        setLiveTranscript('');
        setLiveCaptionText('');
        setLastAiResponse(replyText);
        setConversationTurns((prev) => [
          ...prev,
          { id: `${turnId}-u`, role: 'user', content: query, promptLang: 'english' },
          {
            id: `${turnId}-m`,
            role: 'model',
            content: replyText,
            promptLang: 'english',
          },
        ]);
        onAddVoiceTurn?.(query, replyText, undefined);
        if (isAutoSpeakEnabled) {
          setCurrentStatus('speaking');
          void playAudioSpeech(replyText, 'en-IN', () => setCurrentStatus('idle'));
        }
        return;
      }

      isSubmittingRef.current = true;
      setVoiceError(null);

      if (chatAbortRef.current) {
        chatAbortRef.current.abort();
      }
      const chatController = new AbortController();
      chatAbortRef.current = chatController;

      stopAllAudioPlayback();
      stopListening();

      const langUsed = overrideLangCode || selectedLang;
      const effectiveSubtitlesOn = isCaptionsEnabled === true;
      const capModeUsed = effectiveSubtitlesOn ? (overrideSubMode ?? captionMode) : 'none';

      const detection = detectPromptLanguage(query, langUsed);
      const promptLang = detection.detectedLanguage;
      const targetSubLang =
        capModeUsed === 'auto'
          ? detection.targetSubtitleLanguage
          : capModeUsed === 'none'
          ? 'english'
          : capModeUsed;

      setDetectedPromptLang(promptLang);
      setActiveCaptionLang(targetSubLang);
      setLastUserSpeech(query);
      setLiveTranscript('');
      setLiveCaptionText('');
      setLastAiResponse('');
      setCurrentStatus('processing');
      setIsAiStreaming(true);

      const reqStart = performance.now();
      let firstTokenMs: number | null = null;

      let effectiveLang = langUsed;
      if (autoLanguageDetect) {
        if (promptLang === 'hindi' || promptLang === 'hinglish') {
          effectiveLang = 'hi-IN';
        } else if (promptLang === 'english') {
          effectiveLang = langUsed === 'en-IN' ? 'en-IN' : 'en-US';
        }
      }

      try {
        const outboundMessages = conversationTurns.map((turn) => ({
          role: turn.role,
          content: turn.content,
        }));
        outboundMessages.push({ role: 'user' as const, content: query });

        const authHdrs = getAuthHeaders ? await getAuthHeaders().catch(() => ({})) : {};
        let voiceSessionHdr = 'kyron_ws_default_session';
        try {
          const stored = localStorage.getItem('kyron_workspace_session_id');
          if (stored && /^[a-zA-Z0-9_-]{12,64}$/.test(stored)) {
            voiceSessionHdr = stored;
          }
        } catch {}

        const response = await fetch('/api/chat', {
          method: 'POST',
          headers: {
            ...authHdrs,
            'X-Kyron-Session-Id': voiceSessionHdr,
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
          },
          body: JSON.stringify({
            messages: outboundMessages,
            mode: currentMode,
            isVoice: true,
            subtitlesEnabled: effectiveSubtitlesOn,
            captionLanguage: capModeUsed,
            sessionId: `voice-${voiceSessionHdr}`,
          }),
          signal: chatController.signal,
        });

        if (!response.ok) {
          const errData = await response.json().catch(() => ({}));
          throw new Error(errData.error || 'Server error');
        }

        const reader = response.body?.getReader();
        if (!reader) throw new Error('No stream');

        const decoder = new TextDecoder();
        let buffer = '';
        let accumulated = '';
        let receivedServerCaption = '';
        let latestDailyUsage: DailyUsageSummary | undefined;

        const processVoiceSseLine = (line: string) => {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data: ')) return;
          const dataStr = trimmed.slice(6);
          if (dataStr === '[DONE]') return;

          let parsed: any = null;
          try {
            parsed = JSON.parse(dataStr);
          } catch {
            return;
          }

          if (parsed.type === 'chunk' && parsed.text) {
            if (firstTokenMs === null) {
              firstTokenMs = Math.max(1, Math.round(performance.now() - reqStart));
              setLastResponseLatencyMs(firstTokenMs);
            }
            accumulated += parsed.text;
            setLastAiResponse(accumulated);

            if (effectiveSubtitlesOn) {
              setLiveCaptionText(accumulated);
            }
          } else if (parsed.type === 'caption') {
            if (effectiveSubtitlesOn && parsed.text) {
              receivedServerCaption = parsed.text;
              setLiveCaptionText(parsed.text);
              if (parsed.captionLanguage) setActiveCaptionLang(parsed.captionLanguage);
              if (parsed.detectedLanguage) setDetectedPromptLang(parsed.detectedLanguage);
            }
          } else if (parsed.type === 'usage' && parsed.dailyUsage) {
            latestDailyUsage = parsed.dailyUsage;
            onDailyUsageUpdated?.(parsed.dailyUsage);
          } else if (parsed.type === 'error') {
            throw new Error(parsed.error || 'Voice stream failed');
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) {
            processVoiceSseLine(line);
          }
        }

        buffer += decoder.decode();
        if (buffer.trim()) {
          for (const line of buffer.split('\n')) {
            processVoiceSseLine(line);
          }
        }

        if (!accumulated.trim()) {
          throw new Error('Empty response received from voice AI engine.');
        }

        setIsAiStreaming(false);
        const totalMs = firstTokenMs ?? Math.round(performance.now() - reqStart);
        setLastResponseLatencyMs(totalMs);

        let finalCaptionText = '';
        if (effectiveSubtitlesOn) {
          finalCaptionText = receivedServerCaption;
          const needsSubtitleConversion =
            !finalCaptionText &&
            ((targetSubLang === 'hinglish' && /[\u0900-\u097F]/.test(accumulated)) ||
              (targetSubLang === 'hindi' && !/[\u0900-\u097F]/.test(accumulated)) ||
              (targetSubLang === 'english' && detectPromptLanguage(accumulated).detectedLanguage !== 'english'));

          if (needsSubtitleConversion) {
            try {
              const subRes = await fetch('/api/voice-subtitle', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  spokenText: accumulated,
                  userPrompt: query,
                  targetLanguage: targetSubLang,
                }),
              });
              if (subRes.ok) {
                const subData = await subRes.json();
                if (subData.captionText) {
                  finalCaptionText = subData.captionText;
                  setLiveCaptionText(subData.captionText);
                }
              }
            } catch {}
          }

          if (!finalCaptionText) {
            finalCaptionText = accumulated;
            setLiveCaptionText(accumulated);
          }
        }

        const turnId = `voice-${Date.now()}`;
        setConversationTurns((prev) => [
          ...prev,
          { id: `${turnId}-u`, role: 'user', content: query, promptLang },
          {
            id: `${turnId}-m`,
            role: 'model',
            content: accumulated,
            captionText: effectiveSubtitlesOn ? finalCaptionText : undefined,
            captionLang: effectiveSubtitlesOn ? targetSubLang : undefined,
            promptLang,
            latencyMs: totalMs,
          },
        ]);

        if (onAddVoiceTurn) {
          onAddVoiceTurn(
            query,
            accumulated,
            effectiveSubtitlesOn
              ? {
                  text: finalCaptionText,
                  language: targetSubLang,
                  promptLanguage: promptLang,
                }
              : undefined,
            latestDailyUsage
          );
        } else if (onSendMessage) {
          onSendMessage(query, [], currentMode);
        }

        const onVoiceFinish = async () => {
          if (isOpen && !isMuted && handsFreeLoop) {
            const started = await startListening('');
            setCurrentStatus(started ? 'listening' : 'idle');
          } else {
            setCurrentStatus('idle');
          }
        };

        if (isAutoSpeakEnabled && accumulated.trim()) {
          setCurrentStatus('speaking');
          void playAudioSpeech(accumulated, effectiveLang, () => {
            void onVoiceFinish();
          });
        } else {
          void onVoiceFinish();
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          setLastAiResponse(`Error: ${err.message || 'Could not complete request'}`);
          setVoiceError(err.message || 'Voice conversation request failed.');
        }
        setCurrentStatus('idle');
        setIsAiStreaming(false);
      } finally {
        isSubmittingRef.current = false;
      }
    },
    [
      autoLanguageDetect,
      captionMode,
      conversationTurns,
      currentMode,
      handsFreeLoop,
      isAutoSpeakEnabled,
      isCaptionsEnabled,
      isMuted,
      isOpen,
      onAddVoiceTurn,
      onDailyUsageUpdated,
      onSendMessage,
      onUpdateSubtitlePrefs,
      playAudioSpeech,
      selectedLang,
      startListening,
      stopAllAudioPlayback,
      stopListening,
    ]
  );

  const handleInterrupt = useCallback(async () => {
    unlockSpeech();
    stopAllAudioPlayback();
    setIsMuted(false);
    const started = await startListening('');
    setCurrentStatus(started ? 'listening' : 'idle');
  }, [unlockSpeech, stopAllAudioPlayback, startListening]);

  const handleStopVoiceOutput = useCallback(() => {
    stopAllAudioPlayback();
    setCurrentStatus('idle');
  }, [stopAllAudioPlayback]);

  const handleReplay = useCallback(
    (textToReplay?: string, langHint?: string) => {
      unlockSpeech();
      const targetText = textToReplay || lastAiResponse;
      if (targetText) {
        setCurrentStatus('speaking');
        void playAudioSpeech(targetText, langHint || selectedLang, async () => {
          if (isOpen && !isMuted && handsFreeLoop) {
            const started = await startListening('');
            setCurrentStatus(started ? 'listening' : 'idle');
          } else {
            setCurrentStatus('idle');
          }
        });
      }
    },
    [unlockSpeech, lastAiResponse, selectedLang, playAudioSpeech, isOpen, isMuted, handsFreeLoop, startListening]
  );

  const toggleMic = useCallback(async () => {
    unlockSpeech();
    if (isListening) {
      await stopListening();
      setIsMuted(true);
      setCurrentStatus('idle');
    } else {
      setIsMuted(false);
      setMicError(null);
      resetRecognitionError();
      setLiveTranscript('');
      const started = await startListening('');
      setCurrentStatus(started ? 'listening' : 'idle');
    }
  }, [unlockSpeech, isListening, stopListening, resetRecognitionError, startListening]);

  // Keyboard shortcuts
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const targetTag = (e.target as HTMLElement)?.tagName;
      const isInputFocused = targetTag === 'INPUT' || targetTag === 'TEXTAREA' || targetTag === 'SELECT';
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (!isInputFocused && e.code === 'Space') {
        e.preventDefault();
        if (currentStatus === 'speaking') {
          handleInterrupt();
        } else {
          void toggleMic();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose, currentStatus, handleInterrupt, toggleMic]);

  const filteredVoices = useMemo(() => {
    return voiceModels.filter((m) => {
      if (voiceGenderFilter !== 'all' && m.gender !== voiceGenderFilter) return false;
      if (voiceLangFilter === 'hindi' && !m.isHindiNative && !m.languageCode.startsWith('hi')) return false;
      if (voiceLangFilter === 'english' && !m.languageCode.startsWith('en') && !m.language.toLowerCase().includes('english'))
        return false;
      if (voiceSearch.trim()) {
        const q = voiceSearch.toLowerCase();
        const hay = `${m.name} ${m.providerName} ${m.language} ${m.accent} ${m.style}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [voiceModels, voiceGenderFilter, voiceLangFilter, voiceSearch]);

  const activeVoiceModel = useMemo(
    () => voiceModels.find((m) => m.id === selectedVoiceId) || voiceModels[0],
    [voiceModels, selectedVoiceId]
  );

  const displaySubtitleText = liveCaptionText || lastAiResponse;
  const captionSentences = useMemo(() => {
    if (!displaySubtitleText) return [];
    const matched = displaySubtitleText.match(/[^.!?।\u0964\u0965\n]+[.!?।\u0964\u0965\n]*/g);
    return (matched && matched.length > 0 ? matched : [displaySubtitleText]).map((s) => s.trim()).filter(Boolean);
  }, [displaySubtitleText]);

  if (!isOpen) return null;

  const badgeConfig = getSubtitleBadgeConfig({
    detectedLanguage: detectedPromptLang,
    targetSubtitleLanguage: activeCaptionLang,
    confidence: 1.0,
    reason: '',
  });

  const activeCaptionIdx =
    isSpeaking && captionSentences.length > 1
      ? Math.min(captionSentences.length - 1, Math.floor(playbackProgress * captionSentences.length))
      : -1;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/95 backdrop-blur-2xl flex flex-col items-center justify-between p-3 sm:p-5 text-slate-100 select-none animate-in fade-in duration-200">
      {/* Top Studio Header */}
      <header className="w-full max-w-4xl flex items-center justify-between gap-3 border-b border-slate-800/80 pb-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <KyronLogo size={36} animated={true} />
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm sm:text-base font-bold text-white tracking-tight font-display truncate">
                KYRON Voice Studio
              </h2>
              <span className="text-xs text-slate-500 hidden sm:inline">·</span>
              <span className="text-xs text-cyan-300 font-medium hidden sm:inline truncate">
                {activeVoiceModel ? activeVoiceModel.name.split('—')[0].trim() : 'Neural HD'}
              </span>
              {voiceOutputMode === 'text_only' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-800 border border-slate-700 text-[10px] font-medium text-slate-300">
                  Text Only
                </span>
              ) : (voiceOutputMode === 'browser' || activeTier === 'tertiary_browser_local') && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-[10px] font-medium text-emerald-300">
                  Browser Voice (Free)
                </span>
              )}
              <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-[10px] font-medium text-emerald-300">
                <span>Free Voice Mode</span>
              </span>
            </div>
            <p className="text-xs text-slate-400 truncate">
              {voiceOutputMode === 'text_only'
                ? 'Text Only mode active — spoken audio output disabled'
                : activeTier === 'tertiary_browser_local' || voiceOutputMode === 'browser'
                ? `Active Output: Browser Voice (Free)${sharedModelUsed ? ` • ${sharedModelUsed}` : ''}`
                : activeProviderUsed
                ? `Active Voice Engine: ${activeProviderUsed}${sharedModelUsed ? ` (${sharedModelUsed})` : ''}`
                : activeSessionTitle
                ? `Synced to ${activeSessionTitle}`
                : 'Low-latency multilingual Hindi, Hinglish & English neural voice'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Voice Library Browser Toggle */}
          <button
            type="button"
            onClick={() => setActiveDrawer((prev) => (prev === 'library' ? 'none' : 'library'))}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeDrawer === 'library'
                ? 'bg-violet-600 border-violet-500 text-white'
                : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
            }`}
            title="Browse Active Voice Models & Previews"
          >
            <Library className="w-3.5 h-3.5 text-violet-300" />
            <span className="hidden sm:inline">Voices ({voiceModels.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const nextEnabled = !isCaptionsEnabled;
              const nextLang: SubtitleLanguagePref =
                captionMode === 'auto' ? 'english' : captionMode;
              setIsCaptionsEnabled(nextEnabled);
              persistSubtitlePreferences({
                enabled: nextEnabled,
                language: nextLang,
                updatedAt: Date.now(),
              });
              onUpdateSubtitlePrefs?.({ enabled: nextEnabled, language: nextLang });
              void handleSavePreferences(undefined, undefined, nextEnabled, nextLang);
            }}
            className={`px-2 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer ${
              isCaptionsEnabled
                ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
            }`}
            title={isCaptionsEnabled ? 'Turn Subtitles OFF' : 'Turn Subtitles ON'}
          >
            <Subtitles className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{isCaptionsEnabled ? 'CC ON' : 'CC OFF'}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveDrawer((prev) => (prev === 'settings' ? 'none' : 'settings'))}
            className={`p-2 rounded-lg border transition-colors cursor-pointer ${
              activeDrawer === 'settings'
                ? 'bg-indigo-600 border-indigo-500 text-white'
                : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
            }`}
            title="Advanced Voice Controls"
          >
            <Settings2 className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg bg-slate-900 border border-slate-800 hover:bg-slate-800 text-slate-400 hover:text-white transition-colors cursor-pointer"
            title="Close Voice Studio (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Save Feedback Banner */}
      {prefsSavedToast && (
        <div className="w-full max-w-2xl mt-2 px-3.5 py-2 rounded-xl bg-emerald-950/80 border border-emerald-500/40 text-emerald-300 text-xs flex items-center gap-2 shrink-0">
          <Check className="w-3.5 h-3.5 shrink-0" />
          <span>{prefsSavedToast}</span>
        </div>
      )}

      {/* Voice Library Browser Drawer */}
      {activeDrawer === 'library' && (
        <div className="w-full max-w-3xl max-h-[58dvh] overflow-y-auto bg-slate-900/95 border border-slate-800 rounded-2xl p-4 shadow-2xl my-2 backdrop-blur-md z-30 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                <Library className="w-3.5 h-3.5 text-violet-400" />
                <span>Verified Active Voice Models ({filteredVoices.length})</span>
              </h3>
              <p className="text-[11px] text-slate-400">
                Only genuinely configured speech providers are shown. Preview any voice and save your preference.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveDrawer('none')}
              className="text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              Done
            </button>
          </div>

          {/* Search & Filters */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={voiceSearch}
                onChange={(e) => setVoiceSearch(e.target.value)}
                placeholder="Search voice name, Hindi, accent, provider..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
              />
            </div>

            <div className="flex items-center bg-slate-950 border border-slate-800 rounded-xl p-0.5 text-[11px]">
              {(['all', 'female', 'male'] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setVoiceGenderFilter(g)}
                  className={`px-2.5 py-1 rounded-lg capitalize cursor-pointer ${
                    voiceGenderFilter === g ? 'bg-violet-600 text-white font-semibold' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>

            <div className="flex items-center bg-slate-950 border border-slate-800 rounded-xl p-0.5 text-[11px]">
              {(['all', 'hindi', 'english'] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => setVoiceLangFilter(l)}
                  className={`px-2.5 py-1 rounded-lg capitalize cursor-pointer ${
                    voiceLangFilter === l ? 'bg-cyan-600 text-white font-semibold' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {l === 'hindi' ? 'Hindi / Indian' : l}
                </button>
              ))}
            </div>
          </div>

          {/* Active Voice Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {filteredVoices.map((model) => {
              const isSelected = selectedVoiceId === model.id;
              const isPreviewing = previewingVoiceId === model.id;
              return (
                <div
                  key={model.id}
                  className={`p-3 rounded-xl border transition-all flex flex-col justify-between gap-2 ${
                    isSelected
                      ? 'bg-indigo-950/40 border-cyan-500/80 ring-1 ring-cyan-500/30'
                      : 'bg-slate-950/80 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-bold text-white">{model.name}</h4>
                        <p className="text-[11px] text-cyan-300/90 font-medium">
                          {model.providerName} · {model.language}
                        </p>
                      </div>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 capitalize">
                        {model.gender}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">{model.style}</p>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-[10px] text-slate-400">
                      <span>Accent: {model.accent}</span>
                      {model.supportsStreaming && (
                        <>
                          <span>·</span>
                          <span className="text-emerald-400">Live PCM Stream</span>
                        </>
                      )}
                      {model.isHindiNative && (
                        <>
                          <span>·</span>
                          <span className="text-amber-300">Hindi Native</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/70">
                    <button
                      type="button"
                      onClick={() => void handlePreviewVoiceModel(model)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                        isPreviewing
                          ? 'bg-rose-600 text-white'
                          : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                      }`}
                    >
                      {isPreviewing ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                      <span>{isPreviewing ? 'Stop' : 'Preview'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleSelectVoiceFromLibrary(model)}
                      className={`px-3 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-emerald-600 text-white'
                          : 'bg-cyan-600 hover:bg-cyan-500 text-white'
                      }`}
                    >
                      {isSelected && <Check className="w-3 h-3" />}
                      <span>{isSelected ? 'Selected' : 'Use Voice'}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* 3-Tier TTS Architecture & Health Diagnostics */}
          <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 text-[11px] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-slate-200">
                3-Tier Speech Engine &amp; Health Status
              </p>
              <button
                type="button"
                onClick={() => void loadVoiceHealth(true)}
                disabled={isCheckingHealth}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 text-[10px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${isCheckingHealth ? 'animate-spin' : ''}`} />
                <span>{isCheckingHealth ? 'Probing...' : 'Check Connection'}</span>
              </button>
            </div>

            {voiceHealth?.tier1Primary && (
              <div className="p-2 rounded-lg bg-slate-900/90 border border-slate-800/90 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-slate-200 font-semibold">
                    Tier 1 (Primary): Gemini TTS ({voiceHealth.tier1Primary.primaryModel})
                  </span>
                  <span
                    className={`font-mono text-[10px] ${
                      voiceHealth.tier1Primary.status === 'healthy'
                        ? 'text-emerald-400'
                        : 'text-amber-400'
                    }`}
                  >
                    {voiceHealth.tier1Primary.status === 'healthy'
                      ? 'HEALTHY'
                      : String(voiceHealth.tier1Primary.status || 'UNKNOWN')
                          .replace(/_/g, ' ')
                          .toUpperCase()}
                  </span>
                </div>
                {(voiceHealth.tier1Primary.diagnosticMessage || voiceHealth.tier1Primary.reason) && (
                  <p className="text-[10px] text-amber-300/95 leading-snug">
                    {voiceHealth.tier1Primary.diagnosticMessage || voiceHealth.tier1Primary.reason}
                  </p>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {voiceProviders.map((prov) => (
                <div key={prov.id} className="flex items-center justify-between gap-2 text-slate-400">
                  <span className="truncate">{prov.displayName}</span>
                  {prov.available ? (
                    <span className="text-emerald-400 font-mono text-[10px] shrink-0">ACTIVE</span>
                  ) : !prov.isEnabled ? (
                    <span className="text-slate-500 font-mono text-[10px] shrink-0">DISABLED</span>
                  ) : (
                    <span className="text-amber-400/90 font-mono text-[10px] shrink-0">
                      Needs {prov.missingEnvVars.join(', ')}
                    </span>
                  )}
                </div>
              ))}
            </div>

            <div className="pt-2 border-t border-slate-800/80 space-y-2">
              <div>
                <p className="font-semibold text-slate-200">Voice Output Mode (Always Free)</p>
                <p className="text-[10px] text-slate-400">
                  Voice Mode is permanently free. If cloud TTS hits a quota limit, KYRON automatically uses Free Browser Voice:
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'premium', label: 'Neural Voice (Auto Free Fallback)' },
                    { id: 'browser', label: 'Browser Voice (Free)' },
                    { id: 'text_only', label: 'Text Only' },
                  ] as const
                ).map((modeOpt) => (
                  <button
                    key={modeOpt.id}
                    type="button"
                    onClick={() => setVoiceOutputMode(modeOpt.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-[10px] font-semibold border cursor-pointer text-left transition-colors ${
                      voiceOutputMode === modeOpt.id
                        ? modeOpt.id === 'premium'
                          ? 'bg-cyan-600/25 border-cyan-500 text-cyan-200'
                          : modeOpt.id === 'browser'
                          ? 'bg-emerald-600/25 border-emerald-500 text-emerald-200'
                          : 'bg-slate-700 border-slate-500 text-white'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    {modeOpt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Advanced Voice Settings Drawer */}
      {activeDrawer === 'settings' && (
        <div className="w-full max-w-3xl max-h-[58dvh] overflow-y-auto bg-slate-900/95 border border-slate-800 rounded-2xl p-4 shadow-2xl my-2 backdrop-blur-md z-30 space-y-3.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-cyan-400" />
              <span>Advanced Voice &amp; Pronunciation Controls</span>
            </h3>
            <button
              type="button"
              onClick={() => void handleSavePreferences()}
              className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save Settings</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {/* Voice Model Dropdown */}
            <div>
              <label className="text-[11px] font-semibold text-slate-300 mb-1 flex items-center gap-1">
                <Volume2 className="w-3.5 h-3.5 text-indigo-400" />
                <span>Preferred Voice Model</span>
              </label>
              <select
                value={selectedVoiceId}
                onChange={(e) => {
                  const chosen = voiceModels.find((m) => m.id === e.target.value);
                  setSelectedVoiceId(e.target.value);
                  if (chosen) setSelectedProvider(chosen.provider);
                }}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
              >
                {voiceModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.providerName})
                  </option>
                ))}
              </select>
            </div>

            {/* Language */}
            <div>
              <label className="text-[11px] font-semibold text-slate-300 mb-1 flex items-center gap-1">
                <Globe className="w-3.5 h-3.5 text-cyan-400" />
                <span>Spoken Language</span>
              </label>
              <select
                value={selectedLang}
                onChange={(e) => {
                  setSelectedLang(e.target.value);
                  if (isListening) {
                    stopListening();
                    setTimeout(() => startListening(''), 180);
                  }
                }}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
              >
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.flag} {lang.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Accent & Tone */}
            <div>
              <label className="text-[11px] font-semibold text-slate-300 mb-1 block">Accent</label>
              <select
                value={selectedAccent}
                onChange={(e) => setSelectedAccent(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
              >
                {ACCENT_OPTIONS.map((a) => (
                  <option key={a} value={a}>
                    {a} Accent
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-300 mb-1 block">Emotional Tone</label>
              <select
                value={selectedTone}
                onChange={(e) => setSelectedTone(e.target.value as VoiceEmotionTone)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
              >
                {TONE_OPTIONS.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Speed Slider */}
            <div>
              <div className="flex items-center justify-between text-[11px] mb-1">
                <span className="font-semibold text-slate-300">Speaking Speed</span>
                <span className="text-cyan-400 font-mono tabular-nums">{speechSpeed.toFixed(2)}x</span>
              </div>
              <input
                type="range"
                min="0.7"
                max="1.5"
                step="0.05"
                value={speechSpeed}
                onChange={(e) => setSpeechSpeed(parseFloat(e.target.value))}
                className="w-full accent-cyan-500 cursor-pointer"
              />
            </div>

            {/* Pitch Slider */}
            <div>
              <div className="flex items-center justify-between text-[11px] mb-1">
                <span className="font-semibold text-slate-300">Voice Pitch</span>
                <span className="text-violet-400 font-mono tabular-nums">{speechPitch.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min="0.75"
                max="1.35"
                step="0.05"
                value={speechPitch}
                onChange={(e) => setSpeechPitch(parseFloat(e.target.value))}
                className="w-full accent-violet-500 cursor-pointer"
              />
            </div>

            {/* Volume Slider */}
            <div>
              <div className="flex items-center justify-between text-[11px] mb-1">
                <span className="font-semibold text-slate-300">Output Volume</span>
                <span className="text-emerald-400 font-mono tabular-nums">{Math.round(speechVolume * 100)}%</span>
              </div>
              <input
                type="range"
                min="0.1"
                max="1.0"
                step="0.05"
                value={speechVolume}
                onChange={(e) => setSpeechVolume(parseFloat(e.target.value))}
                className="w-full accent-emerald-500 cursor-pointer"
              />
            </div>

            {/* Pause Detection Sensitivity */}
            <div>
              <label className="text-[11px] font-semibold text-slate-300 mb-1 block">
                Auto-Send Pause Sensitivity
              </label>
              <div className="grid grid-cols-3 gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800 text-[11px]">
                {[
                  { label: '0.9s', ms: 900 },
                  { label: '1.3s', ms: 1300 },
                  { label: '2.2s', ms: 2200 },
                ].map((opt) => (
                  <button
                    key={opt.ms}
                    type="button"
                    onClick={() => setSilenceTimeoutMs(opt.ms)}
                    className={`py-1 rounded-lg font-medium cursor-pointer ${
                      silenceTimeoutMs === opt.ms ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Subtitle Mode */}
            <div>
              <label className="text-[11px] font-semibold text-slate-300 mb-1 block">Subtitle Language</label>
              <select
                value={captionMode}
                onChange={(e) => {
                  const nextLang = e.target.value as SubtitleLanguage | 'auto';
                  setCaptionMode(nextLang);
                  persistSubtitlePreferences({
                    enabled: isCaptionsEnabled,
                    language: nextLang,
                    updatedAt: Date.now(),
                  });
                  onUpdateSubtitlePrefs?.({ enabled: isCaptionsEnabled, language: nextLang });
                }}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
              >
                <option value="english">English</option>
                <option value="hindi">हिन्दी (Devanagari)</option>
                <option value="hinglish">Hinglish (Latin)</option>
                <option value="auto">Auto Match (1:1)</option>
              </select>
            </div>
          </div>

          {/* Toggles Row */}
          <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-slate-800 text-xs text-slate-300">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={autoLanguageDetect}
                onChange={(e) => setAutoLanguageDetect(e.target.checked)}
                className="accent-cyan-500 rounded"
              />
              <span>Auto Language Detection</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={autoPunctuation}
                onChange={(e) => setAutoPunctuation(e.target.checked)}
                className="accent-cyan-500 rounded"
              />
              <span>Auto Punctuation &amp; Currency Normalization</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={isAutoSpeakEnabled}
                onChange={(e) => setIsAutoSpeakEnabled(e.target.checked)}
                className="accent-cyan-500 rounded"
              />
              <span>Auto Playback</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={handsFreeLoop}
                onChange={(e) => setHandsFreeLoop(e.target.checked)}
                className="accent-cyan-500 rounded"
              />
              <span>Hands-Free Mic Loop</span>
            </label>
          </div>

          <div className="pt-2 border-t border-slate-800 space-y-1.5">
            <span className="text-[11px] font-semibold text-slate-300 block">Voice Output Mode</span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'premium', label: 'Neural Voice (Auto Free Fallback)' },
                  { id: 'browser', label: 'Browser Voice (Free)' },
                  { id: 'text_only', label: 'Text Only' },
                ] as const
              ).map((modeOpt) => (
                <button
                  key={modeOpt.id}
                  type="button"
                  onClick={() => setVoiceOutputMode(modeOpt.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer text-left transition-colors ${
                    voiceOutputMode === modeOpt.id
                      ? modeOpt.id === 'premium'
                        ? 'bg-cyan-600/25 border-cyan-500 text-cyan-200'
                        : modeOpt.id === 'browser'
                        ? 'bg-emerald-600/25 border-emerald-500 text-emerald-200'
                        : 'bg-slate-700 border-slate-500 text-white'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  {modeOpt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Live TTS Configuration & Diagnostic Status */}
          <div className="p-3 rounded-xl bg-slate-950/90 border border-slate-800 text-[11px] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-slate-200">Active TTS Configuration &amp; Health</span>
                {voiceHealth?.tier1Primary && (
                  <span
                    className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${
                      voiceHealth.tier1Primary.status === 'healthy'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    {voiceHealth.tier1Primary.primaryModel}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => void loadVoiceHealth(true)}
                disabled={isCheckingHealth}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 text-[10px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${isCheckingHealth ? 'animate-spin' : ''}`} />
                <span>{isCheckingHealth ? 'Testing TTS...' : 'Check Connection'}</span>
              </button>
            </div>
            {(voiceHealth?.tier1Primary?.diagnosticMessage || voiceHealth?.tier1Primary?.reason) && (
              <p className="text-[11px] text-amber-300/95 leading-snug">
                {voiceHealth.tier1Primary.diagnosticMessage || voiceHealth.tier1Primary.reason}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-slate-400">
              <span>
                Male: <strong className="text-slate-200">Aarav</strong> ({voiceHealth?.tier1Primary?.voices?.aarav || 'gemini:Fenrir'})
              </span>
              <span>
                Female: <strong className="text-slate-200">Kavya</strong> ({voiceHealth?.tier1Primary?.voices?.kavya || 'gemini:Kore'})
              </span>
              <span>
                Quota Reset: <strong className="text-slate-200">{voiceHealth?.tier1Primary?.resetEstimate || 'Midnight UTC'}</strong>
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Main Center Stage */}
      <main className="w-full max-w-3xl flex-1 min-h-0 flex flex-col items-center justify-between py-2 gap-2 overflow-hidden">
        {/* Central Visualizer Core + Spectrum */}
        <div className="flex flex-col items-center shrink-0">
          <div className="relative flex items-center justify-center my-1">
            <div
              className={`absolute -inset-3 rounded-full border border-dashed transition-all duration-500 pointer-events-none ${
                isSpeaking || currentStatus === 'speaking'
                  ? 'border-indigo-400/50 animate-[spin_10s_linear_infinite] scale-105'
                  : isListening && !isMuted
                  ? 'border-cyan-400/50 animate-[spin_14s_linear_infinite] scale-105'
                  : 'border-slate-800/70'
              }`}
            />

            <button
              type="button"
              onClick={() => void toggleMic()}
              className={`w-28 h-28 sm:w-32 sm:h-32 rounded-full flex items-center justify-center transition-all duration-300 cursor-pointer focus:outline-none focus-visible:ring-4 focus-visible:ring-cyan-500/50 ${
                isSpeaking || currentStatus === 'speaking'
                  ? 'bg-gradient-to-tr from-blue-600/35 via-indigo-600/30 to-purple-600/35 ring-2 ring-indigo-400/40 shadow-[0_0_60px_rgba(99,102,241,0.35)] scale-105'
                  : isListening && !isMuted
                  ? 'bg-gradient-to-tr from-cyan-500/35 via-emerald-500/25 to-blue-600/35 ring-2 ring-cyan-400/40 shadow-[0_0_60px_rgba(34,211,238,0.3)] scale-105'
                  : currentStatus === 'processing'
                  ? 'bg-gradient-to-tr from-cyan-600/25 to-indigo-600/25 ring-2 ring-cyan-500/30 animate-pulse'
                  : 'bg-slate-900 border border-slate-800 hover:border-slate-700'
              }`}
              title={isListening ? 'Click to pause microphone (Space)' : 'Click to start speaking (Space)'}
            >
              <div
                className={`w-20 h-20 sm:w-24 sm:h-24 rounded-full flex items-center justify-center transition-all duration-200 ${
                  isSpeaking || currentStatus === 'speaking'
                    ? 'bg-gradient-to-tr from-indigo-500 to-purple-500 text-white'
                    : isListening && !isMuted
                    ? 'bg-gradient-to-tr from-cyan-500 to-emerald-500 text-slate-950'
                    : 'bg-slate-800 text-slate-300'
                }`}
              >
                {isSpeaking || currentStatus === 'speaking' ? (
                  <Volume2 className="w-8 h-8 sm:w-9 sm:h-9 animate-pulse" />
                ) : isListening && !isMuted ? (
                  <Mic className="w-8 h-8 sm:w-9 sm:h-9" />
                ) : currentStatus === 'processing' ? (
                  <RefreshCw className="w-8 h-8 animate-spin text-cyan-400" />
                ) : (
                  <MicOff className="w-8 h-8 sm:w-9 sm:h-9" />
                )}
              </div>
            </button>
          </div>

          {/* Instant Male / Female Voice Selector + Previews (switches live without clearing conversation) */}
          <div className="flex flex-wrap items-center justify-center gap-2 mt-2">
            {(['male', 'female'] as const).map((g) => {
              const profile = KYRON_VOICE_PROFILES[g];
              const isSelected = selectedGender === g;
              const isPrevThis = sharedPreviewingGender === g;
              return (
                <div
                  key={g}
                  className={`flex items-center rounded-xl border transition-all overflow-hidden ${
                    isSelected
                      ? g === 'female'
                        ? 'bg-violet-600/20 border-violet-400/70 shadow-sm'
                        : 'bg-cyan-600/20 border-cyan-400/70 shadow-sm'
                      : 'bg-slate-900/90 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSwitchGender(g)}
                    className="px-3 py-1.5 flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
                    title={profile.tagline}
                  >
                    <User
                      className={`w-3.5 h-3.5 ${
                        isSelected
                          ? g === 'female'
                            ? 'text-violet-300'
                            : 'text-cyan-300'
                          : 'text-slate-400'
                      }`}
                    />
                    <span className={isSelected ? 'text-white' : 'text-slate-300'}>
                      {g === 'male' ? 'Male (Aarav)' : 'Female (Kavya)'}
                    </span>
                    {isSelected && <Check className="w-3 h-3 text-emerald-400" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setVoiceError(null);
                      previewNeural(g, {
                        tone: selectedTone,
                        speed: speechSpeed,
                        volume: speechVolume,
                      });
                    }}
                    className={`px-2.5 py-1.5 border-l text-[11px] font-medium flex items-center gap-1 cursor-pointer transition-colors ${
                      isPrevThis
                        ? 'bg-rose-600 text-white border-rose-500'
                        : 'bg-slate-950/60 hover:bg-slate-800 text-slate-300 border-slate-800'
                    }`}
                    title={`Preview ${profile.label}`}
                    aria-label={`Preview ${profile.label}`}
                  >
                    {isPrevThis && isLoadingAudio ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : isPrevThis ? (
                      <Square className="w-3 h-3 fill-current" />
                    ) : (
                      <Play className="w-3 h-3 fill-current text-cyan-400" />
                    )}
                    <span>{isPrevThis ? 'Stop' : 'Preview'}</span>
                  </button>
                </div>
              );
            })}
          </div>

          <div className="flex items-center gap-2 text-xs font-medium mt-2">
            {isSpeechPaused ? (
              <span className="text-amber-300 flex items-center gap-1.5">
                <Pause className="w-3.5 h-3.5 text-amber-400" />
                <span>KYRON AI voice paused</span>
              </span>
            ) : isLoadingAudio ? (
              <span className="text-cyan-300 flex items-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin" />
                <span>
                  {sharedPreviewingGender
                    ? `Loading ${KYRON_VOICE_PROFILES[sharedPreviewingGender].personaName} preview...`
                    : `Generating natural ${KYRON_VOICE_PROFILES[selectedGender].personaName} voice...`}
                </span>
              </span>
            ) : isSpeaking || currentStatus === 'speaking' ? (
              <span className="text-indigo-300 flex items-center gap-1.5">
                <Radio className="w-3.5 h-3.5 text-indigo-400 animate-pulse" />
                <span>
                  {sharedPreviewingGender
                    ? `Previewing ${KYRON_VOICE_PROFILES[sharedPreviewingGender].personaName}`
                    : `KYRON AI (${KYRON_VOICE_PROFILES[selectedGender].personaName}) is speaking`}
                </span>
              </span>
            ) : isListening && !isMuted ? (
              <span className="text-cyan-300 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>Listening ({silenceTimeoutMs / 1000}s pause auto-send)</span>
              </span>
            ) : isAiStreaming || currentStatus === 'processing' ? (
              <span className="text-sky-300 flex items-center gap-1.5">
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>Thinking...</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => void toggleMic()}
                className="text-cyan-400 hover:text-cyan-300 flex items-center gap-1.5 cursor-pointer"
              >
                <Mic className="w-3.5 h-3.5" />
                <span>
                  {selectedLang === 'hi-IN'
                    ? 'बोलने के लिए टैप करें (या Space दबाएं)'
                    : 'Tap Orb or Press Space to Speak'}
                </span>
              </button>
            )}
          </div>

          <canvas ref={canvasRef} width={520} height={48} className="w-full max-w-md h-10 mt-1" />
        </div>

        {fallbackNotice && !voiceError && !ttsError && (
          <div className="w-full max-w-xl bg-emerald-950/60 border border-emerald-700/60 rounded-xl px-3.5 py-2 text-xs text-emerald-100 flex items-center justify-between gap-2 shrink-0">
            <span className="truncate">{fallbackNotice}</span>
            <button
              type="button"
              onClick={() => {
                clearSpeechError();
                dismissFallbackPrompt();
              }}
              className="text-emerald-300 hover:text-white cursor-pointer shrink-0"
              title="Dismiss"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {(voiceError || ttsError) && (
          <div className="w-full max-w-xl bg-amber-950/75 border border-amber-700/70 rounded-xl px-3.5 py-2.5 text-xs text-amber-100 space-y-2 shrink-0">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
                <div className="space-y-0.5 min-w-0">
                  <p className="leading-relaxed font-medium">{voiceError || ttsError}</p>
                  {quotaResetEstimate && !(voiceError || ttsError || '').includes(quotaResetEstimate) && (
                    <p className="text-[11px] text-amber-300/90">
                      Estimated daily reset: {quotaResetEstimate}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {canRetryAudio && activeTier === 'text_only_fallback' && (
                  <button
                    type="button"
                    onClick={() => {
                      setVoiceError(null);
                      retryAudio();
                    }}
                    className="px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Retry</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setVoiceError(null);
                    clearSpeechError();
                    dismissFallbackPrompt();
                  }}
                  className="text-amber-300 hover:text-white cursor-pointer shrink-0"
                  title="Dismiss"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Genuine Error Alerts (Mic or Voice Synthesis/Quota) */}
        {(micError || recognitionError) && (
          <div className="w-full max-w-xl bg-rose-950/60 border border-rose-800/80 rounded-xl p-3 text-xs text-rose-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-start gap-2 flex-1 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
              <div className="min-w-0">
                <p className="font-semibold">Microphone Access Required</p>
                <p className="text-rose-300/90 mt-0.5">{micError || recognitionError}</p>
                {errorDetails?.solution && <p className="text-[11px] text-amber-200 mt-1">{errorDetails.solution}</p>}
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                unlockSpeech();
                setMicError(null);
                resetRecognitionError();
                const granted = await requestPermission();
                if (granted) {
                  const started = await startListening(liveTranscript);
                  setIsMuted(false);
                  setCurrentStatus(started ? 'listening' : 'idle');
                }
              }}
              className="min-h-[40px] px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-white font-medium rounded-lg text-xs cursor-pointer whitespace-nowrap"
            >
              Grant Access
            </button>
          </div>
        )}

        {/* Live Closed-Captions Stage (Audio-Synchronized Progress & Active Clause Highlight) */}
        {isCaptionsEnabled && (
          <div className="w-full max-w-2xl bg-slate-900/90 border border-slate-800 rounded-2xl overflow-hidden shrink-0 shadow-lg">
            <div className="flex items-center justify-between px-3.5 py-2 border-b border-slate-800/80 text-xs">
              <div className="flex items-center gap-2 text-slate-400">
                <Subtitles className="w-3.5 h-3.5 text-emerald-400" />
                <span className="font-semibold text-slate-200">Live Captions</span>
                <span aria-hidden="true">·</span>
                <span className="text-cyan-300 font-medium">{badgeConfig.captionLabel}</span>
              </div>
              <div className="flex items-center gap-1.5">
                {(['sm', 'md', 'lg'] as const).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => setCaptionFontSize(sz)}
                    className={`px-1.5 py-0.5 rounded text-[11px] cursor-pointer ${
                      captionFontSize === sz
                        ? 'bg-cyan-600 text-white font-semibold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {sz === 'sm' ? 'A-' : sz === 'md' ? 'A' : 'A+'}
                  </button>
                ))}
              </div>
            </div>

            {(isSpeaking || isSpeechPaused) && playbackProgress > 0 && (
              <div className="w-full h-0.5 bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-cyan-400 via-indigo-400 to-violet-400 transition-all duration-150"
                  style={{ width: `${Math.round(playbackProgress * 100)}%` }}
                />
              </div>
            )}

            <div className="px-4 py-2.5 text-center min-h-[48px] flex items-center justify-center bg-slate-950/60">
              {displaySubtitleText ? (
                <p
                  className={`font-medium select-text leading-relaxed ${
                    captionFontSize === 'sm'
                      ? 'text-xs'
                      : captionFontSize === 'lg'
                      ? 'text-base sm:text-lg'
                      : 'text-sm sm:text-base'
                  }`}
                >
                  {activeCaptionIdx >= 0
                    ? captionSentences.map((sentence, idx) => (
                        <span
                          key={idx}
                          className={
                            idx === activeCaptionIdx
                              ? 'text-cyan-200 bg-cyan-500/15 px-1 rounded transition-colors'
                              : idx < activeCaptionIdx
                              ? 'text-slate-400'
                              : 'text-slate-200'
                          }
                        >
                          {sentence}{' '}
                        </span>
                      ))
                    : <span className="text-white">{displaySubtitleText}</span>}
                </p>
              ) : (
                <p className="text-xs text-slate-500">
                  {currentStatus === 'listening'
                    ? 'Speak naturally in Hindi, Hinglish, or English — Indian currency & date normalization active.'
                    : 'Neural streaming voice & synchronized multilingual captions ready.'}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Scrollable Multi-Turn Conversation Feed */}
        <div className="w-full max-w-2xl flex-1 min-h-[100px] bg-slate-900/50 border border-slate-800/80 rounded-2xl p-3 overflow-y-auto space-y-2.5 text-xs sm:text-sm">
          {conversationTurns.length === 0 && !liveTranscript && !lastUserSpeech && !lastAiResponse ? (
            <div className="h-full flex flex-col items-center justify-center gap-3 py-2 text-center">
              <p className="text-xs text-slate-400">Try speaking or test Hindi, Hinglish &amp; English below:</p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {QUICK_VOICE_PROMPTS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => {
                      unlockSpeech();
                      setSelectedLang(item.langCode);
                      void handleSendSpokenPrompt(item.prompt, item.langCode);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-xs text-slate-200 flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3 text-cyan-400" />
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {conversationTurns.map((turn) => (
                <div
                  key={turn.id}
                  className={`flex items-start gap-2.5 ${turn.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-xl px-3 py-2 ${
                      turn.role === 'user'
                        ? 'bg-indigo-600/20 border border-indigo-500/30 text-slate-100'
                        : 'bg-slate-900/90 border border-slate-800 text-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3 mb-0.5 text-[11px] text-slate-400">
                      <span className="font-semibold text-slate-300">
                        {turn.role === 'user' ? 'You' : 'KYRON AI'}
                      </span>
                      <div className="flex items-center gap-2">
                        {turn.role === 'model' && (
                          <button
                            type="button"
                            onClick={() => handleReplay(turn.content, turn.promptLang === 'english' ? 'en-US' : 'hi-IN')}
                            className="text-cyan-400 hover:text-cyan-300 cursor-pointer flex items-center gap-1"
                            title="Replay this voice reply"
                          >
                            <Volume2 className="w-3 h-3" />
                            <span>Play</span>
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="leading-relaxed">
                      {isCaptionsEnabled && turn.role === 'model' && turn.captionText
                        ? turn.captionText
                        : turn.content}
                    </p>
                  </div>
                </div>
              ))}

              {liveTranscript && (
                <div className="flex justify-end">
                  <div className="max-w-[85%] rounded-xl px-3 py-2 bg-cyan-500/15 border border-cyan-500/30 text-cyan-100 italic">
                    {liveTranscript}
                  </div>
                </div>
              )}

              {isAiStreaming && (lastAiResponse || liveCaptionText) && (
                <div className="flex justify-start">
                  <div className="max-w-[85%] rounded-xl px-3 py-2 bg-slate-900 border border-cyan-500/30 text-slate-100">
                    <div className="text-[11px] text-cyan-400 font-semibold mb-0.5">KYRON AI</div>
                    <p>{viewTranscriptMode === 'spoken' ? lastAiResponse : displaySubtitleText}</p>
                  </div>
                </div>
              )}
              <div ref={feedEndRef} />
            </>
          )}
        </div>
      </main>

      {/* Bottom Floating Control Deck */}
      <footer className="w-full max-w-2xl flex flex-col items-center gap-2 shrink-0 pt-1">
        {liveTranscript.trim() && (
          <button
            type="button"
            onClick={() => {
              unlockSpeech();
              if (liveTranscript.trim()) void handleSendSpokenPrompt(liveTranscript);
            }}
            className="flex items-center gap-2 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow-lg transition-all cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send Now: &ldquo;{liveTranscript.slice(0, 36)}&rdquo;</span>
          </button>
        )}

        {showTypeBar && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              unlockSpeech();
              if (typedPrompt.trim()) {
                const t = typedPrompt.trim();
                setTypedPrompt('');
                void handleSendSpokenPrompt(t);
              }
            }}
            className="w-full flex items-center gap-2"
          >
            <input
              type="text"
              value={typedPrompt}
              onChange={(e) => setTypedPrompt(e.target.value)}
              placeholder="Type in Hindi, Hinglish, or English for voice reply..."
              className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
              autoFocus
            />
            <button
              type="submit"
              disabled={!typedPrompt.trim() || isAiStreaming}
              className="px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Speak</span>
            </button>
          </form>
        )}

        <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 bg-slate-900 border border-slate-800 px-2.5 sm:px-3 py-2 rounded-2xl shadow-2xl w-full sm:w-auto">
          <button
            type="button"
            onClick={() => void toggleMic()}
            className={`flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
              isListening && !isMuted
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                : speechStatus === 'paused'
                ? 'bg-amber-600 hover:bg-amber-500 text-white'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
            }`}
          >
            {isListening && !isMuted ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
            <span>
              {isListening && !isMuted
                ? captureMode === 'recorder'
                  ? 'Stop & Send'
                  : 'Listening'
                : speechStatus === 'processing'
                ? 'Transcribing...'
                : 'Start Mic'}
            </span>
          </button>

          {isListening && !isMuted && captureMode === 'native' && (
            <button
              type="button"
              onClick={() => pauseListening()}
              className="flex items-center justify-center gap-1 min-h-[44px] sm:min-h-[36px] px-3 py-1.5 rounded-xl bg-amber-600/20 border border-amber-500/40 text-amber-200 hover:bg-amber-600/30 text-xs font-semibold cursor-pointer whitespace-nowrap"
              title="Pause microphone listening"
            >
              <Pause className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Pause Mic</span>
            </button>
          )}

          {speechStatus === 'paused' && (
            <button
              type="button"
              onClick={async () => {
                unlockSpeech();
                const started = await resumeListening();
                setCurrentStatus(started ? 'listening' : 'idle');
              }}
              className="flex items-center justify-center gap-1 min-h-[44px] sm:min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              title="Resume microphone listening"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Resume Mic</span>
            </button>
          )}

          <button
            type="button"
            onClick={async () => {
              unlockSpeech();
              setMicError(null);
              resetRecognitionError();
              setIsMuted(false);
              const started = await restartListening('');
              setCurrentStatus(started ? 'listening' : 'idle');
            }}
            className="flex items-center justify-center gap-1 min-h-[44px] sm:min-h-[36px] px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium cursor-pointer whitespace-nowrap"
            title="Restart microphone capture"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Restart</span>
          </button>

          {/* Voice Output Mute / Unmute */}
          <button
            type="button"
            onClick={() => {
              if (!isSpeechMuted && (isSpeaking || isSpeechPaused || currentStatus === 'speaking')) {
                handleStopVoiceOutput();
              }
              toggleSpeechMute();
            }}
            className={`flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
              isSpeechMuted
                ? 'bg-amber-600/25 border border-amber-500/40 text-amber-200'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
            }`}
            title={isSpeechMuted ? 'Unmute AI voice playback' : 'Mute AI voice playback'}
          >
            {isSpeechMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5 text-cyan-400" />}
            <span>{isSpeechMuted ? 'Unmute' : 'Mute'}</span>
          </button>

          {/* Pause / Resume Voice Output */}
          {isSpeaking && !isSpeechPaused && (
            <button
              type="button"
              onClick={() => {
                pauseSpeech();
                setCurrentStatus('idle');
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold transition-all cursor-pointer whitespace-nowrap"
              title="Pause AI voice playback"
            >
              <Pause className="w-3.5 h-3.5" />
              <span>Pause</span>
            </button>
          )}

          {isSpeechPaused && (
            <button
              type="button"
              onClick={() => {
                resumeSpeech();
                setCurrentStatus('speaking');
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-all cursor-pointer whitespace-nowrap"
              title="Resume AI voice playback"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Resume</span>
            </button>
          )}

          {/* Stop Voice Output */}
          {(isLoadingAudio || isSpeaking || isSpeechPaused || currentStatus === 'speaking') && (
            <button
              type="button"
              onClick={handleStopVoiceOutput}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition-all cursor-pointer whitespace-nowrap"
              title="Stop AI voice playback"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>Stop</span>
            </button>
          )}

          {lastAiResponse && !isLoadingAudio && !isSpeaking && !isSpeechPaused && currentStatus !== 'speaking' && (
            <button
              type="button"
              onClick={() => handleReplay()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Replay</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowTypeBar((prev) => !prev)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              showTypeBar
                ? 'bg-cyan-600/20 text-cyan-300 border border-cyan-500/40'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
            }`}
            title="Type a voice prompt"
          >
            <Keyboard className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Type</span>
          </button>

          {detectedPromptLang === 'hinglish' &&
            liveCaptionText &&
            lastAiResponse &&
            liveCaptionText !== lastAiResponse && (
              <button
                type="button"
                onClick={() =>
                  setViewTranscriptMode((prev) => (prev === 'subtitle' ? 'spoken' : 'subtitle'))
                }
                className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer whitespace-nowrap"
              >
                {viewTranscriptMode === 'subtitle' ? 'View Raw' : 'View Caption'}
              </button>
            )}

          <button
            type="button"
            onClick={() => (onSwitchToChatMode ? onSwitchToChatMode() : onClose())}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            <MessageSquare className="w-3.5 h-3.5 text-slate-400" />
            <span>Chat Mode</span>
          </button>
        </div>
      </footer>
    </div>
  );
};
