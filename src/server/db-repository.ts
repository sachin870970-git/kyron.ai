import crypto from 'crypto';
import { Timestamp } from 'firebase-admin/firestore';
import {
  getAdminFirestore,
  isFirestoreMarkedUnavailable,
  markFirestoreAvailability,
} from '../lib/firebase-admin.ts';
import type {
  BillingInterval,
  CreditWallet,
  DailyUsageSummary,
  PaymentGatewayId,
  PaymentTxStatus,
  PlanCatalogEntry,
  PlanTier,
  VerifiedTransactionRecord,
  VoicePreferences,
  VoiceProviderId,
  VoiceUsageHistoryEntry,
} from '../types/index.ts';

export const DEFAULT_PLAN_CATALOG: Record<PlanTier, PlanCatalogEntry> = {
  free: {
    id: 'free',
    name: 'Free Starter',
    badge: 'Starter',
    description: 'Essential AI chat, free Aarav & Kavya Voice Mode, and starter studio credits',
    monthlyPriceINR: 0,
    yearlyPriceINR: 0,
    monthlyPriceUSD: 0,
    yearlyPriceUSD: 0,
    monthlyCredits: 100,
    dailyMessageLimit: 50,
    maxResolution: '1080p',
    voiceQuality: 'Free Aarav & Kavya Voice Mode',
    features: [
      'Voice Mode (Aarav & Kavya) included 100% Free',
      '100 monthly AI & creative studio credits',
      '50 daily chat requests',
      'Hindi, Hinglish & English multilingual interaction',
    ],
    isActive: true,
  },
  basic: {
    id: 'basic',
    name: 'Basic Explorer',
    badge: 'Value',
    description: 'More daily AI requests, 1,500 studio credits & 2K image creation',
    monthlyPriceINR: 399,
    yearlyPriceINR: 3990,
    monthlyPriceUSD: 5,
    yearlyPriceUSD: 50,
    monthlyCredits: 1500,
    dailyMessageLimit: 300,
    maxResolution: '2K',
    voiceQuality: 'Free Aarav & Kavya HD Streaming',
    features: [
      '1,500 monthly AI & creative studio credits',
      '300 daily requests',
      'Free Aarav & Kavya Voice Mode (no credit cost)',
      '2K Image Diffusion & Storyboards',
    ],
    isActive: true,
  },
  pro: {
    id: 'pro',
    name: 'Pro Performance',
    badge: 'Popular',
    description: 'High-capacity AI intelligence, deep reasoning & 4K studios',
    monthlyPriceINR: 999,
    yearlyPriceINR: 9990,
    monthlyPriceUSD: 19,
    yearlyPriceUSD: 190,
    monthlyCredits: 6000,
    dailyMessageLimit: 1000,
    maxResolution: '4K',
    voiceQuality: 'Free Aarav & Kavya + Multi-Provider Routing',
    features: [
      '6,000 monthly AI & creative studio credits',
      '1,000 daily high-speed requests',
      'Deep Reasoning & live Google Search grounding',
      '4K Image Studio, Video Studio & Invoice Receipts',
    ],
    isActive: true,
  },
  premium: {
    id: 'premium',
    name: 'Premium Sovereign',
    badge: 'Best Value',
    description: 'Maximum priority AI workloads, 8K studios & commercial receipts',
    monthlyPriceINR: 1999,
    yearlyPriceINR: 19990,
    monthlyPriceUSD: 29,
    yearlyPriceUSD: 290,
    monthlyCredits: 18000,
    dailyMessageLimit: 5000,
    maxResolution: '8K',
    voiceQuality: 'Free Ultra HD Voice + Priority Engine',
    features: [
      '18,000 monthly AI & creative studio credits',
      '5,000 daily priority requests',
      'Priority routing across active AI & voice providers',
      'Full 8K Studio, Multiverse Council & Commercial GST Invoices',
    ],
    isActive: true,
  },
  ultra: {
    id: 'ultra',
    name: 'Ultra Mastermind',
    badge: 'Legacy Ultra',
    description: 'High-volume tier for heavy creative & research workloads',
    monthlyPriceINR: 2499,
    yearlyPriceINR: 24990,
    monthlyPriceUSD: 29,
    yearlyPriceUSD: 290,
    monthlyCredits: 25000,
    dailyMessageLimit: 5000,
    maxResolution: '8K',
    voiceQuality: 'Free Aarav & Kavya Studio Included',
    features: [
      '25,000 monthly AI & creative studio credits',
      '5,000 daily high-speed requests',
      '4K/8K Image & Video Studio',
      'Multiverse Council & Priority routing',
    ],
    isActive: true,
  },
  'ultra-max': {
    id: 'ultra-max',
    name: 'Ultra Max Sovereign',
    badge: 'Sovereign',
    description: 'Uncapped creative intelligence with maximum credit allocation',
    monthlyPriceINR: 4999,
    yearlyPriceINR: 49990,
    monthlyPriceUSD: 59,
    yearlyPriceUSD: 590,
    monthlyCredits: 60000,
    dailyMessageLimit: -1,
    maxResolution: '8K Master',
    voiceQuality: 'Free Aarav & Kavya Studio Included',
    features: [
      '60,000 monthly AI & creative studio credits',
      'Unrestricted daily requests',
      'Master 8K Studio & Timeline Editor',
      'Commercial API rights & GST invoice',
    ],
    isActive: true,
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise Studio',
    badge: 'Enterprise',
    description: 'Organizational SLA, priority throughput & custom limits',
    monthlyPriceINR: 7999,
    yearlyPriceINR: 79990,
    monthlyPriceUSD: 99,
    yearlyPriceUSD: 990,
    monthlyCredits: 120000,
    dailyMessageLimit: -1,
    maxResolution: '8K Master',
    voiceQuality: 'Free Dedicated SLA Audio Pipeline',
    features: [
      '120,000 monthly AI & creative studio credits',
      'Unlimited requests & dedicated priority',
      'Full team invoice & compliance logs',
      '24/7 Priority Architecture Support',
    ],
    isActive: true,
  },
};

export interface PersistedSubscription {
  userId: string;
  userEmail?: string;
  plan: PlanTier;
  status: 'active' | 'expired' | 'cancelled' | 'pending';
  interval: BillingInterval;
  gateway: string;
  lastOrderId?: string;
  lastTransactionId?: string;
  startDateMs: number;
  expiryDateMs: number;
  updatedAt: number;
}

export interface PersistedOrder {
  orderId: string;
  gatewayOrderId?: string;
  userId: string;
  userEmail?: string;
  gateway: PaymentGatewayId;
  planId: PlanTier;
  interval: BillingInterval;
  amountMinor: number;
  currency: 'INR' | 'USD';
  status: PaymentTxStatus;
  idempotencyKey: string;
  createdAt: number;
  updatedAt: number;
  failureReason?: string;
}

export interface PersistedWebhookEvent {
  eventId: string;
  gateway: PaymentGatewayId;
  eventType: string;
  orderId?: string;
  verified: boolean;
  processedAt: number;
}

export interface PersistedVoiceProviderState {
  providerId: VoiceProviderId;
  displayName: string;
  isEnabled: boolean;
  isActive: boolean;
  priority: number;
  supportsHindi: boolean;
  supportsStreaming: boolean;
  updatedAt: number;
}

