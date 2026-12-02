import test from 'node:test';
import assert from 'node:assert/strict';

const storageMap = new Map<string, string>();
(globalThis as any).window = {
  fetch: globalThis.fetch.bind(globalThis),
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
(globalThis as any).localStorage = (globalThis as any).window.localStorage;

const {
  STORAGE_KEY_SUBTITLE_PREFS,
  DEFAULT_SUBTITLE_PREFERENCES,
  readStoredSubtitlePreferences,
  persistSubtitlePreferences,
  parseSubtitleCommand,
} = await import('./subtitle-preferences.ts');

const { markFirestoreAvailability } = await import('../lib/firebase-admin.ts');
markFirestoreAvailability(false);

const {
  getDailyChatUsage,
  incrementDailyChatUsage,
  DEFAULT_PLAN_CATALOG,
} = await import('../server/db-repository.ts');

test('Subtitles default strictly to OFF and ignore non-command prompts', () => {
  storageMap.clear();
  const initial = readStoredSubtitlePreferences();
  assert.equal(initial.enabled, false);
  assert.equal(initial.language, DEFAULT_SUBTITLE_PREFERENCES.language);

  // Regular chat / Hinglish questions must NOT turn subtitles on
  assert.equal(parseSubtitleCommand('Hello, Hinglish mein quantum computing samjhao').matched, false);
  assert.equal(parseSubtitleCommand('Why did subtitles appear?').matched, false);
  assert.equal(parseSubtitleCommand('Subtitles kya hote hain?').matched, false);
  assert.equal(parseSubtitleCommand('Namaste! Kaise ho?').matched, false);
});

test('Explicit subtitle commands toggle ON/OFF with requested language and persist', () => {
  storageMap.clear();

  const onCmd = parseSubtitleCommand('Subtitles on');
  assert.equal(onCmd.matched, true);
  assert.equal(onCmd.enabled, true);

  const hinglishCmd = parseSubtitleCommand('Subtitles on in Hinglish');
  assert.equal(hinglishCmd.matched, true);
  assert.equal(hinglishCmd.enabled, true);
  assert.equal(hinglishCmd.language, 'hinglish');

  const hindiCmd = parseSubtitleCommand('Enable subtitles in Hindi');
  assert.equal(hindiCmd.matched, true);
  assert.equal(hindiCmd.enabled, true);
  assert.equal(hindiCmd.language, 'hindi');

  const offCmd = parseSubtitleCommand('Turn off subtitles');
  assert.equal(offCmd.matched, true);
  assert.equal(offCmd.enabled, false);

  persistSubtitlePreferences({ enabled: true, language: 'hinglish', updatedAt: 12345 });
  assert.ok(storageMap.has(STORAGE_KEY_SUBTITLE_PREFS));
  const reloaded = readStoredSubtitlePreferences();
  assert.equal(reloaded.enabled, true);
  assert.equal(reloaded.language, 'hinglish');
});

test('Daily Usage counter uses accurate plan limits (Free=50), counts 1 per turn, and isolates per user', async () => {
  const freePlan = DEFAULT_PLAN_CATALOG.free;
  const proPlan = DEFAULT_PLAN_CATALOG.pro;
  assert.equal(freePlan?.dailyMessageLimit, 50);
  assert.equal(proPlan?.dailyMessageLimit, 1000);

  const userA = `test-user-a-${Date.now()}`;
  const userB = `test-user-b-${Date.now()}`;

  const uA0 = await getDailyChatUsage(userA, 'free');
  assert.equal(uA0.used, 0);
  assert.equal(uA0.limit, 50);
  assert.equal(uA0.isUnlimited, false);

  const uA1 = await incrementDailyChatUsage(userA, 'free');
  assert.equal(uA1.used, 1);
  assert.equal(uA1.limit, 50);

  const uA2 = await incrementDailyChatUsage(userA, 'free');
  assert.equal(uA2.used, 2);

  // Separate user remains unaffected
  const uB0 = await getDailyChatUsage(userB, 'free');
  assert.equal(uB0.used, 0);

  // Ultra Max plan reports unlimited
  const ultraMax = await getDailyChatUsage(userB, 'ultra-max');
  assert.equal(ultraMax.limit, -1);
  assert.equal(ultraMax.isUnlimited, true);
});
