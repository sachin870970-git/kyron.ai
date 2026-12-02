import React, { useState, useEffect } from 'react';
import {
  X,
  Sliders,
  Volume2,
  Trash2,
  Download,
  Upload,
  Check,
  Sun,
  Moon,
  Laptop,
  Cpu,
  Activity,
  Shield,
  Crown,
  RefreshCw,
  Sparkles,
  Brain,
  AlertCircle,
} from 'lucide-react';
import { UserSettings, AIMode, SubscriptionState } from '../types';
import { useNeuralVoice, KYRON_VOICE_PROFILES } from '../hooks/useNeuralVoice';
import { persistSubtitlePreferences } from '../utils/subtitle-preferences';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: UserSettings;
  onSaveSettings: (settings: UserSettings) => void;
  onClearAllChats: () => void;
  onExportData: () => void;
  onImportData: (e: React.ChangeEvent<HTMLInputElement>) => void;
  subscription?: SubscriptionState;
  onOpenSubscription?: () => void;
  onOpenMemoryCenter?: () => void;
}

type SettingsTab = 'general' | 'appearance' | 'voice' | 'models' | 'quota' | 'privacy' | 'account';

const LANGUAGES = [
  { code: 'en-US', label: 'English (US)' },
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
  subscription,
  onOpenSubscription,
  onOpenMemoryCenter,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('general');
  const [current, setCurrent] = useState<UserSettings>(settings);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [quotaStats, setQuotaStats] = useState<any>(null);
  const [voiceHealth, setVoiceHealth] = useState<any>(null);
  const [isLoadingQuota, setIsLoadingQuota] = useState(false);
  const [isProbingVoice, setIsProbingVoice] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const {
    voiceGender,
    setVoiceGender,
    voiceOutputMode,
    setVoiceOutputMode,
    syncHealthSnapshot,
    activeTier,
    activeProviderUsed,
    activeModelUsed,
  } = useNeuralVoice();

  useEffect(() => {
    setCurrent(settings);
  }, [settings, isOpen]);

  const fetchHealthAndQuota = async (probeVoice = false) => {
    if (probeVoice) setIsProbingVoice(true);
    else setIsLoadingQuota(true);
    try {
      const [quotaRes, voiceRes] = await Promise.all([
        fetch('/api/quota/stats'),
        fetch(`/api/voice/health${probeVoice ? '?probe=true' : ''}`),
      ]);
      if (quotaRes.ok) {
        setQuotaStats(await quotaRes.json());
      }
      if (voiceRes.ok) {
        const hData = await voiceRes.json();
        setVoiceHealth(hData);
        syncHealthSnapshot(hData, { probed: probeVoice });
      }
    } catch (e) {
      console.warn('Could not fetch diagnostics:', e);
    } finally {
      setIsLoadingQuota(false);
      setIsProbingVoice(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    let isCancelled = false;
    const load = async () => {
      setIsLoadingQuota(true);
      try {
        const [quotaRes, voiceRes] = await Promise.all([
          fetch('/api/quota/stats'),
          fetch('/api/voice/health'),
        ]);
        if (quotaRes.ok && !isCancelled) {
          setQuotaStats(await quotaRes.json());
        }
        if (voiceRes.ok && !isCancelled) {
          const hData = await voiceRes.json();
          setVoiceHealth(hData);
          syncHealthSnapshot(hData, { probed: false });
        }
      } catch (e) {
        console.warn('Could not fetch quota/voice stats:', e);
      } finally {
        if (!isCancelled) setIsLoadingQuota(false);
      }
    };
    void load();
    return () => {
      isCancelled = true;
    };
  }, [activeTab, isOpen, syncHealthSnapshot]);

  if (!isOpen) return null;

  const handleSave = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    persistSubtitlePreferences({
      enabled: current.subtitlesEnabled === true,
      language: current.subtitleLanguage || 'english',
      updatedAt: Date.now(),
    });
    onSaveSettings(current);
    setSaveSuccess(true);
    setTimeout(() => {
      setSaveSuccess(false);
    }, 1200);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-md">
      <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/80 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-violet-500/10 text-violet-600 dark:text-violet-400">
              <Sliders className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Settings &amp; Preferences
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Configure AI models, themes, speech, and quotas
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Navigation Ribbon */}
        <div className="flex items-center gap-1 px-4 py-2 border-b border-slate-200 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-950/40 overflow-x-auto shrink-0 scrollbar-none">
          {[
            { id: 'general' as SettingsTab, label: 'General', icon: <Sliders className="w-3.5 h-3.5" /> },
            { id: 'appearance' as SettingsTab, label: 'Appearance', icon: <Sun className="w-3.5 h-3.5" /> },
            { id: 'voice' as SettingsTab, label: 'Voice & Speech', icon: <Volume2 className="w-3.5 h-3.5" /> },
            { id: 'models' as SettingsTab, label: 'AI Engine', icon: <Cpu className="w-3.5 h-3.5" /> },
            { id: 'quota' as SettingsTab, label: 'API Quotas', icon: <Activity className="w-3.5 h-3.5" /> },
            { id: 'privacy' as SettingsTab, label: 'Privacy & Data', icon: <Shield className="w-3.5 h-3.5" /> },
            { id: 'account' as SettingsTab, label: 'Account', icon: <Crown className="w-3.5 h-3.5" /> },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition-all cursor-pointer ${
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

        {/* Tab Content Body */}
        <div className="flex-1 overflow-y-auto p-5 text-xs text-slate-700 dark:text-slate-300 space-y-5">
          {/* TAB 1: General */}
          {activeTab === 'general' && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-1.5">
                  Default Intelligence Mode
                </label>
                <select
                  value={current.defaultMode}
                  onChange={(e) => setCurrent({ ...current, defaultMode: e.target.value as AIMode })}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-slate-200 outline-none focus:border-violet-500"
                >
                  <option value="immediate">Instant (Direct, minimal-latency replies)</option>
                  <option value="standard">Fast Chat (Balanced multi-turn assistant)</option>
                  <option value="deep-reasoning">Reasoning (Step-by-step analysis &amp; proofs)</option>
                  <option value="research">Research (Live Google Search grounding)</option>
                  <option value="code">Coding (Architecture, code &amp; debugging)</option>
                  <option value="agent">Agent (Autonomous multi-step planning &amp; execution)</option>
                  <option value="creative">Creative (Storytelling, scripts &amp; ideation)</option>
                  <option value="study">Study (Socratic explanations &amp; tutoring)</option>
                </select>
              </div>

              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="font-semibold text-slate-800 dark:text-slate-200">
                    Creativity / Temperature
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
                  onChange={(e) =>
                    setCurrent({ ...current, temperature: parseFloat(e.target.value) })
                  }
                  className="w-full accent-violet-600 cursor-pointer"
                />
                <div className="flex justify-between text-[11px] text-slate-500 mt-1">
                  <span>0.0 (Strict &amp; Deterministic)</span>
                  <span>1.0 (Creative &amp; Varied)</span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-1.5">
                  Custom System Persona Instructions
                </label>
                <textarea
                  rows={3}
                  value={current.customSystemPrompt}
                  onChange={(e) =>
                    setCurrent({ ...current, customSystemPrompt: e.target.value })
                  }
                  placeholder="e.g. Respond concisely in structured bullet points, or adapt explanations for senior engineers..."
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 text-slate-900 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-500 outline-none focus:border-violet-500 resize-none font-sans"
                />
              </div>
            </div>
          )}

          {/* TAB 2: Appearance */}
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
                      className={`p-3 rounded-xl border flex flex-col items-center gap-2 text-center transition-all cursor-pointer ${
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

          {/* TAB 3: Voice & Speech */}
          {activeTab === 'voice' && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-1.5">
                  Dictation &amp; Recognition Language
                </label>
                <select
                  value={current.language || 'en-US'}
                  onChange={(e) => setCurrent({ ...current, language: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-slate-200 outline-none focus:border-violet-500"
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
                  AI Text-to-Speech Voice Persona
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
                        className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                          selected
                            ? 'bg-violet-600/15 border-violet-500 text-slate-900 dark:text-white ring-1 ring-violet-500/40'
                            : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-xs">
                            {profile.label} — {profile.personaName}
                          </span>
                          <span className="text-[10px] font-mono text-violet-500">
                            {profile.voiceId}
                          </span>
                        </div>
                        <p className="text-[11px] opacity-80 mt-0.5">{profile.tagline}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="font-semibold text-slate-800 dark:text-slate-200">
                    Speaking Speed
                  </label>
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
                  onChange={(e) =>
                    setCurrent({ ...current, speechSpeed: parseFloat(e.target.value) })
                  }
                  className="w-full accent-violet-600 cursor-pointer"
                />
              </div>

              <div className="flex items-center justify-between bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                <div>
                  <p className="font-semibold text-slate-800 dark:text-slate-200">
                    Auto Read Aloud Replies
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Automatically speak text responses when Voice Mode is enabled
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCurrent({ ...current, autoSpeak: !current.autoSpeak })}
                  className={`w-11 h-6 rounded-full transition-colors relative cursor-pointer ${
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

              {/* Subtitles Preference (Strict Default: OFF) */}
              <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-800 dark:text-slate-200">
                      Voice Subtitles &amp; Captions
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Off by default. Subtitles only appear if you turn them on or explicitly request them in chat.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setCurrent({
                        ...current,
                        subtitlesEnabled: !(current.subtitlesEnabled === true),
                      })
                    }
                    aria-label="Toggle voice subtitles"
                    className={`w-11 h-6 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                      current.subtitlesEnabled === true
                        ? 'bg-violet-600'
                        : 'bg-slate-300 dark:bg-slate-800'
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
                  <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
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
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-violet-500"
                    >
                      <option value="english">English</option>
                      <option value="hindi">हिन्दी (Hindi)</option>
                      <option value="hinglish">Hinglish</option>
                    </select>
                  </div>
                )}
              </div>

              <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2">
                <div>
                  <p className="font-semibold text-slate-800 dark:text-slate-200">
                    Voice Output Mode (Always Free)
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Voice Mode is free for every user. If cloud TTS hits a quota limit, KYRON automatically switches to Free Browser Voice.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(
                    [
                      {
                        id: 'premium',
                        title: 'Neural Voice (Auto Free Fallback)',
                        desc: 'Natural neural voices (Aarav & Kavya) with automatic Free Browser Voice fallback',
                      },
                      {
                        id: 'browser',
                        title: 'Browser Voice (Free)',
                        desc: 'Built-in free device SpeechSynthesis voice',
                      },
                      {
                        id: 'text_only',
                        title: 'Text Only',
                        desc: 'Full AI text replies without audio output',
                      },
                    ] as const
                  ).map((opt) => {
                    const active = voiceOutputMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setVoiceOutputMode(opt.id)}
                        className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                          active
                            ? opt.id === 'premium'
                              ? 'bg-violet-600/15 border-violet-500 text-slate-900 dark:text-white ring-1 ring-violet-500/40'
                              : opt.id === 'browser'
                              ? 'bg-emerald-500/15 border-emerald-500 text-slate-900 dark:text-white ring-1 ring-emerald-500/40'
                              : 'bg-slate-200/80 dark:bg-slate-800 border-slate-400 dark:border-slate-600 text-slate-900 dark:text-white'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <p className="font-bold text-xs">{opt.title}</p>
                        <p className="text-[10px] opacity-80 mt-0.5">{opt.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Active Cloud TTS Engine Diagnostics */}
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    Voice Engine Status &amp; Configuration
                  </span>
                  <button
                    type="button"
                    onClick={() => void fetchHealthAndQuota(true)}
                    disabled={isProbingVoice}
                    className="px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${isProbingVoice ? 'animate-spin' : ''}`} />
                    <span>{isProbingVoice ? 'Checking...' : 'Check Connection'}</span>
                  </button>
                </div>
                {voiceHealth ? (
                  <div className="space-y-1.5 text-[11px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-slate-500">Tier 1 Primary:</span>
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                        {voiceHealth.tier1Primary?.primaryModel}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${
                          voiceHealth.tier1Primary?.status === 'healthy'
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {voiceHealth.tier1Primary?.status}
                      </span>
                    </div>
                    {activeTier && (
                      <div className="text-slate-500">
                        Current Session Output:{' '}
                        <strong className="text-slate-800 dark:text-slate-200">
                          {activeProviderUsed} {activeModelUsed ? `(${activeModelUsed})` : ''}
                        </strong>
                      </div>
                    )}
                    {(voiceHealth.tier1Primary?.diagnosticMessage || voiceHealth.tier1Primary?.reason) && (
                      <p className="text-amber-700 dark:text-amber-300 flex items-start gap-1.5">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{voiceHealth.tier1Primary.diagnosticMessage || voiceHealth.tier1Primary.reason}</span>
                      </p>
                    )}
                    {voiceHealth.tier1Primary?.resetEstimate && (
                      <p className="text-[10px] text-slate-500">
                        Estimated daily quota reset: <strong className="text-slate-700 dark:text-slate-300">{voiceHealth.tier1Primary.resetEstimate}</strong>
                      </p>
                    )}
                    {Array.isArray(voiceHealth.tier2Secondary) && (
                      <p className="text-[10px] text-slate-500 leading-relaxed">
                        Configured Secondary Cloud TTS:{' '}
                        {voiceHealth.tier2Secondary.some((p: any) => p.available)
                          ? voiceHealth.tier2Secondary
                              .filter((p: any) => p.available)
                              .map((p: any) => p.displayName)
                              .join(', ')
                          : 'None configured (set SARVAM_API_KEY, GOOGLE_CLOUD_TTS_API_KEY, AZURE_SPEECH_KEY, ELEVENLABS_API_KEY, or OPENAI_API_KEY on server, or enable Gemini API billing).'}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500">Checking TTS backend status...</p>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: AI Engine & Models */}
          {activeTab === 'models' && (
            <div className="space-y-4">
              <div className="p-3 bg-violet-50 dark:bg-violet-950/25 border border-violet-200 dark:border-violet-500/20 rounded-xl text-xs text-violet-800 dark:text-violet-200 leading-relaxed">
                <p className="font-semibold mb-1">Active Model Routing</p>
                <p className="text-[11px] opacity-90">
                  <strong>Gemini 3.5 Flash Lite</strong> prioritizes minimal latency.{' '}
                  <strong>Gemini 3.1 Flash Lite</strong> balances throughput and depth.{' '}
                  <strong>Gemini 3 Flash Preview</strong> is reserved for heavy reasoning and coding tasks.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-1.5">
                  Primary Text Generation Engine
                </label>
                <select
                  value={current.preferredModel || 'gemini-3.5-flash-lite'}
                  onChange={(e) => setCurrent({ ...current, preferredModel: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-slate-200 outline-none focus:border-violet-500"
                >
                  <option value="gemini-3.5-flash-lite">
                    Gemini 3.5 Flash Lite (Primary Ultra-Fast)
                  </option>
                  <option value="gemini-3.1-flash-lite">
                    Gemini 3.1 Flash Lite (Balanced Flash)
                  </option>
                  <option value="gemini-3-flash-preview">
                    Gemini 3 Flash Preview (Deep Reasoning)
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-1.5">
                  Context Window Turn Limit
                </label>
                <select
                  value={current.contextTurnLimit || 8}
                  onChange={(e) =>
                    setCurrent({ ...current, contextTurnLimit: parseInt(e.target.value, 10) })
                  }
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-slate-200 outline-none focus:border-violet-500"
                >
                  <option value="4">4 Turns (Minimum Token Footprint)</option>
                  <option value="8">8 Turns (Balanced Multi-Turn Memory)</option>
                  <option value="12">12 Turns (Extended Conversation Memory)</option>
                  <option value="16">16 Turns (Deep Session History)</option>
                </select>
                <p className="text-[10px] text-slate-500 mt-1">
                  Controls how many recent turns are transmitted with each request to keep TTFT fast.
                </p>
              </div>
            </div>
          )}

          {/* TAB 5: API Quotas & Telemetry */}
          {activeTab === 'quota' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Live Server Quota &amp; Reliability
                </span>
                {isLoadingQuota && (
                  <RefreshCw className="w-3.5 h-3.5 text-violet-500 animate-spin" />
                )}
              </div>

              {quotaStats ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3 tabular-nums">
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 uppercase">
                        Requests Today
                      </p>
                      <p className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">
                        {quotaStats.metrics?.todayRequests ?? 0}
                      </p>
                      <p className="text-[10px] text-slate-500">
                        Daily limit: {quotaStats.metrics?.dailyQuotaLimit ?? 1500}
                      </p>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 uppercase">
                        Error Rate &amp; Avg Latency
                      </p>
                      <p className="text-lg font-bold text-cyan-600 dark:text-cyan-400 mt-0.5">
                        {quotaStats.metrics?.errorRatePct ?? 0}%
                      </p>
                      <p className="text-[10px] text-slate-500">
                        Avg: {quotaStats.metrics?.avgLatencyMs ? `${quotaStats.metrics.avgLatencyMs}ms` : 'N/A'}
                      </p>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 uppercase">
                        Rate-Limit Hits (429)
                      </p>
                      <p className="text-lg font-bold text-amber-600 dark:text-amber-400 mt-0.5">
                        {quotaStats.metrics?.rateLimit429Errors ?? 0}
                      </p>
                      <p className="text-[10px] text-slate-500">Auto-fallback handled</p>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 uppercase">
                        Next Quota Reset
                      </p>
                      <p className="text-xs font-semibold text-violet-600 dark:text-violet-300 mt-1">
                        {quotaStats.resetEstimate || 'Midnight UTC'}
                      </p>
                    </div>
                  </div>

                  {/* Voice / TTS Telemetry & Diagnostics */}
                  {voiceHealth && (
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                          Voice / TTS Engine Health
                        </span>
                        <button
                          type="button"
                          onClick={() => void fetchHealthAndQuota(true)}
                          disabled={isProbingVoice}
                          className="px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[10px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3 h-3 ${isProbingVoice ? 'animate-spin' : ''}`} />
                          <span>{isProbingVoice ? 'Probing...' : 'Check TTS Connection'}</span>
                        </button>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-[11px] tabular-nums">
                        <div>
                          <span className="text-slate-500 block text-[10px]">TTS Requests</span>
                          <strong>{voiceHealth.ttsMetrics?.totalRequests ?? 0}</strong>
                        </div>
                        <div>
                          <span className="text-slate-500 block text-[10px]">Cache Hits</span>
                          <strong>{voiceHealth.ttsMetrics?.cacheHits ?? 0}</strong>
                        </div>
                        <div>
                          <span className="text-slate-500 block text-[10px]">TTS 429 Hits</span>
                          <strong className="text-amber-600 dark:text-amber-400">
                            {voiceHealth.ttsMetrics?.quota429Errors ?? 0}
                          </strong>
                        </div>
                      </div>
                      {(voiceHealth.tier1Primary?.diagnosticMessage || voiceHealth.tier1Primary?.reason) && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-300 leading-snug">
                          {voiceHealth.tier1Primary.diagnosticMessage || voiceHealth.tier1Primary.reason}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-6 text-center text-slate-500">Loading server telemetry...</div>
              )}
            </div>
          )}

          {/* TAB 6: Privacy & Storage */}
          {activeTab === 'privacy' && (
            <div className="space-y-4">
              {onOpenMemoryCenter && (
                <div className="p-3.5 rounded-xl bg-violet-500/10 border border-violet-500/30 flex items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                      <Brain className="w-4 h-4 text-violet-500" />
                      <span>Persistent Personal Memory</span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                      Inspect, edit, pin, export, or disable what KYRON remembers across sessions.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenMemoryCenter}
                    className="px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs shrink-0 cursor-pointer"
                  >
                    Open Memory Center
                  </button>
                </div>
              )}

              <div>
                <h3 className="font-semibold text-slate-800 dark:text-slate-200 mb-1">
                  Data &amp; Session Backup
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-3">
                  Your chats and preferences are stored locally in your browser.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={onExportData}
                    className="flex items-center justify-center gap-1.5 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export JSON Backup</span>
                  </button>

                  <label className="flex items-center justify-center gap-1.5 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 transition-colors cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Import JSON Data</span>
                    <input type="file" accept=".json" onChange={onImportData} className="hidden" />
                  </label>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
                <h3 className="font-semibold text-rose-600 dark:text-rose-400 mb-1">Danger Zone</h3>
                <p className="text-[11px] text-slate-500 mb-2">
                  Permanently erase conversation history from this device.
                </p>
                {!confirmClear ? (
                  <button
                    type="button"
                    onClick={() => setConfirmClear(true)}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/40 hover:bg-rose-100 dark:hover:bg-rose-900/50 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Clear All Chat History</span>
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
                      className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold cursor-pointer"
                    >
                      Confirm Erase All
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClear(false)}
                      className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 7: Account */}
          {activeTab === 'account' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-gradient-to-r from-amber-500/10 to-violet-500/10 border border-amber-500/30 flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <Crown className="w-4 h-4 text-amber-500" />
                    <span className="font-bold text-slate-900 dark:text-white capitalize">
                      {subscription?.plan || 'pro'} Tier Active
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
                    Priority generation, studios, and telemetry access
                  </p>
                </div>
                {onOpenSubscription && (
                  <button
                    type="button"
                    onClick={onOpenSubscription}
                    className="px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs cursor-pointer"
                  >
                    Manage Plan
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/80 flex items-center justify-between shrink-0">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Created by <strong className="text-slate-800 dark:text-slate-200">Sachin</strong> • KYRON AI
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-xl text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => handleSave()}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs shadow-sm transition-all cursor-pointer"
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