// Authoritative fallback memory mirrors ONLY used when GCP ADC / FIREBASE_SERVICE_ACCOUNT_JSON is missing
const memPlans = new Map<PlanTier, PlanCatalogEntry>(
  Object.values(DEFAULT_PLAN_CATALOG).map((p) => [p.id, { ...p }])
);
const memSubs = new Map<string, PersistedSubscription>();
const memCredits = new Map<string, CreditWallet>();
const memOrders = new Map<string, PersistedOrder>();
const memIdempotencyToOrder = new Map<string, string>();
const memTransactions = new Map<string, VerifiedTransactionRecord>();
const memWebhooks = new Map<string, PersistedWebhookEvent>();
const memVoicePrefs = new Map<string, VoicePreferences>();
const memVoiceProviders = new Map<VoiceProviderId, PersistedVoiceProviderState>();
const memVoiceHistory: VoiceUsageHistoryEntry[] = [];
const memDailyUsage = new Map<string, { userId: string; utcDate: string; used: number; updatedAt: number }>();
const memUsageLogs: Array<{
  logId: string;
  userId: string;
  feature: string;
  creditsDeducted: number;
  units: number;
  status: 'success' | 'failed';
  createdAt: number;
}> = [];

let loggedFallbackWarning = false;

async function withFirestore<T>(
  op: (db: FirebaseFirestore.Firestore) => Promise<T>,
  fallback: () => T | Promise<T>
): Promise<T> {
  if (isFirestoreMarkedUnavailable()) {
    return fallback();
  }
  const db = getAdminFirestore();
  if (!db) {
    return fallback();
  }
  try {
    const result = await op(db);
    markFirestoreAvailability(true);
    return result;
  } catch (err: any) {
    const msg = err?.message || String(err);
    if (
      msg.includes('Could not load the default credentials') ||
      msg.includes('default credentials') ||
      msg.includes('Getting metadata from plugin failed') ||
      msg.includes('Could not refresh access token') ||
      msg.includes('MetadataLookup') ||
      msg.includes('UNAUTHENTICATED') ||
      msg.includes('PERMISSION_DENIED') ||
      msg.includes('Unable to detect a Project Id')
    ) {
      markFirestoreAvailability(false);
      if (!loggedFallbackWarning) {
        loggedFallbackWarning = true;
        console.warn(
          '[DB Repository] Firebase Admin credentials unavailable in this runtime; running local volatile mirror until FIREBASE_SERVICE_ACCOUNT_JSON is set.'
        );
      }
      return fallback();
    }
    throw err;
  }
}

export function getPersistenceDiagnostics() {
  return {
    firestoreConnected: !isFirestoreMarkedUnavailable() && Boolean(getAdminFirestore()),
    hasServiceAccountEnv: Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_JSON),
  };
}

export async function getPlanCatalog(): Promise<PlanCatalogEntry[]> {
  return withFirestore(
    async (db) => {
      const snap = await db.collection('subscription_plans').get();
      if (snap.empty) {
        return Array.from(memPlans.values());
      }
      const map = new Map<PlanTier, PlanCatalogEntry>(memPlans);
      for (const docSnap of snap.docs) {
        const d = docSnap.data() as any;
        const planId = (d.planId || docSnap.id) as PlanTier;
        const base = memPlans.get(planId);
        if (base) {
          map.set(planId, {
            ...base,
            name: d.name ?? base.name,
            monthlyPriceINR: typeof d.monthlyPriceINR === 'number' ? d.monthlyPriceINR : base.monthlyPriceINR,
            yearlyPriceINR: typeof d.yearlyPriceINR === 'number' ? d.yearlyPriceINR : base.yearlyPriceINR,
            monthlyPriceUSD: typeof d.monthlyPriceUSD === 'number' ? d.monthlyPriceUSD : base.monthlyPriceUSD,
            yearlyPriceUSD: typeof d.yearlyPriceUSD === 'number' ? d.yearlyPriceUSD : base.yearlyPriceUSD,
            monthlyCredits: typeof d.monthlyCredits === 'number' ? d.monthlyCredits : base.monthlyCredits,
            dailyMessageLimit: typeof d.dailyMessageLimit === 'number' ? d.dailyMessageLimit : base.dailyMessageLimit,
            isActive: typeof d.isActive === 'boolean' ? d.isActive : base.isActive,
          });
        }
      }
      return Array.from(map.values());
    },
    () => Array.from(memPlans.values())
  );
}

export async function getPlanById(planId: PlanTier): Promise<PlanCatalogEntry | null> {
  const catalog = await getPlanCatalog();
  return catalog.find((p) => p.id === planId) || null;
}

export async function updatePlanInCatalog(
  planId: PlanTier,
  updates: Partial<PlanCatalogEntry>
): Promise<PlanCatalogEntry> {
  const current = (await getPlanById(planId)) || DEFAULT_PLAN_CATALOG[planId];
  if (!current) {
    throw new Error(`Unknown plan tier: ${planId}`);
  }
  const merged: PlanCatalogEntry = {
    ...current,
    name: typeof updates.name === 'string' && updates.name.trim() ? updates.name.trim().slice(0, 80) : current.name,
    monthlyPriceINR:
      typeof updates.monthlyPriceINR === 'number' && updates.monthlyPriceINR >= 0
        ? Math.round(updates.monthlyPriceINR)
        : current.monthlyPriceINR,
    yearlyPriceINR:
      typeof updates.yearlyPriceINR === 'number' && updates.yearlyPriceINR >= 0
        ? Math.round(updates.yearlyPriceINR)
        : current.yearlyPriceINR,
    monthlyPriceUSD:
      typeof updates.monthlyPriceUSD === 'number' && updates.monthlyPriceUSD >= 0
        ? Number(updates.monthlyPriceUSD)
        : current.monthlyPriceUSD,
    yearlyPriceUSD:
      typeof updates.yearlyPriceUSD === 'number' && updates.yearlyPriceUSD >= 0
        ? Number(updates.yearlyPriceUSD)
        : current.yearlyPriceUSD,
    monthlyCredits:
      typeof updates.monthlyCredits === 'number' && updates.monthlyCredits >= 0
        ? Math.round(updates.monthlyCredits)
        : current.monthlyCredits,
    dailyMessageLimit:
      typeof updates.dailyMessageLimit === 'number'
        ? Math.round(updates.dailyMessageLimit)
        : current.dailyMessageLimit,
    isActive: typeof updates.isActive === 'boolean' ? updates.isActive : current.isActive,
  };
  memPlans.set(planId, merged);

  await withFirestore(
    async (db) => {
      await db.collection('subscription_plans').doc(planId).set({
        planId: merged.id,
        name: merged.name,
        monthlyPriceINR: merged.monthlyPriceINR,
        yearlyPriceINR: merged.yearlyPriceINR,
        monthlyPriceUSD: merged.monthlyPriceUSD,
        yearlyPriceUSD: merged.yearlyPriceUSD,
        monthlyCredits: merged.monthlyCredits,
        dailyMessageLimit: merged.dailyMessageLimit,
        isActive: merged.isActive,
        updatedAt: Timestamp.now(),
      });
    },
    () => undefined
  );

  return merged;
}

