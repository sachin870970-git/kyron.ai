import test from 'node:test';
import assert from 'node:assert/strict';

// Minimal deterministic browser globals before importing useNeuralVoice (zero speechSynthesis)
const storageMap = new Map<string, string>();
let mockAudioPlayFails = false;
const playedAudioUrls: string[] = [];

const defaultWindow = {
  localStorage: {
    getItem: (k: string) => storageMap.get(k) ?? null,
    setItem: (k: string, v: string) => {
      storageMap.set(k, String(v));
    },
    removeItem: (k: string) => {
      storageMap.delete(k);
    },
    clear: () => {
      storageMap.clear();
    },
  },
};

(globalThis as any).window = defaultWindow;
(globalThis as any).localStorage = defaultWindow.localStorage;
(globalThis as any).Audio = class MockAudio {
  src: string;
  playbackRate = 1;
  volume = 1;
  paused = true;
  duration = 1;
  currentTime = 0;
  onplaying?: () => void;
  onended?: () => void;
  onerror?: () => void;
  constructor(src: string) {
    this.src = src;
  }
  play() {
    if (mockAudioPlayFails) {
      this.onerror?.();
      return Promise.reject(new Error('Audio playback failed'));
    }
    this.paused = false;
    playedAudioUrls.push(this.src);
    this.onplaying?.();
    setTimeout(() => {
      this.paused = true;
      this.onended?.();
    }, 10);
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
};

const {
  KYRON_VOICE_PROFILES,
  VOICE_UNAVAILABLE_MESSAGE,
  __resetNeuralVoiceForTests,
  loadSavedNeuralVoicePreference,
  retryLastSpeech,
  setNeuralVoiceGender,
  setNeuralVoiceOutputMode,
  speakNeuralVoice,
  syncVoiceHealthState,
} = await import('./useNeuralVoice.ts');

test('Aarav and Kavya profiles map to genuine Gemini neural voices without Browser Voice', async () => {
  storageMap.clear();
  playedAudioUrls.length = 0;
  mockAudioPlayFails = false;
  __resetNeuralVoiceForTests();

  assert.equal(KYRON_VOICE_PROFILES.male.personaName, 'Aarav');
  assert.equal(KYRON_VOICE_PROFILES.male.voiceId, 'gemini:Fenrir');
  assert.equal(KYRON_VOICE_PROFILES.female.personaName, 'Kavya');
  assert.equal(KYRON_VOICE_PROFILES.female.voiceId, 'gemini:Kore');

  await setNeuralVoiceGender('male');
  assert.equal(storageMap.get('kyron_voice_gender_v1'), 'male');

  // Guest server default (female, isStored: false) must NOT overwrite user's Aarav selection across reloads
  (globalThis as any).fetch = async () => ({
    ok: true,
    json: async () => ({
      success: true,
      authenticated: false,
      isStored: false,
      preferences: {
        userId: 'guest',
        preferredVoiceId: 'gemini:Kore',
        preferredProvider: 'gemini',
        gender: 'female',
        subtitlesEnabled: false,
        subtitleLanguage: 'english',
        updatedAt: Date.now() + 10000,
      },
    }),
  });

  __resetNeuralVoiceForTests();
  await loadSavedNeuralVoicePreference({ isFirebaseSignedIn: false });
  assert.equal(storageMap.get('kyron_voice_gender_v1'), 'male');
});

test('Cloud TTS 429 quota exhaustion falls back to Text Only cleanly, pauses duplicate calls, and recovers only after verified probe', async () => {
  storageMap.clear();
  playedAudioUrls.length = 0;
  mockAudioPlayFails = false;
  __resetNeuralVoiceForTests();
  await setNeuralVoiceGender('male');

  let fetchCallCount = 0;
  (globalThis as any).fetch = async () => {
    fetchCallCount++;
    return {
      ok: false,
      status: 429,
      json: async () => ({
        error: 'Cloud TTS quota exhausted.',
        reason: 'Gemini TTS daily free-tier quota exhausted (429 RESOURCE_EXHAUSTED).',
        isRateLimit: true,
        isDailyQuota: true,
        billingRequired: false,
        resetEstimate: '9h 30m (Midnight UTC)',
        retryUntilIso: new Date(Date.now() + 3600_000).toISOString(),
        retryAfterMs: 3600_000,
      }),
    };
  };

  let providerReported = '';
  let tierReported = '';
  let receivedError = '';
  await speakNeuralVoice('msg-1', 'Namaste! Aap kaise hain? Main Aarav hoon.', {
    onProviderUsed: (prov, _model, tier) => {
      providerReported = prov;
      tierReported = tier || '';
    },
    onError: (msg) => {
      receivedError = msg;
    },
  });
  await new Promise((r) => setTimeout(r, 90));

  assert.equal(fetchCallCount, 1);
  assert.equal(providerReported, 'Text Only');
  assert.equal(tierReported, 'text_only_fallback');
  assert.ok(receivedError.startsWith(VOICE_UNAVAILABLE_MESSAGE));

  // Second request during active cooldown skips redundant /api/tts/stream calls
  await speakNeuralVoice('msg-2', 'Cooldown prevents redundant cloud calls.');
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(fetchCallCount, 1, 'Cooldown circuit-breaker must prevent redundant TTS API calls');

  // Aarav selection is preserved
  assert.equal(storageMap.get('kyron_voice_gender_v1'), 'male');

  // Switching to Text Only disables audio output cleanly
  setNeuralVoiceOutputMode('text_only');
  await speakNeuralVoice('msg-3', 'This should only display as text.');
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(fetchCallCount, 1);

  // Passive unprobed health check must not clear cooldown; verified probe clears it
  setNeuralVoiceOutputMode('premium');
  syncVoiceHealthState({ tier1Primary: { status: 'healthy', healthy: true } }, { probed: false });
  await speakNeuralVoice('msg-4', 'Still in cooldown until verified.');
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(fetchCallCount, 1);

  syncVoiceHealthState({ tier1Primary: { status: 'healthy', healthy: true } }, { probed: true });
  await speakNeuralVoice('msg-5', 'Verified recovery can try cloud TTS again.');
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(fetchCallCount, 2);
});

test('400 INVALID_ARGUMENT does not trigger quota cooldown, and 503 retries once before clean fallback with retry', async () => {
  storageMap.clear();
  playedAudioUrls.length = 0;
  mockAudioPlayFails = false;
  __resetNeuralVoiceForTests();

  // First call: 400 INVALID_ARGUMENT must NOT enter quota cooldown
  let calls = 0;
  (globalThis as any).fetch = async () => {
    calls++;
    return {
      ok: false,
      status: 400,
      json: async () => ({
        error: 'Invalid JSON payload received (INVALID_ARGUMENT) quota',
        isInvalidArgument: true,
      }),
    };
  };

  let errorMsg = '';
  await speakNeuralVoice('msg-400', 'Testing 400 non-quota handling.', {
    onError: (m) => {
      errorMsg = m;
    },
  });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(calls, 1);
  assert.equal(errorMsg, VOICE_UNAVAILABLE_MESSAGE);

  // Next call is NOT blocked by a false 429 cooldown and returns 503 -> bounded retry (2 calls)
  let transientCalls = 0;
  let succeedNow = false;
  (globalThis as any).fetch = async () => {
    transientCalls++;
    if (!succeedNow) {
      return {
        ok: false,
        status: 503,
        json: async () => ({ error: 'Cloud TTS temporarily busy' }),
      };
    }
    const ssePayload = `data: ${JSON.stringify({
      type: 'audio',
      audioUrl: 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=',
      providerUsed: 'gemini',
      modelUsed: 'gemini-3.8-flash-lite-tts',
    })}\n\ndata: ${JSON.stringify({ type: 'done', providerUsed: 'gemini' })}\n\n`;
    return {
      ok: true,
      status: 200,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(ssePayload));
          controller.close();
        },
      }),
    };
  };

  await speakNeuralVoice('msg-503', 'Testing transient 503 retry.', {
    onError: (m) => {
      errorMsg = m;
    },
  });
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(transientCalls, 2, 'Transient 503 should trigger exactly 1 bounded retry');
  assert.equal(errorMsg, VOICE_UNAVAILABLE_MESSAGE);

  // Once Cloud TTS recovers, retryLastSpeech plays audio cleanly
  succeedNow = true;
  await retryLastSpeech();
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(playedAudioUrls.length, 1);
});
