/**
 * KYRON.AI Server-Side Quota & Request Engine
 * - Centralized request concurrency & queue management
 * - In-memory LRU/TTL response caching to prevent duplicate API quota burns
 * - 429 RESOURCE_EXHAUSTED detection distinguishing daily quota vs. temporary rate limits
 * - Dynamic model failover without hammering exhausted models
 * - Usage analytics & telemetry
 */

export interface QuotaClassification {
  is429: boolean;
  isDailyQuota: boolean;
  isAuthError?: boolean;
  isModelNotFound?: boolean;
  retryDelayMs: number;
  friendlyMessage: string;
  userDiagnostic?: string;
  originalError: string;
}

export type TtsErrorCategory =
  | 'none'
  | 'daily_quota_exhausted'
  | 'rate_limit'
  | 'auth_error'
  | 'model_not_found'
  | 'provider_error'
  | 'all_providers_unavailable';

export interface TtsQuotaMetrics {
  totalRequests: number;
  successes: number;
  cacheHits: number;
  failures: number;
  quota429Errors: number;
  dailyQuotaExhaustedErrors: number;
  fallbackActivations: number;
  lastModelUsed: string | null;
  lastProviderUsed: string | null;
  lastErrorCategory: TtsErrorCategory;
  lastErrorMessage: string | null;
  lastUpstreamError: string | null;
  lastUpstreamStatus: number | null;
  lastErrorAt: number | null;
  modelCooldowns: Record<string, { isDailyExhausted: boolean; retryUntilIso: string }>;
}

export interface ServerApiMetrics {
  totalRequests: number;
  todayRequests: number;
  failedRequests: number;
  errorRatePct: number;
  avgLatencyMs: number;
  lastModelUsed: string | null;
  rateLimit429Errors: number;
  dailyQuotaExhaustedErrors: number;
  cacheHits: number;
  modelUsage: Record<string, number>;
  last429Timestamp: number | null;
  lastResetTimestamp: number;
  estimatedTokens: number;
  dailyQuotaLimit: number;
  activeProvider: string;
  tts?: TtsQuotaMetrics;
}

export function sanitizeErrorForMonitoring(raw: unknown): string {
  const msg = raw instanceof Error ? raw.message : String(raw || '');
  return msg
    .replace(/AIza[0-9A-Za-z_-]{16,}/g, '[REDACTED_KEY]')
    .replace(/\bsk-[0-9A-Za-z_-]{12,}/g, '[REDACTED_KEY]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]')
    .replace(/([?&](?:key|api_key|token)=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/("?(?:api[_-]?key|x-goog-api-key|xi-api-key|authorization)"?\s*[:=]\s*"?)[^"\s,}]+/gi, '$1[REDACTED]');
}

export function computeExponentialBackoffMs(attemptIndex: number, retryDelayHintMs = 0): number {
  const base = Math.min(4000, 450 * Math.pow(2, Math.max(0, attemptIndex)));
  const hinted = retryDelayHintMs > 0 && retryDelayHintMs <= 5000 ? retryDelayHintMs : 0;
  return Math.max(base, hinted);
}

class ServerQuotaManager {
  private metrics: ServerApiMetrics = {
    totalRequests: 0,
    todayRequests: 0,
    failedRequests: 0,
    errorRatePct: 0,
    avgLatencyMs: 0,
    lastModelUsed: null,
    rateLimit429Errors: 0,
    dailyQuotaExhaustedErrors: 0,
    cacheHits: 0,
    modelUsage: {},
    last429Timestamp: null,
    lastResetTimestamp: Date.now(),
    estimatedTokens: 0,
    dailyQuotaLimit: 1500,
    activeProvider: 'google-gemini',
  };
  private recentLatencies: number[] = [];

  private ttsMetrics: TtsQuotaMetrics = {
    totalRequests: 0,
    successes: 0,
    cacheHits: 0,
    failures: 0,
    quota429Errors: 0,
    dailyQuotaExhaustedErrors: 0,
    fallbackActivations: 0,
    lastModelUsed: null,
    lastProviderUsed: null,
    lastErrorCategory: 'none',
    lastErrorMessage: null,
    lastUpstreamError: null,
    lastUpstreamStatus: null,
    lastErrorAt: null,
    modelCooldowns: {},
  };

  // Model status: records when a model has hit daily quota or temporary rate limit
  private modelStatus: Map<string, { isDailyExhausted: boolean; exhaustedAt: number; retryUntil: number }> = new Map();

