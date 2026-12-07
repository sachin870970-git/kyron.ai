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
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
  Database,
  CreditCard,
  HelpCircle,
} from 'lucide-react';
import { UserSettings, AIMode, UserAccount, PlanTier } from '../types';
import { useNeuralVoice, KYRON_VOICE_PROFILES } from '../hooks/useNeuralVoice';
import { persistSubtitlePreferences } from '../utils/subtitle-preferences';
import { changeFirebaseUserPassword, sendPasswordResetForUser } from '../lib/firebase';
import { KyronLogo } from './KyronLogo';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: UserSettings;
  onSaveSettings: (settings: UserSettings) => void;
  onClearAllChats: () => void;
  onExportData: () => void;
  onImportData: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onOpenMemoryCenter?: () => void;
  onOpenPrivacyCenter?: () => void;
  onOpenSubscription?: () => void;
  user?: UserAccount;
  isFirebaseSignedIn?: boolean;
  isAdmin?: boolean;
  subscription?: {
    plan: PlanTier;
    interval?: string;
    dailyMessagesUsed?: number;
    dailyMessageLimit?: number;
  };
  credits?: {
    balance: number;
    monthlyAllowance: number;
    isUnlimited?: boolean;
  };
  activeSessionsCount?: number;
  onUpdateProfile?: (name: string) => void;
  onUpdatePrivacy?: (patch: Partial<UserAccount>) => void;
  onLogout?: () => Promise<void> | void;
  onOpenAuthModal?: () => void;
}

export type SettingsSectionId =
  | 'account'
  | 'appearance'
  | 'language'
  | 'voice'
  | 'personalization'
  | 'chat'
  | 'notifications'
  | 'privacy'
  | 'data'
  | 'subscription'
  | 'about';

type SettingsGroup = 'Account & Billing' | 'Assistant & Experience' | 'Privacy, Data & Help';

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

const MODE_LABELS: Record<string, string> = {
  immediate: 'Instant',
  standard: 'Fast Chat',
  'deep-reasoning': 'Deep Reasoning',
  research: 'Web Research',
  code: 'Coding & Engineering',
  agent: 'Autonomous Agent',
  creative: 'Creative Writing',
  study: 'Study Coach',
};

