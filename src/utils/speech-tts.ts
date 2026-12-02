import { detectPromptLanguage, PromptLanguage } from './language-detector';
import { cleanTextForSpeech } from './ai-helpers';

export type SpeechLanguage = PromptLanguage; // 'english' | 'hinglish' | 'hindi'

export interface SpeechLanguageDetection {
  language: SpeechLanguage;
  bcp47: 'hi-IN' | 'en-IN' | 'en-US';
  fallbackLangs: string[];
  confidence: number;
  reason: string;
}

const EXTRA_HINGLISH_RESPONSE_MARKERS = new Set([
  'aapka', 'aapki', 'aapke', 'aapko', 'aap', 'main', 'mein', 'hum', 'humein',
  'hamara', 'hamari', 'hamare', 'hai', 'hain', 'hoon', 'hun', 'tha', 'thi', 'the',
  'hoga', 'hogi', 'honge', 'karna', 'karni', 'karne', 'karein', 'karenge', 'karo',
  'kar', 'sakta', 'sakti', 'sakte', 'chahiye', 'chahie', 'kyunki', 'isliye', 'lekin',
  'agar', 'phir', 'abhi', 'yahan', 'wahan', 'kuch', 'bahut', 'bohot', 'zyada',
  'thoda', 'accha', 'achha', 'theek', 'thik', 'samajh', 'bata', 'batao', 'bataiye',
  'batata', 'batati', 'madad', 'namaste', 'shukriya', 'dhanyawad', 'bilkul', 'zaroor',
  'zarur', 'kripaya', 'kripya', 'dost', 'bhai', 'yaar', 'samjhao', 'dekho', 'dekhiye',
  'suno', 'suniye', 'padho', 'likho', 'pehle', 'baad', 'saath', 'sath', 'wala',
  'wali', 'wale', 'jaise', 'waise', 'kaise', 'kaisi', 'kaisa', 'kyun', 'kyu', 'kya',
  'kaun', 'kab', 'kahan', 'kitna', 'kitni', 'kitne', 'nahi', 'nahin', 'haan', 'han',
  'mera', 'meri', 'mere', 'mujhe', 'tumhara', 'tumhari', 'tumhare', 'tumhe', 'unke',
  'unka', 'unki', 'iska', 'iski', 'iske', 'uska', 'uski', 'uske', 'sab', 'sabhi',
  'chalo', 'shuru', 'khatam', 'taiyar', 'banaya', 'banayi', 'banaye', 'mil', 'milega',
  'milegi', 'hogaya', 'gaya', 'gayi', 'gaye', 'raha', 'rahi', 'rahe', 'hua', 'hui',
  'hue', 'diya', 'diyi', 'diye', 'liya', 'liye', 'liye', 'sirf', 'bhi', 'toh', 'hi',
  'se', 'ke', 'ki', 'ka', 'ko', 'par', 'pe', 'aur', 'ya', 'na', 'mat', 'tarah',
  'baare', 'mein', 'samasya', 'upay', 'jankari', 'jaankari', 'jawab', 'sawal',
]);

/**
 * Strips code blocks, thinking tags, markdown syntax, and URLs without injecting
 * English filler words that would skew language detection.
 */
