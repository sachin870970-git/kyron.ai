export type SubtitleLanguagePref = 'english' | 'hindi' | 'hinglish' | 'auto';

export interface SubtitlePreferences {
  enabled: boolean;
  language: SubtitleLanguagePref;
  updatedAt: number;
}

export const STORAGE_KEY_SUBTITLE_PREFS = 'kyron_subtitle_prefs_v1';

export const DEFAULT_SUBTITLE_PREFERENCES: SubtitlePreferences = {
  enabled: false,
  language: 'english',
  updatedAt: 0,
};

export function normalizeSubtitleLanguage(raw: unknown): SubtitleLanguagePref {
  const s = String(raw || '').toLowerCase().trim();
  if (s === 'hindi' || s === 'hinglish' || s === 'english' || s === 'auto') {
    return s;
  }
  return 'english';
}

export function readStoredSubtitlePreferences(): SubtitlePreferences {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_SUBTITLE_PREFERENCES };
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SUBTITLE_PREFS);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        enabled: parsed?.enabled === true,
        language: normalizeSubtitleLanguage(parsed?.language),
        updatedAt: typeof parsed?.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
      };
    }
  } catch {}
  return { ...DEFAULT_SUBTITLE_PREFERENCES };
}

export function persistSubtitlePreferences(
  patch: Partial<SubtitlePreferences>
): SubtitlePreferences {
  const current = readStoredSubtitlePreferences();
  const next: SubtitlePreferences = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : current.enabled,
    language:
      patch.language !== undefined
        ? normalizeSubtitleLanguage(patch.language)
        : current.language,
    updatedAt: typeof patch.updatedAt === 'number' ? patch.updatedAt : Date.now(),
  };

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY_SUBTITLE_PREFS, JSON.stringify(next));
    } catch {}
  }
  return next;
}

export interface SubtitleCommandResult {
  matched: boolean;
  enabled?: boolean;
  language?: SubtitleLanguagePref;
  replyMessage?: string;
}

function formatLanguageLabel(lang: SubtitleLanguagePref): string {
  if (lang === 'hindi') return 'Hindi';
  if (lang === 'hinglish') return 'Hinglish';
  if (lang === 'auto') return 'Auto';
  return 'English';
}

/**
 * Parses explicit user subtitle / CC control commands without interfering with normal chat prompts.
 */
export function parseSubtitleCommand(rawText: string): SubtitleCommandResult {
  const text = String(rawText || '').trim();
  if (!text || text.length > 90) return { matched: false };

  // Strip trailing punctuation
  const clean = text.replace(/[.!?।]+$/g, '').trim();
  const lower = clean.toLowerCase();

  // Explicit OFF / Hide / Disable commands
  const offPatterns: RegExp[] = [
    /^(?:turn|switch)\s+off\s+(?:the\s+)?(?:live\s+)?(?:subtitles?|captions?|cc)(?:\s+please)?$/i,
    /^(?:turn|switch)\s+(?:the\s+)?(?:live\s+)?(?:subtitles?|captions?|cc)\s+off(?:\s+please)?$/i,
    /^(?:hide|disable|stop|close|remove)\s+(?:the\s+)?(?:live\s+)?(?:subtitles?|captions?|cc)(?:\s+please)?$/i,
    /^(?:live\s+)?(?:subtitles?|captions?|cc)\s*(?::|\s+)?(?:off|disabled?|hide|close|band(?:\s+karo?)?)$/i,
    /^(?:subtitles?|captions?|cc)\s+(?:band|off)\s+(?:karo|kardo|kar\s+do)$/i,
  ];

  for (const re of offPatterns) {
    if (re.test(lower)) {
      return {
        matched: true,
        enabled: false,
        replyMessage: 'Subtitles are now OFF. AI replies will appear in standard text without automatic captions.',
      };
    }
  }

  // Language extraction for ON / Show / Switch commands
  let requestedLang: SubtitleLanguagePref | undefined;
  if (/\bhinglish\b/i.test(lower)) {
    requestedLang = 'hinglish';
  } else if (/\bhindi\b/i.test(lower)) {
    requestedLang = 'hindi';
  } else if (/\benglish\b/i.test(lower)) {
    requestedLang = 'english';
  }

  // Explicit ON / Show / Enable / Language switch commands
  const onPatterns: RegExp[] = [
    /^(?:show|enable|display)\s+(?:the\s+)?(?:(?:english|hindi|hinglish)\s+)?(?:live\s+)?(?:subtitles?|captions?|cc)(?:\s+in\s+(?:english|hindi|hinglish))?(?:\s+please)?$/i,
    /^(?:turn|switch)\s+on\s+(?:the\s+)?(?:(?:english|hindi|hinglish)\s+)?(?:live\s+)?(?:subtitles?|captions?|cc)(?:\s+in\s+(?:english|hindi|hinglish))?(?:\s+please)?$/i,
    /^(?:turn|switch)\s+(?:the\s+)?(?:(?:english|hindi|hinglish)\s+)?(?:live\s+)?(?:subtitles?|captions?|cc)\s+on(?:\s+in\s+(?:english|hindi|hinglish))?(?:\s+please)?$/i,
    /^(?:(?:english|hindi|hinglish)\s+)?(?:live\s+)?(?:subtitles?|captions?|cc)\s*(?::|\s+)?on(?:\s+in\s+(?:english|hindi|hinglish))?$/i,
    /^(?:subtitles?|captions?|cc)\s+(?:in\s+)?(?:english|hindi|hinglish)(?:\s+on)?$/i,
    /^(?:subtitles?|captions?|cc)\s+(?:chalu|start|enable)\s+(?:karo|kardo|kar\s+do)$/i,
  ];

  for (const re of onPatterns) {
    if (re.test(lower)) {
      const lang = requestedLang;
      const langNote = lang ? ` (${formatLanguageLabel(lang)})` : '';
      return {
        matched: true,
        enabled: true,
        language: lang,
        replyMessage: `Subtitles are now ON${langNote}. You can turn them off anytime in Settings or by saying "Hide subtitles".`,
      };
    }
  }

  return { matched: false };
}
