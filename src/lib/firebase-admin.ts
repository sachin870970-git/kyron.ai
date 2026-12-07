import crypto from 'crypto';
import { initializeApp, getApps, cert, applicationDefault, type App } from 'firebase-admin/app';
import { getFirestore, Firestore } from 'firebase-admin/firestore';
import { getAuth, Auth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import { verifyOtpSessionToken } from '../server/otp-session.ts';

export const CONFIGURED_FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIREBASE_PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID?.trim() || firebaseConfig.projectId;
export const FIRESTORE_DATABASE_ID =
  process.env.FIRESTORE_DATABASE_ID?.trim() || firebaseConfig.firestoreDatabaseId || '(default)';
export const AUTH_SESSION_COOKIE_NAME = 'kyron_auth_session';

let adminApp: App | null = null;
let adminDb: Firestore | null = null;
let adminAuth: Auth | null = null;
let firestoreAvailable: boolean | null = null;
let firestoreRetryAfterMs = 0;
let credentialSource: 'service_account_json' | 'application_default' | 'none' = 'none';
let effectiveProjectId: string = FIREBASE_PROJECT_ID;
let lastInitError: string | null = null;
let lastFirestoreFailureReason: string | null = null;
let lastFirestoreFailureCode: string | number | null = null;

// Cached Google public X.509 certs for fallback Firebase JWT signature verification on serverless hosts
let cachedCerts: Record<string, string> = {};
let certsExpireAt = 0;

export const AUTHORIZED_OWNER_EMAIL = 'kumarsachin870970@gmail.com';

export function normalizeAuthEmail(email?: string | null): string {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

export function isUnverifiedOwnerSession(params: {
  email?: string | null;
  emailVerified: boolean;
  authMethod: 'firebase' | 'email_otp';
}): boolean {
  if (params.authMethod !== 'firebase' || params.emailVerified) return false;
  return normalizeAuthEmail(params.email) === AUTHORIZED_OWNER_EMAIL;
}

/**
 * Returns owner-configured admin UIDs strictly from server environment variable ADMIN_UIDS (kept for compatibility).
 */
export function getAuthorizedAdminUids(): Set<string> {
  const raw = process.env.ADMIN_UIDS || '';
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !s.startsWith('otp_'))
  );
}

/**
 * Strictly checks whether a cryptographically verified Firebase user is the authorized owner:
 * 1. Must be authenticated via Firebase Auth (Email OTP never qualifies).
 * 2. Must have Firebase email_verified === true.
 * 3. Normalized email (trimmed + lowercased) must exactly match AUTHORIZED_OWNER_EMAIL.
 */
export async function checkIsOwnerAdmin(params: {
  uid?: string;
  email?: string | null;
  emailVerified: boolean;
  authMethod: 'firebase' | 'email_otp';
}): Promise<boolean> {
  if (params.authMethod !== 'firebase' || !params.emailVerified) {
    return false;
  }

  const normalizedEmail = normalizeAuthEmail(params.email);
  if (!normalizedEmail || normalizedEmail !== AUTHORIZED_OWNER_EMAIL) {
    return false;
  }

  return true;
}

function isPlaceholderServiceAccountValue(raw?: string): boolean {
  if (!raw || !raw.trim()) return true;
  const trimmed = raw.trim();
  return /^MY_|^YOUR_|^REPLACE_|^PLACEHOLDER/i.test(trimmed);
}

function parseServiceAccountFromEnv(raw: string): Record<string, any> {
  const trimmed = raw.trim();
  let jsonText = trimmed;
  if (!trimmed.startsWith('{')) {
    const decoded = Buffer.from(trimmed, 'base64').toString('utf8').trim();
    if (decoded.startsWith('{')) {
      jsonText = decoded;
    }
  }
  const parsed = JSON.parse(jsonText);
  if (typeof parsed.private_key === 'string') {
    parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
  }
  if (!parsed.client_email || !parsed.private_key) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is missing client_email or private_key.');
  }
  return parsed;
}

export function sanitizeFirestoreDiagnosticMessage(raw: unknown): string {
  const str = raw instanceof Error ? raw.message : String(raw || 'Unknown Firestore error');
  return str
    .replace(/ya29\.[a-zA-Z0-9_\-.]+/g, '[redacted-token]')
    .replace(/-----BEGIN[^-]+-----[\s\S]*?-----END[^-]+-----/g, '[redacted-key]')
    .slice(0, 320);
}

