import crypto from 'crypto';
import nodemailer from 'nodemailer';
import { getAdminFirestore, isFirestoreMarkedUnavailable } from '../lib/firebase-admin.ts';
import { getSessionSigningSecret, issueOtpSessionToken, type VerifiedOtpSessionPayload } from './otp-session.ts';

export const OTP_TTL_MS = 5 * 60 * 1000;
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_EMAIL_WINDOW_MS = 15 * 60 * 1000;
export const OTP_EMAIL_MAX_SENDS = 5;
export const OTP_IP_WINDOW_MS = 15 * 60 * 1000;
export const OTP_IP_MAX_SENDS = 12;

export type EmailProviderName = 'resend' | 'brevo' | 'smtp';

export interface EmailProviderStatus {
  configured: boolean;
  provider: EmailProviderName | null;
  fromAddress: string | null;
  missingEnvVars: string[];
}

export interface OtpChallengeRecord {
  emailHash: string;
  email: string;
  salt: string;
  otpHmac: string;
  createdAt: number;
  expiresAt: number;
  lastSentAt: number;
  attempts: number;
  lockedUntil?: number;
}

export type OtpEmailSenderFn = (params: {
  to: string;
  subject: string;
  html: string;
  text: string;
  provider: EmailProviderName;
  fromAddress: string;
}) => Promise<void>;

export interface OtpServiceError {
  status: number;
  code:
    | 'INVALID_EMAIL'
    | 'EMAIL_PROVIDER_NOT_CONFIGURED'
    | 'OTP_COOLDOWN'
    | 'OTP_RATE_LIMITED'
    | 'OTP_DELIVERY_FAILED'
    | 'INVALID_CODE_FORMAT'
    | 'OTP_NOT_FOUND'
    | 'OTP_EXPIRED'
    | 'OTP_LOCKED'
    | 'OTP_INVALID';
  message: string;
  retryAfterSeconds?: number;
  attemptsRemaining?: number;
  missingEnvVars?: string[];
}

const memoryChallenges = new Map<string, OtpChallengeRecord>();
const emailSendHistory = new Map<string, number[]>();
const ipSendHistory = new Map<string, number[]>();

export function normalizeOtpEmail(email: string): string {
  return String(email || '').trim().toLowerCase();
}

export function isValidEmailAddress(email: string): boolean {
  const normalized = normalizeOtpEmail(email);
  if (!normalized || normalized.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalized);
}

export function hashEmailKey(email: string): string {
  return crypto.createHash('sha256').update(normalizeOtpEmail(email)).digest('hex');
}

export function computeOtpDigest(email: string, salt: string, code: string): string {
  return crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(`${normalizeOtpEmail(email)}:${salt}:${code}`)
    .digest('hex');
}

export function getEmailProviderStatus(): EmailProviderStatus {
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  const brevoKey = (process.env.BREVO_API_KEY || '').trim();
  const smtpHost = (process.env.SMTP_HOST || '').trim();
  const smtpUser = (process.env.SMTP_USER || '').trim();
  const smtpPass = (process.env.SMTP_PASS || '').trim();
  const fromAddress = (
    process.env.EMAIL_FROM ||
    process.env.RESEND_FROM_EMAIL ||
    process.env.SMTP_FROM ||
    smtpUser ||
    ''
  ).trim();

  if (resendKey && fromAddress) {
    return { configured: true, provider: 'resend', fromAddress, missingEnvVars: [] };
  }
  if (brevoKey && fromAddress) {
    return { configured: true, provider: 'brevo', fromAddress, missingEnvVars: [] };
  }
  if (smtpHost && smtpUser && smtpPass) {
    return {
      configured: true,
      provider: 'smtp',
      fromAddress: fromAddress || smtpUser,
      missingEnvVars: [],
    };
  }

  const missing: string[] = [];
  if (!resendKey && !brevoKey && !(smtpHost && smtpUser && smtpPass)) {
    missing.push('RESEND_API_KEY (or BREVO_API_KEY, or SMTP_HOST + SMTP_USER + SMTP_PASS)');
  }
  if (!fromAddress) {
    missing.push('EMAIL_FROM');
  }

  return {
    configured: false,
    provider: null,
    fromAddress: null,
    missingEnvVars: missing,
  };
}

