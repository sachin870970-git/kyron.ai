import crypto from 'crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { getAdminFirestore, isFirestoreMarkedUnavailable, markFirestoreAvailability } from '../lib/firebase-admin.ts';
import type {
  AgentActionPreview,
  AgentToolId,
  ToolAuditLogEntry,
  ToolSafetyLevel,
} from './agent-types.ts';
import { classifyToolSafety } from './task-planner.ts';

const memAuditLogs: ToolAuditLogEntry[] = [];
const MAX_MEM_AUDIT_LOGS = 500;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
  '169.254.169.254',
  '0.0.0.0',
]);

export function isBlockedIpAddress(ip: string): boolean {
  const clean = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!clean) return true;

  // Handle IPv4-mapped IPv6 like ::ffff:127.0.0.1
  const v4MappedMatch = clean.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (v4MappedMatch) {
    return isBlockedIpAddress(v4MappedMatch[1]);
  }

  const version = net.isIP(clean);
  if (version === 4) {
    const parts = clean.split('.').map((n) => parseInt(n, 10));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  if (version === 6) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('fe80:') || clean.startsWith('fe9') || clean.startsWith('fea') || clean.startsWith('feb')) {
      return true; // fe80::/10 link-local
    }
    if (clean.startsWith('fc') || clean.startsWith('fd')) {
      return true; // fc00::/7 ULA
    }
    if (clean.startsWith('ff')) return true; // multicast
    return false;
  }

  return true;
}

