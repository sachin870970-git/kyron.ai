/**
 * KYRON AI Speech Text & Pronunciation Normalizer
 *
 * Prepares multilingual chat/voice responses (Hindi Devanagari, Hinglish, English,
 * Indian regional languages) for high-clarity neural TTS synthesis:
 * - Strips markdown artifacts, code blocks, HTML tags, URLs
 * - Normalizes Indian & international currency symbols (₹, Rs., INR, $, USD)
 * - Normalizes percentages, dates (DD/MM/YYYY), ordinals, and common abbreviations
 * - Preserves Devanagari phonetics and adds natural breathing pauses
 * - Splits long outputs cleanly at sentence boundaries (Purna Viram । and Latin [.!?])
 */

export interface NormalizeSpeechOptions {
  language?: string;
  autoPunctuation?: boolean;
  maxLength?: number;
}

const ABBREVIATION_EXPANSIONS_EN: Array<[RegExp, string]> = [
  [/\bDr\./gi, 'Doctor'],
  [/\bMr\./gi, 'Mister'],
  [/\bMrs\./gi, 'Missus'],
  [/\bMs\./gi, 'Miss'],
  [/\bProf\./gi, 'Professor'],
  [/\be\.g\./gi, 'for example'],
  [/\bi\.e\./gi, 'that is'],
  [/\betc\./gi, 'and so on'],
  [/\bvs\./gi, 'versus'],
];

/**
 * Strips markdown & non-speakable formatting while keeping meaningful words intact.
 */
export function stripNonSpeakableMarkup(rawText: string): string {
  if (!rawText) return '';
  return rawText
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
    .replace(/```[\s\S]*?```/g, ' Code snippet is displayed on your screen. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/[^\s)]+/gi, 'the link shown on screen')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/[|<>~^]/g, ' ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalizes numbers, currencies, percentages, and punctuation for fluent Hindi/English pronunciation.
 */
export function normalizeTextForSpeech(rawText: string, options: NormalizeSpeechOptions = {}): string {
  const { language = 'en-IN', autoPunctuation = true, maxLength = 2500 } = options;
  let text = stripNonSpeakableMarkup(rawText);
  if (!text) return '';

  const hasDevanagari = /[\u0900-\u097F]/.test(text);
  const isHindiContext =
    hasDevanagari || language.toLowerCase().startsWith('hi') || language.toLowerCase() === 'hinglish';

  // Normalize Indian Rupee amounts: ₹1,250 -> "1250 रुपये" or "1250 rupees"
  text = text.replace(/₹\s?([\d,]+(?:\.\d+)?)/g, (_m, num) => {
    const cleanNum = String(num).replace(/,/g, '');
    return isHindiContext ? `${cleanNum} रुपये` : `${cleanNum} rupees`;
  });

  text = text.replace(/\b(?:Rs\.?|INR)\s*([\d,]+(?:\.\d+)?)/gi, (_m, num) => {
    const cleanNum = String(num).replace(/,/g, '');
    return isHindiContext ? `${cleanNum} रुपये` : `${cleanNum} rupees`;
  });

  // Normalize USD amounts: $29 -> "29 dollars" / "29 डॉलर"
  text = text.replace(/\$\s?([\d,]+(?:\.\d+)?)/g, (_m, num) => {
    const cleanNum = String(num).replace(/,/g, '');
    return isHindiContext ? `${cleanNum} डॉलर` : `${cleanNum} dollars`;
  });

  // Normalize percentages: 95% -> "95 प्रतिशत" or "95 percent"
  text = text.replace(/(\d+(?:\.\d+)?)\s*%/g, (_m, num) => {
    return isHindiContext ? `${num} प्रतिशत` : `${num} percent`;
  });

  // Normalize slash-separated numbers like 100/sec or 24/7 cleanly
  text = text.replace(/\b24\/7\b/g, isHindiContext ? 'चौबीसों घंटे' : 'twenty four seven');

  // Normalize DD/MM/YYYY or DD-MM-YYYY dates so TTS reads day-month-year naturally
  text = text.replace(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})\b/g, (_m, d, mo, y) => {
    const monthsEn = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December',
    ];
    const mIdx = Math.max(0, Math.min(11, parseInt(mo, 10) - 1));
    return `${parseInt(d, 10)} ${monthsEn[mIdx]} ${y}`;
  });

  // Expand English abbreviations cleanly when outside pure Devanagari
  if (!hasDevanagari) {
    for (const [pattern, replacement] of ABBREVIATION_EXPANSIONS_EN) {
      text = text.replace(pattern, replacement);
    }
  }

  // Clean comma formatting inside numeric values (e.g. 1,00,000 -> 100000) so TTS reads full number cleanly
  text = text.replace(/\b\d{1,3}(?:,\d{2,3})+\b/g, (num) => num.replace(/,/g, ''));

  // Improve Devanagari Purna Viram spacing & natural cadence
  text = text
    .replace(/।\s*/g, '। ')
    .replace(/\s+([,.;:!?।])/g, '$1')
    .replace(/([,.;:!?])([^\s\d])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();

  if (autoPunctuation && text.length > 0 && !/[.!?।]$/.test(text)) {
    text += hasDevanagari ? '।' : '.';
  }

  if (text.length > maxLength) {
    const clipped = text.slice(0, maxLength);
    const lastPause = Math.max(
      clipped.lastIndexOf('।'),
      clipped.lastIndexOf('.'),
      clipped.lastIndexOf('!'),
      clipped.lastIndexOf('?')
    );
    text = lastPause > maxLength * 0.5 ? clipped.slice(0, lastPause + 1) : `${clipped.trim()}...`;
  }

  return text;
}

/**
 * Splits normalized speech text into low-latency sentence chunks (good for progressive streaming playback).
 */
export function splitSpeechSentences(text: string, maxChunkChars: number = 220): string[] {
  const clean = text.trim();
  if (!clean) return [];

  const rawSentences = clean.match(/[^.!?।\n]+[.!?।\n]?/g) || [clean];
  const chunks: string[] = [];
  let buffer = '';

  for (const part of rawSentences) {
    const sentence = part.trim();
    if (!sentence) continue;
    if (!buffer) {
      buffer = sentence;
    } else if (buffer.length + 1 + sentence.length <= maxChunkChars) {
      buffer = `${buffer} ${sentence}`;
    } else {
      chunks.push(buffer);
      buffer = sentence;
    }
  }
  if (buffer) chunks.push(buffer);
  return chunks;
}
