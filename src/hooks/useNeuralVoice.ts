import { useCallback, useEffect, useState } from 'react';
import type {
  VoiceEmotionTone,
  VoiceGender,
  VoiceOutputMode,
  VoicePreferences,
  VoiceProviderId,
} from '../types';
import { detectPromptLanguage, PromptLanguage } from '../utils/language-detector';
import { normalizeTextForSpeech } from '../utils/speech-text-normalizer';
import {
  buildSpeechChunks,
  detectSpeechLanguage,
  isAndroidChromeBrowser,
  selectBestSpeechVoice,
} from '../utils/speech-tts';
import {
  loadVoicePreferencesFromFirestore,
  saveVoicePreferencesToFirestore,
} from '../lib/firebase';
import {
  readStoredSubtitlePreferences,
  persistSubtitlePreferences,
} from '../utils/subtitle-preferences';

const STORAGE_KEY_VOICE_GENDER = 'kyron_voice_gender_v1';
const STORAGE_KEY_VOICE_PREFS = 'kyron_voice_prefs_v1';
const STORAGE_KEY_VOICE_OUTPUT_MODE = 'kyron_voice_output_mode_v2';

export type BinaryVoiceGender = 'female' | 'male';
export type VoiceTier =
  | 'primary_gemini'
  | 'secondary_cloud'
  | 'tertiary_browser_local'
  | 'text_only_fallback'
  | '';

export const BROWSER_VOICE_LABEL = 'Browser Voice (Free)';
export const TIER3_FALLBACK_LABEL = BROWSER_VOICE_LABEL;
export const PREMIUM_QUOTA_EXHAUSTED_MESSAGE =
  'Premium cloud voice quota exhausted. Switched automatically to Free Browser Voice — full text conversation remains active.';
export const VOICE_UNAVAILABLE_MESSAGE = 'Voice temporarily unavailable. Please try again later.';

export interface VoicePersonaProfile {
  gender: BinaryVoiceGender;
  voiceId: string;
  provider: VoiceProviderId;
  personaName: string;
  label: string;
  tagline: string;
}

export const KYRON_VOICE_PROFILES: Record<BinaryVoiceGender, VoicePersonaProfile> = {
  female: {
    gender: 'female',
    voiceId: 'gemini:Kore',
    provider: 'gemini',
    personaName: 'Kavya',
    label: 'Female Voice',
    tagline: 'Soft, warm & expressive Indian voice',
  },
  male: {
    gender: 'male',
    voiceId: 'gemini:Fenrir',
    provider: 'gemini',
    personaName: 'Aarav',
    label: 'Male Voice',
    tagline: 'Deep, warm & confident Indian voice',
  },
};

export function toBinaryVoiceGender(gender?: VoiceGender | string | null): BinaryVoiceGender {
  return gender === 'male' ? 'male' : 'female';
}

export interface NeuralSpeakOptions {
  voiceModeEnabled?: boolean;
  lang?: string;
  tone?: VoiceEmotionTone;
  speed?: number;
  pitch?: number;
  volume?: number;
  accent?: string;
  autoPunctuation?: boolean;
  voiceIdOverride?: string;
  providerOverride?: VoiceProviderId;
  genderOverride?: VoiceGender;
  getAuthHeaders?: () => Promise<Record<string, string>>;
  onCreditsUpdated?: (newBalance: number) => void;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
  onProviderUsed?: (provider: string, modelUsed?: string, tier?: VoiceTier) => void;
}

type PendingFallbackRequest =
  | {
      kind: 'speech';
      messageId: string;
      rawText: string;
      options: NeuralSpeakOptions;
    }
  | {
      kind: 'preview';
      gender: BinaryVoiceGender;
      options: Pick<NeuralSpeakOptions, 'tone' | 'speed' | 'volume' | 'voiceIdOverride'>;
    };

interface NeuralVoiceStoreState {
  voiceGender: BinaryVoiceGender;
  voiceId: string;
  provider: VoiceProviderId;
  voiceOutputMode: VoiceOutputMode;
  allowLocalFallback: boolean;
  isLoadingAudio: boolean;
  isSpeaking: boolean;
  isPaused: boolean;
  isMuted: boolean;
  isPreviewing: BinaryVoiceGender | null;
  currentMessageId: string | null;
  activeLanguage: PromptLanguage | null;
  activeProviderUsed: string;
  activeModelUsed: string;
  activeTier: VoiceTier;
  ttsError: string | null;
  fallbackNotice: string | null;
  canRetryAudio: boolean;
  lastCloudReason: string | null;
  isQuotaExhausted: boolean;
  isDailyQuotaExhausted: boolean;
  quotaResetEstimate: string | null;
  quotaRetryUntilIso: string | null;
  needsFallbackPrompt: boolean;
  playbackProgress: number;
  rate: number;
  tone: VoiceEmotionTone;
}

function readStoredVoicePrefsObject(): Partial<VoicePreferences> | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY_VOICE_PREFS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {}
  return null;
}

function readStoredGender(): BinaryVoiceGender {
  if (typeof window === 'undefined') return 'female';
  try {
    const raw = localStorage.getItem(STORAGE_KEY_VOICE_GENDER);
    if (raw === 'male' || raw === 'female') return raw;
    const prefs = readStoredVoicePrefsObject();
    if (prefs?.gender === 'male' || prefs?.gender === 'female') return prefs.gender;
    if (prefs?.preferredVoiceId === 'gemini:Fenrir') return 'male';
  } catch {}
  return 'female';
}

function readStoredTone(): VoiceEmotionTone {
  const prefs = readStoredVoicePrefsObject();
  return (prefs?.tone as VoiceEmotionTone) || 'warm';
}

function readStoredVoiceOutputMode(): VoiceOutputMode {
  if (typeof window === 'undefined') return 'premium';
  try {
    const raw = localStorage.getItem(STORAGE_KEY_VOICE_OUTPUT_MODE);
    if (raw === 'premium' || raw === 'browser' || raw === 'text_only') return raw;
  } catch {}
  return 'premium';
}

function persistLocalVoiceSelection(patch: Partial<VoicePreferences>) {
  if (typeof window === 'undefined') return;
  try {
    const current = readStoredVoicePrefsObject() || {};
    const merged = { ...current, ...patch, updatedAt: patch.updatedAt || Date.now() };
    localStorage.setItem(STORAGE_KEY_VOICE_PREFS, JSON.stringify(merged));
    if (merged.gender === 'male' || merged.gender === 'female') {
      localStorage.setItem(STORAGE_KEY_VOICE_GENDER, merged.gender);
    }
  } catch {}
}

const initialGender = readStoredGender();
const initialPrefs = readStoredVoicePrefsObject();
const initialOutputMode = readStoredVoiceOutputMode();

let storeState: NeuralVoiceStoreState = {
  voiceGender: initialGender,
  voiceId: initialPrefs?.preferredVoiceId || KYRON_VOICE_PROFILES[initialGender].voiceId,
  provider: (initialPrefs?.preferredProvider as VoiceProviderId) || KYRON_VOICE_PROFILES[initialGender].provider,
  voiceOutputMode: initialOutputMode,
  allowLocalFallback: initialOutputMode === 'browser',
  isLoadingAudio: false,
  isSpeaking: false,
  isPaused: false,
  isMuted: false,
  isPreviewing: null,
  currentMessageId: null,
  activeLanguage: null,
  activeProviderUsed: '',
  activeModelUsed: '',
  activeTier: '',
  ttsError: null,
  fallbackNotice: null,
  canRetryAudio: false,
  lastCloudReason: null,
  isQuotaExhausted: false,
  isDailyQuotaExhausted: false,
  quotaResetEstimate: null,
  quotaRetryUntilIso: null,
  needsFallbackPrompt: false,
  playbackProgress: 0,
  rate: typeof initialPrefs?.speed === 'number' ? initialPrefs.speed : 1.0,
  tone: readStoredTone(),
};

const listeners = new Set<() => void>();

function notifyListeners() {
  for (const listener of listeners) {
    listener();
  }
}

function setStoreState(patch: Partial<NeuralVoiceStoreState>) {
  storeState = { ...storeState, ...patch };
  notifyListeners();
}

// Singleton Web Audio state (Android Chrome & WebView safe)
let audioCtx: AudioContext | null = null;
let gainNode: GainNode | null = null;
let activeSources: AudioBufferSourceNode[] = [];
let activeHtmlAudio: HTMLAudioElement | null = null;
let nextPlayTime = 0;
let playbackStartCtxTime = 0;
let activeAbortController: AbortController | null = null;
let activeSessionId: string | null = null;
let streamCompletedForActiveSession = false;
let activeOnEndCallback: (() => void) | undefined;
let activeOnErrorCallback: ((message: string) => void) | undefined;
let lastAutoSpokenMessageId: string | null = null;
let hasUserSelectedGenderThisSession = false;
let inFlightCacheKey: string | null = null;
let ttsUnavailableUntil = 0;
let lastCloudFailureReason: string | null = null;
let lastIsDailyQuota = false;
let lastQuotaResetEstimate: string | null = null;
let lastQuotaRetryUntilIso: string | null = null;
let pendingFallbackRequest: PendingFallbackRequest | null = null;
let lastSpeechRequest: PendingFallbackRequest | null = null;
let progressTickerId: ReturnType<typeof setInterval> | null = null;
let segmentProgressOffset = 0;
let segmentProgressSpan = 1;

// Tier 2 free browser SpeechSynthesis fallback state
let browserFallbackActive = false;
let browserFallbackChunks: string[] = [];
let browserFallbackIndex = 0;
let browserFallbackGender: BinaryVoiceGender = 'female';
let browserFallbackLangHint = 'en-IN';
let browserFallbackRate = 1.0;
let browserFallbackVolume = 1.0;
let browserFallbackStartedAnyUtterance = false;
let browserFallbackRequestRef: PendingFallbackRequest | null = null;
let browserFallbackTimer: ReturnType<typeof setTimeout> | null = null;
let cachedBrowserVoices: SpeechSynthesisVoice[] = [];
let browserVoicesBound = false;

type CachedClientAudio =
  | {
      kind: 'audioUrl';
      audioUrl: string;
      providerUsed: string;
      modelUsed: string;
    }
  | {
      kind: 'pcmChunks';
      pcmChunks: string[];
      sampleRate: number;
      providerUsed: string;
      modelUsed: string;
    };

const CLIENT_AUDIO_CACHE_MAX = 35;
const clientAudioCache = new Map<string, CachedClientAudio>();

