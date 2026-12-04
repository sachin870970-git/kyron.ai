import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectSpeechLanguage,
  buildSpeechChunks,
  extractSpeechProseForDetection,
} from './speech-tts.ts';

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

  it('splits long Hindi and English responses into clean sentence chunks without truncation', () => {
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
});
