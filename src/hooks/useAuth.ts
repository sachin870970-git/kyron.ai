import { useState, useEffect, useCallback } from 'react';
import { UserAccount, AuthSession } from '../types';
import {
  subscribeFirebaseAuth,
  signInWithGooglePopup,
  signOutFirebase,
  getFreshIdToken,
  syncFirebaseUserProfileToFirestore,
  sendOwnerVerificationEmail,
} from '../lib/firebase';
import { parseOtpSendResponse, parseOtpVerifyResponse } from '../utils/otp-response';

export { parseOtpSendResponse, parseOtpVerifyResponse };

const STORAGE_KEY_AUTH_USER = 'ultimate_ai_auth_user_v3';
const STORAGE_KEY_AUTH_SESSIONS = 'ultimate_ai_auth_sessions_v2';
const STORAGE_KEY_OTP_TOKEN = 'kyron_otp_session_token_v1';

export interface SendOtpResult {
  email: string;
  expiresInSeconds: number;
  resendCooldownSeconds: number;
  provider: string;
}

export interface OtpProviderStatusResult {
  configured: boolean;
  provider: string | null;
  smtpConfigured?: boolean;
  resendFallbackConfigured?: boolean;
  tlsEnforced?: boolean;
  fromDomain?: string | null;
  testingMode?: boolean;
  senderPermittedForAllRecipients?: boolean;
  providerMode?: string | null;
  missingEnvVars: string[];
  sessionSecretConfigured?: boolean;
  warnings?: string[];
}