function setClientAudioCache(key: string, entry: CachedClientAudio): void {
  if (clientAudioCache.size >= CLIENT_AUDIO_CACHE_MAX) {
    const oldest = clientAudioCache.keys().next().value;
    if (oldest) clientAudioCache.delete(oldest);
  }
  clientAudioCache.set(key, entry);
}

export function classifyProviderTier(providerUsed: string): VoiceTier {
  const lower = String(providerUsed || '').toLowerCase().trim();
  if (!lower) return '';
  if (lower === 'gemini' || lower.includes('gemini')) return 'primary_gemini';
  if (lower.includes('text only') || lower === 'text_only_fallback') return 'text_only_fallback';
  if (lower.includes('browser') || lower.includes('local')) return 'tertiary_browser_local';
  return 'secondary_cloud';
}

/**
 * Splits long normalized AI responses into complete speakable segments at sentence
 * boundaries so the entire reply speaks aloud instead of cutting off mid-answer.
 */
export function splitIntoSpeakableSegments(normalizedText: string, maxSegmentChars: number = 1300): string[] {
  const clean = normalizedText.trim();
  if (!clean) return [];
  if (clean.length <= maxSegmentChars) return [clean];

  const sentences =
    clean.match(/[^.!?।\u0964\u0965\n]+[.!?।\u0964\u0965\n]*|[^.!?।\u0964\u0965\n]+$/g) || [clean];
  const segments: string[] = [];
  let buffer = '';

  for (const sRaw of sentences) {
    const s = sRaw.trim();
    if (!s) continue;
    if (!buffer) {
      if (s.length <= maxSegmentChars) {
        buffer = s;
      } else {
        for (let i = 0; i < s.length; i += maxSegmentChars) {
          segments.push(s.slice(i, i + maxSegmentChars).trim());
        }
      }
    } else if (buffer.length + 1 + s.length <= maxSegmentChars) {
      buffer = `${buffer} ${s}`;
    } else {
      segments.push(buffer);
      buffer = s.length <= maxSegmentChars ? s : '';
      if (s.length > maxSegmentChars) {
        for (let i = 0; i < s.length; i += maxSegmentChars) {
          segments.push(s.slice(i, i + maxSegmentChars).trim());
        }
      }
    }
  }
  if (buffer) segments.push(buffer);
  return segments.filter(Boolean);
}

function computeNextUtcMidnightMs(): number {
  const nextMidnight = new Date();
  nextMidnight.setUTCHours(24, 0, 0, 0);
  return nextMidnight.getTime();
}

function formatQuotaExhaustedNotice(info: {
  isQuota: boolean;
  isDailyQuota: boolean;
  resetEstimate?: string | null;
  retryUntilIso?: string | null;
  retryAfterMs?: number;
  rawReason?: string | null;
}): { userMessage: string; diagnosticDetail: string } {
  const diagnosticDetail = toSanitizedUserTtsMessage(info.rawReason || VOICE_UNAVAILABLE_MESSAGE);
  if (!info.isQuota) {
    return {
      userMessage: diagnosticDetail,
      diagnosticDetail,
    };
  }

  let timingSuffix = '';
  if (info.isDailyQuota && info.resetEstimate) {
    timingSuffix = `Quota resets in ~${info.resetEstimate}.`;
  } else if (info.retryUntilIso) {
    const targetMs = Date.parse(info.retryUntilIso);
    if (Number.isFinite(targetMs) && targetMs > Date.now()) {
      timingSuffix = `Retry available after ${new Date(targetMs).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      })}.`;
    }
  } else if (typeof info.retryAfterMs === 'number' && info.retryAfterMs > 0) {
    timingSuffix = `Retry in ~${Math.max(1, Math.ceil(info.retryAfterMs / 1000))}s.`;
  }

  const userMessage = timingSuffix
    ? `${PREMIUM_QUOTA_EXHAUSTED_MESSAGE} ${timingSuffix}`
    : PREMIUM_QUOTA_EXHAUSTED_MESSAGE;

  return { userMessage, diagnosticDetail };
}

function toSanitizedUserTtsMessage(raw: unknown): string {
  const text = String(raw || '').trim();
  if (!text) return VOICE_UNAVAILABLE_MESSAGE;
  const sanitized = text
    .replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/\bAIza[0-9A-Za-z\-_]{20,}\b/g, '[REDACTED_KEY]')
    .replace(/\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .trim();

  if (
    sanitized.length > 0 &&
    !sanitized.startsWith('{') &&
    !/TypeError|SyntaxError|ReferenceError|ECONNREFUSED/i.test(sanitized)
  ) {
    return sanitized.length > 260 ? `${sanitized.slice(0, 257)}...` : sanitized;
  }

  const lower = sanitized.toLowerCase();
  if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return PREMIUM_QUOTA_EXHAUSTED_MESSAGE;
  }
  return VOICE_UNAVAILABLE_MESSAGE;
}

function recordQuotaExhaustionFromPayload(payload: any, httpStatus?: number): {
  isQuota: boolean;
  isDailyQuota: boolean;
  userMessage: string;
  diagnosticDetail: string;
  resetEstimate: string | null;
  retryUntilIso: string | null;
} {
  const rawReason = String(payload?.reason || payload?.error || '').trim();
  const lower = rawReason.toLowerCase();
  const isQuota =
    httpStatus === 429 ||
    Boolean(payload?.isRateLimit) ||
    Boolean(payload?.isDailyQuota) ||
    Boolean(payload?.billingRequired) ||
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota');
  const isDailyQuota =
    Boolean(payload?.isDailyQuota) ||
    Boolean(payload?.billingRequired) ||
    lower.includes('daily') ||
    lower.includes('free_tier') ||
    lower.includes('enable billing');

  const resetEstimate: string | null =
    typeof payload?.resetEstimate === 'string' && payload.resetEstimate.trim()
      ? payload.resetEstimate.trim()
      : null;

  let retryUntilIso: string | null =
    typeof payload?.retryUntilIso === 'string' && payload.retryUntilIso.trim()
      ? payload.retryUntilIso.trim()
      : null;

  const retryAfterMs = Number(payload?.retryAfterMs) || 0;
  if (isQuota) {
    let targetUntil = 0;
    if (retryUntilIso) {
      const parsed = Date.parse(retryUntilIso);
      if (Number.isFinite(parsed) && parsed > Date.now()) {
        targetUntil = parsed;
      }
    }
    if (!targetUntil) {
      if (isDailyQuota) {
        targetUntil = Math.max(Date.now() + 60 * 1000, computeNextUtcMidnightMs());
        retryUntilIso = new Date(targetUntil).toISOString();
      } else {
        const rpmCooldown = Math.min(180000, Math.max(10000, retryAfterMs || 30000));
        targetUntil = Date.now() + rpmCooldown;
        retryUntilIso = new Date(targetUntil).toISOString();
      }
    }
    ttsUnavailableUntil = targetUntil;
  }

  lastIsDailyQuota = isDailyQuota;
  lastQuotaResetEstimate = resetEstimate;
  lastQuotaRetryUntilIso = retryUntilIso;

  const formatted = formatQuotaExhaustedNotice({
    isQuota,
    isDailyQuota,
    resetEstimate,
    retryUntilIso,
    retryAfterMs,
    rawReason,
  });
  lastCloudFailureReason = formatted.diagnosticDetail;

  return {
    isQuota,
    isDailyQuota,
    userMessage: formatted.userMessage,
    diagnosticDetail: formatted.diagnosticDetail,
    resetEstimate,
    retryUntilIso,
  };
}

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  return (window.AudioContext || (window as any).webkitAudioContext || null) as
    | typeof AudioContext
    | null;
}

function ensureAudioContext(targetSampleRate: number = 24000): AudioContext | null {
  const Ctx = getAudioContextConstructor();
  if (!Ctx) return null;

  if (!audioCtx || audioCtx.state === 'closed') {
    try {
      audioCtx = new Ctx({ sampleRate: targetSampleRate });
    } catch {
      audioCtx = new Ctx();
    }
    gainNode = audioCtx.createGain();
    gainNode.gain.value = 1.0;
    gainNode.connect(audioCtx.destination);
    nextPlayTime = audioCtx.currentTime;
  }

  return audioCtx;
}

function clearProgressTicker() {
  if (progressTickerId) {
    clearInterval(progressTickerId);
    progressTickerId = null;
  }
}

function startWebAudioProgressTicker(sessionId: string) {
  clearProgressTicker();
  progressTickerId = setInterval(() => {
    if (activeSessionId !== sessionId || browserFallbackActive) {
      clearProgressTicker();
      return;
    }
    if (storeState.isPaused) return;
    if (audioCtx && nextPlayTime > playbackStartCtxTime) {
      const total = Math.max(0.15, nextPlayTime - playbackStartCtxTime);
      const elapsed = Math.max(0, audioCtx.currentTime - playbackStartCtxTime);
      const localRatio = Math.min(1, elapsed / total);
      const overall = Math.min(1, Math.max(0, segmentProgressOffset + localRatio * segmentProgressSpan));
      if (Math.abs(overall - storeState.playbackProgress) >= 0.02) {
        setStoreState({ playbackProgress: overall });
      }
    } else if (activeHtmlAudio && activeHtmlAudio.duration > 0) {
      const localRatio = Math.min(1, activeHtmlAudio.currentTime / activeHtmlAudio.duration);
      const overall = Math.min(1, Math.max(0, segmentProgressOffset + localRatio * segmentProgressSpan));
      if (Math.abs(overall - storeState.playbackProgress) >= 0.02) {
        setStoreState({ playbackProgress: overall });
      }
    }
  }, 140);
}

function ensureBrowserVoicesLoaded(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  const synth = window.speechSynthesis;
  const loaded = synth.getVoices();
  if (loaded && loaded.length > 0) {
    cachedBrowserVoices = loaded;
  }
  if (!browserVoicesBound && typeof synth.addEventListener === 'function') {
    browserVoicesBound = true;
    synth.addEventListener('voiceschanged', () => {
      const fresh = synth.getVoices();
      if (fresh && fresh.length > 0) cachedBrowserVoices = fresh;
    });
  }
  return cachedBrowserVoices;
}

/**
 * Must be called synchronously inside a user tap/click handler so Android Chrome & WebView
 * allow Web Audio and Tier 3 SpeechSynthesis playback after async fetch/SSE streaming completes.
 */
