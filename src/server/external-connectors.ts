import {
  assertSafeExternalUrl,
  redactSensitiveFields,
  sanitizeUntrustedText,
  wrapUntrustedContent,
} from './permission-guard.ts';
import type { ExternalConnectorSummary } from './agent-types.ts';

export type HttpConnectorMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ExternalConnectorDefinition {
  connectorId: string;
  name: string;
  description: string;
  baseUrl: string;
  authType: 'none' | 'bearer_env' | 'header_env' | 'oauth_user_token';
  requiredEnvVars?: string[];
  resolveBaseUrl?: () => string;
  buildAuthHeaders?: () => Record<string, string>;
  allowedMethods: HttpConnectorMethod[];
  defaultHeaders?: Record<string, string>;
  healthPath?: string;
  rateLimitPerMinute: number;
  timeoutMs: number;
  lastHealthCheck?: ExternalConnectorSummary['lastHealthCheck'];
}

export interface ConnectorExecutionParams {
  connectorId: string;
  method?: HttpConnectorMethod;
  path?: string;
  query?: Record<string, string | number | boolean>;
  headers?: Record<string, string>;
  body?: unknown;
  oauthToken?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export interface ConnectorExecutionResult {
  connectorId: string;
  status: number;
  ok: boolean;
  url: string;
  contentType: string;
  sanitizedText: string;
  wrappedContent: string;
  parsedJson?: unknown;
  durationMs: number;
}

const connectorRegistry = new Map<string, ExternalConnectorDefinition>();
const connectorCallTimestamps = new Map<string, number[]>();
const MAX_RESPONSE_BYTES = 256 * 1024;

function isConnectorConfigured(def: ExternalConnectorDefinition): {
  configured: boolean;
  baseUrl: string;
  unavailableReason?: string;
} {
  const baseUrl = (def.resolveBaseUrl ? def.resolveBaseUrl() : def.baseUrl || '').trim();
  const missingVars = (def.requiredEnvVars || []).filter((envName) => !process.env[envName]?.trim());

  if (missingVars.length > 0) {
    return {
      configured: false,
      baseUrl: baseUrl || '(unconfigured)',
      unavailableReason: `Missing server environment configuration: ${missingVars.join(', ')}`,
    };
  }

  if (!baseUrl) {
    return {
      configured: false,
      baseUrl: '(unconfigured)',
      unavailableReason: 'Connector base URL is not configured.',
    };
  }

  return { configured: true, baseUrl };
}

function checkConnectorRateLimit(def: ExternalConnectorDefinition): void {
  const now = Date.now();
  const windowStart = now - 60_000;
  const recent = (connectorCallTimestamps.get(def.connectorId) || []).filter((ts) => ts >= windowStart);

  if (recent.length >= def.rateLimitPerMinute) {
    throw new Error(
      `Rate limit exceeded for connector "${def.name}" (${def.rateLimitPerMinute} requests/minute).`
    );
  }

  recent.push(now);
  connectorCallTimestamps.set(def.connectorId, recent);
}

export function registerConnector(definition: ExternalConnectorDefinition): void {
  connectorRegistry.set(definition.connectorId, definition);
}

export function unregisterConnector(connectorId: string): void {
  connectorRegistry.delete(connectorId);
  connectorCallTimestamps.delete(connectorId);
}

export function getConnector(connectorId: string): ExternalConnectorDefinition | undefined {
  return connectorRegistry.get(connectorId);
}

export function listConnectors(): ExternalConnectorSummary[] {
  return Array.from(connectorRegistry.values()).map((def) => {
    const status = isConnectorConfigured(def);
    return {
      connectorId: def.connectorId,
      name: def.name,
      description: def.description,
      baseUrl: status.baseUrl,
      authType: def.authType,
      configured: status.configured,
      unavailableReason: status.unavailableReason,
      allowedMethods: [...def.allowedMethods],
      rateLimitPerMinute: def.rateLimitPerMinute,
      timeoutMs: def.timeoutMs,
      lastHealthCheck: def.lastHealthCheck,
    };
  });
}

async function readCappedResponseText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    return await res.text();
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;

    if (total + value.byteLength > maxBytes) {
      const remaining = Math.max(0, maxBytes - total);
      if (remaining > 0) {
        chunks.push(value.slice(0, remaining));
      }
      try {
        await reader.cancel();
      } catch {
        // Ignore cancel errors
      }
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }

  const merged = new Uint8Array(chunks.reduce((acc, c) => acc + c.byteLength, 0));
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

export async function fetchWithSsrfSafeRedirects(params: {
  url: string;
  init: RequestInit;
  timeoutMs: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  maxRedirects?: number;
}): Promise<{ response: Response; finalUrl: string }> {
  const doFetch = params.fetchImpl || fetch;
  const maxRedirects = params.maxRedirects ?? 3;
  let currentUrl = params.url;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const validatedUrl = await assertSafeExternalUrl(currentUrl);

    const controller = new AbortController();
    const onParentAbort = () => controller.abort();
    params.signal?.addEventListener('abort', onParentAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), params.timeoutMs);

