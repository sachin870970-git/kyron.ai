import React, { useState, useEffect, useCallback } from 'react';
import {
  Brain,
  Search,
  Plus,
  Pin,
  PinOff,
  Trash2,
  Edit2,
  Check,
  X,
  Download,
  Upload,
  ShieldCheck,
  ShieldAlert,
  Sparkles,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Clock,
  Sliders,
  AlertTriangle,
} from 'lucide-react';
import type {
  MemoryActivityEntry,
  MemoryCategory,
  MemoryRecord,
  MemorySettings,
  MemoryStats,
  MemoryType,
  PendingMemoryCandidate,
} from '../types';
import { saveMemorySettingsToFirestore } from '../lib/firebase';

interface MemoryCenterProps {
  getAgentHeaders: () => Promise<Record<string, string>>;
  isFirebaseSignedIn?: boolean;
  onMemoryMutated?: () => void;
}

const CATEGORY_OPTIONS: Array<{ id: MemoryCategory | 'all'; label: string }> = [
  { id: 'all', label: 'All Categories' },
  { id: 'profile', label: 'Personal Context' },
  { id: 'preferences', label: 'Preferences' },
  { id: 'skills_stack', label: 'Tech & Skills' },
  { id: 'projects', label: 'Projects & Tasks' },
  { id: 'decisions', label: 'Decisions' },
  { id: 'schedule_goals', label: 'Goals & Schedule' },
  { id: 'conversation_summary', label: 'Conversation Summaries' },
];

const TYPE_OPTIONS: Array<{ id: MemoryType | 'all'; label: string }> = [
  { id: 'all', label: 'All Types' },
  { id: 'long_term', label: 'Long-Term' },
  { id: 'preference', label: 'Preference' },
  { id: 'personal_context', label: 'Personal Context' },
  { id: 'project_task', label: 'Project / Task' },
  { id: 'decision', label: 'Decision' },
  { id: 'short_term', label: 'Short-Term (TTL)' },
];

const RETENTION_OPTIONS = [
  { days: 0, label: 'Keep Permanently' },
  { days: 7, label: '7 Days Auto-Expire' },
  { days: 30, label: '30 Days Auto-Expire' },
  { days: 90, label: '90 Days Auto-Expire' },
  { days: 365, label: '1 Year Auto-Expire' },
];