export const DEFAULT_USER: UserAccount = {
  id: 'guest',
  name: 'Guest Explorer',
  email: '',
  avatar: '',
  role: 'user',
  plan: 'free',
  isAuthenticated: false,
  authMethod: 'guest',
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

function readStoredOtpToken(): string | null {
  try {
    const t = localStorage.getItem(STORAGE_KEY_OTP_TOKEN);
    return t && t.startsWith('kyron_otp_v1.') ? t : null;
  } catch {
    return null;
  }
}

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
        // Never restore unverified admin/pro privileges from localStorage — server confirms role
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

  const [isAuthInitializing, setIsAuthInitializing] = useState(true);
  const [isFirebaseSignedIn, setIsFirebaseSignedIn] = useState(false);
  const [isEmailVerified, setIsEmailVerified] = useState(false);
  const [ownerVerificationRequired, setOwnerVerificationRequired] = useState(false);
  const [needsDisplayNameSetup, setNeedsDisplayNameSetup] = useState(false);

  const [activeSessions, setActiveSessions] = useState<AuthSession[]>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY_AUTH_SESSIONS);
      if (stored) return JSON.parse(stored);
    } catch {}
    return INITIAL_SESSIONS;
  });

  const getAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const fbToken = await getFreshIdToken(false).catch(() => null);
    if (fbToken) {
      return { Authorization: `Bearer ${fbToken}` };
    }
    const otpToken = readStoredOtpToken();
    if (otpToken) {
      return { Authorization: `Bearer ${otpToken}` };
    }
    return {};
  }, []);

  const syncSessionFromServer = useCallback(async (tokenOverride?: string | null) => {
    try {
      const headers: Record<string, string> = {};
      if (tokenOverride) {
        headers.Authorization = `Bearer ${tokenOverride}`;
      } else {
        const authHdrs = await getAuthHeaders();
        Object.assign(headers, authHdrs);
      }
      const res = await fetch('/api/auth/session', {
        headers,
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok || !contentType.includes('application/json')) return null;
      const data = await res.json();
      if (data?.authenticated && data.user) {
        const serverIsAdmin = Boolean(
          data.user.isAdmin &&
            data.user.authMethod === 'firebase' &&
            data.user.emailVerified === true
        );
        setIsEmailVerified(Boolean(data.user.emailVerified));
        setOwnerVerificationRequired(Boolean(data.user.ownerVerificationRequired));
        setUser((prev) => ({
          ...prev,
          id: data.user.uid || prev.id,
          name: data.user.name || prev.name || 'KYRON User',
          email: data.user.email || prev.email,
          role: serverIsAdmin ? 'admin' : 'user',
          isAuthenticated: true,
          authMethod: data.user.authMethod === 'firebase' ? 'firebase' : 'email_otp',
          lastLoginAt: Date.now(),
        }));
        return data.user;
      }
      // Server explicitly confirmed no valid session exists: clear stale OTP/Firebase auth state
      setOwnerVerificationRequired(false);
      try {
        localStorage.removeItem(STORAGE_KEY_OTP_TOKEN);
      } catch {}
      setUser((prev) => {
        if (prev.authMethod === 'guest' && prev.isAuthenticated) {
          return prev;
        }
        return {
          ...DEFAULT_USER,
          isAuthenticated: false,
          authMethod: 'guest',
          role: 'user',
          sessionToken: undefined,
        };
      });
      return null;
    } catch {
      return null;
    }
  }, [getAuthHeaders]);

  // Subscribe to real Firebase Auth state + resolve owner Admin strictly via server
  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeFirebaseAuth(async (fbUser) => {
      try {
        if (fbUser) {
          setIsFirebaseSignedIn(true);
          setIsEmailVerified(Boolean(fbUser.emailVerified));
          try {
            localStorage.removeItem(STORAGE_KEY_OTP_TOKEN);
          } catch {}
          const email = fbUser.email || '';
          const token = await getFreshIdToken(false).catch(() => null);

          setUser((prev) => ({
            ...prev,
            id: fbUser.uid,
            name: fbUser.displayName || email.split('@')[0] || 'KYRON User',
            email,
            avatar: fbUser.photoURL || '',
            role: 'user', // Always default to 'user'; server /api/auth/session confirms owner Admin
            isAuthenticated: true,
            authMethod: 'firebase',
            lastLoginAt: Date.now(),
            sessionToken: token || undefined,
          }));

          if (token) {
            await syncSessionFromServer(token);
          }
          void syncFirebaseUserProfileToFirestore(fbUser).catch(() => {});
        } else {
          setIsFirebaseSignedIn(false);
          setIsEmailVerified(false);
          setOwnerVerificationRequired(false);
          const otpToken = readStoredOtpToken();
          await syncSessionFromServer(otpToken);
        }
      } finally {
        if (active) {
          setIsAuthInitializing(false);
        }
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [syncSessionFromServer]);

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

  const loginWithGoogle = useCallback(async () => {
    const fbUser = await signInWithGooglePopup();
    const email = fbUser.email || '';
    const token = await fbUser.getIdToken();
    try {
      localStorage.removeItem(STORAGE_KEY_OTP_TOKEN);
    } catch {}
    setIsFirebaseSignedIn(true);
    setIsEmailVerified(Boolean(fbUser.emailVerified));
    setNeedsDisplayNameSetup(false);

    const serverUser = await syncSessionFromServer(token);
    const isServerAdmin = Boolean(
      serverUser?.isAdmin &&
        serverUser?.authMethod === 'firebase' &&
        serverUser?.emailVerified === true
    );

    const updatedUser: UserAccount = {
      ...user,
      id: fbUser.uid,
      name: fbUser.displayName || email.split('@')[0] || 'KYRON User',
      email,
      avatar: fbUser.photoURL || '',
      isAuthenticated: true,
      authMethod: 'firebase',
      role: isServerAdmin ? 'admin' : 'user',
      plan: 'free',
      lastLoginAt: Date.now(),
      sessionToken: token,
    };
    setUser(updatedUser);
    void syncFirebaseUserProfileToFirestore(fbUser).catch(() => {});
    return updatedUser;
  }, [user, syncSessionFromServer]);

  const getEmailOtpStatus = useCallback(async (): Promise<OtpProviderStatusResult | null> => {
    try {
      const res = await fetch('/api/auth/otp/status', {
        headers: { Accept: 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok || !contentType.includes('application/json')) return null;
      const data = await res.json();
      if (!data || typeof data.configured !== 'boolean') return null;
      return {
        configured: Boolean(data.configured),
        provider: typeof data.provider === 'string' ? data.provider : null,
        smtpConfigured: Boolean(data.smtpConfigured),
        resendFallbackConfigured: Boolean(data.resendFallbackConfigured),
        tlsEnforced: Boolean(data.tlsEnforced),
        fromDomain: typeof data.fromDomain === 'string' ? data.fromDomain : null,
        testingMode: Boolean(data.testingMode),
        senderPermittedForAllRecipients:
          typeof data.senderPermittedForAllRecipients === 'boolean'
            ? data.senderPermittedForAllRecipients
            : undefined,
        providerMode: typeof data.providerMode === 'string' ? data.providerMode : null,
        missingEnvVars: Array.isArray(data.missingEnvVars) ? data.missingEnvVars : [],
        sessionSecretConfigured: Boolean(data.sessionSecretConfigured),
        warnings: Array.isArray(data.warnings) ? data.warnings : [],
      };
    } catch {
      return null;
    }
  }, []);

  const sendEmailOtp = useCallback(async (email: string): Promise<SendOtpResult> => {
    const trimmed = email.trim().toLowerCase();
    let res: Response;
    try {
      res = await fetch('/api/auth/otp/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify({ email: trimmed }),
      });
    } catch {
      const err: any = new Error(
        'Network error while reaching the verification server. Check your connection and try again, or use Continue with Google.'
      );
      err.code = 'OTP_NETWORK_ERROR';
      throw err;
    }

    const rawText = await res.text().catch(() => '');
    return parseOtpSendResponse({
      ok: res.ok,
      status: res.status,
      contentType: res.headers.get('content-type') || '',
      redirected: res.redirected,
      rawText,
      fallbackEmail: trimmed,
    });
  }, []);

  const verifyEmailOtp = useCallback(
    async (email: string, code: string, name?: string): Promise<UserAccount> => {
      let res: Response;
      try {
        res = await fetch('/api/auth/otp/verify', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          credentials: 'same-origin',
          cache: 'no-store',
          body: JSON.stringify({
            email: email.trim().toLowerCase(),
            code: code.trim(),
            name: name?.trim() || undefined,
          }),
        });
      } catch {
        const err: any = new Error(
          'Network error while verifying your code. Please check your connection and try again.'
        );
        err.code = 'OTP_NETWORK_ERROR';
        throw err;
      }

      const rawText = await res.text().catch(() => '');
      const data = parseOtpVerifyResponse({
        ok: res.ok,
        status: res.status,
        contentType: res.headers.get('content-type') || '',
        redirected: res.redirected,
        rawText,
      });

      try {
        localStorage.setItem(STORAGE_KEY_OTP_TOKEN, data.sessionToken);
      } catch {}

      const updatedUser: UserAccount = {
        ...user,
        id: data.user.uid,
        name: data.user.name || email.split('@')[0] || 'KYRON User',
        email: data.user.email,
        avatar: '',
        isAuthenticated: true,
        authMethod: 'email_otp',
        role: 'user', // Email OTP never elevates to owner Admin
        plan: 'free',
        lastLoginAt: Date.now(),
        sessionToken: data.sessionToken,
      };
      setIsEmailVerified(true);
      setNeedsDisplayNameSetup(Boolean(data.needsDisplayName && !name?.trim()));
      setUser(updatedUser);
      try {
        localStorage.setItem(STORAGE_KEY_AUTH_USER, JSON.stringify(updatedUser));
      } catch {}
      return updatedUser;
    },
    [user]
  );

  const saveDisplayName = useCallback(
    async (displayName: string) => {
      const cleanName = displayName.trim().slice(0, 80);
      if (!cleanName) return;
      try {
        const headers = await getAuthHeaders();
        const res = await fetch('/api/auth/profile', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            ...headers,
          },
          credentials: 'same-origin',
          body: JSON.stringify({ displayName: cleanName }),
        });
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (res.ok && ct.includes('application/json')) {
          const data = await res.json();
          if (typeof data?.sessionToken === 'string' && data.sessionToken.startsWith('kyron_otp_v1.')) {
            try {
              localStorage.setItem(STORAGE_KEY_OTP_TOKEN, data.sessionToken);
            } catch {}
          }
        }
      } catch {}
      setNeedsDisplayNameSetup(false);
      setUser((prev) => ({
        ...prev,
        name: cleanName,
      }));
    },
    [getAuthHeaders]
  );

  const dismissDisplayNameSetup = useCallback(() => {
    setNeedsDisplayNameSetup(false);
  }, []);

  const guestLogin = useCallback(() => {
    setNeedsDisplayNameSetup(false);
    try {
      localStorage.removeItem(STORAGE_KEY_OTP_TOKEN);
    } catch {}
    const guestUser: UserAccount = {
      ...DEFAULT_USER,
      id: `guest-${Date.now()}`,
      name: 'Guest Explorer',
      email: '',
      avatar: '',
      isAuthenticated: true,
      authMethod: 'guest',
      role: 'user',
      plan: 'free',
      lastLoginAt: Date.now(),
    };
    setUser(guestUser);
    return guestUser;
  }, []);

  const logout = useCallback(async () => {
    setNeedsDisplayNameSetup(false);
    try {
      localStorage.removeItem(STORAGE_KEY_OTP_TOKEN);
    } catch {}
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    } catch {}
    try {
      await signOutFirebase();
    } catch {}
    setIsFirebaseSignedIn(false);
    setIsEmailVerified(false);
    setOwnerVerificationRequired(false);
    setUser({
      ...DEFAULT_USER,
      isAuthenticated: false,
      authMethod: 'guest',
      role: 'user',
      sessionToken: undefined,
    });
  }, []);

  const resendVerificationEmail = useCallback(async () => {
    await sendOwnerVerificationEmail();
  }, []);

  const updateProfile = useCallback((updates: Partial<UserAccount>) => {
    setUser((prev) => {
      const {
        role: _ignoredRole,
        email: _ignoredEmail,
        id: _ignoredId,
        authMethod: _ignoredAuthMethod,
        plan: _ignoredPlan,
        isAuthenticated: _ignoredAuth,
        sessionToken: _ignoredToken,
        ...safeUpdates
      } = updates;
      return {
        ...prev,
        ...safeUpdates,
      };
    });
  }, []);

  const updatePrivacySettings = useCallback((updates: Partial<UserAccount>) => {
    setUser((prev) => {
      const {
        role: _ignoredRole,
        email: _ignoredEmail,
        id: _ignoredId,
        authMethod: _ignoredAuthMethod,
        plan: _ignoredPlan,
        isAuthenticated: _ignoredAuth,
        sessionToken: _ignoredToken,
        ...safeUpdates
      } = updates;
      return {
        ...prev,
        ...safeUpdates,
      };
    });
  }, []);

  const revokeOtherSessions = useCallback(() => {
    setActiveSessions((prev) => prev.filter((s) => s.isCurrent));
  }, []);

  const isAccountAuthenticated = Boolean(
    user.isAuthenticated && (isFirebaseSignedIn || user.authMethod === 'email_otp')
  );

  return {
    user,
    isAuthInitializing,
    isFirebaseSignedIn,
    isEmailVerified,
    ownerVerificationRequired,
    isVerifiedAccount: isAccountAuthenticated,
    isAccountAuthenticated,
    needsDisplayNameSetup,
    activeSessions,
    getAuthHeaders,
    syncSessionFromServer,
    loginWithGoogle,
    getEmailOtpStatus,
    sendEmailOtp,
    verifyEmailOtp,
    saveDisplayName,
    dismissDisplayNameSetup,
    resendVerificationEmail,
    guestLogin,
    logout,
    updateProfile,
    updatePrivacySettings,
    revokeOtherSessions,
  };
}