export function isFirestoreConnectivityError(err: unknown): {
  isUnavailable: boolean;
  code: string | number | null;
  message: string;
} {
  const anyErr = err as any;
  const code: string | number | null =
    typeof anyErr?.code === 'number' || typeof anyErr?.code === 'string'
      ? anyErr.code
      : null;
  const msg = sanitizeFirestoreDiagnosticMessage(err);
  const upper = msg.toUpperCase();

  const isUnavailable =
    code === 7 ||
    code === 16 ||
    code === 5 ||
    code === 14 ||
    code === 4 ||
    code === 'permission-denied' ||
    code === 'unauthenticated' ||
    code === 'unavailable' ||
    code === 'not-found' ||
    msg.includes('Could not load the default credentials') ||
    msg.includes('default credentials') ||
    msg.includes('Getting metadata from plugin failed') ||
    msg.includes('Could not refresh access token') ||
    msg.includes('MetadataLookup') ||
    msg.includes('Unable to detect a Project Id') ||
    msg.includes('probe timeout') ||
    upper.includes('PERMISSION_DENIED') ||
    upper.includes('UNAUTHENTICATED') ||
    upper.includes('DEADLINE_EXCEEDED');

  return { isUnavailable, code, message: msg };
}

function initAdminApp(): App {
  if (adminApp) return adminApp;
  const existing = getApps();
  if (existing.length > 0) {
    adminApp = existing[0];
    effectiveProjectId = adminApp.options.projectId || FIREBASE_PROJECT_ID;
    if (credentialSource === 'none') {
      credentialSource = !isPlaceholderServiceAccountValue(process.env.FIREBASE_SERVICE_ACCOUNT_JSON)
        ? 'service_account_json'
        : 'application_default';
    }
    return adminApp;
  }

  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!isPlaceholderServiceAccountValue(serviceAccountJson)) {
    try {
      const parsed = parseServiceAccountFromEnv(serviceAccountJson!);
      const targetProjectId = parsed.project_id || FIREBASE_PROJECT_ID;
      adminApp = initializeApp({
        credential: cert(parsed),
        projectId: targetProjectId,
      });
      effectiveProjectId = targetProjectId;
      credentialSource = 'service_account_json';
      lastInitError = null;
      return adminApp;
    } catch (err: any) {
      lastInitError = `Invalid FIREBASE_SERVICE_ACCOUNT_JSON: ${err?.message || 'parse failed'}`;
      console.warn('[Firebase Admin] Failed to parse FIREBASE_SERVICE_ACCOUNT_JSON:', err?.message || err);
    }
  }

  try {
    adminApp = initializeApp({
      credential: applicationDefault(),
      projectId: FIREBASE_PROJECT_ID,
    });
    effectiveProjectId = FIREBASE_PROJECT_ID;
    credentialSource = 'application_default';
  } catch (err: any) {
    credentialSource = 'none';
    effectiveProjectId = FIREBASE_PROJECT_ID;
    if (!lastInitError) {
      lastInitError = err?.message || 'Missing Firebase Admin credentials';
    }
    adminApp = initializeApp({
      projectId: FIREBASE_PROJECT_ID,
    });
  }
  return adminApp;
}

export function getAdminFirestore(): Firestore | null {
  try {
    const app = initAdminApp();
    if (!adminDb) {
      adminDb =
        FIRESTORE_DATABASE_ID && FIRESTORE_DATABASE_ID !== '(default)'
          ? getFirestore(app, FIRESTORE_DATABASE_ID)
          : getFirestore(app);
      adminDb.settings({ ignoreUndefinedProperties: true });
    }
    return adminDb;
  } catch (err: any) {
    lastInitError = sanitizeFirestoreDiagnosticMessage(err);
    console.warn('[Firebase Admin] Firestore initialization skipped:', lastInitError);
    return null;
  }
}

export function getAdminAuth(): Auth | null {
  try {
    const app = initAdminApp();
    if (!adminAuth) {
      adminAuth = getAuth(app);
    }
    return adminAuth;
  } catch {
    return null;
  }
}

export function isFirestoreMarkedUnavailable(): boolean {
  if (firestoreAvailable !== false) return false;
  if (firestoreRetryAfterMs > 0 && Date.now() >= firestoreRetryAfterMs) {
    // Allow periodic re-probe after cooldown instead of permanently sticking in memory fallback
    firestoreAvailable = null;
    return false;
  }
  return true;
}

export function resetFirestoreAvailabilityForProbe() {
  firestoreAvailable = null;
  firestoreRetryAfterMs = 0;
}

export function markFirestoreAvailability(
  ok: boolean,
  reason?: string,
  code?: string | number | null
) {
  firestoreAvailable = ok;
  if (ok) {
    firestoreRetryAfterMs = 0;
    lastFirestoreFailureReason = null;
    lastFirestoreFailureCode = null;
  } else {
    firestoreRetryAfterMs = Date.now() + 20_000;
    if (reason) lastFirestoreFailureReason = sanitizeFirestoreDiagnosticMessage(reason);
    if (code !== undefined) lastFirestoreFailureCode = code;
  }
}