export async function getOrInitUserBillingState(
  userId: string,
  email?: string,
  isAdminUser: boolean = false
): Promise<{ subscription: PersistedSubscription; credits: CreditWallet }> {
  const now = Date.now();
  const buildDefaultSub = (): PersistedSubscription => ({
    userId,
    userEmail: email,
    plan: isAdminUser ? 'enterprise' : 'free',
    status: 'active',
    interval: isAdminUser ? 'yearly' : 'monthly',
    gateway: isAdminUser ? 'admin_grant' : 'system',
    startDateMs: now,
    expiryDateMs: now + (isAdminUser ? 3650 : 30) * 86400 * 1000,
    updatedAt: now,
  });

  const starterCredits = isAdminUser ? DEFAULT_PLAN_CATALOG.enterprise.monthlyCredits : DEFAULT_PLAN_CATALOG.free.monthlyCredits;
  const buildDefaultCredits = (): CreditWallet => ({
    userId,
    balance: starterCredits,
    monthlyAllowance: starterCredits,
    totalSpent: 0,
    voiceSecondsUsed: 0,
    updatedAt: now,
  });

  return withFirestore(
    async (db) => {
      const subRef = db.collection('user_subscriptions').doc(userId);
      const credRef = db.collection('user_credits').doc(userId);
      const [subSnap, credSnap] = await Promise.all([subRef.get(), credRef.get()]);

      let sub: PersistedSubscription;
      if (!subSnap.exists) {
        sub = buildDefaultSub();
        await subRef.set({
          userId: sub.userId,
          plan: sub.plan,
          status: sub.status,
          interval: sub.interval,
          gateway: sub.gateway,
          startDateMs: sub.startDateMs,
          expiryDateMs: sub.expiryDateMs,
          updatedAt: Timestamp.now(),
        });
      } else {
        const d = subSnap.data() as any;
        sub = {
          userId,
          userEmail: email,
          plan: d.plan || 'free',
          status: d.status || 'active',
          interval: d.interval || 'monthly',
          gateway: d.gateway || 'system',
          lastOrderId: d.lastOrderId,
          lastTransactionId: d.lastTransactionId,
          startDateMs: Number(d.startDateMs) || now,
          expiryDateMs: Number(d.expiryDateMs) || now + 30 * 86400 * 1000,
          updatedAt: now,
        };
        if (sub.plan !== 'free' && !isAdminUser && sub.expiryDateMs > 0 && now > sub.expiryDateMs) {
          sub.plan = 'free';
          sub.status = 'expired';
          await subRef.update({
            plan: 'free',
            status: 'expired',
            updatedAt: Timestamp.now(),
          });
        }
      }

      let credits: CreditWallet;
      if (!credSnap.exists) {
        credits = buildDefaultCredits();
        await credRef.set({
          userId: credits.userId,
          balance: credits.balance,
          monthlyAllowance: credits.monthlyAllowance,
          totalSpent: credits.totalSpent,
          voiceSecondsUsed: credits.voiceSecondsUsed,
          updatedAt: Timestamp.now(),
        });
      } else {
        const c = credSnap.data() as any;
        credits = {
          userId,
          balance: Number(c.balance) || 0,
          monthlyAllowance: Number(c.monthlyAllowance) || starterCredits,
          totalSpent: Number(c.totalSpent) || 0,
          voiceSecondsUsed: Number(c.voiceSecondsUsed) || 0,
          updatedAt: now,
        };
      }

      memSubs.set(userId, sub);
      memCredits.set(userId, credits);
      return { subscription: sub, credits };
    },
    () => {
      let sub = memSubs.get(userId);
      if (!sub) {
        sub = buildDefaultSub();
        memSubs.set(userId, sub);
      } else if (sub.plan !== 'free' && !isAdminUser && now > sub.expiryDateMs) {
        sub.plan = 'free';
        sub.status = 'expired';
        sub.updatedAt = now;
      }

      let credits = memCredits.get(userId);
      if (!credits) {
        credits = buildDefaultCredits();
        memCredits.set(userId, credits);
      }
      return { subscription: sub, credits };
    }
  );
}

export async function deductCreditsAtomically(params: {
  userId: string;
  cost: number;
  feature: 'tts' | 'tts_stream' | 'chat' | 'transcribe' | 'image';
  units: number;
  voiceSeconds?: number;
}): Promise<{ ok: boolean; balance: number; error?: string }> {
  const { userId, cost, feature, units, voiceSeconds = 0 } = params;
  const safeCost = Math.max(0, Math.round(cost));
  const now = Date.now();
  const logId = `ulog_${now}_${crypto.randomBytes(4).toString('hex')}`;

  if (safeCost === 0) {
    const state = await getOrInitUserBillingState(userId);
    return { ok: true, balance: state.credits.balance };
  }

  return withFirestore(
    async (db) => {
      const credRef = db.collection('user_credits').doc(userId);
      const logRef = db.collection('usage_logs').doc(logId);

      return db.runTransaction(async (tx) => {
        const snap = await tx.get(credRef);
        const current = snap.exists
          ? (snap.data() as any)
          : {
              userId,
              balance: DEFAULT_PLAN_CATALOG.free.monthlyCredits,
              monthlyAllowance: DEFAULT_PLAN_CATALOG.free.monthlyCredits,
              totalSpent: 0,
              voiceSecondsUsed: 0,
            };

        const currentBalance = Number(current.balance) || 0;
        if (currentBalance < safeCost) {
          return {
            ok: false,
            balance: currentBalance,
            error: `Insufficient credits (${currentBalance} available, ${safeCost} required). Upgrade your plan to continue.`,
          };
        }

        const nextBalance = currentBalance - safeCost;
        const nextSpent = (Number(current.totalSpent) || 0) + safeCost;
        const nextVoiceSecs = (Number(current.voiceSecondsUsed) || 0) + Math.max(0, Math.round(voiceSeconds));

        tx.set(
          credRef,
          {
            userId,
            balance: nextBalance,
            monthlyAllowance: Number(current.monthlyAllowance) || DEFAULT_PLAN_CATALOG.free.monthlyCredits,
            totalSpent: nextSpent,
            voiceSecondsUsed: nextVoiceSecs,
            updatedAt: Timestamp.now(),
          },
          { merge: true }
        );

        tx.set(logRef, {
          logId,
          userId,
          feature,
          creditsDeducted: safeCost,
          units,
          status: 'success',
          createdAt: Timestamp.now(),
        });

        memCredits.set(userId, {
          userId,
          balance: nextBalance,
          monthlyAllowance: Number(current.monthlyAllowance) || DEFAULT_PLAN_CATALOG.free.monthlyCredits,
          totalSpent: nextSpent,
          voiceSecondsUsed: nextVoiceSecs,
          updatedAt: now,
        });

        return { ok: true, balance: nextBalance };
      });
    },
    () => {
      const current = memCredits.get(userId) || {
        userId,
        balance: DEFAULT_PLAN_CATALOG.free.monthlyCredits,
        monthlyAllowance: DEFAULT_PLAN_CATALOG.free.monthlyCredits,
        totalSpent: 0,
        voiceSecondsUsed: 0,
        updatedAt: now,
      };
      if (current.balance < safeCost) {
        return {
          ok: false,
          balance: current.balance,
          error: `Insufficient credits (${current.balance} available, ${safeCost} required). Upgrade your plan to continue.`,
        };
      }
      current.balance -= safeCost;
      current.totalSpent += safeCost;
      current.voiceSecondsUsed += Math.max(0, Math.round(voiceSeconds));
      current.updatedAt = now;
      memCredits.set(userId, current);
      memUsageLogs.unshift({
        logId,
        userId,
        feature,
        creditsDeducted: safeCost,
        units,
        status: 'success',
        createdAt: now,
      });
      if (memUsageLogs.length > 300) memUsageLogs.length = 300;
      return { ok: true, balance: current.balance };
    }
  );
}