export function unlockNeuralAudio(): void {
  const ctx = ensureAudioContext(24000);
  if (ctx) {
    try {
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      const silentBuffer = ctx.createBuffer(1, 1, ctx.sampleRate || 24000);
      const silentSource = ctx.createBufferSource();
      silentSource.buffer = silentBuffer;
      silentSource.connect(gainNode || ctx.destination);
      silentSource.start(0);
    } catch {
      // Ignore transient unlock issues
    }
  }

  // Also prime browser speechSynthesis voices cleanly without interrupting active playback
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    ensureBrowserVoicesLoaded();
    try {
      if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
        const primer = new SpeechSynthesisUtterance('');
        primer.volume = 0;
        window.speechSynthesis.speak(primer);
      }
    } catch {
      // Safe no-op
    }
  }
}

function cancelTier3BrowserSpeech() {
  browserFallbackActive = false;
  browserFallbackChunks = [];
  browserFallbackIndex = 0;
  browserFallbackStartedAnyUtterance = false;
  browserFallbackRequestRef = null;
  if (browserFallbackTimer) {
    clearTimeout(browserFallbackTimer);
    browserFallbackTimer = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {}
  }
}

function transitionToTier3TextFallback(
  sessionId: string,
  request: PendingFallbackRequest | null,
  message: string = VOICE_UNAVAILABLE_MESSAGE,
  meta?: {
    isQuota?: boolean;
    isDailyQuota?: boolean;
    resetEstimate?: string | null;
    retryUntilIso?: string | null;
    diagnosticDetail?: string | null;
  }
) {
  if (activeSessionId && activeSessionId !== sessionId) return;
  const errCb = activeOnErrorCallback;
  cancelTier3BrowserSpeech();
  activeSessionId = null;
  activeOnEndCallback = undefined;
  activeOnErrorCallback = undefined;
  streamCompletedForActiveSession = false;
  nextPlayTime = 0;
  clearProgressTicker();
  if (request) {
    lastSpeechRequest = request;
  }

  setStoreState({
    isLoadingAudio: false,
    isSpeaking: false,
    isPaused: false,
    isPreviewing: null,
    currentMessageId: null,
    activeTier: 'text_only_fallback',
    activeProviderUsed: 'Text Only',
    activeModelUsed: '',
    isQuotaExhausted: meta?.isQuota ?? storeState.isQuotaExhausted,
    isDailyQuotaExhausted: meta?.isDailyQuota ?? storeState.isDailyQuotaExhausted,
    quotaResetEstimate: meta?.resetEstimate ?? storeState.quotaResetEstimate,
    quotaRetryUntilIso: meta?.retryUntilIso ?? storeState.quotaRetryUntilIso,
    lastCloudReason: meta?.diagnosticDetail ?? storeState.lastCloudReason,
    needsFallbackPrompt: false,
    fallbackNotice: null,
    canRetryAudio: Boolean(lastSpeechRequest),
    ttsError: message,
    playbackProgress: 0,
  });
  errCb?.(message);
}

function speakTier3Chunk(sessionId: string) {
  if (activeSessionId !== sessionId || !browserFallbackActive) return;
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
    transitionToTier3TextFallback(sessionId, browserFallbackRequestRef, VOICE_UNAVAILABLE_MESSAGE);
    return;
  }
  if (storeState.isPaused) return;

  if (browserFallbackIndex >= browserFallbackChunks.length) {
    browserFallbackActive = false;
    browserFallbackRequestRef = null;
    streamCompletedForActiveSession = true;
    setStoreState({ playbackProgress: 1 });
    finalizeActivePlaybackIfDone(sessionId);
    return;
  }

  const chunk = browserFallbackChunks[browserFallbackIndex];
  const detection = detectSpeechLanguage(chunk, browserFallbackLangHint);
  const voices = ensureBrowserVoicesLoaded();
  const chosenVoice = selectBestSpeechVoice(voices, detection, null, browserFallbackGender);

  const utterance = new SpeechSynthesisUtterance(chunk);
  if (chosenVoice) {
    utterance.voice = chosenVoice;
    utterance.lang = (chosenVoice.lang || detection.bcp47).replace('_', '-');
  } else {
    utterance.lang = detection.bcp47;
  }

  utterance.rate = Math.max(0.75, Math.min(1.5, browserFallbackRate));
  utterance.volume = Math.max(0.05, Math.min(1.0, browserFallbackVolume));

  // Distinguish Male (Aarav) vs Female (Kavya) even when OS exposes only one voice
  if (browserFallbackGender === 'male') {
    const voiceLooksMale = chosenVoice && /rishi|prabhat|madhur|hemant|ravi|daniel|david|alex|male/i.test(chosenVoice.name);
    utterance.pitch = voiceLooksMale ? 0.96 : 0.86;
  } else {
    const voiceLooksFemale = chosenVoice && /lekha|veena|swara|neerja|kalpana|heera|samantha|aria|female/i.test(chosenVoice.name);
    utterance.pitch = voiceLooksFemale ? 1.02 : 1.1;
  }

  const totalChunks = Math.max(1, browserFallbackChunks.length);
  const completedIdx = browserFallbackIndex;

  utterance.onstart = () => {
    if (activeSessionId !== sessionId || !browserFallbackActive) return;
    browserFallbackStartedAnyUtterance = true;
    setStoreState({
      isLoadingAudio: false,
      isSpeaking: true,
      isPaused: false,
      activeModelUsed: chosenVoice ? chosenVoice.name : `OS ${detection.bcp47}`,
      playbackProgress: Math.min(0.98, Math.max(0.03, completedIdx / totalChunks)),
    });
  };

  utterance.onend = () => {
    if (activeSessionId !== sessionId || !browserFallbackActive) return;
    if (storeState.isPaused) return;
    browserFallbackStartedAnyUtterance = true;
    browserFallbackIndex++;
    setStoreState({
      playbackProgress: Math.min(1, browserFallbackIndex / totalChunks),
    });
    speakTier3Chunk(sessionId);
  };

  utterance.onerror = (evt) => {
    if (activeSessionId !== sessionId || !browserFallbackActive) return;
    if (evt?.error === 'interrupted' || evt?.error === 'canceled') return;
    if (!browserFallbackStartedAnyUtterance) {
      transitionToTier3TextFallback(sessionId, browserFallbackRequestRef, VOICE_UNAVAILABLE_MESSAGE);
      return;
    }
    browserFallbackIndex++;
    if (browserFallbackIndex < browserFallbackChunks.length) {
      speakTier3Chunk(sessionId);
    } else {
      browserFallbackActive = false;
      browserFallbackRequestRef = null;
      streamCompletedForActiveSession = true;
      finalizeActivePlaybackIfDone(sessionId);
    }
  };

  try {
    window.speechSynthesis.speak(utterance);
  } catch {
    transitionToTier3TextFallback(sessionId, browserFallbackRequestRef, VOICE_UNAVAILABLE_MESSAGE);
  }
}

function startTier3BrowserFallbackPlayback(opts: {
  sessionId: string;
  messageId: string;
  rawText: string;
  gender: BinaryVoiceGender;
  langHint: string;
  speed: number;
  volume: number;
  cloudReason?: string;
  fallbackNotice?: string | null;
  allowAutoFallback?: boolean;
  isPreview?: boolean;
  isQuota?: boolean;
  isDailyQuota?: boolean;
  resetEstimate?: string | null;
  retryUntilIso?: string | null;
  requestRef?: PendingFallbackRequest | null;
  onStart?: () => void;
  onProviderUsed?: (provider: string, modelUsed?: string, tier?: VoiceTier) => void;
}): boolean {
  if (storeState.voiceOutputMode === 'text_only') return false;
  if (storeState.voiceOutputMode === 'premium' && !opts.allowAutoFallback) return false;
  if (
    typeof window === 'undefined' ||
    !('speechSynthesis' in window) ||
    typeof SpeechSynthesisUtterance === 'undefined'
  ) {
    return false;
  }

  const chunkLimit = isAndroidChromeBrowser() ? 160 : 210;
  const chunks = buildSpeechChunks(opts.rawText, chunkLimit);
  if (chunks.length === 0) return false;

  cancelTier3BrowserSpeech();
  const voices = ensureBrowserVoicesLoaded();
  const detection = detectSpeechLanguage(opts.rawText, opts.langHint);
  const chosenVoice = selectBestSpeechVoice(voices, detection, null, opts.gender);
  const modelLabel = chosenVoice ? chosenVoice.name : `Browser ${detection.bcp47}`;

  browserFallbackActive = true;
  browserFallbackChunks = chunks;
  browserFallbackIndex = 0;
  browserFallbackGender = opts.gender;
  browserFallbackLangHint = opts.langHint;
  browserFallbackRate = opts.speed;
  browserFallbackVolume = opts.volume;
  browserFallbackStartedAnyUtterance = false;
  browserFallbackRequestRef = opts.requestRef || null;
  streamCompletedForActiveSession = false;

  setStoreState({
    isLoadingAudio: false,
    isSpeaking: true,
    isPaused: false,
    isPreviewing: opts.isPreview ? opts.gender : null,
    currentMessageId: opts.isPreview ? null : opts.messageId,
    activeLanguage: detection.language,
    activeTier: 'tertiary_browser_local',
    activeProviderUsed: BROWSER_VOICE_LABEL,
    activeModelUsed: modelLabel,
    lastCloudReason: opts.cloudReason || storeState.lastCloudReason,
    isQuotaExhausted: opts.isQuota ?? storeState.isQuotaExhausted,
    isDailyQuotaExhausted: opts.isDailyQuota ?? storeState.isDailyQuotaExhausted,
    quotaResetEstimate: opts.resetEstimate ?? storeState.quotaResetEstimate,
    quotaRetryUntilIso: opts.retryUntilIso ?? storeState.quotaRetryUntilIso,
    needsFallbackPrompt: false,
    fallbackNotice: opts.fallbackNotice ?? null,
    canRetryAudio: false,
    ttsError: null,
    playbackProgress: 0.02,
  });

  opts.onProviderUsed?.(BROWSER_VOICE_LABEL, modelLabel, 'tertiary_browser_local');
  opts.onStart?.();

  // Short Android-safe cancel settle delay before queueing first utterance
  browserFallbackTimer = setTimeout(() => {
    browserFallbackTimer = null;
    if (activeSessionId === opts.sessionId && browserFallbackActive) {
      speakTier3Chunk(opts.sessionId);
    }
  }, 65);

  return true;
}