const PLAN_LABELS: Record<PlanTier, string> = {
  free: 'Free',
  basic: 'Basic',
  pro: 'Pro',
  premium: 'Premium',
  ultra: 'Ultra',
  'ultra-max': 'Ultra Max',
  enterprise: 'Enterprise',
};

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  onSaveSettings,
  onClearAllChats,
  onExportData,
  onImportData,
  onOpenMemoryCenter,
  onOpenPrivacyCenter,
  onOpenSubscription,
  user,
  isFirebaseSignedIn = false,
  isAdmin = false,
  subscription,
  credits,
  activeSessionsCount = 1,
  onUpdateProfile,
  onUpdatePrivacy,
  onLogout,
  onOpenAuthModal,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsSectionId>('account');
  const [mobileSection, setMobileSection] = useState<SettingsSectionId | null>(null);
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
    setConfirmClear(false);
    if (isOpen) {
      setMobileSection(null);
    }
  }, [settings, user?.name, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const activePlan = subscription?.plan || user?.plan || 'free';
  const activePlanLabel = isAdmin ? `${PLAN_LABELS[activePlan] || 'Pro'} • Owner Unlimited` : PLAN_LABELS[activePlan] || 'Free';
  const dailyUsed = subscription?.dailyMessagesUsed ?? 0;
  const dailyLimit = subscription?.dailyMessageLimit ?? 50;

  const accountMethodLabel = !user?.isAuthenticated || user.authMethod === 'guest'
    ? 'Guest session'
    : user.authMethod === 'email_otp'
    ? 'Email OTP verified'
    : 'Google verified';

  const currentLanguageLabel =
    LANGUAGES.find((l) => l.code === (current.language || 'en-US'))?.label || 'English (US)';

  const currentThemeLabel =
    current.theme === 'light'
      ? 'Clean Light'
      : current.theme === 'midnight'
      ? 'Midnight OLED'
      : current.theme === 'system'
      ? 'System Auto'
      : 'Dark Slate';

  const settingsCategories: Array<{
    id: SettingsSectionId;
    label: string;
    subtitle: string;
    group: SettingsGroup;
    icon: React.ReactNode;
    accentClass: string;
  }> = [
    {
      id: 'account',
      label: 'Account and Profile',
      subtitle: user?.isAuthenticated ? user.email || profileName : 'Guest session • Sign in or profile',
      group: 'Account & Billing',
      icon: <User className="w-4 h-4" />,
      accentClass: 'bg-sky-500/12 text-sky-600 dark:text-sky-400',
    },
    {
      id: 'subscription',
      label: 'Subscription and Plans',
      subtitle: `${activePlanLabel} • ${credits?.isUnlimited || isAdmin ? 'Unlimited credits' : `${credits?.balance ?? 100} credits`}`,
      group: 'Account & Billing',
      icon: <CreditCard className="w-4 h-4" />,
      accentClass: 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-400',
    },
    {
      id: 'appearance',
      label: 'Appearance and Theme',
      subtitle: currentThemeLabel,
      group: 'Assistant & Experience',
      icon: <Sun className="w-4 h-4" />,
      accentClass: 'bg-amber-500/12 text-amber-600 dark:text-amber-400',
    },
    {
      id: 'language',
      label: 'Language',
      subtitle: currentLanguageLabel,
      group: 'Assistant & Experience',
      icon: <Globe className="w-4 h-4" />,
      accentClass: 'bg-cyan-500/12 text-cyan-600 dark:text-cyan-400',
    },
    {
      id: 'voice',
      label: 'Voice and Audio',
      subtitle: `${KYRON_VOICE_PROFILES[voiceGender].personaName} • ${
        voiceOutputMode === 'text_only' ? 'Muted' : `${current.speechSpeed || 1.0}x`
      }`,
      group: 'Assistant & Experience',
      icon: <Volume2 className="w-4 h-4" />,
      accentClass: 'bg-violet-500/12 text-violet-600 dark:text-violet-400',
    },
    {
      id: 'personalization',
      label: 'Personalization',
      subtitle: current.customSystemPrompt?.trim()
        ? 'Custom instructions active'
        : `Memory & ${current.contextTurnLimit || 8}-turn context`,
      group: 'Assistant & Experience',
      icon: <Brain className="w-4 h-4" />,
      accentClass: 'bg-purple-500/12 text-purple-600 dark:text-purple-400',
    },
    {
      id: 'chat',
      label: 'Chat Preferences',
      subtitle: `${MODE_LABELS[current.defaultMode] || 'Instant'} • Temp ${current.temperature}`,
      group: 'Assistant & Experience',
      icon: <MessageSquare className="w-4 h-4" />,
      accentClass: 'bg-blue-500/12 text-blue-600 dark:text-blue-400',
    },
    {
      id: 'notifications',
      label: 'Notifications',
      subtitle: current.notifyResponses !== false ? 'Alerts enabled' : 'Alerts muted',
      group: 'Assistant & Experience',
      icon: <Bell className="w-4 h-4" />,
      accentClass: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
    },
    {
      id: 'privacy',
      label: 'Privacy and Security',
      subtitle: user?.incognitoMode
        ? 'Private mode on'
        : `${activeSessionsCount} active session${activeSessionsCount === 1 ? '' : 's'}`,
      group: 'Privacy, Data & Help',
      icon: <Shield className="w-4 h-4" />,
      accentClass: 'bg-rose-500/12 text-rose-600 dark:text-rose-400',
    },
    {
      id: 'data',
      label: 'Data and Chat History',
      subtitle: 'Export, restore & clear local history',
      group: 'Privacy, Data & Help',
      icon: <Database className="w-4 h-4" />,
      accentClass: 'bg-slate-500/12 text-slate-700 dark:text-slate-300',
    },
    {
      id: 'about',
      label: 'Help and About',
      subtitle: 'Shortcuts & workspace guide',
      group: 'Privacy, Data & Help',
      icon: <HelpCircle className="w-4 h-4" />,
      accentClass: 'bg-teal-500/12 text-teal-600 dark:text-teal-400',
    },
  ];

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

  const handleThemeSelect = (nextTheme: UserSettings['theme']) => {
    const updated = { ...current, theme: nextTheme };
    setCurrent(updated);
    onSaveSettings(updated);
  };

  const handlePasswordChange = async () => {
    setPasswordStatus(null);
    if (user?.authMethod === 'email_otp') {
      setPasswordStatus({
        kind: 'err',
        text: 'Email OTP accounts sign in with one-time verification codes and do not use passwords.',
      });
      return;
    }
    if (!isFirebaseSignedIn) {
      setPasswordStatus({
        kind: 'err',
        text: 'Sign in with Google or Firebase authentication to update or reset a password.',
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

  const activeSectionForRender = mobileSection || activeTab;
  const activeMeta = settingsCategories.find((c) => c.id === activeSectionForRender);

  return (
    <div
      className="fixed inset-0 z-50 flex items-stretch md:items-center justify-center p-0 md:p-4 bg-slate-950/60 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
    >
      <div className="w-full h-[100dvh] md:h-[min(86vh,700px)] md:max-w-3xl lg:max-w-4xl bg-white dark:bg-slate-900 md:border border-slate-200 dark:border-slate-800 rounded-none md:rounded-2xl shadow-2xl overflow-hidden flex flex-col">
        {/* Mobile Header (Root Navigation or Drill-Down Subpage) */}
        <div className="flex md:hidden items-center justify-between px-4 h-14 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 shrink-0">
          {mobileSection ? (
            <button
              type="button"
              onClick={() => setMobileSection(null)}
              className="min-h-[44px] -ml-2 px-2 inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white rounded-xl active:bg-slate-100 dark:active:bg-slate-800 cursor-pointer truncate"
            >
              <ChevronLeft className="w-5 h-5 shrink-0" />
              <span className="truncate">{activeMeta?.label || 'Settings'}</span>
            </button>
          ) : (
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white tracking-tight">Settings</h2>
            </div>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="min-w-[44px] min-h-[44px] -mr-1.5 flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Desktop Header */}
        <div className="hidden md:flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <SlidersHorizontal className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white truncate">
                Settings
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Manage your KYRON AI account, appearance, assistant, privacy, and workspace preferences
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mobile Root Navigation List (< md) */}
        {mobileSection === null && (
          <div className="flex-1 overflow-y-auto overflow-x-hidden p-4 space-y-5 md:hidden bg-slate-50 dark:bg-slate-950">
            {/* Account Overview Card */}
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-full bg-slate-900 dark:bg-slate-800 text-white font-semibold text-sm flex items-center justify-center shrink-0">
                  {(profileName || 'K').charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">{profileName}</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {user?.email || accountMethodLabel}
                  </div>
                </div>
              </div>
              {(!user?.isAuthenticated || user.authMethod === 'guest') && onOpenAuthModal && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAuthModal();
                  }}
                  className="min-h-[44px] px-3.5 rounded-xl bg-indigo-600 text-white text-xs font-semibold shrink-0 cursor-pointer"
                >
                  Sign In
                </button>
              )}
            </div>

            {(['Account & Billing', 'Assistant & Experience', 'Privacy, Data & Help'] as SettingsGroup[]).map(
              (groupName) => {
                const items = settingsCategories.filter((c) => c.group === groupName);
                return (
                  <div key={groupName} className="space-y-1.5">
                    <div className="px-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {groupName}
                    </div>
                    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y divide-slate-200/80 dark:divide-slate-800 overflow-hidden">
                      {items.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setActiveTab(item.id);
                            setMobileSection(item.id);
                          }}
                          className="w-full min-h-[56px] px-3.5 py-3 flex items-center justify-between gap-3 text-left active:bg-slate-100 dark:active:bg-slate-800/70 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${item.accentClass}`}>
                              {item.icon}
                            </div>
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                                {item.label}
                              </div>
                              <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                {item.subtitle}
                              </div>
                            </div>
                          </div>
                          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                        </button>
                      ))}
                    </div>
                  </div>
                );
              }
            )}

            {onLogout && (
              <button
                type="button"
                disabled={isLoggingOut}
                onClick={handleLogout}
                className="w-full min-h-[48px] px-4 py-3 rounded-2xl bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400 font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isLoggingOut ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogOut className="w-4 h-4" />}
                <span>Sign Out</span>
              </button>
            )}
          </div>
        )}

        {/* Responsive Split Content Shell: Desktop Left Rail + Shared Section Pane */}
        <div
          className={`flex-1 min-h-0 flex overflow-hidden ${
            mobileSection === null ? 'hidden md:flex' : 'flex'
          }`}
        >
          {/* Desktop Vertical Sidebar Rail */}
          <aside
            aria-label="Settings sections"
            className="hidden md:flex md:w-64 shrink-0 flex-col border-r border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 overflow-y-auto p-3 space-y-4"
          >
            {(['Account & Billing', 'Assistant & Experience', 'Privacy, Data & Help'] as SettingsGroup[]).map(
              (groupName) => {
                const items = settingsCategories.filter((c) => c.group === groupName);
                return (
                  <div key={groupName} className="space-y-1">
                    <div className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {groupName}
                    </div>
                    {items.map((item) => {
                      const active = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setActiveTab(item.id)}
                          className={`w-full min-h-[40px] px-2.5 py-2 rounded-xl flex items-center gap-2.5 text-left text-xs font-medium transition-colors cursor-pointer ${
                            active
                              ? 'bg-indigo-600 text-white shadow-sm'
                              : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800/70'
                          }`}
                        >
                          <span className="shrink-0 opacity-90">{item.icon}</span>
                          <span className="truncate">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                );
              }
            )}
          </aside>

          {/* Active Section Panel */}
          <div className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden p-4 sm:p-6 space-y-5 text-sm text-slate-700 dark:text-slate-300">
            <div className="hidden md:block pb-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {activeMeta?.label}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {activeMeta?.subtitle}
              </p>
            </div>

            {/* 1. ACCOUNT AND PROFILE */}
            {activeSectionForRender === 'account' && (
              <div className="space-y-5">
                <div className="p-4 sm:p-5 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-11 h-11 rounded-full bg-slate-900 dark:bg-slate-800 text-white font-semibold text-sm flex items-center justify-center shrink-0">
                        {(profileName || 'K').charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {profileName || 'KYRON User'}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {accountMethodLabel}
                          {isAdmin ? ' • Owner Admin' : ''}
                        </div>
                      </div>
                    </div>
                    {(!user?.isAuthenticated || user.authMethod === 'guest') && onOpenAuthModal && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenAuthModal();
                        }}
                        className="min-h-[42px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold cursor-pointer"
                      >
                        Sign In
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Display Name
                      </label>
                      <input
                        type="text"
                        value={profileName}
                        maxLength={80}
                        onChange={(e) => setProfileName(e.target.value)}
                        className="w-full min-h-[44px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2 text-base sm:text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Email Address
                      </label>
                      <input
                        type="email"
                        readOnly
                        value={user?.email || 'Not signed in'}
                        className="w-full min-h-[44px] bg-slate-100 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2 text-base sm:text-sm text-slate-500 dark:text-slate-400 outline-none cursor-not-allowed"
                      />
                    </div>
                  </div>
                </div>

                {/* Password Management */}
                <div className="p-4 sm:p-5 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-indigo-500" />
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-white">Password &amp; Sign-In Security</h4>
                  </div>

                  {user?.authMethod === 'email_otp' ? (
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      Your account uses passwordless Email OTP verification codes. No password is needed or stored.
                    </p>
                  ) : (
                    <>
                      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                        Update your password (minimum 8 characters) or request a password reset email.
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <input
                          type="password"
                          value={currentPassword}
                          onChange={(e) => setCurrentPassword(e.target.value)}
                          placeholder="Current password"
                          autoComplete="current-password"
                          className="min-h-[44px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-base sm:text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-indigo-500"
                        />
                        <input
                          type="password"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="New password"
                          autoComplete="new-password"
                          className="min-h-[44px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-base sm:text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-indigo-500"
                        />
                        <input
                          type="password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="Confirm password"
                          autoComplete="new-password"
                          className="min-h-[44px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-base sm:text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-indigo-500"
                        />
                      </div>

                      {passwordStatus && (
                        <div
                          className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                            passwordStatus.kind === 'ok'
                              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                              : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {passwordStatus.kind === 'ok' ? (
                            <Check className="w-4 h-4 shrink-0 mt-0.5" />
                          ) : (
                            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          )}
                          <span>{passwordStatus.text}</span>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={isUpdatingPassword || !isFirebaseSignedIn}
                          onClick={handlePasswordChange}
                          className="min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                        >
                          {isUpdatingPassword ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Lock className="w-3.5 h-3.5" />}
                          <span>Update Password</span>
                        </button>
                        {user?.email && (
                          <button
                            type="button"
                            disabled={isUpdatingPassword}
                            onClick={handleSendResetEmail}
                            className="min-h-[44px] px-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium text-xs cursor-pointer disabled:opacity-45"
                          >
                            Send Reset Email
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>

                {onLogout && (
                  <div className="p-4 sm:p-5 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900 dark:text-white">Session Sign Out</h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Sign out of KYRON AI on this browser cleanly.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={isLoggingOut}
                      onClick={handleLogout}
                      className="min-h-[44px] px-4 rounded-xl bg-rose-600/12 hover:bg-rose-600/20 border border-rose-500/30 text-rose-600 dark:text-rose-300 font-semibold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {isLoggingOut ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogOut className="w-3.5 h-3.5" />}
                      <span>Sign Out</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* 2. APPEARANCE AND THEME */}
            {activeSectionForRender === 'appearance' && (
              <div className="space-y-4">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Choose how KYRON AI looks across desktop and mobile. Changes apply immediately.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {[
                    {
                      id: 'light' as const,
                      label: 'Clean Light',
                      desc: 'Crisp alabaster surface with soft slate contrast',
                      icon: <Sun className="w-4 h-4 text-amber-500" />,
                    },
                    {
                      id: 'dark' as const,
                      label: 'Dark Slate',
                      desc: 'Balanced obsidian slate for everyday focus',
                      icon: <Moon className="w-4 h-4 text-indigo-400" />,
                    },
                    {
                      id: 'midnight' as const,
                      label: 'Midnight OLED',
                      desc: 'Deep high-contrast dark canvas for OLED displays',
                      icon: <Sparkles className="w-4 h-4 text-sky-400" />,
                    },
                    {
                      id: 'system' as const,
                      label: 'System Auto',
                      desc: 'Follow your operating system appearance automatically',
                      icon: <Laptop className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
                    },
                  ].map((themeOpt) => {
                    const selected = current.theme === themeOpt.id;
                    return (
                      <button
                        key={themeOpt.id}
                        type="button"
                        onClick={() => handleThemeSelect(themeOpt.id)}
                        className={`min-h-[76px] p-4 rounded-2xl border flex items-start gap-3 text-left transition-all cursor-pointer ${
                          selected
                            ? 'bg-indigo-600/10 border-indigo-500 text-slate-900 dark:text-white ring-1 ring-indigo-500/30'
                            : 'bg-slate-50 dark:bg-slate-950/70 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="w-9 h-9 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center shrink-0">
                          {themeOpt.icon}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-xs sm:text-sm">{themeOpt.label}</span>
                            {selected && <Check className="w-4 h-4 text-indigo-500 shrink-0" />}
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                            {themeOpt.desc}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 3. LANGUAGE */}
            {activeSectionForRender === 'language' && (
              <div className="space-y-4">
                <div className="p-4 sm:p-5 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-1.5">
                      Preferred Assistant Language
                    </label>
                    <select
                      value={current.language || 'en-US'}
                      onChange={(e) => setCurrent({ ...current, language: e.target.value })}
                      className="w-full min-h-[46px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2 text-base sm:text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-indigo-500"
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
                      Voice Subtitle Language
                    </label>
                    <select
                      value={current.subtitleLanguage || 'english'}
                      onChange={(e) =>
                        setCurrent({
                          ...current,
                          subtitleLanguage: e.target.value as 'english' | 'hindi' | 'hinglish' | 'auto',
                        })
                      }
                      className="w-full min-h-[46px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2 text-base sm:text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-indigo-500"
                    >
                      <option value="english">English</option>
                      <option value="hindi">हिन्दी (Hindi)</option>
                      <option value="hinglish">Hinglish</option>
                      <option value="auto">Auto-detect</option>
                    </select>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                      Used when live subtitles are enabled in Voice Mode.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* 4. VOICE AND AUDIO */}
            {activeSectionForRender === 'voice' && (
              <div className="space-y-4">
                <div className="p-4 sm:p-5 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-2">
                      Voice Persona
                    </label>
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
                            className={`min-h-[62px] p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                              selected
                                ? 'bg-indigo-600/12 border-indigo-500 text-slate-900 dark:text-white ring-1 ring-indigo-500/30'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            <div className="font-semibold text-xs sm:text-sm">
                              {profile.label} — {profile.personaName}
                            </div>
                            <p className="text-xs opacity-80 mt-0.5">{profile.tagline}</p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-2">
                      Audio Output Mode
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {(
                        [
                          { id: 'premium', title: 'Neural Voice', desc: 'Spoken AI audio playback' },
                          { id: 'text_only', title: 'Text Only', desc: 'Mute spoken voice responses' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setVoiceOutputMode(opt.id)}
                          className={`min-h-[54px] p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                            voiceOutputMode === opt.id
                              ? 'bg-indigo-600/12 border-indigo-500 text-slate-900 dark:text-white'
                              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          <p className="font-semibold text-xs sm:text-sm">{opt.title}</p>
                          <p className="text-xs opacity-80 mt-0.5">{opt.desc}</p>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between items-center mb-1.5">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">Speaking Speed</span>
                      <span className="font-mono text-xs text-indigo-600 dark:text-indigo-400 font-semibold tabular-nums">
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
                      className="w-full accent-indigo-600 cursor-pointer"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div>
                      <p className="text-xs sm:text-sm font-medium text-slate-900 dark:text-white">
                        Auto-Speak Replies in Voice Mode
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Automatically play spoken replies when Voice Chat is open
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCurrent({ ...current, autoSpeak: !current.autoSpeak })}
                      aria-label="Toggle auto speak"
                      className={`w-12 h-7 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                        current.autoSpeak ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      <div
                        className={`w-5 h-5 rounded-full bg-white transition-transform absolute top-1 ${
                          current.autoSpeak ? 'left-6' : 'left-1'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div>
                      <p className="text-xs sm:text-sm font-medium text-slate-900 dark:text-white">Voice Subtitles</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Show live captions during voice conversations (off by default)
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCurrent({ ...current, subtitlesEnabled: !(current.subtitlesEnabled === true) })}
                      aria-label="Toggle voice subtitles"
                      className={`w-12 h-7 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                        current.subtitlesEnabled === true ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      <div
                        className={`w-5 h-5 rounded-full bg-white transition-transform absolute top-1 ${
                          current.subtitlesEnabled === true ? 'left-6' : 'left-1'
                        }`}
                      />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* 5. PERSONALIZATION */}
            {activeSectionForRender === 'personalization' && (
              <div className="space-y-4">
                <div className="p-4 sm:p-5 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-1.5">
                      Custom Instructions
                    </label>
                    <textarea
                      rows={4}
                      value={current.customSystemPrompt}
                      onChange={(e) => setCurrent({ ...current, customSystemPrompt: e.target.value })}
                      placeholder="Optional instructions for KYRON AI's tone, formatting, or domain preferences..."
                      className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 text-base sm:text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none focus:border-indigo-500 resize-none font-sans"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-1.5">
                      Conversation Context Window
                    </label>
                    <select
                      value={current.contextTurnLimit || 8}
                      onChange={(e) =>
                        setCurrent({ ...current, contextTurnLimit: parseInt(e.target.value, 10) || 8 })
                      }
                      className="w-full min-h-[46px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2 text-base sm:text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-indigo-500"
                    >
                      <option value={4}>4 recent turns (Compact &amp; fast)</option>
                      <option value={8}>8 recent turns (Balanced)</option>
                      <option value={12}>12 recent turns (Extended context)</option>
                      <option value={16}>16 recent turns (Deep continuity)</option>
                    </select>
                  </div>
                </div>

                {onOpenMemoryCenter && (
                  <div className="p-4 sm:p-5 rounded-2xl bg-indigo-500/8 border border-indigo-500/25 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 font-semibold text-sm text-slate-900 dark:text-white">
                        <Brain className="w-4 h-4 text-indigo-500" />
                        <span>Personal Memory</span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                        Review, edit, or clear saved personal context across your private sessions.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={onOpenMemoryCenter}
                      className="min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs shrink-0 cursor-pointer"
                    >
                      Open Memory Center
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* 6. CHAT PREFERENCES */}
            {activeSectionForRender === 'chat' && (
              <div className="space-y-4">
                <div className="p-4 sm:p-5 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-1.5">
                      Default Chat Mode
                    </label>
                    <select
                      value={current.defaultMode}
                      onChange={(e) => setCurrent({ ...current, defaultMode: e.target.value as AIMode })}
                      className="w-full min-h-[46px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2 text-base sm:text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-indigo-500"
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
                    <div className="flex justify-between items-center mb-1.5">
                      <label className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        Response Style (Temperature)
                      </label>
                      <span className="font-mono text-xs text-indigo-600 dark:text-indigo-400 font-semibold tabular-nums">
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
                      className="w-full accent-indigo-600 cursor-pointer"
                    />
                    <div className="flex justify-between text-xs text-slate-500 mt-1.5">
                      <span>Focused &amp; Precise</span>
                      <span>Creative &amp; Expressive</span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 7. NOTIFICATIONS */}
            {activeSectionForRender === 'notifications' && (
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
                    className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-white">{item.title}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{item.desc}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCurrent({ ...current, [item.key]: !item.checked })}
                      aria-label={item.title}
                      className={`w-12 h-7 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                        item.checked ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      <div
                        className={`w-5 h-5 rounded-full bg-white transition-transform absolute top-1 ${
                          item.checked ? 'left-6' : 'left-1'
                        }`}
                      />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* 8. PRIVACY AND SECURITY */}
            {activeSectionForRender === 'privacy' && (
              <div className="space-y-4">
                {onUpdatePrivacy && user && (
                  <div className="p-4 sm:p-5 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
                    <div className="flex items-start gap-3 min-w-0">
                      <EyeOff className="w-4 h-4 text-indigo-500 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-sm font-medium text-slate-900 dark:text-white">
                          Private / Incognito Mode
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          Pause personal memory extraction and history persistence for sensitive chats.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onUpdatePrivacy({ incognitoMode: !user.incognitoMode })}
                      aria-label="Toggle incognito mode"
                      className={`w-12 h-7 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                        user.incognitoMode ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      <div
                        className={`w-5 h-5 rounded-full bg-white transition-transform absolute top-1 ${
                          user.incognitoMode ? 'left-6' : 'left-1'
                        }`}
                      />
                    </button>
                  </div>
                )}

                <div className="p-4 sm:p-5 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Account-Isolated Sessions &amp; Data Controls
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {activeSessionsCount} active session{activeSessionsCount === 1 ? '' : 's'} tracked. Manage retention, encryption, and session revocation.
                    </p>
                  </div>
                  {onOpenPrivacyCenter && (
                    <button
                      type="button"
                      onClick={onOpenPrivacyCenter}
                      className="min-h-[44px] px-4 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 font-semibold text-xs shrink-0 cursor-pointer"
                    >
                      Open Privacy &amp; Security Center
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* 9. DATA AND CHAT HISTORY */}
            {activeSectionForRender === 'data' && (
              <div className="space-y-4">
                <div className="p-4 sm:p-5 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Conversation Backup
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Export your account conversations to a JSON file or restore from an existing backup.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={onExportData}
                      className="min-h-[46px] flex items-center justify-center gap-2 px-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 transition-colors cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      <span>Export Backup (.json)</span>
                    </button>

                    <label className="min-h-[46px] flex items-center justify-center gap-2 px-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 transition-colors cursor-pointer">
                      <Upload className="w-4 h-4" />
                      <span>Import Backup (.json)</span>
                      <input type="file" accept=".json" onChange={onImportData} className="hidden" />
                    </label>
                  </div>
                </div>

                <div className="p-4 sm:p-5 rounded-2xl bg-rose-500/6 border border-rose-200 dark:border-rose-500/25 space-y-3">
                  <div>
                    <h4 className="text-sm font-semibold text-rose-700 dark:text-rose-300">
                      Clear Chat History
                    </h4>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                      Remove all saved conversations from this workspace. This cannot be undone.
                    </p>
                  </div>
                  {!confirmClear ? (
                    <button
                      type="button"
                      onClick={() => setConfirmClear(true)}
                      className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl bg-rose-600/12 text-rose-700 dark:text-rose-300 border border-rose-500/30 hover:bg-rose-600/20 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>Clear Chat History</span>
                    </button>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmClear(false);
                          onClearAllChats();
                          onClose();
                        }}
                        className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer"
                      >
                        Confirm Clear All
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClear(false)}
                        className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 10. SUBSCRIPTION AND PLANS */}
            {activeSectionForRender === 'subscription' && (
              <div className="space-y-4">
                <div className="p-4 sm:p-5 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Active Plan
                      </div>
                      <div className="text-lg font-semibold text-slate-900 dark:text-white mt-0.5">
                        {activePlanLabel}
                      </div>
                    </div>
                    {onOpenSubscription && (
                      <button
                        type="button"
                        onClick={onOpenSubscription}
                        className="min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold cursor-pointer"
                      >
                        Manage Plans &amp; Billing
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <div className="text-xs text-slate-500 dark:text-slate-400">Daily Messages</div>
                      <div className="text-base font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
                        {isAdmin || dailyLimit < 0 ? 'Unlimited' : `${dailyUsed} / ${dailyLimit}`}
                      </div>
                    </div>
                    <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <div className="text-xs text-slate-500 dark:text-slate-400">Credit Wallet</div>
                      <div className="text-base font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
                        {isAdmin || credits?.isUnlimited
                          ? 'Unlimited'
                          : `${credits?.balance ?? 100} / ${credits?.monthlyAllowance ?? 100}`}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 11. HELP AND ABOUT */}
            {activeSectionForRender === 'about' && (
              <div className="space-y-4">
                <div className="p-4 sm:p-5 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center gap-3">
                    <KyronLogo size={32} variant="compact" />
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900 dark:text-white">KYRON AI</h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Unified workspace for conversation, research, voice, image, and video creation.
                      </p>
                    </div>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed pt-1">
                    Signed-in accounts keep conversations, memory, and workspace preferences strictly isolated per user account.
                  </p>
                </div>

                <div className="p-4 sm:p-5 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-2.5">
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-white">Keyboard Shortcuts</h4>
                  <div className="space-y-2 text-xs">
                    <div className="flex items-center justify-between py-1.5 border-b border-slate-200/70 dark:border-slate-800">
                      <span className="text-slate-600 dark:text-slate-400">Send message</span>
                      <kbd className="px-2 py-1 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[11px] text-slate-800 dark:text-slate-200">
                        Enter
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between py-1.5 border-b border-slate-200/70 dark:border-slate-800">
                      <span className="text-slate-600 dark:text-slate-400">Insert line break</span>
                      <kbd className="px-2 py-1 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[11px] text-slate-800 dark:text-slate-200">
                        Shift + Enter
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between py-1.5">
                      <span className="text-slate-600 dark:text-slate-400">Close open modal</span>
                      <kbd className="px-2 py-1 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[11px] text-slate-800 dark:text-slate-200">
                        Esc
                      </kbd>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Sticky Footer (Desktop always; Mobile on drill-down sub-pages) */}
        <div
          className={`px-4 sm:px-6 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/90 flex items-center justify-between gap-2 shrink-0 ${
            mobileSection === null ? 'hidden md:flex' : 'flex'
          }`}
        >
          <div className="hidden sm:block text-xs text-slate-500 dark:text-slate-400 truncate">
            KYRON AI Settings
          </div>
          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] md:min-h-[38px] px-4 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => handleSave()}
              className="flex-1 sm:flex-initial min-h-[44px] md:min-h-[38px] flex items-center justify-center gap-1.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs shadow-sm transition-colors cursor-pointer"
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
