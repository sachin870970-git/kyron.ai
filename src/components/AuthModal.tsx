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
  ArrowRight,
  Copy,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import { UserAccount } from '../types';
import { OtpProviderStatusResult, SendOtpResult } from '../hooks/useAuth';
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
  needsDisplayNameSetup?: boolean;
  onSaveDisplayName?: (name: string) => Promise<void> | void;
  onSkipDisplayName?: () => void;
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
  needsDisplayNameSetup = false,
  onSaveDisplayName,
  onSkipDisplayName,
  onLogout,
  onUpdatePrivacySettings,
}) => {
  const isVerifiedUser = isFirebaseSignedIn || user.authMethod === 'email_otp';
  const [mode, setMode] = useState<'otp' | 'profile'>(
    user.isAuthenticated ? 'profile' : 'otp'
  );
  const [otpStep, setOtpStep] = useState<'email' | 'code' | 'display_name'>('email');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [loadingAction, setLoadingAction] = useState<'google' | 'otp_send' | 'otp_verify' | 'profile' | 'verify_email' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [uidCopied, setUidCopied] = useState(false);
  const [otpProviderStatus, setOtpProviderStatus] = useState<OtpProviderStatusResult | null>(null);

  const isLoading = loadingAction !== null;

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  useEffect(() => {
    if (isOpen) {
      setMode(user.isAuthenticated && !needsDisplayNameSetup ? 'profile' : 'otp');
      if (needsDisplayNameSetup) {
        setOtpStep('display_name');
      } else {
        setOtpStep('email');
      }
      setError(null);
      setSuccessMsg(null);
    }
  }, [isOpen, user.isAuthenticated, needsDisplayNameSetup]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    fetch('/api/auth/otp/status', {
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
    })
      .then((res) => {
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        return res.ok && ct.includes('application/json') ? res.json() : null;
      })
      .then((data) => {
        if (!cancelled && data && typeof data.configured === 'boolean') {
          setOtpProviderStatus(data);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleGoogleSignIn = async () => {
    setError(null);
    setLoadingAction('google');
    try {
      await onGoogleLogin();
      setSuccessMsg('Signed in with Google.');
      setMode('profile');
      setTimeout(() => {
        setSuccessMsg(null);
        onClose();
      }, 750);
    } catch (err: any) {
      setError(err?.message || 'Google authentication failed or cancelled.');
    } finally {
      setLoadingAction(null);
    }
  };

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setLoadingAction('otp_send');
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
      setError(
        err?.message ||
          'Unable to send verification code right now. Please try again or use Continue with Google.'
      );
    } finally {
      setLoadingAction(null);
    }
  };

  const handleResendOtp = async () => {
    if (resendCooldown > 0 || isLoading) return;
    setError(null);
    setSuccessMsg(null);
    setLoadingAction('otp_send');
    try {
      const result = await onSendEmailOtp(email);
      setEmail(result.email);
      setResendCooldown(result.resendCooldownSeconds);
      setSuccessMsg(`A fresh verification code was sent to ${result.email}.`);
    } catch (err: any) {
      if (typeof err?.retryAfterSeconds === 'number') {
        setResendCooldown(err.retryAfterSeconds);
      }
      setError(
        err?.message ||
          'Unable to resend verification code right now. Please try again or use Continue with Google.'
      );
    } finally {
      setLoadingAction(null);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setLoadingAction('otp_verify');
    try {
      await onVerifyEmailOtp(email, otpCode);
      setOtpCode('');
      if (!needsDisplayNameSetup) {
        setSuccessMsg('Signed in securely.');
        setOtpStep('email');
        setMode('profile');
        setTimeout(() => {
          setSuccessMsg(null);
          onClose();
        }, 750);
      }
    } catch (err: any) {
      setError(err?.message || 'Invalid verification code.');
    } finally {
      setLoadingAction(null);
    }
  };

  const handleSaveNameStep = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = displayName.trim();
    if (!clean) {
      onSkipDisplayName?.();
      setMode('profile');
      onClose();
      return;
    }
    setError(null);
    setLoadingAction('profile');
    try {
      await onSaveDisplayName?.(clean);
      setMode('profile');
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Could not save display name.');
    } finally {
      setLoadingAction(null);
    }
  };

  const handleCopyUid = () => {
    if (!user.id) return;
    navigator.clipboard?.writeText(user.id).catch(() => {});
    setUidCopied(true);
    setTimeout(() => setUidCopied(false), 1800);
  };

  const accountStatusLabel =
    user.role === 'admin' && isFirebaseSignedIn
      ? 'Owner Admin'
      : isFirebaseSignedIn
      ? 'Google Verified'
      : user.authMethod === 'email_otp'
      ? 'Email OTP Verified'
      : 'Guest Session';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="KYRON AI Account"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/65 backdrop-blur-sm"
    >
      <div className="w-full sm:max-w-[440px] max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-900 border-t sm:border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col">
        {/* Header */}
        <div className="relative px-5 pt-5 pb-4 border-b border-slate-200 dark:border-slate-800/80">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close account modal"
            className="absolute top-3.5 right-3.5 min-w-[44px] min-h-[44px] sm:min-w-[40px] sm:min-h-[40px] flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
          >
            <X className="w-5 h-5" />
          </button>

          <div className="flex items-center gap-3 pr-11">
            <KyronLogo size={36} variant="icon" animated={false} />
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white tracking-tight font-display">
                KYRON AI Account
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {user.isAuthenticated ? accountStatusLabel : 'Sign in or create your workspace'}
              </p>
            </div>
          </div>

          {user.isAuthenticated && otpStep !== 'display_name' && (
            <div className="grid grid-cols-2 gap-1 mt-4 p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setMode('otp');
                  setError(null);
                }}
                className={`min-h-[40px] py-1.5 rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                  mode === 'otp'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Switch Account</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMode('profile');
                  setError(null);
                }}
                className={`min-h-[40px] py-1.5 rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                  mode === 'profile'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <User className="w-3.5 h-3.5" />
                <span>Profile</span>
              </button>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 space-y-4">
          {error && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
            >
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
                    Verify your Firebase email link or sign in with Google to unlock owner Admin controls.
                  </p>
                </div>
              </div>
              {onResendVerificationEmail && (
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={async () => {
                    setError(null);
                    setLoadingAction('verify_email');
                    try {
                      await onResendVerificationEmail();
                      setSuccessMsg('Verification link sent to your Firebase email.');
                    } catch (err: any) {
                      setError(err?.message || 'Unable to send verification link.');
                    } finally {
                      setLoadingAction(null);
                    }
                  }}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold text-xs cursor-pointer disabled:opacity-50"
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

          {mode === 'otp' && otpStep === 'email' && (
            <div className="space-y-4">
              <form onSubmit={handleRequestOtp} className="space-y-3.5">
                <div>
                  <label
                    htmlFor="kyron-modal-email"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Email address
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="kyron-modal-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@example.com"
                      required
                      autoComplete="email"
                      className="w-full min-h-[46px] pl-10 pr-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 focus:border-violet-600 dark:focus:border-violet-500 text-base sm:text-sm text-slate-900 dark:text-white placeholder-slate-400 outline-none"
                    />
                  </div>
                </div>

                {otpProviderStatus && !otpProviderStatus.configured ? (
                  <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                    <p className="leading-relaxed">
                      {otpProviderStatus.testingMode
                        ? 'Email OTP is paused in testing mode. Configure Gmail SMTP ('
                        : 'Email OTP requires Gmail SMTP config ('}
                      <span className="font-mono text-[11px]">
                        {otpProviderStatus.missingEnvVars.join(', ') ||
                          'SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM'}
                      </span>
                      ) or use Continue with Google below.
                    </p>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>Passwordless 6-digit verification code sent to your inbox.</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isLoading || !email.trim()}
                  className="w-full min-h-[46px] py-2.5 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-violet-600 dark:hover:bg-violet-500 text-white font-semibold text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
                >
                  {loadingAction === 'otp_send' ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Sending code...</span>
                    </>
                  ) : (
                    <>
                      <span>Send verification code</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>

              {!isFirebaseSignedIn && (
                <>
                  <div className="relative py-1">
                    <div className="absolute inset-0 flex items-center">
                      <div className="w-full border-t border-slate-200 dark:border-slate-800" />
                    </div>
                    <div className="relative flex justify-center">
                      <span className="bg-white dark:bg-slate-900 px-3 text-xs text-slate-500">
                        or
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={isLoading}
                    className="w-full min-h-[46px] py-2.5 px-4 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800/80 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-xl font-medium text-sm flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {loadingAction === 'google' ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Connecting...</span>
                      </>
                    ) : (
                      <>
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
                      </>
                    )}
                  </button>
                </>
              )}
            </div>
          )}

          {mode === 'otp' && otpStep === 'code' && (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div className="flex items-center justify-between text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2.5">
                <span className="truncate font-mono text-slate-700 dark:text-slate-200">{email}</span>
                <button
                  type="button"
                  onClick={() => {
                    setOtpStep('email');
                    setOtpCode('');
                    setError(null);
                  }}
                  className="text-violet-600 dark:text-violet-400 font-semibold flex items-center gap-1 shrink-0 ml-2 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Change</span>
                </button>
              </div>

              <div>
                <label
                  htmlFor="kyron-modal-otp"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  6-digit verification code
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="kyron-modal-otp"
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
                    className="w-full min-h-[50px] pl-10 pr-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 focus:border-violet-600 text-center font-mono tabular-nums text-lg tracking-[0.35em] text-slate-900 dark:text-white outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoading || otpCode.length !== 6}
                className="w-full min-h-[46px] py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-violet-600 dark:hover:bg-violet-500 text-white font-semibold text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {loadingAction === 'otp_verify' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Verifying...</span>
                  </>
                ) : (
                  <span>Verify &amp; sign in</span>
                )}
              </button>

              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Expires in 5 minutes</span>
                <button
                  type="button"
                  disabled={resendCooldown > 0 || isLoading}
                  onClick={handleResendOtp}
                  className="flex items-center gap-1 text-violet-600 dark:text-violet-400 disabled:text-slate-400 font-semibold tabular-nums cursor-pointer disabled:cursor-not-allowed"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend code'}</span>
                </button>
              </div>
            </form>
          )}

          {mode === 'otp' && otpStep === 'display_name' && (
            <form onSubmit={handleSaveNameStep} className="space-y-4">
              <div>
                <h4 className="text-base font-bold text-slate-900 dark:text-white font-display">
                  Choose a display name
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Set how your name appears in KYRON AI. You won&apos;t be asked again.
                </p>
              </div>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Your name"
                  maxLength={80}
                  autoFocus
                  className="w-full min-h-[46px] pl-10 pr-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 focus:border-violet-600 text-base sm:text-sm text-slate-900 dark:text-white outline-none"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onSkipDisplayName?.();
                    setMode('profile');
                    onClose();
                  }}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  Skip
                </button>
                <button
                  type="submit"
                  disabled={isLoading || !displayName.trim()}
                  className="flex-1 min-h-[44px] rounded-xl bg-slate-900 dark:bg-violet-600 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  Save &amp; continue
                </button>
              </div>
            </form>
          )}

          {mode === 'profile' && user.isAuthenticated && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-full bg-slate-900 dark:bg-violet-600 flex items-center justify-center text-white font-bold text-lg overflow-hidden shrink-0">
                  {user.avatar ? (
                    <img src={user.avatar} alt={user.name} className="w-full h-full object-cover" />
                  ) : (
                    user.name.charAt(0).toUpperCase()
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white truncate">{user.name}</h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {user.email || 'Guest Session'} ·{' '}
                    <span className={isVerifiedUser ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-amber-600 dark:text-amber-400 font-medium'}>
                      {accountStatusLabel}
                    </span>
                  </p>
                  {user.id && !user.id.startsWith('guest') && (
                    <button
                      type="button"
                      onClick={handleCopyUid}
                      className="mt-1 inline-flex items-center gap-1 text-[11px] font-mono text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                      title="Copy verified user ID"
                    >
                      <span className="truncate max-w-[200px]">UID: {user.id}</span>
                      <Copy className="w-3 h-3 shrink-0" />
                      {uidCopied && <span className="text-emerald-600 dark:text-emerald-400">Copied</span>}
                    </button>
                  )}
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-slate-950">
                <label className="flex items-center justify-between p-3.5 min-h-[56px] gap-3 cursor-pointer">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Smartphone className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                    <div className="min-w-0">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white block">
                        Two-Factor Preference
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 block truncate">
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
                    className="w-5 h-5 accent-violet-600 cursor-pointer shrink-0"
                  />
                </label>

                <label className="flex items-center justify-between p-3.5 min-h-[56px] gap-3 cursor-pointer">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Sparkles className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                    <div className="min-w-0">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white block">
                        Ephemeral Incognito Mode
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 block truncate">
                        Skip saving personal memories
                      </span>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={user.incognitoMode}
                    onChange={(e) => onUpdatePrivacySettings({ incognitoMode: e.target.checked })}
                    className="w-5 h-5 accent-violet-600 cursor-pointer shrink-0"
                  />
                </label>
              </div>

              <button
                type="button"
                onClick={() => {
                  onLogout();
                  setMode('otp');
                  setOtpStep('email');
                  setSuccessMsg('Signed out.');
                  setTimeout(() => setSuccessMsg(null), 1000);
                }}
                className="w-full min-h-[44px] py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 hover:bg-rose-100 dark:hover:bg-rose-950/50 text-rose-700 dark:text-rose-300 text-xs font-semibold transition-colors cursor-pointer"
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
