import crypto from 'crypto';
import nodemailer from 'nodemailer';
import {
  getAdminFirestore,
  isFirestoreConnectivityError,
  isFirestoreMarkedUnavailable,
  markFirestoreAvailability,
} from '../lib/firebase-admin.ts';
import { getSessionSigningSecret, issueOtpSessionToken, type VerifiedOtpSessionPayload } from './otp-session.ts';

export const OTP_TTL_MS = 5 * 60 * 1000;
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_EMAIL_WINDOW_MS = 15 * 60 * 1000;
export const OTP_EMAIL_MAX_SENDS = 5;
export const OTP_IP_WINDOW_MS = 15 * 60 * 1000;
export const OTP_IP_MAX_SENDS = 12;

export type EmailProviderName = 'resend' | 'brevo' | 'smtp';

export type EmailDeliveryFailureCategory =
  | 'sandbox_recipient_restricted'
  | 'unverified_sender'
  | 'invalid_credentials'
  | 'rate_limited'
  | 'timeout_or_network'
  | 'provider_rejected';

export interface EmailProviderStatus {
  configured: boolean;
  provider: EmailProviderName | null;
  smtpConfigured: boolean;
  smtpPort?: number | null;
  smtpSecureSsl?: boolean;
  resendFallbackConfigured: boolean;
  tlsEnforced: boolean;
  fromAddress: string | null;
  fromDomain: string | null;
  testingMode: boolean;
  senderPermittedForAllRecipients: boolean;
  providerMode?: string | null;
  missingEnvVars: string[];
  sessionSecretConfigured: boolean;
  warnings: string[];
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
    | 'OTP_SANDBOX_RECIPIENT_RESTRICTED'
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
  deliveryCategory?: EmailDeliveryFailureCategory;
  provider?: EmailProviderName;
}

const memoryChallenges = new Map<string, OtpChallengeRecord>();
const emailSendHistory = new Map<string, number[]>();
const ipSendHistory = new Map<string, number[]>();

function readSanitizedEnvValue(key: string): string {
  let raw = String(process.env[key] || '').trim();
  if (
    (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) ||
    (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2)
  ) {
    raw = raw.slice(1, -1).trim();
  }
  if (!raw) return '';
  if (
    /^(MY_|YOUR_|REPLACE_|ENTER_|CHANGEME|PLACEHOLDER|TEST_PLACEHOLDER|XXX)/i.test(raw) ||
    raw.toUpperCase().includes('PLACEHOLDER')
  ) {
    return '';
  }
  return raw;
}

