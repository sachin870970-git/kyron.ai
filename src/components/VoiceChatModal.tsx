import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Mic,
  MicOff,
  Volume2,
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
  Coins,
  Square,
} from 'lucide-react';
import {
  AIMode,
  Attachment,
  VoiceEmotionTone,
  VoiceGender,
  VoiceModelInfo,
  VoiceProviderId,
  VoiceProviderStatus,
} from '../types';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';
import { useWebSpeech } from '../hooks/useWebSpeech';
import { KyronLogo } from './KyronLogo';
import {
  detectPromptLanguage,
  getSubtitleBadgeConfig,
  PromptLanguage,
  SubtitleLanguage,
} from '../utils/language-detector';
import { saveVoicePreferencesToFirestore } from '../lib/firebase';

interface VoiceChatModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSendMessage?: (content: string, attachments: Attachment[], mode: AIMode) => Promise<void> | void;
  onAddVoiceTurn?: (
    userContent: string,
    assistantContent: string,
    captionMeta?: {
      text: string;
      language: SubtitleLanguage;
      promptLanguage?: PromptLanguage;
    }
  ) => void;
  sessionMessages?: any[];
  currentMode: AIMode;
  activeSessionTitle?: string;
  defaultVoice?: string;
  getAuthHeaders?: () => Promise<Record<string, string>>;
  creditBalance?: number;
  onCreditsUpdated?: (newBalance: number) => void;
  isFirebaseSignedIn?: boolean;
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
}) => {
  // Voice Catalog & Provider State (Strictly genuinely active providers only)
  const [voiceModels, setVoiceModels] = useState<VoiceModelInfo[]>([]);
  const [voiceProviders, setVoiceProviders] = useState<VoiceProviderStatus[]>([]);
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>(
    defaultVoice.includes(':') ? defaultVoice : `gemini:${defaultVoice}`
  );
  const [selectedProvider, setSelectedProvider] = useState<VoiceProviderId>('gemini');

  // Voice Settings State
  const [selectedLang, setSelectedLang] = useState('en-IN');
  const [selectedAccent, setSelectedAccent] = useState('Indian');
  const [selectedGender, setSelectedGender] = useState<VoiceGender>('female');
  const [selectedTone, setSelectedTone] = useState<VoiceEmotionTone>('warm');
  const [speechSpeed, setSpeechSpeed] = useState(1.0);
  const [speechPitch, setSpeechPitch] = useState(1.0);
  const [speechVolume, setSpeechVolume] = useState(1.0);
  const [autoLanguageDetect, setAutoLanguageDetect] = useState(true);
  const [autoPunctuation, setAutoPunctuation] = useState(true);
  const [isAutoSpeakEnabled, setIsAutoSpeakEnabled] = useState(true);
  const [handsFreeLoop, setHandsFreeLoop] = useState(true);
  const [voiceEngineMode, setVoiceEngineMode] = useState<'instant' | 'neural'>('neural');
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

  // Real-time Subtitle & Caption Engine States
  const [isCaptionsEnabled, setIsCaptionsEnabled] = useState(true);
  const [captionFontSize, setCaptionFontSize] = useState<'sm' | 'md' | 'lg'>('md');
  const [captionMode, setCaptionMode] = useState<SubtitleLanguage | 'auto'>('auto');
  const [detectedPromptLang, setDetectedPromptLang] = useState<PromptLanguage>('english');
  const [activeCaptionLang, setActiveCaptionLang] = useState<SubtitleLanguage>('english');
  const [liveCaptionText, setLiveCaptionText] = useState<string>('');
  const [viewTranscriptMode, setViewTranscriptMode] = useState<'subtitle' | 'spoken'>('subtitle');

  const wasOpenRef = useRef(false);

  // Load genuine voice catalog & saved preferences on open
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const loadVoiceCatalogAndPrefs = async () => {
      try {
        const res = await fetch('/api/voice/models');
        if (res.ok && !cancelled) {
          const data = await res.json();
          if (Array.isArray(data.models)) setVoiceModels(data.models);
          if (Array.isArray(data.providers)) setVoiceProviders(data.providers);
        }
      } catch {}

      try {
        const headers = getAuthHeaders ? await getAuthHeaders() : {};
        const prefRes = await fetch('/api/voice/preferences', { headers });
        if (prefRes.ok && !cancelled) {
          const prefData = await prefRes.json();
          const p = prefData.preferences;
          if (p) {
            if (p.preferredVoiceId) setSelectedVoiceId(p.preferredVoiceId);
            if (p.preferredProvider) setSelectedProvider(p.preferredProvider);
            if (p.language) setSelectedLang(p.language);
            if (p.accent) setSelectedAccent(p.accent);
            if (p.gender) setSelectedGender(p.gender);
            if (p.tone) setSelectedTone(p.tone);
            if (typeof p.speed === 'number') setSpeechSpeed(p.speed);
            if (typeof p.pitch === 'number') setSpeechPitch(p.pitch);
            if (typeof p.volume === 'number') setSpeechVolume(p.volume);
            if (typeof p.autoLanguageDetect === 'boolean') setAutoLanguageDetect(p.autoLanguageDetect);
            if (typeof p.autoPunctuation === 'boolean') setAutoPunctuation(p.autoPunctuation);
            if (typeof p.autoPlay === 'boolean') setIsAutoSpeakEnabled(p.autoPlay);
          }
        }
      } catch {}
    };

    void loadVoiceCatalogAndPrefs();
    return () => {
      cancelled = true;
    };
  }, [isOpen, getAuthHeaders]);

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

  // Streaming & HTML5 single-active-audio control
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const playbackGainRef = useRef<GainNode | null>(null);
  const activePcmSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const nextPlayTimeRef = useRef<number>(0);
  const audioElementRef = useRef<HTMLAudioElement | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);
  const isSubmittingRef = useRef<boolean>(false);
  const playbackSessionIdRef = useRef<string | null>(null);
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

  const { isSupported: isSynthSupported, isSpeaking, speak, stop: stopSpeaking, setRate } = useWebSpeech();

  useEffect(() => {
    isAudioPlayingRef.current = isSpeaking || currentStatus === 'speaking';
  }, [isSpeaking, currentStatus]);

  useEffect(() => {
    if (playbackGainRef.current) {
      playbackGainRef.current.gain.value = speechVolume;
    }
    if (audioElementRef.current) {
      audioElementRef.current.volume = speechVolume;
    }
  }, [speechVolume]);

  const {
    isListening,
    startListening,
    stopListening,
    error: recognitionError,
    errorDetails,
    requestPermission,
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
      const isHtmlAudioPlaying =
        audioElementRef.current && !audioElementRef.current.paused && !audioElementRef.current.ended;
      if (isAudioPlayingRef.current || isHtmlAudioPlaying || isAiStreaming || isSubmittingRef.current) {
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

  const [hasMicStream, setHasMicStream] = useState<boolean>(false);

  const initAudioAnalyser = useCallback(async () => {
    try {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      micStreamRef.current = stream;
      setHasMicStream(true);
      setMicError(null);

      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      analyserCtxRef.current = ctx;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.72;
      analyserRef.current = analyser;

      const source = ctx.createMediaStreamSource(stream);
      source.connect(analyser);
    } catch (err: any) {
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        setMicError(
          'Microphone permission required for voice input. Click "Grant Access" below or enable mic access in your browser.'
        );
      } else {
        setMicError(`Microphone initialization issue: ${err.message || 'Check device audio settings'}`);
      }
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    if (navigator.permissions && navigator.permissions.query) {
      navigator.permissions
        .query({ name: 'microphone' as any })
        .then((result) => {
          if (result.state === 'granted') {
            void initAudioAnalyser();
          }
        })
        .catch(() => {});
    }

    return () => {
      if (micStreamRef.current) {
        micStreamRef.current.getTracks().forEach((t) => t.stop());
        micStreamRef.current = null;
      }
      if (analyserCtxRef.current) {
        analyserCtxRef.current.close().catch(() => {});
        analyserCtxRef.current = null;
      }
    };
  }, [isOpen, initAudioAnalyser]);

  // Dual-Mirror Harmonic Spectrum Visualizer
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

      let freqBins: Uint8Array | null = null;
      let energy = 0.16;

      if (analyserRef.current && isListening && !isMuted) {
        const buffer = new Uint8Array(analyserRef.current.frequencyBinCount);
        analyserRef.current.getByteFrequencyData(buffer);
        freqBins = buffer;
        const sum = buffer.reduce((a, b) => a + b, 0);
        energy = Math.max(0.22, (sum / buffer.length / 255) * 2.4);
      } else if (isSpeaking || currentStatus === 'speaking') {
        energy = 0.82 + Math.sin(phase * 3.5) * 0.35;
      } else if (isAiStreaming || currentStatus === 'processing') {
        energy = 0.55 + Math.cos(phase * 4) * 0.2;
      }

      const bars = 40;
      const barWidth = 4;
      const gap = (width - bars * barWidth) / (bars + 1);

      for (let i = 0; i < bars; i++) {
        const x = gap + i * (barWidth + gap);
        const distFromCenter = Math.abs(i - (bars - 1) / 2) / (bars / 2);
        const bellCurve = Math.exp(-distFromCenter * distFromCenter * 2.2);

        let binBoost = 1;
        if (freqBins) {
          const binIdx = Math.min(freqBins.length - 1, Math.floor(distFromCenter * 24));
          binBoost = 0.5 + (freqBins[binIdx] / 255) * 1.4;
        }

        const wave = Math.sin(phase * 2.8 + i * 0.32) * 14 * energy * bellCurve;
        const barHeight = Math.max(4, Math.min(height - 6, 38 * energy * bellCurve * binBoost + wave));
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
        } else if (currentStatus === 'processing') {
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
  }, [isOpen, isListening, isSpeaking, isMuted, isAiStreaming, currentStatus]);

  const stopAllAudioPlayback = useCallback(() => {
    playbackSessionIdRef.current = null;
    isAudioPlayingRef.current = false;
    setPreviewingVoiceId(null);

    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }

    // Stop any queued Web Audio streaming PCM nodes
    if (activePcmSourcesRef.current.length > 0) {
      for (const src of activePcmSourcesRef.current) {
        try {
          src.onended = null;
          src.stop();
          src.disconnect();
        } catch {}
      }
      activePcmSourcesRef.current = [];
    }
    nextPlayTimeRef.current = 0;

    if (audioElementRef.current) {
      audioElementRef.current.pause();
      audioElementRef.current.onended = null;
      audioElementRef.current.onerror = null;
      audioElementRef.current.src = '';
      audioElementRef.current = null;
    }

    stopSpeaking();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, [stopSpeaking]);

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
      if (typeof navigator !== 'undefined' && (navigator as any).permissions?.query) {
        (navigator as any).permissions
          .query({ name: 'microphone' })
          .then((res: any) => {
            if (res.state === 'granted') {
              startListeningRef.current('');
              setCurrentStatus('listening');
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
      stopListeningRef.current();
      setCurrentStatus('idle');
      setLiveTranscript('');
      setLiveCaptionText('');
      setMicError(null);
      setVoiceError(null);
    }
  }, [isOpen]);

  const schedulePcmBase64Chunk = useCallback(
    (base64Pcm: string, sampleRate: number, sessionId: string) => {
      if (playbackSessionIdRef.current !== sessionId) return;
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!playbackCtxRef.current || playbackCtxRef.current.state === 'closed') {
        playbackCtxRef.current = new AudioCtx({ sampleRate });
        const gain = playbackCtxRef.current.createGain();
        gain.gain.value = speechVolume;
        gain.connect(playbackCtxRef.current.destination);
        playbackGainRef.current = gain;
        nextPlayTimeRef.current = playbackCtxRef.current.currentTime + 0.04;
      }
      const ctx = playbackCtxRef.current;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }

      const bin = atob(base64Pcm);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
      const int16 = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
      if (int16.length === 0) return;

      const float32 = new Float32Array(int16.length);
      for (let i = 0; i < int16.length; i++) {
        float32[i] = int16[i] / 32768;
      }

      const audioBuffer = ctx.createBuffer(1, float32.length, sampleRate);
      audioBuffer.copyToChannel(float32, 0);

      const src = ctx.createBufferSource();
      src.buffer = audioBuffer;
      src.playbackRate.value = speechSpeed;
      if (typeof src.detune !== 'undefined') {
        src.detune.value = (speechPitch - 1.0) * 600;
      }
      src.connect(playbackGainRef.current!);

      const startAt = Math.max(ctx.currentTime + 0.015, nextPlayTimeRef.current);
      src.start(startAt);
      const effectiveDuration = audioBuffer.duration / Math.max(0.5, speechSpeed);
      nextPlayTimeRef.current = startAt + effectiveDuration;
      activePcmSourcesRef.current.push(src);
    },
    [speechPitch, speechSpeed, speechVolume]
  );

  // Progressive Streaming PCM + Multi-Provider Playback Engine
  const playAudioSpeech = useCallback(
    async (rawText: string, langToUse: string, onEnd?: () => void) => {
      stopAllAudioPlayback();
      setVoiceError(null);
      const sessionId = `playback-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      playbackSessionIdRef.current = sessionId;
      isAudioPlayingRef.current = true;
      stopListening();

      const cleanSpeech = rawText
        .replace(/```[\s\S]*?```/g, 'Code block omitted.')
        .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
        .replace(/[*#_`>]/g, '')
        .trim();

      if (!cleanSpeech) {
        if (playbackSessionIdRef.current === sessionId) {
          playbackSessionIdRef.current = null;
          isAudioPlayingRef.current = false;
          setCurrentStatus('idle');
          onEnd?.();
        }
        return;
      }

      const hasDevanagari = /[\u0900-\u097F]/.test(cleanSpeech);
      const isHindi = hasDevanagari || langToUse.startsWith('hi');
      const resolvedLang = isHindi ? 'hi-IN' : langToUse;

      const finishPlayback = () => {
        if (playbackSessionIdRef.current !== sessionId) return;
        playbackSessionIdRef.current = null;
        isAudioPlayingRef.current = false;
        setCurrentStatus('idle');
        setTimeout(() => {
          onEnd?.();
        }, 250);
      };

      // Mode 1: Instant Browser-Native Voice
      if (voiceEngineMode === 'instant' && isSynthSupported) {
        setActiveProviderUsed('Browser Web Speech');
        speak(sessionId, cleanSpeech.slice(0, 900), resolvedLang, finishPlayback);
        return;
      }

      // Mode 2: Server Streaming / Multi-Provider Neural TTS
      const ttsController = new AbortController();
      ttsAbortRef.current = ttsController;

      try {
        const authHeaders = getAuthHeaders ? await getAuthHeaders() : {};
        const resp = await fetch('/api/tts/stream', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...authHeaders,
          },
          body: JSON.stringify({
            text: cleanSpeech.slice(0, 1500),
            voiceId: selectedVoiceId,
            provider: selectedProvider,
            lang: resolvedLang,
            accent: selectedAccent,
            gender: selectedGender,
            tone: selectedTone,
            speed: speechSpeed,
            pitch: speechPitch,
            autoPunctuation,
          }),
          signal: ttsController.signal,
        });

        if (!resp.ok) {
          const errJson = await resp.json().catch(() => ({}));
          throw new Error(errJson.error || `Voice synthesis failed (HTTP ${resp.status})`);
        }

        const reader = resp.body?.getReader();
        if (!reader) throw new Error('No TTS audio stream available');

        const decoder = new TextDecoder();
        let sseBuf = '';
        let sampleRate = 24000;
        let receivedPcm = false;
        let receivedAudioUrl = false;

        const handleSseObj = async (evt: any) => {
          if (playbackSessionIdRef.current !== sessionId) return;
          if (evt.type === 'meta') {
            sampleRate = evt.sampleRate || 24000;
            if (evt.providerUsed) setActiveProviderUsed(evt.providerUsed);
          } else if (evt.type === 'pcm' && evt.data) {
            receivedPcm = true;
            schedulePcmBase64Chunk(evt.data, sampleRate, sessionId);
          } else if (evt.type === 'audio' && evt.audioUrl) {
            receivedAudioUrl = true;
            if (evt.providerUsed) setActiveProviderUsed(evt.providerUsed);
            if (typeof evt.remainingCredits === 'number' && onCreditsUpdated) {
              onCreditsUpdated(evt.remainingCredits);
            }
            const audio = new Audio(evt.audioUrl);
            audio.playbackRate = speechSpeed;
            audio.volume = speechVolume;
            audioElementRef.current = audio;
            audio.onended = () => {
              if (playbackSessionIdRef.current !== sessionId) return;
              audioElementRef.current = null;
              finishPlayback();
            };
            audio.onerror = () => {
              if (playbackSessionIdRef.current !== sessionId) return;
              audioElementRef.current = null;
              setVoiceError('Audio playback failed on device output.');
              finishPlayback();
            };
            await audio.play();
          } else if (evt.type === 'done') {
            if (evt.providerUsed) setActiveProviderUsed(evt.providerUsed);
            if (typeof evt.remainingCredits === 'number' && onCreditsUpdated) {
              onCreditsUpdated(evt.remainingCredits);
            }
          } else if (evt.type === 'error') {
            throw new Error(evt.error || 'Voice streaming error');
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          sseBuf += decoder.decode(value, { stream: true });
          const lines = sseBuf.split('\n');
          sseBuf = lines.pop() || '';
          for (const line of lines) {
            const t = line.trim();
            if (!t.startsWith('data: ')) continue;
            try {
              const parsed = JSON.parse(t.slice(6));
              await handleSseObj(parsed);
            } catch (innerErr: any) {
              if (innerErr?.message && innerErr.message.includes('Voice')) throw innerErr;
            }
          }
        }

        if (playbackSessionIdRef.current !== sessionId) return;

        if (receivedPcm) {
          const lastSrc = activePcmSourcesRef.current[activePcmSourcesRef.current.length - 1];
          if (lastSrc) {
            lastSrc.onended = () => {
              if (playbackSessionIdRef.current === sessionId) {
                finishPlayback();
              }
            };
          } else {
            finishPlayback();
          }
          return;
        }

        if (!receivedAudioUrl) {
          throw new Error('Speech synthesis returned empty audio payload.');
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        setVoiceError(err?.message || 'Unable to generate neural voice audio.');
        setCurrentStatus('idle');
        playbackSessionIdRef.current = null;
        isAudioPlayingRef.current = false;
      }
    },
    [
      autoPunctuation,
      getAuthHeaders,
      isSynthSupported,
      onCreditsUpdated,
      schedulePcmBase64Chunk,
      selectedAccent,
      selectedGender,
      selectedProvider,
      selectedTone,
      selectedVoiceId,
      speak,
      speechPitch,
      speechSpeed,
      speechVolume,
      stopAllAudioPlayback,
      stopListening,
      voiceEngineMode,
    ]
  );

  // Preview any active voice card from Voice Library
  const handlePreviewVoiceModel = async (model: VoiceModelInfo) => {
    if (previewingVoiceId === model.id) {
      stopAllAudioPlayback();
      return;
    }
    stopAllAudioPlayback();
    setVoiceError(null);
    setPreviewingVoiceId(model.id);

    const sessionId = `preview-${Date.now()}`;
    playbackSessionIdRef.current = sessionId;

    try {
      const res = await fetch('/api/voice/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voiceId: model.id,
          provider: model.provider,
          lang: model.languageCode,
          tone: selectedTone,
          speed: speechSpeed,
          pitch: speechPitch,
          accent: model.accent || selectedAccent,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.audioUrl) {
        throw new Error(data.error || 'Voice preview failed');
      }
      if (playbackSessionIdRef.current !== sessionId) return;

      const audio = new Audio(data.audioUrl);
      audio.playbackRate = speechSpeed;
      audio.volume = speechVolume;
      audioElementRef.current = audio;
      audio.onended = () => {
        if (playbackSessionIdRef.current === sessionId) {
          setPreviewingVoiceId(null);
          audioElementRef.current = null;
        }
      };
      audio.onerror = () => {
        setPreviewingVoiceId(null);
        audioElementRef.current = null;
      };
      await audio.play();
    } catch (err: any) {
      setPreviewingVoiceId(null);
      setVoiceError(err?.message || 'Preview failed');
    }
  };

  // Persist user's preferred voice and settings to backend API & Firestore
  const handleSavePreferences = async (
    overrideVoiceId?: string,
    overrideProvider?: VoiceProviderId
  ) => {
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
    if (model.accent) setSelectedAccent(model.accent);
    await handleSavePreferences(model.id, model.provider);
  };

  const handleSendSpokenPrompt = useCallback(
    async (textToSend: string, overrideLangCode?: string, overrideSubMode?: SubtitleLanguage | 'auto') => {
      const query = textToSend.trim();
      if (!query || isSubmittingRef.current) return;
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
      const capModeUsed = overrideSubMode ?? captionMode;

      const detection = detectPromptLanguage(query, langUsed);
      const promptLang = detection.detectedLanguage;
      const targetSubLang = capModeUsed === 'auto' ? detection.targetSubtitleLanguage : capModeUsed;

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

            if (targetSubLang === 'hindi' || targetSubLang === 'hinglish' || promptLang === 'english') {
              setLiveCaptionText(accumulated);
            }
          } else if (parsed.type === 'caption') {
            if (parsed.text) {
              receivedServerCaption = parsed.text;
              setLiveCaptionText(parsed.text);
              if (parsed.captionLanguage) setActiveCaptionLang(parsed.captionLanguage);
              if (parsed.detectedLanguage) setDetectedPromptLang(parsed.detectedLanguage);
            }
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

        let finalCaptionText = receivedServerCaption;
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

        const turnId = `voice-${Date.now()}`;
        setConversationTurns((prev) => [
          ...prev,
          { id: `${turnId}-u`, role: 'user', content: query, promptLang },
          {
            id: `${turnId}-m`,
            role: 'model',
            content: accumulated,
            captionText: finalCaptionText,
            captionLang: targetSubLang,
            promptLang,
            latencyMs: totalMs,
          },
        ]);

        if (onAddVoiceTurn) {
          onAddVoiceTurn(query, accumulated, {
            text: finalCaptionText,
            language: targetSubLang,
            promptLanguage: promptLang,
          });
        } else if (onSendMessage) {
          onSendMessage(query, [], currentMode);
        }

        const onVoiceFinish = () => {
          if (isOpen && !isMuted && handsFreeLoop) {
            setCurrentStatus('listening');
            startListening('');
          } else {
            setCurrentStatus('idle');
          }
        };

        if (isAutoSpeakEnabled && accumulated.trim()) {
          setCurrentStatus('speaking');
          void playAudioSpeech(accumulated, effectiveLang, onVoiceFinish);
        } else {
          onVoiceFinish();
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
      isMuted,
      isOpen,
      onAddVoiceTurn,
      onSendMessage,
      playAudioSpeech,
      selectedLang,
      startListening,
      stopAllAudioPlayback,
      stopListening,
    ]
  );

  const handleInterrupt = useCallback(() => {
    stopAllAudioPlayback();
    setIsMuted(false);
    setCurrentStatus('listening');
    startListening('');
  }, [stopAllAudioPlayback, startListening]);

  const handleReplay = useCallback(
    (textToReplay?: string, langHint?: string) => {
      const targetText = textToReplay || lastAiResponse;
      if (targetText) {
        setCurrentStatus('speaking');
        void playAudioSpeech(targetText, langHint || selectedLang, () => {
          if (isOpen && !isMuted && handsFreeLoop) {
            setCurrentStatus('listening');
            startListening('');
          } else {
            setCurrentStatus('idle');
          }
        });
      }
    },
    [lastAiResponse, selectedLang, playAudioSpeech, isOpen, isMuted, handsFreeLoop, startListening]
  );

  const toggleMic = useCallback(async () => {
    if (isListening) {
      stopListening();
      setIsMuted(true);
      setCurrentStatus('idle');
    } else {
      setIsMuted(false);
      setMicError(null);
      setLiveTranscript('');
      const granted = await requestPermission();
      if (!hasMicStream) {
        await initAudioAnalyser();
      }
      if (granted) {
        await startListening('');
        setCurrentStatus('listening');
      }
    }
  }, [isListening, stopListening, requestPermission, hasMicStream, initAudioAnalyser, startListening]);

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

  if (!isOpen) return null;

  const badgeConfig = getSubtitleBadgeConfig({
    detectedLanguage: detectedPromptLang,
    targetSubtitleLanguage: activeCaptionLang,
    confidence: 1.0,
    reason: '',
  });

  const displaySubtitleText = liveCaptionText || lastAiResponse;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/95 backdrop-blur-2xl flex flex-col items-center justify-between p-3 sm:p-5 text-slate-100 select-none animate-in fade-in duration-200">
      {/* Top Studio Header */}
      <header className="w-full max-w-4xl flex items-center justify-between gap-3 border-b border-slate-800/80 pb-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <KyronLogo size={36} animated={true} />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm sm:text-base font-bold text-white tracking-tight font-display truncate">
                KYRON Voice Studio
              </h2>
              <span className="text-xs text-slate-500 hidden sm:inline">·</span>
              <span className="text-xs text-cyan-300 font-medium hidden sm:inline truncate">
                {activeVoiceModel ? activeVoiceModel.name.split('—')[0].trim() : 'Neural HD'}
              </span>
              {typeof creditBalance === 'number' && (
                <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] font-mono text-amber-300">
                  <Coins className="w-3 h-3" />
                  <span>{creditBalance} cr</span>
                </span>
              )}
              {lastResponseLatencyMs !== null && (
                <span className="text-xs font-mono tabular-nums text-emerald-400 hidden lg:inline">
                  {lastResponseLatencyMs}ms
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 truncate">
              {activeSessionTitle
                ? `Synced to ${activeSessionTitle}`
                : activeProviderUsed
                ? `Active Voice Engine: ${activeProviderUsed}`
                : 'Low-latency multilingual Hindi, Hinglish & English voice'}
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

          {/* Engine Mode Toggle */}
          <button
            type="button"
            onClick={() => setVoiceEngineMode((prev) => (prev === 'neural' ? 'instant' : 'neural'))}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              voiceEngineMode === 'instant'
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
            }`}
            title={
              voiceEngineMode === 'instant'
                ? 'Browser Speech (<50ms, 0 credits) — Click for Streaming Neural HD'
                : 'Streaming Neural HD Voice — Click for Instant Browser Speech'
            }
          >
            <Zap className="w-3.5 h-3.5 text-amber-400" />
            <span className="hidden sm:inline">{voiceEngineMode === 'instant' ? 'Browser' : 'Neural HD'}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsCaptionsEnabled(!isCaptionsEnabled)}
            className={`px-2 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer ${
              isCaptionsEnabled
                ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
            }`}
            title="Toggle Live Captions"
          >
            <Subtitles className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">CC</span>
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

          {/* Transparent Status of External Providers */}
          <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800/80 text-[11px]">
            <p className="font-semibold text-slate-300 mb-1.5">
              Configured Voice Providers Status (Automatic Failover Chain)
            </p>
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
                onChange={(e) => setCaptionMode(e.target.value as SubtitleLanguage | 'auto')}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
              >
                <option value="auto">Auto Match (1:1)</option>
                <option value="hinglish">Hinglish (Latin)</option>
                <option value="hindi">हिन्दी (Devanagari)</option>
                <option value="english">English</option>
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
        </div>
      )}

      {/* Main Center Stage */}
      <main className="w-full max-w-3xl flex-1 min-h-0 flex flex-col items-center justify-between py-2 gap-2 overflow-hidden">
        {/* 1-Click Spoken Language Switcher */}
        <div className="flex items-center justify-center gap-1 p-1 rounded-xl bg-slate-900 border border-slate-800 shrink-0">
          <button
            type="button"
            onClick={() => {
              setSelectedLang('en-IN');
              setCaptionMode('hinglish');
              if (isListening) {
                stopListening();
                setTimeout(() => startListening(''), 180);
              }
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
              selectedLang === 'en-IN'
                ? 'bg-cyan-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Hinglish (Latin)
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectedLang('hi-IN');
              setCaptionMode('hindi');
              if (isListening) {
                stopListening();
                setTimeout(() => startListening(''), 180);
              }
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
              selectedLang === 'hi-IN'
                ? 'bg-amber-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            हिन्दी (Devanagari)
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectedLang('en-US');
              setCaptionMode('english');
              if (isListening) {
                stopListening();
                setTimeout(() => startListening(''), 180);
              }
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
              selectedLang === 'en-US'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            English
          </button>
        </div>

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

          <div className="flex items-center gap-2 text-xs font-medium mt-1">
            {isSpeaking || currentStatus === 'speaking' ? (
              <span className="text-indigo-300 flex items-center gap-1.5">
                <Radio className="w-3.5 h-3.5 text-indigo-400 animate-pulse" />
                <span>KYRON AI is speaking</span>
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
                setMicError(null);
                const granted = await requestPermission();
                if (granted) {
                  await initAudioAnalyser();
                  await startListening(liveTranscript);
                  setIsMuted(false);
                  setCurrentStatus('listening');
                }
              }}
              className="px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-white font-medium rounded-lg text-xs cursor-pointer whitespace-nowrap"
            >
              Grant Access
            </button>
          </div>
        )}

        {voiceError && (
          <div className="w-full max-w-xl bg-amber-950/60 border border-amber-700/70 rounded-xl p-2.5 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <AlertCircle className="w-4 h-4 shrink-0 text-amber-400" />
              <span className="truncate">{voiceError}</span>
            </div>
            {voiceEngineMode === 'neural' && isSynthSupported && (
              <button
                type="button"
                onClick={() => {
                  setVoiceEngineMode('instant');
                  setVoiceError(null);
                }}
                className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
              >
                Use Browser Voice
              </button>
            )}
          </div>
        )}

        {/* Live Closed-Captions Stage */}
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

            <div className="px-4 py-2.5 text-center min-h-[48px] flex items-center justify-center bg-slate-950/60">
              {displaySubtitleText ? (
                <p
                  className={`font-medium text-white select-text leading-relaxed ${
                    captionFontSize === 'sm'
                      ? 'text-xs'
                      : captionFontSize === 'lg'
                      ? 'text-base sm:text-lg'
                      : 'text-sm sm:text-base'
                  }`}
                >
                  {displaySubtitleText}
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
                      setSelectedLang(item.langCode);
                      setCaptionMode(item.subMode);
                      void handleSendSpokenPrompt(item.prompt, item.langCode, item.subMode);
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
                        {turn.latencyMs && (
                          <span className="font-mono tabular-nums text-emerald-400">{turn.latencyMs}ms</span>
                        )}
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
                      {turn.role === 'model' && turn.captionText ? turn.captionText : turn.content}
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
            onClick={() => liveTranscript.trim() && void handleSendSpokenPrompt(liveTranscript)}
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

        <div className="flex flex-wrap items-center justify-center gap-2 bg-slate-900 border border-slate-800 px-3 py-2 rounded-2xl shadow-2xl">
          <button
            type="button"
            onClick={() => void toggleMic()}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
              isListening && !isMuted
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
            }`}
          >
            {isListening && !isMuted ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
            <span>{isListening && !isMuted ? 'Listening' : 'Start Mic'}</span>
          </button>

          {currentStatus === 'speaking' && (
            <button
              type="button"
              onClick={handleInterrupt}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition-all cursor-pointer whitespace-nowrap"
            >
              <Pause className="w-3.5 h-3.5" />
              <span>Stop / Interrupt</span>
            </button>
          )}

          {lastAiResponse && currentStatus !== 'speaking' && (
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
            onClick={onClose}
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