export async function findOrderByIdempotencyKey(idempotencyKey: string): Promise<PersistedOrder | null> {
  if (!idempotencyKey) return null;
  return withFirestore<PersistedOrder | null>(
    async (db) => {
      const snap = await db
        .collection('payment_orders')
        .where('idempotencyKey', '==', idempotencyKey)
        .limit(1)
        .get();
      if (snap.empty) return null;
      const d = snap.docs[0].data() as any;
      return {
        orderId: d.orderId,
        gatewayOrderId: d.gatewayOrderId,
        userId: d.userId,
        gateway: d.gateway,
        planId: d.planId,
        interval: d.interval,
        amountMinor: Number(d.amountMinor),
        currency: d.currency,
        status: d.status,
        idempotencyKey: d.idempotencyKey,
        createdAt: d.createdAt?.toMillis?.() || Date.now(),
        updatedAt: d.updatedAt?.toMillis?.() || Date.now(),
        failureReason: d.failureReason,
      };
    },
    () => {
      const oid = memIdempotencyToOrder.get(idempotencyKey);
      return oid ? memOrders.get(oid) || null : null;
    }
  );
}

export async function savePaymentOrder(order: PersistedOrder): Promise<void> {
  memOrders.set(order.orderId, order);
  memIdempotencyToOrder.set(order.idempotencyKey, order.orderId);

  await withFirestore(
    async (db) => {
      await db.collection('payment_orders').doc(order.orderId).set({
        orderId: order.orderId,
        userId: order.userId,
        gateway: order.gateway,
        planId: order.planId,
        interval: order.interval,
        amountMinor: order.amountMinor,
        currency: order.currency,
        status: order.status,
        idempotencyKey: order.idempotencyKey,
        createdAt: Timestamp.fromMillis(order.createdAt),
        updatedAt: Timestamp.fromMillis(order.updatedAt),
      });
    },
    () => undefined
  );
}

export async function getPaymentOrder(orderId: string): Promise<PersistedOrder | null> {
  return withFirestore(
    async (db) => {
      const snap = await db.collection('payment_orders').doc(orderId).get();
      if (!snap.exists) return memOrders.get(orderId) || null;
      const d = snap.data() as any;
      return {
        orderId: d.orderId || orderId,
        userId: d.userId,
        gateway: d.gateway,
        planId: d.planId,
        interval: d.interval,
        amountMinor: Number(d.amountMinor),
        currency: d.currency,
        status: d.status,
        idempotencyKey: d.idempotencyKey,
        createdAt: d.createdAt?.toMillis?.() || Date.now(),
        updatedAt: d.updatedAt?.toMillis?.() || Date.now(),
        failureReason: d.failureReason,
      };
    },
    () => memOrders.get(orderId) || null
  );
}

export async function updatePaymentOrderStatus(
  orderId: string,
  status: PaymentTxStatus,
  failureReason?: string
): Promise<void> {
  const existing = memOrders.get(orderId);
  if (existing) {
    existing.status = status;
    existing.updatedAt = Date.now();
    if (failureReason) existing.failureReason = failureReason;
  }

  await withFirestore(
    async (db) => {
      await db.collection('payment_orders').doc(orderId).set(
        {
          status,
          updatedAt: Timestamp.now(),
          ...(failureReason ? { failureReason: failureReason.slice(0, 200) } : {}),
        },
        { merge: true }
      );
    },
    () => undefined
  );
}

