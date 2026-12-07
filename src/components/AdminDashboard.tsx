import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldAlert,
  Save,
  Check,
  X,
  Sliders,
  Cpu,
  Database,
  RefreshCw,
  DollarSign,
  Mic,
  CreditCard,
  Lock,
  AlertCircle,
  RotateCcw,
  UserCheck,
  Webhook,
  Activity,
  Unlock,
} from 'lucide-react';
import {
  AdminConfig,
  PlanCatalogEntry,
  PlanTier,
  VoiceProviderStatus,
  VoiceUsageHistoryEntry,
  PaymentGatewayStatus,
} from '../types';
import {
  PAID_PLAN_TIERS,
  PREMIUM_FEATURE_DEFINITIONS,
  planLockKey,
  isFeatureUnlockedForCaller,
  type PremiumFeatureId,
} from '../utils/feature-locks';

interface AdminUnlocksPayload {
  unlockedPlans?: PlanTier[];
  unlockedFeatures?: string[];
  subscription?: any;
  credits?: any;
  entitlements?: any;
}

interface AdminDashboardProps {
  isOpen: boolean;
  onClose: () => void;
  config: AdminConfig;
  onSaveConfig: (newConfig: AdminConfig) => void;
  getAuthHeaders?: () => Promise<Record<string, string>>;
  isFirebaseSignedIn?: boolean;
  isAdmin?: boolean;
  onOpenAuthModal?: () => void;
  dailyQuotaLimit?: number;
  onUnlocksUpdated?: (payload: AdminUnlocksPayload) => void;
  activePlan?: PlanTier;
  onActivateAdminPlan?: (plan: PlanTier, interval: 'monthly' | 'yearly') => Promise<void>;
}