function extractAddressFromFromField(fromValue: string): string {
  const trimmed = String(fromValue || '').trim();
  const angleMatch = trimmed.match(/<([^<>]+)>/);
  const candidate = (angleMatch ? angleMatch[1] : trimmed).trim().toLowerCase();
  return candidate;
}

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
  const preferredProvider = readSanitizedEnvValue('EMAIL_PROVIDER').toLowerCase();
  const resendKey = readSanitizedEnvValue('RESEND_API_KEY');
  const brevoKey = readSanitizedEnvValue('BREVO_API_KEY');
  const smtpHost = readSanitizedEnvValue('SMTP_HOST');
  const smtpUser = readSanitizedEnvValue('SMTP_USER');
  const smtpPass = readSanitizedEnvValue('SMTP_PASS');

  const envEmailFrom =
    readSanitizedEnvValue('EMAIL_FROM') || readSanitizedEnvValue('RESEND_FROM_EMAIL') || '';
  const envSmtpFrom = readSanitizedEnvValue('SMTP_FROM');
  const rawFrom = envEmailFrom || envSmtpFrom || smtpUser || '';

  const parsedFromEmail = extractAddressFromFromField(rawFrom);
  const hasValidFromEmail = isValidEmailAddress(parsedFromEmail);
  const fromDomain = hasValidFromEmail ? parsedFromEmail.split('@')[1] || null : null;

  const smtpEffectiveFrom =
    envSmtpFrom && isValidEmailAddress(extractAddressFromFromField(envSmtpFrom))
      ? envSmtpFrom
      : envEmailFrom &&
          hasValidFromEmail &&
          fromDomain !== 'resend.dev'
        ? envEmailFrom
        : isValidEmailAddress(extractAddressFromFromField(smtpUser))
          ? smtpUser
          : rawFrom;
  const smtpParsedFrom = extractAddressFromFromField(smtpEffectiveFrom);
  const smtpHasValidFrom = isValidEmailAddress(smtpParsedFrom);
  const smtpFromDomain = smtpHasValidFrom ? smtpParsedFrom.split('@')[1] || null : null;

  const sessionSecretRaw =
    readSanitizedEnvValue('AUTH_SESSION_SECRET') || readSanitizedEnvValue('OTP_SECRET');
  const sessionSecretConfigured = sessionSecretRaw.length >= 16;

  const warnings: string[] = [];
  if (rawFrom && !hasValidFromEmail) {
    warnings.push('EMAIL_FROM is set but is not a valid email address.');
  }
  if (fromDomain && (fromDomain === 'example.com' || fromDomain.endsWith('.local'))) {
    warnings.push(`Sender domain "${fromDomain}" is not a deliverable public domain.`);
  }
  if (!sessionSecretConfigured) {
    warnings.push('AUTH_SESSION_SECRET is not configured; OTP sessions may reset on server restart.');
  }

  const consumerDomains = new Set(['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'live.com']);
  const isConsumerDomain = Boolean(fromDomain && consumerDomains.has(fromDomain));
  const isResendTesting = Boolean(resendKey && hasValidFromEmail && fromDomain === 'resend.dev');
  const isResendCustom = Boolean(
    resendKey && hasValidFromEmail && fromDomain && fromDomain !== 'resend.dev' && !isConsumerDomain
  );
  const isBrevoCustom = Boolean(
    brevoKey && hasValidFromEmail && fromDomain && fromDomain !== 'resend.dev' && !isConsumerDomain
  );
  const isSmtpReady = Boolean(smtpHost && smtpUser && smtpPass && smtpHasValidFrom);

  let selected: EmailProviderName | null = null;
  if (preferredProvider === 'smtp' && isSmtpReady) selected = 'smtp';
  else if (preferredProvider === 'resend' && isResendCustom) selected = 'resend';
  else if (preferredProvider === 'brevo' && isBrevoCustom) selected = 'brevo';
  else if (!preferredProvider || preferredProvider === 'auto') {
    // Primary: Gmail/SMTP -> Optional fallback: verified custom-domain Resend/Brevo
    // Testing-mode Resend (resend.dev) is NEVER treated as production-ready delivery for all users
    if (isSmtpReady) selected = 'smtp';
    else if (isResendCustom) selected = 'resend';
    else if (isBrevoCustom) selected = 'brevo';
  }

  if (selected === 'smtp') {
    const isGmailSmtp = smtpHost.toLowerCase().includes('gmail.com');
    const smtpPort = parseInt(readSanitizedEnvValue('SMTP_PORT') || '587', 10) || 587;
    const smtpSecure = readSanitizedEnvValue('SMTP_SECURE') === 'true' || smtpPort === 465;
    if (isGmailSmtp && smtpFromDomain && smtpFromDomain !== 'gmail.com') {
      warnings.push('When using Gmail SMTP (smtp.gmail.com), EMAIL_FROM should match your Gmail sender address.');
    }
    return {
      configured: true,
      provider: 'smtp',
      smtpConfigured: true,
      smtpPort,
      smtpSecureSsl: smtpSecure,
      resendFallbackConfigured: isResendCustom,
      tlsEnforced: true,
      fromAddress: smtpEffectiveFrom,
      fromDomain: smtpFromDomain,
      testingMode: false,
      senderPermittedForAllRecipients: Boolean(smtpFromDomain && smtpFromDomain !== 'resend.dev'),
      providerMode: isGmailSmtp ? 'gmail_smtp' : 'smtp',
      missingEnvVars: [],
      sessionSecretConfigured,
      warnings,
    };
  }

  if (selected === 'resend') {
    return {
      configured: true,
      provider: 'resend',
      smtpConfigured: isSmtpReady,
      resendFallbackConfigured: true,
      tlsEnforced: true,
      fromAddress: rawFrom,
      fromDomain,
      testingMode: false,
      senderPermittedForAllRecipients: true,
      providerMode: 'resend_custom_domain',
      missingEnvVars: [],
      sessionSecretConfigured,
      warnings,
    };
  }

  if (selected === 'brevo') {
    return {
      configured: true,
      provider: 'brevo',
      smtpConfigured: isSmtpReady,
      resendFallbackConfigured: isResendCustom,
      tlsEnforced: true,
      fromAddress: rawFrom,
      fromDomain,
      testingMode: false,
      senderPermittedForAllRecipients: true,
      providerMode: 'brevo_custom_domain',
      missingEnvVars: [],
      sessionSecretConfigured,
      warnings,
    };
  }

  if (isResendTesting) {
    warnings.push(
      'Resend is in testing mode (resend.dev) and cannot send OTPs to all users. Configure Gmail SMTP (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM) for all users.'
    );
  }
  if (resendKey && isConsumerDomain && fromDomain) {
    warnings.push(`Resend cannot verify free consumer domain "${fromDomain}"; use Gmail SMTP or a verified custom domain.`);
  }
  if (brevoKey && isConsumerDomain && fromDomain) {
    warnings.push(
      `Brevo sender "@${fromDomain}" lacks custom-domain DKIM/DMARC alignment; configure Gmail SMTP or a verified custom domain.`
    );
  }

  const missing: string[] = [];
  if (!smtpHost) missing.push('SMTP_HOST');
  if (!readSanitizedEnvValue('SMTP_PORT')) missing.push('SMTP_PORT');
  if (!smtpUser) missing.push('SMTP_USER');
  if (!smtpPass) missing.push('SMTP_PASS');
  if (!smtpHasValidFrom || fromDomain === 'resend.dev') {
    missing.push(fromDomain === 'resend.dev' ? 'EMAIL_FROM (replace resend.dev)' : 'EMAIL_FROM');
  }

  return {
    configured: false,
    provider: null,
    smtpConfigured: false,
    resendFallbackConfigured: false,
    tlsEnforced: false,
    fromAddress: null,
    fromDomain,
    testingMode: isResendTesting,
    senderPermittedForAllRecipients: false,
    providerMode: isResendTesting ? 'resend_testing_blocked' : null,
    missingEnvVars: missing,
    sessionSecretConfigured,
    warnings,
  };
}

class EmailProviderTransportError extends Error {
  provider: EmailProviderName;
  httpStatus?: number;
  providerCode?: string;

  constructor(
    message: string,
    options: { provider: EmailProviderName; httpStatus?: number; providerCode?: string }
  ) {
    super(message);
    this.name = 'EmailProviderTransportError';
    this.provider = options.provider;
    this.httpStatus = options.httpStatus;
    this.providerCode = options.providerCode;
  }
}

export function classifyEmailDeliveryError(
  err: unknown,
  provider: EmailProviderName
): {
  category: EmailDeliveryFailureCategory;
  publicMessage: string;
  safeDiagnostic: string;
} {
  const anyErr = err as any;
  const httpStatus = typeof anyErr?.httpStatus === 'number' ? anyErr.httpStatus : undefined;
  const code = String(anyErr?.providerCode || anyErr?.code || '').trim();
  let rawMsg = String(anyErr?.message || 'Unknown email provider error')
    .replace(/re_[a-zA-Z0-9_]+/g, '[redacted-key]')
    .replace(/xkeysib-[a-zA-Z0-9\-]+/g, '[redacted-key]')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [redacted]')
    .replace(/AUTH\s+(?:PLAIN|LOGIN)\s+\S+/gi, 'AUTH [redacted]');
  const smtpPass = readSanitizedEnvValue('SMTP_PASS');
  if (smtpPass) {
    rawMsg = rawMsg.split(smtpPass).join('[redacted-secret]');
    const compactPass = smtpPass.replace(/\s+/g, '');
    if (compactPass.length >= 6) {
      rawMsg = rawMsg.split(compactPass).join('[redacted-secret]');
    }
  }
  const lower = rawMsg.toLowerCase();
  const providerLabel = provider === 'resend' ? 'Resend' : provider === 'brevo' ? 'Brevo' : 'SMTP';

  if (
    lower.includes('only send testing emails') ||
    lower.includes('send testing emails to your own') ||
    (lower.includes('other recipients') && lower.includes('verify a domain'))
  ) {
    return {
      category: 'sandbox_recipient_restricted',
      publicMessage:
        'Resend is running in testing mode (onboarding@resend.dev), which can only deliver codes to the Resend account owner email. For any other email address, use Continue with Google above or configure Gmail SMTP / verify a custom domain.',
      safeDiagnostic: `${providerLabel} testing-mode recipient restriction (${httpStatus || code || '403'})`,
    };
  }

  if (
    lower.includes('daily user sending limit exceeded') ||
    lower.includes('5.4.5') ||
    httpStatus === 429 ||
    lower.includes('rate limit') ||
    lower.includes('too many requests')
  ) {
    return {
      category: 'rate_limited',
      publicMessage: `${providerLabel} sending rate limit reached temporarily. Please wait a bit and try again, or use Continue with Google.`,
      safeDiagnostic: `${providerLabel} rate limited (${httpStatus || code || '429'})`,
    };
  }

  if (
    lower.includes('domain is not verified') ||
    (lower.includes('sender') && (lower.includes('not verified') || lower.includes('unverified') || lower.includes('invalid'))) ||
    lower.includes('not authorized to send from') ||
    code === '550' ||
    code === '553' ||
    code === '554'
  ) {
    return {
      category: 'unverified_sender',
      publicMessage:
        `The configured sender address (EMAIL_FROM) is not verified with ${providerLabel}. Verify the sender domain in ${providerLabel} or use Continue with Google.`,
      safeDiagnostic: `${providerLabel} rejected sender (${httpStatus || code || 'unverified'})`,
    };
  }

  if (
    httpStatus === 401 ||
    (httpStatus === 403 && !lower.includes('domain') && !lower.includes('testing emails') && !lower.includes('other recipients')) ||
    code === 'EAUTH' ||
    code === '535' ||
    code === '534' ||
    lower.includes('username and password not accepted') ||
    lower.includes('application-specific password required') ||
    lower.includes('invalidsecondfactor') ||
    lower.includes('invalid api key') ||
    lower.includes('api key is invalid') ||
    lower.includes('unauthorized') ||
    lower.includes('authentication failed') ||
    lower.includes('invalid login')
  ) {
    return {
      category: 'invalid_credentials',
      publicMessage:
        provider === 'smtp'
          ? 'SMTP authentication failed. For Gmail SMTP (smtp.gmail.com), enable 2-Step Verification and use a 16-character Google App Password in SMTP_PASS — or use Continue with Google.'
          : `${providerLabel} rejected the configured server credentials. Check the provider API key / SMTP login in server environment variables, or use Continue with Google.`,
      safeDiagnostic: `${providerLabel} authentication error (${httpStatus || code || '401'})`,
    };
  }

  if (
    code === 'ETIMEDOUT' ||
    code === 'ECONNREFUSED' ||
    code === 'ECONNRESET' ||
    code === 'ENOTFOUND' ||
    code === 'ESOCKET' ||
    lower.includes('timeout') ||
    lower.includes('aborted')
  ) {
    return {
      category: 'timeout_or_network',
      publicMessage: `Could not reach ${providerLabel} within the timeout window. Please try again shortly or use Continue with Google.`,
      safeDiagnostic: `${providerLabel} network/timeout (${code || 'timeout'})`,
    };
  }

  return {
    category: 'provider_rejected',
    publicMessage: `Unable to deliver verification email via ${providerLabel}${httpStatus ? ` (HTTP ${httpStatus})` : ''}. Please try again or use Continue with Google.`,
    safeDiagnostic: `${providerLabel} error (${httpStatus || code || 'unknown'}): ${rawMsg.slice(0, 160)}`,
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
    const apiKey = readSanitizedEnvValue('RESEND_API_KEY');
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({
        from: params.fromAddress,
        to: [params.to],
        subject: params.subject,
        html: params.html,
        text: params.text,
      }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as any;
      throw new EmailProviderTransportError(
        errBody?.message || `Resend delivery failed (${res.status})`,
        {
          provider: 'resend',
          httpStatus: res.status,
          providerCode: errBody?.name || String(res.status),
        }
      );
    }
    return;
  }

  if (params.provider === 'brevo') {
    const apiKey = readSanitizedEnvValue('BREVO_API_KEY');
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({
        sender: { email: extractAddressFromFromField(params.fromAddress), name: 'KYRON AI' },
        to: [{ email: params.to }],
        subject: params.subject,
        htmlContent: params.html,
        textContent: params.text,
      }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as any;
      throw new EmailProviderTransportError(
        errBody?.message || `Brevo delivery failed (${res.status})`,
        {
          provider: 'brevo',
          httpStatus: res.status,
          providerCode: errBody?.code || String(res.status),
        }
      );
    }
    return;
  }

  const smtpConfig = buildSmtpTransportConfig();
  const transporter = smtpSendOverrideForTests
    ? { sendMail: smtpSendOverrideForTests }
    : nodemailer.createTransport(smtpConfig);

  try {
    const info = await transporter.sendMail({
      from: params.fromAddress.includes('<') ? params.fromAddress : `"KYRON AI" <${params.fromAddress}>`,
      to: params.to,
      subject: params.subject,
      text: params.text,
      html: params.html,
    });
    const acceptedCount = Array.isArray(info?.accepted) ? info.accepted.length : 0;
    const rejectedCount = Array.isArray(info?.rejected) ? info.rejected.length : 0;
    if (rejectedCount > 0 || acceptedCount === 0) {
      throw new EmailProviderTransportError(
        'SMTP server did not accept the recipient address for delivery.',
        {
          provider: 'smtp',
          providerCode: 'SMTP_RECIPIENT_REJECTED',
        }
      );
    }
  } catch (smtpErr: any) {
    if (smtpErr instanceof EmailProviderTransportError) {
      throw smtpErr;
    }
    throw new EmailProviderTransportError(smtpErr?.message || 'SMTP delivery failed', {
      provider: 'smtp',
      providerCode: String(smtpErr?.responseCode || smtpErr?.code || 'SMTP_ERROR'),
    });
  }
}

export function buildSmtpTransportConfig() {
  const host = readSanitizedEnvValue('SMTP_HOST');
  const port = parseInt(readSanitizedEnvValue('SMTP_PORT') || '587', 10) || 587;
  const secure = readSanitizedEnvValue('SMTP_SECURE') === 'true' || port === 465;
  const user = readSanitizedEnvValue('SMTP_USER');
  const rawPass = readSanitizedEnvValue('SMTP_PASS');
  const isGroupedAppPass =
    host.toLowerCase().includes('gmail.com') && /^[a-zA-Z]{4}(?:\s+[a-zA-Z]{4}){3}$/.test(rawPass);
  const pass = isGroupedAppPass ? rawPass.replace(/\s+/g, '') : rawPass;

  return {
    host,
    port,
    secure,
    requireTLS: !secure,
    auth: { user, pass },
    tls: {
      minVersion: 'TLSv1.2' as const,
      rejectUnauthorized: true,
    },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
  };
}

export async function verifySmtpConnection(): Promise<{
  verified: boolean;
  port: number;
  secureSsl: boolean;
  requireTls: boolean;
  errorCategory?: EmailDeliveryFailureCategory;
  errorMessage?: string;
}> {
  const cfg = buildSmtpTransportConfig();
  if (!cfg.host || !cfg.auth.user || !cfg.auth.pass) {
    return {
      verified: false,
      port: cfg.port,
      secureSsl: cfg.secure,
      requireTls: cfg.requireTLS,
      errorCategory: 'invalid_credentials',
      errorMessage: 'SMTP environment variables are incomplete.',
    };
  }
  const transporter = nodemailer.createTransport(cfg);
  try {
    await transporter.verify();
    return {
      verified: true,
      port: cfg.port,
      secureSsl: cfg.secure,
      requireTls: cfg.requireTLS,
    };
  } catch (err: any) {
    const classified = classifyEmailDeliveryError(err, 'smtp');
    return {
      verified: false,
      port: cfg.port,
      secureSsl: cfg.secure,
      requireTls: cfg.requireTLS,
      errorCategory: classified.category,
      errorMessage: classified.publicMessage,
    };
  }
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
    } catch (err) {
      const info = isFirestoreConnectivityError(err);
      if (info.isUnavailable) {
        markFirestoreAvailability(false, info.message, info.code);
      }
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
    } catch (err) {
      const info = isFirestoreConnectivityError(err);
      if (info.isUnavailable) {
        markFirestoreAvailability(false, info.message, info.code);
      }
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
    } catch (err) {
      const info = isFirestoreConnectivityError(err);
      if (info.isUnavailable) {
        markFirestoreAvailability(false, info.message, info.code);
      }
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
    console.warn(
      `[Email OTP] provider_not_configured testingMode=${providerStatus.testingMode} missing=${JSON.stringify(providerStatus.missingEnvVars)}`
    );
    return {
      ok: false,
      error: {
        status: 503,
        code: 'EMAIL_PROVIDER_NOT_CONFIGURED',
        message: providerStatus.testingMode
          ? 'Email OTP is unavailable because Gmail SMTP is not configured yet and Resend is in testing mode (resend.dev). Configure SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and EMAIL_FROM on the server, or use Continue with Google.'
          : 'Email OTP delivery is not configured on this server. Configure Gmail SMTP (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM), or use Continue with Google.',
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
    const classified = classifyEmailDeliveryError(err, providerStatus.provider);
    if (classified.category === 'sandbox_recipient_restricted') {
      console.info(
        `[Email OTP] sandbox_recipient_restricted provider=${providerStatus.provider} fromDomain=${providerStatus.fromDomain || 'unknown'} detail=${classified.safeDiagnostic}`
      );
      return {
        ok: false,
        error: {
          status: 400,
          code: 'OTP_SANDBOX_RECIPIENT_RESTRICTED',
          message: classified.publicMessage,
          deliveryCategory: classified.category,
          provider: providerStatus.provider,
        },
      };
    }
    console.warn(
      `[Email OTP] send_failed provider=${providerStatus.provider} category=${classified.category} fromDomain=${providerStatus.fromDomain || 'unknown'} detail=${classified.safeDiagnostic}`
    );
    return {
      ok: false,
      error: {
        status: 502,
        code: 'OTP_DELIVERY_FAILED',
        message: classified.publicMessage,
        deliveryCategory: classified.category,
        provider: providerStatus.provider,
      },
    };
  }

  const recipientDomain = normalizedEmail.split('@')[1] || 'unknown';
  console.info(
    `[Email OTP] send_ok provider=${providerStatus.provider} fromDomain=${providerStatus.fromDomain || 'unknown'} recipientDomain=${recipientDomain}`
  );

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

type SmtpSendMailFn = (mail: {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}) => Promise<{ accepted?: unknown[]; rejected?: unknown[] }>;

let smtpSendOverrideForTests: SmtpSendMailFn | null = null;

export function setSmtpSendOverrideForTests(fn: SmtpSendMailFn | null): void {
  smtpSendOverrideForTests = fn;
}

export function resetOtpStoresForTests(): void {
  memoryChallenges.clear();
  emailSendHistory.clear();
  ipSendHistory.clear();
  smtpSendOverrideForTests = null;
}