export async function finalizeVerifiedPaymentAtomically(params: {
  orderId: string;
  userId: string;
  userEmail?: string;
  gateway: PaymentGatewayId;
  gatewayPaymentId: string;
  planId: PlanTier;
  interval: BillingInterval;
  amountMinor: number;
  currency: 'INR' | 'USD';
  method: string;
  webhookEventId?: string;
  webhookEventType?: string;
}): Promise<{
  alreadyProcessed: boolean;
  transaction: VerifiedTransactionRecord;
  subscription: PersistedSubscription;
  credits: CreditWallet;
}> {
  const now = Date.now();
  const safeTxId = `tx_${params.gateway}_${params.gatewayPaymentId.replace(/[^a-zA-Z0-9_\-]/g, '_')}`.slice(0, 128);
  const planEntry = (await getPlanById(params.planId)) || DEFAULT_PLAN_CATALOG[params.planId];
  const grantedCredits = planEntry.monthlyCredits * (params.interval === 'yearly' ? 12 : 1);
  const durationDays = params.interval === 'yearly' ? 365 : 30;
  const expiryDateMs = now + durationDays * 86400 * 1000;
  const invoiceNumber = `INV-${new Date().getFullYear()}-${crypto
    .createHash('sha256')
    .update(safeTxId)
    .digest('hex')
    .slice(0, 8)
    .toUpperCase()}`;

  const txRecord: VerifiedTransactionRecord = {
    transactionId: safeTxId,
    orderId: params.orderId,
    userId: params.userId,
    userEmail: params.userEmail,
    gateway: params.gateway,
    gatewayPaymentId: params.gatewayPaymentId,
    planId: params.planId,
    interval: params.interval,
    amountMinor: params.amountMinor,
    amount: params.amountMinor / 100,
    currency: params.currency,
    method: params.method,
    status: 'paid',
    invoiceNumber,
    createdAt: now,
    verifiedAt: now,
  };

  const subRecord: PersistedSubscription = {
    userId: params.userId,
    userEmail: params.userEmail,
    plan: params.planId,
    status: 'active',
    interval: params.interval,
    gateway: params.gateway,
    lastOrderId: params.orderId,
    lastTransactionId: safeTxId,
    startDateMs: now,
    expiryDateMs,
    updatedAt: now,
  };

  return withFirestore(
    async (db) => {
      const txRef = db.collection('verified_transactions').doc(safeTxId);
      const orderRef = db.collection('payment_orders').doc(params.orderId);
      const subRef = db.collection('user_subscriptions').doc(params.userId);
      const credRef = db.collection('user_credits').doc(params.userId);

      return db.runTransaction(async (t) => {
        const [existingTx, orderSnap, existingSub, existingCred] = await Promise.all([
          t.get(txRef),
          t.get(orderRef),
          t.get(subRef),
          t.get(credRef),
        ]);

        const orderData = orderSnap.exists ? (orderSnap.data() as any) : null;
        if (orderData?.userId && orderData.userId !== params.userId) {
          throw new Error('Order ownership mismatch during atomic finalization');
        }
        if (orderData?.status === 'refunded') {
          throw new Error('Refunded order cannot be finalized or reactivated');
        }

        const isOrderAlreadyPaid = orderData?.status === 'paid';
        if (existingTx.exists || isOrderAlreadyPaid) {
          const curCred = existingCred.exists
            ? (existingCred.data() as any)
            : { balance: grantedCredits, monthlyAllowance: planEntry.monthlyCredits, totalSpent: 0, voiceSecondsUsed: 0 };
          const curSubData = existingSub.exists ? (existingSub.data() as any) : null;
          const curSub: PersistedSubscription = curSubData
            ? {
                userId: params.userId,
                userEmail: params.userEmail,
                plan: curSubData.plan || params.planId,
                status: curSubData.status || 'active',
                interval: curSubData.interval || params.interval,
                gateway: curSubData.gateway || params.gateway,
                lastOrderId: curSubData.lastOrderId || params.orderId,
                lastTransactionId: curSubData.lastTransactionId || safeTxId,
                startDateMs: Number(curSubData.startDateMs) || now,
                expiryDateMs: Number(curSubData.expiryDateMs) || expiryDateMs,
                updatedAt: now,
              }
            : subRecord;
          const existingTxRecord = existingTx.exists
            ? (existingTx.data() as VerifiedTransactionRecord)
            : txRecord;
          return {
            alreadyProcessed: true,
            transaction: existingTxRecord,
            subscription: curSub,
            credits: {
              userId: params.userId,
              balance: Number(curCred.balance) || grantedCredits,
              monthlyAllowance: Number(curCred.monthlyAllowance) || planEntry.monthlyCredits,
              totalSpent: Number(curCred.totalSpent) || 0,
              voiceSecondsUsed: Number(curCred.voiceSecondsUsed) || 0,
              updatedAt: now,
            },
          };
        }

        const prevCred = existingCred.exists ? (existingCred.data() as any) : {};
        const nextBalance = (Number(prevCred.balance) || 0) + grantedCredits;
        const nextCredits: CreditWallet = {
          userId: params.userId,
          balance: nextBalance,
          monthlyAllowance: planEntry.monthlyCredits,
          totalSpent: Number(prevCred.totalSpent) || 0,
          voiceSecondsUsed: Number(prevCred.voiceSecondsUsed) || 0,
          updatedAt: now,
        };

        t.set(txRef, {
          transactionId: txRecord.transactionId,
          orderId: txRecord.orderId,
          userId: txRecord.userId,
          gateway: txRecord.gateway,
          gatewayPaymentId: txRecord.gatewayPaymentId,
          planId: txRecord.planId,
          interval: txRecord.interval,
          amountMinor: txRecord.amountMinor,
          currency: txRecord.currency,
          method: txRecord.method,
          status: 'paid',
          invoiceNumber: txRecord.invoiceNumber,
          verifiedAt: Timestamp.fromMillis(now),
        });

        t.set(
          orderRef,
          {
            status: 'paid',
            updatedAt: Timestamp.now(),
          },
          { merge: true }
        );

        t.set(subRef, {
          userId: subRecord.userId,
          plan: subRecord.plan,
          status: 'active',
          interval: subRecord.interval,
          gateway: subRecord.gateway,
          lastOrderId: subRecord.lastOrderId,
          lastTransactionId: subRecord.lastTransactionId,
          startDateMs: subRecord.startDateMs,
          expiryDateMs: subRecord.expiryDateMs,
          updatedAt: Timestamp.now(),
        });

        t.set(
          credRef,
          {
            userId: params.userId,
            balance: nextCredits.balance,
            monthlyAllowance: nextCredits.monthlyAllowance,
            totalSpent: nextCredits.totalSpent,
            voiceSecondsUsed: nextCredits.voiceSecondsUsed,
            updatedAt: Timestamp.now(),
          },
          { merge: true }
        );

        if (params.webhookEventId) {
          const evtRef = db
            .collection('payment_webhook_events')
            .doc(params.webhookEventId.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128));
          t.set(evtRef, {
            eventId: params.webhookEventId.slice(0, 128),
            gateway: params.gateway,
            eventType: params.webhookEventType || 'payment.captured',
            orderId: params.orderId,
            verified: true,
            processedAt: Timestamp.now(),
          });
        }

        memTransactions.set(safeTxId, txRecord);
        memSubs.set(params.userId, subRecord);
        memCredits.set(params.userId, nextCredits);
        const ord = memOrders.get(params.orderId);
        if (ord) {
          ord.status = 'paid';
          ord.updatedAt = now;
        }

        return {
          alreadyProcessed: false,
          transaction: txRecord,
          subscription: subRecord,
          credits: nextCredits,
        };
      });
    },
    () => {
      const ord = memOrders.get(params.orderId);
      if (ord && ord.userId !== params.userId) {
        throw new Error('Order ownership mismatch during atomic finalization');
      }
      if (ord?.status === 'refunded') {
        throw new Error('Refunded order cannot be finalized or reactivated');
      }
      let existingOrderTx: VerifiedTransactionRecord | undefined = memTransactions.get(safeTxId);
      if (!existingOrderTx) {
        for (const tx of memTransactions.values()) {
          if (tx.orderId === params.orderId && tx.status === 'paid') {
            existingOrderTx = tx;
            break;
          }
        }
      }
      if (existingOrderTx || ord?.status === 'paid') {
        const existingCred = memCredits.get(params.userId) || {
          userId: params.userId,
          balance: grantedCredits,
          monthlyAllowance: planEntry.monthlyCredits,
          totalSpent: 0,
          voiceSecondsUsed: 0,
          updatedAt: now,
        };
        return {
          alreadyProcessed: true,
          transaction: existingOrderTx || txRecord,
          subscription: memSubs.get(params.userId) || subRecord,
          credits: existingCred,
        };
      }
      memTransactions.set(safeTxId, txRecord);
      memSubs.set(params.userId, subRecord);
      if (ord) {
        ord.status = 'paid';
        ord.updatedAt = now;
      }
      const prev = memCredits.get(params.userId) || {
        userId: params.userId,
        balance: 0,
        monthlyAllowance: 0,
        totalSpent: 0,
        voiceSecondsUsed: 0,
        updatedAt: now,
      };
      const nextCredits: CreditWallet = {
        userId: params.userId,
        balance: prev.balance + grantedCredits,
        monthlyAllowance: planEntry.monthlyCredits,
        totalSpent: prev.totalSpent,
        voiceSecondsUsed: prev.voiceSecondsUsed,
        updatedAt: now,
      };
      memCredits.set(params.userId, nextCredits);
      if (params.webhookEventId) {
        memWebhooks.set(params.webhookEventId, {
          eventId: params.webhookEventId,
          gateway: params.gateway,
          eventType: params.webhookEventType || 'payment.captured',
          orderId: params.orderId,
          verified: true,
          processedAt: now,
        });
      }
      return {
        alreadyProcessed: false,
        transaction: txRecord,
        subscription: subRecord,
        credits: nextCredits,
      };
    }
  );
}

export async function recordWebhookEvent(evt: PersistedWebhookEvent): Promise<boolean> {
  const safeId = evt.eventId.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128);
  return withFirestore(
    async (db) => {
      const ref = db.collection('payment_webhook_events').doc(safeId);
      const snap = await ref.get();
      if (snap.exists) return false;
      await ref.set({
        eventId: safeId,
        gateway: evt.gateway,
        eventType: evt.eventType.slice(0, 80),
        orderId: evt.orderId || '',
        verified: evt.verified,
        processedAt: Timestamp.fromMillis(evt.processedAt),
      });
      return true;
    },
    () => {
      if (memWebhooks.has(safeId)) return false;
      memWebhooks.set(safeId, evt);
      return true;
    }
  );
}