    try {
      const response = await doFetch(validatedUrl.toString(), {
        ...params.init,
        redirect: 'manual',
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          return { response, finalUrl: validatedUrl.toString() };
        }
        if (hop >= maxRedirects) {
          throw new Error(`Exceeded maximum safe redirects (${maxRedirects}).`);
        }
        currentUrl = new URL(location, validatedUrl).toString();
        continue;
      }

      return { response, finalUrl: validatedUrl.toString() };
    } finally {
      clearTimeout(timer);
      params.signal?.removeEventListener('abort', onParentAbort);
    }
  }

  throw new Error('Unexpected redirect termination.');
}

export async function executeConnectorRequest(
  params: ConnectorExecutionParams
): Promise<ConnectorExecutionResult> {
  const def = connectorRegistry.get(params.connectorId);
  if (!def) {
    throw new Error(`External connector "${params.connectorId}" is not registered.`);
  }

  const configState = isConnectorConfigured(def);
  if (!configState.configured) {
    throw new Error(configState.unavailableReason || `Connector "${def.name}" is unavailable.`);
  }

  const method = (params.method || 'GET').toUpperCase() as HttpConnectorMethod;
  if (!def.allowedMethods.includes(method)) {
    throw new Error(
      `Method "${method}" is not permitted for connector "${def.name}". Allowed methods: ${def.allowedMethods.join(', ')}.`
    );
  }

  checkConnectorRateLimit(def);

  let targetUrl: URL;
  try {
    const cleanPath = (params.path || '').trim();
    if (/^https?:\/\//i.test(cleanPath)) {
      throw new Error('Absolute URLs are not allowed in connector "path". Use relative endpoint paths only.');
    }
    const base = new URL(configState.baseUrl);
    if (cleanPath) {
      const normalizedRel = cleanPath.startsWith('/') ? cleanPath : `/${cleanPath}`;
      const basePath = base.pathname.endsWith('/') ? base.pathname.slice(0, -1) : base.pathname;
      targetUrl = new URL(`${base.origin}${basePath}${normalizedRel}`);
    } else {
      targetUrl = base;
    }

    if (params.query && typeof params.query === 'object') {
      for (const [k, v] of Object.entries(params.query)) {
        if (v !== undefined && v !== null) {
          targetUrl.searchParams.set(k, String(v));
        }
      }
    }
  } catch (err: unknown) {
    throw new Error(err instanceof Error ? err.message : 'Invalid connector request path.');
  }

  const headers: Record<string, string> = {
    Accept: 'application/json, text/plain;q=0.9, text/html;q=0.8',
    'User-Agent': 'KYRON-AI-Agent/3.0',
    ...(def.defaultHeaders || {}),
  };

  if (params.headers) {
    for (const [key, val] of Object.entries(params.headers)) {
      const lowerKey = key.toLowerCase();
      if (lowerKey === 'host' || lowerKey === 'content-length' || lowerKey === 'cookie') continue;
      headers[key] = String(val).slice(0, 500);
    }
  }

  if (def.buildAuthHeaders) {
    Object.assign(headers, def.buildAuthHeaders());
  }

  if (def.authType === 'oauth_user_token') {
    if (!params.oauthToken?.trim()) {
      throw new Error(`Connector "${def.name}" requires a valid user OAuth token.`);
    }
    headers.Authorization = `Bearer ${params.oauthToken.trim()}`;
  }

  let bodyStr: string | undefined;
  if (method !== 'GET' && params.body !== undefined) {
    if (!headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    bodyStr = typeof params.body === 'string' ? params.body : JSON.stringify(params.body);
  }

  const start = Date.now();
  const { response, finalUrl } = await fetchWithSsrfSafeRedirects({
    url: targetUrl.toString(),
    init: {
      method,
      headers,
      body: bodyStr,
    },
    timeoutMs: def.timeoutMs,
    signal: params.signal,
    fetchImpl: params.fetchImpl,
  });

  const rawText = await readCappedResponseText(response, MAX_RESPONSE_BYTES);
  const contentType = response.headers.get('content-type') || 'text/plain';
  const durationMs = Date.now() - start;

  let parsedJson: unknown;
  if (contentType.includes('application/json') || rawText.trim().startsWith('{') || rawText.trim().startsWith('[')) {
    try {
      parsedJson = redactSensitiveFields(JSON.parse(rawText));
    } catch {
      // Keep plain sanitized text if response isn't valid JSON
    }
  }

  const cleanText = sanitizeUntrustedText(
    parsedJson !== undefined ? JSON.stringify(parsedJson, null, 2) : rawText,
    10000
  );
  const wrappedContent = wrapUntrustedContent(`connector:${def.connectorId} ${finalUrl}`, cleanText);

  return {
    connectorId: def.connectorId,
    status: response.status,
    ok: response.ok,
    url: finalUrl,
    contentType,
    sanitizedText: cleanText,
    wrappedContent,
    parsedJson,
    durationMs,
  };
}

export async function checkConnectorHealth(
  connectorId: string,
  options: { fetchImpl?: typeof fetch } = {}
): Promise<ExternalConnectorSummary> {
  const def = connectorRegistry.get(connectorId);
  if (!def) {
    throw new Error(`Connector "${connectorId}" not found.`);
  }

  const configState = isConnectorConfigured(def);
  if (!configState.configured) {
    def.lastHealthCheck = {
      ok: false,
      checkedAt: Date.now(),
      message: configState.unavailableReason || 'Connector is not configured.',
    };
    return listConnectors().find((c) => c.connectorId === connectorId)!;
  }

  const start = Date.now();
  if (!def.allowedMethods.includes('GET') || !def.healthPath) {
    // Validate target URL without sending unsolicited writes to webhooks/email APIs
    try {
      await assertSafeExternalUrl(configState.baseUrl);
      def.lastHealthCheck = {
        ok: true,
        checkedAt: Date.now(),
        latencyMs: Date.now() - start,
        message: 'Configured & SSRF-validated (write-only connector skips active ping).',
      };
    } catch (err: unknown) {
      def.lastHealthCheck = {
        ok: false,
        checkedAt: Date.now(),
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : 'Health validation failed.',
      };
    }
    return listConnectors().find((c) => c.connectorId === connectorId)!;
  }

  try {
    const res = await executeConnectorRequest({
      connectorId,
      method: 'GET',
      path: def.healthPath,
      fetchImpl: options.fetchImpl,
    });
    def.lastHealthCheck = {
      ok: res.ok,
      checkedAt: Date.now(),
      latencyMs: res.durationMs,
      message: res.ok ? `Healthy (HTTP ${res.status})` : `Endpoint returned HTTP ${res.status}`,
    };
  } catch (err: unknown) {
    def.lastHealthCheck = {
      ok: false,
      checkedAt: Date.now(),
      latencyMs: Date.now() - start,
      message: err instanceof Error ? err.message : 'Connector health check failed.',
    };
  }

  return listConnectors().find((c) => c.connectorId === connectorId)!;
}

function registerDefaultConnectors(): void {
  registerConnector({
    connectorId: 'github_public',
    name: 'GitHub REST API',
    description: 'Read-only access to public GitHub repositories, issues, releases, and user profiles.',
    baseUrl: 'https://api.github.com',
    authType: 'none',
    allowedMethods: ['GET'],
    defaultHeaders: {
      Accept: 'application/vnd.github+json',
    },
    buildAuthHeaders: () => {
      const token = process.env.GITHUB_TOKEN?.trim();
      return token ? { Authorization: `Bearer ${token}` } : {};
    },
    healthPath: '/zen',
    rateLimitPerMinute: 30,
    timeoutMs: 10000,
  });

  registerConnector({
    connectorId: 'wikipedia_rest',
    name: 'Wikipedia Knowledge REST API',
    description: 'Read-only encyclopedic article summaries and factual knowledge retrieval.',
    baseUrl: 'https://en.wikipedia.org/api/rest_v1',
    authType: 'none',
    allowedMethods: ['GET'],
    healthPath: '/page/summary/Artificial_intelligence',
    rateLimitPerMinute: 45,
    timeoutMs: 10000,
  });

  registerConnector({
    connectorId: 'custom_webhook',
    name: 'Custom Workspace Webhook',
    description: 'Configured outbound webhook endpoint for workspace integrations (writes require approval).',
    baseUrl: '',
    resolveBaseUrl: () => process.env.KYRON_WEBHOOK_URL || '',
    authType: 'header_env',
    requiredEnvVars: ['KYRON_WEBHOOK_URL'],
    buildAuthHeaders: () => {
      const secret = process.env.KYRON_WEBHOOK_SECRET?.trim();
      return secret ? { 'X-Webhook-Secret': secret } : {};
    },
    allowedMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    rateLimitPerMinute: 20,
    timeoutMs: 12000,
  });

  registerConnector({
    connectorId: 'slack_webhook',
    name: 'Slack Incoming Webhook',
    description: 'Post approved messages to a configured Slack channel webhook.',
    baseUrl: '',
    resolveBaseUrl: () => process.env.SLACK_WEBHOOK_URL || '',
    authType: 'bearer_env',
    requiredEnvVars: ['SLACK_WEBHOOK_URL'],
    allowedMethods: ['POST'],
    rateLimitPerMinute: 15,
    timeoutMs: 10000,
  });

  registerConnector({
    connectorId: 'resend_email',
    name: 'Resend Email API',
    description: 'Send approved transactional emails via Resend REST API.',
    baseUrl: 'https://api.resend.com',
    authType: 'bearer_env',
    requiredEnvVars: ['RESEND_API_KEY'],
    buildAuthHeaders: () => ({
      Authorization: `Bearer ${process.env.RESEND_API_KEY?.trim() || ''}`,
    }),
    allowedMethods: ['POST'],
    rateLimitPerMinute: 15,
    timeoutMs: 12000,
  });
}

registerDefaultConnectors();
