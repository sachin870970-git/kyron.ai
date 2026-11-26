import { useState, useEffect, useCallback } from 'react';
import { UserAccount, AuthSession } from '../types';
import {
  subscribeFirebaseAuth,
  signInWithGooglePopup,
  signOutFirebase,
  getFreshIdToken,
  syncFirebaseUserProfileToFirestore,
} from '../lib/firebase';

const STORAGE_KEY_AUTH_USER = 'ultimate_ai_auth_user_v3';
const STORAGE_KEY_AUTH_SESSIONS = 'ultimate_ai_auth_sessions_v2';
const ADMIN_EMAIL = 'kumarsachin870970@gmail.com';

export const DEFAULT_USER: UserAccount = {
  id: 'guest',
  name: 'Guest Explorer',
  email: '',
  avatar: '',
  role: 'user',
  plan: 'free',
  isAuthenticated: false,
  twoFactorEnabled: false,
  autoLockMinutes: 0,
  incognitoMode: false,
  localEncryption: true,
  piiMasking: true,
  noTrainingPolicy: true,
  dataRetentionDays: 0,
  createdAt: Date.now(),
  lastLoginAt: Date.now(),
  sessionToken: undefined,
};

const INITIAL_SESSIONS: AuthSession[] = [
  {
    id: 'sess-curr-1',
    device: 'Current Browser Session',
    browser: 'Web Client',
    os: 'Active Device',
    ip: 'Local Session',
    location: 'Verified Browser',
    lastActiveAt: Date.now(),
    isCurrent: true,
  },
];

