import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';
import type {
  VoiceEmotionTone,
  VoiceModelInfo,
  VoiceProviderId,
  VoiceProviderStatus,
} from '../types/index.ts';
import { normalizeTextForSpeech } from '../utils/speech-text-normalizer.ts';
import { getVoiceProviderOverrides } from './db-repository.ts';

export interface ProviderDefinition {
  id: VoiceProviderId;
  displayName: string;
  defaultPriority: number;
  supportsHindi: boolean;
  supportsStreaming: boolean;
  requiredEnvVars: string[];
  description: string;
  isConfigured: () => boolean;
}

export const VOICE_PROVIDER_REGISTRY: ProviderDefinition[] = [
  {
    id: 'gemini',
    displayName: 'Gemini Neural HD (Native Audio)',
    defaultPriority: 1,
    supportsHindi: true,
    supportsStreaming: true,
    requiredEnvVars: ['GEMINI_API_KEY'],
    description: 'High-clarity multilingual WAV & low-latency raw PCM streaming with natural Indian Hindi & Hinglish diction.',
    isConfigured: () => Boolean(process.env.GEMINI_API_KEY),
  },
  {
    id: 'sarvam',
    displayName: 'Sarvam AI (Bulbul v2 Indian Speech)',
    defaultPriority: 2,
    supportsHindi: true,
    supportsStreaming: false,
    requiredEnvVars: ['SARVAM_API_KEY'],
    description: 'Native Indian-accent neural speech engine specialized for Hindi, Bengali, Tamil, Telugu, Marathi & Hinglish.',
    isConfigured: () => Boolean(process.env.SARVAM_API_KEY),
  },
  {
    id: 'google_cloud',
    displayName: 'Google Cloud Text-to-Speech (Neural2 / WaveNet)',
    defaultPriority: 3,
    supportsHindi: true,
    supportsStreaming: false,
    requiredEnvVars: ['GOOGLE_CLOUD_TTS_API_KEY'],
    description: 'Enterprise Google Cloud hi-IN-Neural2, en-IN-Neural2, and multilingual voices with exact pitch & rate control.',
    isConfigured: () => Boolean(process.env.GOOGLE_CLOUD_TTS_API_KEY),
  },
  {
    id: 'azure',
    displayName: 'Microsoft Azure AI Speech (SSML Neural)',
    defaultPriority: 4,
    supportsHindi: true,
    supportsStreaming: false,
    requiredEnvVars: ['AZURE_SPEECH_KEY', 'AZURE_SPEECH_REGION'],
    description: 'Swara & Madhur Indian Hindi Neural voices with SSML pitch, speed, and expressive style tuning.',
    isConfigured: () => Boolean(process.env.AZURE_SPEECH_KEY && process.env.AZURE_SPEECH_REGION),
  },
  {
    id: 'elevenlabs',
    displayName: 'ElevenLabs (Multilingual v2)',
    defaultPriority: 5,
    supportsHindi: true,
    supportsStreaming: true,
    requiredEnvVars: ['ELEVENLABS_API_KEY'],
    description: 'Expressive Multilingual v2 voices with human warmth and Hindi pronunciation support.',
    isConfigured: () => Boolean(process.env.ELEVENLABS_API_KEY),
  },
  {
    id: 'openai',
    displayName: 'OpenAI Text-to-Speech (TTS HD)',
    defaultPriority: 6,
    supportsHindi: true,
    supportsStreaming: true,
    requiredEnvVars: ['OPENAI_API_KEY'],
    description: 'Studio voices (Coral, Nova, Onyx, Alloy, Shimmer, Sage) via OpenAI Audio Speech API.',
    isConfigured: () => Boolean(process.env.OPENAI_API_KEY),
  },
  {
    id: 'polly',
    displayName: 'Amazon Polly (Neural & Bilingual Indian)',
    defaultPriority: 7,
    supportsHindi: true,
    supportsStreaming: false,
    requiredEnvVars: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'],
    description: 'AWS Polly Kajal (Neural Hindi/Indian English) and Aditi bilingual Indian speech synthesis.',
    isConfigured: () => Boolean(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY),
  },
];