  // In-memory cache: hash -> { text: string, timestamp: number, model: string }
  private cache: Map<string, { text: string; timestamp: number; model: string }> = new Map();
  private readonly CACHE_MAX_SIZE = 150;
  private readonly CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

  // Concurrency limiter: max concurrent outbound calls
  private currentActiveRequests = 0;
  private readonly MAX_CONCURRENT_REQUESTS = 4;
  private requestQueue: Array<() => void> = [];

  constructor() {
    // Check reset daily at midnight UTC (unref so serverless workers can exit cleanly)
    const timer = setInterval(() => {
      this.checkDailyReset();
    }, 60 * 1000);
    if (typeof (timer as any).unref === 'function') {
      (timer as any).unref();
    }
  }

  private checkDailyReset() {
    const now = new Date();
    const lastReset = new Date(this.metrics.lastResetTimestamp);
    if (now.getUTCDate() !== lastReset.getUTCDate() || now.getTime() - this.metrics.lastResetTimestamp > 24 * 3600 * 1000) {
      this.metrics.todayRequests = 0;
      this.metrics.lastResetTimestamp = Date.now();
      this.modelStatus.clear();
      this.ttsMetrics.dailyQuotaExhaustedErrors = 0;
      this.ttsMetrics.quota429Errors = 0;
      this.ttsMetrics.modelCooldowns = {};
      console.log('[QuotaManager] Daily quota cycle reset at Midnight UTC');
    }
  }

  /**
   * Acquire a slot in the concurrency queue (10s timeout)
   */
  public async acquireSlot(timeoutMs = 10000): Promise<void> {
    if (this.currentActiveRequests < this.MAX_CONCURRENT_REQUESTS) {
      this.currentActiveRequests++;
      return;
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.requestQueue.indexOf(proceed);
        if (idx !== -1) this.requestQueue.splice(idx, 1);
        reject(new Error('Server request queue timeout. Please retry in a few moments.'));
      }, timeoutMs);

      const proceed = () => {
        clearTimeout(timer);
        this.currentActiveRequests++;
        resolve();
      };