export async function processRefundAtomically(params: {
  transactionId?: string;
  orderId?: string;
  gatewayPaymentId?: string;
  reason?: string;
}): Promise<{ ok: boolean; transaction?: VerifiedTransactionRecord }> {
  return withFirestore(
    async (db) => {
      let targetSnap: FirebaseFirestore.DocumentSnapshot | null = null;
      if (params.transactionId) {
        const s = await db.collection('verified_transactions').doc(params.transactionId).get();
        if (s.exists) targetSnap = s;
      } else if (params.gatewayPaymentId) {
        const q = await db
          .collection('verified_transactions')
          .where('gatewayPaymentId', '==', params.gatewayPaymentId)
          .limit(1)
          .get();
        if (!q.empty) targetSnap = q.docs[0];
      } else if (params.orderId) {
        const q = await db
          .collection('verified_transactions')
          .where('orderId', '==', params.orderId)
          .limit(1)
          .get();
        if (!q.empty) targetSnap = q.docs[0];
      }
      if (!targetSnap || !targetSnap.exists) return { ok: false };
      const txData = targetSnap.data() as any;

      await db.runTransaction(async (t) => {
        t.update(targetSnap!.ref, { status: 'refunded' });
        if (txData.orderId) {
          t.set(db.collection('payment_orders').doc(txData.orderId), { status: 'refunded', updatedAt: Timestamp.now() }, { merge: true });
        }
        if (txData.userId) {
          t.set(
            db.collection('user_subscriptions').doc(txData.userId),
            { plan: 'free', status: 'cancelled', updatedAt: Timestamp.now() },
            { merge: true }
          );
          t.set(
            db.collection('user_credits').doc(txData.userId),
            {
              balance: DEFAULT_PLAN_CATALOG.free.monthlyCredits,
              monthlyAllowance: DEFAULT_PLAN_CATALOG.free.monthlyCredits,
              updatedAt: Timestamp.now(),
            },
            { merge: true }
          );
        }
      });

      return {
        ok: true,
        transaction: {
          ...(txData as VerifiedTransactionRecord),
          status: 'refunded',
          amount: (Number(txData.amountMinor) || 0) / 100,
        },
      };
    },
    () => {
      for (const [k, tx] of memTransactions) {
        if (
          tx.transactionId === params.transactionId ||
          (params.orderId && tx.orderId === params.orderId) ||
          (params.gatewayPaymentId && tx.gatewayPaymentId === params.gatewayPaymentId)
        ) {
          tx.status = 'refunded';
          memTransactions.set(k, tx);
          if (tx.orderId) {
            const ord = memOrders.get(tx.orderId);
            if (ord) {
              ord.status = 'refunded';
              ord.updatedAt = Date.now();
            }
          }
          const sub = memSubs.get(tx.userId);
          if (sub) {
            sub.plan = 'free';
            sub.status = 'cancelled';
            sub.updatedAt = Date.now();
          }
          const cred = memCredits.get(tx.userId);
          if (cred) {
            cred.balance = DEFAULT_PLAN_CATALOG.free.monthlyCredits;
            cred.monthlyAllowance = DEFAULT_PLAN_CATALOG.free.monthlyCredits;
            cred.updatedAt = Date.now();
          }
          return { ok: true, transaction: tx };
        }
      }
      return { ok: false };
    }
  );
}

export async function cancelUserSubscription(userId: string): Promise<PersistedSubscription> {
  const { subscription } = await getOrInitUserBillingState(userId);
  const updated: PersistedSubscription = {
    ...subscription,
    plan: 'free',
    status: 'cancelled',
    updatedAt: Date.now(),
  };
  memSubs.set(userId, updated);
  await withFirestore(
    async (db) => {
      await db.collection('user_subscriptions').doc(userId).set(
        {
          plan: 'free',
          status: 'cancelled',
          updatedAt: Timestamp.now(),
        },
        { merge: true }
      );
    },
    () => undefined
  );
  return updated;
}

export async function adminGrantOrRevokeSubscription(params: {
  targetUserId: string;
  targetEmail?: string;
  plan: PlanTier;
  interval: BillingInterval;
  action: 'grant' | 'revoke';
}): Promise<PersistedSubscription> {
  const now = Date.now();
  const planCatalogEntry = DEFAULT_PLAN_CATALOG[params.plan] || DEFAULT_PLAN_CATALOG.pro;
  const sub: PersistedSubscription =
    params.action === 'revoke'
      ? {
          userId: params.targetUserId,
          userEmail: params.targetEmail,
          plan: 'free',
          status: 'cancelled',
          interval: 'monthly',
          gateway: 'admin_grant',
          startDateMs: now,
          expiryDateMs: now,
          updatedAt: now,
        }
      : {
          userId: params.targetUserId,
          userEmail: params.targetEmail,
          plan: params.plan,
          status: 'active',
          interval: params.interval,
          gateway: 'admin_grant',
          startDateMs: now,
          expiryDateMs: now + (params.interval === 'yearly' ? 365 : 30) * 86400 * 1000,
          updatedAt: now,
        };

  memSubs.set(params.targetUserId, sub);
  const monthlyAllowance =
    params.action === 'revoke'
      ? DEFAULT_PLAN_CATALOG.free.monthlyCredits
      : planCatalogEntry.monthlyCredits;
  const targetCredits =
    params.action === 'revoke'
      ? DEFAULT_PLAN_CATALOG.free.monthlyCredits
      : planCatalogEntry.monthlyCredits * (params.interval === 'yearly' ? 12 : 1);
  memCredits.set(params.targetUserId, {
    userId: params.targetUserId,
    balance: targetCredits,
    monthlyAllowance,
    totalSpent: memCredits.get(params.targetUserId)?.totalSpent || 0,
    voiceSecondsUsed: memCredits.get(params.targetUserId)?.voiceSecondsUsed || 0,
    updatedAt: now,
  });

  await withFirestore(
    async (db) => {
      await db.collection('user_subscriptions').doc(params.targetUserId).set({
        userId: sub.userId,
        plan: sub.plan,
        status: sub.status,
        interval: sub.interval,
        gateway: 'admin_grant',
        startDateMs: sub.startDateMs,
        expiryDateMs: sub.expiryDateMs,
        updatedAt: Timestamp.now(),
      });
      await db.collection('user_credits').doc(params.targetUserId).set(
        {
          userId: params.targetUserId,
          balance: targetCredits,
          monthlyAllowance,
          updatedAt: Timestamp.now(),
        },
        { merge: true }
      );
    },
    () => undefined
  );
  return sub;
}

export async function getUserTransactions(userId: string): Promise<VerifiedTransactionRecord[]> {
  return withFirestore(
    async (db) => {
      const snap = await db
        .collection('verified_transactions')
        .where('userId', '==', userId)
        .limit(50)
        .get();
      return snap.docs
        .map((d) => {
          const v = d.data() as any;
          return {
            transactionId: v.transactionId || d.id,
            orderId: v.orderId,
            userId: v.userId,
            gateway: v.gateway,
            gatewayPaymentId: v.gatewayPaymentId,
            planId: v.planId,
            interval: v.interval,
            amountMinor: Number(v.amountMinor) || 0,
            amount: (Number(v.amountMinor) || 0) / 100,
            currency: v.currency || 'INR',
            method: v.method || v.gateway,
            status: v.status,
            invoiceNumber: v.invoiceNumber,
            createdAt: v.verifiedAt?.toMillis?.() || Date.now(),
            verifiedAt: v.verifiedAt?.toMillis?.() || Date.now(),
          } as VerifiedTransactionRecord;
        })
        .sort((a, b) => (b.verifiedAt || 0) - (a.verifiedAt || 0));
    },
    () =>
      Array.from(memTransactions.values())
        .filter((t) => t.userId === userId)
        .sort((a, b) => b.createdAt - a.createdAt)
  );
}