// Full Official Voice Models mapped 1:1 to Genuine Provider Voices
export const VOICE_MODEL_CATALOG: VoiceModelInfo[] = [
  // Gemini Neural HD Voices (Using documented prebuilt voices Kore, Zephyr, Fenrir, Charon, Puck + SpeechMetadata persona direction)
  {
    id: 'gemini:Kore',
    provider: 'gemini',
    providerName: 'Gemini Neural HD',
    providerVoiceId: 'Kore',
    name: 'Kore — Kavya (Indian Hindi & Hinglish)',
    gender: 'female',
    language: 'Hindi / Hinglish / English',
    languageCode: 'hi-IN',
    accent: 'Indian',
    style: 'Warm, articulate Indian conversationalist',
    supportedTones: ['warm', 'professional', 'cheerful', 'calm', 'empathetic'],
    isHindiNative: true,
    supportsStreaming: true,
    samplePreviewText: 'नमस्ते! मैं कायरा हूँ। आज मैं आपकी किस प्रकार मदद कर सकती हूँ?',
    creditsPer1kChars: 4,
  },
  {
    id: 'gemini:Zephyr',
    provider: 'gemini',
    providerName: 'Gemini Neural HD',
    providerVoiceId: 'Zephyr',
    name: 'Zephyr — Ananya (Bright Storyteller)',
    gender: 'female',
    language: 'Hindi / English / Multilingual',
    languageCode: 'en-IN',
    accent: 'Indian-Global',
    style: 'Expressive, crisp, gentle storytelling voice',
    supportedTones: ['cheerful', 'warm', 'calm', 'empathetic'],
    isHindiNative: true,
    supportsStreaming: true,
    samplePreviewText: 'Hello! Main Ananya hoon, aapki intelligent voice companion. Chaliye shuru karte hain!',
    creditsPer1kChars: 4,
  },
  {
    id: 'gemini:Fenrir',
    provider: 'gemini',
    providerName: 'Gemini Neural HD',
    providerVoiceId: 'Fenrir',
    name: 'Fenrir — Aarav (Deep Indian Male)',
    gender: 'male',
    language: 'Hindi / Hinglish / English',
    languageCode: 'hi-IN',
    accent: 'Indian',
    style: 'Resonant, calm, trustworthy masculine tone',
    supportedTones: ['professional', 'calm', 'warm', 'energetic'],
    isHindiNative: true,
    supportsStreaming: true,
    samplePreviewText: 'नमस्कार! मैं आरव हूँ। किसी भी तकनीकी या दैनिक प्रश्न में मैं आपकी सहायता के लिए तैयार हूँ।',
    creditsPer1kChars: 4,
  },
  {
    id: 'gemini:Charon',
    provider: 'gemini',
    providerName: 'Gemini Neural HD',
    providerVoiceId: 'Charon',
    name: 'Charon — Kabir (Executive Mentor)',
    gender: 'male',
    language: 'English / Hindi',
    languageCode: 'en-US',
    accent: 'Neutral Studio',
    style: 'Clear, authoritative, measured executive diction',
    supportedTones: ['professional', 'calm', 'warm'],
    isHindiNative: true,
    supportsStreaming: true,
    samplePreviewText: 'Good day. I am ready to walk you through complex concepts step by step.',
    creditsPer1kChars: 4,
  },
  {
    id: 'gemini:Puck',
    provider: 'gemini',
    providerName: 'Gemini Neural HD',
    providerVoiceId: 'Puck',
    name: 'Puck — Rohan (Dynamic Host)',
    gender: 'male',
    language: 'English / Hinglish / Multilingual',
    languageCode: 'en-IN',
    accent: 'Conversational',
    style: 'Lively, upbeat, engaging modern podcast delivery',
    supportedTones: ['energetic', 'cheerful', 'warm'],
    isHindiNative: true,
    supportsStreaming: true,
    samplePreviewText: 'Hey there! Great to connect with you. Ask me anything in Hindi, Hinglish, or English!',
    creditsPer1kChars: 4,
  },

  // Sarvam AI Bulbul v2 Indian Voices (Shown ONLY when SARVAM_API_KEY is configured)
  {
    id: 'sarvam:anushka',
    provider: 'sarvam',
    providerName: 'Sarvam AI (Bulbul v2)',
    providerVoiceId: 'anushka',
    name: 'Anushka — Native Hindi & Indian Languages',
    gender: 'female',
    language: 'Hindi / Indian Languages',
    languageCode: 'hi-IN',
    accent: 'Authentic Indian',
    style: 'Crystal-clear native Indian pronunciation',
    supportedTones: ['warm', 'professional', 'cheerful'],
    isHindiNative: true,
    supportsStreaming: false,
    samplePreviewText: 'नमस्ते! सरवम एआई की भारतीय आवाज़ में आपका स्वागत है।',
    creditsPer1kChars: 5,
  },
  {
    id: 'sarvam:manisha',
    provider: 'sarvam',
    providerName: 'Sarvam AI (Bulbul v2)',
    providerVoiceId: 'manisha',
    name: 'Manisha — Expressive Indian Female',
    gender: 'female',
    language: 'Hindi / Hinglish',
    languageCode: 'hi-IN',
    accent: 'Authentic Indian',
    style: 'Friendly, fluent everyday Indian tone',
    supportedTones: ['warm', 'calm', 'empathetic'],
    isHindiNative: true,
    supportsStreaming: false,
    samplePreviewText: 'नमस्ते, मैं मनीषा हूँ। आज हम किस विषय पर बात करें?',
    creditsPer1kChars: 5,
  },
  {
    id: 'sarvam:abhilash',
    provider: 'sarvam',
    providerName: 'Sarvam AI (Bulbul v2)',
    providerVoiceId: 'abhilash',
    name: 'Abhilash — Native Indian Male',
    gender: 'male',
    language: 'Hindi / Indian Languages',
    languageCode: 'hi-IN',
    accent: 'Authentic Indian',
    style: 'Balanced, clear native Indian male voice',
    supportedTones: ['professional', 'warm', 'calm'],
    isHindiNative: true,
    supportsStreaming: false,
    samplePreviewText: 'नमस्कार, मैं अभिलाष हूँ। आपकी सेवा में उपस्थित हूँ।',
    creditsPer1kChars: 5,
  },
  {
    id: 'sarvam:hitesh',
    provider: 'sarvam',
    providerName: 'Sarvam AI (Bulbul v2)',
    providerVoiceId: 'hitesh',
    name: 'Hitesh — Energetic Indian Male',
    gender: 'male',
    language: 'Hindi / Hinglish / Indian English',
    languageCode: 'hi-IN',
    accent: 'Authentic Indian',
    style: 'Upbeat conversational Indian presenter',
    supportedTones: ['energetic', 'cheerful', 'professional'],
    isHindiNative: true,
    supportsStreaming: false,
    samplePreviewText: 'हैलो दोस्तों! चलिए आज कुछ नया और शानदार सीखते हैं।',
    creditsPer1kChars: 5,
  },

  // Google Cloud TTS Voices (Shown ONLY when GOOGLE_CLOUD_TTS_API_KEY is configured)
  {
    id: 'google_cloud:hi-IN-Neural2-A',
    provider: 'google_cloud',
    providerName: 'Google Cloud TTS',
    providerVoiceId: 'hi-IN-Neural2-A',
    name: 'hi-IN Neural2 Female (Studio Hindi)',
    gender: 'female',
    language: 'Hindi (Devanagari)',
    languageCode: 'hi-IN',
    accent: 'Standard Indian',
    style: 'Clean broadcast-grade Hindi neural speech',
    supportedTones: ['professional', 'warm', 'calm'],
    isHindiNative: true,
    supportsStreaming: false,
    samplePreviewText: 'नमस्ते, गूगल क्लाउड न्यूरल आवाज़ के साथ आपका स्वागत है।',
    creditsPer1kChars: 4,
  },
  {
    id: 'google_cloud:hi-IN-Neural2-B',
    provider: 'google_cloud',
    providerName: 'Google Cloud TTS',
    providerVoiceId: 'hi-IN-Neural2-B',
    name: 'hi-IN Neural2 Male (Studio Hindi)',
    gender: 'male',
    language: 'Hindi (Devanagari)',
    languageCode: 'hi-IN',
    accent: 'Standard Indian',
    style: 'Natural Indian male broadcast diction',
    supportedTones: ['professional', 'calm'],
    isHindiNative: true,
    supportsStreaming: false,
    samplePreviewText: 'नमस्कार, आज की जानकारी स्पष्ट हिंदी में प्रस्तुत है।',
    creditsPer1kChars: 4,
  },
  {
    id: 'google_cloud:en-IN-Neural2-A',
    provider: 'google_cloud',
    providerName: 'Google Cloud TTS',
    providerVoiceId: 'en-IN-Neural2-A',
    name: 'en-IN Neural2 Female (Indian English)',
    gender: 'female',
    language: 'Indian English / Hinglish',
    languageCode: 'en-IN',
    accent: 'Indian English',
    style: 'Polished Indian English clarity',
    supportedTones: ['professional', 'warm'],
    isHindiNative: false,
    supportsStreaming: false,
    samplePreviewText: 'Hello! I am speaking in clear Indian English from Google Cloud Neural2.',
    creditsPer1kChars: 4,
  },

  // Microsoft Azure AI Speech Voices
  {
    id: 'azure:hi-IN-SwaraNeural',
    provider: 'azure',
    providerName: 'Microsoft Azure Speech',
    providerVoiceId: 'hi-IN-SwaraNeural',
    name: 'Swara Neural (Indian Hindi Female)',
    gender: 'female',
    language: 'Hindi',
    languageCode: 'hi-IN',
    accent: 'Authentic Indian',
    style: 'Expressive, natural conversational Hindi',
    supportedTones: ['warm', 'cheerful', 'empathetic', 'professional'],
    isHindiNative: true,
    supportsStreaming: false,
    samplePreviewText: 'नमस्ते! मैं स्वरा हूँ, स्पष्ट और सहज हिंदी में बात करने के लिए तैयार।',
    creditsPer1kChars: 4,
  },
  {
    id: 'azure:hi-IN-MadhurNeural',
    provider: 'azure',
    providerName: 'Microsoft Azure Speech',
    providerVoiceId: 'hi-IN-MadhurNeural',
    name: 'Madhur Neural (Indian Hindi Male)',
    gender: 'male',
    language: 'Hindi',
    languageCode: 'hi-IN',
    accent: 'Authentic Indian',
    style: 'Warm and authoritative Hindi male voice',
    supportedTones: ['professional', 'calm', 'warm'],
    isHindiNative: true,
    supportsStreaming: false,
    samplePreviewText: 'नमस्कार, मैं मधुर हूँ। बताइए आज क्या जानकारी चाहिए?',
    creditsPer1kChars: 4,
  },
  {
    id: 'azure:en-IN-NeerjaNeural',
    provider: 'azure',
    providerName: 'Microsoft Azure Speech',
    providerVoiceId: 'en-IN-NeerjaNeural',
    name: 'Neerja Neural (Indian English Female)',
    gender: 'female',
    language: 'Indian English',
    languageCode: 'en-IN',
    accent: 'Indian English',
    style: 'Expressive modern Indian English',
    supportedTones: ['cheerful', 'empathetic', 'warm'],
    isHindiNative: false,
    supportsStreaming: false,
    samplePreviewText: 'Hi there! Neerja here with crystal-clear Indian English articulation.',
    creditsPer1kChars: 4,
  },

  // ElevenLabs Multilingual v2
  {
    id: 'elevenlabs:EXAVITQu4vr4xnSDxMaL',
    provider: 'elevenlabs',
    providerName: 'ElevenLabs Multilingual v2',
    providerVoiceId: 'EXAVITQu4vr4xnSDxMaL',
    name: 'Sarah — Warm Conversationalist',
    gender: 'female',
    language: 'Hindi / English / 29 Languages',
    languageCode: 'hi-IN',
    accent: 'Multilingual Studio',
    style: 'Ultra-natural human warmth & breathing pauses',
    supportedTones: ['warm', 'empathetic', 'calm'],
    isHindiNative: true,
    supportsStreaming: true,
    samplePreviewText: 'नमस्ते! यह एलेवनलैब्स की स्वाभाविक बहुभाषी आवाज़ है।',
    creditsPer1kChars: 8,
  },
  {
    id: 'elevenlabs:JBFqnCBsd6RMkjVDRZzb',
    provider: 'elevenlabs',
    providerName: 'ElevenLabs Multilingual v2',
    providerVoiceId: 'JBFqnCBsd6RMkjVDRZzb',
    name: 'George — Deep Narrator',
    gender: 'male',
    language: 'English / Hindi / Multilingual',
    languageCode: 'en-US',
    accent: 'British-Global',
    style: 'Rich studio narration & storytelling',
    supportedTones: ['professional', 'calm', 'warm'],
    isHindiNative: true,
    supportsStreaming: true,
    samplePreviewText: 'Welcome to KYRON AI Voice Studio with rich studio-grade narration.',
    creditsPer1kChars: 8,
  },

  // OpenAI TTS Voices
  {
    id: 'openai:coral',
    provider: 'openai',
    providerName: 'OpenAI TTS HD',
    providerVoiceId: 'coral',
    name: 'Coral — Expressive Female',
    gender: 'female',
    language: 'English / Multilingual',
    languageCode: 'en-US',
    accent: 'Global Studio',
    style: 'Bright, warm, natural conversationalist',
    supportedTones: ['warm', 'cheerful', 'professional'],
    isHindiNative: false,
    supportsStreaming: true,
    samplePreviewText: 'Hello! I am Coral from OpenAI Text-to-Speech, ready to assist.',
    creditsPer1kChars: 6,
  },
  {
    id: 'openai:onyx',
    provider: 'openai',
    providerName: 'OpenAI TTS HD',
    providerVoiceId: 'onyx',
    name: 'Onyx — Deep Studio Male',
    gender: 'male',
    language: 'English / Multilingual',
    languageCode: 'en-US',
    accent: 'US Studio',
    style: 'Resonant, steady executive voice',
    supportedTones: ['professional', 'calm'],
    isHindiNative: false,
    supportsStreaming: true,
    samplePreviewText: 'Hello. Onyx voice active with clear, steady articulation.',
    creditsPer1kChars: 6,
  },

  // Amazon Polly Voices
  {
    id: 'polly:Kajal',
    provider: 'polly',
    providerName: 'Amazon Polly Neural',
    providerVoiceId: 'Kajal',
    name: 'Kajal — Bilingual Hindi & Indian English',
    gender: 'female',
    language: 'Hindi / Indian English',
    languageCode: 'hi-IN',
    accent: 'Authentic Indian',
    style: 'Natural neural bilingual Hindi & Indian English voice',
    supportedTones: ['warm', 'professional', 'calm'],
    isHindiNative: true,
    supportsStreaming: false,
    samplePreviewText: 'नमस्ते, मैं काजल हूँ। मैं हिंदी और भारतीय अंग्रेजी दोनों बोल सकती हूँ।',
    creditsPer1kChars: 4,
  },
];

