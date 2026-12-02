import crypto from 'crypto';

const OTP_SESSION_PREFIX = 'kyron_otp_v1';
const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface VerifiedOtpSessionPayload {
  sub: string;
  email: string;
  name: string;
  emailVerified: true;
  authMethod: 'email_otp';
  iat: number;
  exp: number;
}

declare global {
  // eslint-disable-next-line no-var
  var __kyronEphemeralAuthSecret: string | undefined;
}

export function getSessionSigningSecret(): string {
  const configured = (process.env.AUTH_SESSION_SECRET || process.env.OTP_SECRET || '').trim();
  if (configured.length >= 16) {
    return configured;
  }
  if (!globalThis.__kyronEphemeralAuthSecret) {
    globalThis.__kyronEphemeralAuthSecret = crypto.randomBytes(32).toString('hex');
  }
  return globalThis.__kyronEphemeralAuthSecret;
}

export function deriveOtpUserId(email: string): string {
  const normalized = email.trim().toLowerCase();
  const digest = crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 24);
  return `otp_${digest}`;
}

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

export function issueOtpSessionToken(params: {
  email: string;
  name?: string;
  ttlMs?: number;
}): { token: string; payload: VerifiedOtpSessionPayload } {
  const normalizedEmail = params.email.trim().toLowerCase();
  const nowSec = Math.floor(Date.now() / 1000);
  const ttlSec = Math.max(60, Math.floor((params.ttlMs ?? DEFAULT_SESSION_TTL_MS) / 1000));
  const cleanName =
    (params.name || '').trim().slice(0, 80) || normalizedEmail.split('@')[0] || 'KYRON User';

  const payload: VerifiedOtpSessionPayload = {
    sub: deriveOtpUserId(normalizedEmail),
    email: normalizedEmail,
    name: cleanName,
    emailVerified: true,
    authMethod: 'email_otp',
    iat: nowSec,
    exp: nowSec + ttlSec,
  };

  const payloadB64 = toBase64Url(JSON.stringify(payload));
  const signingInput = `${OTP_SESSION_PREFIX}.${payloadB64}`;
  const sig = crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(signingInput)
    .digest();
  const sigB64 = toBase64Url(sig);

  return {
    token: `${signingInput}.${sigB64}`,
    payload,
  };
}

export function verifyOtpSessionToken(token: string): VerifiedOtpSessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== OTP_SESSION_PREFIX) return null;

  const [prefix, payloadB64, sigB64] = parts;
  const signingInput = `${prefix}.${payloadB64}`;

  try {
    const expectedSig = crypto
      .createHmac('sha256', getSessionSigningSecret())
      .update(signingInput)
      .digest();
    const providedSig = fromBase64Url(sigB64);

    if (providedSig.length !== expectedSig.length) return null;
    if (!crypto.timingSafeEqual(providedSig, expectedSig)) return null;

    const payload = JSON.parse(fromBase64Url(payloadB64).toString('utf8')) as VerifiedOtpSessionPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      !payload ||
      payload.authMethod !== 'email_otp' ||
      payload.emailVerified !== true ||
      typeof payload.sub !== 'string' ||
      !payload.sub.startsWith('otp_') ||
      typeof payload.email !== 'string' ||
      !payload.email.includes('@') ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSec
    ) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}
