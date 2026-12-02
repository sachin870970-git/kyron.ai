import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectSpeechLanguage,
  selectBestSpeechVoice,
  buildSpeechChunks,
  extractSpeechProseForDetection,
} from './speech-tts';

function mockVoice(
  name: string,
  lang: string,
  opts: Partial<SpeechSynthesisVoice> = {}
): SpeechSynthesisVoice {
  return {
    name,
    lang,
    voiceURI: `${name}-${lang}`,
    default: false,
    localService: true,
    ...opts,
  } as SpeechSynthesisVoice;
}

describe('speech-tts utilities', () => {
  it('detects Devanagari Hindi even when response includes code blocks', () => {
    const raw =
      'यहाँ आपका TypeScript फंक्शन है:\n```ts\nconst x = 10;\n```\nकृपया इसे चलाकर देखें।';
    const prose = extractSpeechProseForDetection(raw);
    assert.ok(prose.includes('यहाँ आपका'));
    assert.ok(!prose.includes('const x'));

    const res = detectSpeechLanguage(raw, 'en-US');
    assert.equal(res.language, 'hindi');
    assert.equal(res.bcp47, 'hi-IN');
  });

  it('detects Hinglish (Romanized Hindi + English) responses accurately', () => {
    const raw =
      'Aapka KYRON Pro plan active ho gaya hai. Agar aapko aur madad chahiye toh mujhe batao.';
    const res = detectSpeechLanguage(raw, 'en-US');
    assert.equal(res.language, 'hinglish');
    assert.equal(res.bcp47, 'en-IN');
  });

  it('detects pure English responses accurately without false Hinglish positives', () => {
    const raw =
      'TypeScript improves maintainability by catching type errors during compilation. Here is how to configure strict mode.';
    const res = detectSpeechLanguage(raw);
    assert.equal(res.language, 'english');
    assert.equal(res.bcp47, 'en-US');
  });

  it('selects Indian English voice first for Hinglish and handles Android underscore locales', () => {
    const voices = [
      mockVoice('Google US English', 'en_US'),
      mockVoice('Google हिन्दी', 'hi_IN'),
      mockVoice('English India Female', 'en_IN'),
    ];

    const hinglishVoice = selectBestSpeechVoice(voices, detectSpeechLanguage('Aap kaise ho bhai?'));
    assert.equal(hinglishVoice?.name, 'English India Female');

    const hindiVoice = selectBestSpeechVoice(voices, detectSpeechLanguage('नमस्ते, आप कैसे हैं?'));
    assert.equal(hindiVoice?.name, 'Google हिन्दी');

    const englishVoice = selectBestSpeechVoice(voices, detectSpeechLanguage('Hello world! How are you?'));
    assert.equal(englishVoice?.name, 'Google US English');
  });

  it('returns null gracefully when browser voices have not loaded yet', () => {
    const voice = selectBestSpeechVoice([], detectSpeechLanguage('Hello!'));
    assert.equal(voice, null);
  });

  it('splits long Hindi and English responses into Android-safe chunks without 750-char truncation', () => {
    const longSentence =
      'This is sentence one about clean architecture. ' +
      'यह हिंदी का दूसरा वाक्य है जो बिल्कुल सही तरीके से बोला जाना चाहिए। ' +
      Array.from({ length: 12 }, (_, i) => `Step ${i + 1} explains performance tuning clearly.`).join(' ');

    const chunks = buildSpeechChunks(longSentence, 180);
    assert.ok(chunks.length >= 6);
    for (const chunk of chunks) {
      assert.ok(chunk.length <= 190, `Chunk too long: ${chunk.length}`);
    }
    const joined = chunks.join(' ');
    assert.ok(joined.includes('Step 12 explains performance tuning clearly'));
  });

  it('distinguishes Male (Aarav) and Female (Kavya) voices when targetGender is specified', () => {
    const voices = [
      mockVoice('Microsoft Neerja - English (India)', 'en-IN'),
      mockVoice('Microsoft Prabhat - English (India)', 'en-IN'),
      mockVoice('Microsoft Swara - Hindi (India)', 'hi-IN'),
      mockVoice('Microsoft Madhur - Hindi (India)', 'hi-IN'),
    ];

    const detectionHi = detectSpeechLanguage('नमस्ते दोस्त, कैसे हो?');
    assert.equal(
      selectBestSpeechVoice(voices, detectionHi, null, 'male')?.name,
      'Microsoft Madhur - Hindi (India)'
    );
    assert.equal(
      selectBestSpeechVoice(voices, detectionHi, null, 'female')?.name,
      'Microsoft Swara - Hindi (India)'
    );

    const detectionEnIn = detectSpeechLanguage('Aaj hum kya plan banayein?');
    assert.equal(
      selectBestSpeechVoice(voices, detectionEnIn, null, 'male')?.name,
      'Microsoft Prabhat - English (India)'
    );
    assert.equal(
      selectBestSpeechVoice(voices, detectionEnIn, null, 'female')?.name,
      'Microsoft Neerja - English (India)'
    );
  });
});