export async function getVoiceProvidersStatus(): Promise<VoiceProviderStatus[]> {
  const overrides = await getVoiceProviderOverrides();
  return VOICE_PROVIDER_REGISTRY.map((p) => {
    const ov = overrides.get(p.id);
    const configured = p.isConfigured();
    const isEnabled = ov ? ov.isEnabled : true;
    const priority = ov ? ov.priority : p.defaultPriority;
    const missingEnvVars = p.requiredEnvVars.filter((k) => !process.env[k]);
    return {
      id: p.id,
      displayName: ov?.displayName || p.displayName,
      isEnabled,
      configured,
      available: configured && isEnabled,
      priority,
      supportsHindi: p.supportsHindi,
      supportsStreaming: p.supportsStreaming,
      missingEnvVars,
      description: p.description,
    };
  }).sort((a, b) => a.priority - b.priority);
}

/**
 * Returns ONLY genuinely configured and enabled voice models (never lists fake unconfigured voices as working).
 */
export async function getAvailableVoiceModels(): Promise<{
  models: VoiceModelInfo[];
  providers: VoiceProviderStatus[];
}> {
  const providers = await getVoiceProvidersStatus();
  const availableIds = new Set(providers.filter((p) => p.available).map((p) => p.id));
  const models = VOICE_MODEL_CATALOG.filter((m) => availableIds.has(m.provider));
  return { models, providers };
}

