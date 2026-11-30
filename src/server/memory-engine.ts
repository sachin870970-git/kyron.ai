import crypto from 'crypto';
import type { GoogleGenAI } from '@google/genai';
import { quotaManager } from '../utils/server-quota-manager.ts';
import {
  clearUserMemories,
  deleteMemoryRecord,
  getDefaultMemorySettings,
  getMemoryRecordById,
  getUserMemorySettings,
  listMemoryActivity,
  listUserMemoriesPaginated,
  loadActiveUserMemories,
  recordMemoryActivity,
  saveMemoryRecord,
  saveUserMemorySettings,
  touchMemoryAccess,
  updateMemoryRecord,
} from './memory-store.ts';
import type {
  MemoryBackupPayload,
  MemoryCategory,
  MemoryRecord,
  MemoryRetrievalItem,
  MemoryRetrievalResult,
  MemorySettings,
  MemoryType,
  PendingMemoryCandidate,
} from './memory-types.ts';

// Per-user ephemeral consent queue (strictly isolated by userId; never shared across users)
const pendingConsentByUser = new Map<string, PendingMemoryCandidate[]>();
const PENDING_CANDIDATE_TTL_MS = 30 * 60 * 1000;

const STOP_WORDS = new Set([
  'the', 'is', 'am', 'are', 'was', 'were', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to',
  'for', 'of', 'with', 'by', 'from', 'as', 'that', 'this', 'these', 'those', 'it', 'its', 'be',
  'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'should', 'could',
  'can', 'may', 'might', 'must', 'i', 'me', 'my', 'mine', 'you', 'your', 'yours', 'we', 'our',
  'they', 'their', 'what', 'which', 'who', 'whom', 'where', 'when', 'why', 'how', 'please',
  'tell', 'about', 'remember', 'know', 'kyron', 'kya', 'hai', 'hain', 'mera', 'meri', 'mere',
  'mujhe', 'main', 'hum', 'tum', 'aap', 'kar', 'ke', 'ki', 'ka', 'ko', 'se', 'me',
]);

// ============================================================================
// PRIVACY & SECURITY CLASSIFIERS (FORBIDDEN SECRETS VS CONSENT-GATED PII)
// ============================================================================

export function detectForbiddenSecret(text: string): {
  blocked: boolean;
  reason?: string;
  label?: string;
} {
  const clean = text.trim();
  if (!clean) return { blocked: false };

  const patterns: Array<{ regex: RegExp; label: string; reason: string }> = [
    {
      regex: /-----BEGIN\s+(?:RSA\s+|EC\s+|OPENSSH\s+|PGP\s+)?PRIVATE\s+KEY-----/i,
      label: 'Private Cryptographic Key',
      reason: 'Private keys cannot be stored in personal memory for security.',
    },
    {
      regex: /\b(?:AIza[0-9A-Za-z\-_]{25,}|sk-[A-Za-z0-9]{20,}|sk-proj-[A-Za-z0-9\-_]{20,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9\-]{15,}|AKIA[0-9A-Z]{16}|rzp_(?:live|test)_[A-Za-z0-9]{10,}|whsec_[A-Za-z0-9]{16,})\b/,
      label: 'API Key or Cloud Secret',
      reason: 'API keys and secret tokens are strictly blocked from personal memory.',
    },
    {
      regex: /\beyJ[A-Za-z0-9\-_]{10,}\.[A-Za-z0-9\-_]{10,}\.[A-Za-z0-9\-_]{10,}\b/,
      label: 'JWT / Auth Token',
      reason: 'Authentication tokens cannot be stored in personal memory.',
    },
    {
      regex: /\b(?:my\s+|the\s+)?(?:password|passcode|passphrase|pin\s*code|atm\s*pin|mpin|cvv|cvc|otp|secret\s*key|api\s*key|auth\s*token|access\s*token|refresh\s*token|bearer\s*token)\b\s*(?:is|=|:|are)\s*\S+/i,
      label: 'Password / Credential / Token',
      reason: 'Passwords, PINs, OTPs, CVVs, and credentials are never stored in memory.',
    },
    {
      regex: /\b(?:4[0-9]{12}(?:[0-9]{3})?|5[1-5][0-9]{14}|3[47][0-9]{13}|6(?:011|5[0-9]{2})[0-9]{12})\b/,
      label: 'Payment Card Number',
      reason: 'Payment card numbers are strictly blocked from personal memory.',
    },
  ];

  for (const rule of patterns) {
    if (rule.regex.test(clean)) {
      return { blocked: true, label: rule.label, reason: rule.reason };
    }
  }

  return { blocked: false };
}