export const MemoryCenter: React.FC<MemoryCenterProps> = ({
  getAgentHeaders,
  isFirebaseSignedIn = false,
  onMemoryMutated,
}) => {
  const [memories, setMemories] = useState<MemoryRecord[]>([]);
  const [stats, setStats] = useState<MemoryStats | null>(null);
  const [settings, setSettings] = useState<MemorySettings | null>(null);
  const [activity, setActivity] = useState<MemoryActivityEntry[]>([]);
  const [pendingConsent, setPendingConsent] = useState<PendingMemoryCandidate[]>([]);
  const [summaryText, setSummaryText] = useState<string>('');

  const [categoryFilter, setCategoryFilter] = useState<MemoryCategory | 'all'>('all');
  const [typeFilter, setTypeFilter] = useState<MemoryType | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  const [isLoading, setIsLoading] = useState(true);
  const [isBusy, setIsBusy] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error' | 'warn'; text: string } | null>(null);

  // New memory composer
  const [newContent, setNewContent] = useState('');
  const [newCategory, setNewCategory] = useState<MemoryCategory>('preferences');
  const [newType, setNewType] = useState<MemoryType>('preference');
  const [newImportance, setNewImportance] = useState(8);
  const [newPinned, setNewPinned] = useState(false);
  const [inlineConsentPrompt, setInlineConsentPrompt] = useState<PendingMemoryCandidate | null>(null);

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const [editCategory, setEditCategory] = useState<MemoryCategory>('preferences');
  const [editImportance, setEditImportance] = useState(7);

  // Confirm purge state
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const showNotice = (type: 'success' | 'error' | 'warn', text: string) => {
    setNotice({ type, text });
    setTimeout(() => setNotice(null), 4500);
  };

  const fetchMemories = useCallback(async () => {
    setIsLoading(true);
    try {
      const headers = await getAgentHeaders();
      const params = new URLSearchParams({
        page: String(page),
        limit: '10',
        category: categoryFilter,
        memoryType: typeFilter,
        pinnedOnly: String(pinnedOnly),
      });
      if (searchQuery.trim()) params.set('search', searchQuery.trim());

      const res = await fetch(`/api/memory?${params.toString()}`, { headers });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load memories');

      setMemories(data.items || []);
      setStats(data.stats || null);
      setSettings(data.settings || null);
      setActivity(data.activity || []);
      setPendingConsent(data.pendingConsent || []);
      setTotalPages(data.totalPages || 1);
      setTotalCount(data.total || 0);
    } catch (err: any) {
      showNotice('error', err?.message || 'Unable to load persistent memory.');
    } finally {
      setIsLoading(false);
    }
  }, [getAgentHeaders, page, categoryFilter, typeFilter, pinnedOnly, searchQuery]);

  const fetchSummary = useCallback(async () => {
    try {
      const headers = await getAgentHeaders();
      const res = await fetch('/api/memory/summary', { headers });
      if (res.ok) {
        const data = await res.json();
        setSummaryText(data.summaryText || '');
      }
    } catch {}
  }, [getAgentHeaders]);

  useEffect(() => {
    void fetchMemories();
  }, [fetchMemories]);

  useEffect(() => {
    void fetchSummary();
  }, [fetchSummary]);

  const handleSaveNewMemory = async (confirmSensitive = false, overrideCandidate?: PendingMemoryCandidate) => {
    const contentToSave = overrideCandidate ? overrideCandidate.content : newContent.trim();
    if (!contentToSave) return;

    setIsBusy(true);
    try {
      const headers = await getAgentHeaders();
      const res = await fetch('/api/memory', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: contentToSave,
          category: overrideCandidate ? overrideCandidate.category : newCategory,
          memoryType: overrideCandidate ? overrideCandidate.memoryType : newType,
          importance: overrideCandidate ? overrideCandidate.importance : newImportance,
          pinned: overrideCandidate ? false : newPinned,
          sourceMode: 'memory-center',
          confirmSensitive,
          candidateId: overrideCandidate?.candidateId,
        }),
      });
      const data = await res.json();

      if (res.status === 202 && data.requiresConsent && data.pendingCandidate) {
        setInlineConsentPrompt(data.pendingCandidate);
        showNotice('warn', data.reason || 'Sensitive personal info detected. Please confirm explicitly.');
        await fetchMemories();
        return;
      }

      if (!res.ok) {
        throw new Error(data.error || 'Could not save memory.');
      }

      setNewContent('');
      setNewPinned(false);
      setInlineConsentPrompt(null);
      showNotice(
        'success',
        data.status === 'conflict_resolved'
          ? 'Updated conflicting preference cleanly.'
          : data.status === 'merged'
          ? 'Reinforced existing matching memory.'
          : 'Memory saved securely.'
      );
      await Promise.all([fetchMemories(), fetchSummary()]);
      onMemoryMutated?.();
    } catch (err: any) {
      showNotice('error', err?.message || 'Memory save rejected.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleDismissPending = async (candidateId: string) => {
    try {
      const headers = await getAgentHeaders();
      await fetch(`/api/memory/pending/${encodeURIComponent(candidateId)}/dismiss`, {
        method: 'POST',
        headers,
      });
      setPendingConsent((prev) => prev.filter((c) => c.candidateId !== candidateId));
      if (inlineConsentPrompt?.candidateId === candidateId) setInlineConsentPrompt(null);
    } catch {}
  };

  const handleTogglePin = async (record: MemoryRecord) => {
    try {
      const headers = await getAgentHeaders();
      const res = await fetch(`/api/memory/${encodeURIComponent(record.memoryId)}`, {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ pinned: !record.pinned }),
      });
      if (!res.ok) throw new Error('Failed to update pin status');
      await fetchMemories();
    } catch (err: any) {
      showNotice('error', err?.message || 'Update failed');
    }
  };

  const handleSaveEdit = async (memoryId: string) => {
    if (!editContent.trim()) return;
    setIsBusy(true);
    try {
      const headers = await getAgentHeaders();
      const res = await fetch(`/api/memory/${encodeURIComponent(memoryId)}`, {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: editContent.trim(),
          category: editCategory,
          importance: editImportance,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update memory');
      setEditingId(null);
      showNotice('success', 'Memory updated.');
      await Promise.all([fetchMemories(), fetchSummary()]);
    } catch (err: any) {
      showNotice('error', err?.message || 'Update rejected');
    } finally {
      setIsBusy(false);
    }
  };

  const handleDeleteMemory = async (memoryId: string) => {
    try {
      const headers = await getAgentHeaders();
      const res = await fetch(`/api/memory/${encodeURIComponent(memoryId)}`, {
        method: 'DELETE',
        headers,
      });
      if (!res.ok) throw new Error('Failed to delete memory');
      showNotice('success', 'Memory deleted.');
      await Promise.all([fetchMemories(), fetchSummary()]);
      onMemoryMutated?.();
    } catch (err: any) {
      showNotice('error', err?.message || 'Delete failed');
    }
  };

  const handleClearAllMemories = async () => {
    setIsBusy(true);
    try {
      const headers = await getAgentHeaders();
      const res = await fetch('/api/memory', { method: 'DELETE', headers });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to clear memories');
      setConfirmClearAll(false);
      showNotice('success', `Cleared ${data.deletedCount || 0} stored memories.`);
      await Promise.all([fetchMemories(), fetchSummary()]);
      onMemoryMutated?.();
    } catch (err: any) {
      showNotice('error', err?.message || 'Clear failed');
    } finally {
      setIsBusy(false);
    }
  };

  const handleUpdateSettings = async (updates: Partial<MemorySettings>) => {
    try {
      const headers = await getAgentHeaders();
      const res = await fetch('/api/memory/settings', {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update settings');
      setSettings(data.settings);
      if (isFirebaseSignedIn && data.settings) {
        void saveMemorySettingsToFirestore(data.settings).catch(() => {});
      }
      showNotice('success', 'Memory privacy settings saved.');
    } catch (err: any) {
      showNotice('error', err?.message || 'Settings update failed');
    }
  };

  const handleExportBackup = async () => {
    try {
      const headers = await getAgentHeaders();
      const res = await fetch('/api/memory/export', { headers });
      const data = await res.json();
      if (!res.ok || !data.backup) throw new Error(data.error || 'Export failed');
      const blob = new Blob([JSON.stringify(data.backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `kyron-memory-backup-${Date.now()}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showNotice('success', 'Memory backup JSON exported cleanly.');
    } catch (err: any) {
      showNotice('error', err?.message || 'Backup export failed');
    }
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const headers = await getAgentHeaders();
      const res = await fetch('/api/memory/import', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Import failed');
      showNotice(
        'success',
        `Restored ${data.importedCount} memories (${data.blockedSecretsCount || 0} secrets blocked).`
      );
      await Promise.all([fetchMemories(), fetchSummary()]);
    } catch (err: any) {
      showNotice('error', err?.message || 'Invalid backup file.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="flex-1 h-full overflow-y-auto bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Header */}
      <div className="border-b border-slate-200 dark:border-slate-800/80 px-6 py-4 flex flex-wrap items-center justify-between gap-4 bg-white/80 dark:bg-slate-950/85 backdrop-blur sticky top-0 z-20">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-violet-500/10 border border-violet-500/30 text-violet-600 dark:text-violet-400">
            <Brain className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base font-bold tracking-tight">Personal Memory Center</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Persistent user-isolated memory across chats, voice, research, coding &amp; autonomous agents
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportBackup}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-violet-500/40 text-xs font-medium cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export</span>
          </button>

          <label className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-violet-500/40 text-xs font-medium cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>Restore</span>
            <input type="file" accept=".json" onChange={handleImportBackup} className="hidden" />
          </label>

          {!confirmClearAll ? (
            <button
              type="button"
              onClick={() => setConfirmClearAll(true)}
              disabled={totalCount === 0}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 disabled:opacity-40 text-xs font-semibold cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear All</span>
            </button>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleClearAllMemories}
                disabled={isBusy}
                className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer"
              >
                Confirm Wipe
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearAll(false)}
                className="px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="max-w-6xl mx-auto p-6 space-y-6">
        {notice && (
          <div
            className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-3 ${
              notice.type === 'error'
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-300'
                : notice.type === 'warn'
                ? 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300'
                : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            <span>{notice.text}</span>
            <button type="button" onClick={() => setNotice(null)} className="p-1 cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Stats Grid */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 tabular-nums">
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Active Memories</p>
            <p className="text-xl font-bold mt-1">{stats?.total ?? 0}</p>
          </div>
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Pinned</p>
            <p className="text-xl font-bold text-amber-500 mt-1">{stats?.pinnedCount ?? 0}</p>
          </div>
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Long-Term</p>
            <p className="text-xl font-bold text-violet-500 mt-1">{stats?.longTermCount ?? 0}</p>
          </div>
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Short-Term (TTL)</p>
            <p className="text-xl font-bold text-cyan-500 mt-1">{stats?.shortTermCount ?? 0}</p>
          </div>
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 col-span-2 md:col-span-1">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Conflicts Resolved</p>
            <p className="text-xl font-bold text-emerald-500 mt-1">{stats?.conflictsResolved ?? 0}</p>
          </div>
        </div>

        {/* Pending Sensitive Info Consent Requests */}
        {(pendingConsent.length > 0 || inlineConsentPrompt) && (
          <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-3">
            <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300 text-xs font-bold">
              <AlertTriangle className="w-4 h-4" />
              <span>Explicit Permission Required for Sensitive Personal Information</span>
            </div>
            {(inlineConsentPrompt
              ? [inlineConsentPrompt, ...pendingConsent.filter((p) => p.candidateId !== inlineConsentPrompt.candidateId)]
              : pendingConsent
            ).map((cand) => (
              <div
                key={cand.candidateId}
                className="p-3 rounded-xl bg-white/80 dark:bg-slate-900/90 border border-amber-500/20 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                    <span>{cand.sensitiveLabel}</span>
                    <span className="opacity-60">•</span>
                    <span className="text-slate-500">{cand.reason}</span>
                  </div>
                  <p className="text-xs mt-1 break-words">{cand.content}</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleSaveNewMemory(true, cand)}
                    disabled={isBusy}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
                  >
                    Approve &amp; Save
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDismissPending(cand.candidateId)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Memory Summary + Privacy Settings */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-bold">
                <Sparkles className="w-4 h-4 text-violet-500" />
                <span>AI Memory Summary</span>
              </div>
              <button
                type="button"
                onClick={fetchSummary}
                className="flex items-center gap-1 text-[11px] text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Refresh</span>
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {summaryText || 'Add preferences, active projects, or chat naturally with KYRON to build your personal context.'}
            </p>
            <div className="flex items-center gap-2 pt-1 text-[11px] text-emerald-600 dark:text-emerald-400">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>
                Strict Secret Shield active: passwords, API keys, JWTs, OTPs, CVVs &amp; private keys are never stored.
              </span>
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-bold mb-1">
              <Sliders className="w-4 h-4 text-cyan-500" />
              <span>Memory Controls</span>
            </div>

            {settings && (
              <>
                {[
                  { key: 'memoryEnabled' as const, label: 'Enable Persistent Memory' },
                  { key: 'autoExtract' as const, label: 'Auto-Extract Facts from Chat' },
                  { key: 'askBeforeSensitive' as const, label: 'Ask Before Sensitive Info' },
                  { key: 'allowVoiceMemory' as const, label: 'Use Memory in Voice Mode' },
                  { key: 'allowAgentMemory' as const, label: 'Use Memory in Autonomous Agents' },
                ].map((item) => (
                  <label
                    key={item.key}
                    className="flex items-center justify-between text-xs cursor-pointer py-0.5"
                  >
                    <span className="text-slate-700 dark:text-slate-300">{item.label}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(settings[item.key])}
                      onChange={(e) => handleUpdateSettings({ [item.key]: e.target.checked })}
                      className="accent-violet-600 w-4 h-4 cursor-pointer"
                    />
                  </label>
                ))}

                <div className="pt-1.5 border-t border-slate-200 dark:border-slate-800">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Default Retention Policy
                  </label>
                  <select
                    value={settings.defaultRetentionDays}
                    onChange={(e) =>
                      handleUpdateSettings({ defaultRetentionDays: Number(e.target.value) })
                    }
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-1.5 text-xs outline-none"
                  >
                    {RETENTION_OPTIONS.map((opt) => (
                      <option key={opt.days} value={opt.days}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Manual Memory Composer */}
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold">Add Personal Memory</span>
            <span className="text-[11px] text-slate-500">
              Duplicate facts automatically merge; conflicting preferences resolve cleanly
            </span>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isBusy) void handleSaveNewMemory(false);
              }}
              placeholder="e.g., I prefer concise TypeScript examples and build full-stack Cloud Run apps..."
              className="flex-1 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-xs outline-none focus:border-violet-500"
            />
            <button
              type="button"
              onClick={() => handleSaveNewMemory(false)}
              disabled={isBusy || !newContent.trim() || settings?.memoryEnabled === false}
              className="flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Save Memory</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <select
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
              className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1.5 text-xs outline-none"
            >
              {CATEGORY_OPTIONS.filter((c) => c.id !== 'all').map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>

            <select
              value={newType}
              onChange={(e) => setNewType(e.target.value as MemoryType)}
              className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1.5 text-xs outline-none"
            >
              {TYPE_OPTIONS.filter((t) => t.id !== 'all').map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>

            <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
              <span>Importance: {newImportance}/10</span>
              <input
                type="range"
                min={1}
                max={10}
                value={newImportance}
                onChange={(e) => setNewImportance(Number(e.target.value))}
                className="accent-violet-600 cursor-pointer"
              />
            </label>

            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={newPinned}
                onChange={(e) => setNewPinned(e.target.checked)}
                className="accent-amber-500 cursor-pointer"
              />
              <span>Pin permanently</span>
            </label>
          </div>
        </div>

        {/* Search, Filter & Paginated Memory List */}
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Search saved memories or keywords..."
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl pl-8 pr-3 py-1.5 text-xs outline-none focus:border-violet-500"
              />
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value as MemoryCategory | 'all');
                setPage(1);
              }}
              className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-1.5 text-xs outline-none"
            >
              {CATEGORY_OPTIONS.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>

            <select
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value as MemoryType | 'all');
                setPage(1);
              }}
              className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-1.5 text-xs outline-none"
            >
              {TYPE_OPTIONS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => {
                setPinnedOnly((p) => !p);
                setPage(1);
              }}
              className={`flex items-center gap-1 px-3 py-1.5 rounded-xl border text-xs cursor-pointer ${
                pinnedOnly
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-600 dark:text-amber-300 font-semibold'
                  : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
              }`}
            >
              <Pin className="w-3.5 h-3.5" />
              <span>Pinned</span>
            </button>
          </div>

          {isLoading ? (
            <div className="py-12 text-center text-xs text-slate-500">Loading personal memories...</div>
          ) : memories.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <Brain className="w-8 h-8 text-slate-400 mx-auto opacity-60" />
              <p className="text-xs text-slate-500">
                No memories found matching the current filters. Add a memory above or chat with KYRON naturally.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {memories.map((rec) => {
                const isEditing = editingId === rec.memoryId;
                return (
                  <div
                    key={rec.memoryId}
                    className={`p-3.5 rounded-xl border transition-colors ${
                      rec.pinned
                        ? 'bg-amber-500/5 border-amber-500/30'
                        : 'bg-slate-50 dark:bg-slate-950/70 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    {isEditing ? (
                      <div className="space-y-2.5">
                        <textarea
                          value={editContent}
                          onChange={(e) => setEditContent(e.target.value)}
                          rows={2}
                          className="w-full bg-white dark:bg-slate-900 border border-violet-500 rounded-lg px-3 py-2 text-xs outline-none"
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <select
                              value={editCategory}
                              onChange={(e) => setEditCategory(e.target.value as MemoryCategory)}
                              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2 py-1 text-xs"
                            >
                              {CATEGORY_OPTIONS.filter((c) => c.id !== 'all').map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.label}
                                </option>
                              ))}
                            </select>
                            <span className="text-[11px] text-slate-500">Importance: {editImportance}/10</span>
                            <input
                              type="range"
                              min={1}
                              max={10}
                              value={editImportance}
                              onChange={(e) => setEditImportance(Number(e.target.value))}
                              className="accent-violet-600"
                            />
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleSaveEdit(rec.memoryId)}
                              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-600 text-white text-xs cursor-pointer"
                            >
                              <Check className="w-3 h-3" />
                              <span>Save</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-xs cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <p className="text-xs font-medium leading-relaxed break-words">{rec.content}</p>
                          <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                            <span className="px-1.5 py-0.5 rounded bg-violet-500/10 text-violet-600 dark:text-violet-300 font-medium">
                              {rec.category}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800">
                              {rec.memoryType}
                            </span>
                            <span className="font-mono">Imp {rec.importance}/10</span>
                            {rec.reinforcementCount > 1 && (
                              <span className="text-emerald-600 dark:text-emerald-400">
                                Reinforced ×{rec.reinforcementCount}
                              </span>
                            )}
                            {rec.expiresAtMs && (
                              <span className="flex items-center gap-0.5 text-cyan-600 dark:text-cyan-400">
                                <Clock className="w-3 h-3" />
                                <span>Expires {new Date(rec.expiresAtMs).toLocaleDateString()}</span>
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleTogglePin(rec)}
                            title={rec.pinned ? 'Unpin memory' : 'Pin memory'}
                            className={`p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer ${
                              rec.pinned ? 'text-amber-500' : 'text-slate-400'
                            }`}
                          >
                            {rec.pinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(rec.memoryId);
                              setEditContent(rec.content);
                              setEditCategory(rec.category);
                              setEditImportance(rec.importance);
                            }}
                            title="Edit memory"
                            className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteMemory(rec.memoryId)}
                            title="Delete memory"
                            className="p-1.5 rounded-lg hover:bg-rose-500/15 text-slate-400 hover:text-rose-500 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
              <span className="text-slate-500">
                Page {page} of {totalPages} ({totalCount} total)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Recent Memory Activity Audit */}
        {activity.length > 0 && (
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-bold">
              <ShieldAlert className="w-4 h-4 text-violet-500" />
              <span>Recent Memory Audit Activity</span>
            </div>
            <div className="space-y-1.5 max-h-44 overflow-y-auto">
              {activity.slice(0, 12).map((act) => (
                <div
                  key={act.id}
                  className="flex items-center justify-between gap-3 text-[11px] py-1 border-b border-slate-100 dark:border-slate-800/60 last:border-0"
                >
                  <span className="text-slate-700 dark:text-slate-300 truncate">{act.summary}</span>
                  <span className="text-slate-400 font-mono shrink-0">
                    {new Date(act.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
