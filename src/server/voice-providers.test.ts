import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VOICE_MODEL_CATALOG,
  buildToneDirective,
  getVoiceHealthReport,
  inferContextualEmotionCue,
  prepareExpressiveSpeechScript,
  resolveGeminiVoiceName,
  synthesizeSpeechWithFailover,
  synthesizeWithGemini,
} from './voice-providers.ts';
import {
  quotaManager,
  sanitizeErrorForMonitoring,
  computeExponentialBackoffMs,
} from '../utils/server-quota-manager.ts';

test('Male and Female Indian conversational Gemini personas exist in catalog', () => {
  const female = VOICE_MODEL_CATALOG.find((m) => m.id === 'gemini:Kore');
  const male = VOICE_MODEL_CATALOG.find((m) => m.id === 'gemini:Fenrir');

  assert.ok(female, 'Female Indian persona gemini:Kore missing');
  assert.equal(female.gender, 'female');
  assert.equal(female.isHindiNative, true);
  assert.equal(female.supportsStreaming, true);

  assert.ok(male, 'Male Indian persona gemini:Fenrir missing');
  assert.equal(male.gender, 'male');
  assert.equal(male.isHindiNative, true);
  assert.equal(male.supportsStreaming, true);
});

test('resolveGeminiVoiceName maps explicit IDs and gender fallbacks accurately', () => {
  assert.equal(resolveGeminiVoiceName('gemini:Fenrir'), 'Fenrir');
  assert.equal(resolveGeminiVoiceName('gemini:Kore'), 'Kore');
  assert.equal(resolveGeminiVoiceName(undefined, 'male'), 'Fenrir');
  assert.equal(resolveGeminiVoiceName(undefined, 'female'), 'Kore');
  assert.equal(resolveGeminiVoiceName('unknown:voice', 'male'), 'Fenrir');
});

test('prepareExpressiveSpeechScript adds natural breathing pauses sparingly for multi-sentence speech', () => {
  const shortText = 'Namaste! Aaj hum kya seekh sakte hain?';
  assert.equal(prepareExpressiveSpeechScript(shortText), shortText);

  const longText =
    'Namaste! Main aapki sahayata ke liye taiyaar hoon. Aaj hum AI architecture par baat karenge. Sabse pehle basics samajhte hain. Phir live examples dekhenge. Ant mein summary banayenge.';
  const scripted = prepareExpressiveSpeechScript(longText);
  const breathMatches = scripted.match(/<breath>/g) || [];
  assert.ok(breathMatches.length >= 1 && breathMatches.length <= 2);
});

test('inferContextualEmotionCue adapts expression to apology, praise, greeting, and explanation', () => {
  assert.match(inferContextualEmotionCue('Sorry, is problem ko fix karte hain.', 'warm'), /Empathetic/i);
  assert.match(inferContextualEmotionCue('Badhai ho! Aapka build pass ho gaya.', 'warm'), /enthusiastic/i);
  assert.match(inferContextualEmotionCue('Namaste! Kaise ho aap?', 'warm'), /Friendly/i);
  assert.match(inferContextualEmotionCue('Step 1: sabse pehle API key set karein.', 'warm'), /explainer/i);
});

test('buildToneDirective produces distinct natural Indian male and female guidance', () => {
  const maleDirective = buildToneDirective({
    text: 'नमस्ते, आज मैं आपकी क्या मदद करूँ?',
    lang: 'hi-IN',
    tone: 'warm',
    accent: 'Indian',
    gender: 'male',
    voiceName: 'Fenrir',
    speed: 1.0,
    pitch: 1.0,
    isHindiText: true,
  });
  assert.match(maleDirective, /Indian male conversational voice/i);
  assert.match(maleDirective, /Hindi and Hinglish/i);

  const femaleDirective = buildToneDirective({
    text: 'Hello, aaj hum kis topic par baat karein?',
    lang: 'en-IN',
    tone: 'warm',
    accent: 'Indian',
    gender: 'female',
    voiceName: 'Kore',
    speed: 1.0,
    pitch: 1.0,
    isHindiText: false,
  });
  assert.match(femaleDirective, /Indian female conversational voice/i);
  assert.match(femaleDirective, /Indian English/i);
});