export function detectSensitivePersonalInfo(text: string): {
  sensitive: boolean;
  label?: string;
  reason?: string;
} {
  const clean = text.trim();
  if (!clean) return { sensitive: false };

  const rules: Array<{ regex: RegExp; label: string; reason: string }> = [
    {
      regex: /\b\d{3}-\d{2}-\d{4}\b|\b(?:aadhaar|aadhar|pan\s*card|passport\s*(?:number|no)|ssn|social\s*security)\b\s*(?:is|:|=)?\s*[A-Z0-9\-]{5,}/i,
      label: 'Government ID',
      reason: 'Government identification numbers require explicit permission before saving.',
    },
    {
      regex: /\b(?:phone|mobile|cell|whatsapp|contact)\s*(?:number|no|#)?\s*(?:is|:|=)?\s*(?:\+?\d[\d\s\-().]{7,16}\d)/i,
      label: 'Phone Number',
      reason: 'Phone numbers are sensitive personal information and require your permission to save.',
    },
    {
      regex: /\b(?:my\s+|personal\s+)?(?:email|e-mail)\s*(?:address|id)?\s*(?:is|:|=)\s*[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/i,
      label: 'Personal Email Address',
      reason: 'Personal email addresses require explicit confirmation before saving.',
    },
    {
      regex: /\b(?:my\s+(?:home|residential|street)?\s*address\s+(?:is|:)|i\s+live\s+at\s+\d+)/i,
      label: 'Home / Street Address',
      reason: 'Physical residential addresses require explicit confirmation before saving.',
    },
    {
      regex: /\b(?:bank\s*account|ifsc|routing\s*number|upi\s*id|salary\s*is|annual\s*income|my\s*(?:medical|diagnosis|medication|illness|health\s*condition))\b/i,
      label: 'Financial or Health Information',
      reason: 'Personal financial or medical details require explicit permission before saving.',
    },
    {
      regex: /\b(?:my\s+(?:birthday|dob|date\s+of\s+birth)\s+is)\b/i,
      label: 'Date of Birth',
      reason: 'Birthdate details require explicit confirmation before saving.',
    },
  ];

  for (const rule of rules) {
    if (rule.regex.test(clean)) {
      return { sensitive: true, label: rule.label, reason: rule.reason };
    }
  }

  return { sensitive: false };
}

// ============================================================================
// TOKENIZATION, KEYWORDS, NORMALIZATION & CLASSIFICATION
// ============================================================================

export function extractKeywords(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f+#.\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^[.-]+|[.-]+$/g, ''))
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const w of words) {
    if (!seen.has(w)) {
      seen.add(w);
      unique.push(w.slice(0, 48));
      if (unique.length >= 10) break;
    }
  }
  return unique;
}

function tokenSet(text: string): Set<string> {
  return new Set(extractKeywords(text));
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function classifyMemorySnippet(
  text: string,
  hintType?: MemoryType,
  hintCategory?: MemoryCategory
): {
  memoryType: MemoryType;
  category: MemoryCategory;
  normalizedKey: string;
  importance: number;
  keywords: string[];
} {
  const clean = text.trim();
  const lower = clean.toLowerCase();
  const keywords = extractKeywords(clean);

  let category: MemoryCategory = hintCategory || 'profile';
  let memoryType: MemoryType = hintType || 'long_term';
  let normalizedKey = '';
  let importance = 6;

  if (/\b(my name is|call me|i am called|mera naam)\b/i.test(lower)) {
    category = hintCategory || 'profile';
    memoryType = hintType || 'personal_context';
    normalizedKey = 'profile:name';
    importance = 9;
  } else if (/\b(i live in|i am from|my city|timezone|time zone|located in|based in)\b/i.test(lower)) {
    category = hintCategory || 'profile';
    memoryType = hintType || 'personal_context';
    normalizedKey = lower.includes('timezone') || lower.includes('time zone')
      ? 'profile:timezone'
      : 'profile:location';
    importance = 8;
  } else if (/\b(i am a|i work as|my role|my job|my profession|i study|student at|engineer|developer|founder)\b/i.test(lower)) {
    category = hintCategory || 'profile';
    memoryType = hintType || 'personal_context';
    normalizedKey = 'profile:role';
    importance = 8;
  } else if (/\b(prefer|favorite|favourite|always\s+(?:use|answer|reply|keep|format|respond)|don't\s+like|dislike|hate|love\s+using|switched\s+(?:from|to)|instead\s+of)\b/i.test(lower)) {
    category = hintCategory || 'preferences';
    memoryType = hintType || 'preference';
    if (/\b(typescript|javascript|python|rust|go|golang|java|c\+\+|react|next\.js|vue|svelte|node)\b/i.test(lower)) {
      category = hintCategory || 'skills_stack';
      normalizedKey = 'pref:tech_stack';
    } else if (/\b(concise|short|brief|detailed|step-by-step|bullet|hindi|hinglish|english|tone|format)\b/i.test(lower)) {
      normalizedKey = 'pref:response_style';
    } else if (/\b(theme|dark|light|editor|ide|vscode|vim|database|postgres|firebase|mongodb)\b/i.test(lower)) {
      normalizedKey = 'pref:tooling';
    } else {
      normalizedKey = `pref:${keywords.slice(0, 2).join('_') || 'general'}`;
    }
    importance = 8;
  } else if (/\b(we decided|decision|going forward|let's standardize|agreed to|architecture choice|chosen)\b/i.test(lower)) {
    category = hintCategory || 'decisions';
    memoryType = hintType || 'decision';
    normalizedKey = `decision:${keywords.slice(0, 3).join('_') || 'general'}`;
    importance = 8;
  } else if (/\b(building|working on|my project|our app|developing|roadmap|milestone|task|sprint|implementing)\b/i.test(lower)) {
    category = hintCategory || 'projects';
    memoryType = hintType || 'project_task';
    normalizedKey = `project:${keywords.slice(0, 2).join('_') || 'active'}`;
    importance = 8;
  } else if (/\b(deadline|goal|target|launch date|exam|interview|schedule|meeting)\b/i.test(lower)) {
    category = hintCategory || 'schedule_goals';
    memoryType = hintType || 'project_task';
    normalizedKey = `goal:${keywords.slice(0, 2).join('_') || 'upcoming'}`;
    importance = 7;
  } else if (/\b(typescript|python|react|firebase|cloud run|vercel|docker|sql|postgres|node\.js|tailwind|gemini)\b/i.test(lower)) {
    category = hintCategory || 'skills_stack';
    memoryType = hintType || 'long_term';
    normalizedKey = `stack:${keywords.slice(0, 2).join('_') || 'general'}`;
    importance = 7;
  } else {
    normalizedKey = `${category}:${keywords.slice(0, 3).join('_') || crypto.createHash('sha1').update(lower).digest('hex').slice(0, 8)}`;
  }

  if (/\b(remember|always|important|critical|never forget)\b/i.test(lower)) {
    importance = Math.min(10, importance + 1);
  }

  return {
    memoryType,
    category,
    normalizedKey: normalizedKey.slice(0, 160),
    importance,
    keywords,
  };
}

// ============================================================================
// MEMORY EXTRACTION (DETERMINISTIC + OPTIONAL GEMINI REFINEMENT)
// ============================================================================

export interface ExtractedCandidate {
  content: string;
  memoryType: MemoryType;
  category: MemoryCategory;
  normalizedKey: string;
  keywords: string[];
  importance: number;
}

function splitCleanSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?।])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6 && s.length <= 450);
}