export interface SynthesizeRequest {
  text: string;
  voiceId?: string;
  provider?: VoiceProviderId;
  lang?: string;
  accent?: string;
  gender?: 'female' | 'male' | 'neutral';
  tone?: VoiceEmotionTone;
  speed?: number;
  pitch?: number;
  autoPunctuation?: boolean;
}

export interface SynthesizeResult {
  audioBuffer: Buffer;
  mimeType: string;
  providerUsed: VoiceProviderId;
  voiceIdUsed: string;
  fallbackUsed: boolean;
  normalizedText: string;
  creditsCost: number;
}

function buildToneDirective(params: {
  lang: string;
  tone: VoiceEmotionTone;
  accent?: string;
  speed: number;
  pitch: number;
  isHindiText: boolean;
}): string {
  const { lang, tone, accent, speed, pitch, isHindiText } = params;
  const toneDescriptors: Record<VoiceEmotionTone, string> = {
    warm: 'Warm, friendly, sincere human conversational cadence',
    professional: 'Clear, composed, trustworthy studio clarity',
    cheerful: 'Upbeat, bright, welcoming energetic expression',
    calm: 'Calm, soothing, relaxed steady pacing',
    empathetic: 'Gentle, attentive, compassionate voice inflection',
    energetic: 'Dynamic, enthusiastic, engaging presenter rhythm',
  };
  const parts: string[] = [toneDescriptors[tone] || toneDescriptors.warm];

  if (isHindiText || lang.startsWith('hi')) {
    parts.push(
      'Speak with authentic, fluent native Indian Hindi pronunciation (Devanagari phonetics, accurate retroflex consonants, natural schwa handling, crisp numbers & currency).'
    );
  } else if (lang.startsWith('bn')) {
    parts.push('Authentic Indian Bengali native pronunciation with natural phrasing.');
  } else if (lang.startsWith('ta')) {
    parts.push('Authentic Indian Tamil pronunciation with clear articulation.');
  } else if (lang.startsWith('te')) {
    parts.push('Authentic Indian Telugu pronunciation with smooth cadence.');
  } else if (lang.startsWith('mr')) {
    parts.push('Authentic Marathi pronunciation with clear native phonetics.');
  } else if (lang.startsWith('gu')) {
    parts.push('Authentic Gujarati pronunciation.');
  } else if (accent === 'Indian' || accent === 'Indian English' || lang === 'en-IN') {
    parts.push('Natural, polished Indian accent with clear enunciation.');
  }

  if (speed <= 0.85) parts.push('Speak slightly slower and deliberately.');
  else if (speed >= 1.2) parts.push('Speak briskly while maintaining crisp word boundaries.');

  if (pitch <= 0.9) parts.push('Use a slightly deeper vocal register.');
  else if (pitch >= 1.1) parts.push('Use a slightly lighter, higher vocal register.');

  return parts.join(' ');
}