function finalizeActivePlaybackIfDone(sessionId: string) {
  if (activeSessionId !== sessionId) return;
  if (!streamCompletedForActiveSession) return;
  if (browserFallbackActive || activeSources.length > 0 || activeHtmlAudio) return;

  clearProgressTicker();
  const cb = activeOnEndCallback;
  activeSessionId = null;
  activeOnEndCallback = undefined;
  activeOnErrorCallback = undefined;
  streamCompletedForActiveSession = false;
  nextPlayTime = 0;

  setStoreState({
    isLoadingAudio: false,
    isSpeaking: false,
    isPaused: false,
    isPreviewing: null,
    currentMessageId: null,
    playbackProgress: 0,
  });

  if (cb) {
    setTimeout(() => cb(), 120);
  }
}

export function stopNeuralVoice(): void {
  activeSessionId = null;
  inFlightCacheKey = null;
  streamCompletedForActiveSession = false;
  activeOnEndCallback = undefined;
  activeOnErrorCallback = undefined;
  nextPlayTime = 0;
  playbackStartCtxTime = 0;
  clearProgressTicker();
  cancelTier3BrowserSpeech();

  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }

  if (activeSources.length > 0) {
    for (const src of activeSources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {}
    }
    activeSources = [];
  }

  if (activeHtmlAudio) {
    try {
      activeHtmlAudio.pause();
      activeHtmlAudio.onended = null;
      activeHtmlAudio.onerror = null;
      activeHtmlAudio.src = '';
    } catch {}
    activeHtmlAudio = null;
  }

  if (audioCtx && audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {});
  }

  setStoreState({
    isLoadingAudio: false,
    isSpeaking: false,
    isPaused: false,
    isPreviewing: null,
    currentMessageId: null,
    playbackProgress: 0,
  });
}

export async function pauseNeuralVoice(): Promise<void> {
  if (!storeState.isSpeaking || storeState.isPaused) return;
  try {
    setStoreState({ isPaused: true });
    if (browserFallbackActive && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
      return;
    }
    if (activeHtmlAudio && !activeHtmlAudio.paused) {
      activeHtmlAudio.pause();
    }
    if (audioCtx && audioCtx.state === 'running') {
      await audioCtx.suspend();
    }
  } catch {}
}

export async function resumeNeuralVoice(): Promise<void> {
  if (!storeState.isPaused) return;
  try {
    setStoreState({ isPaused: false });
    if (browserFallbackActive && activeSessionId) {
      speakTier3Chunk(activeSessionId);
      return;
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }
    if (activeHtmlAudio && activeHtmlAudio.paused) {
      await activeHtmlAudio.play();
    }
  } catch {}
}

function schedulePcmBase64Chunk(
  base64Pcm: string,
  sampleRate: number,
  sessionId: string,
  playbackRate: number,
  pitch: number,
  volume: number
): boolean {
  if (activeSessionId !== sessionId) return false;
  const ctx = ensureAudioContext(sampleRate);
  if (!ctx || !gainNode) return false;

  if (ctx.state === 'suspended' && !storeState.isPaused) {
    void ctx.resume().catch(() => {});
  }
  gainNode.gain.value = Math.max(0.05, Math.min(1.0, volume));

  const binary = atob(base64Pcm);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
  if (int16.length === 0) return false;

  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 32768;
  }

  const audioBuffer = ctx.createBuffer(1, float32.length, sampleRate);
  audioBuffer.copyToChannel(float32, 0);

  const source = ctx.createBufferSource();
  source.buffer = audioBuffer;
  source.playbackRate.value = Math.max(0.75, Math.min(1.5, playbackRate));
  if (typeof source.detune !== 'undefined' && pitch !== 1.0) {
    source.detune.value = (pitch - 1.0) * 600;
  }
  source.connect(gainNode);

  const startAt = Math.max(ctx.currentTime + 0.02, nextPlayTime);
  if (activeSources.length === 0) {
    playbackStartCtxTime = startAt;
    startWebAudioProgressTicker(sessionId);
  }
  const effectiveDuration = audioBuffer.duration / source.playbackRate.value;
  nextPlayTime = startAt + effectiveDuration;

  activeSources.push(source);
  source.onended = () => {
    activeSources = activeSources.filter((s) => s !== source);
    try {
      source.disconnect();
    } catch {}
    finalizeActivePlaybackIfDone(sessionId);
  };

  if (storeState.isLoadingAudio || !storeState.isSpeaking) {
    setStoreState({
      isLoadingAudio: false,
      isSpeaking: true,
      isPaused: false,
    });
  }

  source.start(startAt);
  return true;
}

function dataUrlToArrayBuffer(dataUrl: string): ArrayBuffer | null {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const header = dataUrl.slice(0, commaIdx);
  const payload = dataUrl.slice(commaIdx + 1);
  if (!/;base64/i.test(header)) return null;
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function playAudioUrlViaWebAudioOrHtml(
  audioUrl: string,
  sessionId: string,
  playbackRate: number,
  volume: number
): Promise<void> {
  if (activeSessionId !== sessionId) return;

  const ctx = ensureAudioContext(24000);
  if (ctx && gainNode) {
    try {
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      gainNode.gain.value = Math.max(0.05, Math.min(1.0, volume));

      let arrayBuffer = dataUrlToArrayBuffer(audioUrl);
      if (!arrayBuffer) {
        const fetched = await fetch(audioUrl);
        arrayBuffer = await fetched.arrayBuffer();
      }

      if (activeSessionId !== sessionId) return;
      const decoded = await ctx.decodeAudioData(arrayBuffer);
      if (activeSessionId !== sessionId) return;

      const source = ctx.createBufferSource();
      source.buffer = decoded;
      source.playbackRate.value = Math.max(0.75, Math.min(1.5, playbackRate));
      source.connect(gainNode);

      activeSources.push(source);
      streamCompletedForActiveSession = true;
      source.onended = () => {
        activeSources = activeSources.filter((s) => s !== source);
        try {
          source.disconnect();
        } catch {}
        finalizeActivePlaybackIfDone(sessionId);
      };

      setStoreState({
        isLoadingAudio: false,
        isSpeaking: true,
        isPaused: false,
      });

      source.start(0);
      return;
    } catch {
      // Fallback cleanly to HTML5 Audio element if decodeAudioData cannot decode container
    }
  }

  if (activeSessionId !== sessionId) return;
  const audio = new Audio(audioUrl);
  audio.playbackRate = Math.max(0.75, Math.min(1.5, playbackRate));
  audio.volume = Math.max(0.05, Math.min(1.0, volume));
  activeHtmlAudio = audio;
  streamCompletedForActiveSession = true;

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const settleOk = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    const settleErr = (msg: string) => {
      if (!settled) {
        settled = true;
        reject(new Error(msg));
      }
    };

    audio.onplaying = () => {
      settleOk();
    };
    audio.onended = () => {
      if (activeHtmlAudio === audio) activeHtmlAudio = null;
      finalizeActivePlaybackIfDone(sessionId);
      settleOk();
    };
    audio.onerror = () => {
      if (activeHtmlAudio === audio) activeHtmlAudio = null;
      settleErr('Audio playback failed on device output.');
    };

    setStoreState({
      isLoadingAudio: false,
      isSpeaking: true,
      isPaused: false,
    });
    audio.play().then(settleOk).catch((err) => {
      if (activeHtmlAudio === audio) activeHtmlAudio = null;
      settleErr(err?.message || 'Audio playback failed on device output.');
    });
  });
}

async function waitForAudioDrain(sessionId: string): Promise<void> {
  while (
    activeSessionId === sessionId &&
    (activeSources.length > 0 || activeHtmlAudio !== null)
  ) {
    await new Promise((r) => setTimeout(r, 90));
  }
}

export function setNeuralVoiceOutputMode(mode: VoiceOutputMode): void {
  const prev = storeState.voiceOutputMode;
  try {
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_KEY_VOICE_OUTPUT_MODE, mode);
    }
  } catch {}

  if (mode === 'text_only') {
    stopNeuralVoice();
    pendingFallbackRequest = null;
    setStoreState({
      voiceOutputMode: 'text_only',
      allowLocalFallback: false,
      needsFallbackPrompt: false,
      fallbackNotice: null,
      canRetryAudio: false,
      ttsError: null,
      activeProviderUsed: '',
      activeModelUsed: '',
      activeTier: '',
    });
    return;
  }

  if (mode === 'premium') {
    if (prev === 'browser' && (browserFallbackActive || storeState.activeTier === 'tertiary_browser_local')) {
      stopNeuralVoice();
    }
    setStoreState({
      voiceOutputMode: 'premium',
      allowLocalFallback: false,
      needsFallbackPrompt: false,
      fallbackNotice: null,
      activeProviderUsed:
        storeState.activeTier === 'tertiary_browser_local' ? '' : storeState.activeProviderUsed,
      activeModelUsed:
        storeState.activeTier === 'tertiary_browser_local' ? '' : storeState.activeModelUsed,
      activeTier:
        storeState.activeTier === 'tertiary_browser_local' ? '' : storeState.activeTier,
    });
    return;
  }

  // mode === 'browser' (Free Built-In Browser Voice)
  if (prev === 'premium' && storeState.isLoadingAudio) {
    stopNeuralVoice();
  }
  setStoreState({
    voiceOutputMode: 'browser',
    allowLocalFallback: true,
    needsFallbackPrompt: false,
    fallbackNotice: null,
    canRetryAudio: false,
    ttsError: null,
  });
}

export async function confirmBrowserFallbackPlayback(): Promise<void> {
  const pending = pendingFallbackRequest;
  pendingFallbackRequest = null;
  setNeuralVoiceOutputMode('browser');
  if (!pending) return;

  if (pending.kind === 'preview') {
    await previewNeuralVoice(pending.gender, pending.options);
  } else {
    await speakNeuralVoice(pending.messageId, pending.rawText, pending.options);
  }
}

export function dismissFallbackPrompt(): void {
  pendingFallbackRequest = null;
  setStoreState({
    needsFallbackPrompt: false,
    fallbackNotice: null,
    ttsError: null,
  });
}

export async function retryLastSpeech(): Promise<void> {
  const req = lastSpeechRequest;
  if (!req) return;
  if (req.kind === 'preview') {
    await previewNeuralVoice(req.gender, req.options);
  } else {
    await speakNeuralVoice(req.messageId, req.rawText, req.options);
  }
}

