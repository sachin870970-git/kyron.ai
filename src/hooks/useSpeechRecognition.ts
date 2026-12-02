import { useState, useEffect, useRef, useCallback } from 'react';
import { assembleTranscript } from '../utils/ai-helpers';
import {
  acquireMicrophoneStream,
  parseMicrophoneError,
  DetailedMicError,
  UniversalAudioRecorder,
  isMobileBrowser,
} from '../utils/microphone-manager';

export type SpeechRecognitionStatus =
  | 'idle'
  | 'requesting_permission'
  | 'listening'
  | 'paused'
  | 'processing'
  | 'error';

export type SpeechCaptureMode = 'idle' | 'native' | 'recorder';

export interface UseSpeechRecognitionOptions {
  onTranscriptChange?: (text: string) => void;
  onFinalTranscript?: (text: string) => void;
  lang?: string;
  silenceTimeoutMs?: number;
}

/**
 * Deduplicates cumulative mobile Android Chrome SpeechRecognition final chunks.
 */
export function mergeFinalTranscriptChunk(existing: string, incoming: string): string {
  const prev = existing.trim();
  const next = incoming.trim();
  if (!next) return prev ? `${prev} ` : '';
  if (!prev) return `${next} `;

  const prevLower = prev.toLowerCase();
  const nextLower = next.toLowerCase();
  if (nextLower === prevLower) {
    return `${prev} `;
  }
  if (nextLower.startsWith(prevLower) && next.length > prev.length) {
    return `${next} `;
  }
  if (prevLower.endsWith(nextLower)) {
    return `${prev} `;
  }
  return `${prev} ${next} `;
}

function isSubstantiveSpeech(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  const lettersOnly = (trimmed.match(/[\p{L}\p{N}]/gu) || []).join('');
  if (lettersOnly.length < 2) return false;
  if (/^(uh|um|ah|mm|hmm|eh|er|shh|psst|ha|oops|tsk|cough|sneeze|sniff)[.?!]*$/i.test(trimmed)) {
    return false;
  }
  return true;
}