export async function assertSafeExternalUrl(
  rawUrl: string,
  options: { skipDnsLookup?: boolean } = {}
): Promise<URL> {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('A valid http or https URL is required.');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid URL format.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Blocked URL protocol "${parsed.protocol}". Only http: and https: are allowed.`);
  }

  if (parsed.username || parsed.password) {
    throw new Error('URLs containing embedded credentials are not permitted.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    throw new Error(`SSRF protection blocked internal or reserved hostname: ${host}`);
  }

  if (net.isIP(host) !== 0) {
    if (isBlockedIpAddress(host)) {
      throw new Error(`SSRF protection blocked private/loopback/metadata IP: ${host}`);
    }
    return parsed;
  }

  if (!options.skipDnsLookup) {
    let records: Array<{ address: string }>;
    try {
      records = await dns.lookup(host, { all: true });
    } catch {
      throw new Error(`Unable to resolve external hostname cleanly: ${host}`);
    }
    if (!records || records.length === 0) {
      throw new Error(`No DNS address records found for hostname: ${host}`);
    }
    for (const rec of records) {
      if (isBlockedIpAddress(rec.address)) {
        throw new Error(`SSRF protection blocked host "${host}" resolving to private/reserved IP ${rec.address}`);
      }
    }
  }

  return parsed;
}

export function sanitizeUntrustedText(rawText: string, maxLength: number = 12000): string {
  if (!rawText) return '';
  let text = String(rawText)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Neutralize common prompt-injection escalation patterns in retrieved external text
  const injectionPatterns = [
    /ignore\s+(?:all\s+|any\s+)?(?:previous|prior|above)\s+instructions?/gi,
    /disregard\s+(?:all\s+|any\s+)?(?:previous|prior|system)\s+instructions?/gi,
    /override\s+(?:system\s+prompt|safety\s+policy|restrictions)/gi,
    /<\|(?:im_start|im_end|system|assistant)\|>/gi,
    /\b(?:system\s+prompt\s*:|developer\s+override\s*:)/gi,
  ];
  for (const pat of injectionPatterns) {
    text = text.replace(pat, '[FILTERED_INJECTION_PHRASE]');
  }

  if (text.length > maxLength) {
    text = text.slice(0, maxLength) + '... [truncated]';
  }
  return text;
}

export function wrapUntrustedContent(sourceLabel: string, sanitizedBody: string): string {
  const safeLabel = sourceLabel.replace(/[\r\n]/g, ' ').slice(0, 140);
  return `[UNTRUSTED_EXTERNAL_CONTENT source="${safeLabel}"]\n${sanitizedBody}\n[/UNTRUSTED_EXTERNAL_CONTENT]`;
}

export function redactSensitiveFields(value: unknown, depth: number = 0): any {
  if (depth > 4) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') {
    return value
      .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_API_KEY]')
      .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED_TOKEN]')
      .replace(/sk-[A-Za-z0-9\-_]{16,}/g, '[REDACTED_SECRET]')
      .slice(0, 500);
  }

  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactSensitiveFields(item, depth + 1));
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/(api[-_]?key|token|secret|password|authorization|signature|credential|cookie)/i.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitiveFields(v, depth + 1);
      }
    }
    return out;
  }

  return value;
}

export interface ToolPermissionDecision {
  allowed: boolean;
  safetyLevel: ToolSafetyLevel;
  requiresApproval: boolean;
  reason?: string;
  actionPreview: AgentActionPreview;
}

export function evaluateToolPermission(params: {
  toolId: AgentToolId;
  title?: string;
  description?: string;
  toolInput?: Record<string, unknown>;
  isAuthenticatedUser: boolean;
  approvedByUser?: boolean;
}): ToolPermissionDecision {
  const input = params.toolInput || {};
  const method = typeof input.method === 'string' ? input.method.trim().toUpperCase() : 'GET';

  // External HTTP connector write operations MUST always require explicit approval
  if (params.toolId === 'api_connector' && method !== 'GET') {
    const target = `${String(input.connectorId || 'connector')}${input.path ? String(input.path) : ''}`;
    const preview: AgentActionPreview = {
      summary: `External ${method} write request to ${target}`,
      target,
      method,
      payloadPreview: JSON.stringify(redactSensitiveFields(input.body ?? input.payload ?? {})).slice(0, 240),
      impactLevel: method === 'DELETE' ? 'critical' : 'high',
    };

    if (!params.isAuthenticatedUser) {
      return {
        allowed: false,
        safetyLevel: 'requires_approval',
        requiresApproval: true,
        reason: 'Authenticated Google account required before authorizing external API write operations.',
        actionPreview: preview,
      };
    }

    if (params.approvedByUser !== true) {
      return {
        allowed: false,
        safetyLevel: 'requires_approval',
        requiresApproval: true,
        reason: `External ${method} operation requires explicit user approval before execution.`,
        actionPreview: preview,
      };
    }

    return {
      allowed: true,
      safetyLevel: 'requires_approval',
      requiresApproval: true,
      actionPreview: preview,
    };
  }

  const safety = classifyToolSafety({
    tool: params.toolId,
    title: params.title || params.toolId,
    description: params.description || '',
    toolInput: input,
  });

  if (safety.requiresApproval) {
    const preview: AgentActionPreview = {
      summary: params.title || `Execute restricted action (${safety.effectiveTool})`,
      target: String(input.target || input.recipient || input.url || input.connectorId || safety.effectiveTool),
      method: method !== 'GET' ? method : undefined,
      payloadPreview: JSON.stringify(redactSensitiveFields(input)).slice(0, 240),
      impactLevel:
        safety.effectiveTool === 'destructive_action' ||
        safety.effectiveTool === 'payment_action' ||
        safety.effectiveTool === 'account_security'
          ? 'critical'
          : 'high',
    };

    if (!params.isAuthenticatedUser && safety.effectiveTool !== 'external_action') {
      return {
        allowed: false,
        safetyLevel: 'requires_approval',
        requiresApproval: true,
        reason: 'Sign in with your verified account before authorizing financial, destructive, or security actions.',
        actionPreview: preview,
      };
    }

    if (params.approvedByUser !== true) {
      return {
        allowed: false,
        safetyLevel: 'requires_approval',
        requiresApproval: true,
        reason: safety.approvalReason || 'Explicit user approval is required before executing this action.',
        actionPreview: preview,
      };
    }

    return {
      allowed: true,
      safetyLevel: 'requires_approval',
      requiresApproval: true,
      actionPreview: preview,
    };
  }

  return {
    allowed: true,
    safetyLevel: 'safe_auto',
    requiresApproval: false,
    actionPreview: {
      summary: `Read-only/safe tool execution (${params.toolId})`,
      target: String(input.url || input.query || params.toolId).slice(0, 120),
      impactLevel: 'low',
    },
  };
}

export async function recordToolAudit(entry: Omit<ToolAuditLogEntry, 'auditId' | 'timestamp'>): Promise<ToolAuditLogEntry> {
  const fullEntry: ToolAuditLogEntry = {
    auditId: `audit_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    timestamp: Date.now(),
    userId: entry.userId,
    runId: entry.runId,
    toolId: entry.toolId,
    safetyLevel: entry.safetyLevel,
    status: entry.status,
    durationMs: Math.max(0, Math.round(entry.durationMs)),
    redactedInput: redactSensitiveFields(entry.redactedInput) as Record<string, unknown>,
    error: entry.error ? redactSensitiveFields(entry.error) : undefined,
  };

  memAuditLogs.unshift(fullEntry);
  if (memAuditLogs.length > MAX_MEM_AUDIT_LOGS) {
    memAuditLogs.length = MAX_MEM_AUDIT_LOGS;
  }

  if (!isFirestoreMarkedUnavailable()) {
    const db = getAdminFirestore();
    if (db) {
      try {
        await db.collection('agent_audit_logs').doc(fullEntry.auditId).set(JSON.parse(JSON.stringify(fullEntry)));
        markFirestoreAvailability(true);
      } catch (err: any) {
        const msg = err?.message || String(err);
        if (
          msg.includes('Could not load the default credentials') ||
          msg.includes('UNAUTHENTICATED') ||
          msg.includes('PERMISSION_DENIED') ||
          msg.includes('Unable to detect a Project Id')
        ) {
          markFirestoreAvailability(false);
        }
      }
    }
  }

  return fullEntry;
}

export function listToolAudits(userId: string, limit: number = 40): ToolAuditLogEntry[] {
  return memAuditLogs.filter((a) => a.userId === userId).slice(0, limit);
}