export function syncVoiceHealthState(healthData: any, options: { probed?: boolean } = {}): void {
  const t1 = healthData?.tier1Primary;
  if (!t1) return;
  if (t1.status === 'daily_quota_exhausted' || t1.status === 'rate_limited') {
    const isDaily = t1.status === 'daily_quota_exhausted';
    const untilMs = t1.retryUntilIso ? Date.parse(t1.retryUntilIso) : 0;
    const fallbackUntil = isDaily
      ? Math.max(Date.now() + 60 * 1000, computeNextUtcMidnightMs())
      : Date.now() + Math.max(10000, Number(t1.retryAfterMs) || 30000);
    ttsUnavailableUntil = Number.isFinite(untilMs) && untilMs > Date.now() ? untilMs : fallbackUntil;
    lastIsDailyQuota = isDaily;
    lastQuotaResetEstimate = typeof t1.resetEstimate === 'string' ? t1.resetEstimate : null;
    lastQuotaRetryUntilIso = new Date(ttsUnavailableUntil).toISOString();
    lastCloudFailureReason = toSanitizedUserTtsMessage(t1.diagnosticMessage || t1.reason || '');

    setStoreState({
      isQuotaExhausted: true,
      isDailyQuotaExhausted: isDaily,
      quotaResetEstimate: lastQuotaResetEstimate,
      quotaRetryUntilIso: lastQuotaRetryUntilIso,
      lastCloudReason: lastCloudFailureReason,
    });
  } else if (options.probed && t1.status === 'healthy' && t1.healthy) {
    // Only clear client cooldown after a real live probe confirmed recovery
    ttsUnavailableUntil = 0;
    lastIsDailyQuota = false;
    lastQuotaResetEstimate = null;
    lastQuotaRetryUntilIso = null;
    lastCloudFailureReason = null;
    setStoreState({
      isQuotaExhausted: false,
      isDailyQuotaExhausted: false,
      quotaResetEstimate: null,
      quotaRetryUntilIso: null,
      needsFallbackPrompt: false,
      fallbackNotice: null,
      lastCloudReason: null,
      ttsError: null,
    });
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  outerSignal: AbortSignal,
  timeoutMs: number = 15000
): Promise<Response> {
  const timeoutController = new AbortController();
  let timedOut = false;
  const onOuterAbort = () => timeoutController.abort();
  if (outerSignal.aborted) {
    timeoutController.abort();
  } else {
    outerSignal.addEventListener('abort', onOuterAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    timeoutController.abort();
  }, timeoutMs);

  try {
    return await fetch(url, { ...init, signal: timeoutController.signal });
  } catch (err: any) {
    if (timedOut) {
      const timeoutErr: any = new Error('Voice synthesis timed out.');
      timeoutErr.__isTransientNetwork = true;
      throw timeoutErr;
    }
    if (err?.name === 'AbortError' || outerSignal.aborted) {
      throw err;
    }
    err.__isTransientNetwork = true;
    throw err;
  } finally {
    clearTimeout(timer);
    outerSignal.removeEventListener('abort', onOuterAbort);
  }
}

export async function previewNeuralVoice(
  gender: VoiceGender,
  options: Pick<NeuralSpeakOptions, 'tone' | 'speed' | 'volume' | 'voiceIdOverride'> = {}
): Promise<void> {
  unlockNeuralAudio();
  const binaryGender = toBinaryVoiceGender(gender);
  if (storeState.isPreviewing === binaryGender) {
    stopNeuralVoice();
    return;
  }

  if (storeState.voiceOutputMode === 'text_only') {
    stopNeuralVoice();
    setStoreState({
      ttsError: 'Voice output is currently set to Text Only. Switch to Premium AI Voice or Browser Voice to hear previews.',
    });
    return;
  }

  stopNeuralVoice();
  const profile = KYRON_VOICE_PROFILES[binaryGender];
  const effectiveVoiceId = options.voiceIdOverride || profile.voiceId;
  const effectiveTone = options.tone || storeState.tone || 'warm';
  const previewCacheKey = `preview:${binaryGender}:${effectiveVoiceId}:${effectiveTone}`;
  const sessionId = `preview-${binaryGender}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  activeSessionId = sessionId;
  streamCompletedForActiveSession = false;
  segmentProgressOffset = 0;
  segmentProgressSpan = 1;

  const previewRequestRef: PendingFallbackRequest = {
    kind: 'preview',
    gender: binaryGender,
    options,
  };
  lastSpeechRequest = previewRequestRef;

  const fallbackPreviewText =
    binaryGender === 'male'
      ? 'Namaste! Main Aarav hoon, aapka KYRON AI assistant. Bataiye aaj main aapki kya help kar sakta hoon?'
      : 'Namaste! Main Kavya hoon, aapki KYRON AI voice companion. Bataiye aaj hum kya shuru karein?';

  // User explicitly selected Browser Voice (Free) mode
  if (storeState.voiceOutputMode === 'browser') {
    const startedLocal = startTier3BrowserFallbackPlayback({
      sessionId,
      messageId: `preview-${binaryGender}`,
      rawText: fallbackPreviewText,
      gender: binaryGender,
      langHint: 'en-IN',
      speed: options.speed ?? storeState.rate ?? 1.0,
      volume: options.volume ?? 1.0,
      isPreview: true,
      requestRef: previewRequestRef,
    });
    if (!startedLocal) {
      transitionToTier3TextFallback(sessionId, previewRequestRef, VOICE_UNAVAILABLE_MESSAGE);
    }
    return;
  }

  const cachedPreview = clientAudioCache.get(previewCacheKey);
  if (cachedPreview && cachedPreview.kind === 'audioUrl') {
    const tier = classifyProviderTier(cachedPreview.providerUsed);
    setStoreState({
      isLoadingAudio: true,
      isSpeaking: false,
      isPaused: false,
      isPreviewing: binaryGender,
      ttsError: null,
      fallbackNotice: null,
      canRetryAudio: false,
      needsFallbackPrompt: false,
      activeLanguage: 'hinglish',
      activeProviderUsed: cachedPreview.providerUsed,
      activeModelUsed: cachedPreview.modelUsed,
      activeTier: tier,
      playbackProgress: 0,
    });
    try {
      startWebAudioProgressTicker(sessionId);
      await playAudioUrlViaWebAudioOrHtml(
        cachedPreview.audioUrl,
        sessionId,
        options.speed ?? storeState.rate ?? 1.0,
        options.volume ?? 1.0
      );
      return;
    } catch {
      // Cached playback failed -> fall through cleanly to Tier 2 Browser Voice
    }
  }

  // If cloud quota cooldown is active, immediately use Free Browser Voice (Tier 2) without hitting quota-exhausted API
  if (Date.now() < ttsUnavailableUntil) {
    const formatted = formatQuotaExhaustedNotice({
      isQuota: true,
      isDailyQuota: lastIsDailyQuota,
      resetEstimate: lastQuotaResetEstimate,
      retryUntilIso: lastQuotaRetryUntilIso,
      retryAfterMs: Math.max(0, ttsUnavailableUntil - Date.now()),
      rawReason: lastCloudFailureReason,
    });
    const startedAutoFallback = startTier3BrowserFallbackPlayback({
      sessionId,
      messageId: `preview-${binaryGender}`,
      rawText: fallbackPreviewText,
      gender: binaryGender,
      langHint: 'en-IN',
      speed: options.speed ?? storeState.rate ?? 1.0,
      volume: options.volume ?? 1.0,
      isPreview: true,
      allowAutoFallback: true,
      cloudReason: formatted.diagnosticDetail,
      fallbackNotice: 'Cloud TTS quota active — switched automatically to Free Browser Voice.',
      isQuota: true,
      isDailyQuota: lastIsDailyQuota,
      resetEstimate: lastQuotaResetEstimate,
      retryUntilIso: lastQuotaRetryUntilIso,
      requestRef: previewRequestRef,
    });
    if (!startedAutoFallback) {
      transitionToTier3TextFallback(sessionId, previewRequestRef, VOICE_UNAVAILABLE_MESSAGE, {
        isQuota: true,
        isDailyQuota: lastIsDailyQuota,
        resetEstimate: lastQuotaResetEstimate,
        retryUntilIso: lastQuotaRetryUntilIso,
        diagnosticDetail: formatted.diagnosticDetail,
      });
    }
    return;
  }

  const controller = new AbortController();
  activeAbortController = controller;

  setStoreState({
    isLoadingAudio: true,
    isSpeaking: false,
    isPaused: false,
    isPreviewing: binaryGender,
    ttsError: null,
    fallbackNotice: null,
    canRetryAudio: false,
    needsFallbackPrompt: false,
    activeLanguage: 'hinglish',
    playbackProgress: 0,
  });

  try {
    const res = await fetchWithTimeout(
      '/api/voice/preview',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gender: binaryGender,
          voiceId: effectiveVoiceId,
          provider: profile.provider,
          lang: 'en-IN',
          accent: 'Indian',
          tone: effectiveTone,
          speed: options.speed ?? storeState.rate ?? 1.0,
        }),
      },
      controller.signal,
      15000
    );

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.audioUrl) {
      const meta = recordQuotaExhaustionFromPayload(data, res.status);
      const err: any = new Error(meta.userMessage);
      err.__ttsMeta = meta;
      throw err;
    }
    if (activeSessionId !== sessionId) return;

    ttsUnavailableUntil = 0;
    lastIsDailyQuota = false;
    lastQuotaResetEstimate = null;
    lastQuotaRetryUntilIso = null;
    lastCloudFailureReason = null;
    pendingFallbackRequest = null;

    const providerUsed = data.providerUsed || 'gemini';
    const modelUsed = data.modelUsed || '';
    const tier = classifyProviderTier(providerUsed);
    setClientAudioCache(previewCacheKey, {
      kind: 'audioUrl',
      audioUrl: data.audioUrl,
      providerUsed,
      modelUsed,
    });

    setStoreState({
      activeProviderUsed: providerUsed,
      activeModelUsed: modelUsed,
      activeTier: tier,
      isQuotaExhausted: false,
      isDailyQuotaExhausted: false,
      quotaResetEstimate: null,
      quotaRetryUntilIso: null,
      needsFallbackPrompt: false,
      fallbackNotice: null,
      canRetryAudio: false,
      lastCloudReason: null,
      ttsError: null,
    });

    startWebAudioProgressTicker(sessionId);
    await playAudioUrlViaWebAudioOrHtml(
      data.audioUrl,
      sessionId,
      options.speed ?? storeState.rate ?? 1.0,
      options.volume ?? 1.0
    );
  } catch (err: any) {
    if (err?.name === 'AbortError' && controller.signal.aborted) return;
    if (activeSessionId === sessionId) {
      const meta = err?.__ttsMeta || recordQuotaExhaustionFromPayload({ error: err?.message });
      const notice = meta.isQuota
        ? 'Cloud voice quota limit reached — playing via Free Browser Voice.'
        : 'Cloud voice temporarily unreachable — playing via Free Browser Voice.';
      const startedAutoFallback = startTier3BrowserFallbackPlayback({
        sessionId,
        messageId: `preview-${binaryGender}`,
        rawText: fallbackPreviewText,
        gender: binaryGender,
        langHint: 'en-IN',
        speed: options.speed ?? storeState.rate ?? 1.0,
        volume: options.volume ?? 1.0,
        isPreview: true,
        allowAutoFallback: true,
        cloudReason: meta.diagnosticDetail,
        fallbackNotice: notice,
        isQuota: meta.isQuota,
        isDailyQuota: meta.isDailyQuota,
        resetEstimate: meta.resetEstimate,
        retryUntilIso: meta.retryUntilIso,
        requestRef: previewRequestRef,
      });
      if (!startedAutoFallback) {
        transitionToTier3TextFallback(sessionId, previewRequestRef, VOICE_UNAVAILABLE_MESSAGE, {
          isQuota: meta.isQuota,
          isDailyQuota: meta.isDailyQuota,
          resetEstimate: meta.resetEstimate,
          retryUntilIso: meta.retryUntilIso,
          diagnosticDetail: meta.diagnosticDetail,
        });
      }
    }
  }
}

export async function speakNeuralVoice(
  messageId: string,
  rawText: string,
  options: NeuralSpeakOptions = {}
): Promise<void> {
  unlockNeuralAudio();

  const toggleSame =
    storeState.currentMessageId === messageId &&
    (storeState.isSpeaking || storeState.isPaused || storeState.isLoadingAudio);
  if (toggleSame) {
    stopNeuralVoice();
    return;
  }

  // Strict: Text Only disables voice output cleanly
  if (storeState.voiceOutputMode === 'text_only') {
    options.onEnd?.();
    return;
  }

  if (storeState.isMuted) {
    options.onEnd?.();
    return;
  }

  // Normalize FULL response without cutting off long answers at 1800 chars
  const normalized = normalizeTextForSpeech(rawText, {
    language: options.lang || 'en-IN',
    autoPunctuation: options.autoPunctuation ?? true,
    maxLength: 15000,
  });
  if (!normalized) {
    options.onEnd?.();
    return;
  }

  const segments = splitIntoSpeakableSegments(normalized, 1300);
  const detection = detectPromptLanguage(normalized, options.lang);
  const effectiveGender = toBinaryVoiceGender(options.genderOverride || storeState.voiceGender);
  const profile = KYRON_VOICE_PROFILES[effectiveGender];
  const effectiveVoiceId = options.voiceIdOverride || storeState.voiceId || profile.voiceId;
  const effectiveProvider = options.providerOverride || storeState.provider || profile.provider;
  const effectiveTone = options.tone || storeState.tone || 'warm';
  const effectiveLang =
    options.lang ||
    (detection.detectedLanguage === 'hindi' || detection.detectedLanguage === 'hinglish'
      ? 'hi-IN'
      : 'en-IN');

  const clientCacheKey = `${effectiveGender}:${effectiveVoiceId}:${effectiveLang}:${effectiveTone}:${normalized}`;
  if (inFlightCacheKey === clientCacheKey && storeState.isLoadingAudio) {
    return;
  }

  stopNeuralVoice();

  const sessionId = `tts-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  activeSessionId = sessionId;
  streamCompletedForActiveSession = false;
  activeOnEndCallback = options.onEnd;
  activeOnErrorCallback = options.onError;
  segmentProgressOffset = 0;
  segmentProgressSpan = 1;
  const speechRequestRef: PendingFallbackRequest = { kind: 'speech', messageId, rawText, options };
  lastSpeechRequest = speechRequestRef;

  // User explicitly selected Browser Voice (Free)
  if (storeState.voiceOutputMode === 'browser') {
    const startedLocal = startTier3BrowserFallbackPlayback({
      sessionId,
      messageId,
      rawText,
      gender: effectiveGender,
      langHint: effectiveLang,
      speed: options.speed ?? storeState.rate ?? 1.0,
      volume: options.volume ?? 1.0,
      requestRef: speechRequestRef,
      onStart: options.onStart,
      onProviderUsed: options.onProviderUsed,
    });
    if (!startedLocal) {
      transitionToTier3TextFallback(sessionId, speechRequestRef, VOICE_UNAVAILABLE_MESSAGE);
    }
    return;
  }

  // Replay directly from client audio cache if single-segment cached (zero API calls)
  const cachedEntry = clientAudioCache.get(clientCacheKey);
  if (cachedEntry && segments.length === 1) {
    const tier = classifyProviderTier(cachedEntry.providerUsed);
    setStoreState({
      isLoadingAudio: true,
      isSpeaking: false,
      isPaused: false,
      isPreviewing: null,
      currentMessageId: messageId,
      activeLanguage: detection.detectedLanguage,
      activeProviderUsed: cachedEntry.providerUsed,
      activeModelUsed: cachedEntry.modelUsed,
      activeTier: tier,
      needsFallbackPrompt: false,
      fallbackNotice: null,
      canRetryAudio: false,
      ttsError: null,
      playbackProgress: 0,
    });
    options.onProviderUsed?.(cachedEntry.providerUsed, cachedEntry.modelUsed, tier);

    if (cachedEntry.kind === 'audioUrl') {
      try {
        options.onStart?.();
        startWebAudioProgressTicker(sessionId);
        await playAudioUrlViaWebAudioOrHtml(
          cachedEntry.audioUrl,
          sessionId,
          options.speed ?? storeState.rate ?? 1.0,
          options.volume ?? 1.0
        );
        return;
      } catch {
        // Cached playback failed -> proceed to automatic Tier 2 fallback or fresh fetch
      }
    } else {
      let scheduledAny = false;
      for (const chunk of cachedEntry.pcmChunks) {
        if (activeSessionId !== sessionId) return;
        const ok = schedulePcmBase64Chunk(
          chunk,
          cachedEntry.sampleRate,
          sessionId,
          options.speed ?? storeState.rate ?? 1.0,
          options.pitch ?? 1.0,
          options.volume ?? 1.0
        );
        if (ok && !scheduledAny) {
          scheduledAny = true;
          options.onStart?.();
        }
      }
      if (scheduledAny) {
        streamCompletedForActiveSession = true;
        finalizeActivePlaybackIfDone(sessionId);
        return;
      }
    }
  }

  // If cloud quota cooldown is active, NEVER spam TTS API — automatically speak via Free Browser Voice (Tier 2)
  if (Date.now() < ttsUnavailableUntil) {
    const formatted = formatQuotaExhaustedNotice({
      isQuota: true,
      isDailyQuota: lastIsDailyQuota,
      resetEstimate: lastQuotaResetEstimate,
      retryUntilIso: lastQuotaRetryUntilIso,
      retryAfterMs: Math.max(0, ttsUnavailableUntil - Date.now()),
      rawReason: lastCloudFailureReason,
    });
    const startedAutoFallback = startTier3BrowserFallbackPlayback({
      sessionId,
      messageId,
      rawText,
      gender: effectiveGender,
      langHint: effectiveLang,
      speed: options.speed ?? storeState.rate ?? 1.0,
      volume: options.volume ?? 1.0,
      allowAutoFallback: true,
      cloudReason: formatted.diagnosticDetail,
      fallbackNotice: 'Cloud TTS quota active — switched automatically to Free Browser Voice.',
      isQuota: true,
      isDailyQuota: lastIsDailyQuota,
      resetEstimate: lastQuotaResetEstimate,
      retryUntilIso: lastQuotaRetryUntilIso,
      requestRef: speechRequestRef,
      onStart: options.onStart,
      onProviderUsed: options.onProviderUsed,
    });
    if (!startedAutoFallback) {
      transitionToTier3TextFallback(sessionId, speechRequestRef, VOICE_UNAVAILABLE_MESSAGE, {
        isQuota: true,
        isDailyQuota: lastIsDailyQuota,
        resetEstimate: lastQuotaResetEstimate,
        retryUntilIso: lastQuotaRetryUntilIso,
        diagnosticDetail: formatted.diagnosticDetail,
      });
    }
    return;
  }

  inFlightCacheKey = clientCacheKey;
  const controller = new AbortController();
  activeAbortController = controller;

  setStoreState({
    isLoadingAudio: true,
    isSpeaking: false,
    isPaused: false,
    isPreviewing: null,
    currentMessageId: messageId,
    activeLanguage: detection.detectedLanguage,
    needsFallbackPrompt: false,
    fallbackNotice: null,
    canRetryAudio: false,
    ttsError: null,
    playbackProgress: 0,
  });

  try {
    const authHeaders = options.getAuthHeaders ? await options.getAuthHeaders().catch(() => ({})) : {};
    let startedNotified = false;
    let streamProvider = effectiveProvider;
    let streamModel = '';

    const notifyStartOnce = () => {
      if (!startedNotified) {
        startedNotified = true;
        ttsUnavailableUntil = 0;
        lastIsDailyQuota = false;
        lastQuotaResetEstimate = null;
        lastQuotaRetryUntilIso = null;
        lastCloudFailureReason = null;
        pendingFallbackRequest = null;
        options.onStart?.();
      }
    };

    for (let segIdx = 0; segIdx < segments.length; segIdx++) {
      if (activeSessionId !== sessionId) return;
      const segText = segments[segIdx];
      segmentProgressOffset = segIdx / segments.length;
      segmentProgressSpan = 1 / segments.length;
      streamCompletedForActiveSession = false;
      nextPlayTime = 0;
      playbackStartCtxTime = 0;

      const requestBody = JSON.stringify({
        text: segText,
        voiceId: effectiveVoiceId,
        provider: effectiveProvider,
        lang: effectiveLang,
        accent: options.accent || 'Indian',
        gender: effectiveGender,
        tone: effectiveTone,
        speed: options.speed ?? storeState.rate ?? 1.0,
        pitch: options.pitch ?? 1.0,
        autoPunctuation: options.autoPunctuation ?? true,
      });

      let resp: Response | null = null;
      let attempt = 0;
      while (attempt < 2) {
        try {
          resp = await fetchWithTimeout(
            '/api/tts/stream',
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...authHeaders,
              },
              body: requestBody,
            },
            controller.signal,
            15000
          );
          if (resp.ok) break;
          // Retry once ONLY on transient 503 / 502 / 504 (never retry 429, 401, 403, or 400)
          if ((resp.status === 503 || resp.status === 502 || resp.status === 504) && attempt === 0) {
            attempt++;
            await new Promise((r) => setTimeout(r, 450));
            if (activeSessionId !== sessionId || controller.signal.aborted) return;
            continue;
          }
          break;
        } catch (fetchErr: any) {
          if (fetchErr?.name === 'AbortError' || controller.signal.aborted) {
            throw fetchErr;
          }
          if (fetchErr?.__isTransientNetwork && attempt === 0) {
            attempt++;
            await new Promise((r) => setTimeout(r, 450));
            if (activeSessionId !== sessionId || controller.signal.aborted) return;
            continue;
          }
          throw fetchErr;
        }
      }

      if (!resp || !resp.ok) {
        const errJson = resp ? await resp.json().catch(() => ({})) : {};
        const meta = recordQuotaExhaustionFromPayload(errJson, resp?.status);
        const err: any = new Error(meta.userMessage);
        err.__ttsMeta = meta;
        throw err;
      }

      const reader = resp.body?.getReader();
      if (!reader) {
        throw new Error(VOICE_UNAVAILABLE_MESSAGE);
      }

      const decoder = new TextDecoder();
      let sseBuffer = '';
      let sampleRate = 24000;
      let receivedPcm = false;
      let receivedAudioUrl = false;
      const collectedPcmChunks: string[] = [];

      const handleEvent = async (evt: any) => {
        if (activeSessionId !== sessionId) return;
        if (evt.type === 'meta') {
          sampleRate = evt.sampleRate || 24000;
          streamProvider = evt.providerUsed || storeState.activeProviderUsed || effectiveProvider;
          streamModel = evt.modelUsed || storeState.activeModelUsed || '';
          const tier = classifyProviderTier(streamProvider);
          setStoreState({
            activeProviderUsed: streamProvider,
            activeModelUsed: streamModel,
            activeTier: tier,
            isQuotaExhausted: false,
            isDailyQuotaExhausted: false,
            quotaResetEstimate: null,
            quotaRetryUntilIso: null,
            needsFallbackPrompt: false,
            lastCloudReason: null,
            ttsError: null,
          });
          options.onProviderUsed?.(streamProvider, streamModel, tier);
        } else if (evt.type === 'pcm' && evt.data) {
          const scheduled = schedulePcmBase64Chunk(
            evt.data,
            sampleRate,
            sessionId,
            options.speed ?? storeState.rate ?? 1.0,
            options.pitch ?? 1.0,
            options.volume ?? 1.0
          );
          if (scheduled) {
            collectedPcmChunks.push(evt.data);
            receivedPcm = true;
            notifyStartOnce();
          }
        } else if (evt.type === 'audio' && evt.audioUrl) {
          receivedAudioUrl = true;
          ttsUnavailableUntil = 0;
          lastIsDailyQuota = false;
          lastQuotaResetEstimate = null;
          lastQuotaRetryUntilIso = null;
          streamProvider = evt.providerUsed || streamProvider;
          streamModel = evt.modelUsed || streamModel;
          const tier = classifyProviderTier(streamProvider);
          if (segments.length === 1) {
            setClientAudioCache(clientCacheKey, {
              kind: 'audioUrl',
              audioUrl: evt.audioUrl,
              providerUsed: streamProvider,
              modelUsed: streamModel,
            });
          }
          setStoreState({
            activeProviderUsed: streamProvider,
            activeModelUsed: streamModel,
            activeTier: tier,
            isQuotaExhausted: false,
            isDailyQuotaExhausted: false,
            quotaResetEstimate: null,
            quotaRetryUntilIso: null,
            needsFallbackPrompt: false,
            lastCloudReason: null,
            ttsError: null,
          });
          options.onProviderUsed?.(streamProvider, streamModel, tier);
          if (typeof evt.remainingCredits === 'number') {
            options.onCreditsUpdated?.(evt.remainingCredits);
          }
          notifyStartOnce();
          startWebAudioProgressTicker(sessionId);
          await playAudioUrlViaWebAudioOrHtml(
            evt.audioUrl,
            sessionId,
            options.speed ?? storeState.rate ?? 1.0,
            options.volume ?? 1.0
          );
        } else if (evt.type === 'done') {
          if (evt.providerUsed) {
            streamProvider = evt.providerUsed;
            streamModel = evt.modelUsed || streamModel;
            const tier = classifyProviderTier(streamProvider);
            setStoreState({
              activeProviderUsed: streamProvider,
              activeModelUsed: streamModel,
              activeTier: tier,
            });
            options.onProviderUsed?.(streamProvider, streamModel, tier);
          }
          if (typeof evt.remainingCredits === 'number') {
            options.onCreditsUpdated?.(evt.remainingCredits);
          }
        } else if (evt.type === 'error') {
          const meta = recordQuotaExhaustionFromPayload(evt, evt.isRateLimit ? 429 : 503);
          const err: any = new Error(meta.userMessage);
          err.__ttsMeta = meta;
          throw err;
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
        const lines = sseBuffer.split('\n');
        sseBuffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data: ')) continue;
          let parsed: any = null;
          try {
            parsed = JSON.parse(trimmed.slice(6));
          } catch {
            continue;
          }
          await handleEvent(parsed);
        }
      }

      sseBuffer += decoder.decode();
      if (sseBuffer.trim()) {
        for (const line of sseBuffer.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data: ')) continue;
          let parsed: any = null;
          try {
            parsed = JSON.parse(trimmed.slice(6));
          } catch {
            continue;
          }
          await handleEvent(parsed);
        }
      }

      if (activeSessionId !== sessionId) return;

      if (!receivedPcm && !receivedAudioUrl) {
        throw new Error(VOICE_UNAVAILABLE_MESSAGE);
      }

      if (segments.length === 1 && receivedPcm && collectedPcmChunks.length > 0) {
        setClientAudioCache(clientCacheKey, {
          kind: 'pcmChunks',
          pcmChunks: collectedPcmChunks,
          sampleRate,
          providerUsed: streamProvider,
          modelUsed: streamModel,
        });
      }

      // If more segments follow, wait for this segment's WebAudio/HTML5 buffer to drain before fetching next
      if (segIdx < segments.length - 1) {
        await waitForAudioDrain(sessionId);
      }
    }

    if (activeSessionId !== sessionId) return;
    if (inFlightCacheKey === clientCacheKey) inFlightCacheKey = null;
    streamCompletedForActiveSession = true;
    finalizeActivePlaybackIfDone(sessionId);
  } catch (err: any) {
    if (inFlightCacheKey === clientCacheKey) inFlightCacheKey = null;
    if (err?.name === 'AbortError') return;
    if (activeSessionId === sessionId) {
      const meta = err?.__ttsMeta || recordQuotaExhaustionFromPayload({ error: err?.message });
      const notice = meta.isQuota
        ? 'Cloud TTS quota reached — playing via Free Browser Voice.'
        : 'Cloud TTS unavailable — playing via Free Browser Voice.';

      const startedAutoFallback = startTier3BrowserFallbackPlayback({
        sessionId,
        messageId,
        rawText,
        gender: effectiveGender,
        langHint: effectiveLang,
        speed: options.speed ?? storeState.rate ?? 1.0,
        volume: options.volume ?? 1.0,
        allowAutoFallback: true,
        cloudReason: meta.diagnosticDetail,
        fallbackNotice: notice,
        isQuota: meta.isQuota,
        isDailyQuota: meta.isDailyQuota,
        resetEstimate: meta.resetEstimate,
        retryUntilIso: meta.retryUntilIso,
        requestRef: speechRequestRef,
        onStart: options.onStart,
        onProviderUsed: options.onProviderUsed,
      });

      if (!startedAutoFallback) {
        transitionToTier3TextFallback(sessionId, speechRequestRef, VOICE_UNAVAILABLE_MESSAGE, {
          isQuota: meta.isQuota,
          isDailyQuota: meta.isDailyQuota,
          resetEstimate: meta.resetEstimate,
          retryUntilIso: meta.retryUntilIso,
          diagnosticDetail: meta.diagnosticDetail,
        });
      }
    }
  }
}

