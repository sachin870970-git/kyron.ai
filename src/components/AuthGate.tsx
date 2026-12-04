import React, { useState, useEffect } from 'react';
import {
  Mail,
  User,
  KeyRound,
  ArrowRight,
  ShieldCheck,
  Globe,
  RefreshCw,
  ArrowLeft,
  AlertCircle,
} from 'lucide-react';
import { UserAccount } from '../types';
import { SendOtpResult } from '../hooks/useAuth';
import { KyronLogo } from './KyronLogo';
import { CosmicCometBackground } from './CosmicCometBackground';

interface AuthGateProps {
  onGoogleLogin: () => Promise<UserAccount>;
  onSendEmailOtp: (email: string) => Promise<SendOtpResult>;
  onVerifyEmailOtp: (email: string, code: string, name?: string) => Promise<UserAccount>;
  onGuestAccess: () => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  onGoogleLogin,
  onSendEmailOtp,
  onVerifyEmailOtp,
  onGuestAccess,
}) => {
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const handleGoogleSignIn = async () => {
    setError(null);
    setInfoMessage(null);
    setIsLoading(true);
    try {
      await onGoogleLogin();
    } catch (err: any) {
      setError(err?.message || 'Google sign-in was cancelled or blocked.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    setIsLoading(true);
    try {
      const result = await onSendEmailOtp(email);
      setEmail(result.email);
      setResendCooldown(result.resendCooldownSeconds);
      setStep('code');
      setInfoMessage(`A 6-digit verification code was sent to ${result.email}.`);
    } catch (err: any) {
      if (typeof err?.retryAfterSeconds === 'number') {
        setResendCooldown(err.retryAfterSeconds);
      }
      setError(err?.message || 'Could not send verification code.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (resendCooldown > 0 || isLoading) return;
    setError(null);
    setInfoMessage(null);
    setIsLoading(true);
    try {
      const result = await onSendEmailOtp(email);
      setResendCooldown(result.resendCooldownSeconds);
      setInfoMessage(`A fresh 6-digit verification code was sent to ${result.email}.`);
    } catch (err: any) {
      if (typeof err?.retryAfterSeconds === 'number') {
        setResendCooldown(err.retryAfterSeconds);
      }
      setError(err?.message || 'Failed to resend verification code.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsLoading(true);
    try {
      await onVerifyEmailOtp(email, otpCode, name);
    } catch (err: any) {
      setError(err?.message || 'Invalid verification code.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <CosmicCometBackground
      showIntroSplash={false}
      className="flex flex-col justify-center items-center px-4 py-6 select-none"
    >
      <div className="w-full max-w-md bg-slate-900/92 border border-slate-800/90 rounded-3xl p-5 sm:p-8 shadow-2xl backdrop-blur-2xl relative z-10">
        {/* Brand Header */}
        <div className="text-center mb-5 flex flex-col items-center">
          <div className="mb-3">
            <KyronLogo size={60} variant="icon" animated={true} />
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight font-display">
            KYRON AI
          </h1>
          <p className="text-xs text-slate-400 mt-1 max-w-xs mx-auto">
            Sign in with Google or a verified one-time email code to sync your workspace, or explore as a guest.
          </p>
        </div>

        {/* Primary Verified Google Sign-In */}
        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={isLoading}
          className="w-full min-h-[44px] py-2.5 px-4 bg-white hover:bg-slate-100 text-slate-900 text-xs font-bold rounded-xl shadow-lg flex items-center justify-center gap-2.5 transition-all cursor-pointer disabled:opacity-50 mb-4"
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

        <div className="relative my-4">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-slate-800" />
          </div>
          <div className="relative flex justify-center text-xs uppercase">
            <span className="bg-slate-900 px-3 text-slate-500 text-[10px] tracking-wider font-mono">
              Or Sign In with Email OTP
            </span>
          </div>
        </div>

        {error && (
          <div className="mb-3.5 p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-200 text-xs flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
            <span className="whitespace-pre-line leading-relaxed">{error}</span>
          </div>
        )}

        {infoMessage && (
          <div className="mb-3.5 p-3 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-200 text-xs">
            {infoMessage}
          </div>
        )}

        {step === 'email' ? (
          <form onSubmit={handleRequestOtp} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Display Name <span className="text-slate-500">(optional)</span>
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                  maxLength={80}
                  className="w-full min-h-[44px] bg-slate-950 border border-slate-800 rounded-xl pl-10 pr-4 py-2.5 text-sm sm:text-xs text-white placeholder-slate-500 focus:outline-none focus:border-violet-500 focus:ring-1 focus:ring-violet-500 transition-all"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Email Address</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  autoComplete="email"
                  className="w-full min-h-[44px] bg-slate-950 border border-slate-800 rounded-xl pl-10 pr-4 py-2.5 text-sm sm:text-xs text-white placeholder-slate-500 focus:outline-none focus:border-violet-500 focus:ring-1 focus:ring-violet-500 transition-all"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading || !email.trim()}
              className="w-full min-h-[44px] py-2.5 px-4 bg-gradient-to-r from-violet-600 to-cyan-600 hover:from-violet-500 hover:to-cyan-500 text-white text-xs font-bold rounded-xl shadow-lg shadow-violet-600/25 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50"
            >
              {isLoading ? (
                <span>Sending Code...</span>
              ) : (
                <span className="flex items-center gap-2">
                  <span>Send Verification Code</span>
                  <ArrowRight className="w-4 h-4" />
                </span>
              )}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="space-y-3.5">
            <div className="flex items-center justify-between text-xs text-slate-400 bg-slate-950 border border-slate-800 rounded-xl px-3 py-2">
              <span className="truncate font-mono text-slate-200">{email}</span>
              <button
                type="button"
                onClick={() => {
                  setStep('email');
                  setOtpCode('');
                  setError(null);
                  setInfoMessage(null);
                }}
                className="text-cyan-400 hover:text-cyan-300 font-semibold flex items-center gap-1 shrink-0 ml-2 cursor-pointer"
              >
                <ArrowLeft className="w-3 h-3" />
                <span>Change</span>
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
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
                  className="w-full min-h-[48px] bg-slate-950 border border-slate-800 rounded-xl pl-10 pr-4 py-2.5 text-center font-mono text-lg tracking-[0.35em] text-white placeholder-slate-600 focus:outline-none focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500 transition-all"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading || otpCode.length !== 6}
              className="w-full min-h-[44px] py-2.5 px-4 bg-gradient-to-r from-violet-600 to-cyan-600 hover:from-violet-500 hover:to-cyan-500 text-white text-xs font-bold rounded-xl shadow-lg shadow-violet-600/25 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50"
            >
              {isLoading ? (
                <span>Verifying Code...</span>
              ) : (
                <span className="flex items-center gap-2">
                  <span>Verify &amp; Sign In</span>
                  <ArrowRight className="w-4 h-4" />
                </span>
              )}
            </button>

            <div className="flex items-center justify-between text-xs pt-0.5">
              <span className="text-slate-500">Expires in 5 minutes</span>
              <button
                type="button"
                disabled={resendCooldown > 0 || isLoading}
                onClick={handleResendOtp}
                className="flex items-center gap-1.5 text-cyan-400 hover:text-cyan-300 disabled:text-slate-500 font-semibold cursor-pointer disabled:cursor-not-allowed"
              >
                <RefreshCw className="w-3 h-3" />
                <span>{resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend Code'}</span>
              </button>
            </div>
          </form>
        )}

        <div className="mt-4">
          <button
            type="button"
            onClick={onGuestAccess}
            className="w-full min-h-[44px] py-2.5 px-3 bg-slate-950 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 text-slate-200 text-xs font-medium rounded-xl flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Globe className="w-3.5 h-3.5 text-cyan-400" />
            <span>Continue as Guest (Free Tier)</span>
          </button>
        </div>

        <div className="mt-5 pt-4 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-500">
          <div className="flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            <span>Server-Verified Auth</span>
          </div>
          <span>Free Voice Included</span>
        </div>
      </div>
    </CosmicCometBackground>
  );
};
