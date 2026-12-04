import React, { useState, useEffect } from 'react';
import {
  X,
  Mail,
  User,
  ShieldCheck,
  Check,
  LogIn,
  KeyRound,
  Sparkles,
  Smartphone,
  RefreshCw,
  ArrowLeft,
  Copy,
  AlertCircle,
} from 'lucide-react';
import { UserAccount } from '../types';
import { SendOtpResult } from '../hooks/useAuth';
import { KyronLogo } from './KyronLogo';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: UserAccount;
  isFirebaseSignedIn?: boolean;
  ownerVerificationRequired?: boolean;
  onResendVerificationEmail?: () => Promise<void>;
  onGoogleLogin: () => Promise<UserAccount>;
  onSendEmailOtp: (email: string) => Promise<SendOtpResult>;
  onVerifyEmailOtp: (email: string, code: string, name?: string) => Promise<UserAccount>;
  onLogout: () => void;
  onUpdatePrivacySettings: (updates: Partial<UserAccount>) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  user,
  isFirebaseSignedIn = false,
  ownerVerificationRequired = false,
  onResendVerificationEmail,
  onGoogleLogin,
  onSendEmailOtp,
  onVerifyEmailOtp,
  onLogout,
  onUpdatePrivacySettings,
}) => {
  const isVerifiedUser = isFirebaseSignedIn || user.authMethod === 'email_otp';
  const [mode, setMode] = useState<'otp' | 'profile'>(
    user.isAuthenticated ? 'profile' : 'otp'
  );
  const [otpStep, setOtpStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [uidCopied, setUidCopied] = useState(false);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  if (!isOpen) return null;

  const handleGoogleSignIn = async () => {
    setError(null);
    setIsLoading(true);
    try {
      await onGoogleLogin();
      setSuccessMsg('Signed in with Google! Credits, billing & voice settings synced.');
      setMode('profile');
      setTimeout(() => {
        setSuccessMsg(null);
        onClose();
      }, 900);
    } catch (err: any) {
      setError(err?.message || 'Google authentication failed or cancelled.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setIsLoading(true);
    try {
      const result = await onSendEmailOtp(email);
      setEmail(result.email);
      setResendCooldown(result.resendCooldownSeconds);
      setOtpStep('code');
      setSuccessMsg(`Verification code sent to ${result.email}.`);
    } catch (err: any) {
      if (typeof err?.retryAfterSeconds === 'number') {
        setResendCooldown(err.retryAfterSeconds);
      }
      setError(err?.message || 'Unable to send verification code.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setIsLoading(true);
    try {
      await onVerifyEmailOtp(email, otpCode, name);
      setSuccessMsg('Email verified! Signed in securely.');
      setOtpStep('email');
      setOtpCode('');
      setMode('profile');
      setTimeout(() => {
        setSuccessMsg(null);
        onClose();
      }, 900);
    } catch (err: any) {
      setError(err?.message || 'Invalid verification code.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleCopyUid = () => {
    if (!user.id) return;
    navigator.clipboard?.writeText(user.id).catch(() => {});
    setUidCopied(true);
    setTimeout(() => setUidCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-md">
      <div className="w-full max-w-md max-h-[92dvh] overflow-y-auto rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col">
        {/* Header */}
        <div className="relative p-5 sm:p-6 border-b border-slate-200 dark:border-slate-800/80 bg-slate-50 dark:bg-gradient-to-r dark:from-violet-950/50 dark:via-slate-900 dark:to-slate-900">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="absolute top-4 right-4 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>

          <div className="flex items-center gap-3 pr-10">
            <KyronLogo size={40} variant="icon" animated={false} />
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
                KYRON AI Account
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Google &amp; Email OTP verified identity
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 mt-4 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setMode('otp');
                setError(null);
              }}
              className={`flex-1 min-h-[38px] py-1.5 rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                mode === 'otp'
                  ? 'bg-violet-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Email / Google</span>
            </button>

            {user.isAuthenticated && (
              <button
                type="button"
                onClick={() => {
                  setMode('profile');
                  setError(null);
                }}
                className={`flex-1 min-h-[38px] py-1.5 rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                  mode === 'profile'
                    ? 'bg-violet-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <User className="w-3.5 h-3.5" />
                <span>Account</span>
              </button>
            )}
          </div>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="whitespace-pre-line leading-relaxed">{error}</span>
            </div>
          )}

          {ownerVerificationRequired && (
            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-700/50 text-xs text-amber-800 dark:text-amber-200 space-y-2">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-amber-500 mt-0.5" />
                <div>
                  <p className="font-semibold">Owner Email Verification Required</p>
                  <p className="text-[11px] opacity-90 mt-0.5 leading-relaxed">
                    Your Firebase email is not marked verified yet, so Admin controls stay locked. Verify your inbox link (or sign in via Google Sign-In) and refresh your session.
                  </p>
                </div>
              </div>
              {onResendVerificationEmail && (
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={async () => {
                    setError(null);
                    setIsLoading(true);
                    try {
                      await onResendVerificationEmail();
                      setSuccessMsg('Verification link sent to your Firebase email. Open the link, then sign out and back in.');
                    } catch (err: any) {
                      setError(err?.message || 'Unable to send verification link.');
                    } finally {
                      setIsLoading(false);
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold text-[11px] cursor-pointer disabled:opacity-50"
                >
                  Send Firebase Verification Email
                </button>
              )}
            </div>
          )}

          {successMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2 font-medium">
              <Check className="w-4 h-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {!isFirebaseSignedIn && mode === 'otp' && (
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={isLoading}
              className="w-full min-h-[44px] py-2.5 px-4 bg-white dark:bg-slate-100 hover:bg-slate-100 text-slate-900 border border-slate-300 rounded-xl font-bold text-xs shadow flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.1.74-2.51 1.18-4.22 1.18-3.25 0-6-2.19-6.98-5.14H1.01v3.14C3.05 21.2 7.21 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.02 14.03a7.17 7.17 0 0 1 0-4.06V6.83H1.01a11.98 11.98 0 0 0 0 10.34l4.01-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.29 0 12 0 7.21 0 3.05 2.8 1.01 6.83l4.01 3.14C6 6.94 8.75 4.75 12 4.75Z"
                />
              </svg>
              <span>Continue with Google</span>
            </button>
          )}

          {mode === 'otp' && (
            otpStep === 'email' ? (
              <form onSubmit={handleRequestOtp} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Display Name <span className="text-slate-400">(optional)</span>
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your name"
                      maxLength={80}
                      className="w-full min-h-[44px] pl-10 pr-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus:border-violet-500 text-sm sm:text-xs text-slate-900 dark:text-white placeholder-slate-400 outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Email Address for One-Time Code
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@example.com"
                      required
                      className="w-full min-h-[44px] pl-10 pr-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus:border-violet-500 text-sm sm:text-xs text-slate-900 dark:text-white placeholder-slate-400 outline-none"
                    />
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400 flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                  <span>We send a real 6-digit one-time verification code to your inbox. No password required.</span>
                </div>

                <button
                  type="submit"
                  disabled={isLoading || !email.trim()}
                  className="w-full min-h-[44px] py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {isLoading ? (
                    <span>Sending Code...</span>
                  ) : (
                    <>
                      <Mail className="w-4 h-4" />
                      <span>Send Verification Code</span>
                    </>
                  )}
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtp} className="space-y-3.5">
                <div className="flex items-center justify-between text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2">
                  <span className="truncate font-mono text-slate-700 dark:text-slate-200">{email}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setOtpStep('email');
                      setOtpCode('');
                      setError(null);
                    }}
                    className="text-violet-600 dark:text-cyan-400 font-semibold flex items-center gap-1 shrink-0 ml-2 cursor-pointer"
                  >
                    <ArrowLeft className="w-3 h-3" />
                    <span>Change</span>
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    6-Digit Verification Code
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      required
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="000000"
                      autoFocus
                      className="w-full min-h-[48px] pl-10 pr-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus:border-violet-500 text-center font-mono text-lg tracking-[0.35em] text-slate-900 dark:text-white outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isLoading || otpCode.length !== 6}
                  className="w-full min-h-[44px] py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {isLoading ? <span>Verifying...</span> : <span>Verify &amp; Sign In</span>}
                </button>

                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>Expires in 5 mins</span>
                  <button
                    type="button"
                    disabled={resendCooldown > 0 || isLoading}
                    onClick={handleRequestOtp}
                    className="flex items-center gap-1 text-violet-600 dark:text-cyan-400 disabled:text-slate-400 font-semibold cursor-pointer disabled:cursor-not-allowed"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>{resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend Code'}</span>
                  </button>
                </div>
              </form>
            )
          )}

          {mode === 'profile' && user.isAuthenticated && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-violet-600 to-cyan-500 flex items-center justify-center text-white font-bold text-lg overflow-hidden shrink-0">
                  {user.avatar ? (
                    <img src={user.avatar} alt={user.name} className="w-full h-full object-cover" />
                  ) : (
                    user.name.charAt(0).toUpperCase()
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white truncate">{user.name}</h4>
                    <span
                      className={`text-[10px] font-mono px-2 py-0.5 rounded-md border font-semibold ${
                        isVerifiedUser
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                      }`}
                    >
                      {user.role === 'admin' && isFirebaseSignedIn
                        ? 'OWNER ADMIN'
                        : isFirebaseSignedIn
                        ? 'GOOGLE VERIFIED'
                        : user.authMethod === 'email_otp'
                        ? 'EMAIL OTP'
                        : 'GUEST'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5 truncate">
                    {user.email || 'Guest Session'}
                  </p>
                  {user.id && !user.id.startsWith('guest') && (
                    <button
                      type="button"
                      onClick={handleCopyUid}
                      className="mt-1 inline-flex items-center gap-1 text-[10px] font-mono text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                      title="Copy verified user ID"
                    >
                      <span className="truncate max-w-[190px]">UID: {user.id}</span>
                      <Copy className="w-2.5 h-2.5 shrink-0" />
                      {uidCopied && <span className="text-emerald-500">Copied</span>}
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-2.5">
                    <Smartphone className="w-4 h-4 text-violet-500 shrink-0" />
                    <div>
                      <span className="text-xs font-semibold text-slate-900 dark:text-white block">
                        Two-Factor Preference
                      </span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">
                        Extra verification lock
                      </span>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={user.twoFactorEnabled}
                    onChange={(e) =>
                      onUpdatePrivacySettings({ twoFactorEnabled: e.target.checked })
                    }
                    className="w-5 h-5 accent-violet-600 cursor-pointer"
                  />
                </div>

                <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-2.5">
                    <Sparkles className="w-4 h-4 text-cyan-500 shrink-0" />
                    <div>
                      <span className="text-xs font-semibold text-slate-900 dark:text-white block">
                        Ephemeral Incognito Mode
                      </span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">
                        Skip saving conversations locally
                      </span>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={user.incognitoMode}
                    onChange={(e) => onUpdatePrivacySettings({ incognitoMode: e.target.checked })}
                    className="w-5 h-5 accent-violet-600 cursor-pointer"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  onLogout();
                  setMode('otp');
                  setSuccessMsg('Signed out.');
                  setTimeout(() => setSuccessMsg(null), 1200);
                }}
                className="w-full min-h-[44px] py-2.5 rounded-xl bg-rose-50 dark:bg-slate-950 border border-rose-200 dark:border-rose-800/60 hover:bg-rose-100 dark:hover:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-semibold transition-all cursor-pointer"
              >
                Sign Out
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
