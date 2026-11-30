import crypto from 'crypto';
import { initializeApp, getApps, cert, applicationDefault, type App } from 'firebase-admin/app';
import { getFirestore, Firestore } from 'firebase-admin/firestore';
import { getAuth, Auth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIRESTORE_DATABASE_ID = firebaseConfig.firestoreDatabaseId;
export const AUTHORIZED_ADMIN_EMAILS = new Set(['kumarsachin870970@gmail.com']);

let adminApp: App | null = null;
let adminDb: Firestore | null = null;
let adminAuth: Auth | null = null;
let firestoreAvailable: boolean | null = null;

// Cached Google public X.509 certs for fallback Firebase JWT signature verification on serverless hosts
let cachedCerts: Record<string, string> = {};
let certsExpireAt = 0;

function initAdminApp(): App {
  if (adminApp) return adminApp;
  const existing = getApps();
  if (existing.length > 0) {
    adminApp = existing[0];
    return adminApp;
  }

  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (serviceAccountJson) {
    try {
      const parsed = JSON.parse(serviceAccountJson);
      adminApp = initializeApp({
        credential: cert(parsed),
        projectId: parsed.project_id || FIREBASE_PROJECT_ID,
      });
      return adminApp;
    } catch (err: any) {
      console.warn('[Firebase Admin] Failed to parse FIREBASE_SERVICE_ACCOUNT_JSON:', err.message);
    }
  }

  try {
    adminApp = initializeApp({
      credential: applicationDefault(),
      projectId: FIREBASE_PROJECT_ID,
    });
  } catch {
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
      adminDb = getFirestore(app, FIRESTORE_DATABASE_ID);
      adminDb.settings({ ignoreUndefinedProperties: true });
    }
    return adminDb;
  } catch (err: any) {
    console.warn('[Firebase Admin] Firestore initialization skipped:', err.message);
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
  return firestoreAvailable === false;
}

export function markFirestoreAvailability(ok: boolean) {
  firestoreAvailable = ok;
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

  const email = typeof payload.email === 'string' ? payload.email : '';
  const emailVerified = Boolean(payload.email_verified);
  return {
    uid: payload.sub,
    email,
    emailVerified,
    name: typeof payload.name === 'string' ? payload.name : email.split('@')[0] || 'User',
    isAdmin: emailVerified && AUTHORIZED_ADMIN_EMAILS.has(email.toLowerCase()),
  };
}

export interface VerifiedAuthUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
  isAdmin: boolean;
}

/**
 * Cryptographically verifies the Firebase ID token from Authorization: Bearer <token>.
 * Never trusts client-supplied userId/email for privileged operations.
 */
export async function verifyBearerFirebaseUser(authHeader?: string): Promise<VerifiedAuthUser | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token || token.split('.').length !== 3) return null;

  try {
    const auth = getAdminAuth();
    if (auth) {
      const decoded = await auth.verifyIdToken(token, false);
      const email = decoded.email || '';
      const emailVerified = Boolean(decoded.email_verified);
      return {
        uid: decoded.uid,
        email,
        emailVerified,
        name: (decoded as any).name || email.split('@')[0] || 'User',
        isAdmin: emailVerified && AUTHORIZED_ADMIN_EMAILS.has(email.toLowerCase()),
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