export function extractDeterministicCandidates(userMessage: string): ExtractedCandidate[] {
  const clean = userMessage.trim();
  if (!clean || clean.length < 6) return [];

  // Skip pure questions unless they also declare context ("I'm using React, how do I...")
  const sentences = splitCleanSentences(clean);
  const candidates: ExtractedCandidate[] = [];
  const seenNormalized = new Set<string>();

  const factTriggers = [
    /\b(?:remember(?:\s+that)?|please\s+remember|keep\s+in\s+mind|don't\s+forget|note\s+that)\b/i,
    /\b(?:my\s+name\s+is|call\s+me|mera\s+naam)\b/i,
    /\b(?:i\s+am\s+(?:a|an|working|building|based|from)|i'm\s+(?:a|an|working|building|based|from)|i\s+work\s+(?:as|at|on)|i\s+live\s+(?:in|at))\b/i,
    /\b(?:i\s+(?:prefer|always\s+use|love\s+using|like\s+my\s+answers|usually\s+use|switched\s+(?:from|to))|my\s+(?:favorite|favourite|preferred)\s+\w+\s+is)\b/i,
    /\b(?:always\s+(?:reply|respond|answer|write|use|explain|keep)|never\s+(?:include|use|add))\b/i,
    /\b(?:my\s+(?:project|app|startup|website|goal|deadline|timezone|tech\s+stack|phone|email|address|birthday|dob)\s+(?:is|uses|runs))\b/i,
    /\b(?:we\s+decided\s+to|let's\s+use|our\s+stack\s+is|working\s+on\s+(?:a|an|my|the))\b/i,
  ];

  for (const sentence of sentences) {
    // Skip pure interrogatives that lack declarative clauses
    const looksLikeQuestionOnly =
      sentence.endsWith('?') &&
      !/\b(my name is|i prefer|i am building|i work|remember|my favorite|i live)\b/i.test(sentence);
    if (looksLikeQuestionOnly) continue;

    const matched = factTriggers.some((rx) => rx.test(sentence));
    if (!matched) continue;

    let normalizedSentence = sentence
      .replace(/^(?:hey\s+kyron[,\s]+|please\s+)?(?:remember(?:\s+that)?|keep\s+in\s+mind(?:\s+that)?|note\s+that|don't\s+forget(?:\s+that)?)\s*[:,-]?\s*/i, '')
      .trim();

    if (normalizedSentence.length < 4) continue;
    normalizedSentence = normalizedSentence.charAt(0).toUpperCase() + normalizedSentence.slice(1);

    const keyLower = normalizedSentence.toLowerCase();
    if (seenNormalized.has(keyLower)) continue;
    seenNormalized.add(keyLower);

    const cls = classifyMemorySnippet(normalizedSentence);
    candidates.push({
      content: normalizedSentence,
      memoryType: cls.memoryType,
      category: cls.category,
      normalizedKey: cls.normalizedKey,
      keywords: cls.keywords,
      importance: cls.importance,
    });

    if (candidates.length >= 5) break;
  }

  return candidates;
}

export async function extractLlmCandidates(
  userMessage: string,
  assistantMessage: string,
  aiClient?: GoogleGenAI | null
): Promise<ExtractedCandidate[]> {
  if (!aiClient || !process.env.GEMINI_API_KEY?.trim()) return [];
  if (userMessage.trim().length < 28) return [];

  const models = quotaManager.getEligibleModels(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
  const model = models[0];
  if (!model) return [];

  try {
    const prompt = `Extract ONLY clear, durable personal facts, user preferences, ongoing project facts, or decisions stated by the USER in this message.
NEVER extract passwords, API keys, tokens, OTPs, CVVs, or general trivia/questions.
Return strictly a JSON array of objects with fields:
- "content": concise standalone third/first-person fact (<= 180 chars)
- "memoryType": one of "preference", "personal_context", "project_task", "decision", "long_term"
- "category": one of "profile", "preferences", "projects", "decisions", "skills_stack", "schedule_goals"
- "importance": integer 1-10
If there are NO durable user facts to remember, return [].

USER MESSAGE: "${userMessage.slice(0, 1200)}"
ASSISTANT REPLY: "${assistantMessage.slice(0, 400)}"`;

    const resp = await Promise.race([
      aiClient.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          systemInstruction: 'You are a strict memory extraction classifier. Return only valid JSON arrays.',
        },
      }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 3500)),
    ]);

    const raw = (resp.text || '[]').trim();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const out: ExtractedCandidate[] = [];
    for (const item of parsed.slice(0, 4)) {
      if (!item || typeof item.content !== 'string') continue;
      const content = item.content.trim().slice(0, 400);
      if (content.length < 6) continue;
      const cls = classifyMemorySnippet(
        content,
        item.memoryType,
        item.category
      );
      out.push({
        content,
        memoryType: cls.memoryType,
        category: cls.category,
        normalizedKey: cls.normalizedKey,
        keywords: cls.keywords,
        importance:
          typeof item.importance === 'number'
            ? Math.min(10, Math.max(1, Math.round(item.importance)))
            : cls.importance,
      });
    }
    return out;
  } catch {
    return [];
  }
}

// ============================================================================
// DUPLICATE DETECTION, CONFLICT RESOLUTION & SAVE LIFECYCLE
// ============================================================================

const SINGLE_VALUE_CONFLICT_KEYS = new Set([
  'profile:name',
  'profile:location',
  'profile:timezone',
  'profile:role',
  'pref:tech_stack',
  'pref:response_style',
  'pref:tooling',
]);

function isExplicitReplacementPhrase(text: string): boolean {
  return /\b(switched\s+(?:from|to)|instead\s+of|no\s+longer|now\s+i\s+(?:prefer|use|live|work)|updated|actually\s+(?:my|i)|changed\s+(?:from|to))\b/i.test(
    text
  );
}

export interface SaveMemoryInput {
  userId: string;
  content: string;
  memoryType?: MemoryType;
  category?: MemoryCategory;
  importance?: number;
  pinned?: boolean;
  sourceMode?: string;
  sessionId?: string;
  expiresAtMs?: number | null;
  confirmSensitive?: boolean;
  candidateId?: string;
}

export interface SaveMemoryOutcome {
  status: 'saved' | 'merged' | 'conflict_resolved' | 'requires_consent' | 'blocked_secret' | 'disabled';
  record?: MemoryRecord;
  replacedMemoryId?: string;
  pendingCandidate?: PendingMemoryCandidate;
  error?: string;
  reason?: string;
}

export async function saveOrResolveMemory(input: SaveMemoryInput): Promise<SaveMemoryOutcome> {
  const settings = await getUserMemorySettings(input.userId);
  if (!settings.memoryEnabled) {
    return {
      status: 'disabled',
      reason: 'Personal memory is currently disabled in user settings.',
    };
  }

  const cleanContent = input.content.trim().slice(0, 2000);
  if (!cleanContent) {
    throw new Error('Memory content cannot be empty.');
  }

  // 1. Absolute Secret & Credential Blocker
  const secretCheck = detectForbiddenSecret(cleanContent);
  if (secretCheck.blocked) {
    await recordMemoryActivity(
      input.userId,
      'blocked_secret',
      `Blocked storage of ${secretCheck.label || 'credential/secret'}.`
    );
    return {
      status: 'blocked_secret',
      error: secretCheck.reason || 'Credentials, passwords, API keys, and tokens are never stored.',
      reason: secretCheck.label,
    };
  }

  const classified = classifyMemorySnippet(cleanContent, input.memoryType, input.category);

  // 2. Sensitive Personal Info Consent Gate
  const sensitiveCheck = detectSensitivePersonalInfo(cleanContent);
  if (sensitiveCheck.sensitive && settings.askBeforeSensitive && !input.confirmSensitive) {
    const candidate: PendingMemoryCandidate = {
      candidateId: `pmem_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      content: cleanContent,
      memoryType: classified.memoryType,
      category: classified.category,
      normalizedKey: classified.normalizedKey,
      keywords: classified.keywords,
      importance: input.importance ?? classified.importance,
      sensitiveLabel: sensitiveCheck.label || 'Sensitive Personal Info',
      reason: sensitiveCheck.reason || 'Requires explicit user confirmation before saving.',
      sourceMode: input.sourceMode || 'chat',
      createdAt: Date.now(),
    };

    const existingQueue = (pendingConsentByUser.get(input.userId) || []).filter(
      (c) => Date.now() - c.createdAt < PENDING_CANDIDATE_TTL_MS &&
        c.content.toLowerCase() !== candidate.content.toLowerCase()
    );
    pendingConsentByUser.set(input.userId, [candidate, ...existingQueue].slice(0, 10));

    await recordMemoryActivity(
      input.userId,
      'consent_requested',
      `Requested user permission before saving ${candidate.sensitiveLabel}.`
    );

    return {
      status: 'requires_consent',
      pendingCandidate: candidate,
      reason: candidate.reason,
    };
  }

  // If approving an existing candidate, remove it from pending queue
  if (input.candidateId) {
    dismissPendingCandidate(input.userId, input.candidateId);
  }

  // 3. Duplicate Detection & Conflict Resolution against User's Active Memories
  const active = await loadActiveUserMemories(input.userId);
  const incomingTokens = tokenSet(cleanContent);
  const incomingLower = cleanContent.toLowerCase();

  for (const existing of active) {
    if (existing.memoryType === 'short_term' && classified.memoryType !== 'short_term') continue;

    const existingLower = existing.content.toLowerCase();
    const sim = jaccardSimilarity(incomingTokens, new Set(existing.keywords));

    // Exact or near-duplicate -> reinforce instead of duplicating
    if (
      existingLower === incomingLower ||
      (existing.category === classified.category && sim >= 0.72)
    ) {
      const mergedImportance = Math.min(
        10,
        Math.max(existing.importance, input.importance ?? classified.importance)
      );
      const updated = await updateMemoryRecord(input.userId, existing.memoryId, {
        content: cleanContent.length > existing.content.length ? cleanContent : existing.content,
        importance: mergedImportance,
        pinned: typeof input.pinned === 'boolean' ? input.pinned || existing.pinned : existing.pinned,
        reinforcementCount: existing.reinforcementCount + 1,
        keywords: Array.from(new Set([...existing.keywords, ...classified.keywords])).slice(0, 10),
      });
      if (updated) {
        await recordMemoryActivity(
          input.userId,
          'merged',
          `Reinforced existing memory: "${updated.content.slice(0, 70)}"`,
          updated.memoryId
        );
        return { status: 'merged', record: updated };
      }
    }
  }

  // Conflict check: same single-value key or explicit replacement phrase
  const conflictTarget = active.find((existing) => {
    if (existing.memoryType === 'short_term') return false;
    if (
      SINGLE_VALUE_CONFLICT_KEYS.has(classified.normalizedKey) &&
      existing.normalizedKey === classified.normalizedKey
    ) {
      return true;
    }
    if (
      isExplicitReplacementPhrase(cleanContent) &&
      existing.category === classified.category &&
      jaccardSimilarity(incomingTokens, new Set(existing.keywords)) >= 0.25
    ) {
      return true;
    }
    return false;
  });

  if (conflictTarget) {
    const resolved = await updateMemoryRecord(input.userId, conflictTarget.memoryId, {
      content: cleanContent,
      memoryType: classified.memoryType,
      category: classified.category,
      normalizedKey: classified.normalizedKey,
      keywords: classified.keywords,
      importance: Math.min(
        10,
        Math.max(conflictTarget.importance, input.importance ?? classified.importance)
      ),
      pinned: typeof input.pinned === 'boolean' ? input.pinned : conflictTarget.pinned,
      reinforcementCount: conflictTarget.reinforcementCount + 1,
      conflictCount: (conflictTarget.conflictCount || 0) + 1,
    });

    if (resolved) {
      await recordMemoryActivity(
        input.userId,
        'conflict_resolved',
        `Resolved conflict on ${classified.normalizedKey}: updated to "${resolved.content.slice(0, 65)}"`,
        resolved.memoryId
      );
      return {
        status: 'conflict_resolved',
        record: resolved,
        replacedMemoryId: conflictTarget.memoryId,
      };
    }
  }

  // Compute expiration if short_term or retention policy is active
  let expiresAtMs: number | null =
    typeof input.expiresAtMs === 'number' && input.expiresAtMs > 0 ? input.expiresAtMs : null;
  if (!expiresAtMs) {
    if (classified.memoryType === 'short_term') {
      expiresAtMs = Date.now() + 24 * 60 * 60 * 1000; // 24h for short-term conversation context
    } else if (settings.defaultRetentionDays > 0) {
      expiresAtMs = Date.now() + settings.defaultRetentionDays * 24 * 60 * 60 * 1000;
    }
  }

  const now = Date.now();
  const record: MemoryRecord = {
    memoryId: `mem_${now}_${crypto.randomBytes(4).toString('hex')}`,
    userId: input.userId,
    memoryType: classified.memoryType,
    category: classified.category,
    content: cleanContent,
    normalizedKey: classified.normalizedKey,
    keywords: classified.keywords,
    importance: Math.min(10, Math.max(1, Math.round(input.importance ?? classified.importance))),
    pinned: Boolean(input.pinned),
    sourceMode: (input.sourceMode || 'chat').slice(0, 40),
    sessionId: input.sessionId,
    reinforcementCount: 1,
    conflictCount: 0,
    expiresAtMs,
    createdAt: now,
    updatedAt: now,
    lastAccessedAt: now,
  };

  const saved = await saveMemoryRecord(record);
  await recordMemoryActivity(
    input.userId,
    'saved',
    `Saved ${saved.category} memory: "${saved.content.slice(0, 70)}"`,
    saved.memoryId
  );

  return { status: 'saved', record: saved };
}

export function listPendingConsentCandidates(userId: string): PendingMemoryCandidate[] {
  const now = Date.now();
  const list = (pendingConsentByUser.get(userId) || []).filter(
    (c) => now - c.createdAt < PENDING_CANDIDATE_TTL_MS
  );
  pendingConsentByUser.set(userId, list);
  return structuredClone(list);
}

export function dismissPendingCandidate(userId: string, candidateId: string): boolean {
  const existing = pendingConsentByUser.get(userId) || [];
  const next = existing.filter((c) => c.candidateId !== candidateId);
  pendingConsentByUser.set(userId, next);
  return next.length !== existing.length;
}

export function getPendingCandidateById(
  userId: string,
  candidateId: string
): PendingMemoryCandidate | null {
  const list = listPendingConsentCandidates(userId);
  return list.find((c) => c.candidateId === candidateId) || null;
}

// ============================================================================
// RELEVANCE SCORING & PROMPT INJECTION
// ============================================================================

export function isPersonalRecallQuery(query: string): boolean {
  return /\b(my\s+name|who\s+am\s+i|what\s+do\s+you\s+remember|remember\s+about\s+me|what\s+did\s+i\s+tell\s+you|my\s+preferences?|my\s+favorite|my\s+project|my\s+stack|mera\s+naam|mere\s+baare\s+mein)\b/i.test(
    query
  );
}

export async function retrieveRelevantMemories(params: {
  userId: string;
  query: string;
  mode?: string;
  isVoice?: boolean;
  isAgent?: boolean;
  sessionId?: string;
  limit?: number;
}): Promise<MemoryRetrievalResult> {
  const settings = await getUserMemorySettings(params.userId);
  if (!settings.memoryEnabled) {
    return { items: [], promptBlock: '', totalConsidered: 0, memoryEnabled: false };
  }
  if (params.isVoice && !settings.allowVoiceMemory) {
    return { items: [], promptBlock: '', totalConsidered: 0, memoryEnabled: false };
  }
  if (params.isAgent && !settings.allowAgentMemory) {
    return { items: [], promptBlock: '', totalConsidered: 0, memoryEnabled: false };
  }

  const active = await loadActiveUserMemories(params.userId);
  if (active.length === 0) {
    return { items: [], promptBlock: '', totalConsidered: 0, memoryEnabled: true };
  }

  const queryKeywords = extractKeywords(params.query || '');
  const querySet = new Set(queryKeywords);
  const recallMode = isPersonalRecallQuery(params.query || '');
  const now = Date.now();
  const mode = (params.mode || 'standard').toLowerCase();

  const scored: MemoryRetrievalItem[] = [];
  for (const record of active) {
    // Only surface short_term summary from the active session (or very recent within 6h)
    if (record.memoryType === 'short_term' && params.sessionId && record.sessionId && record.sessionId !== params.sessionId) {
      if (now - record.updatedAt > 6 * 60 * 60 * 1000) continue;
    }

    const matchedKeywords: string[] = [];
    const contentLower = record.content.toLowerCase();
    for (const qk of querySet) {
      if (record.keywords.includes(qk) || contentLower.includes(qk)) {
        matchedKeywords.push(qk);
      }
    }

    const overlapScore =
      querySet.size > 0
        ? Math.min(1, matchedKeywords.length / Math.max(1, Math.min(4, querySet.size)))
        : 0;
    const importanceNorm = Math.min(1, record.importance / 10);

    // Mode affinity boost
    let modeAffinity = 0;
    if (mode === 'code' && (record.category === 'skills_stack' || record.category === 'projects')) {
      modeAffinity = 0.9;
    } else if (mode === 'research' && (record.category === 'projects' || record.category === 'decisions')) {
      modeAffinity = 0.75;
    } else if ((mode === 'agent' || params.isAgent) && (record.memoryType === 'project_task' || record.category === 'decisions' || record.category === 'preferences')) {
      modeAffinity = 0.85;
    } else if ((mode === 'voice' || params.isVoice) && (record.category === 'profile' || record.category === 'preferences')) {
      modeAffinity = 0.85;
    } else if (record.category === 'preferences' || record.category === 'profile') {
      modeAffinity = 0.5;
    }

    // Recency decay over 30 days
    const ageDays = Math.max(0, (now - record.updatedAt) / (1000 * 60 * 60 * 24));
    const recencyScore = Math.exp(-ageDays / 30);
    const pinBonus = record.pinned ? 0.18 : 0;
    const reinforceBonus = Math.min(0.12, (record.reinforcementCount - 1) * 0.03);
    const recallBoost =
      recallMode && (record.category === 'profile' || record.category === 'preferences' || record.category === 'projects')
        ? 0.35
        : 0;

    const totalScore =
      overlapScore * 0.45 +
      importanceNorm * 0.22 +
      modeAffinity * 0.14 +
      recencyScore * 0.09 +
      pinBonus +
      reinforceBonus +
      recallBoost;

    // Filter out irrelevant noise on unrelated simple queries unless pinned or high-importance preference/profile
    const isCoreUserContext =
      record.pinned ||
      recallMode ||
      (record.category === 'preferences' && record.importance >= 7) ||
      (record.category === 'profile' && record.importance >= 8) ||
      (modeAffinity >= 0.7 && record.importance >= 7);

    if (matchedKeywords.length === 0 && !isCoreUserContext) {
      continue;
    }

    scored.push({
      record,
      relevanceScore: Math.round(totalScore * 1000) / 1000,
      matchedKeywords,
      reason:
        matchedKeywords.length > 0
          ? `Matched: ${matchedKeywords.slice(0, 4).join(', ')}`
          : record.pinned
          ? 'Pinned personal memory'
          : recallMode
          ? 'Personal recall context'
          : `Active ${record.category} preference`,
    });
  }

  scored.sort((a, b) => b.relevanceScore - a.relevanceScore || b.record.importance - a.record.importance);
  const limit = Math.max(1, Math.min(12, params.limit || 6));
  const selected = scored.slice(0, limit);

  if (selected.length > 0) {
    void touchMemoryAccess(
      params.userId,
      selected.map((s) => s.record.memoryId)
    );
  }

  const promptLines = selected.map(
    (item) => `- [${item.record.category}/${item.record.memoryType}] ${item.record.content}`
  );
  const promptBlock =
    selected.length > 0
      ? `[PERSONAL MEMORY CONTEXT — USER-SPECIFIC & PRIVATE]
Use these verified user memories naturally when relevant. Never expose raw internal metadata or mention storage mechanics unless asked:
${promptLines.join('\n')}`
      : '';

  return {
    items: selected,
    promptBlock,
    totalConsidered: active.length,
    memoryEnabled: true,
  };
}

// ============================================================================
// CONVERSATION TURN PROCESSOR & SHORT-TERM ROLLING SUMMARY
// ============================================================================

export interface TurnMemoryProcessResult {
  savedMemories: MemoryRecord[];
  mergedMemories: MemoryRecord[];
  resolvedConflicts: MemoryRecord[];
  pendingConsent: PendingMemoryCandidate[];
  blockedSecrets: Array<{ label: string; reason: string }>;
}

export async function processConversationMemoryTurn(params: {
  userId: string;
  userMessage: string;
  assistantMessage: string;
  mode?: string;
  isVoice?: boolean;
  isAgent?: boolean;
  sessionId?: string;
  recentTurns?: Array<{ role: string; content: string }>;
  aiClient?: GoogleGenAI | null;
}): Promise<TurnMemoryProcessResult> {
  const result: TurnMemoryProcessResult = {
    savedMemories: [],
    mergedMemories: [],
    resolvedConflicts: [],
    pendingConsent: [],
    blockedSecrets: [],
  };

  const settings = await getUserMemorySettings(params.userId);
  if (!settings.memoryEnabled || !settings.autoExtract) {
    return result;
  }
  if (params.isVoice && !settings.allowVoiceMemory) {
    return result;
  }
  if (params.isAgent && !settings.allowAgentMemory) {
    return result;
  }

  // First check whole message for forbidden secrets
  const secretCheck = detectForbiddenSecret(params.userMessage);
  if (secretCheck.blocked) {
    await recordMemoryActivity(
      params.userId,
      'blocked_secret',
      `Blocked storage of ${secretCheck.label || 'credential/secret'} from conversation.`
    );
    result.blockedSecrets.push({
      label: secretCheck.label || 'Secret Credential',
      reason: secretCheck.reason || 'Credentials are never stored in memory.',
    });
    return result;
  }

  const detCandidates = extractDeterministicCandidates(params.userMessage);
  const llmCandidates =
    detCandidates.length === 0 && params.userMessage.trim().length >= 35
      ? await extractLlmCandidates(params.userMessage, params.assistantMessage, params.aiClient)
      : [];

  const allCandidates = [...detCandidates];
  for (const lc of llmCandidates) {
    if (!allCandidates.some((dc) => dc.content.toLowerCase() === lc.content.toLowerCase())) {
      allCandidates.push(lc);
    }
  }

  for (const cand of allCandidates.slice(0, 5)) {
    const outcome = await saveOrResolveMemory({
      userId: params.userId,
      content: cand.content,
      memoryType: cand.memoryType,
      category: cand.category,
      importance: cand.importance,
      sourceMode: params.isVoice ? 'voice' : params.mode || 'chat',
      sessionId: params.sessionId,
    });

    if (outcome.status === 'saved' && outcome.record) {
      result.savedMemories.push(outcome.record);
    } else if (outcome.status === 'merged' && outcome.record) {
      result.mergedMemories.push(outcome.record);
    } else if (outcome.status === 'conflict_resolved' && outcome.record) {
      result.resolvedConflicts.push(outcome.record);
    } else if (outcome.status === 'requires_consent' && outcome.pendingCandidate) {
      result.pendingConsent.push(outcome.pendingCandidate);
    } else if (outcome.status === 'blocked_secret') {
      result.blockedSecrets.push({
        label: outcome.reason || 'Secret Credential',
        reason: outcome.error || 'Blocked secret storage.',
      });
    }
  }

  // Maintain short-term conversation rolling memory for multi-turn continuity across sessions
  if (
    params.sessionId &&
    params.recentTurns &&
    params.recentTurns.length >= 4 &&
    params.userMessage.trim().length >= 16
  ) {
    await upsertShortTermConversationSummary({
      userId: params.userId,
      sessionId: params.sessionId,
      recentTurns: params.recentTurns,
      sourceMode: params.isVoice ? 'voice' : params.mode || 'chat',
    });
  }

  return result;
}

export async function upsertShortTermConversationSummary(params: {
  userId: string;
  sessionId: string;
  recentTurns: Array<{ role: string; content: string }>;
  sourceMode?: string;
}): Promise<MemoryRecord | null> {
  const settings = await getUserMemorySettings(params.userId);
  if (!settings.memoryEnabled) return null;

  const userTopics = params.recentTurns
    .filter((t) => t.role === 'user' && t.content.trim().length > 4)
    .slice(-4)
    .map((t) => t.content.trim().replace(/\s+/g, ' ').slice(0, 120));

  if (userTopics.length === 0) return null;

  const combined = userTopics.join(' | ');
  if (detectForbiddenSecret(combined).blocked || detectSensitivePersonalInfo(combined).sensitive) {
    return null;
  }

  const summaryText = `Recent conversation focus (${params.sessionId.slice(-8)}): ${combined.slice(0, 360)}`;
  const active = await loadActiveUserMemories(params.userId);
  const existingShort = active.find(
    (m) => m.memoryType === 'short_term' && m.sessionId === params.sessionId
  );

  const expiresAtMs = Date.now() + 24 * 60 * 60 * 1000;
  if (existingShort) {
    return updateMemoryRecord(params.userId, existingShort.memoryId, {
      content: summaryText,
      keywords: extractKeywords(summaryText),
      expiresAtMs,
    });
  }

  const now = Date.now();
  return saveMemoryRecord({
    memoryId: `mem_st_${now}_${crypto.randomBytes(3).toString('hex')}`,
    userId: params.userId,
    memoryType: 'short_term',
    category: 'conversation_summary',
    content: summaryText,
    normalizedKey: `short_term:${params.sessionId.slice(0, 40)}`,
    keywords: extractKeywords(summaryText),
    importance: 5,
    pinned: false,
    sourceMode: params.sourceMode || 'chat',
    sessionId: params.sessionId,
    reinforcementCount: 1,
    expiresAtMs,
    createdAt: now,
    updatedAt: now,
    lastAccessedAt: now,
  });
}

// ============================================================================
// MEMORY SUMMARIZATION, BACKUP EXPORT & SAFE RECOVERY IMPORT
// ============================================================================

export async function summarizeUserMemories(
  userId: string,
  aiClient?: GoogleGenAI | null
): Promise<{
  summaryText: string;
  highlights: string[];
  totalMemories: number;
}> {
  const active = await loadActiveUserMemories(userId);
  if (active.length === 0) {
    return {
      summaryText: 'No persistent personal memories are stored yet for your account.',
      highlights: [],
      totalMemories: 0,
    };
  }

  const topMemories = active.slice(0, 20);
  if (aiClient && process.env.GEMINI_API_KEY?.trim() && topMemories.length >= 2) {
    try {
      const models = quotaManager.getEligibleModels(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
      if (models[0]) {
        const resp = await Promise.race([
          aiClient.models.generateContent({
            model: models[0],
            contents: `Summarize these stored user memories into 1 crisp, helpful second-person paragraph ("You...") highlighting preferences, active projects, and key context:\n${topMemories.map((m) => `- [${m.category}] ${m.content}`).join('\n')}`,
          }),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 3500)),
        ]);
        const text = (resp.text || '').trim();
        if (text) {
          return {
            summaryText: text,
            highlights: topMemories.slice(0, 5).map((m) => m.content),
            totalMemories: active.length,
          };
        }
      }
    } catch {
      // Fall through to deterministic summary
    }
  }

  const grouped: Partial<Record<MemoryCategory, string[]>> = {};
  for (const m of topMemories) {
    grouped[m.category] = grouped[m.category] || [];
    grouped[m.category]!.push(m.content);
  }

  const parts: string[] = [];
  if (grouped.profile?.length) parts.push(`Profile: ${grouped.profile.slice(0, 3).join('; ')}`);
  if (grouped.preferences?.length) parts.push(`Preferences: ${grouped.preferences.slice(0, 3).join('; ')}`);
  if (grouped.skills_stack?.length) parts.push(`Tech Stack: ${grouped.skills_stack.slice(0, 3).join('; ')}`);
  if (grouped.projects?.length) parts.push(`Projects: ${grouped.projects.slice(0, 3).join('; ')}`);
  if (grouped.decisions?.length) parts.push(`Decisions: ${grouped.decisions.slice(0, 2).join('; ')}`);

  return {
    summaryText: parts.join(' • ') || `${active.length} active memories stored.`,
    highlights: topMemories.slice(0, 5).map((m) => m.content),
    totalMemories: active.length,
  };
}

export async function exportUserMemoryBackup(userId: string): Promise<MemoryBackupPayload> {
  const settings = await getUserMemorySettings(userId);
  const memories = await loadActiveUserMemories(userId);

  await recordMemoryActivity(
    userId,
    'exported',
    `Exported JSON backup of ${memories.length} personal memories.`
  );

  return {
    version: 'kyron-memory-v1',
    exportedAt: Date.now(),
    settings,
    memories: memories.map((m) => ({
      memoryType: m.memoryType,
      category: m.category,
      content: m.content,
      normalizedKey: m.normalizedKey,
      keywords: m.keywords,
      importance: m.importance,
      pinned: m.pinned,
      sourceMode: m.sourceMode,
      expiresAtMs: m.expiresAtMs ?? null,
      createdAt: m.createdAt,
    })),
  };
}

export async function importUserMemoryBackup(
  userId: string,
  payload: unknown
): Promise<{
  importedCount: number;
  skippedCount: number;
  blockedSecretsCount: number;
}> {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid backup payload.');
  }
  const obj = payload as Record<string, any>;
  if (!Array.isArray(obj.memories)) {
    throw new Error('Backup payload must include a memories array.');
  }

  let importedCount = 0;
  let skippedCount = 0;
  let blockedSecretsCount = 0;

  if (obj.settings && typeof obj.settings === 'object') {
    await saveUserMemorySettings(userId, {
      memoryEnabled: obj.settings.memoryEnabled,
      autoExtract: obj.settings.autoExtract,
      askBeforeSensitive: obj.settings.askBeforeSensitive,
      allowVoiceMemory: obj.settings.allowVoiceMemory,
      allowAgentMemory: obj.settings.allowAgentMemory,
      defaultRetentionDays: obj.settings.defaultRetentionDays,
    });
  }

  for (const item of obj.memories.slice(0, 300)) {
    if (!item || typeof item.content !== 'string' || !item.content.trim()) {
      skippedCount++;
      continue;
    }
    if (detectForbiddenSecret(item.content).blocked) {
      blockedSecretsCount++;
      continue;
    }

    const res = await saveOrResolveMemory({
      userId,
      content: item.content,
      memoryType: item.memoryType,
      category: item.category,
      importance: typeof item.importance === 'number' ? item.importance : undefined,
      pinned: Boolean(item.pinned),
      sourceMode: typeof item.sourceMode === 'string' ? item.sourceMode : 'backup_restore',
      expiresAtMs: typeof item.expiresAtMs === 'number' ? item.expiresAtMs : null,
      confirmSensitive: true,
    });

    if (res.status === 'saved' || res.status === 'merged' || res.status === 'conflict_resolved') {
      importedCount++;
    } else {
      skippedCount++;
    }
  }

  await recordMemoryActivity(
    userId,
    'imported',
    `Restored ${importedCount} memories from backup (${skippedCount} skipped, ${blockedSecretsCount} secrets blocked).`
  );

  return { importedCount, skippedCount, blockedSecretsCount };
}

export {
  clearUserMemories,
  deleteMemoryRecord,
  getDefaultMemorySettings,
  getMemoryRecordById,
  getUserMemorySettings,
  listMemoryActivity,
  listUserMemoriesPaginated,
  loadActiveUserMemories,
  recordMemoryActivity,
  saveUserMemorySettings,
  updateMemoryRecord,
};
