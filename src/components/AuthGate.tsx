import React, { useState, useEffect } from 'react';
import {
  Mail,
  User,
  KeyRound,
  ArrowRight,
  RefreshCw,
  ArrowLeft,
  AlertCircle,
  Loader2,
  Sun,
  Moon,
  Check,
} from 'lucide-react';
import { UserAccount, UserSettings } from '../types';
import { OtpProviderStatusResult, SendOtpResult } from '../hooks/useAuth';
import { KyronLogo } from './KyronLogo';

interface AuthGateProps {
  onGoogleLogin: () => Promise<UserAccount>;
  onSendEmailOtp: (email: string) => Promise<SendOtpResult>;
  onVerifyEmailOtp: (email: string, code: string, name?: string) => Promise<UserAccount>;
  onGuestAccess: () => void;
  needsDisplayNameSetup?: boolean;
  onSaveDisplayName?: (name: string) => Promise<void> | void;
  onSkipDisplayName?: () => void;
  theme?: UserSettings['theme'];
  onToggleTheme?: () => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  onGoogleLogin,
  onSendEmailOtp,
  onVerifyEmailOtp,
  onGuestAccess,
  needsDisplayNameSetup = false,
  onSaveDisplayName,
  onSkipDisplayName,
  theme = 'dark',
  onToggleTheme,
}) => {
  const [authIntent, setAuthIntent] = useState<'signin' | 'signup'>('signin');
  const [step, setStep] = useState<'email' | 'code' | 'display_name'>(
    needsDisplayNameSetup ? 'display_name' : 'email'
  );
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [loadingAction, setLoadingAction] = useState<'google' | 'otp_send' | 'otp_verify' | 'profile' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [otpProviderStatus, setOtpProviderStatus] = useState<OtpProviderStatusResult | null>(null);

  const isLoading = loadingAction !== null;

  useEffect(() => {
    if (needsDisplayNameSetup) {
      setStep('display_name');
      setError(null);
      setInfoMessage(null);
    }
  }, [needsDisplayNameSetup]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  useEffect(() => {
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
  }, []);

  const handleGoogleSignIn = async () => {
    setError(null);
    setInfoMessage(null);
    setLoadingAction('google');
    try {
      await onGoogleLogin();
    } catch (err: any) {
      setError(err?.message || 'Google sign-in was cancelled or blocked.');
    } finally {
      setLoadingAction(null);
    }
  };

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    setLoadingAction('otp_send');
    try {
      const result = await onSendEmailOtp(email);
      setEmail(result.email);
      setResendCooldown(result.resendCooldownSeconds);
      setStep('code');
      setInfoMessage(`We sent a 6-digit code to ${result.email}.`);
    } catch (err: any) {
      if (typeof err?.retryAfterSeconds === 'number') {
        setResendCooldown(err.retryAfterSeconds);
      }
      setError(err?.message || 'Could not send verification code.');
    } finally {
      setLoadingAction(null);
    }
  };

  const handleResendOtp = async () => {
    if (resendCooldown > 0 || isLoading) return;
    setError(null);
    setInfoMessage(null);
    setLoadingAction('otp_send');
    try {
      const result = await onSendEmailOtp(email);
      setResendCooldown(result.resendCooldownSeconds);
      setInfoMessage(`A fresh 6-digit code was sent to ${result.email}.`);
    } catch (err: any) {
      if (typeof err?.retryAfterSeconds === 'number') {
        setResendCooldown(err.retryAfterSeconds);
      }
      setError(err?.message || 'Failed to resend verification code.');
    } finally {
      setLoadingAction(null);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoadingAction('otp_verify');
    try {
      await onVerifyEmailOtp(email, otpCode);
    } catch (err: any) {
      setError(err?.message || 'Invalid verification code.');
    } finally {
      setLoadingAction(null);
    }
  };

  const handleCompleteProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = displayName.trim();
    if (!clean) {
      onSkipDisplayName?.();
      return;
    }
    setError(null);
    setLoadingAction('profile');
    try {
      await onSaveDisplayName?.(clean);
    } catch (err: any) {
      setError(err?.message || 'Unable to save your display name.');
    } finally {
      setLoadingAction(null);
    }
  };

  const isDarkTheme =
    theme === 'dark' ||
    theme === 'midnight' ||
    (theme === 'system' &&
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  return (
    <div className="relative min-h-[100dvh] w-full overflow-x-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col transition-colors duration-200">
      {/* Subtle, restrained architectural gradient field */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_75%_50%_at_50%_-15%,rgba(124,58,237,0.09),transparent)] dark:bg-[radial-gradient(ellipse_75%_50%_at_50%_-15%,rgba(124,58,237,0.16),transparent)]"
      />

      {/* Minimal Top Bar */}
      <header className="relative z-10 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4 shrink-0">
        <KyronLogo size={30} variant="compact" withText={true} animated={false} />

        {onToggleTheme && (
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={isDarkTheme ? 'Switch to light theme' : 'Switch to dark theme'}
            className="min-w-[44px] min-h-[44px] sm:min-w-[40px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:border-slate-300 dark:hover:border-slate-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 cursor-pointer"
          >
            {isDarkTheme ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            <span className="hidden sm:inline text-xs font-medium whitespace-nowrap">
              {isDarkTheme ? 'Light' : 'Dark'}
            </span>
          </button>
        )}
      </header>

      {/* Main Content Grid */}
      <main className="relative z-10 flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 flex items-center justify-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          {/* Desktop Editorial Column */}
          <section className="hidden lg:flex lg:col-span-6 flex-col justify-center pr-6 space-y-8">
            <div className="space-y-4 max-w-lg">
              <p className="text-xs font-medium text-violet-600 dark:text-violet-400 tracking-wide">
                KYRON AI Workspace
              </p>
              <h1
                className="text-4xl xl:text-[2.75rem] font-bold tracking-tight text-slate-900 dark:text-white leading-[1.12] font-display"
                style={{ textWrap: 'balance' }}
              >
                Thoughtful intelligence built for focus and privacy.
              </h1>
              <p className="text-[15px] text-slate-600 dark:text-slate-400 leading-relaxed">
                Continue with a passwordless one-time code or Google to access your private conversations,
                custom instructions, voice preferences, and cross-device history.
              </p>
            </div>

            <div className="max-w-md border-t border-slate-200 dark:border-slate-800/90 divide-y divide-slate-200 dark:divide-slate-800/90">
              <div className="py-3.5 flex items-baseline justify-between gap-4">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-200 whitespace-nowrap">
                  01. Private by default
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400 text-right">
                  Conversations stay isolated to your verified account
                </span>
              </div>
              <div className="py-3.5 flex items-baseline justify-between gap-4">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-200 whitespace-nowrap">
                  02. Passwordless sign-in
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400 text-right">
                  6-digit email verification or Google authentication
                </span>
              </div>
              <div className="py-3.5 flex items-baseline justify-between gap-4">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-200 whitespace-nowrap">
                  03. Unified workspace
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400 text-right">
                  Reasoning, code, research, voice, and studio tools
                </span>
              </div>
            </div>
          </section>

          {/* Auth Card Column */}
          <section className="lg:col-span-6 flex justify-center w-full">
            <div className="w-full max-w-[420px] rounded-2xl bg-white/95 dark:bg-slate-900/90 backdrop-blur-xl border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-[0_18px_48px_-18px_rgba(15,23,42,0.12)] dark:shadow-[0_24px_60px_-20px_rgba(0,0,0,0.7)] transition-colors">
              {step !== 'display_name' && (
                <>
                  {/* Sign in / Create account switcher */}
                  {step === 'email' && (
                    <div
                      role="tablist"
                      aria-label="Authentication mode"
                      className="grid grid-cols-2 p-1 mb-6 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={authIntent === 'signin'}
                        onClick={() => {
                          setAuthIntent('signin');
                          setError(null);
                        }}
                        className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${
                          authIntent === 'signin'
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        Sign in
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={authIntent === 'signup'}
                        onClick={() => {
                          setAuthIntent('signup');
                          setError(null);
                        }}
                        className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${
                          authIntent === 'signup'
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        Create account
                      </button>
                    </div>
                  )}

                  {/* Card Header */}
                  <div className="mb-6">
                    <h2
                      className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white font-display"
                      style={{ textWrap: 'balance' }}
                    >
                      {step === 'code'
                        ? 'Check your email'
                        : authIntent === 'signup'
                        ? 'Create your KYRON AI account'
                        : 'Welcome back'}
                    </h2>
                    <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                      {step === 'code'
                        ? 'Enter the 6-digit verification code sent to your inbox.'
                        : authIntent === 'signup'
                        ? 'Verify your email with a one-time code or continue with Google.'
                        : 'Sign in with Google or a passwordless email verification code.'}
                    </p>
                  </div>
                </>
              )}

              {error && (
                <div
                  role="alert"
                  className="mb-4 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/80 text-rose-800 dark:text-rose-200 text-xs flex items-start gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400 mt-0.5" />
                  <span className="whitespace-pre-line leading-relaxed">{error}</span>
                </div>
              )}

              {infoMessage && (
                <div className="mb-4 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-200 text-xs flex items-start gap-2.5">
                  <Check className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400 mt-0.5" />
                  <span className="leading-relaxed">{infoMessage}</span>
                </div>
              )}

              {step === 'email' && (
                <div className="space-y-4">
                  {/* Passwordless Email OTP Step 1: Email Only */}
                  <form onSubmit={handleRequestOtp} className="space-y-3.5">
                    <div>
                      <label
                        htmlFor="kyron-auth-email"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Email address
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="kyron-auth-email"
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="name@example.com"
                          autoComplete="email"
                          className="w-full min-h-[46px] bg-slate-50 dark:bg-slate-950 border border-slate-300/90 dark:border-slate-800 rounded-xl pl-10 pr-4 py-2.5 text-base sm:text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-violet-600 dark:focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 transition-colors"
                        />
                      </div>
                    </div>

                    {otpProviderStatus && !otpProviderStatus.configured && (
                      <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                        <span className="leading-relaxed">
                          {otpProviderStatus.testingMode
                            ? 'Email OTP is currently in testing mode. Configure Gmail SMTP ('
                            : 'Email OTP requires server Gmail SMTP configuration ('}
                          <span className="font-mono text-[11px]">
                            {otpProviderStatus.missingEnvVars.join(', ') ||
                              'SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM'}
                          </span>
                          ) or sign in with Google below.
                        </span>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={isLoading || !email.trim()}
                      className="w-full min-h-[46px] py-2.5 px-4 bg-slate-900 hover:bg-slate-800 dark:bg-violet-600 dark:hover:bg-violet-500 text-white text-sm font-semibold rounded-xl shadow-sm flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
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

                  {/* Hairline Divider */}
                  <div className="relative py-1">
                    <div className="absolute inset-0 flex items-center">
                      <div className="w-full border-t border-slate-200 dark:border-slate-800" />
                    </div>
                    <div className="relative flex justify-center">
                      <span className="bg-white dark:bg-slate-900 px-3 text-xs text-slate-500 dark:text-slate-400">
                        or
                      </span>
                    </div>
                  </div>

                  {/* Google Authentication */}
                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={isLoading}
                    className="w-full min-h-[46px] py-2.5 px-4 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800/80 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 text-sm font-medium rounded-xl flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
                  >
                    {loadingAction === 'google' ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Connecting to Google...</span>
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

                  <button
                    type="button"
                    onClick={onGuestAccess}
                    disabled={isLoading}
                    className="w-full min-h-[44px] py-2 px-3 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
                  >
                    Continue as Guest
                  </button>
                </div>
              )}

              {step === 'code' && (
                <form onSubmit={handleVerifyOtp} className="space-y-4">
                  <div className="flex items-center justify-between gap-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2.5">
                    <span className="truncate font-mono text-slate-700 dark:text-slate-200">{email}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setStep('email');
                        setOtpCode('');
                        setError(null);
                        setInfoMessage(null);
                      }}
                      className="inline-flex items-center gap-1 text-violet-600 dark:text-violet-400 hover:text-violet-700 dark:hover:text-violet-300 font-semibold shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 rounded"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Change</span>
                    </button>
                  </div>

                  <div>
                    <label
                      htmlFor="kyron-auth-otp"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      6-digit verification code
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="kyron-auth-otp"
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
                        className="w-full min-h-[50px] bg-slate-50 dark:bg-slate-950 border border-slate-300/90 dark:border-slate-800 rounded-xl pl-10 pr-4 py-2.5 text-center font-mono tabular-nums text-lg tracking-[0.35em] text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-600 focus:outline-none focus:border-violet-600 dark:focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 transition-colors"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isLoading || otpCode.length !== 6}
                    className="w-full min-h-[46px] py-2.5 px-4 bg-slate-900 hover:bg-slate-800 dark:bg-violet-600 dark:hover:bg-violet-500 text-white text-sm font-semibold rounded-xl shadow-sm flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
                  >
                    {loadingAction === 'otp_verify' ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Verifying...</span>
                      </>
                    ) : (
                      <>
                        <span>Verify &amp; continue</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>

                  <div className="flex items-center justify-between text-xs pt-1">
                    <span className="text-slate-500 dark:text-slate-400">Expires in 5 minutes</span>
                    <button
                      type="button"
                      disabled={resendCooldown > 0 || isLoading}
                      onClick={handleResendOtp}
                      className="inline-flex items-center gap-1.5 text-violet-600 dark:text-violet-400 hover:text-violet-700 dark:hover:text-violet-300 disabled:text-slate-400 dark:disabled:text-slate-500 font-semibold tabular-nums cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 rounded"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>{resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend code'}</span>
                    </button>
                  </div>
                </form>
              )}

              {step === 'display_name' && (
                <form onSubmit={handleCompleteProfile} className="space-y-4">
                  <div>
                    <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white font-display">
                      Complete your profile
                    </h2>
                    <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                      Add a display name for your KYRON AI workspace. We&apos;ll remember it for future sign-ins.
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="kyron-display-name"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Display name
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="kyron-display-name"
                        type="text"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Your name"
                        maxLength={80}
                        autoFocus
                        className="w-full min-h-[46px] bg-slate-50 dark:bg-slate-950 border border-slate-300/90 dark:border-slate-800 rounded-xl pl-10 pr-4 py-2.5 text-base sm:text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-violet-600 dark:focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 transition-colors"
                      />
                    </div>
                  </div>

                  <div className="space-y-2 pt-1">
                    <button
                      type="submit"
                      disabled={isLoading || !displayName.trim()}
                      className="w-full min-h-[46px] py-2.5 px-4 bg-slate-900 hover:bg-slate-800 dark:bg-violet-600 dark:hover:bg-violet-500 text-white text-sm font-semibold rounded-xl flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
                    >
                      {loadingAction === 'profile' ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Saving...</span>
                        </>
                      ) : (
                        <>
                          <span>Continue to KYRON AI</span>
                          <ArrowRight className="w-4 h-4" />
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={isLoading}
                      onClick={() => onSkipDisplayName?.()}
                      className="w-full min-h-[44px] py-2 px-3 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
                    >
                      Skip for now
                    </button>
                  </div>
                </form>
              )}

              {/* Quiet unboxed footer */}
              <div className="mt-6 pt-4 border-t border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>Passwordless security</span>
                <span aria-hidden="true">·</span>
                <span>Account-isolated chats</span>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};
