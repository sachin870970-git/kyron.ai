import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as firebaseSignOut,
  onAuthStateChanged,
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
  const cred = await signInWithPopup(auth, googleProvider);
  return cred.user;
}

export async function signOutFirebase(): Promise<void> {
  await firebaseSignOut(auth);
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
