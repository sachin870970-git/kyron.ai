import React, { useState, useEffect } from 'react';
import {
  X,
  User,
  Lock,
  Globe,
  Sun,
  Moon,
  Laptop,
  Sparkles,
  MessageSquare,
  Bell,
  Shield,
  LogOut,
  Download,
  Upload,
  Trash2,
  Check,
  Brain,
  Volume2,
  AlertCircle,
  Loader2,
  KeyRound,
  EyeOff,
} from 'lucide-react';
import { UserSettings, AIMode, UserAccount } from '../types';
import { useNeuralVoice, KYRON_VOICE_PROFILES } from '../hooks/useNeuralVoice';
import { persistSubtitlePreferences } from '../utils/subtitle-preferences';
import { changeFirebaseUserPassword, sendPasswordResetForUser } from '../lib/firebase';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: UserSettings;
  onSaveSettings: (settings: UserSettings) => void;
  onClearAllChats: () => void;
  onExportData: () => void;
  onImportData: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onOpenMemoryCenter?: () => void;
  user?: UserAccount;
  isFirebaseSignedIn?: boolean;
  onUpdateProfile?: (name: string) => void;
  onUpdatePrivacy?: (patch: Partial<UserAccount>) => void;
  onLogout?: () => Promise<void> | void;
  onOpenAuthModal?: () => void;
}

type SettingsTab = 'profile' | 'preferences' | 'appearance' | 'notifications' | 'privacy';

