import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
  sendPasswordResetEmail,
  signInWithPopup,
  signOut as firebaseSignOut,
  onAuthStateChanged,
  sendEmailVerification,
  updateProfile,
  User as FirebaseUser,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDocFromServer,
  getDoc,
  setDoc,
  updateDoc,
  serverTimestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { VoicePreferences } from '../types';

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Mandatory Firestore connection verification on initial client boot
async function testConnection() {
  if (typeof window === 'undefined') return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export async function signInWithGooglePopup(): Promise<FirebaseUser> {
  try {
    const cred = await signInWithPopup(auth, googleProvider);
    return cred.user;
  } catch (err: any) {
    const code = err?.code || '';
    const hostname = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
    if (code === 'auth/unauthorized-domain') {
      const wrapped: any = new Error(
        `Google Sign-In is blocked for "${hostname}" (auth/unauthorized-domain).\nAdd "${hostname}" in Firebase Console → Authentication → Settings → Authorized domains, or sign in using Email OTP below.`
      );
      wrapped.code = code;
      throw wrapped;
    }
    if (code === 'auth/popup-blocked') {
      const wrapped: any = new Error(
        'Browser popup was blocked for Google Sign-In. Allow popups for this site and try again, or use Email OTP below.'
      );
      wrapped.code = code;
      throw wrapped;
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      const wrapped: any = new Error('Google Sign-In popup was closed before completing authentication.');
      wrapped.code = code;
      throw wrapped;
    }
    if (code === 'auth/operation-not-allowed') {
      const wrapped: any = new Error(
        'Google Sign-In provider is disabled in Firebase Console. Enable Google under Authentication → Sign-in method.'
      );
      wrapped.code = code;
      throw wrapped;
    }
    if (code === 'auth/network-request-failed') {
      const wrapped: any = new Error(
        'Network error while contacting Google Authentication. Check your connection and try again.'
      );
      wrapped.code = code;
      throw wrapped;
    }
    throw err;
  }
}

export async function sendOwnerVerificationEmail(): Promise<void> {
  const current = auth.currentUser;
  if (!current) {
    throw new Error('Please sign in first before requesting email verification.');
  }
  if (current.emailVerified) {
    return;
  }
  await sendEmailVerification(current);
}

export async function signOutFirebase(): Promise<void> {
  await firebaseSignOut(auth);
}

export async function changeFirebaseUserPassword(currentPassword: string, newPassword: string): Promise<{ ok: boolean; message: string }> {
  const user = auth.currentUser;
  if (!user) {
    return {
      ok: false,
      message: 'Please sign in with an email/password account to change your password.',
    };
  }
  const hasPasswordProvider = user.providerData.some((p) => p.providerId === 'password');
  if (!hasPasswordProvider) {
    if (user.email) {
      await sendPasswordResetEmail(auth, user.email);
      return {
        ok: true,
        message: `Your account signs in with Google. We sent a password setup link to ${user.email} so you can add a password if desired.`,
      };
    }
    return {
      ok: false,
      message: 'This account uses external sign-in and has no password to update.',
    };
  }
  if (!user.email) {
    return { ok: false, message: 'No email address associated with this account.' };
  }
  const cred = EmailAuthProvider.credential(user.email, currentPassword);
  await reauthenticateWithCredential(user, cred);
  await updatePassword(user, newPassword);
  return { ok: true, message: 'Password updated successfully.' };
}

export async function sendPasswordResetForUser(targetEmail?: string): Promise<void> {
  const email = (targetEmail || auth.currentUser?.email || '').trim();
  if (!email) {
    throw new Error('No email address is available for password reset.');
  }
  await sendPasswordResetEmail(auth, email);
}

export function subscribeFirebaseAuth(cb: (user: FirebaseUser | null) => void): () => void {
  return onAuthStateChanged(auth, cb);
}

export async function getFreshIdToken(forceRefresh: boolean = false): Promise<string | null> {
  const current = auth.currentUser;
  if (!current) return null;
  try {
    return await current.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export async function syncFirebaseUserProfileToFirestore(fbUser: FirebaseUser): Promise<void> {
  if (!fbUser?.uid || !fbUser.emailVerified) return;
  const userPath = `users/${fbUser.uid}`;
  const privatePath = `users/${fbUser.uid}/private/profile`;
  try {
    const userRef = doc(db, 'users', fbUser.uid);
    const snap = await getDoc(userRef);
    const displayName = (fbUser.displayName || fbUser.email?.split('@')[0] || 'KYRON User').slice(0, 120);
    const avatarUrl = (fbUser.photoURL || '').slice(0, 512);

    if (!snap.exists()) {
      await setDoc(userRef, {
        uid: fbUser.uid,
        displayName,
        avatarUrl,
        role: 'user',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        displayName,
        avatarUrl,
        updatedAt: serverTimestamp(),
      });
    }

    if (fbUser.email) {
      const privRef = doc(db, 'users', fbUser.uid, 'private', 'profile');
      const privSnap = await getDoc(privRef);
      if (!privSnap.exists()) {
        await setDoc(privRef, {
          userId: fbUser.uid,
          email: fbUser.email.slice(0, 254),
          preferredLocale: (typeof navigator !== 'undefined' ? navigator.language : 'en-IN').slice(0, 24),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(privRef, {
          email: fbUser.email.slice(0, 254),
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
      handleFirestoreError(err, OperationType.WRITE, `${userPath} / ${privatePath}`);
    }
  }
}

export async function updateFirebaseUserDisplayName(displayName: string): Promise<void> {
  const current = auth.currentUser;
  const cleaned = String(displayName || '').trim().slice(0, 120);
  if (!current || !cleaned) return;
  await updateProfile(current, { displayName: cleaned });
  if (current.emailVerified) {
    try {
      await updateDoc(doc(db, 'users', current.uid), {
        displayName: cleaned,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Ignore transient Firestore profile sync failures
    }
  }
}

export async function saveVoicePreferencesToFirestore(prefs: VoicePreferences): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;
  const targetPath = `voice_preferences/${fbUser.uid}`;
  const rawSubLang = String(prefs.subtitleLanguage || 'english').toLowerCase();
  const normalizedSubLang =
    rawSubLang === 'hindi' || rawSubLang === 'hinglish' || rawSubLang === 'auto'
      ? rawSubLang
      : 'english';

  const clampedPayload = {
    userId: fbUser.uid,
    preferredVoiceId: String(prefs.preferredVoiceId || 'gemini:Kore').slice(0, 128),
    preferredProvider: prefs.preferredProvider || 'gemini',
    language: String(prefs.language || 'en-IN').slice(0, 24),
    accent: String(prefs.accent || 'Indian').slice(0, 32),
    gender: prefs.gender || 'female',
    tone: prefs.tone || 'warm',
    speed: Math.min(2.0, Math.max(0.5, Number(prefs.speed) || 1.0)),
    pitch: Math.min(1.5, Math.max(0.5, Number(prefs.pitch) || 1.0)),
    volume: Math.min(1.0, Math.max(0, Number(prefs.volume) ?? 1.0)),
    autoLanguageDetect: Boolean(prefs.autoLanguageDetect),
    autoPunctuation: Boolean(prefs.autoPunctuation),
    autoPlay: Boolean(prefs.autoPlay),
    subtitlesEnabled: Boolean(prefs.subtitlesEnabled),
    subtitleLanguage: normalizedSubLang,
    updatedAt: serverTimestamp(),
  };

  try {
    const ref = doc(db, 'voice_preferences', fbUser.uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, clampedPayload);
    } else {
      await updateDoc(ref, {
        preferredVoiceId: clampedPayload.preferredVoiceId,
        preferredProvider: clampedPayload.preferredProvider,
        language: clampedPayload.language,
        accent: clampedPayload.accent,
        gender: clampedPayload.gender,
        tone: clampedPayload.tone,
        speed: clampedPayload.speed,
        pitch: clampedPayload.pitch,
        volume: clampedPayload.volume,
        autoLanguageDetect: clampedPayload.autoLanguageDetect,
        autoPunctuation: clampedPayload.autoPunctuation,
        autoPlay: clampedPayload.autoPlay,
        subtitlesEnabled: clampedPayload.subtitlesEnabled,
        subtitleLanguage: clampedPayload.subtitleLanguage,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
      handleFirestoreError(err, OperationType.WRITE, targetPath);
    }
  }
}

export async function loadVoicePreferencesFromFirestore(): Promise<Partial<VoicePreferences> | null> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return null;
  const targetPath = `voice_preferences/${fbUser.uid}`;
  try {
    const ref = doc(db, 'voice_preferences', fbUser.uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, any>;
    return {
      userId: fbUser.uid,
      preferredVoiceId: data.preferredVoiceId,
      preferredProvider: data.preferredProvider,
      language: data.language,
      accent: data.accent,
      gender: data.gender,
      tone: data.tone,
      speed: data.speed,
      pitch: data.pitch,
      volume: data.volume,
      autoLanguageDetect: data.autoLanguageDetect,
      autoPunctuation: data.autoPunctuation,
      autoPlay: data.autoPlay,
      subtitlesEnabled: typeof data.subtitlesEnabled === 'boolean' ? data.subtitlesEnabled : false,
      subtitleLanguage: data.subtitleLanguage || 'english',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
      handleFirestoreError(err, OperationType.GET, targetPath);
    }
    return null;
  }
}

export async function saveMemorySettingsToFirestore(settings: {
  memoryEnabled: boolean;
  autoExtract: boolean;
  askBeforeSensitive: boolean;
  allowVoiceMemory: boolean;
  allowAgentMemory: boolean;
  defaultRetentionDays: number;
}): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;
  const targetPath = `memory_settings/${fbUser.uid}`;
  try {
    const ref = doc(db, 'memory_settings', fbUser.uid);
    await setDoc(ref, {
      userId: fbUser.uid,
      memoryEnabled: Boolean(settings.memoryEnabled),
      autoExtract: Boolean(settings.autoExtract),
      askBeforeSensitive: Boolean(settings.askBeforeSensitive),
      allowVoiceMemory: Boolean(settings.allowVoiceMemory),
      allowAgentMemory: Boolean(settings.allowAgentMemory),
      defaultRetentionDays: Math.max(0, Math.min(3650, Number(settings.defaultRetentionDays) || 0)),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
      handleFirestoreError(err, OperationType.WRITE, targetPath);
    }
  }
}