function resolveGeminiVoiceName(voiceIdOrName?: string, gender?: string): 'Kore' | 'Fenrir' | 'Charon' | 'Puck' | 'Zephyr' {
  const valid = ['Kore', 'Fenrir', 'Charon', 'Puck', 'Zephyr'] as const;
  const candidate = voiceIdOrName?.includes(':') ? voiceIdOrName.split(':')[1] : voiceIdOrName;
  if (candidate && (valid as readonly string[]).includes(candidate)) {
    return candidate as (typeof valid)[number];
  }
  return gender === 'male' ? 'Fenrir' : 'Kore';
}

async function synthesizeWithGemini(
  ai: GoogleGenAI,
  text: string,
  voiceName: string,
  styleDirective: string
): Promise<{ buffer: Buffer; mimeType: string }> {
  const chosen = resolveGeminiVoiceName(voiceName);
  const response: any = await Promise.race([
    ai.models.generateContent({
      model: 'gemini-3.8-flash-lite-tts',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text,
              speechMetadata: {
                style: styleDirective,
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: chosen },
          },
        },
      },
    }),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Gemini TTS timed out')), 9000)),
  ]);

  const parts = response?.candidates?.[0]?.content?.parts || [];
  const audioPart = parts.find((p: any) => p?.inlineData?.data);
  if (!audioPart?.inlineData?.data) {
    throw new Error('Gemini TTS returned empty audio payload');
  }
  return {
    buffer: Buffer.from(audioPart.inlineData.data, 'base64'),
    mimeType: audioPart.inlineData.mimeType || 'audio/wav',
  };
}