export function speakCompletedNeuralResponse(
  messageId: string,
  rawText: string,
  options: NeuralSpeakOptions = {}
): void {
  if (options.voiceModeEnabled === false) return;
  if (storeState.voiceOutputMode === 'text_only') return;
  if (!messageId || !rawText.trim() || storeState.isMuted) return;
  if (lastAutoSpokenMessageId === messageId) return;
  lastAutoSpokenMessageId = messageId;

  void speakNeuralVoice(messageId, rawText, options);
}

export async function setNeuralVoiceGender(
  gender: VoiceGender,
  persistOpts?: {
    getAuthHeaders?: () => Promise<Record<string, string>>;
    isFirebaseSignedIn?: boolean;
    tone?: VoiceEmotionTone;
    speed?: number;
  }
): Promise<void> {
  hasUserSelectedGenderThisSession = true;
  const binaryGender = toBinaryVoiceGender(gender);
  const profile = KYRON_VOICE_PROFILES[binaryGender];

  if (storeState.isSpeaking || storeState.isPaused || storeState.isLoadingAudio || storeState.isPreviewing) {
    stopNeuralVoice();
  }

  setStoreState({
    voiceGender: binaryGender,
    voiceId: profile.voiceId,
    provider: profile.provider,
    ttsError: null,
  });

  const subPrefs = readStoredSubtitlePreferences();
  const payload: VoicePreferences = {
    userId: 'current',
    preferredVoiceId: profile.voiceId,
    preferredProvider: profile.provider,
    language: 'en-IN',
    accent: 'Indian',
    gender: binaryGender,
    tone: persistOpts?.tone || storeState.tone || 'warm',
    speed: persistOpts?.speed ?? storeState.rate ?? 1.0,
    pitch: 1.0,
    volume: 1.0,
    autoLanguageDetect: true,
    autoPunctuation: true,
    autoPlay: true,
    subtitlesEnabled: subPrefs.enabled,
    subtitleLanguage: subPrefs.language,
    updatedAt: Date.now(),
  };

  persistLocalVoiceSelection(payload);

  try {
    if (persistOpts?.isFirebaseSignedIn) {
      const headers = persistOpts?.getAuthHeaders ? await persistOpts.getAuthHeaders() : {};
      await fetch('/api/voice/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(payload),
      }).catch(() => {});

      await saveVoicePreferencesToFirestore(payload).catch(() => {});
    }
  } catch {}
}