export function useSpeechRecognition({
  onTranscriptChange,
  onFinalTranscript,
  lang = 'en-US',
  silenceTimeoutMs = 2800,
}: UseSpeechRecognitionOptions = {}) {
  const [isSupported, setIsSupported] = useState(false);
  const [status, setStatus] = useState<SpeechRecognitionStatus>('idle');
  const [captureMode, setCaptureMode] = useState<SpeechCaptureMode>('idle');
  const [permissionState, setPermissionState] = useState<'prompt' | 'granted' | 'denied' | 'unsupported'>('prompt');
  const [isListening, setIsListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [errorDetails, setErrorDetails] = useState<DetailedMicError | null>(null);
  const [audioLevel, setAudioLevel] = useState(0);

  // Active listener for microphone permissions changes in browser settings
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) return;

    let permissionObj: PermissionStatus | null = null;
    navigator.permissions
      .query({ name: 'microphone' as any })
      .then((permStatus) => {
        permissionObj = permStatus;
        setPermissionState(permStatus.state as any);
        if (permStatus.state === 'granted') {
          setErrorDetails(null);
        }
        permStatus.onchange = () => {
          setPermissionState(permStatus.state as any);
          if (permStatus.state === 'granted') {
            setErrorDetails(null);
            setStatus('idle');
          } else if (permStatus.state === 'denied') {
            setErrorDetails({
              type: 'PERMISSION_DENIED',
              message: 'Microphone permission was denied in your browser settings.',
              solution: 'Open your browser Site Settings for this page, set Microphone to "Allow", and reload.',
            });
            setStatus('error');
            setIsListening(false);
          }
        };
      })
      .catch(() => {});

    return () => {
      if (permissionObj) {
        permissionObj.onchange = null;
      }
    };
  }, []);

  const recognitionRef = useRef<any>(null);
  const baseTextRef = useRef<string>('');
  const finalTranscriptRef = useRef<string>('');
  const isManuallyStoppedRef = useRef<boolean>(true);
  const isPausedRef = useRef<boolean>(false);
  const fatalErrorRef = useRef<boolean>(false);
  const restartTimestampsRef = useRef<number[]>([]);
  const silenceTimerRef = useRef<any>(null);
  const fallbackRecorderRef = useRef<UniversalAudioRecorder | null>(null);
  const forceRecorderFallbackRef = useRef<boolean>(false);

  // Audio level monitoring (used on desktop native mode; mobile native mode avoids concurrent getUserMedia lock)
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const mobilePulseTimerRef = useRef<any>(null);

  const callbackRef = useRef(onTranscriptChange);
  const finalCallbackRef = useRef(onFinalTranscript);
  useEffect(() => {
    callbackRef.current = onTranscriptChange;
    finalCallbackRef.current = onFinalTranscript;
  }, [onTranscriptChange, onFinalTranscript]);

  const cleanupAudioMonitor = useCallback(() => {
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (mobilePulseTimerRef.current) {
      clearInterval(mobilePulseTimerRef.current);
      mobilePulseTimerRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    analyserRef.current = null;
    setAudioLevel(0);
  }, []);

  const startFallbackRecorderCapture = useCallback(async (): Promise<boolean> => {
    cleanupAudioMonitor();
    if (typeof MediaRecorder === 'undefined') {
      return false;
    }
    try {
      const recorder = new UniversalAudioRecorder();
      await recorder.start();
      fallbackRecorderRef.current = recorder;
      isManuallyStoppedRef.current = false;
      isPausedRef.current = false;
      fatalErrorRef.current = false;
      setCaptureMode('recorder');
      setIsListening(true);
      setStatus('listening');
      setErrorDetails(null);

      // Gentle pulse level indicator while recording fallback audio
      mobilePulseTimerRef.current = setInterval(() => {
        setAudioLevel(0.28 + Math.random() * 0.25);
      }, 140);
      return true;
    } catch (recErr: any) {
      setStatus('error');
      setIsListening(false);
      setCaptureMode('idle');
      setErrorDetails(parseMicrophoneError(recErr));
      return false;
    }
  }, [cleanupAudioMonitor]);

  // Initialize SpeechRecognition instance
  useEffect(() => {
    const SpeechRecognition =
      typeof window !== 'undefined'
        ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
        : null;

    if (SpeechRecognition) {
      setIsSupported(true);
      const recognition = new SpeechRecognition();
      const mobile = isMobileBrowser();
      // Mobile Chrome is much cleaner with continuous=true + interimResults, but we protect against duplicate chunks
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;
      recognition.lang = lang;

      recognition.onstart = () => {
        fatalErrorRef.current = false;
        isPausedRef.current = false;
        setCaptureMode('native');
        setIsListening(true);
        setStatus('listening');
        setErrorDetails(null);
        if (mobile && !mobilePulseTimerRef.current) {
          mobilePulseTimerRef.current = setInterval(() => {
            setAudioLevel(0.2 + Math.random() * 0.18);
          }, 180);
        }
      };

      recognition.onresult = (event: any) => {
        let interim = '';
        let newlyFinalized = '';

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const item = event.results[i];
          const transcript = item[0]?.transcript || '';
          if (item.isFinal) {
            newlyFinalized = mergeFinalTranscriptChunk(newlyFinalized, transcript);
          } else {
            interim += transcript;
          }
        }

        if (newlyFinalized) {
          finalTranscriptRef.current = mergeFinalTranscriptChunk(
            finalTranscriptRef.current,
            newlyFinalized
          );
          if (mobile) {
            setAudioLevel(0.75);
          }
        } else if (interim && mobile) {
          setAudioLevel(0.55);
        }

        setInterimTranscript(interim);

        const fullText = assembleTranscript(
          baseTextRef.current,
          finalTranscriptRef.current,
          interim
        );

        if (callbackRef.current) {
          callbackRef.current(fullText);
        }

        // Reset silence timer on fresh speech ONLY if substantive words were uttered
        if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
        const hasSpokenContent =
          isSubstantiveSpeech(newlyFinalized) ||
          isSubstantiveSpeech(interim) ||
          isSubstantiveSpeech(finalTranscriptRef.current);

        if (silenceTimeoutMs > 0 && hasSpokenContent) {
          silenceTimerRef.current = setTimeout(() => {
            const currentFinal = finalTranscriptRef.current.trim();
            if (isSubstantiveSpeech(currentFinal) && finalCallbackRef.current) {
              finalTranscriptRef.current = '';
              baseTextRef.current = '';
              setInterimTranscript('');
              finalCallbackRef.current(currentFinal);
            }
          }, silenceTimeoutMs);
        }
      };

      recognition.onerror = (event: any) => {
        const errCode = event?.error || 'unknown';
        console.warn('SpeechRecognition event error:', errCode);

        if (errCode === 'not-allowed') {
          fatalErrorRef.current = true;
          isManuallyStoppedRef.current = true;
          setStatus('error');
          setCaptureMode('idle');
          setErrorDetails(parseMicrophoneError({ name: 'NotAllowedError', message: 'Microphone permission denied.' }));
          setIsListening(false);
          cleanupAudioMonitor();
          return;
        }

        if (errCode === 'no-speech') {
          // Normal silence; allow continuous listening
          return;
        }

        if (errCode === 'aborted') {
          return;
        }

        if (errCode === 'audio-capture' || errCode === 'service-not-allowed' || errCode === 'network') {
          // Automatically fall back to MediaRecorder -> /api/transcribe-audio if active and supported
          if (!isManuallyStoppedRef.current && typeof MediaRecorder !== 'undefined') {
            forceRecorderFallbackRef.current = true;
            isManuallyStoppedRef.current = true;
            try {
              recognition.abort();
            } catch {}
            void startFallbackRecorderCapture();
            return;
          }

          fatalErrorRef.current = true;
          isManuallyStoppedRef.current = true;
          setStatus('error');
          setCaptureMode('idle');
          setIsListening(false);
          setErrorDetails(
            errCode === 'network'
              ? {
                  type: 'UNKNOWN',
                  message: 'Speech service network interrupted.',
                  solution: 'Check your connection or tap Start Mic to use audio recording transcription.',
                }
              : parseMicrophoneError({ name: errCode, message: `Microphone error: ${errCode}` })
          );
          cleanupAudioMonitor();
          return;
        }

        setStatus('error');
        setErrorDetails({
          type: 'UNKNOWN',
          message: `Speech recognition error: ${errCode}`,
          solution: 'Tap Restart Mic to retry or switch to voice recording.',
        });
      };

      recognition.onend = () => {
        if (isPausedRef.current) {
          setIsListening(false);
          setStatus('paused');
          cleanupAudioMonitor();
          return;
        }

        if (fatalErrorRef.current || isManuallyStoppedRef.current) {
          setIsListening(false);
          if (!fatalErrorRef.current) {
            setStatus((prev) => (prev === 'processing' ? 'processing' : 'idle'));
          }
          setInterimTranscript('');
          cleanupAudioMonitor();
          return;
        }

        // Guard against rapid endless restart loops on Android/iOS browsers
        const now = Date.now();
        restartTimestampsRef.current = restartTimestampsRef.current.filter((t) => now - t < 4000);
        if (restartTimestampsRef.current.length >= 4) {
          if (typeof MediaRecorder !== 'undefined') {
            forceRecorderFallbackRef.current = true;
            isManuallyStoppedRef.current = true;
            void startFallbackRecorderCapture();
          } else {
            isManuallyStoppedRef.current = true;
            setIsListening(false);
            setStatus('idle');
            cleanupAudioMonitor();
          }
          return;
        }
        restartTimestampsRef.current.push(now);

        setTimeout(() => {
          if (isManuallyStoppedRef.current || isPausedRef.current || fatalErrorRef.current) return;
          try {
            recognition.start();
          } catch {
            setIsListening(false);
            setStatus('idle');
            cleanupAudioMonitor();
          }
        }, 120);
      };

      recognitionRef.current = recognition;
    } else {
      const hasMediaRecorder = typeof window !== 'undefined' && typeof MediaRecorder !== 'undefined';
      setIsSupported(hasMediaRecorder);
      if (!hasMediaRecorder) {
        setErrorDetails({
          type: 'UNSUPPORTED',
          message: 'Voice speech recognition is not supported in this browser.',
          solution: 'Please use Google Chrome, Microsoft Edge, Safari, or a modern browser.',
        });
      }
    }

    return () => {
      if (recognitionRef.current) {
        isManuallyStoppedRef.current = true;
        try {
          recognitionRef.current.abort();
        } catch {}
      }
      if (fallbackRecorderRef.current) {
        fallbackRecorderRef.current.cancel();
        fallbackRecorderRef.current = null;
      }
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
      cleanupAudioMonitor();
    };
  }, [lang, silenceTimeoutMs, cleanupAudioMonitor, startFallbackRecorderCapture]);

  const requestPermission = useCallback(async (): Promise<boolean> => {
    setStatus('requesting_permission');
    setErrorDetails(null);

    const { stream, error } = await acquireMicrophoneStream();
    if (error || !stream) {
      setStatus('error');
      setErrorDetails(error);
      return false;
    }

    stream.getTracks().forEach((t) => t.stop());
    setPermissionState('granted');
    setStatus('idle');
    return true;
  }, []);

  const startListening = useCallback(
    async (currentInputText: string = ''): Promise<boolean> => {
      setErrorDetails(null);
      fatalErrorRef.current = false;
      isPausedRef.current = false;
      restartTimestampsRef.current = [];
      baseTextRef.current = currentInputText;
      finalTranscriptRef.current = '';
      setInterimTranscript('');

      // If previous recognition hit a hardware/service failure, go straight to MediaRecorder capture
      if (forceRecorderFallbackRef.current || !recognitionRef.current) {
        return startFallbackRecorderCapture();
      }

      const mobile = isMobileBrowser();
      setStatus('requesting_permission');
      const { stream, error } = await acquireMicrophoneStream(micStreamRef.current);

      if (error || !stream) {
        setStatus('error');
        setErrorDetails(error);
        setIsListening(false);
        setCaptureMode('idle');
        return false;
      }

      if (mobile) {
        // CRITICAL MOBILE FIX: Release getUserMedia tracks BEFORE starting native SpeechRecognition
        // so Android Chrome does not fail with 'audio-capture' due to concurrent hardware mic lock.
        stream.getTracks().forEach((t) => t.stop());
        micStreamRef.current = null;
        await new Promise((r) => setTimeout(r, 180));
      } else {
        micStreamRef.current = stream;
        try {
          const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
          if (AudioCtx) {
            const audioCtx = new AudioCtx();
            if (audioCtx.state === 'suspended') {
              await audioCtx.resume().catch(() => {});
            }
            audioContextRef.current = audioCtx;
            const analyser = audioCtx.createAnalyser();
            analyser.fftSize = 64;
            analyser.smoothingTimeConstant = 0.5;
            analyserRef.current = analyser;

            const source = audioCtx.createMediaStreamSource(stream);
            source.connect(analyser);

            const sampleLevel = () => {
              if (!analyserRef.current) return;
              const buffer = new Uint8Array(analyserRef.current.frequencyBinCount);
              analyserRef.current.getByteFrequencyData(buffer);
              const sum = buffer.reduce((acc, v) => acc + v, 0);
              setAudioLevel(sum / buffer.length / 255);
              animFrameRef.current = requestAnimationFrame(sampleLevel);
            };
            sampleLevel();
          }
        } catch {
          // Non-fatal
        }
      }

      try {
        isManuallyStoppedRef.current = false;
        recognitionRef.current.lang = lang;
        recognitionRef.current.start();
        setCaptureMode('native');
        setIsListening(true);
        setStatus('listening');
        return true;
      } catch (err: any) {
        if (err?.name === 'InvalidStateError') {
          setCaptureMode('native');
          setIsListening(true);
          setStatus('listening');
          return true;
        }
        cleanupAudioMonitor();
        if (typeof MediaRecorder !== 'undefined') {
          forceRecorderFallbackRef.current = true;
          return startFallbackRecorderCapture();
        }
        setStatus('error');
        setCaptureMode('idle');
        setErrorDetails({
          type: 'UNKNOWN',
          message: 'Failed to initialize speech recognition engine.',
          solution: 'Tap Restart Mic to retry or switch to audio capture.',
        });
        return false;
      }
    },
    [lang, cleanupAudioMonitor, startFallbackRecorderCapture]
  );

  const stopListening = useCallback(async () => {
    isManuallyStoppedRef.current = true;
    isPausedRef.current = false;
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }

    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {}
    }

    if (fallbackRecorderRef.current) {
      setStatus('processing');
      try {
        const { base64, mimeType } = await fallbackRecorderRef.current.stop();
        fallbackRecorderRef.current = null;

        const res = await fetch('/api/transcribe-audio', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audioData: base64, mimeType, lang }),
        });

        if (res.ok) {
          const data = await res.json();
          if (data.transcript && isSubstantiveSpeech(data.transcript)) {
            const assembled = assembleTranscript(baseTextRef.current, data.transcript, '');
            if (callbackRef.current) callbackRef.current(assembled);
            if (finalCallbackRef.current) finalCallbackRef.current(assembled);
          }
        }
      } catch (e) {
        console.warn('Fallback transcription error:', e);
      }
    }

    setIsListening(false);
    setStatus('idle');
    setCaptureMode('idle');
    setInterimTranscript('');
    finalTranscriptRef.current = '';
    baseTextRef.current = '';
    cleanupAudioMonitor();
  }, [lang, cleanupAudioMonitor]);

  const pauseListening = useCallback(() => {
    if (!isListening) return;
    isPausedRef.current = true;
    isManuallyStoppedRef.current = true;
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {}
    }
    if (fallbackRecorderRef.current) {
      fallbackRecorderRef.current.cancel();
      fallbackRecorderRef.current = null;
    }
    setIsListening(false);
    setStatus('paused');
    cleanupAudioMonitor();
  }, [isListening, cleanupAudioMonitor]);

  const resumeListening = useCallback(async (): Promise<boolean> => {
    const preserved = assembleTranscript(baseTextRef.current, finalTranscriptRef.current, '');
    return startListening(preserved);
  }, [startListening]);

  const restartListening = useCallback(
    async (currentInputText: string = ''): Promise<boolean> => {
      forceRecorderFallbackRef.current = false;
      await stopListening();
      await new Promise((r) => setTimeout(r, 150));
      return startListening(currentInputText);
    },
    [stopListening, startListening]
  );

  const toggleListening = useCallback(
    (currentInputText: string = '') => {
      if (isListening) {
        void stopListening();
      } else {
        void startListening(currentInputText);
      }
    },
    [isListening, startListening, stopListening]
  );

  return {
    isSupported,
    status,
    captureMode,
    permissionState,
    isListening,
    interimTranscript,
    error: errorDetails?.message || null,
    errorDetails,
    audioLevel,
    requestPermission,
    resetError: () => {
      fatalErrorRef.current = false;
      setErrorDetails(null);
      setStatus('idle');
    },
    startListening,
    stopListening,
    pauseListening,
    resumeListening,
    restartListening,
    toggleListening,
  };
}