async function synthesizeWithSarvam(
  text: string,
  speaker: string,
  langCode: string,
  speed: number,
  pitch: number
): Promise<{ buffer: Buffer; mimeType: string }> {
  const apiKey = process.env.SARVAM_API_KEY;
  if (!apiKey) throw new Error('SARVAM_API_KEY missing');
  const targetLang = ['hi-IN', 'bn-IN', 'kn-IN', 'ml-IN', 'mr-IN', 'od-IN', 'pa-IN', 'ta-IN', 'te-IN', 'gu-IN', 'en-IN'].includes(
    langCode
  )
    ? langCode
    : 'hi-IN';

  const res = await fetch('https://api.sarvam.ai/text-to-speech', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'api-subscription-key': apiKey,
    },
    body: JSON.stringify({
      inputs: [text.slice(0, 500)],
      target_language_code: targetLang,
      speaker: speaker || 'anushka',
      pitch: Math.max(-0.75, Math.min(0.75, Number((pitch - 1.0).toFixed(2)))),
      pace: Math.max(0.5, Math.min(2.0, Number(speed.toFixed(2)))),
      loudness: 1.5,
      speech_sample_rate: 22050,
      enable_preprocessing: true,
      model: 'bulbul:v2',
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Sarvam API error (${res.status}): ${errText.slice(0, 160)}`);
  }
  const data = (await res.json()) as { audios?: string[] };
  if (!data.audios?.[0]) throw new Error('Sarvam API returned empty audio array');
  return {
    buffer: Buffer.from(data.audios[0], 'base64'),
    mimeType: 'audio/wav',
  };
}

async function synthesizeWithGoogleCloud(
  text: string,
  voiceName: string,
  langCode: string,
  speed: number,
  pitch: number
): Promise<{ buffer: Buffer; mimeType: string }> {
  const apiKey = process.env.GOOGLE_CLOUD_TTS_API_KEY;
  if (!apiKey) throw new Error('GOOGLE_CLOUD_TTS_API_KEY missing');
  const resolvedVoice = voiceName || (langCode.startsWith('hi') ? 'hi-IN-Neural2-A' : 'en-IN-Neural2-A');
  const resolvedLang = resolvedVoice.slice(0, 5);
  const semitoneShift = Math.max(-10, Math.min(10, Number(((pitch - 1.0) * 12).toFixed(1))));

  const res = await fetch(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      input: { text },
      voice: { languageCode: resolvedLang, name: resolvedVoice },
      audioConfig: {
        audioEncoding: 'MP3',
        speakingRate: Math.max(0.25, Math.min(2.0, speed)),
        pitch: semitoneShift,
      },
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Google Cloud TTS error (${res.status}): ${errText.slice(0, 160)}`);
  }
  const data = (await res.json()) as { audioContent?: string };
  if (!data.audioContent) throw new Error('Google Cloud TTS returned empty audioContent');
  return {
    buffer: Buffer.from(data.audioContent, 'base64'),
    mimeType: 'audio/mpeg',
  };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function synthesizeWithAzure(
  text: string,
  voiceName: string,
  langCode: string,
  speed: number,
  pitch: number
): Promise<{ buffer: Buffer; mimeType: string }> {
  const key = process.env.AZURE_SPEECH_KEY;
  const region = process.env.AZURE_SPEECH_REGION;
  if (!key || !region) throw new Error('AZURE_SPEECH_KEY or AZURE_SPEECH_REGION missing');

  const resolvedVoice = voiceName || (langCode.startsWith('hi') ? 'hi-IN-SwaraNeural' : 'en-IN-NeerjaNeural');
  const ratePct = `${Math.round((speed - 1) * 100)}%`;
  const pitchPct = `${Math.round((pitch - 1) * 50)}%`;
  const ssml = `<speak version='1.0' xml:lang='${resolvedVoice.slice(0, 5)}'><voice name='${resolvedVoice}'><prosody rate='${ratePct}' pitch='${pitchPct}'>${escapeXml(
    text
  )}</prosody></voice></speak>`;

  const res = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': key,
      'Content-Type': 'application/ssml+xml',
      'X-Microsoft-OutputFormat': 'audio-24khz-96kbitrate-mono-mp3',
      'User-Agent': 'KYRON-AI',
    },
    body: ssml,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Azure Speech error (${res.status}): ${errText.slice(0, 160)}`);
  }
  return {
    buffer: Buffer.from(await res.arrayBuffer()),
    mimeType: 'audio/mpeg',
  };
}

async function synthesizeWithElevenLabs(
  text: string,
  voiceId: string
): Promise<{ buffer: Buffer; mimeType: string }> {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) throw new Error('ELEVENLABS_API_KEY missing');
  const chosenVoiceId = voiceId || 'EXAVITQu4vr4xnSDxMaL';
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(chosenVoiceId)}`, {
    method: 'POST',
    headers: {
      'xi-api-key': apiKey,
      'Content-Type': 'application/json',
      Accept: 'audio/mpeg',
    },
    body: JSON.stringify({
      text,
      model_id: 'eleven_multilingual_v2',
      voice_settings: { stability: 0.45, similarity_boost: 0.78 },
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`ElevenLabs API error (${res.status}): ${errText.slice(0, 160)}`);
  }
  return {
    buffer: Buffer.from(await res.arrayBuffer()),
    mimeType: 'audio/mpeg',
  };
}

async function synthesizeWithOpenAI(
  text: string,
  voice: string,
  speed: number
): Promise<{ buffer: Buffer; mimeType: string }> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY missing');
  const res = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'tts-1-hd',
      input: text,
      voice: voice || 'coral',
      speed: Math.max(0.25, Math.min(2.0, speed)),
      response_format: 'mp3',
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`OpenAI TTS error (${res.status}): ${errText.slice(0, 160)}`);
  }
  return {
    buffer: Buffer.from(await res.arrayBuffer()),
    mimeType: 'audio/mpeg',
  };
}