export async function loadSavedNeuralVoicePreference(opts?: {
  getAuthHeaders?: () => Promise<Record<string, string>>;
  isFirebaseSignedIn?: boolean;
}): Promise<VoicePreferences | null> {
  try {
    const localPrefs = readStoredVoicePrefsObject();
    const storedGender =
      typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY_VOICE_GENDER) : null;
    const hasLocalChoice =
      storedGender === 'male' ||
      storedGender === 'female' ||
      localPrefs?.gender === 'male' ||
      localPrefs?.gender === 'female' ||
      Boolean(localPrefs?.preferredVoiceId);

    let pref: VoicePreferences | null = null;
    let isServerStored = false;
    if (opts?.isFirebaseSignedIn) {
      pref = await loadVoicePreferencesFromFirestore().catch(() => null);
      if (pref) isServerStored = true;
    }
    if (!pref) {
      const headers = opts?.getAuthHeaders ? await opts.getAuthHeaders().catch(() => ({})) : {};
      const res = await fetch('/api/voice/preferences', { headers });
      if (res.ok) {
        const data = await res.json();
        pref = data?.preferences || null;
        isServerStored = Boolean(data?.isStored);
      }
    }

    // Never overwrite a user's saved local Aarav/Kavya choice with guest defaults
    const localUpdatedAt = Number(localPrefs?.updatedAt) || 0;
    const serverUpdatedAt = Number(pref?.updatedAt) || 0;
    const shouldApplyServerPref =
      Boolean(pref) &&
      !hasUserSelectedGenderThisSession &&
      (isServerStored || !hasLocalChoice) &&
      (!hasLocalChoice || serverUpdatedAt >= localUpdatedAt);

    if (pref && shouldApplyServerPref) {
      const resolvedGender: BinaryVoiceGender =
        pref.gender === 'male' || pref.gender === 'female'
          ? pref.gender
          : pref.preferredVoiceId === 'gemini:Fenrir'
          ? 'male'
          : 'female';
      const profile = KYRON_VOICE_PROFILES[resolvedGender];
      const nextVoiceId = pref.preferredVoiceId || profile.voiceId;
      const nextProvider = pref.preferredProvider || profile.provider;
      const nextTone = pref.tone || storeState.tone;
      const nextRate = typeof pref.speed === 'number' ? pref.speed : storeState.rate;
      const nextSubEnabled = pref.subtitlesEnabled === true;
      const nextSubLang = pref.subtitleLanguage || 'english';
      persistSubtitlePreferences({
        enabled: nextSubEnabled,
        language: nextSubLang,
        updatedAt: serverUpdatedAt || Date.now(),
      });
      setStoreState({
        voiceGender: resolvedGender,
        voiceId: nextVoiceId,
        provider: nextProvider,
        tone: nextTone,
        rate: nextRate,
      });
      persistLocalVoiceSelection({
        gender: resolvedGender,
        preferredVoiceId: nextVoiceId,
        preferredProvider: nextProvider,
        tone: nextTone,
        speed: nextRate,
        subtitlesEnabled: nextSubEnabled,
        subtitleLanguage: nextSubLang,
        updatedAt: serverUpdatedAt || Date.now(),
      });
    }
    return pref;
  } catch {
    return null;
  }
}