      this.requestQueue.push(proceed);
    });
  }

  /**
   * Release a slot when request completes
   */
  public releaseSlot(): void {
    this.currentActiveRequests = Math.max(0, this.currentActiveRequests - 1);
    if (this.requestQueue.length > 0 && this.currentActiveRequests < this.MAX_CONCURRENT_REQUESTS) {
      const next = this.requestQueue.shift();
      if (next) next();
    }
  }

  /**
   * Classify API error and extract retry information
   */
  public classifyError(err: any): QuotaClassification {
    const rawMsg = sanitizeErrorForMonitoring(err?.message || err || '');
    const message = rawMsg.toLowerCase();
    const status = Number(err?.status || err?.code || 0);

    const isInvalidArgument =
      status === 400 ||
      message.includes('invalid_argument') ||
      message.includes('invalid json payload') ||
      message.includes('unknown name');

    const is429 =
      !isInvalidArgument &&
      (status === 429 ||
        /\b429\b/.test(message) ||
        message.includes('resource_exhausted') ||
        message.includes('quota') ||
        message.includes('rate limit') ||
        message.includes('too many requests'));

    // Daily quota exhaustion detection (Free Tier daily limits or zero-quota billing required)
    const isDailyQuota =
      !isInvalidArgument &&
      (message.includes('daily request limit exceeded') ||
        message.includes('per day limit exceeded') ||
        message.includes('generaterequestsperday') ||
        message.includes('generate_content_free_tier_requests') ||
        message.includes('free_tier_requests') ||
        message.includes('limit: 0') ||
        message.includes('per-day') ||
        message.includes('daily limit'));

    // Extract retry delay if available from headers or error details
    let retryDelayMs = 10000; // default 10s
    if (err?.details) {
      const detailsStr = sanitizeErrorForMonitoring(JSON.stringify(err.details));
      const match = detailsStr.match(/"retryDelay":\s*"(\d+)s"/i);
      if (match) {
        retryDelayMs = parseInt(match[1], 10) * 1000;
      }
    }
    const matchSeconds = message.match(/retry in\s+(\d+(?:\.\d+)?)\s*s/i) || message.match(/after\s+(\d+)\s*s/i);
    if (matchSeconds) {
      retryDelayMs = Math.ceil(parseFloat(matchSeconds[1]) * 1000);
    }

    if (is429) {
      this.metrics.rateLimit429Errors++;
      this.metrics.last429Timestamp = Date.now();
      if (isDailyQuota) {
        this.metrics.dailyQuotaExhaustedErrors++;
      }
    }

    let cleanError = rawMsg || 'AI engine communication error';
    try {
      if (cleanError.includes('{') && cleanError.includes('}')) {
        const jsonMatch = cleanError.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]);
          const innerMsg = parsed?.error?.message || parsed?.message;
          if (typeof innerMsg === 'string') {
            try {
              const nested = JSON.parse(innerMsg);
              if (nested?.error?.message) cleanError = nested.error.message;
              else cleanError = innerMsg;
            } catch {
              cleanError = innerMsg;
            }
          }
        }
      }
    } catch {}

    cleanError = sanitizeErrorForMonitoring(cleanError);

    if (cleanError.includes('high demand') || cleanError.includes('503') || cleanError.includes('UNAVAILABLE')) {
      cleanError = 'The AI model is currently experiencing high traffic. Please retry in a few seconds.';
    }

    const friendlyMessage = isDailyQuota
      ? 'Your AI request limit has been reached. Please try again after the quota resets or switch to an available paid API plan.'
      : is429
      ? `AI rate limit reached. Server will auto-retry or switch models in ${Math.round(retryDelayMs / 1000)}s.`
      : cleanError;

    return {
      is429,
      isDailyQuota,
      retryDelayMs,
      friendlyMessage,
      originalError: cleanError,
    };
  }

  /**
   * Dedicated TTS error classifier (sanitizes keys & produces exact user-facing diagnostics)
   */
  public classifyTtsError(err: any): QuotaClassification {
    const cls = this.classifyError(err);
    const lower = cls.originalError.toLowerCase();
    const status = Number(err?.status || err?.code || 0);

    const isInvalidArgument =
      status === 400 ||
      lower.includes('invalid_argument') ||
      lower.includes('invalid json payload') ||
      lower.includes('unknown name');

    const isQuotaExceeded =
      !isInvalidArgument &&
      (cls.is429 ||
        lower.includes('exceeded your current quota') ||
        lower.includes('billing') ||
        lower.includes('quota exhausted'));

    const isDailyQuota =
      !isInvalidArgument &&
      (Boolean(err?.isDailyQuota) ||
        cls.isDailyQuota ||
        (isQuotaExceeded &&
          (lower.includes('cooldown active until reset') ||
            lower.includes('daily free-tier') ||
            lower.includes('daily quota') ||
            lower.includes('enable billing'))));

    const isAuthError =
      status === 401 ||
      status === 403 ||
      lower.includes('permission_denied') ||
      lower.includes('api_key_invalid') ||
      lower.includes('api key not valid') ||
      lower.includes('access_token_scope_insufficient');

    const isModelNotFound =
      status === 404 ||
      lower.includes('not_found') ||
      lower.includes('is not found for api version') ||
      lower.includes('not supported for generatecontent');

    const userDiagnostic = isInvalidArgument
      ? 'Voice request configuration mismatch with speech API. Please try again later.'
      : isDailyQuota
      ? 'Voice quota exhausted. Text conversation is still available. Gemini TTS daily free-tier quota is exhausted (429 RESOURCE_EXHAUSTED). Enable billing or configure a key/secondary TTS provider with available quota.'
      : isQuotaExceeded
      ? `Voice rate limit reached (429). Text conversation is still available. Retry in ${Math.max(1, Math.round(cls.retryDelayMs / 1000))}s.`
      : isAuthError
      ? 'Gemini API key permission or configuration error (403/401). Check active API key scopes and project billing.'
      : isModelNotFound
      ? 'Requested Gemini TTS model was unavailable (404). Using supported fallback voice engine.'
      : cls.originalError || 'TTS speech generation error.';

    return {
      ...cls,
      is429: isQuotaExceeded,
      isDailyQuota,
      isAuthError,
      isModelNotFound,
      userDiagnostic,
    };
  }

  public recordTtsRequest(): void {
    this.ttsMetrics.totalRequests++;
  }

  public recordTtsSuccess(
    provider: string,
    model: string | null,
    options: { cached?: boolean; fallbackUsed?: boolean } = {}
  ): void {
    this.ttsMetrics.successes++;
    if (options.cached) this.ttsMetrics.cacheHits++;
    if (options.fallbackUsed) this.ttsMetrics.fallbackActivations++;
    this.ttsMetrics.lastProviderUsed = provider;
    if (model) {
      this.ttsMetrics.lastModelUsed = model;
      if (!options.cached) {
        this.modelStatus.delete(model);
      }
    }
    this.ttsMetrics.lastErrorCategory = 'none';
    this.ttsMetrics.lastErrorMessage = null;
    this.ttsMetrics.lastUpstreamError = null;
    this.ttsMetrics.lastUpstreamStatus = null;
  }

  public recordTtsModelError(model: string, err: any): QuotaClassification {
    const cls = this.classifyTtsError(err);
    const errLower = String(err?.message || '').toLowerCase();
    const isLocalSummary =
      errLower.includes('cooldown active until reset') ||
      errLower.includes('gemini tts daily free-tier quota exhausted') ||
      errLower.includes('gemini tts rate limit reached');

    if (cls.is429) {
      this.ttsMetrics.quota429Errors++;
      if (cls.isDailyQuota) {
        this.ttsMetrics.dailyQuotaExhaustedErrors++;
      }
      if (!isLocalSummary) {
        this.markModelExhausted(model, cls.isDailyQuota, cls.retryDelayMs);
      }
    }

    this.ttsMetrics.lastErrorCategory = cls.isDailyQuota
      ? 'daily_quota_exhausted'
      : cls.is429
      ? 'rate_limit'
      : cls.isAuthError
      ? 'auth_error'
      : cls.isModelNotFound
      ? 'model_not_found'
      : 'provider_error';
    this.ttsMetrics.lastErrorMessage = sanitizeErrorForMonitoring(cls.userDiagnostic || cls.originalError).slice(0, 260);
    if (!isLocalSummary) {
      this.ttsMetrics.lastUpstreamError = sanitizeErrorForMonitoring(cls.originalError).slice(0, 320);
      this.ttsMetrics.lastUpstreamStatus = Number(err?.status || err?.code || (cls.is429 ? 429 : 500));
    }
    this.ttsMetrics.lastErrorAt = Date.now();
    return cls;
  }

  public recordTtsTotalFailure(err: any): QuotaClassification {
    const cls = this.classifyTtsError(err);
    const errLower = String(err?.message || '').toLowerCase();
    const isLocalSummary =
      errLower.includes('cooldown active until reset') ||
      errLower.includes('gemini tts daily free-tier quota exhausted') ||
      errLower.includes('gemini tts rate limit reached');

    this.ttsMetrics.failures++;
    this.ttsMetrics.lastErrorCategory = cls.isDailyQuota
      ? 'daily_quota_exhausted'
      : cls.isAuthError
      ? 'auth_error'
      : cls.isModelNotFound
      ? 'model_not_found'
      : cls.is429
      ? 'all_providers_unavailable'
      : 'provider_error';

    // Preserve real upstream error reason even if subsequent request hit local cooldown sentinel
    const diagnosticMsg = cls.userDiagnostic || cls.originalError;

    this.ttsMetrics.lastErrorMessage = sanitizeErrorForMonitoring(diagnosticMsg).slice(0, 320);
    if (!isLocalSummary) {
      this.ttsMetrics.lastUpstreamError = sanitizeErrorForMonitoring(cls.originalError).slice(0, 320);
      this.ttsMetrics.lastUpstreamStatus = Number(err?.status || err?.code || (cls.is429 ? 429 : 500));
    }
    this.ttsMetrics.lastErrorAt = Date.now();
    return {
      ...cls,
      userDiagnostic: this.ttsMetrics.lastErrorMessage,
    };
  }

  public getTtsStatus(): TtsQuotaMetrics {
    this.checkDailyReset();
    const cooldowns: Record<string, { isDailyExhausted: boolean; retryUntilIso: string }> = {};
    const now = Date.now();
    for (const [model, st] of this.modelStatus.entries()) {
      if (model.includes('tts') && st.retryUntil > now) {
        cooldowns[model] = {
          isDailyExhausted: st.isDailyExhausted,
          retryUntilIso: new Date(st.retryUntil).toISOString(),
        };
      }
    }
    return {
      ...this.ttsMetrics,
      modelCooldowns: cooldowns,
    };
  }

  public getTtsHealthSnapshot(hasGeminiKey: boolean): {
    healthy: boolean;
    status: 'healthy' | 'rate_limited' | 'daily_quota_exhausted' | 'auth_error' | 'unconfigured' | 'degraded';
    primaryModel: string;
    fallbackModel: string;
    availableModels: string[];
    reason: string;
    upstreamError: string | null;
    billingOrNewKeyRequired: boolean;
    resetEstimate: string;
    retryUntilIso: string | null;
    retryAfterMs: number;
    cooldowns: Record<string, { isDailyExhausted: boolean; retryUntilIso: string }>;
  } {
    const ttsStatus = this.getTtsStatus();
    if (!hasGeminiKey) {
      return {
        healthy: false,
        status: 'unconfigured',
        primaryModel: 'gemini-3.8-flash-lite-tts',
        fallbackModel: 'gemini-3.8-flash-tts',
        availableModels: [],
        reason: 'GEMINI_API_KEY is not configured on the server.',
        upstreamError: null,
        billingOrNewKeyRequired: false,
        resetEstimate: this.getResetEstimate(),
        retryUntilIso: null,
        retryAfterMs: 0,
        cooldowns: ttsStatus.modelCooldowns,
      };
    }

    const candidates = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'];
    const availableModels = candidates.filter((m) => this.isModelAvailable(m));

    if (availableModels.length === 0) {
      const anyDaily = candidates.some((m) => ttsStatus.modelCooldowns[m]?.isDailyExhausted);
      const retryTimes = candidates
        .map((m) => {
          const iso = ttsStatus.modelCooldowns[m]?.retryUntilIso;
          return iso ? Date.parse(iso) : 0;
        })
        .filter((t) => t > Date.now());
      const nextRetryMs = retryTimes.length > 0 ? Math.min(...retryTimes) : 0;
      return {
        healthy: false,
        status: anyDaily ? 'daily_quota_exhausted' : 'rate_limited',
        primaryModel: 'gemini-3.8-flash-lite-tts',
        fallbackModel: 'gemini-3.8-flash-tts',
        availableModels: [],
        reason:
          ttsStatus.lastErrorMessage ||
          'Premium voice quota exhausted. Text conversation is still available.',
        upstreamError: ttsStatus.lastUpstreamError,
        billingOrNewKeyRequired: anyDaily,
        resetEstimate: this.getResetEstimate(),
        retryUntilIso: nextRetryMs > 0 ? new Date(nextRetryMs).toISOString() : null,
        retryAfterMs: nextRetryMs > 0 ? Math.max(0, nextRetryMs - Date.now()) : 0,
        cooldowns: ttsStatus.modelCooldowns,
      };
    }

    if (ttsStatus.lastErrorCategory === 'auth_error') {
      return {
        healthy: false,
        status: 'auth_error',
        primaryModel: 'gemini-3.8-flash-lite-tts',
        fallbackModel: 'gemini-3.8-flash-tts',
        availableModels,
        reason: ttsStatus.lastErrorMessage || 'Gemini API key permission error.',
        upstreamError: ttsStatus.lastUpstreamError,
        billingOrNewKeyRequired: false,
        resetEstimate: this.getResetEstimate(),
        retryUntilIso: null,
        retryAfterMs: 0,
        cooldowns: ttsStatus.modelCooldowns,
      };
    }

    return {
      healthy: true,
      status: availableModels.length < candidates.length ? 'degraded' : 'healthy',
      primaryModel: 'gemini-3.8-flash-lite-tts',
      fallbackModel: 'gemini-3.8-flash-tts',
      availableModels,
      reason:
        availableModels.length < candidates.length
          ? `Using ${availableModels[0]} (${candidates.find((c) => !availableModels.includes(c))} in cooldown).`
          : 'Gemini TTS ready.',
      upstreamError: ttsStatus.lastUpstreamError,
      billingOrNewKeyRequired: false,
      resetEstimate: this.getResetEstimate(),
      retryUntilIso: null,
      retryAfterMs: 0,
      cooldowns: ttsStatus.modelCooldowns,
    };
  }

  /**
   * Mark a model as exhausted so subsequent calls don't pointlessly hammer it
   */
  public markModelExhausted(model: string, isDaily: boolean, retryDelayMs = 15000): void {
    const now = Date.now();
    const nextMidnight = new Date();
    nextMidnight.setUTCHours(24, 0, 0, 0);
    const untilMidnightMs = Math.max(60 * 1000, nextMidnight.getTime() - now);
    const duration = isDaily ? untilMidnightMs : retryDelayMs + 2000;
    this.modelStatus.set(model, {
      isDailyExhausted: isDaily,
      exhaustedAt: now,
      retryUntil: now + duration,
    });
    console.warn(`[QuotaManager] Model ${model} marked as ${isDaily ? 'DAILY EXHAUSTED' : 'TEMPORARILY RATE-LIMITED'} until ${new Date(now + duration).toISOString()}`);
  }

  /**
   * Briefly cool down a model that timed out so immediate failover/subsequent requests use a healthy model
   */
  public markModelSlow(model: string, cooldownMs = 20000): void {
    const now = Date.now();
    const existing = this.modelStatus.get(model);
    if (existing && existing.retryUntil > now + cooldownMs) return;
    this.modelStatus.set(model, {
      isDailyExhausted: false,
      exhaustedAt: now,
      retryUntil: now + cooldownMs,
    });
    console.warn(`[QuotaManager] Model ${model} cooled down for ${Math.round(cooldownMs / 1000)}s after timeout`);
  }

  /**
   * Check if a model is currently eligible for invocation
   */
  public isModelAvailable(model: string): boolean {
    const status = this.modelStatus.get(model);
    if (!status) return true;
    if (Date.now() > status.retryUntil) {
      this.modelStatus.delete(model);
      return true;
    }
    return false;
  }

  /**
   * Select best eligible model from candidates list
   */
  public getEligibleModels(candidates: string[]): string[] {
    const available = candidates.filter((m) => this.isModelAvailable(m));
    if (available.length > 0) return available;
    // If all are marked rate-limited, return all to allow fallback attempt
    return candidates;
  }

  /**
   * Cache Lookup for identical prompts
   */
  public getCachedResponse(key: string): string | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > this.CACHE_TTL_MS) {
      this.cache.delete(key);
      return null;
    }
    this.metrics.cacheHits++;
    return entry.text;
  }

  /**
   * Cache Store
   */
  public setCachedResponse(key: string, text: string, model: string): void {
    if (!key || !text || text.length < 5) return;
    if (this.cache.size >= this.CACHE_MAX_SIZE) {
      // Remove oldest entry
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }
    this.cache.set(key, {
      text,
      timestamp: Date.now(),
      model,
    });
  }

  /**
   * Record successful request with optional latency measurement
   */
  public recordSuccess(model: string, tokens: number, latencyMs?: number): void {
    this.metrics.totalRequests++;
    this.metrics.todayRequests++;
    this.metrics.lastModelUsed = model;
    this.metrics.modelUsage[model] = (this.metrics.modelUsage[model] || 0) + 1;
    this.metrics.estimatedTokens += tokens;
    if (typeof latencyMs === 'number' && latencyMs > 0) {
      this.recentLatencies.push(latencyMs);
      if (this.recentLatencies.length > 50) {
        this.recentLatencies.shift();
      }
      const avg = this.recentLatencies.reduce((a, b) => a + b, 0) / this.recentLatencies.length;
      this.metrics.avgLatencyMs = Math.round(avg);
    }
    this.recalculateErrorRate();
  }

  /**
   * Record failed request for accurate error rate tracking
   */
  public recordFailure(): void {
    this.metrics.totalRequests++;
    this.metrics.todayRequests++;
    this.metrics.failedRequests++;
    this.recalculateErrorRate();
  }

  private recalculateErrorRate(): void {
    if (this.metrics.totalRequests <= 0) {
      this.metrics.errorRatePct = 0;
      return;
    }
    this.metrics.errorRatePct =
      Math.round((this.metrics.failedRequests / this.metrics.totalRequests) * 1000) / 10;
  }

  /**
   * Retrieve snapshot of system metrics
   */
  public getMetrics(): ServerApiMetrics {
    this.checkDailyReset();
    return {
      ...this.metrics,
      tts: this.getTtsStatus(),
    };
  }

  /**
   * Admin set daily limit
   */
  public setDailyLimit(limit: number): void {
    if (limit > 0) {
      this.metrics.dailyQuotaLimit = limit;
    }
  }

  /**
   * Calculate next reset estimate
   */
  public getResetEstimate(): string {
    const now = new Date();
    const nextMidnight = new Date();
    nextMidnight.setUTCHours(24, 0, 0, 0);
    const diffMs = nextMidnight.getTime() - now.getTime();
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    const diffMinutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
    return `${diffHours}h ${diffMinutes}m (Midnight UTC)`;
  }
}

export const quotaManager = new ServerQuotaManager();