export function useAuth() {
  const [user, setUser] = useState<UserAccount>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY_AUTH_USER);
      if (stored) {
        const parsed = JSON.parse(stored);
        const cleanAvatar =
          typeof parsed.avatar === 'string' && parsed.avatar.includes('unsplash.com')
            ? ''
            : parsed.avatar || '';
        // Never restore stale unverified admin/pro privileges from local storage
        return {
          ...DEFAULT_USER,
          ...parsed,
          role: 'user',
          plan: parsed.plan === 'free' ? 'free' : 'free',
          avatar: cleanAvatar,
        };
      }
    } catch {}
    return DEFAULT_USER;
  });

  const [isFirebaseSignedIn, setIsFirebaseSignedIn] = useState(false);

  const [activeSessions, setActiveSessions] = useState<AuthSession[]>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY_AUTH_SESSIONS);
      if (stored) return JSON.parse(stored);
    } catch {}
    return INITIAL_SESSIONS;
  });

  // Subscribe to real Firebase Auth state
  useEffect(() => {
    const unsubscribe = subscribeFirebaseAuth(async (fbUser) => {
      if (fbUser) {
        setIsFirebaseSignedIn(true);
        const email = fbUser.email || '';
        const isOwner = Boolean(fbUser.emailVerified && email.toLowerCase() === ADMIN_EMAIL);
        const token = await getFreshIdToken(false).catch(() => null);

        setUser((prev) => ({
          ...prev,
          id: fbUser.uid,
          name: fbUser.displayName || email.split('@')[0] || 'KYRON User',
          email,
          avatar: fbUser.photoURL || '',
          role: isOwner ? 'admin' : 'user',
          isAuthenticated: true,
          lastLoginAt: Date.now(),
          sessionToken: token || undefined,
        }));

        // Persist user profile + private email doc in Firestore (non-blocking)
        void syncFirebaseUserProfileToFirestore(fbUser).catch(() => {});
      } else {
        setIsFirebaseSignedIn(false);
      }
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_AUTH_USER, JSON.stringify(user));
    } catch {}
  }, [user]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_AUTH_SESSIONS, JSON.stringify(activeSessions));
    } catch {}
  }, [activeSessions]);

  const getAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const token = await getFreshIdToken(false).catch(() => null);
    if (token) {
      return { Authorization: `Bearer ${token}` };
    }
    return {};
  }, []);

  const loginWithGoogle = useCallback(async () => {
    const fbUser = await signInWithGooglePopup();
    const email = fbUser.email || '';
    const isOwner = Boolean(fbUser.emailVerified && email.toLowerCase() === ADMIN_EMAIL);
    const token = await fbUser.getIdToken();
    setIsFirebaseSignedIn(true);

    const updatedUser: UserAccount = {
      ...user,
      id: fbUser.uid,
      name: fbUser.displayName || email.split('@')[0] || 'KYRON User',
      email,
      avatar: fbUser.photoURL || '',
      isAuthenticated: true,
      role: isOwner ? 'admin' : 'user',
      plan: 'free',
      lastLoginAt: Date.now(),
      sessionToken: token,
    };
    setUser(updatedUser);
    void syncFirebaseUserProfileToFirestore(fbUser).catch(() => {});
    return updatedUser;
  }, [user]);

  const login = useCallback(
    async (email: string, pass: string, _rememberMe: boolean = true) => {
      const trimmed = email.trim();
      if (!trimmed || !pass) {
        throw new Error('Please enter both email and password, or use Google Sign-In.');
      }
      // Local workspace login NEVER grants verified admin/paid gateway privileges
      const displayName = trimmed.split('@')[0] || 'Workspace User';
      const updatedUser: UserAccount = {
        ...user,
        id: `local-${Date.now()}`,
        name: displayName,
        email: trimmed,
        avatar: '',
        isAuthenticated: true,
        role: 'user',
        plan: 'free',
        lastLoginAt: Date.now(),
        sessionToken: undefined,
      };
      setUser(updatedUser);
      return updatedUser;
    },
    [user]
  );

  const signup = useCallback(
    async (name: string, email: string, pass: string) => {
      const trimmedName = name.trim();
      const trimmedEmail = email.trim();
      if (!trimmedName || !trimmedEmail || !pass) {
        throw new Error('Please fill all required fields.');
      }
      if (pass.length < 6) {
        throw new Error('Password must be at least 6 characters long.');
      }
      const newUser: UserAccount = {
        ...user,
        id: `local-${Date.now()}`,
        name: trimmedName,
        email: trimmedEmail,
        avatar: '',
        isAuthenticated: true,
        role: 'user',
        plan: 'free',
        createdAt: Date.now(),
        lastLoginAt: Date.now(),
        sessionToken: undefined,
      };
      setUser(newUser);
      return newUser;
    },
    [user]
  );

  const guestLogin = useCallback(() => {
    const guestUser: UserAccount = {
      ...DEFAULT_USER,
      id: `guest-${Date.now()}`,
      name: 'Guest Explorer',
      email: 'guest@kyron.ai',
      avatar: '',
      isAuthenticated: true,
      role: 'user',
      plan: 'free',
      lastLoginAt: Date.now(),
    };
    setUser(guestUser);
    return guestUser;
  }, []);

  const logout = useCallback(async () => {
    try {
      await signOutFirebase();
    } catch {}
    setIsFirebaseSignedIn(false);
    setUser({
      ...DEFAULT_USER,
      isAuthenticated: false,
      sessionToken: undefined,
    });
  }, []);

  const updateProfile = useCallback((updates: Partial<UserAccount>) => {
    setUser((prev) => ({
      ...prev,
      ...updates,
    }));
  }, []);

  const updatePrivacySettings = useCallback((updates: Partial<UserAccount>) => {
    setUser((prev) => ({
      ...prev,
      ...updates,
    }));
  }, []);

  const revokeOtherSessions = useCallback(() => {
    setActiveSessions((prev) => prev.filter((s) => s.isCurrent));
  }, []);

  return {
    user,
    isFirebaseSignedIn,
    activeSessions,
    getAuthHeaders,
    loginWithGoogle,
    login,
    signup,
    guestLogin,
    logout,
    updateProfile,
    updatePrivacySettings,
    revokeOtherSessions,
  };
}