async function synthesizeWithAmazonPolly(
  text: string,
  voiceId: string,
  langCode: string
): Promise<{ buffer: Buffer; mimeType: string }> {
  const accessKey = process.env.AWS_ACCESS_KEY_ID;
  const secretKey = process.env.AWS_SECRET_ACCESS_KEY;
  const region = process.env.AWS_REGION || 'ap-south-1';
  if (!accessKey || !secretKey) throw new Error('AWS_ACCESS_KEY_ID or AWS_SECRET_ACCESS_KEY missing');

  const host = `polly.${region}.amazonaws.com`;
  const endpoint = `https://${host}/v1/speech`;
  const body = JSON.stringify({
    OutputFormat: 'mp3',
    Text: text,
    VoiceId: voiceId || 'Kajal',
    Engine: voiceId === 'Aditi' ? 'standard' : 'neural',
    LanguageCode: langCode.startsWith('hi') ? 'hi-IN' : 'en-IN',
  });

  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = crypto.createHash('sha256').update(body).digest('hex');
  const canonicalHeaders = `content-type:application/json\nhost:${host}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'content-type;host;x-amz-date';
  const canonicalRequest = `POST\n/v1/speech\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
  const credentialScope = `${dateStamp}/${region}/polly/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${credentialScope}\n${crypto
    .createHash('sha256')
    .update(canonicalRequest)
    .digest('hex')}`;

  const hmac = (k: Buffer | string, d: string) => crypto.createHmac('sha256', k).update(d).digest();
  const kDate = hmac(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, 'polly');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');
  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Amz-Date': amzDate,
      Authorization: authorization,
    },
    body,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Amazon Polly error (${res.status}): ${errText.slice(0, 160)}`);
  }
  return {
    buffer: Buffer.from(await res.arrayBuffer()),
    mimeType: 'audio/mpeg',
  };
}

/**
 * Synthesizes high-clarity speech with automatic multi-provider failover across configured engines.
 */
export async function synthesizeSpeechWithFailover(
  ai: GoogleGenAI,
  req: SynthesizeRequest
): Promise<SynthesizeResult> {
  const lang = req.lang || 'en-IN';
  const speed = Math.min(2.0, Math.max(0.5, Number(req.speed) || 1.0));
  const pitch = Math.min(1.5, Math.max(0.5, Number(req.pitch) || 1.0));
  const tone = req.tone || 'warm';

  const normalizedText = normalizeTextForSpeech(req.text, {
    language: lang,
    autoPunctuation: req.autoPunctuation ?? true,
    maxLength: 2000,
  });
  if (!normalizedText) {
    throw new Error('No speakable text remained after normalization');
  }

  const hasDevanagari = /[\u0900-\u097F]/.test(normalizedText);
  const isHindiText = hasDevanagari || lang.startsWith('hi') || /\b(namaste|kaise|kya|aap|haan|nahi)\b/i.test(normalizedText);
  const styleDirective = buildToneDirective({
    lang,
    tone,
    accent: req.accent,
    speed,
    pitch,
    isHindiText,
  });

  const { models, providers } = await getAvailableVoiceModels();
  const activeProviders = providers.filter((p) => p.available);
  if (activeProviders.length === 0) {
    throw new Error('No TTS providers are currently configured and enabled on the server.');
  }

  // Parse requested voiceId like "sarvam:anushka" or bare "Kore"
  let requestedProvider = req.provider;
  let requestedProviderVoice = req.voiceId || '';
  if (req.voiceId && req.voiceId.includes(':')) {
    const [p, v] = req.voiceId.split(':');
    requestedProvider = (requestedProvider || p) as VoiceProviderId;
    requestedProviderVoice = v;
  } else if (req.voiceId) {
    const matched = models.find((m) => m.id === req.voiceId || m.providerVoiceId === req.voiceId);
    if (matched) {
      requestedProvider = matched.provider;
      requestedProviderVoice = matched.providerVoiceId;
    }
  }

  const orderedProviders: VoiceProviderStatus[] = [];
  if (requestedProvider) {
    const match = activeProviders.find((p) => p.id === requestedProvider);
    if (match) orderedProviders.push(match);
  }
  for (const p of activeProviders) {
    if (!orderedProviders.some((x) => x.id === p.id)) {
      orderedProviders.push(p);
    }
  }

  const errors: string[] = [];
  for (let i = 0; i < orderedProviders.length; i++) {
    const prov = orderedProviders[i];
    const voiceForProv =
      i === 0 && requestedProviderVoice
        ? requestedProviderVoice
        : models.find((m) => m.provider === prov.id && (!req.gender || m.gender === req.gender))?.providerVoiceId ||
          models.find((m) => m.provider === prov.id)?.providerVoiceId ||
          'Kore';

    try {
      let out: { buffer: Buffer; mimeType: string };
      switch (prov.id) {
        case 'gemini':
          out = await synthesizeWithGemini(ai, normalizedText, voiceForProv, styleDirective);
          break;
        case 'sarvam':
          out = await synthesizeWithSarvam(normalizedText, voiceForProv, lang, speed, pitch);
          break;
        case 'google_cloud':
          out = await synthesizeWithGoogleCloud(normalizedText, voiceForProv, lang, speed, pitch);
          break;
        case 'azure':
          out = await synthesizeWithAzure(normalizedText, voiceForProv, lang, speed, pitch);
          break;
        case 'elevenlabs':
          out = await synthesizeWithElevenLabs(normalizedText, voiceForProv);
          break;
        case 'openai':
          out = await synthesizeWithOpenAI(normalizedText, voiceForProv, speed);
          break;
        case 'polly':
          out = await synthesizeWithAmazonPolly(normalizedText, voiceForProv, lang);
          break;
        default:
          throw new Error(`Unsupported TTS provider: ${prov.id}`);
      }

      if (!out.buffer || out.buffer.length < 100) {
        throw new Error(`${prov.id} returned invalid audio buffer (${out.buffer?.length || 0} bytes)`);
      }

      const creditsCost = Math.max(1, Math.ceil((normalizedText.length / 250) * 1));
      return {
        audioBuffer: out.buffer,
        mimeType: out.mimeType,
        providerUsed: prov.id,
        voiceIdUsed: `${prov.id}:${voiceForProv}`,
        fallbackUsed: i > 0,
        normalizedText,
        creditsCost,
      };
    } catch (err: any) {
      errors.push(`${prov.id}: ${err.message}`);
      console.warn(`[Voice Engine Failover] ${prov.id} failed:`, err.message);
    }
  }

  throw new Error(`All configured TTS providers failed: ${errors.join(' | ')}`);
}

/**
 * Low-latency streaming TTS generator yielding base64 raw PCM (24kHz mono 16-bit LE) chunks
 * from Gemini 3.8 Flash Lite TTS for progressive AudioContext playback.
 */
export async function* streamGeminiPcmAudio(
  ai: GoogleGenAI,
  req: SynthesizeRequest
): AsyncGenerator<{ type: 'meta' | 'pcm'; data?: string; normalizedText?: string; voiceName?: string }> {
  const lang = req.lang || 'en-IN';
  const speed = Math.min(2.0, Math.max(0.5, Number(req.speed) || 1.0));
  const pitch = Math.min(1.5, Math.max(0.5, Number(req.pitch) || 1.0));
  const tone = req.tone || 'warm';

  const normalizedText = normalizeTextForSpeech(req.text, {
    language: lang,
    autoPunctuation: req.autoPunctuation ?? true,
    maxLength: 2000,
  });
  if (!normalizedText) {
    throw new Error('No speakable text after normalization');
  }

  const hasDevanagari = /[\u0900-\u097F]/.test(normalizedText);
  const isHindiText = hasDevanagari || lang.startsWith('hi');
  const styleDirective = buildToneDirective({
    lang,
    tone,
    accent: req.accent,
    speed,
    pitch,
    isHindiText,
  });

  const chosenVoice = resolveGeminiVoiceName(req.voiceId, req.gender);
  yield { type: 'meta', normalizedText, voiceName: chosenVoice };

  const responseStream = await ai.models.generateContentStream({
    model: 'gemini-3.8-flash-lite-tts',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: normalizedText,
            speechMetadata: {
              style: styleDirective,
            },
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: chosenVoice },
        },
      },
    },
  });

  for await (const chunk of responseStream) {
    const data = chunk.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (data) {
      yield { type: 'pcm', data };
    }
  }
}