export async function getAdminPaymentAudit(): Promise<{
  orders: PersistedOrder[];
  transactions: VerifiedTransactionRecord[];
  webhooks: PersistedWebhookEvent[];
}> {
  return withFirestore(
    async (db) => {
      const [ordSnap, txSnap, whSnap] = await Promise.all([
        db.collection('payment_orders').limit(80).get(),
        db.collection('verified_transactions').limit(80).get(),
        db.collection('payment_webhook_events').limit(60).get(),
      ]);
      const orders: PersistedOrder[] = ordSnap.docs
        .map((d) => {
          const o = d.data() as any;
          return {
            orderId: o.orderId || d.id,
            userId: o.userId,
            gateway: o.gateway,
            planId: o.planId,
            interval: o.interval,
            amountMinor: Number(o.amountMinor) || 0,
            currency: o.currency || 'INR',
            status: o.status,
            idempotencyKey: o.idempotencyKey,
            createdAt: o.createdAt?.toMillis?.() || Date.now(),
            updatedAt: o.updatedAt?.toMillis?.() || Date.now(),
            failureReason: o.failureReason,
          };
        })
        .sort((a, b) => b.createdAt - a.createdAt);

      const transactions: VerifiedTransactionRecord[] = txSnap.docs
        .map((d) => {
          const v = d.data() as any;
          return {
            transactionId: v.transactionId || d.id,
            orderId: v.orderId,
            userId: v.userId,
            gateway: v.gateway,
            gatewayPaymentId: v.gatewayPaymentId,
            planId: v.planId,
            interval: v.interval,
            amountMinor: Number(v.amountMinor) || 0,
            amount: (Number(v.amountMinor) || 0) / 100,
            currency: v.currency || 'INR',
            method: v.method || v.gateway,
            status: v.status,
            invoiceNumber: v.invoiceNumber,
            createdAt: v.verifiedAt?.toMillis?.() || Date.now(),
            verifiedAt: v.verifiedAt?.toMillis?.() || Date.now(),
          };
        })
        .sort((a, b) => b.createdAt - a.createdAt);

      const webhooks: PersistedWebhookEvent[] = whSnap.docs
        .map((d) => {
          const w = d.data() as any;
          return {
            eventId: w.eventId || d.id,
            gateway: w.gateway,
            eventType: w.eventType,
            orderId: w.orderId,
            verified: Boolean(w.verified),
            processedAt: w.processedAt?.toMillis?.() || Date.now(),
          };
        })
        .sort((a, b) => b.processedAt - a.processedAt);

      return { orders, transactions, webhooks };
    },
    () => ({
      orders: Array.from(memOrders.values()).sort((a, b) => b.createdAt - a.createdAt),
      transactions: Array.from(memTransactions.values()).sort((a, b) => b.createdAt - a.createdAt),
      webhooks: Array.from(memWebhooks.values()).sort((a, b) => b.processedAt - a.processedAt),
    })
  );
}

// ============================================================================
// VOICE PREFERENCES, PROVIDERS & USAGE LOGS
// ============================================================================

export function defaultVoicePreferences(userId: string): VoicePreferences {
  return {
    userId,
    preferredVoiceId: 'gemini:Kore',
    preferredProvider: 'gemini',
    language: 'en-IN',
    accent: 'Indian',
    gender: 'female',
    tone: 'warm',
    speed: 1.0,
    pitch: 1.0,
    volume: 1.0,
    autoLanguageDetect: true,
    autoPunctuation: true,
    autoPlay: true,
    subtitlesEnabled: false,
    subtitleLanguage: 'english',
    updatedAt: Date.now(),
  };
}

export async function getUserVoicePreferencesWithMeta(
  userId: string
): Promise<{ preferences: VoicePreferences; isStored: boolean }> {
  return withFirestore(
    async (db) => {
      const snap = await db.collection('voice_preferences').doc(userId).get();
      if (!snap.exists) {
        const memPref = memVoicePrefs.get(userId);
        return {
          preferences: memPref || defaultVoicePreferences(userId),
          isStored: Boolean(memPref),
        };
      }
      const d = snap.data() as any;
      return {
        preferences: {
          ...defaultVoicePreferences(userId),
          ...d,
          userId,
          updatedAt: d.updatedAt?.toMillis?.() || Date.now(),
        },
        isStored: true,
      };
    },
    () => {
      const memPref = memVoicePrefs.get(userId);
      return {
        preferences: memPref || defaultVoicePreferences(userId),
        isStored: Boolean(memPref),
      };
    }
  );
}

export async function getUserVoicePreferences(userId: string): Promise<VoicePreferences> {
  const { preferences } = await getUserVoicePreferencesWithMeta(userId);
  return preferences;
}

export async function saveUserVoicePreferences(
  userId: string,
  prefs: Partial<VoicePreferences>
): Promise<VoicePreferences> {
  const current = await getUserVoicePreferences(userId);
  const rawSubLang = String(prefs.subtitleLanguage ?? current.subtitleLanguage ?? 'english').toLowerCase();
  const normalizedSubLang: 'english' | 'hindi' | 'hinglish' | 'auto' =
    rawSubLang === 'hindi' || rawSubLang === 'hinglish' || rawSubLang === 'auto'
      ? rawSubLang
      : 'english';

  const next: VoicePreferences = {
    ...current,
    preferredVoiceId: String(prefs.preferredVoiceId ?? current.preferredVoiceId).slice(0, 128),
    preferredProvider: (prefs.preferredProvider ?? current.preferredProvider) as VoiceProviderId,
    language: String(prefs.language ?? current.language).slice(0, 24),
    accent: String(prefs.accent ?? current.accent).slice(0, 32),
    gender: prefs.gender ?? current.gender,
    tone: prefs.tone ?? current.tone,
    speed: Math.min(2.0, Math.max(0.5, Number(prefs.speed ?? current.speed) || 1.0)),
    pitch: Math.min(1.5, Math.max(0.5, Number(prefs.pitch ?? current.pitch) || 1.0)),
    volume: Math.min(1.0, Math.max(0, Number(prefs.volume ?? current.volume) ?? 1.0)),
    autoLanguageDetect:
      typeof prefs.autoLanguageDetect === 'boolean' ? prefs.autoLanguageDetect : current.autoLanguageDetect,
    autoPunctuation:
      typeof prefs.autoPunctuation === 'boolean' ? prefs.autoPunctuation : current.autoPunctuation,
    autoPlay: typeof prefs.autoPlay === 'boolean' ? prefs.autoPlay : current.autoPlay,
    subtitlesEnabled:
      typeof prefs.subtitlesEnabled === 'boolean'
        ? prefs.subtitlesEnabled
        : Boolean(current.subtitlesEnabled),
    subtitleLanguage: normalizedSubLang,
    updatedAt: Date.now(),
  };
  memVoicePrefs.set(userId, next);

  await withFirestore(
    async (db) => {
      await db.collection('voice_preferences').doc(userId).set({
        userId,
        preferredVoiceId: next.preferredVoiceId,
        preferredProvider: next.preferredProvider,
        language: next.language,
        accent: next.accent,
        gender: next.gender,
        tone: next.tone,
        speed: next.speed,
        pitch: next.pitch,
        volume: next.volume,
        autoLanguageDetect: next.autoLanguageDetect,
        autoPunctuation: next.autoPunctuation,
        autoPlay: next.autoPlay,
        subtitlesEnabled: Boolean(next.subtitlesEnabled),
        subtitleLanguage: next.subtitleLanguage || 'english',
        updatedAt: Timestamp.now(),
      });
    },
    () => undefined
  );

  return next;
}