export function extractSpeechProseForDetection(rawText: string): string {
  if (!rawText) return '';
  return rawText
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[*#_>~|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Automatically detects whether an AI response is Hindi (Devanagari), Hinglish (Romanized Hindi),
 * or English, and maps it to optimal BCP-47 voice tags.
 */
export function detectSpeechLanguage(
  rawText: string,
  langHint?: string
): SpeechLanguageDetection {
  const prose = extractSpeechProseForDetection(rawText);

  if (!prose) {
    const normalizedHint = (langHint || '').replace('_', '-').toLowerCase();
    if (normalizedHint.startsWith('hi')) {
      return {
        language: 'hindi',
        bcp47: 'hi-IN',
        fallbackLangs: ['hi-IN', 'hi', 'en-IN'],
        confidence: 0.7,
        reason: 'Fallback to Hindi from language hint',
      };
    }
    if (normalizedHint === 'en-in') {
      return {
        language: 'english',
        bcp47: 'en-IN',
        fallbackLangs: ['en-IN', 'en-US', 'en-GB', 'en'],
        confidence: 0.7,
        reason: 'Fallback to Indian English from language hint',
      };
    }
    return {
      language: 'english',
      bcp47: 'en-US',
      fallbackLangs: ['en-US', 'en-IN', 'en-GB', 'en'],
      confidence: 0.7,
      reason: 'Empty response defaults to English',
    };
  }

  // Primary Devanagari + core Hinglish detection without forcing 'hi-Latn' blindly
  const baseResult = detectPromptLanguage(prose);

  if (baseResult.detectedLanguage === 'hindi') {
    return {
      language: 'hindi',
      bcp47: 'hi-IN',
      fallbackLangs: ['hi-IN', 'hi', 'en-IN'],
      confidence: baseResult.confidence,
      reason: baseResult.reason,
    };
  }

  // Extra pass for Hinglish in longer AI responses (e.g. mixed Hindi-English sentences)
  const latinWords = prose
    .toLowerCase()
    .replace(/[^\p{L}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

  let strongHinglishHits = 0;
  for (const w of latinWords) {
    if (EXTRA_HINGLISH_RESPONSE_MARKERS.has(w)) {
      strongHinglishHits++;
    }
  }

  // Avoid false positives when a pure English text happens to contain common short English words
  // like "toh" isn't English, "me"/"hi"/"se"/"ke" might appear as acronyms or typo, so require
  // either detectPromptLanguage('hinglish') OR >= 2 unambiguous Hindi markers / high ratio.
  const unambiguousHindiMatches = latinWords.filter(
    (w) =>
      w.length >= 3 &&
      w !== 'hi' &&
      w !== 'me' &&
      w !== 'se' &&
      w !== 'ke' &&
      w !== 'ki' &&
      w !== 'ka' &&
      w !== 'ko' &&
      w !== 'par' &&
      w !== 'aur' &&
      w !== 'main' &&
      w !== 'the' &&
      w !== 'are' &&
      EXTRA_HINGLISH_RESPONSE_MARKERS.has(w)
  );

  if (
    baseResult.detectedLanguage === 'hinglish' ||
    unambiguousHindiMatches.length >= 2 ||
    (latinWords.length <= 8 && strongHinglishHits >= 2 && unambiguousHindiMatches.length >= 1)
  ) {
    return {
      language: 'hinglish',
      bcp47: 'en-IN',
      fallbackLangs: ['en-IN', 'hi-IN', 'en-GB', 'en-US', 'en'],
      confidence: Math.max(baseResult.confidence, 0.8),
      reason: `Detected Hinglish response (${unambiguousHindiMatches.slice(0, 4).join(', ') || 'Romanized Hindi markers'})`,
    };
  }

  const normalizedHint = (langHint || '').replace('_', '-').toLowerCase();
  const englishBcp47: 'en-IN' | 'en-US' = normalizedHint === 'en-in' ? 'en-IN' : 'en-US';
  return {
    language: 'english',
    bcp47: englishBcp47,
    fallbackLangs:
      englishBcp47 === 'en-IN'
        ? ['en-IN', 'en-US', 'en-GB', 'en']
        : ['en-US', 'en-GB', 'en-IN', 'en'],
    confidence: baseResult.confidence,
    reason: baseResult.reason,
  };
}

function normalizeVoiceLang(lang: string | undefined): string {
  return (lang || '').replace(/_/g, '-').toLowerCase().trim();
}

const MALE_VOICE_MARKERS = [
  'rishi', 'prabhat', 'madhur', 'hemant', 'ravi', 'daniel', 'david', 'alex',
  'aaron', 'guy', 'andrew', 'brian', 'christopher', 'eric', 'roger', 'steffan',
  'arjun', 'aarav', 'nikhil', 'male', ' man',
];

const FEMALE_VOICE_MARKERS = [
  'lekha', 'veena', 'swara', 'neerja', 'kalpana', 'heera', 'samantha', 'aria',
  'zira', 'kajal', 'ananya', 'kavya', 'natasha', 'jenny', 'sonia', 'libby',
  'ava', 'emma', 'olivia', 'susan', 'female', 'woman',
];

/**
 * Selects the best available SpeechSynthesisVoice for Hindi, Hinglish, or English,
 * optionally preferring a distinct Male or Female voice when Tier 3 browser fallback is used.
 * Returns null if the browser hasn't loaded any voices yet (common initially on Android Chrome),
 * allowing SpeechSynthesisUtterance.lang to drive the OS engine cleanly.
 */
export function selectBestSpeechVoice(
  voices: SpeechSynthesisVoice[],
  detection: SpeechLanguageDetection,
  preferredVoice?: SpeechSynthesisVoice | null,
  targetGender?: 'male' | 'female'
): SpeechSynthesisVoice | null {
  if (!Array.isArray(voices) || voices.length === 0) {
    return null;
  }

  const scoreVoice = (voice: SpeechSynthesisVoice): number => {
    const lang = normalizeVoiceLang(voice.lang);
    const name = (voice.name || '').toLowerCase();
    let score = 0;

    if (detection.language === 'hindi') {
      if (lang === 'hi-in') score += 120;
      else if (lang.startsWith('hi')) score += 105;
      else if (lang === 'en-in') score += 45;
      else return -100;

      if (
        name.includes('hindi') ||
        name.includes('lekha') ||
        name.includes('swara') ||
        name.includes('madhur') ||
        name.includes('kalpana') ||
        name.includes('hemant')
      ) {
        score += 20;
      }
    } else if (detection.language === 'hinglish') {
      if (lang === 'en-in') score += 125;
      else if (lang === 'hi-in') score += 95;
      else if (lang.startsWith('hi')) score += 80;
      else if (lang === 'en-gb') score += 55;
      else if (lang === 'en-us') score += 50;
      else if (lang.startsWith('en')) score += 40;
      else return -100;

      if (
        name.includes('india') ||
        name.includes('rishi') ||
        name.includes('veena') ||
        name.includes('neerja') ||
        name.includes('prabhat') ||
        name.includes('heera') ||
        name.includes('ravi')
      ) {
        score += 18;
      }
    } else {
      // English
      if (lang === detection.bcp47.toLowerCase()) score += 115;
      else if (lang === 'en-us') score += 100;
      else if (lang === 'en-gb') score += 90;
      else if (lang === 'en-in') score += 85;
      else if (lang.startsWith('en')) score += 75;
      else return -100;
    }

    // Distinct gender preference weighting when requested (Aarav vs Kavya)
    if (targetGender) {
      const hasMaleMarker = MALE_VOICE_MARKERS.some((m) => name.includes(m));
      const hasFemaleMarker = FEMALE_VOICE_MARKERS.some((m) => name.includes(m));
      if (targetGender === 'male') {
        if (hasMaleMarker) score += 28;
        if (hasFemaleMarker) score -= 24;
      } else {
        if (hasFemaleMarker) score += 28;
        if (hasMaleMarker) score -= 24;
      }
    }

    // Quality heuristics
    if (name.includes('natural')) score += 16;
    if (name.includes('google')) score += 12;
    if (name.includes('neural') || name.includes('online')) score += 10;
    if (name.includes('samantha') || name.includes('daniel') || name.includes('aria')) score += 8;
    if (voice.localService) score += 4;
    if (preferredVoice && voice.voiceURI === preferredVoice.voiceURI) score += 6;

    return score;
  };

  let bestVoice: SpeechSynthesisVoice | null = null;
  let bestScore = -1;

  for (const v of voices) {
    const s = scoreVoice(v);
    if (s > bestScore) {
      bestScore = s;
      bestVoice = v;
    }
  }

  if (bestVoice) return bestVoice;

  if (preferredVoice) return preferredVoice;
  return voices.find((v) => v.default) || voices[0] || null;
}

/**
 * Cleans an AI response for natural speech output and splits it into sentence-level chunks
 * safe for Android Chrome and Desktop Chrome without cutting off long replies.
 */
export function buildSpeechChunks(rawText: string, maxChunkChars: number = 190): string[] {
  if (!rawText || !rawText.trim()) return [];

  // Pre-clean URLs and Devanagari punctuation spacing before passing to cleanTextForSpeech
  const withoutUrls = rawText
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/gi, ' ');

  const cleaned = cleanTextForSpeech(withoutUrls)
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ')
    .replace(/[•▪◦]/g, '. ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return [];

  // Generous cap so complete answers speak without silent truncation
  const bounded = cleaned.length > 15000 ? `${cleaned.slice(0, 15000)}.` : cleaned;

  // Split on English & Devanagari sentence delimiters (., !, ?, ।, ॥, newline)
  const rawSentences = bounded.match(/[^.!?।\u0964\u0965\n]+[.!?।\u0964\u0965\n]*|[^.!?।\u0964\u0965\n]+$/g) || [
    bounded,
  ];

  const chunks: string[] = [];

  for (const sentenceRaw of rawSentences) {
    const sentence = sentenceRaw.trim();
    if (!sentence) continue;

    if (sentence.length <= maxChunkChars) {
      chunks.push(sentence);
      continue;
    }

    // Split overly long sentences cleanly on clause punctuation or word boundaries
    const subParts = sentence.split(/(?<=[,;:\-–—])\s+/);
    let current = '';

    for (const part of subParts) {
      const p = part.trim();
      if (!p) continue;

      if (!current) {
        if (p.length <= maxChunkChars) {
          current = p;
        } else {
          // Word-wrap hard long clause
          const words = p.split(/\s+/);
          let line = '';
          for (const w of words) {
            if (!line) {
              line = w;
            } else if (line.length + 1 + w.length <= maxChunkChars) {
              line = `${line} ${w}`;
            } else {
              chunks.push(line);
              line = w;
            }
          }
          if (line) current = line;
        }
      } else if (current.length + 1 + p.length <= maxChunkChars) {
        current = `${current} ${p}`;
      } else {
        chunks.push(current);
        current = p.length <= maxChunkChars ? p : '';
        if (p.length > maxChunkChars) {
          const words = p.split(/\s+/);
          let line = '';
          for (const w of words) {
            if (!line) {
              line = w;
            } else if (line.length + 1 + w.length <= maxChunkChars) {
              line = `${line} ${w}`;
            } else {
              chunks.push(line);
              line = w;
            }
          }
          if (line) current = line;
        }
      }
    }

    if (current) {
      chunks.push(current);
    }
  }

  return chunks;
}

export function isAndroidChromeBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /android/i.test(ua) && /chrome|chromium|crios/i.test(ua);
}