test('sanitizeErrorForMonitoring redacts Gemini, OpenAI, Bearer, and query API keys', () => {
  const raw =
    'Request failed for https://example.test/v1?key=AIzaSyDummySecretValue1234567890 with header Bearer tok_secret_xyz and sk-proj1234567890abcdef';
  const safe = sanitizeErrorForMonitoring(raw);
  assert.ok(!safe.includes('AIzaSyDummySecretValue'));
  assert.ok(!safe.includes('tok_secret_xyz'));
  assert.ok(!safe.includes('sk-proj1234567890abcdef'));
  assert.match(safe, /\[REDACTED/);
});

test('ServerQuotaManager classifies 429 daily quota, transient rate limits, auth errors, and 404 model errors', () => {
  const dailyErr = {
    status: 429,
    message:
      'RESOURCE_EXHAUSTED: Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 10, model: gemini-3.8-flash-lite-tts',
  };
  const dailyCls = quotaManager.classifyTtsError(dailyErr);
  assert.equal(dailyCls.is429, true);
  assert.equal(dailyCls.isDailyQuota, true);
  assert.match(dailyCls.userDiagnostic || dailyCls.friendlyMessage, /billing|quota/i);

  const transientErr = {
    status: 429,
    message: '429 Too Many Requests: Rate limit exceeded, please retry in 1.5s',
  };
  const transientCls = quotaManager.classifyTtsError(transientErr);
  assert.equal(transientCls.is429, true);
  assert.equal(transientCls.isDailyQuota, false);
  assert.equal(transientCls.retryDelayMs, 1500);

  const authErr = { status: 403, message: 'PERMISSION_DENIED: API key expired' };
  const authCls = quotaManager.classifyTtsError(authErr);
  assert.equal(authCls.isAuthError, true);

  const notFoundErr = { status: 404, message: '404 models/bad-tts is not found' };
  const notFoundCls = quotaManager.classifyTtsError(notFoundErr);
  assert.equal(notFoundCls.isModelNotFound, true);

  assert.ok(computeExponentialBackoffMs(0, 0) >= 450);
  assert.ok(computeExponentialBackoffMs(1, 0) >= 900);
  assert.equal(computeExponentialBackoffMs(0, 2200), 2200);
  assert.ok(computeExponentialBackoffMs(5, 0) <= 4000);
});

test('synthesizeWithGemini prefers gemini-3.8-flash-lite-tts first, skips daily-exhausted models, and exposes 3-tier health report', async () => {
  const attemptedModels: string[] = [];
  const countingAi: any = {
    models: {
      generateContent: async ({ model }: { model: string }) => {
        attemptedModels.push(model);
        if (model === 'gemini-3.8-flash-lite-tts') {
          const e: any = new Error(
            '429 RESOURCE_EXHAUSTED: generate_content_free_tier_requests exceeded, limit: 10'
          );
          e.status = 429;
          throw e;
        }
        return {
          candidates: [
            {
              content: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'audio/wav',
                      data: Buffer.alloc(256, 7).toString('base64'),
                    },
                  },
                ],
              },
            },
          ],
        };
      },
    },
  };

  // First call tries gemini-3.8-flash-lite-tts FIRST, hits 429 daily quota, fails over to gemini-3.8-flash-tts
  const first = await synthesizeWithGemini(countingAi, 'Namaste test audio.', 'Fenrir', 'Warm Indian male');
  assert.deepEqual(attemptedModels, ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts']);
  assert.equal(first.modelUsed, 'gemini-3.8-flash-tts');

  // Second call skips already-exhausted gemini-3.8-flash-lite-tts immediately (only 1 API call)
  attemptedModels.length = 0;
  const second = await synthesizeWithGemini(countingAi, 'Namaste second test.', 'Kore', 'Warm Indian female');
  assert.deepEqual(attemptedModels, ['gemini-3.8-flash-tts']);
  assert.equal(second.modelUsed, 'gemini-3.8-flash-tts');

  // When Gemini is excluded and no secondary provider key is configured, failover fails honestly
  await assert.rejects(
    () =>
      synthesizeSpeechWithFailover(countingAi, {
        text: 'Fallback test',
        gender: 'male',
        excludeProviders: ['gemini'],
      }),
    /No configured cloud TTS providers|GEMINI_API_KEY is not configured|No other configured TTS providers/i
  );

  const ttsStatus = quotaManager.getTtsStatus();
  assert.ok(ttsStatus.modelCooldowns['gemini-3.8-flash-lite-tts']?.isDailyExhausted);

  const health = await getVoiceHealthReport(countingAi, false);
  assert.equal(health.tier1Primary.primaryModel, 'gemini-3.8-flash-lite-tts');
  assert.equal(health.tier1Primary.fallbackModel, 'gemini-3.8-flash-tts');
  assert.equal(health.tier1Primary.voices.aarav, 'gemini:Fenrir');
  assert.equal(health.tier1Primary.voices.kavya, 'gemini:Kore');
  assert.equal((health as any).tier3Tertiary, undefined);

  const invalidArgErr = {
    status: 400,
    message: '400 INVALID_ARGUMENT: Invalid JSON payload received. Unknown name speechMetadata quota',
  };
  const invalidArgCls = quotaManager.classifyTtsError(invalidArgErr);
  assert.equal(invalidArgCls.is429, false);
  assert.equal(invalidArgCls.isDailyQuota, false);
});

test('getTtsHealthSnapshot exposes verified resetEstimate & retryUntilIso on daily exhaustion and only clears on successful probe', async () => {
  quotaManager.markModelExhausted('gemini-3.8-flash-lite-tts', true);
  quotaManager.markModelExhausted('gemini-3.8-flash-tts', true);

  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key-present';
  try {
    const snapExhausted = quotaManager.getTtsHealthSnapshot(true);
    assert.equal(snapExhausted.healthy, false);
    assert.equal(snapExhausted.status, 'daily_quota_exhausted');
    assert.ok(snapExhausted.resetEstimate.includes('Midnight UTC'));
    assert.ok(snapExhausted.retryUntilIso);
    assert.ok(snapExhausted.retryAfterMs > 0);

    // Probe failing with 429 keeps exhaustion active (never falsely claims reset)
    const failingAi: any = {
      models: {
        generateContent: async () => {
          const e: any = new Error('429 RESOURCE_EXHAUSTED: daily free tier limit exceeded');
          e.status = 429;
          throw e;
        },
      },
    };
    const failedProbeHealth = await getVoiceHealthReport(failingAi, true);
    assert.equal(failedProbeHealth.tier1Primary.healthy, false);
    assert.equal(failedProbeHealth.tier1Primary.status, 'daily_quota_exhausted');

    // Probe genuinely succeeding clears cooldown for the verified model
    const recoveringAi: any = {
      models: {
        generateContent: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'audio/wav',
                      data: Buffer.alloc(128, 3).toString('base64'),
                    },
                  },
                ],
              },
            },
          ],
        }),
      },
    };
    const recoveredHealth = await getVoiceHealthReport(recoveringAi, true);
    assert.equal(recoveredHealth.tier1Primary.healthy, true);
    assert.ok(recoveredHealth.tier1Primary.availableModels.includes('gemini-3.8-flash-lite-tts'));
  } finally {
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});