export async function getVoiceProviderOverrides(): Promise<Map<VoiceProviderId, PersistedVoiceProviderState>> {
  return withFirestore(
    async (db) => {
      const snap = await db.collection('voice_providers').get();
      const map = new Map(memVoiceProviders);
      for (const docSnap of snap.docs) {
        const d = docSnap.data() as any;
        const pid = (d.providerId || docSnap.id) as VoiceProviderId;
        map.set(pid, {
          providerId: pid,
          displayName: d.displayName || pid,
          isEnabled: Boolean(d.isEnabled),
          isActive: Boolean(d.isActive),
          priority: Number(d.priority) || 50,
          supportsHindi: Boolean(d.supportsHindi),
          supportsStreaming: Boolean(d.supportsStreaming),
          updatedAt: d.updatedAt?.toMillis?.() || Date.now(),
        });
      }
      return map;
    },
    () => new Map(memVoiceProviders)
  );
}

export async function updateVoiceProviderOverride(
  state: PersistedVoiceProviderState
): Promise<PersistedVoiceProviderState> {
  memVoiceProviders.set(state.providerId, state);
  await withFirestore(
    async (db) => {
      await db.collection('voice_providers').doc(state.providerId).set({
        providerId: state.providerId,
        displayName: state.displayName,
        isEnabled: state.isEnabled,
        isActive: state.isActive,
        priority: state.priority,
        supportsHindi: state.supportsHindi,
        supportsStreaming: state.supportsStreaming,
        updatedAt: Timestamp.now(),
      });
    },
    () => undefined
  );
  return state;
}

export async function logVoiceUsageEvent(entry: VoiceUsageHistoryEntry): Promise<void> {
  memVoiceHistory.unshift(entry);
  if (memVoiceHistory.length > 250) memVoiceHistory.length = 250;

  await withFirestore(
    async (db) => {
      await db.collection('voice_usage_history').doc(entry.usageId).set({
        usageId: entry.usageId,
        userId: entry.userId,
        providerId: entry.providerId,
        voiceId: entry.voiceId,
        language: entry.language,
        characterCount: entry.characterCount,
        creditsUsed: entry.creditsUsed,
        latencyMs: entry.latencyMs,
        status: entry.status,
        createdAt: Timestamp.fromMillis(entry.createdAt),
      });
    },
    () => undefined
  );
}

export async function getVoiceUsageHistory(userId?: string, limitCount: number = 50): Promise<VoiceUsageHistoryEntry[]> {
  return withFirestore(
    async (db) => {
      const ref = db.collection('voice_usage_history');
      const snap = userId
        ? await ref.where('userId', '==', userId).limit(limitCount).get()
        : await ref.limit(limitCount).get();
      return snap.docs
        .map((d) => {
          const v = d.data() as any;
          return {
            usageId: v.usageId || d.id,
            userId: v.userId,
            providerId: v.providerId,
            voiceId: v.voiceId,
            language: v.language,
            characterCount: Number(v.characterCount) || 0,
            creditsUsed: Number(v.creditsUsed) || 0,
            latencyMs: Number(v.latencyMs) || 0,
            status: v.status || 'success',
            createdAt: v.createdAt?.toMillis?.() || Date.now(),
          } as VoiceUsageHistoryEntry;
        })
        .sort((a, b) => b.createdAt - a.createdAt);
    },
    () => {
      const list = userId
        ? memVoiceHistory.filter((h) => h.userId === userId)
        : memVoiceHistory;
      return list.slice(0, limitCount);
    }
  );
}

// ============================================================================
// SERVER-AUTHORITATIVE UTC DAILY CHAT USAGE TRACKING
// ============================================================================

export function getCurrentUtcDateKey(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function getNextUtcMidnightIso(date: Date = new Date()): string {
  const next = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1, 0, 0, 0, 0));
  return next.toISOString();
}

export function sanitizeDailyUsageUserId(rawUserId: string): string {
  const safe = String(rawUserId || 'guest')
    .replace(/[^a-zA-Z0-9_\-]/g, '_')
    .slice(0, 96);
  return safe || 'guest';
}

function buildDailyUsageSummary(userId: string, utcDate: string, used: number, limit: number): DailyUsageSummary {
  const cleanUsed = Math.max(0, Math.floor(Number(used) || 0));
  const isUnlimited = limit <= 0;
  return {
    userId,
    utcDate,
    used: cleanUsed,
    limit,
    remaining: isUnlimited ? -1 : Math.max(0, limit - cleanUsed),
    isUnlimited,
    resetDateUtc: getNextUtcMidnightIso(),
  };
}

export async function getDailyChatUsage(
  rawUserId: string,
  planId: PlanTier = 'free'
): Promise<DailyUsageSummary> {
  const safeUserId = sanitizeDailyUsageUserId(rawUserId);
  const utcDate = getCurrentUtcDateKey();
  const docId = `${safeUserId}_${utcDate}`;
  const planEntry = await getPlanById(planId).catch(() => DEFAULT_PLAN_CATALOG[planId]);
  const limit = planEntry?.dailyMessageLimit ?? DEFAULT_PLAN_CATALOG[planId]?.dailyMessageLimit ?? 50;

  const used = await withFirestore(
    async (db) => {
      const snap = await db.collection('daily_usage').doc(docId).get();
      if (!snap.exists) {
        return memDailyUsage.get(docId)?.used ?? 0;
      }
      const data = snap.data() as any;
      const serverUsed = Number(data?.used) || 0;
      memDailyUsage.set(docId, {
        userId: safeUserId,
        utcDate,
        used: serverUsed,
        updatedAt: Date.now(),
      });
      return serverUsed;
    },
    () => memDailyUsage.get(docId)?.used ?? 0
  );

  return buildDailyUsageSummary(safeUserId, utcDate, used, limit);
}

export async function incrementDailyChatUsage(
  rawUserId: string,
  planId: PlanTier = 'free'
): Promise<DailyUsageSummary> {
  const safeUserId = sanitizeDailyUsageUserId(rawUserId);
  const utcDate = getCurrentUtcDateKey();
  const docId = `${safeUserId}_${utcDate}`;
  const planEntry = await getPlanById(planId).catch(() => DEFAULT_PLAN_CATALOG[planId]);
  const limit = planEntry?.dailyMessageLimit ?? DEFAULT_PLAN_CATALOG[planId]?.dailyMessageLimit ?? 50;

  const nextUsed = await withFirestore(
    async (db) => {
      const docRef = db.collection('daily_usage').doc(docId);
      const txUsed = await db.runTransaction(async (tx) => {
        const snap = await tx.get(docRef);
        const existingUsed = snap.exists ? Number((snap.data() as any)?.used) || 0 : 0;
        const incremented = existingUsed + 1;
        tx.set(docRef, {
          usageId: docId,
          userId: safeUserId,
          utcDate,
          used: incremented,
          updatedAt: Timestamp.now(),
        });
        return incremented;
      });
      memDailyUsage.set(docId, {
        userId: safeUserId,
        utcDate,
        used: txUsed,
        updatedAt: Date.now(),
      });
      return txUsed;
    },
    () => {
      const prev = memDailyUsage.get(docId)?.used ?? 0;
      const incremented = prev + 1;
      memDailyUsage.set(docId, {
        userId: safeUserId,
        utcDate,
        used: incremented,
        updatedAt: Date.now(),
      });
      return incremented;
    }
  );

  return buildDailyUsageSummary(safeUserId, utcDate, nextUsed, limit);
}

