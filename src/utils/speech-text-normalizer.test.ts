import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeTextForSpeech,
  splitSpeechSentences,
  stripNonSpeakableMarkup,
} from './speech-text-normalizer.ts';

describe('Speech Text & Pronunciation Normalizer', () => {
  it('strips markdown formatting and preserves spoken content', () => {
    const clean = stripNonSpeakableMarkup('**नमस्ते!** यहाँ [KYRON](https://kyron.ai) का `उत्तर` है।');
    assert.equal(clean, 'नमस्ते! यहाँ KYRON का उत्तर है।');
  });

  it('normalizes INR currency and percentages for natural Indian Hindi pronunciation', () => {
    const hindi = normalizeTextForSpeech('Pro प्लान की कीमत ₹999 है और 20% छूट मिल रही है।', {
      language: 'hi-IN',
    });
    assert.match(hindi, /999 रुपये/);
    assert.match(hindi, /20 प्रतिशत/);
  });

  it('normalizes USD currency and dates cleanly', () => {
    const en = normalizeTextForSpeech('The invoice for $19 on 14/11/2026 is ready', {
      language: 'en-US',
      autoPunctuation: true,
    });
    assert.match(en, /19 dollars/);
    assert.match(en, /14 November 2026/);
    assert.ok(en.endsWith('.'));
  });

  it('splits multi-sentence Hindi and Hinglish text into balanced low-latency chunks', () => {
    const sample =
      'नमस्ते! मैं आपकी AI सहायक हूँ। आज मौसम बहुत अच्छा है। क्या मैं आपकी किसी प्रोजेक्ट या कोडिंग में मदद कर सकती हूँ?';
    const chunks = splitSpeechSentences(sample, 65);
    assert.ok(chunks.length >= 2);
    assert.ok(chunks.every((c) => c.length <= 80));
  });
});
