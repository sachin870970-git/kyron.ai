import test from 'node:test';
import assert from 'node:assert/strict';

// Minimal deterministic browser globals before importing useNeuralVoice
const storageMap = new Map<string, string>();
const spokenUtterances: Array<{ text: string; lang: string }> = [];
let mockSpeechErrorMode: 'none' | 'fatal' = 'none';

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
  speechSynthesis: {
    speaking: false,
    pending: false,
    getVoices: () => [
      { name: 'Google हिन्दी', lang: 'hi-IN', localService: false, default: false, voiceURI: 'hi' },
      { name: 'Rishi', lang: 'en-IN', localService: true, default: false, voiceURI: 'en-in-m' },
      { name: 'Lekha', lang: 'en-IN', localService: true, default: true, voiceURI: 'en-in-f' },
    ],
    speak: (u: any) => {
      if (u && typeof u.text === 'string' && u.text.trim().length > 0) {
        if (mockSpeechErrorMode === 'fatal') {
          u.onerror?.({ error: 'synthesis-failed' });
          return;
        }
        spokenUtterances.push({ text: u.text, lang: u.lang || '' });
        u.onstart?.();
        u.onend?.();
      }
    },
    cancel: () => {},
    addEventListener: () => {},
  },
};

(globalThis as any).window = defaultWindow;
(globalThis as any).localStorage = defaultWindow.localStorage;
(globalThis as any).SpeechSynthesisUtterance = class MockUtterance {
  text: string;
  lang = '';
  rate = 1;
  pitch = 1;
  volume = 1;
  voice: any = null;
  onstart?: () => void;
  onend?: () => void;
  onerror?: (e: any) => void;
  constructor(text: string) {
    this.text = text;
  }
};

const {
  BROWSER_VOICE_LABEL,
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

test('Aarav and Kavya profiles map to genuine Gemini neural voices and preserve subtitle defaults', async () => {
  storageMap.clear();
  spokenUtterances.length = 0;
  mockSpeechErrorMode = 'none';
  __resetNeuralVoiceForTests();

  assert.equal(KYRON_VOICE_PROFILES.male.personaName, 'Aarav');
  assert.equal(KYRON_VOICE_PROFILES.male.voiceId, 'gemini:Fenrir');
  assert.equal(KYRON_VOICE_PROFILES.female.personaName, 'Kavya');
  assert.equal(KYRON_VOICE_PROFILES.female.voiceId, 'gemini:Kore');
  assert.equal(BROWSER_VOICE_LABEL, 'Browser Voice (Free)');

  await setNeuralVoiceGender('male');
  assert.equal(storageMap.get('kyron_voice_gender_v1'), 'male');

  const prefsJson = JSON.parse(storageMap.get('kyron_voice_prefs_v1') || '{}');
  assert.equal(prefsJson.subtitlesEnabled, false);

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

test('Gemini TTS 429 quota exhaustion automatically falls back to Free Browser Voice, pauses duplicate cloud calls, and preserves Aarav', async () => {
  storageMap.clear();
  spokenUtterances.length = 0;
  mockSpeechErrorMode = 'none';
  __resetNeuralVoiceForTests();
  await setNeuralVoiceGender('male');

  let fetchCallCount = 0;
  (globalThis as any).fetch = async () => {
    fetchCallCount++;
    return {
      ok: false,
      status: 429,
      json: async () => ({
        error: 'Cloud TTS quota exhausted. Switched automatically to Browser Voice (Free).',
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
  let receivedError = '';
  await speakNeuralVoice('msg-1', 'Namaste! Aap kaise hain? Main Aarav hoon.', {
    onProviderUsed: (prov) => {
      providerReported = prov;
    },
    onError: (msg) => {
      receivedError = msg;
    },
  });
  await new Promise((r) => setTimeout(r, 110));

  assert.equal(fetchCallCount, 1);
  assert.equal(providerReported, 'Browser Voice (Free)');
  assert.ok(spokenUtterances.length > 0, 'Free Browser Voice MUST speak automatically on cloud 429');
  assert.equal(receivedError, '', 'Successful browser fallback must not raise fatal TTS error');

  // Second request during active cooldown skips redundant /api/tts/stream calls and still speaks via Free Browser Voice
  const prevUtterances = spokenUtterances.length;
  await speakNeuralVoice('msg-2', 'Free voice continues seamlessly without paywalls.');
  await new Promise((r) => setTimeout(r, 110));
  assert.equal(fetchCallCount, 1, 'Cooldown circuit-breaker must prevent redundant TTS API calls');
  assert.ok(spokenUtterances.length > prevUtterances, 'Second turn must speak via Free Browser Voice');

  // Aarav selection and Neural mode intent are preserved
  assert.equal(storageMap.get('kyron_voice_gender_v1'), 'male');

  // Switching to Text Only disables audio output cleanly
  const prevU2 = spokenUtterances.length;
  setNeuralVoiceOutputMode('text_only');
  await speakNeuralVoice('msg-3', 'This should only display as text.');
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(spokenUtterances.length, prevU2);

  // Passive unprobed health check must not clear cooldown; verified probe clears it
  setNeuralVoiceOutputMode('premium');
  syncVoiceHealthState({ tier1Primary: { status: 'healthy', healthy: true } }, { probed: false });
  await speakNeuralVoice('msg-4', 'Still in cooldown until verified.');
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(fetchCallCount, 1);

  syncVoiceHealthState({ tier1Primary: { status: 'healthy', healthy: true } }, { probed: true });
  await speakNeuralVoice('msg-5', 'Verified recovery can try cloud TTS again.');
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(fetchCallCount, 2);
});

test('Transient 503 retries once, and if both Cloud TTS and Browser Speech fail, falls back cleanly to Tier 3 Text Only with Retry', async () => {
  storageMap.clear();
  spokenUtterances.length = 0;
  mockSpeechErrorMode = 'fatal';
  __resetNeuralVoiceForTests();

  let fetchCallCount = 0;
  (globalThis as any).fetch = async () => {
    fetchCallCount++;
    return {
      ok: false,
      status: 503,
      json: async () => ({
        error: 'Cloud TTS temporarily busy',
      }),
    };
  };

  let errorMsg = '';
  await speakNeuralVoice('msg-503', 'Testing transient 503 and Tier 3 fallback.', {
    onError: (msg) => {
      errorMsg = msg;
    },
  });
  await new Promise((r) => setTimeout(r, 150));

  assert.equal(fetchCallCount, 2, 'Transient 503 should trigger exactly 1 bounded retry');
  assert.equal(errorMsg, VOICE_UNAVAILABLE_MESSAGE);

  // If browser speech recovers later, retryLastSpeech plays it cleanly
  mockSpeechErrorMode = 'none';
  await retryLastSpeech();
  await new Promise((r) => setTimeout(r, 120));
  assert.ok(spokenUtterances.length > 0, 'Retry should speak once voice engine recovers');
});