const LANGUAGES = [
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-IN', label: 'English (India)' },
  { code: 'hi-IN', label: 'हिन्दी (Hindi)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'es-ES', label: 'Español' },
  { code: 'fr-FR', label: 'Français' },
  { code: 'de-DE', label: 'Deutsch' },
  { code: 'ja-JP', label: '日本語' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  onSaveSettings,
  onClearAllChats,
  onExportData,
  onImportData,
  onOpenMemoryCenter,
  user,
  isFirebaseSignedIn = false,
  onUpdateProfile,
  onUpdatePrivacy,
  onLogout,
  onOpenAuthModal,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('profile');
  const [current, setCurrent] = useState<UserSettings>(settings);
  const [profileName, setProfileName] = useState(user?.name || 'KYRON User');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordStatus, setPasswordStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const {
    voiceGender,
    setVoiceGender,
    voiceOutputMode,
    setVoiceOutputMode,
  } = useNeuralVoice();

  useEffect(() => {
    setCurrent(settings);
    setProfileName(user?.name || 'KYRON User');
    setPasswordStatus(null);
  }, [settings, user?.name, isOpen]);

  if (!isOpen) return null;

  const handleSave = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmedName = profileName.trim();
    if (trimmedName && onUpdateProfile && trimmedName !== user?.name) {
      onUpdateProfile(trimmedName);
    }
    persistSubtitlePreferences({
      enabled: current.subtitlesEnabled === true,
      language: current.subtitleLanguage || 'english',
      updatedAt: Date.now(),
    });
    onSaveSettings(current);
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 1200);
  };

  const handlePasswordChange = async () => {
    setPasswordStatus(null);
    if (!isFirebaseSignedIn) {
      setPasswordStatus({
        kind: 'err',
        text: 'Sign in with a verified account to change or set your password.',
      });
      return;
    }
    if (newPassword.length > 0 && newPassword.length < 8) {
      setPasswordStatus({
        kind: 'err',
        text: 'New password must be at least 8 characters.',
      });
      return;
    }
    if (newPassword && newPassword !== confirmPassword) {
      setPasswordStatus({
        kind: 'err',
        text: 'New password and confirmation do not match.',
      });
      return;
    }
    setIsUpdatingPassword(true);
    try {
      const result = await changeFirebaseUserPassword(currentPassword, newPassword);
      setPasswordStatus({ kind: result.ok ? 'ok' : 'err', text: result.message });
      if (result.ok) {
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
      }
    } catch (err: any) {
      setPasswordStatus({
        kind: 'err',
        text: err?.message || 'Unable to update password right now.',
      });
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  const handleSendResetEmail = async () => {
    setPasswordStatus(null);
    setIsUpdatingPassword(true);
    try {
      await sendPasswordResetForUser(user?.email || undefined);
      setPasswordStatus({
        kind: 'ok',
        text: 'Password reset link sent to your account email address.',
      });
    } catch (err: any) {
      setPasswordStatus({
        kind: 'err',
        text: err?.message || 'Unable to send password reset email.',
      });
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  const handleLogout = async () => {
    if (!onLogout) return;
    setIsLoggingOut(true);
    try {
      await onLogout();
      onClose();
    } finally {
      setIsLoggingOut(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/75 backdrop-blur-md">
      <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/80 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-violet-500/10 text-violet-600 dark:text-violet-400 shrink-0">
              <User className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                Account &amp; Personal Settings
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Profile, security, language, theme, chat &amp; privacy preferences
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Clean 5-Tab Ribbon */}
        <div className="flex items-center gap-1 px-3 sm:px-4 py-2 border-b border-slate-200 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-950/40 overflow-x-auto shrink-0 scrollbar-none">
          {[
            { id: 'profile' as SettingsTab, label: 'Profile & Security', icon: <User className="w-3.5 h-3.5" /> },
            { id: 'preferences' as SettingsTab, label: 'Chat & Language', icon: <MessageSquare className="w-3.5 h-3.5" /> },
            { id: 'appearance' as SettingsTab, label: 'Theme', icon: <Sun className="w-3.5 h-3.5" /> },
            { id: 'notifications' as SettingsTab, label: 'Notifications', icon: <Bell className="w-3.5 h-3.5" /> },
            { id: 'privacy' as SettingsTab, label: 'Privacy', icon: <Shield className="w-3.5 h-3.5" /> },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[38px] flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition-all cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-violet-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800/60'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 text-xs text-slate-700 dark:text-slate-300 space-y-5">
          {/* SECTION 1 & 2 & 8: Profile info, Change password, Logout */}
          {activeTab === 'profile' && (
            <div className="space-y-5">
              {/* Profile Info */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900 dark:text-white">Profile Information</h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {user?.isAuthenticated ? 'Signed in account details' : 'Guest session'}
                    </p>
                  </div>
                  {!user?.isAuthenticated && onOpenAuthModal && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenAuthModal();
                      }}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold cursor-pointer"
                    >
                      Sign In
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Display Name
                    </label>
                    <input
                      type="text"
                      value={profileName}
                      maxLength={80}
                      onChange={(e) => setProfileName(e.target.value)}
                      className="w-full min-h-[40px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 outline-none focus:border-violet-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Email Address
                    </label>
                    <input
                      type="email"
                      readOnly
                      value={user?.email || 'Not signed in'}
                      className="w-full min-h-[40px] bg-slate-100 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-500 dark:text-slate-400 outline-none cursor-not-allowed"
                    />
                  </div>
                </div>
              </div>

              {/* Change Password */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-violet-500" />
                  <h3 className="text-xs font-bold text-slate-900 dark:text-white">Change Password</h3>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  Update your password (minimum 8 characters) or request a secure password reset email.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Current password"
                    autoComplete="current-password"
                    className="min-h-[40px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 outline-none focus:border-violet-500"
                  />
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="New password"
                    autoComplete="new-password"
                    className="min-h-[40px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 outline-none focus:border-violet-500"
                  />
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Confirm password"
                    autoComplete="new-password"
                    className="min-h-[40px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-slate-100 outline-none focus:border-violet-500"
                  />
                </div>

                {passwordStatus && (
                  <div
                    className={`p-2.5 rounded-xl border text-[11px] flex items-start gap-2 ${
                      passwordStatus.kind === 'ok'
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                        : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {passwordStatus.kind === 'ok' ? (
                      <Check className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    )}
                    <span>{passwordStatus.text}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isUpdatingPassword || !isFirebaseSignedIn}
                    onClick={handlePasswordChange}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                  >
                    {isUpdatingPassword ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Lock className="w-3.5 h-3.5" />}
                    <span>Update Password</span>
                  </button>
                  {user?.email && (
                    <button
                      type="button"
                      disabled={isUpdatingPassword}
                      onClick={handleSendResetEmail}
                      className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium text-xs cursor-pointer disabled:opacity-45"
                    >
                      Send Reset Email
                    </button>
                  )}
                </div>
              </div>

              {/* Logout */}
              {onLogout && (
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900 dark:text-white">Session Sign Out</h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Sign out of KYRON AI on this device cleanly.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isLoggingOut}
                    onClick={handleLogout}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600/15 hover:bg-rose-600/25 border border-rose-500/35 text-rose-600 dark:text-rose-300 font-semibold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {isLoggingOut ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogOut className="w-3.5 h-3.5" />}
                    <span>Log Out</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* SECTION 3 & 5: Language preferences & Chat/Voice preferences */}
          {activeTab === 'preferences' && (
            <div className="space-y-4">
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 mb-1.5">
                  <Globe className="w-3.5 h-3.5 text-cyan-500" />
                  <span>Preferred Language</span>
                </label>
                <select
                  value={current.language || 'en-US'}
                  onChange={(e) => setCurrent({ ...current, language: e.target.value })}
                  className="w-full min-h-[42px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-slate-200 outline-none focus:border-violet-500"
                >
                  {LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label} ({l.code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-1.5">
                  Default Chat Mode
                </label>
                <select
                  value={current.defaultMode}
                  onChange={(e) => setCurrent({ ...current, defaultMode: e.target.value as AIMode })}
                  className="w-full min-h-[42px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-slate-200 outline-none focus:border-violet-500"
                >
                  <option value="immediate">Instant (Direct replies)</option>
                  <option value="standard">Fast Chat (Balanced assistant)</option>
                  <option value="deep-reasoning">Deep Reasoning</option>
                  <option value="research">Web Research</option>
                  <option value="code">Coding &amp; Engineering</option>
                  <option value="agent">Autonomous Agent</option>
                  <option value="creative">Creative Writing</option>
                  <option value="study">Study Coach</option>
                </select>
              </div>

              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="font-semibold text-slate-800 dark:text-slate-200">
                    Response Style (Temperature)
                  </label>
                  <span className="font-mono text-violet-600 dark:text-violet-400 font-bold tabular-nums">
                    {current.temperature}
                  </span>
                </div>
                <input
                  type="range"
                  min="0.0"
                  max="1.0"
                  step="0.05"
                  value={current.temperature}
                  onChange={(e) => setCurrent({ ...current, temperature: parseFloat(e.target.value) })}
                  className="w-full accent-violet-600 cursor-pointer"
                />
                <div className="flex justify-between text-[11px] text-slate-500 mt-1">
                  <span>Focused &amp; Precise</span>
                  <span>Creative &amp; Expressive</span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-1.5">
                  Custom Instructions
                </label>
                <textarea
                  rows={3}
                  value={current.customSystemPrompt}
                  onChange={(e) => setCurrent({ ...current, customSystemPrompt: e.target.value })}
                  placeholder="Optional personal instructions for how KYRON should reply..."
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 text-slate-900 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-500 outline-none focus:border-violet-500 resize-none font-sans"
                />
              </div>

              {/* Voice Chat Preferences */}
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                  <Volume2 className="w-4 h-4 text-violet-500" />
                  <span>Voice Chat Preferences</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {(['female', 'male'] as const).map((g) => {
                    const profile = KYRON_VOICE_PROFILES[g];
                    const selected = voiceGender === g;
                    return (
                      <button
                        key={g}
                        type="button"
                        onClick={() => {
                          setVoiceGender(g);
                          setCurrent({ ...current, voice: g === 'male' ? 'Fenrir' : 'Kore' });
                        }}
                        className={`min-h-[54px] p-3 rounded-xl border text-left transition-all cursor-pointer ${
                          selected
                            ? 'bg-violet-600/15 border-violet-500 text-slate-900 dark:text-white ring-1 ring-violet-500/40'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        <div className="font-bold text-xs">
                          {profile.label} — {profile.personaName}
                        </div>
                        <p className="text-[11px] opacity-80 mt-0.5">{profile.tagline}</p>
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: 'premium', title: 'Neural Voice', desc: 'High-clarity AI voice playback' },
                      { id: 'text_only', title: 'Text Only', desc: 'Mute spoken voice responses' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setVoiceOutputMode(opt.id)}
                      className={`min-h-[48px] p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                        voiceOutputMode === opt.id
                          ? 'bg-violet-600/15 border-violet-500 text-slate-900 dark:text-white'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      <p className="font-bold text-xs">{opt.title}</p>
                      <p className="text-[10px] opacity-80 mt-0.5">{opt.desc}</p>
                    </button>
                  ))}
                </div>

                <div>
                  <div className="flex justify-between items-center mb-1">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Speaking Speed</span>
                    <span className="font-mono text-violet-600 dark:text-cyan-400 font-bold tabular-nums">
                      {current.speechSpeed || 1.0}x
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.75"
                    max="1.5"
                    step="0.05"
                    value={current.speechSpeed || 1.0}
                    onChange={(e) => setCurrent({ ...current, speechSpeed: parseFloat(e.target.value) })}
                    className="w-full accent-violet-600 cursor-pointer"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <div>
                    <p className="font-medium text-slate-800 dark:text-slate-200">Auto-Speak Replies in Voice Mode</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCurrent({ ...current, autoSpeak: !current.autoSpeak })}
                    aria-label="Toggle auto speak"
                    className={`w-11 h-6 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                      current.autoSpeak ? 'bg-violet-600' : 'bg-slate-300 dark:bg-slate-800'
                    }`}
                  >
                    <div
                      className={`w-4 h-4 rounded-full bg-white transition-transform absolute top-1 ${
                        current.autoSpeak ? 'left-6' : 'left-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200 dark:border-slate-800">
                  <div>
                    <p className="font-medium text-slate-800 dark:text-slate-200">Voice Subtitles</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Off by default</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCurrent({ ...current, subtitlesEnabled: !(current.subtitlesEnabled === true) })}
                    aria-label="Toggle voice subtitles"
                    className={`w-11 h-6 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                      current.subtitlesEnabled === true ? 'bg-violet-600' : 'bg-slate-300 dark:bg-slate-800'
                    }`}
                  >
                    <div
                      className={`w-4 h-4 rounded-full bg-white transition-transform absolute top-1 ${
                        current.subtitlesEnabled === true ? 'left-6' : 'left-1'
                      }`}
                    />
                  </button>
                </div>

                {current.subtitlesEnabled === true && (
                  <div className="flex items-center justify-between gap-3 pt-1">
                    <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                      Subtitle Language
                    </span>
                    <select
                      value={current.subtitleLanguage || 'english'}
                      onChange={(e) =>
                        setCurrent({
                          ...current,
                          subtitleLanguage: e.target.value as 'english' | 'hindi' | 'hinglish',
                        })
                      }
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200"
                    >
                      <option value="english">English</option>
                      <option value="hindi">हिन्दी (Hindi)</option>
                      <option value="hinglish">Hinglish</option>
                    </select>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* SECTION 4: Theme */}
          {activeTab === 'appearance' && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-2">
                  Visual Theme
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[
                    { id: 'dark', label: 'Dark Slate', icon: <Moon className="w-4 h-4 text-violet-400" /> },
                    { id: 'light', label: 'Clean Light', icon: <Sun className="w-4 h-4 text-amber-500" /> },
                    { id: 'midnight', label: 'Midnight OLED', icon: <Sparkles className="w-4 h-4 text-cyan-400" /> },
                    { id: 'system', label: 'System Auto', icon: <Laptop className="w-4 h-4 text-slate-400" /> },
                  ].map((themeOpt) => (
                    <button
                      key={themeOpt.id}
                      type="button"
                      onClick={() => setCurrent({ ...current, theme: themeOpt.id as any })}
                      className={`min-h-[76px] p-3 rounded-xl border flex flex-col items-center justify-center gap-2 text-center transition-all cursor-pointer ${
                        current.theme === themeOpt.id
                          ? 'bg-violet-600/15 border-violet-500 text-violet-700 dark:text-white ring-1 ring-violet-500/40'
                          : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {themeOpt.icon}
                      <span className="font-medium text-xs">{themeOpt.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* SECTION 6: Notification Preferences */}
          {activeTab === 'notifications' && (
            <div className="space-y-3">
              {[
                {
                  key: 'notifyResponses' as const,
                  title: 'Response & Generation Alerts',
                  desc: 'Highlight when long responses, PDFs, or studio outputs finish',
                  checked: current.notifyResponses !== false,
                },
                {
                  key: 'notifySound' as const,
                  title: 'Subtle Sound Cues',
                  desc: 'Play gentle audio confirmation on voice capture and completion',
                  checked: current.notifySound === true,
                },
                {
                  key: 'notifyUpdates' as const,
                  title: 'Plan & Account Notices',
                  desc: 'Receive important billing, receipt, and account security notices',
                  checked: current.notifyUpdates !== false,
                },
              ].map((item) => (
                <div
                  key={item.key}
                  className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3"
                >
                  <div>
                    <p className="font-semibold text-slate-800 dark:text-slate-200">{item.title}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{item.desc}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCurrent({ ...current, [item.key]: !item.checked })}
                    aria-label={item.title}
                    className={`w-11 h-6 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                      item.checked ? 'bg-violet-600' : 'bg-slate-300 dark:bg-slate-800'
                    }`}
                  >
                    <div
                      className={`w-4 h-4 rounded-full bg-white transition-transform absolute top-1 ${
                        item.checked ? 'left-6' : 'left-1'
                      }`}
                    />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* SECTION 7: Basic Privacy Settings */}
          {activeTab === 'privacy' && (
            <div className="space-y-4">
              {onUpdatePrivacy && user && (
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <EyeOff className="w-4 h-4 text-violet-500 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold text-slate-800 dark:text-slate-200">Private / Incognito Mode</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Pause personal memory extraction during sensitive chats.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onUpdatePrivacy({ incognitoMode: !user.incognitoMode })}
                    aria-label="Toggle incognito mode"
                    className={`w-11 h-6 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                      user.incognitoMode ? 'bg-violet-600' : 'bg-slate-300 dark:bg-slate-800'
                    }`}
                  >
                    <div
                      className={`w-4 h-4 rounded-full bg-white transition-transform absolute top-1 ${
                        user.incognitoMode ? 'left-6' : 'left-1'
                      }`}
                    />
                  </button>
                </div>
              )}

              {onOpenMemoryCenter && (
                <div className="p-3.5 rounded-2xl bg-violet-500/10 border border-violet-500/30 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                      <Brain className="w-4 h-4 text-violet-500" />
                      <span>Personal Memory</span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                      View, edit, or clear saved personal context across sessions.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenMemoryCenter}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs shrink-0 cursor-pointer"
                  >
                    Open Memory Center
                  </button>
                </div>
              )}

              <div>
                <h3 className="font-semibold text-slate-800 dark:text-slate-200 mb-1">
                  Conversation Backup
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-2.5">
                  Export or restore your local conversation backup file.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={onExportData}
                    className="min-h-[42px] flex items-center justify-center gap-1.5 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Backup (.json)</span>
                  </button>

                  <label className="min-h-[42px] flex items-center justify-center gap-1.5 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 transition-colors cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Import Backup (.json)</span>
                    <input type="file" accept=".json" onChange={onImportData} className="hidden" />
                  </label>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
                <h3 className="font-semibold text-rose-600 dark:text-rose-400 mb-1">Clear History</h3>
                <p className="text-[11px] text-slate-500 mb-2">
                  Remove saved conversations from this browser.
                </p>
                {!confirmClear ? (
                  <button
                    type="button"
                    onClick={() => setConfirmClear(true)}
                    className="min-h-[40px] flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/40 hover:bg-rose-100 dark:hover:bg-rose-900/50 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Clear Chat History</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmClear(false);
                        onClearAllChats();
                        onClose();
                      }}
                      className="min-h-[40px] px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold cursor-pointer"
                    >
                      Confirm Clear All
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClear(false)}
                      className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/80 flex items-center justify-between gap-2 shrink-0">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            KYRON AI Personal Settings
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => handleSave()}
              className="min-h-[38px] flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs shadow-sm transition-all cursor-pointer"
            >
              {saveSuccess ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-300" />
                  <span>Saved</span>
                </>
              ) : (
                <span>Save Changes</span>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
