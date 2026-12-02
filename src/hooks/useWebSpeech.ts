import { useState, useEffect, useCallback } from 'react';
import {
  buildSpeechChunks,
  detectSpeechLanguage,
  isAndroidChromeBrowser,
  selectBestSpeechVoice,
  SpeechLanguage,
  SpeechLanguageDetection,
} from '../utils/speech-tts';

export interface WebSpeechState {
  isSupported: boolean;
  isSpeaking: boolean;
  isPaused: boolean;
  isMuted: boolean;
  currentMessageId: string | null;
  activeLanguage: SpeechLanguage | null;
  ttsError: string | null;
  voices: SpeechSynthesisVoice[];
  selectedVoice: SpeechSynthesisVoice | null;
  rate: number;
}

export interface SpeakOptions {
  langCode?: string;
  onSpeechEnd?: () => void;
  pitch?: number;
  forceRestart?: boolean;
}

function getSpeechSynthesisApi(): SpeechSynthesis | null {
  if (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  ) {
    return window.speechSynthesis;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Module-level Singleton Speech Controller
// Synchronizes state & controls across App, ChatArea, ChatInput & VoiceChatModal
// ---------------------------------------------------------------------------
const initialSupported = Boolean(getSpeechSynthesisApi());

let storeState: WebSpeechState = {
  isSupported: initialSupported,
  isSpeaking: false,
  isPaused: false,
  isMuted: false,
  currentMessageId: null,
  activeLanguage: null,
  ttsError: null,
  voices: [],
  selectedVoice: null,
  rate: 1.0,
};

const listeners = new Set<(state: WebSpeechState) => void>();

function notifyListeners() {
  for (const listener of listeners) {
    listener(storeState);
  }
}

function setStoreState(patch: Partial<WebSpeechState>) {
  storeState = { ...storeState, ...patch };
  notifyListeners();
}

// Internal playback engine state
let activeSeq = 0;
let activeChunks: string[] = [];
let currentChunkIndex = 0;
let activeDetection: SpeechLanguageDetection | null = null;
let activePitch = 1.0;
let activeOnEnd: (() => void) | undefined;
let activeUtteranceRef: SpeechSynthesisUtterance | null = null;
let pendingStartTimer: ReturnType<typeof setTimeout> | null = null;
let pauseFallbackTimer: ReturnType<typeof setTimeout> | null = null;
let usedNativePause = false;
let hasUnlockedAudio = false;
let lastAutoSpokenKey: string | null = null;
let voicesInitialized = false;

function refreshAvailableVoices() {
  const synth = getSpeechSynthesisApi();
  if (!synth) return [];

  const available = synth.getVoices() || [];
  let nextSelectedVoice = storeState.selectedVoice;

  if (available.length > 0 && !nextSelectedVoice) {
    nextSelectedVoice =
      available.find(
        (v) =>
          v.lang.replace('_', '-').toLowerCase().startsWith('en') &&
          (v.name.includes('Natural') || v.name.includes('Google') || v.name.includes('Samantha'))
      ) ||
      available.find((v) => v.default) ||
      available[0] ||
      null;
  }

  setStoreState({
    isSupported: true,
    voices: available,
    selectedVoice: nextSelectedVoice,
  });

  return available;
}

function ensureVoicesListener() {
  if (voicesInitialized) return;
  const synth = getSpeechSynthesisApi();
  if (!synth) return;
  voicesInitialized = true;

  refreshAvailableVoices();
  if (typeof synth.addEventListener === 'function') {
    synth.addEventListener('voiceschanged', refreshAvailableVoices);
  } else {
    synth.onvoiceschanged = refreshAvailableVoices;
  }
}

function clearTimers() {
  if (pendingStartTimer) {
    clearTimeout(pendingStartTimer);
    pendingStartTimer = null;
  }
  if (pauseFallbackTimer) {
    clearTimeout(pauseFallbackTimer);
    pauseFallbackTimer = null;
  }
}

function resetPlaybackContext() {
  activeChunks = [];
  currentChunkIndex = 0;
  activeDetection = null;
  activeOnEnd = undefined;
  activeUtteranceRef = null;
  usedNativePause = false;
}

function stopSpeechInternal(invokeCallback: boolean = false) {
  activeSeq += 1;
  clearTimers();

  const cb = invokeCallback ? activeOnEnd : undefined;
  resetPlaybackContext();

  const synth = getSpeechSynthesisApi();
  if (synth) {
    try {
      synth.cancel();
    } catch {}
  }

  setStoreState({
    isSpeaking: false,
    isPaused: false,
    currentMessageId: null,
    activeLanguage: null,
  });

  if (cb) {
    try {
      cb();
    } catch {}
  }
}

/**
 * Unlocks Android Chrome Web Speech API inside a synchronous user gesture handler
 * without interrupting any active utterance.
 */
function unlockSpeechSynthesis() {
  const synth = getSpeechSynthesisApi();
  if (!synth) return;
  if (hasUnlockedAudio || storeState.isSpeaking || storeState.isPaused) return;
  if (synth.speaking || synth.pending) {
    hasUnlockedAudio = true;
    return;
  }

  try {
    const warm = new SpeechSynthesisUtterance(' ');
    warm.volume = 0;
    warm.rate = 10;
    warm.pitch = 1;
    warm.onend = () => {
      hasUnlockedAudio = true;
    };
    warm.onerror = () => {
      hasUnlockedAudio = true;
    };
    synth.speak(warm);
    hasUnlockedAudio = true;
  } catch {
    // Non-fatal
  }
}

function playChunkAt(seq: number, retryWithoutVoice: boolean = false) {
  if (seq !== activeSeq) return;
  const synth = getSpeechSynthesisApi();
  if (!synth || storeState.isMuted) {
    stopSpeechInternal(true);
    return;
  }

  if (currentChunkIndex >= activeChunks.length) {
    const cb = activeOnEnd;
    resetPlaybackContext();
    setStoreState({
      isSpeaking: false,
      isPaused: false,
      currentMessageId: null,
      activeLanguage: null,
    });
    cb?.();
    return;
  }

  const chunkText = activeChunks[currentChunkIndex];
  const detection = activeDetection || detectSpeechLanguage(chunkText);

  // Re-query voices dynamically for Android Chrome async voice loading
  const latestVoices = synth.getVoices();
  if (latestVoices.length > 0 && latestVoices.length !== storeState.voices.length) {
    refreshAvailableVoices();
  }

  const chosenVoice = retryWithoutVoice
    ? null
    : selectBestSpeechVoice(
        latestVoices.length > 0 ? latestVoices : storeState.voices,
        detection,
        storeState.selectedVoice
      );

  const utterance = new SpeechSynthesisUtterance(chunkText);
  utterance.lang = detection.bcp47;
  if (chosenVoice) {
    utterance.voice = chosenVoice;
  }
  utterance.rate = Math.min(2.0, Math.max(0.5, storeState.rate));
  utterance.pitch = Math.min(2.0, Math.max(0.5, activePitch));
  utterance.volume = storeState.isMuted ? 0 : 1;

  // Hold strong reference to avoid Chromium GC dropping utterance mid-playback
  activeUtteranceRef = utterance;

  utterance.onend = () => {
    if (seq !== activeSeq) return;
    currentChunkIndex += 1;
    playChunkAt(seq, false);
  };

  utterance.onerror = (event: SpeechSynthesisErrorEvent) => {
    if (seq !== activeSeq) return;
    const errCode = event?.error || 'unknown';

    if (errCode === 'canceled' || errCode === 'interrupted') {
      return;
    }

    // Graceful retry without explicit voice object if device voice failed
    if (
      !retryWithoutVoice &&
      chosenVoice &&
      (errCode === 'voice-unavailable' ||
        errCode === 'language-unavailable' ||
        errCode === 'synthesis-failed')
    ) {
      playChunkAt(seq, true);
      return;
    }

    const friendlyMessage =
      errCode === 'not-allowed'
        ? 'Browser blocked automatic audio playback. Tap Play or Unmute once to enable voice output.'
        : `Voice playback error (${errCode}). Text response remains visible.`;

    console.warn('SpeechSynthesis playback warning:', errCode);
    const cb = activeOnEnd;
    resetPlaybackContext();
    setStoreState({
      isSpeaking: false,
      isPaused: false,
      currentMessageId: null,
      activeLanguage: null,
      ttsError: friendlyMessage,
    });
    cb?.();
  };

  try {
    if (synth.paused) {
      synth.resume();
    }
    synth.speak(utterance);
  } catch (err: any) {
    const cb = activeOnEnd;
    resetPlaybackContext();
    setStoreState({
      isSpeaking: false,
      isPaused: false,
      currentMessageId: null,
      activeLanguage: null,
      ttsError: err?.message || 'Unable to start speech synthesis.',
    });
    cb?.();
  }
}

function startPlayback(
  messageId: string,
  rawText: string,
  options: SpeakOptions = {}
) {
  const synth = getSpeechSynthesisApi();
  if (!synth) {
    setStoreState({
      isSupported: false,
      ttsError: 'Speech playback is unavailable in this browser.',
    });
    options.onSpeechEnd?.();
    return;
  }

  if (storeState.isMuted) {
    stopSpeechInternal(false);
    options.onSpeechEnd?.();
    return;
  }

  // Toggle stop if manually clicking the exact same active/paused message
  if (
    !options.forceRestart &&
    storeState.currentMessageId === messageId &&
    (storeState.isSpeaking || storeState.isPaused)
  ) {
    stopSpeechInternal(false);
    return;
  }

  const chunks = buildSpeechChunks(rawText);
  if (chunks.length === 0) {
    stopSpeechInternal(false);
    options.onSpeechEnd?.();
    return;
  }

  const detection = detectSpeechLanguage(rawText, options.langCode);
  const needsCancelDelay =
    synth.speaking || synth.pending || storeState.isSpeaking || storeState.isPaused;

  // Cancel any prior speech cleanly before beginning new speech
  activeSeq += 1;
  clearTimers();
  const seq = activeSeq;

  try {
    synth.cancel();
  } catch {}

  activeChunks = chunks;
  currentChunkIndex = 0;
  activeDetection = detection;
  activePitch = options.pitch ?? 1.0;
  activeOnEnd = options.onSpeechEnd;
  usedNativePause = false;

  setStoreState({
    isSpeaking: true,
    isPaused: false,
    currentMessageId: messageId,
    activeLanguage: detection.language,
    ttsError: null,
  });

  if (needsCancelDelay) {
    // Android Chrome silently drops speechSynthesis.speak() called synchronously right after cancel()
    pendingStartTimer = setTimeout(() => {
      pendingStartTimer = null;
      playChunkAt(seq, false);
    }, 65);
  } else {
    playChunkAt(seq, false);
  }
}

function pauseSpeechInternal() {
  if (!storeState.isSpeaking || storeState.isPaused) return;
  const synth = getSpeechSynthesisApi();
  if (!synth) return;

  clearTimers();

  // Android Chrome ignores/stalls native speechSynthesis.pause(); pause cleanly at chunk boundary
  if (isAndroidChromeBrowser()) {
    activeSeq += 1;
    usedNativePause = false;
    try {
      synth.cancel();
    } catch {}
    setStoreState({ isSpeaking: false, isPaused: true });
    return;
  }

  try {
    usedNativePause = true;
    synth.pause();
    setStoreState({ isSpeaking: false, isPaused: true });

    // Verify native pause actually engaged; otherwise fall back cleanly to chunk pause
    pauseFallbackTimer = setTimeout(() => {
      pauseFallbackTimer = null;
      if (storeState.isPaused && !synth.paused && synth.speaking) {
        activeSeq += 1;
        usedNativePause = false;
        try {
          synth.cancel();
        } catch {}
      }
    }, 90);
  } catch {
    activeSeq += 1;
    usedNativePause = false;
    try {
      synth.cancel();
    } catch {}
    setStoreState({ isSpeaking: false, isPaused: true });
  }
}

function resumeSpeechInternal() {
  if (!storeState.isPaused || storeState.isMuted) return;
  const synth = getSpeechSynthesisApi();
  if (!synth) return;

  if (usedNativePause && synth.paused) {
    setStoreState({ isSpeaking: true, isPaused: false });
    try {
      synth.resume();
    } catch {
      usedNativePause = false;
      activeSeq += 1;
      playChunkAt(activeSeq, false);
    }
    return;
  }

  if (activeChunks.length === 0) {
    stopSpeechInternal(false);
    return;
  }

  usedNativePause = false;
  activeSeq += 1;
  const seq = activeSeq;
  setStoreState({ isSpeaking: true, isPaused: false });
  playChunkAt(seq, false);
}

function setMutedInternal(muted: boolean) {
  if (muted) {
    stopSpeechInternal(false);
    setStoreState({ isMuted: true });
  } else {
    setStoreState({ isMuted: false, ttsError: null });
    unlockSpeechSynthesis();
  }
}

export function useWebSpeech() {
  const [state, setState] = useState<WebSpeechState>(storeState);

  useEffect(() => {
    ensureVoicesListener();
    setState(storeState);
    const listener = (next: WebSpeechState) => setState(next);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  const speak = useCallback(
    (
      messageId: string,
      rawText: string,
      langCode?: string,
      onSpeechEnd?: () => void,
      pitch: number = 1.0,
      forceRestart: boolean = false
    ) => {
      unlockSpeechSynthesis();
      startPlayback(messageId, rawText, { langCode, onSpeechEnd, pitch, forceRestart });
    },
    []
  );

  /**
   * Automatically speaks a completed AI response once per unique message snapshot,
   * stopping any previous speech first and respecting Mute state.
   */
  const speakCompletedResponse = useCallback(
    (
      messageId: string,
      rawText: string,
      langCode?: string,
      onSpeechEnd?: () => void,
      pitch: number = 1.0
    ) => {
      const trimmed = (rawText || '').trim();
      if (!trimmed) {
        onSpeechEnd?.();
        return false;
      }

      if (storeState.isMuted) {
        onSpeechEnd?.();
        return false;
      }

      const dedupeKey = `${messageId}:${trimmed.length}:${trimmed.slice(0, 64)}:${trimmed.slice(-64)}`;
      if (lastAutoSpokenKey === dedupeKey) {
        return false;
      }
      lastAutoSpokenKey = dedupeKey;

      startPlayback(messageId, trimmed, {
        langCode,
        onSpeechEnd,
        pitch,
        forceRestart: true,
      });
      return true;
    },
    []
  );

  const stop = useCallback(() => {
    stopSpeechInternal(false);
  }, []);

  const pause = useCallback(() => {
    pauseSpeechInternal();
  }, []);

  const resume = useCallback(() => {
    resumeSpeechInternal();
  }, []);

  const setMuted = useCallback((muted: boolean) => {
    setMutedInternal(muted);
  }, []);

  const toggleMute = useCallback(() => {
    setMutedInternal(!storeState.isMuted);
  }, []);

  const unlock = useCallback(() => {
    unlockSpeechSynthesis();
  }, []);

  const clearError = useCallback(() => {
    setStoreState({ ttsError: null });
  }, []);

  const setSelectedVoice = useCallback((voice: SpeechSynthesisVoice | null) => {
    setStoreState({ selectedVoice: voice });
  }, []);

  const setRate = useCallback((nextRate: number) => {
    const clamped = Math.min(2.0, Math.max(0.5, nextRate));
    setStoreState({ rate: clamped });
  }, []);

  return {
    isSupported: state.isSupported,
    isSpeaking: state.isSpeaking,
    isPaused: state.isPaused,
    isMuted: state.isMuted,
    currentMessageId: state.currentMessageId,
    activeLanguage: state.activeLanguage,
    ttsError: state.ttsError,
    voices: state.voices,
    selectedVoice: state.selectedVoice,
    rate: state.rate,
    speak,
    speakCompletedResponse,
    stop,
    pause,
    resume,
    setMuted,
    toggleMute,
    unlock,
    clearError,
    setSelectedVoice,
    setRate,
  };
}