function buildOtpEmailContent(code: string, ttlMinutes: number): {
  subject: string;
  text: string;
  html: string;
} {
  const subject = `Your KYRON AI Verification Code: ${code}`;
  const text = [
    'KYRON AI Verification Code',
    '',
    `Use this one-time 6-digit code to sign in: ${code}`,
    '',
    `This code expires in ${ttlMinutes} minutes. Do not share it with anyone.`,
    'If you did not request this sign-in code, you can safely ignore this email.',
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; background: #0f172a; color: #f8fafc; border-radius: 16px; border: 1px solid #1e293b;">
      <div style="font-size: 18px; font-weight: 700; letter-spacing: -0.02em; color: #ffffff; margin-bottom: 8px;">KYRON AI</div>
      <p style="font-size: 14px; color: #cbd5e1; line-height: 1.5; margin: 0 0 18px;">
        Enter the verification code below to finish signing in to your KYRON AI account.
      </p>
      <div style="background: #020617; border: 1px solid #334155; border-radius: 12px; padding: 18px; text-align: center; margin-bottom: 18px;">
        <span style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 32px; font-weight: 800; letter-spacing: 0.25em; color: #38bdf8;">${code}</span>
      </div>
      <p style="font-size: 12px; color: #94a3b8; line-height: 1.5; margin: 0;">
        This code expires in <strong>${ttlMinutes} minutes</strong> and can only be used once. If you didn&apos;t request this email, please ignore it.
      </p>
    </div>
  `.trim();

  return { subject, text, html };
}

export async function dispatchTransactionalEmail(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
  provider: EmailProviderName;
  fromAddress: string;
}): Promise<void> {
  if (params.provider === 'resend') {
    const apiKey = (process.env.RESEND_API_KEY || '').trim();
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: params.fromAddress,
        to: [params.to],
        subject: params.subject,
        html: params.html,
        text: params.text,
      }),
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody?.message || `Resend delivery failed (${res.status})`);
    }
    return;
  }

  if (params.provider === 'brevo') {
    const apiKey = (process.env.BREVO_API_KEY || '').trim();
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender: { email: params.fromAddress, name: 'KYRON AI' },
        to: [{ email: params.to }],
        subject: params.subject,
        htmlContent: params.html,
        textContent: params.text,
      }),
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody?.message || `Brevo delivery failed (${res.status})`);
    }
    return;
  }

  const host = (process.env.SMTP_HOST || '').trim();
  const port = parseInt(process.env.SMTP_PORT || '587', 10) || 587;
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').trim();

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
  });

  await transporter.sendMail({
    from: params.fromAddress.includes('<') ? params.fromAddress : `"KYRON AI" <${params.fromAddress}>`,
    to: params.to,
    subject: params.subject,
    text: params.text,
    html: params.html,
  });
}

async function readChallenge(emailHash: string): Promise<OtpChallengeRecord | null> {
  const mem = memoryChallenges.get(emailHash);
  if (mem) return mem;

  if (!isFirestoreMarkedUnavailable()) {
    try {
      const db = getAdminFirestore();
      if (db) {
        const snap = await db.collection('otp_challenges').doc(emailHash).get();
        if (snap.exists) {
          const rec = snap.data() as OtpChallengeRecord;
          memoryChallenges.set(emailHash, rec);
          return rec;
        }
      }
    } catch {
      // Fallback safely to in-memory store
    }
  }
  return null;
}

async function writeChallenge(record: OtpChallengeRecord): Promise<void> {
  memoryChallenges.set(record.emailHash, record);
  if (!isFirestoreMarkedUnavailable()) {
    try {
      const db = getAdminFirestore();
      if (db) {
        await db.collection('otp_challenges').doc(record.emailHash).set(record);
      }
    } catch {
      // Non-fatal fallback
    }
  }
}

async function deleteChallenge(emailHash: string): Promise<void> {
  memoryChallenges.delete(emailHash);
  if (!isFirestoreMarkedUnavailable()) {
    try {
      const db = getAdminFirestore();
      if (db) {
        await db.collection('otp_challenges').doc(emailHash).delete();
      }
    } catch {
      // Non-fatal fallback
    }
  }
}

function pruneAndCheckSlidingWindow(
  store: Map<string, number[]>,
  key: string,
  windowMs: number,
  maxCount: number,
  now: number
): { allowed: boolean; retryAfterSeconds: number } {
  const timestamps = (store.get(key) || []).filter((ts) => now - ts < windowMs);
  store.set(key, timestamps);
  if (timestamps.length >= maxCount) {
    const oldest = timestamps[0] || now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    return { allowed: false, retryAfterSeconds };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

function recordSlidingWindowHit(store: Map<string, number[]>, key: string, now: number) {
  const list = store.get(key) || [];
  list.push(now);
  store.set(key, list);
}

export async function requestEmailOtp(params: {
  email: string;
  ip?: string;
  customSender?: OtpEmailSenderFn;
  nowMs?: number;
}): Promise<
  | {
      ok: true;
      email: string;
      expiresInSeconds: number;
      resendCooldownSeconds: number;
      provider: EmailProviderName;
    }
  | { ok: false; error: OtpServiceError }
> {
  const now = params.nowMs ?? Date.now();
  const normalizedEmail = normalizeOtpEmail(params.email);

  if (!isValidEmailAddress(normalizedEmail)) {
    return {
      ok: false,
      error: {
        status: 400,
        code: 'INVALID_EMAIL',
        message: 'Please enter a valid email address.',
      },
    };
  }

  const providerStatus = getEmailProviderStatus();
  if (!providerStatus.configured || !providerStatus.provider || !providerStatus.fromAddress) {
    return {
      ok: false,
      error: {
        status: 503,
        code: 'EMAIL_PROVIDER_NOT_CONFIGURED',
        message:
          'Email OTP delivery is not configured on this server. Configure Resend, Brevo, or SMTP credentials, or sign in with Google.',
        missingEnvVars: providerStatus.missingEnvVars,
      },
    };
  }

  const emailHash = hashEmailKey(normalizedEmail);
  const ipKey = String(params.ip || 'unknown').trim() || 'unknown';

  // Enforce IP sliding window rate limit
  const ipLimit = pruneAndCheckSlidingWindow(ipSendHistory, ipKey, OTP_IP_WINDOW_MS, OTP_IP_MAX_SENDS, now);
  if (!ipLimit.allowed) {
    return {
      ok: false,
      error: {
        status: 429,
        code: 'OTP_RATE_LIMITED',
        message: `Too many verification requests from this network. Try again in ${ipLimit.retryAfterSeconds}s.`,
        retryAfterSeconds: ipLimit.retryAfterSeconds,
      },
    };
  }

  // Enforce per-email sliding window limit
  const emailLimit = pruneAndCheckSlidingWindow(
    emailSendHistory,
    emailHash,
    OTP_EMAIL_WINDOW_MS,
    OTP_EMAIL_MAX_SENDS,
    now
  );
  if (!emailLimit.allowed) {
    return {
      ok: false,
      error: {
        status: 429,
        code: 'OTP_RATE_LIMITED',
        message: `Too many codes requested for this email. Try again in ${emailLimit.retryAfterSeconds}s.`,
        retryAfterSeconds: emailLimit.retryAfterSeconds,
      },
    };
  }

  // Enforce resend cooldown
  const existing = await readChallenge(emailHash);
  if (existing && now - existing.lastSentAt < OTP_RESEND_COOLDOWN_MS) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((existing.lastSentAt + OTP_RESEND_COOLDOWN_MS - now) / 1000)
    );
    return {
      ok: false,
      error: {
        status: 429,
        code: 'OTP_COOLDOWN',
        message: `Please wait ${retryAfterSeconds}s before requesting a new code.`,
        retryAfterSeconds,
      },
    };
  }

  const code = crypto.randomInt(100000, 1000000).toString();
  const salt = crypto.randomBytes(16).toString('hex');
  const otpHmac = computeOtpDigest(normalizedEmail, salt, code);
  const { subject, text, html } = buildOtpEmailContent(code, Math.round(OTP_TTL_MS / 60000));

  try {
    const sender = params.customSender || dispatchTransactionalEmail;
    await sender({
      to: normalizedEmail,
      subject,
      html,
      text,
      provider: providerStatus.provider,
      fromAddress: providerStatus.fromAddress,
    });
  } catch (err: any) {
    console.warn('[Email OTP] Delivery error (code suppressed):', err?.message || 'Unknown transport error');
    return {
      ok: false,
      error: {
        status: 502,
        code: 'OTP_DELIVERY_FAILED',
        message:
          'Unable to deliver verification email through the configured mail provider. Please try again or use Google Sign-In.',
      },
    };
  }

  const challenge: OtpChallengeRecord = {
    emailHash,
    email: normalizedEmail,
    salt,
    otpHmac,
    createdAt: now,
    expiresAt: now + OTP_TTL_MS,
    lastSentAt: now,
    attempts: 0,
  };

  await writeChallenge(challenge);
  recordSlidingWindowHit(emailSendHistory, emailHash, now);
  recordSlidingWindowHit(ipSendHistory, ipKey, now);

  return {
    ok: true,
    email: normalizedEmail,
    expiresInSeconds: Math.round(OTP_TTL_MS / 1000),
    resendCooldownSeconds: Math.round(OTP_RESEND_COOLDOWN_MS / 1000),
    provider: providerStatus.provider,
  };
}

export async function verifyEmailOtp(params: {
  email: string;
  code: string;
  name?: string;
  nowMs?: number;
}): Promise<
  | {
      ok: true;
      sessionToken: string;
      payload: VerifiedOtpSessionPayload;
    }
  | { ok: false; error: OtpServiceError }
> {
  const now = params.nowMs ?? Date.now();
  const normalizedEmail = normalizeOtpEmail(params.email);
  const cleanCode = String(params.code || '').replace(/\s+/g, '');

  if (!isValidEmailAddress(normalizedEmail)) {
    return {
      ok: false,
      error: {
        status: 400,
        code: 'INVALID_EMAIL',
        message: 'Please enter a valid email address.',
      },
    };
  }

  if (!/^\d{6}$/.test(cleanCode)) {
    return {
      ok: false,
      error: {
        status: 400,
        code: 'INVALID_CODE_FORMAT',
        message: 'Please enter the 6-digit numeric verification code.',
      },
    };
  }

  const emailHash = hashEmailKey(normalizedEmail);
  const challenge = await readChallenge(emailHash);

  if (!challenge) {
    return {
      ok: false,
      error: {
        status: 400,
        code: 'OTP_NOT_FOUND',
        message: 'No active verification code found for this email. Please request a new code.',
      },
    };
  }

  if (challenge.lockedUntil && now < challenge.lockedUntil) {
    const retryAfterSeconds = Math.max(1, Math.ceil((challenge.lockedUntil - now) / 1000));
    return {
      ok: false,
      error: {
        status: 429,
        code: 'OTP_LOCKED',
        message: `Too many incorrect attempts. Please request a new code in ${retryAfterSeconds}s.`,
        retryAfterSeconds,
      },
    };
  }

  if (now > challenge.expiresAt) {
    await deleteChallenge(emailHash);
    return {
      ok: false,
      error: {
        status: 400,
        code: 'OTP_EXPIRED',
        message: 'Verification code has expired. Please request a fresh code.',
      },
    };
  }

  const expectedHex = challenge.otpHmac;
  const candidateHex = computeOtpDigest(normalizedEmail, challenge.salt, cleanCode);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const candidateBuf = Buffer.from(candidateHex, 'hex');
  const matches =
    expectedBuf.length === candidateBuf.length && crypto.timingSafeEqual(expectedBuf, candidateBuf);

  if (!matches) {
    const nextAttempts = challenge.attempts + 1;
    if (nextAttempts >= OTP_MAX_ATTEMPTS) {
      await writeChallenge({
        ...challenge,
        attempts: nextAttempts,
        lockedUntil: now + OTP_TTL_MS,
      });
      return {
        ok: false,
        error: {
          status: 429,
          code: 'OTP_LOCKED',
          message: 'Maximum verification attempts reached. Please wait and request a new code.',
          attemptsRemaining: 0,
        },
      };
    }

    await writeChallenge({
      ...challenge,
      attempts: nextAttempts,
    });
    return {
      ok: false,
      error: {
        status: 401,
        code: 'OTP_INVALID',
        message: `Invalid verification code. ${OTP_MAX_ATTEMPTS - nextAttempts} attempt(s) remaining.`,
        attemptsRemaining: OTP_MAX_ATTEMPTS - nextAttempts,
      },
    };
  }

  // Single-use: consume challenge immediately on valid verification
  await deleteChallenge(emailHash);

  const { token, payload } = issueOtpSessionToken({
    email: normalizedEmail,
    name: params.name,
  });

  return {
    ok: true,
    sessionToken: token,
    payload,
  };
}

export function resetOtpStoresForTests(): void {
  memoryChallenges.clear();
  emailSendHistory.clear();
  ipSendHistory.clear();
}