export function getFirebaseAdminDiagnosticState() {
  return {
    firestoreAvailable,
    credentialSource,
    hasServiceAccountEnv: !isPlaceholderServiceAccountValue(process.env.FIREBASE_SERVICE_ACCOUNT_JSON),
    configuredProjectId: CONFIGURED_FIREBASE_PROJECT_ID,
    effectiveProjectId,
    runtimeProjectId:
      process.env.GOOGLE_CLOUD_PROJECT?.trim() ||
      process.env.GCLOUD_PROJECT?.trim() ||
      null,
    databaseId: FIRESTORE_DATABASE_ID,
    isCloudRun: Boolean(process.env.K_SERVICE),
    cloudRunService: process.env.K_SERVICE || null,
    lastInitError,
    lastFirestoreFailureReason,
    lastFirestoreFailureCode,
  };
}

async function fetchGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (now < certsExpireAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Failed to fetch Firebase public signing certificates');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeSec = maxAgeMatch ? parseInt(maxAgeMatch[1], 10) : 3600;
  cachedCerts = (await resp.json()) as Record<string, string>;
  certsExpireAt = now + maxAgeSec * 1000;
  return cachedCerts;
}

function decodeBase64Url(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

async function verifyFirebaseJwtWithGoogleCerts(idToken: string): Promise<VerifiedAuthUser | null> {
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = JSON.parse(decodeBase64Url(headerB64).toString('utf8'));
  const payload = JSON.parse(decodeBase64Url(payloadB64).toString('utf8'));

  if (header.alg !== 'RS256' || !header.kid) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;
  if (payload.aud !== FIREBASE_PROJECT_ID) return null;
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
  if (typeof payload.sub !== 'string' || !payload.sub) return null;

  const certs = await fetchGooglePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) return null;

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  const signatureBytes = decodeBase64Url(signatureB64);
  const isValid = verifier.verify(certPem, signatureBytes);
  if (!isValid) return null;

  const rawEmail = typeof payload.email === 'string' ? payload.email : '';
  const email = normalizeAuthEmail(rawEmail);
  const emailVerified = Boolean(payload.email_verified);
  const isAdmin = await checkIsOwnerAdmin({
    uid: payload.sub,
    email,
    emailVerified,
    authMethod: 'firebase',
  });

  return {
    uid: payload.sub,
    email,
    emailVerified,
    name: typeof payload.name === 'string' ? payload.name : email.split('@')[0] || 'User',
    isAdmin,
    authMethod: 'firebase',
  };
}

export interface VerifiedAuthUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
  isAdmin: boolean;
  authMethod: 'firebase' | 'email_otp';
}

export function extractAuthTokenFromCookie(cookieHeader?: string): string | null {
  if (!cookieHeader || typeof cookieHeader !== 'string') return null;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    if (key === AUTH_SESSION_COOKIE_NAME) {
      const val = pair.slice(idx + 1).trim();
      if (!val) return null;
      try {
        return decodeURIComponent(val);
      } catch {
        return val;
      }
    }
  }
  return null;
}

/**
 * Cryptographically verifies either:
 * 1) A server-signed Email OTP session token (`kyron_otp_v1.<payload>.<sig>`), or
 * 2) A Firebase ID token from Authorization: Bearer <token>.
 * Never trusts client-supplied roles, emails, or headers.
 */
export async function verifyBearerFirebaseUser(authHeader?: string): Promise<VerifiedAuthUser | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  if (token.startsWith('kyron_otp_v1.')) {
    const otpPayload = verifyOtpSessionToken(token);
    if (!otpPayload) return null;
    return {
      uid: otpPayload.sub,
      email: otpPayload.email,
      emailVerified: true,
      name: otpPayload.name,
      isAdmin: false, // Owner Admin strictly requires verified Firebase UID in ADMIN_UIDS
      authMethod: 'email_otp',
    };
  }

  if (token.split('.').length !== 3) return null;

  try {
    const auth = getAdminAuth();
    if (auth) {
      const decoded = await auth.verifyIdToken(token, false);
      const email = normalizeAuthEmail(decoded.email || '');
      const emailVerified = Boolean(decoded.email_verified);
      const isAdmin = await checkIsOwnerAdmin({
        uid: decoded.uid,
        email,
        emailVerified,
        authMethod: 'firebase',
      });
      return {
        uid: decoded.uid,
        email,
        emailVerified,
        name: (decoded as any).name || email.split('@')[0] || 'User',
        isAdmin,
        authMethod: 'firebase',
      };
    }
  } catch {
    // Fall through to official Google public X.509 certificate JWT signature verification
  }

  try {
    return await verifyFirebaseJwtWithGoogleCerts(token);
  } catch {
    return null;
  }
}

export async function verifyRequestAuthUser(headers: {
  authorization?: string;
  cookie?: string;
}): Promise<VerifiedAuthUser | null> {
  if (headers.authorization) {
    const bearerUser = await verifyBearerFirebaseUser(headers.authorization);
    if (bearerUser) return bearerUser;
  }
  const cookieToken = extractAuthTokenFromCookie(headers.cookie);
  if (cookieToken) {
    return verifyBearerFirebaseUser(`Bearer ${cookieToken}`);
  }
  return null;
}