type AdminTab = 'system' | 'voice' | 'plans' | 'payments';

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  isOpen,
  onClose,
  config,
  onSaveConfig,
  getAuthHeaders,
  isFirebaseSignedIn = false,
  isAdmin = false,
  onOpenAuthModal,
  dailyQuotaLimit,
  onUnlocksUpdated,
  activePlan,
  onActivateAdminPlan,
}) => {
  const [activeTab, setActiveTab] = useState<AdminTab>('system');
  const [formData, setFormData] = useState<AdminConfig>(config);
  const [serverDailyLimit, setServerDailyLimit] = useState<number>(dailyQuotaLimit ?? 1500);
  const [saveSuccess, setSaveSuccess] = useState(false);

  const [isLoadingOverview, setIsLoadingOverview] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [quotaStats, setQuotaStats] = useState<any>(null);
  const [persistenceDiag, setPersistenceDiag] = useState<{
    mode: 'firestore' | 'memory_fallback';
    firestoreConnected: boolean;
    hasServiceAccountEnv?: boolean;
    credentialSource?: string;
    isProduction?: boolean;
    isCloudRun?: boolean;
    projectId?: string;
    databaseId?: string;
    failureCode?: string | number | null;
    reason?: string;
    warning?: string;
  } | null>(null);
  const [isTestingPersistence, setIsTestingPersistence] = useState(false);
  const [persistenceProbeResult, setPersistenceProbeResult] = useState<{
    ok: boolean;
    readOk: boolean;
    writeOk: boolean;
    deleteOk: boolean;
    latencyMs: number;
    errorCode?: string | number | null;
    errorMessage?: string | null;
    checkedAt?: string;
  } | null>(null);
  const [voiceProviders, setVoiceProviders] = useState<VoiceProviderStatus[]>([]);
  const [voiceHistory, setVoiceHistory] = useState<VoiceUsageHistoryEntry[]>([]);
  const [ttsHealth, setTtsHealth] = useState<any>(null);
  const [isProbingTts, setIsProbingTts] = useState(false);
  const [plans, setPlans] = useState<PlanCatalogEntry[]>([]);
  const [gateways, setGateways] = useState<PaymentGatewayStatus[]>([]);
  const [adminUnlocks, setAdminUnlocks] = useState<{
    unlockedPlans: PlanTier[];
    unlockedFeatures: string[];
  }>({ unlockedPlans: [], unlockedFeatures: [] });
  const [unlockingKey, setUnlockingKey] = useState<string | null>(null);
  const [pendingPlanConfirm, setPendingPlanConfirm] = useState<PlanTier | null>(null);
  const [adminPlanInterval, setAdminPlanInterval] = useState<'monthly' | 'yearly'>('monthly');
  const [auditData, setAuditData] = useState<{
    orders: any[];
    transactions: any[];
    webhooks: any[];
  }>({ orders: [], transactions: [], webhooks: [] });

  // Grant / Revoke subscription state
  const [grantUid, setGrantUid] = useState('');
  const [grantEmail, setGrantEmail] = useState('');
  const [grantPlan, setGrantPlan] = useState<PlanTier>('pro');
  const [grantInterval, setGrantInterval] = useState<'monthly' | 'yearly'>('monthly');
  const [isMutating, setIsMutating] = useState(false);

  const showBanner = (text: string, type: 'success' | 'error' = 'success') => {
    setActionBanner({ text, type });
    setTimeout(() => setActionBanner(null), 4000);
  };

  const loadVoiceHealth = useCallback(async (probe = false) => {
    setIsProbingTts(true);
    try {
      const res = await fetch(`/api/voice/health${probe ? '?probe=true' : ''}`);
      const data = await res.json().catch(() => null);
      if (res.ok && data) {
        setTtsHealth(data);
        if (probe) {
          showBanner(
            data.healthy ? 'Cloud TTS live connection probe passed.' : 'Cloud TTS probe reported degraded/unhealthy status.',
            data.healthy ? 'success' : 'error'
          );
        }
      }
    } catch (err: any) {
      if (probe) showBanner(err?.message || 'TTS health probe failed.', 'error');
    } finally {
      setIsProbingTts(false);
    }
  }, []);

  const loadAdminOverview = useCallback(async () => {
    if (!isFirebaseSignedIn || !isAdmin || !getAuthHeaders) return;
    setIsLoadingOverview(true);
    setOverviewError(null);
    try {
      const headers = await getAuthHeaders();
      if (!headers.Authorization) {
        throw new Error('Missing Firebase authentication token.');
      }
      const res = await fetch('/api/admin/overview', { headers });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Admin overview failed (${res.status})`);
      }
      if (data.quota) {
        setQuotaStats(data.quota);
        if (typeof data.quota?.metrics?.dailyQuotaLimit === 'number') {
          setServerDailyLimit(data.quota.metrics.dailyQuotaLimit);
        }
      }
      if (data.persistence) setPersistenceDiag(data.persistence);
      if (Array.isArray(data.voiceProviders)) setVoiceProviders(data.voiceProviders);
      if (Array.isArray(data.voiceHistory)) setVoiceHistory(data.voiceHistory);
      if (Array.isArray(data.plans)) setPlans(data.plans);
      if (Array.isArray(data.gateways)) setGateways(data.gateways);
      if (data.audit) setAuditData(data.audit);
      if (data.adminUnlocks) {
        setAdminUnlocks({
          unlockedPlans: Array.isArray(data.adminUnlocks.unlockedPlans) ? data.adminUnlocks.unlockedPlans : [],
          unlockedFeatures: Array.isArray(data.adminUnlocks.unlockedFeatures) ? data.adminUnlocks.unlockedFeatures : [],
        });
      }
    } catch (err: any) {
      setOverviewError(err?.message || 'Unable to fetch admin telemetry.');
    } finally {
      setIsLoadingOverview(false);
    }
  }, [getAuthHeaders, isFirebaseSignedIn, isAdmin]);

  const handleTestPersistence = useCallback(async () => {
    if (!isFirebaseSignedIn || !isAdmin || !getAuthHeaders) return;
    setIsTestingPersistence(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/admin/persistence/test', {
        method: 'POST',
        headers,
      });
      const data = await res.json().catch(() => null);
      if (data?.persistence) setPersistenceDiag(data.persistence);
      if (data?.probe) setPersistenceProbeResult(data.probe);
      if (data?.probe?.ok) {
        showBanner(`Firestore read/write verified (${data.probe.latencyMs}ms).`, 'success');
      } else {
        const msg =
          data?.probe?.errorMessage ||
          data?.error ||
          'Firestore persistence test fell back to Memory Fallback.';
        showBanner(msg, 'error');
      }
    } catch (err: any) {
      showBanner(err?.message || 'Failed to test Firestore persistence.', 'error');
    } finally {
      setIsTestingPersistence(false);
    }
  }, [getAuthHeaders, isFirebaseSignedIn, isAdmin]);

  useEffect(() => {
    if (!isOpen) return;
    setFormData(config);
    void loadAdminOverview();
    void loadVoiceHealth(false);
  }, [isOpen, config, loadAdminOverview, loadVoiceHealth]);

  if (!isOpen) return null;

  const handleSaveSystemConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    onSaveConfig(formData);
    if (getAuthHeaders && isFirebaseSignedIn && isAdmin) {
      try {
        const headers = {
          'Content-Type': 'application/json',
          ...(await getAuthHeaders()),
        };
        const res = await fetch('/api/quota/config', {
          method: 'POST',
          headers,
          body: JSON.stringify({ dailyLimit: Number(serverDailyLimit) || 1500 }),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.metrics) {
          setQuotaStats((prev: any) => ({ ...(prev || {}), metrics: data.metrics }));
        }
      } catch (err: any) {
        showBanner(err?.message || 'Failed to persist server quota limit.', 'error');
      }
    }
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 2500);
  };

  const effectiveActivePlan: PlanTier =
    activePlan || adminUnlocks.unlockedPlans[0] || 'free';

  const handleConfirmAdminPlanActivation = async (targetPlan: PlanTier) => {
    setUnlockingKey(`plan:${targetPlan}`);
    try {
      if (onActivateAdminPlan) {
        await onActivateAdminPlan(targetPlan, adminPlanInterval);
        setAdminUnlocks({
          unlockedPlans: targetPlan === 'free' ? [] : [targetPlan],
          unlockedFeatures: [],
        });
        await loadAdminOverview();
      } else if (getAuthHeaders) {
        const headers = {
          'Content-Type': 'application/json',
          ...(await getAuthHeaders()),
        };
        const res = await fetch('/api/admin/activate-plan', {
          method: 'POST',
          headers,
          body: JSON.stringify({ plan: targetPlan, interval: adminPlanInterval, confirm: true }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Plan activation failed');
        setAdminUnlocks({
          unlockedPlans: Array.isArray(data.unlockedPlans) ? data.unlockedPlans : [],
          unlockedFeatures: Array.isArray(data.unlockedFeatures) ? data.unlockedFeatures : [],
        });
        onUnlocksUpdated?.(data);
      }
      setPendingPlanConfirm(null);
      showBanner(
        targetPlan === 'free'
          ? 'All Admin paid plans locked cleanly (Free state active).'
          : `Activated ${targetPlan.toUpperCase()} (${adminPlanInterval}). Only ${targetPlan.toUpperCase()} features are unlocked.`
      );
    } catch (err: any) {
      showBanner(err?.message || 'Failed to update Admin active plan.', 'error');
    } finally {
      setUnlockingKey(null);
    }
  };

  const handleToggleVoiceProvider = async (provider: VoiceProviderStatus, nextEnabled: boolean, nextPriority: number) => {
    if (!getAuthHeaders) return;
    setIsMutating(true);
    try {
      const headers = {
        'Content-Type': 'application/json',
        ...(await getAuthHeaders()),
      };
      const res = await fetch(`/api/admin/voice-providers/${provider.id}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          displayName: provider.displayName,
          isEnabled: nextEnabled,
          priority: nextPriority,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Provider update failed');
      showBanner(`Updated ${provider.displayName} (Enabled: ${nextEnabled}, Priority: ${nextPriority}).`);
      await loadAdminOverview();
    } catch (err: any) {
      showBanner(err?.message || 'Failed to update voice provider.', 'error');
    } finally {
      setIsMutating(false);
    }
  };

  const handleSavePlan = async (plan: PlanCatalogEntry) => {
    if (!getAuthHeaders) return;
    setIsMutating(true);
    try {
      const headers = {
        'Content-Type': 'application/json',
        ...(await getAuthHeaders()),
      };
      const res = await fetch(`/api/admin/plans/${plan.id}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify(plan),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to update plan');
      showBanner(`Saved database pricing & credits for ${plan.name}.`);
      await loadAdminOverview();
    } catch (err: any) {
      showBanner(err?.message || 'Plan update failed.', 'error');
    } finally {
      setIsMutating(false);
    }
  };

  const handleGrantOrRevoke = async (action: 'grant' | 'revoke') => {
    if (!getAuthHeaders || !grantUid.trim()) {
      showBanner('Please enter the target Firebase User UID.', 'error');
      return;
    }
    setIsMutating(true);
    try {
      const headers = {
        'Content-Type': 'application/json',
        ...(await getAuthHeaders()),
      };
      const res = await fetch('/api/admin/grant-subscription', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          targetUserId: grantUid.trim(),
          targetEmail: grantEmail.trim() || undefined,
          plan: grantPlan,
          interval: grantInterval,
          action,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Operation failed');
      showBanner(data.message || `Subscription ${action} succeeded.`);
      await loadAdminOverview();
    } catch (err: any) {
      showBanner(err?.message || 'Failed to update user subscription.', 'error');
    } finally {
      setIsMutating(false);
    }
  };

  const handleRefundTransaction = async (tx: any) => {
    if (!getAuthHeaders) return;
    setIsMutating(true);
    try {
      const headers = {
        'Content-Type': 'application/json',
        ...(await getAuthHeaders()),
      };
      const res = await fetch('/api/admin/refund', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          transactionId: tx.transactionId,
          orderId: tx.orderId,
          reason: 'Refund issued by KYRON Admin',
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Gateway refund failed');
      showBanner(data.message || 'Refund processed and user plan reverted.');
      await loadAdminOverview();
    } catch (err: any) {
      showBanner(err?.message || 'Refund error.', 'error');
    } finally {
      setIsMutating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200">
      <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-5xl w-full max-h-[92vh] overflow-y-auto shadow-2xl flex flex-col">
        {/* Top Header */}
        <div className="p-5 sm:p-6 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 sticky top-0 bg-slate-900/95 backdrop-blur z-20">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-rose-600 to-amber-600 flex items-center justify-center text-white shadow-lg shadow-rose-600/20">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-white tracking-tight">KYRON Admin Control Center</h2>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 font-bold">
                  ROLE-VERIFIED
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Manage AI voice providers, DB subscription plans, verified payments, refunds & quotas
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isFirebaseSignedIn && isAdmin && (
              <button
                type="button"
                onClick={() => void loadAdminOverview()}
                disabled={isLoadingOverview}
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingOverview ? 'animate-spin' : ''}`} />
                <span>Sync</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Admin Authentication Gate */}
        {!isFirebaseSignedIn || !isAdmin ? (
          <div className="p-10 flex flex-col items-center justify-center text-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-rose-400">
              <Lock className="w-7 h-7" />
            </div>
            <div className="max-w-md space-y-2">
              <h3 className="text-base font-bold text-white">Verified Administrator Sign-In Required</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Billing ledgers, payment refunds, voice provider routing, and database plan controls are strictly restricted to cryptographically verified administrator Firebase sessions.
              </p>
            </div>
            {onOpenAuthModal && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAuthModal();
                }}
                className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 text-white font-semibold text-xs cursor-pointer"
              >
                Sign in with Administrator Google Account
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Navigation Tabs */}
            <div className="px-4 sm:px-6 pt-3 sm:pt-4 border-b border-slate-800 flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar">
              {[
                { id: 'system', label: 'System & Quotas', icon: Sliders },
                { id: 'voice', label: 'Voice Providers & Logs', icon: Mic },
                { id: 'plans', label: 'Plans & Pricing', icon: DollarSign },
                { id: 'payments', label: 'Payments, Refunds & Grants', icon: CreditCard },
              ].map((t) => {
                const Icon = t.icon;
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id as AdminTab)}
                    className={`flex items-center gap-2 px-3 sm:px-4 py-2.5 rounded-t-xl text-xs font-semibold border-b-2 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'border-rose-500 text-white bg-slate-950/60'
                        : 'border-transparent text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            {actionBanner && (
              <div
                className={`mx-4 sm:mx-6 mt-4 p-3 rounded-xl border text-xs flex items-center justify-between ${
                  actionBanner.type === 'error'
                    ? 'bg-rose-950/40 border-rose-500/40 text-rose-200'
                    : 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
                }`}
              >
                <span>{actionBanner.text}</span>
                <button type="button" onClick={() => setActionBanner(null)} className="cursor-pointer">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {overviewError && (
              <div className="mx-4 sm:mx-6 mt-4 p-3 rounded-xl bg-rose-950/40 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{overviewError}</span>
              </div>
            )}

            {/* TAB 1: SYSTEM & QUOTAS */}
            {activeTab === 'system' && (
              <form onSubmit={handleSaveSystemConfig} className="p-4 sm:p-6 flex flex-col gap-5 sm:gap-6">
                {persistenceDiag && !persistenceDiag.firestoreConnected && persistenceDiag.warning && (
                  <div className="p-3.5 rounded-2xl bg-amber-950/35 border border-amber-500/35 text-xs text-amber-200 flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <div className="space-y-1 min-w-0">
                        <p className="font-semibold text-amber-100">
                          Firestore Persistence Inactive ({persistenceDiag.isProduction ? 'Production Warning' : 'Local Runtime'})
                        </p>
                        <p className="text-[11px] text-amber-200/85 leading-relaxed">{persistenceDiag.warning}</p>
                        {persistenceDiag.projectId && (
                          <p className="text-[10px] font-mono text-amber-300/80 break-words">
                            Target: project={persistenceDiag.projectId} · db={persistenceDiag.databaseId || '(default)'} · auth={persistenceDiag.credentialSource || 'none'}
                          </p>
                        )}
                        {persistenceDiag.reason && (
                          <p className="text-[10px] font-mono text-amber-300/95 break-words">
                            Diagnostic: {persistenceDiag.reason}
                          </p>
                        )}
                        {persistenceProbeResult && (
                          <p className="text-[10px] font-mono text-amber-200/85 break-words">
                            Probe: write={String(persistenceProbeResult.writeOk)} · read={String(persistenceProbeResult.readOk)} · delete={String(persistenceProbeResult.deleteOk)} ({persistenceProbeResult.latencyMs}ms)
                          </p>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleTestPersistence()}
                      disabled={isTestingPersistence}
                      className="shrink-0 px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-[11px] font-semibold text-amber-100 transition-colors disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
                    >
                      <RefreshCw className={`w-3 h-3 ${isTestingPersistence ? 'animate-spin' : ''}`} />
                      <span>{isTestingPersistence ? 'Testing...' : 'Test Read/Write'}</span>
                    </button>
                  </div>
                )}

                {/* Live System Metrics Quick Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex flex-col min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-400 uppercase tracking-wider font-semibold">
                        Persistence Mode
                      </span>
                      {persistenceDiag?.firestoreConnected && (
                        <button
                          type="button"
                          onClick={() => void handleTestPersistence()}
                          disabled={isTestingPersistence}
                          title="Run live Firestore write/read/delete verification"
                          className="text-[10px] text-emerald-300/90 hover:text-emerald-200 underline cursor-pointer disabled:opacity-50"
                        >
                          {isTestingPersistence ? 'Testing...' : 'Verify'}
                        </button>
                      )}
                    </div>
                    <span
                      className={`text-xs font-bold flex items-center gap-1.5 mt-1 ${
                        persistenceDiag?.firestoreConnected ? 'text-emerald-400' : 'text-amber-400'
                      }`}
                    >
                      <Database className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">
                        {persistenceDiag?.firestoreConnected ? 'Firestore Live' : 'Memory Fallback'}
                      </span>
                    </span>
                    <span className="text-[10px] text-slate-500 mt-0.5 truncate" title={persistenceDiag?.reason || ''}>
                      {persistenceDiag?.firestoreConnected
                        ? `Active (${persistenceDiag.credentialSource === 'service_account_json' ? 'Service Account' : 'Cloud ADC'})`
                        : persistenceDiag?.credentialSource === 'application_default'
                        ? `ADC Active · Check IAM/Tier (${persistenceDiag.failureCode ?? 'denied'})`
                        : 'Configure ADC IAM or Service Account'}
                    </span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex flex-col">
                    <span className="text-[11px] text-slate-400 uppercase tracking-wider font-semibold">
                      Requests Today
                    </span>
                    <span className="text-sm font-bold text-indigo-400 font-mono mt-1">
                      {quotaStats?.metrics?.todayRequests ?? 0}
                    </span>
                    <span className="text-[10px] text-slate-500">
                      Cache hits: {quotaStats?.metrics?.cacheHits ?? 0}
                    </span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex flex-col">
                    <span className="text-[11px] text-slate-400 uppercase tracking-wider font-semibold">
                      Voice API Calls
                    </span>
                    <span className="text-sm font-bold text-cyan-400 font-mono mt-1">
                      {voiceHistory.length}
                    </span>
                    <span className="text-[10px] text-slate-500">
                      Errors: {voiceHistory.filter((v) => v.status === 'failed').length}
                    </span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex flex-col">
                    <span className="text-[11px] text-slate-400 uppercase tracking-wider font-semibold">
                      Verified Orders
                    </span>
                    <span className="text-sm font-bold text-emerald-400 font-mono mt-1">
                      {auditData.transactions.length}
                    </span>
                    <span className="text-[10px] text-slate-500">
                      Total Orders: {auditData.orders.length}
                    </span>
                  </div>
                </div>

                {/* Configured Payment Gateways Overview */}
                <div className="bg-slate-950 p-5 rounded-2xl border border-slate-800 space-y-3">
                  <div className="flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-emerald-400" />
                    <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                      Payment Gateways Status
                    </h3>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    {gateways.map((gw) => (
                      <div key={gw.id} className="p-3 rounded-xl bg-slate-900 border border-slate-800">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-white">{gw.name}</span>
                          <span
                            className={`text-[9px] px-1.5 py-0.5 rounded font-bold uppercase ${
                              gw.configured
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-rose-500/20 text-rose-300'
                            }`}
                          >
                            {gw.configured ? (gw.isLiveMode ? 'Live' : 'Test') : 'Unconfigured'}
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-400 mt-1">
                          {gw.configured
                            ? gw.methods.join(', ')
                            : `Missing: ${gw.missingEnvVars.join(', ')}`}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Daily Quota Limits Configuration */}
                <div className="bg-slate-950 p-5 rounded-2xl border border-slate-800 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Sliders className="w-4 h-4 text-indigo-400" />
                      <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                        Server API Quotas &amp; Tier Defaults
                      </h3>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="text-[11px] text-slate-400">Global API Daily Limit:</label>
                      <input
                        type="number"
                        min={50}
                        value={serverDailyLimit}
                        onChange={(e) => setServerDailyLimit(Number(e.target.value))}
                        className="w-24 bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1 text-xs text-white font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-3">
                      <span className="text-xs font-bold text-slate-300 block">Free Tier Limits</span>
                      <div>
                        <label className="text-[11px] text-slate-400 block mb-1">Daily Messages</label>
                        <input
                          type="number"
                          value={formData.freeDailyMessages}
                          onChange={(e) => setFormData({ ...formData, freeDailyMessages: Number(e.target.value) })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-white"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] text-slate-400 block mb-1">Daily Images</label>
                        <input
                          type="number"
                          value={formData.freeDailyImages}
                          onChange={(e) => setFormData({ ...formData, freeDailyImages: Number(e.target.value) })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-white"
                        />
                      </div>
                    </div>

                    <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-3">
                      <span className="text-xs font-bold text-indigo-300 block">Pro Tier Limits</span>
                      <div>
                        <label className="text-[11px] text-slate-400 block mb-1">Daily Messages</label>
                        <input
                          type="number"
                          value={formData.proDailyMessages}
                          onChange={(e) => setFormData({ ...formData, proDailyMessages: Number(e.target.value) })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-white"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] text-slate-400 block mb-1">Daily Images</label>
                        <input
                          type="number"
                          value={formData.proDailyImages}
                          onChange={(e) => setFormData({ ...formData, proDailyImages: Number(e.target.value) })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-white"
                        />
                      </div>
                    </div>

                    <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-3">
                      <span className="text-xs font-bold text-purple-300 block">Premium / Ultra Limits</span>
                      <div>
                        <label className="text-[11px] text-slate-400 block mb-1">Daily Messages (-1 Unl)</label>
                        <input
                          type="number"
                          value={formData.ultraDailyMessages}
                          onChange={(e) => setFormData({ ...formData, ultraDailyMessages: Number(e.target.value) })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-white"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] text-slate-400 block mb-1">Daily Images</label>
                        <input
                          type="number"
                          value={formData.ultraDailyImages}
                          onChange={(e) => setFormData({ ...formData, ultraDailyImages: Number(e.target.value) })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-white"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* AI Model Routing Override */}
                <div className="bg-slate-950 p-5 rounded-2xl border border-slate-800 space-y-3">
                  <div className="flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-purple-400" />
                    <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                      AI Engine Model Cascade
                    </h3>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {[
                      {
                        id: 'gemini-3.5-flash-lite',
                        label: 'Gemini 3.5 Flash-Lite (Recommended)',
                        desc: 'Ultra-low latency (~680ms TTFT)',
                      },
                      {
                        id: 'gemini-4-hydrogen',
                        label: 'Gemini 4 Hydrogen',
                        desc: 'Advanced reasoning & complex analysis',
                      },
                    ].map((mod) => (
                      <button
                        key={mod.id}
                        type="button"
                        onClick={() => setFormData({ ...formData, activeModelOverride: mod.id })}
                        className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                          formData.activeModelOverride === mod.id
                            ? 'bg-purple-950/40 border-purple-500 text-white ring-1 ring-purple-500/30'
                            : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <div className="text-xs font-semibold">{mod.label}</div>
                        <div className="text-[10px] text-slate-500 mt-0.5">{mod.desc}</div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* KYRON.AI Brand Watermark Controls */}
                <div className="bg-slate-950 p-5 rounded-2xl border border-slate-800 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <ShieldAlert className="w-4 h-4 text-amber-400" />
                      <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                        KYRON.AI Brand Watermark
                      </h3>
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-300">
                      <input
                        type="checkbox"
                        checked={formData.watermarkConfig?.enabled ?? true}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            watermarkConfig: {
                              ...(formData.watermarkConfig || {
                                text: 'KYRON.AI',
                                placement: 'bottom-right',
                                opacity: 0.85,
                                style: 'subtle',
                                fontSize: 16,
                              }),
                              enabled: e.target.checked,
                            },
                          })
                        }
                        className="rounded border-slate-700 bg-slate-900 text-indigo-600 focus:ring-0"
                      />
                      <span>Enable Watermark</span>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="text-[11px] text-slate-400 block mb-1">Brand Text</label>
                      <input
                        type="text"
                        value={formData.watermarkConfig?.text || 'KYRON.AI'}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            watermarkConfig: {
                              ...(formData.watermarkConfig || {
                                enabled: true,
                                placement: 'bottom-right',
                                opacity: 0.85,
                                style: 'subtle',
                                fontSize: 16,
                              }),
                              text: e.target.value,
                            },
                          })
                        }
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-white"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] text-slate-400 block mb-1">Placement</label>
                      <select
                        value={formData.watermarkConfig?.placement || 'bottom-right'}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            watermarkConfig: {
                              ...(formData.watermarkConfig || {
                                enabled: true,
                                text: 'KYRON.AI',
                                opacity: 0.85,
                                style: 'subtle',
                                fontSize: 16,
                              }),
                              placement: e.target.value as any,
                            },
                          })
                        }
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white"
                      >
                        <option value="bottom-right">Bottom Right</option>
                        <option value="bottom-left">Bottom Left</option>
                        <option value="top-right">Top Right</option>
                        <option value="top-left">Top Left</option>
                        <option value="center">Center</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-[11px] text-slate-400 block mb-1">
                        Opacity ({Math.round((formData.watermarkConfig?.opacity ?? 0.85) * 100)}%)
                      </label>
                      <input
                        type="range"
                        min="0.2"
                        max="1.0"
                        step="0.05"
                        value={formData.watermarkConfig?.opacity ?? 0.85}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            watermarkConfig: {
                              ...(formData.watermarkConfig || {
                                enabled: true,
                                text: 'KYRON.AI',
                                placement: 'bottom-right',
                                style: 'subtle',
                                fontSize: 16,
                              }),
                              opacity: Number(e.target.value),
                            },
                          })
                        }
                        className="w-full"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-4 border-t border-slate-800">
                  {saveSuccess ? (
                    <span className="text-xs text-emerald-400 flex items-center gap-1.5 font-semibold">
                      <Check className="w-4 h-4" />
                      <span>Configuration saved!</span>
                    </span>
                  ) : (
                    <span className="text-xs text-slate-500">Environment secrets are managed securely on server.</span>
                  )}
                  <button
                    type="submit"
                    className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-rose-600 to-amber-600 hover:from-rose-500 hover:to-amber-500 text-white font-semibold text-xs shadow-lg cursor-pointer"
                  >
                    <Save className="w-4 h-4" />
                    <span>Save System Settings</span>
                  </button>
                </div>
              </form>
            )}

            {/* TAB 2: VOICE PROVIDERS & USAGE LOGS */}
            {activeTab === 'voice' && (
              <div className="p-6 flex flex-col gap-6">
                {/* Cloud Speech Engine & Probe Diagnostics (Admin Only) */}
                <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-white flex items-center gap-2">
                        <Activity className="w-4 h-4 text-emerald-400" />
                        <span>Cloud Speech Engine Diagnostics &amp; Live Probe</span>
                      </h3>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Primary Model: {ttsHealth?.primaryModel || 'gemini-2.5-flash-preview-tts'} •{' '}
                        Status: {ttsHealth?.healthy ? 'Healthy' : ttsHealth ? 'Degraded / Cooldown' : 'Checking...'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={isProbingTts}
                      onClick={() => void loadVoiceHealth(true)}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-500/40 text-cyan-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isProbingTts ? 'animate-spin' : ''}`} />
                      <span>{isProbingTts ? 'Probing Cloud TTS...' : 'Run Live TTS Probe'}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                    <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
                      <span className="text-[10px] text-slate-400 block">TTS Requests</span>
                      <span className="font-mono font-bold text-white">{quotaStats?.metrics?.tts?.totalRequests ?? 0}</span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
                      <span className="text-[10px] text-slate-400 block">TTS Cache Hits</span>
                      <span className="font-mono font-bold text-emerald-400">{quotaStats?.metrics?.tts?.cacheHits ?? 0}</span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
                      <span className="text-[10px] text-slate-400 block">429 Rate Limits</span>
                      <span className="font-mono font-bold text-amber-400">{quotaStats?.metrics?.tts?.quota429Errors ?? 0}</span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
                      <span className="text-[10px] text-slate-400 block">Active Provider</span>
                      <span className="font-mono font-bold text-cyan-300 truncate block">
                        {quotaStats?.metrics?.tts?.lastProviderUsed || 'Gemini Neural TTS'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-white flex items-center gap-2">
                      <Mic className="w-4 h-4 text-cyan-400" />
                      Multi-Provider Voice Orchestration &amp; Failover Priority
                    </h3>
                    <span className="text-[11px] text-slate-400">Lower priority number = preferred first</span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {voiceProviders.map((prov) => (
                      <div
                        key={prov.id}
                        className="p-4 rounded-2xl bg-slate-950 border border-slate-800 flex flex-col justify-between gap-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-bold text-white">{prov.displayName}</span>
                              {prov.supportsHindi && (
                                <span className="text-[9px] px-1.5 py-0.5 rounded bg-orange-500/20 text-orange-300 font-bold">
                                  HINDI
                                </span>
                              )}
                              {prov.supportsStreaming && (
                                <span className="text-[9px] px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 font-bold">
                                  STREAM
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-400 mt-1">{prov.description}</p>
                            {!prov.configured && prov.missingEnvVars.length > 0 && (
                              <p className="text-[10px] text-amber-400 mt-1 font-mono">
                                Missing Env: {prov.missingEnvVars.join(', ')}
                              </p>
                            )}
                          </div>

                          <span
                            className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase shrink-0 ${
                              prov.available
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : prov.configured
                                ? 'bg-slate-800 text-slate-400'
                                : 'bg-rose-500/20 text-rose-300'
                            }`}
                          >
                            {prov.available ? 'Active' : prov.configured ? 'Disabled' : 'Unconfigured'}
                          </span>
                        </div>

                        <div className="flex items-center justify-between pt-2 border-t border-slate-800/80 gap-3">
                          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                            <input
                              type="checkbox"
                              disabled={isMutating}
                              checked={prov.isEnabled}
                              onChange={(e) => void handleToggleVoiceProvider(prov, e.target.checked, prov.priority)}
                              className="rounded border-slate-700 bg-slate-900 text-cyan-500"
                            />
                            <span>Enable in Voice Catalog</span>
                          </label>

                          <div className="flex items-center gap-1.5">
                            <span className="text-[11px] text-slate-400">Priority:</span>
                            <input
                              type="number"
                              min={1}
                              max={99}
                              defaultValue={prov.priority}
                              onBlur={(e) => {
                                const val = Number(e.target.value);
                                if (Number.isFinite(val) && val !== prov.priority) {
                                  void handleToggleVoiceProvider(prov, prov.isEnabled, val);
                                }
                              }}
                              className="w-14 bg-slate-900 border border-slate-800 rounded-lg px-2 py-1 text-xs text-white text-center font-mono"
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Voice Usage & Error Logs */}
                <div className="space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-white flex items-center gap-2">
                    <Activity className="w-4 h-4 text-indigo-400" />
                    Recent Voice API Calls & Error Logs
                  </h3>
                  <div className="border border-slate-800 rounded-2xl overflow-hidden bg-slate-950">
                    {voiceHistory.length === 0 ? (
                      <p className="p-6 text-center text-xs text-slate-500">No voice synthesis calls logged yet.</p>
                    ) : (
                      <div className="divide-y divide-slate-800 max-h-72 overflow-y-auto">
                        {voiceHistory.map((item) => (
                          <div
                            key={item.usageId}
                            className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                          >
                            <div>
                              <span className="font-bold text-white">{item.providerId.toUpperCase()}</span>
                              <span className="text-slate-400 mx-1.5">•</span>
                              <span className="text-cyan-300 font-mono">{item.voiceId}</span>
                              <span className="text-slate-500 ml-2 text-[11px]">
                                ({item.characterCount} chars • {item.latencyMs}ms)
                              </span>
                              {item.errorMessage && (
                                <p className="text-[11px] text-rose-400 mt-0.5">{item.errorMessage}</p>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] font-mono text-slate-400">
                                -{item.creditsUsed} credits
                              </span>
                              <span
                                className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase ${
                                  item.status === 'success'
                                    ? 'bg-emerald-500/20 text-emerald-300'
                                    : item.status === 'fallback'
                                    ? 'bg-amber-500/20 text-amber-300'
                                    : 'bg-rose-500/20 text-rose-300'
                                }`}
                              >
                                {item.status}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: DYNAMIC DATABASE PLANS & ADMIN SINGLE-PLAN ACTIVATION */}
            {activeTab === 'plans' && (
              <div className="p-6 flex flex-col gap-6">
                {/* Admin Single-Plan Activation Control */}
                <div className="p-5 rounded-2xl bg-slate-950 border border-slate-800 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                        <Lock className="w-4 h-4 text-emerald-400" />
                        <span>Admin Single-Plan Activation Control</span>
                      </h3>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        All paid tiers start locked by default even for Admin. Select one plan and confirm to unlock only that plan&apos;s features while all other paid tiers stay locked.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={adminPlanInterval}
                        onChange={(e) => setAdminPlanInterval(e.target.value as 'monthly' | 'yearly')}
                        aria-label="Admin plan interval"
                        className="bg-slate-900 border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-white"
                      >
                        <option value="monthly">Monthly</option>
                        <option value="yearly">Yearly</option>
                      </select>
                      {effectiveActivePlan !== 'free' && (
                        <button
                          type="button"
                          disabled={unlockingKey !== null}
                          onClick={() => setPendingPlanConfirm('free')}
                          className="min-h-[36px] px-3 py-1.5 rounded-xl bg-rose-600/15 hover:bg-rose-600/25 border border-rose-500/35 text-rose-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Deactivate to Free</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {pendingPlanConfirm !== null && (
                    <div className="p-3.5 rounded-xl bg-indigo-950/60 border border-indigo-500/50 flex flex-wrap items-center justify-between gap-3">
                      <span className="text-xs text-indigo-100">
                        {pendingPlanConfirm === 'free'
                          ? 'Confirm locking all paid plans and returning Admin to the Free tier?'
                          : `Confirm activating ${pendingPlanConfirm.toUpperCase()} (${adminPlanInterval})? Only ${pendingPlanConfirm.toUpperCase()} features will unlock; all other paid plans stay locked.`}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setPendingPlanConfirm(null)}
                          className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200 text-xs cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={unlockingKey !== null}
                          onClick={() => void handleConfirmAdminPlanActivation(pendingPlanConfirm)}
                          className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                        >
                          {unlockingKey !== null ? 'Updating...' : 'Confirm Activation'}
                        </button>
                      </div>
                    </div>
                  )}

                  <div>
                    <p className="text-[11px] font-semibold text-slate-300 uppercase tracking-wider mb-2">
                      Subscription Tiers (Active: {effectiveActivePlan.toUpperCase()})
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                      {PAID_PLAN_TIERS.map((tier) => {
                        const key = planLockKey(tier);
                        const isSelectedActive = effectiveActivePlan === tier;
                        const busy = unlockingKey === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            disabled={busy || isSelectedActive}
                            onClick={() => setPendingPlanConfirm(tier)}
                            className={`p-3 rounded-xl border text-left transition-all disabled:opacity-75 ${
                              isSelectedActive
                                ? 'bg-emerald-950/40 border-emerald-500/45 text-emerald-100 cursor-default'
                                : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-indigo-500/50 cursor-pointer'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-xs font-bold uppercase">{tier}</span>
                              {isSelectedActive ? (
                                <Unlock className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <Lock className="w-3.5 h-3.5 text-slate-500" />
                              )}
                            </div>
                            <span className="text-[10px] block mt-1 text-slate-400">
                              {busy ? 'Activating...' : isSelectedActive ? 'Active Plan' : 'Locked — Select to Activate'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <p className="text-[11px] font-semibold text-slate-300 uppercase tracking-wider mb-2">
                      Feature Entitlements for {effectiveActivePlan.toUpperCase()}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                      {Object.values(PREMIUM_FEATURE_DEFINITIONS).map((def) => {
                        const unlocked = isFeatureUnlockedForCaller({
                          featureId: def.id as PremiumFeatureId,
                          isAdmin: true,
                          currentPlan: effectiveActivePlan,
                          unlockedFeatures: adminUnlocks.unlockedFeatures,
                        });
                        return (
                          <div
                            key={def.key}
                            className={`p-3 rounded-xl border text-left ${
                              unlocked
                                ? 'bg-emerald-950/35 border-emerald-500/40 text-emerald-100'
                                : 'bg-slate-900 border-slate-800 text-slate-400'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-xs font-semibold truncate">{def.label}</span>
                              {unlocked ? (
                                <Unlock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              ) : (
                                <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                              )}
                            </div>
                            <span className="text-[10px] block mt-1 text-slate-400">
                              {unlocked
                                ? `Unlocked by ${effectiveActivePlan.toUpperCase()}`
                                : `Locked (Requires ${def.minimumNormalPlan.toUpperCase()})`}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <p className="text-xs text-slate-400">
                  Update live plan prices, monthly credit allowances, and daily limits. Payment orders strictly calculate totals from these verified database values.
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {plans.map((plan) => (
                    <PlanEditorCard
                      key={plan.id}
                      plan={plan}
                      disabled={isMutating}
                      onSave={handleSavePlan}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* TAB 4: VERIFIED PAYMENTS, REFUNDS & USER GRANTS */}
            {activeTab === 'payments' && (
              <div className="p-6 flex flex-col gap-6">
                {/* Manual Admin Plan Grant / Revoke */}
                <div className="p-5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
                  <div className="flex items-center gap-2">
                    <UserCheck className="w-4 h-4 text-emerald-400" />
                    <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                      Admin Plan Grant / Revoke (Firestore Persistent)
                    </h3>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <input
                      type="text"
                      value={grantUid}
                      onChange={(e) => setGrantUid(e.target.value)}
                      placeholder="Target Firebase UID"
                      className="bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
                    />
                    <input
                      type="email"
                      value={grantEmail}
                      onChange={(e) => setGrantEmail(e.target.value)}
                      placeholder="User Email (optional)"
                      className="bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
                    />
                    <select
                      value={grantPlan}
                      onChange={(e) => setGrantPlan(e.target.value as PlanTier)}
                      className="bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
                    >
                      <option value="free">Free</option>
                      <option value="basic">Basic</option>
                      <option value="pro">Pro</option>
                      <option value="premium">Premium</option>
                      <option value="ultra">Ultra</option>
                    </select>
                    <select
                      value={grantInterval}
                      onChange={(e) => setGrantInterval(e.target.value as 'monthly' | 'yearly')}
                      className="bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
                    >
                      <option value="monthly">Monthly</option>
                      <option value="yearly">Yearly</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isMutating}
                      onClick={() => void handleGrantOrRevoke('grant')}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      Grant Plan & Credits
                    </button>
                    <button
                      type="button"
                      disabled={isMutating}
                      onClick={() => void handleGrantOrRevoke('revoke')}
                      className="px-4 py-2 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-rose-300 text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      Revoke to Free Tier
                    </button>
                  </div>
                </div>

                {/* Verified Transactions + Refund Controls */}
                <div className="space-y-2">
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                    Verified Payment Transactions ({auditData.transactions.length})
                  </h3>
                  <div className="border border-slate-800 rounded-2xl overflow-hidden bg-slate-950 divide-y divide-slate-800">
                    {auditData.transactions.length === 0 ? (
                      <p className="p-6 text-center text-xs text-slate-500">No verified transactions yet.</p>
                    ) : (
                      auditData.transactions.map((tx) => (
                        <div
                          key={tx.transactionId}
                          className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                        >
                          <div>
                            <div className="font-bold text-white">
                              {tx.invoiceNumber} • {tx.gateway?.toUpperCase()} ({tx.planId?.toUpperCase()})
                            </div>
                            <div className="text-[11px] text-slate-400 font-mono">
                              User: {tx.userEmail || tx.userId} • Ref: {tx.gatewayPaymentId}
                            </div>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="font-mono font-bold text-emerald-400">
                              {tx.currency === 'USD' ? `$${tx.amount}` : `₹${tx.amount}`}
                            </span>
                            <span
                              className={`text-[10px] px-2 py-0.5 rounded-full uppercase font-bold ${
                                tx.status === 'paid'
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-purple-500/20 text-purple-300'
                              }`}
                            >
                              {tx.status}
                            </span>
                            {tx.status === 'paid' && (
                              <button
                                type="button"
                                disabled={isMutating}
                                onClick={() => void handleRefundTransaction(tx)}
                                className="px-2.5 py-1 rounded-lg bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-rose-300 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Issue Refund</span>
                              </button>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Payment Orders & Webhook Audit */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                      Checkout Orders ({auditData.orders.length})
                    </h3>
                    <div className="border border-slate-800 rounded-2xl bg-slate-950 divide-y divide-slate-800 max-h-64 overflow-y-auto">
                      {auditData.orders.length === 0 ? (
                        <p className="p-5 text-center text-xs text-slate-500">No checkout orders created yet.</p>
                      ) : (
                        auditData.orders.map((ord) => (
                          <div key={ord.orderId} className="p-3 text-xs flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-mono text-white truncate">{ord.orderId}</div>
                              <div className="text-[10px] text-slate-400">
                                {ord.gateway} • {ord.planId} ({ord.interval}) •{' '}
                                {ord.currency === 'USD' ? `$${ord.amountMinor / 100}` : `₹${ord.amountMinor / 100}`}
                              </div>
                            </div>
                            <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-200 uppercase font-bold">
                              {ord.status}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <h3 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                      <Webhook className="w-3.5 h-3.5 text-cyan-400" />
                      Verified Webhook Events ({auditData.webhooks.length})
                    </h3>
                    <div className="border border-slate-800 rounded-2xl bg-slate-950 divide-y divide-slate-800 max-h-64 overflow-y-auto">
                      {auditData.webhooks.length === 0 ? (
                        <p className="p-5 text-center text-xs text-slate-500">No webhook events processed yet.</p>
                      ) : (
                        auditData.webhooks.map((wh) => (
                          <div key={wh.eventId} className="p-3 text-xs flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-mono text-cyan-300 truncate">{wh.eventType || wh.eventId}</div>
                              <div className="text-[10px] text-slate-400 truncate">
                                {wh.gateway} • Order: {wh.orderId || 'N/A'}
                              </div>
                            </div>
                            <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold">
                              VERIFIED
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

const PlanEditorCard: React.FC<{
  plan: PlanCatalogEntry;
  disabled: boolean;
  onSave: (plan: PlanCatalogEntry) => Promise<void>;
}> = ({ plan, disabled, onSave }) => {
  const [draft, setDraft] = useState<PlanCatalogEntry>(plan);
  useEffect(() => {
    setDraft(plan);
  }, [plan]);

  return (
    <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <span className="text-sm font-bold text-white">{draft.name}</span>
          <span className="ml-2 text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 uppercase">
            {draft.id}
          </span>
        </div>
        <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={draft.isActive}
            onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })}
            className="rounded border-slate-700 bg-slate-900 text-emerald-500"
          />
          <span>Active</span>
        </label>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
        <div>
          <label className="text-[10px] text-slate-400 block mb-1">Monthly (₹ INR)</label>
          <input
            type="number"
            value={draft.monthlyPriceINR}
            onChange={(e) => setDraft({ ...draft, monthlyPriceINR: Number(e.target.value) })}
            className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white"
          />
        </div>
        <div>
          <label className="text-[10px] text-slate-400 block mb-1">Yearly (₹ INR)</label>
          <input
            type="number"
            value={draft.yearlyPriceINR}
            onChange={(e) => setDraft({ ...draft, yearlyPriceINR: Number(e.target.value) })}
            className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white"
          />
        </div>
        <div>
          <label className="text-[10px] text-slate-400 block mb-1">Monthly ($ USD)</label>
          <input
            type="number"
            value={draft.monthlyPriceUSD}
            onChange={(e) => setDraft({ ...draft, monthlyPriceUSD: Number(e.target.value) })}
            className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white"
          />
        </div>
        <div>
          <label className="text-[10px] text-slate-400 block mb-1">Yearly ($ USD)</label>
          <input
            type="number"
            value={draft.yearlyPriceUSD}
            onChange={(e) => setDraft({ ...draft, yearlyPriceUSD: Number(e.target.value) })}
            className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white"
          />
        </div>
        <div>
          <label className="text-[10px] text-slate-400 block mb-1">Monthly Credits</label>
          <input
            type="number"
            value={draft.monthlyCredits}
            onChange={(e) => setDraft({ ...draft, monthlyCredits: Number(e.target.value) })}
            className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white"
          />
        </div>
        <div>
          <label className="text-[10px] text-slate-400 block mb-1">Daily Msg (-1 Unl)</label>
          <input
            type="number"
            value={draft.dailyMessageLimit}
            onChange={(e) => setDraft({ ...draft, dailyMessageLimit: Number(e.target.value) })}
            className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white"
          />
        </div>
      </div>

      <button
        type="button"
        disabled={disabled}
        onClick={() => void onSave(draft)}
        className="w-full py-2 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-indigo-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
      >
        <Save className="w-3.5 h-3.5" />
        <span>Save {draft.name} to Database</span>
      </button>
    </div>
  );
};