export function __resetNeuralVoiceForTests(): void {
  stopNeuralVoice();
  clientAudioCache.clear();
  hasUserSelectedGenderThisSession = false;
  lastAutoSpokenMessageId = null;
  inFlightCacheKey = null;
  ttsUnavailableUntil = 0;
  lastCloudFailureReason = null;
  lastIsDailyQuota = false;
  lastQuotaResetEstimate = null;
  lastQuotaRetryUntilIso = null;
  pendingFallbackRequest = null;
  lastSpeechRequest = null;

  const g = readStoredGender();
  const prefs = readStoredVoicePrefsObject();
  const mode = readStoredVoiceOutputMode();
  storeState = {
    voiceGender: g,
    voiceId: prefs?.preferredVoiceId || KYRON_VOICE_PROFILES[g].voiceId,
    provider: (prefs?.preferredProvider as VoiceProviderId) || KYRON_VOICE_PROFILES[g].provider,
    voiceOutputMode: mode,
    allowLocalFallback: mode === 'browser',
    isLoadingAudio: false,
    isSpeaking: false,
    isPaused: false,
    isMuted: false,
    isPreviewing: null,
    currentMessageId: null,
    activeLanguage: null,
    activeProviderUsed: '',
    activeModelUsed: '',
    activeTier: '',
    ttsError: null,
    fallbackNotice: null,
    canRetryAudio: false,
    lastCloudReason: null,
    isQuotaExhausted: false,
    isDailyQuotaExhausted: false,
    quotaResetEstimate: null,
    quotaRetryUntilIso: null,
    needsFallbackPrompt: false,
    playbackProgress: 0,
    rate: typeof prefs?.speed === 'number' ? prefs.speed : 1.0,
    tone: readStoredTone(),
  };
  notifyListeners();
}

export function useNeuralVoice() {
  const [state, setState] = useState<NeuralVoiceStoreState>(storeState);

  useEffect(() => {
    const sync = () => setState(storeState);
    listeners.add(sync);
    sync();
    return () => {
      listeners.delete(sync);
    };
  }, []);

  const unlock = useCallback(() => {
    unlockNeuralAudio();
  }, []);

  const speak = useCallback(
    (messageId: string, rawText: string, options?: NeuralSpeakOptions) => {
      void speakNeuralVoice(messageId, rawText, options);
    },
    []
  );

  const speakCompletedResponse = useCallback(
    (messageId: string, rawText: string, options?: NeuralSpeakOptions) => {
      speakCompletedNeuralResponse(messageId, rawText, options);
    },
    []
  );

  const previewVoice = useCallback(
    (
      gender: VoiceGender,
      options?: Pick<NeuralSpeakOptions, 'tone' | 'speed' | 'volume' | 'voiceIdOverride'>
    ) => {
      void previewNeuralVoice(gender, options);
    },
    []
  );

  const setVoiceGender = useCallback(
    (
      gender: VoiceGender,
      persistOpts?: {
        getAuthHeaders?: () => Promise<Record<string, string>>;
        isFirebaseSignedIn?: boolean;
        tone?: VoiceEmotionTone;
        speed?: number;
      }
    ) => {
      void setNeuralVoiceGender(gender, persistOpts);
    },
    []
  );

  const setCustomVoiceProfile = useCallback(
    (voiceId: string, provider: VoiceProviderId, gender: VoiceGender) => {
      hasUserSelectedGenderThisSession = true;
      const binaryGender = toBinaryVoiceGender(gender);
      setStoreState({ voiceId, provider, voiceGender: binaryGender });
      persistLocalVoiceSelection({
        gender: binaryGender,
        preferredVoiceId: voiceId,
        preferredProvider: provider,
        updatedAt: Date.now(),
      });
    },
    []
  );

  const pause = useCallback(() => {
    void pauseNeuralVoice();
  }, []);

  const resume = useCallback(() => {
    unlockNeuralAudio();
    void resumeNeuralVoice();
  }, []);

  const stop = useCallback(() => {
    stopNeuralVoice();
  }, []);

  const toggleMute = useCallback(() => {
    const nextMuted = !storeState.isMuted;
    if (nextMuted) {
      stopNeuralVoice();
    } else {
      unlockNeuralAudio();
    }
    setStoreState({ isMuted: nextMuted });
  }, []);

  const setMuted = useCallback((muted: boolean) => {
    if (muted) {
      stopNeuralVoice();
    } else {
      unlockNeuralAudio();
    }
    setStoreState({ isMuted: muted });
  }, []);

  const setRate = useCallback((nextRate: number) => {
    const clamped = Math.max(0.75, Math.min(1.5, nextRate));
    setStoreState({ rate: clamped });
    persistLocalVoiceSelection({ speed: clamped, updatedAt: Date.now() });
  }, []);

  const clearError = useCallback(() => {
    dismissFallbackPrompt();
  }, []);

  const setVoiceOutputMode = useCallback((mode: VoiceOutputMode) => {
    setNeuralVoiceOutputMode(mode);
  }, []);

  const confirmBrowserFallback = useCallback(() => {
    void confirmBrowserFallbackPlayback();
  }, []);

  const setAllowLocalFallback = useCallback((enabled: boolean) => {
    setNeuralVoiceOutputMode(enabled ? 'browser' : 'premium');
  }, []);

  const syncHealthSnapshot = useCallback((healthData: any, options?: { probed?: boolean }) => {
    syncVoiceHealthState(healthData, options);
  }, []);

  const resetLastSpoken = useCallback(() => {
    lastAutoSpokenMessageId = null;
  }, []);

  const retryAudio = useCallback(() => {
    void retryLastSpeech();
  }, []);

  return {
    voiceGender: state.voiceGender,
    voiceId: state.voiceId,
    provider: state.provider,
    voiceOutputMode: state.voiceOutputMode,
    activeProfile: KYRON_VOICE_PROFILES[state.voiceGender],
    isLoadingAudio: state.isLoadingAudio,
    isSpeaking: state.isSpeaking,
    isPaused: state.isPaused,
    isMuted: state.isMuted,
    isPreviewing: state.isPreviewing,
    currentMessageId: state.currentMessageId,
    activeLanguage: state.activeLanguage,
    activeProviderUsed: state.activeProviderUsed,
    activeModelUsed: state.activeModelUsed,
    activeTier: state.activeTier,
    ttsError: state.ttsError,
    fallbackNotice: state.fallbackNotice,
    canRetryAudio: state.canRetryAudio,
    lastCloudReason: state.lastCloudReason,
    isQuotaExhausted: state.isQuotaExhausted,
    isDailyQuotaExhausted: state.isDailyQuotaExhausted,
    quotaResetEstimate: state.quotaResetEstimate,
    quotaRetryUntilIso: state.quotaRetryUntilIso,
    needsFallbackPrompt: state.needsFallbackPrompt,
    allowLocalFallback: state.allowLocalFallback,
    playbackProgress: state.playbackProgress,
    rate: state.rate,
    tone: state.tone,
    unlock,
    speak,
    speakCompletedResponse,
    previewVoice,
    setVoiceGender,
    setCustomVoiceProfile,
    loadSavedPreference: loadSavedNeuralVoicePreference,
    pause,
    resume,
    stop,
    toggleMute,
    setMuted,
    setRate,
    setVoiceOutputMode,
    confirmBrowserFallback,
    dismissFallbackPrompt,
    retryAudio,
    setAllowLocalFallback,
    syncHealthSnapshot,
    clearError,
    resetLastSpoken,
  };
}
