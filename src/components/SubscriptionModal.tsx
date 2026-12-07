import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Crown,
  Check,
  X,
  Zap,
  Sparkles,
  ShieldCheck,
  CreditCard,
  Download,
  AlertCircle,
  FileText,
  Lock,
  Unlock,
  RefreshCw,
  ExternalLink,
  Wallet,
  Mic,
  ArrowRight,
  Ban,
  Loader2,
} from 'lucide-react';
import {
  PlanTier,
  BillingInterval,
  SubscriptionState,
  PaymentTransaction,
  CreditWallet,
  PlanCatalogEntry,
  PaymentGatewayStatus,
  PaymentGatewayId,
  UserAccount,
} from '../types';

interface SubscriptionModalProps {
  isOpen: boolean;
  onClose: () => void;
  subscription: SubscriptionState;
  credits?: CreditWallet;
  onUpdateSubscription: (newPlan: PlanTier, interval: BillingInterval, status?: SubscriptionState['status']) => void;
  onCreditsUpdated?: (wallet: CreditWallet) => void;
  getAuthHeaders?: () => Promise<Record<string, string>>;
  isFirebaseSignedIn?: boolean;
  isSignedIn?: boolean;
  authMethod?: UserAccount['authMethod'];
  isAdmin?: boolean;
  unlockedPlans?: PlanTier[];
  onUnlockPlan?: (planId: PlanTier) => Promise<void> | void;
  onActivateAdminPlan?: (plan: PlanTier, interval: BillingInterval) => Promise<void> | void;
  isUnlockingKey?: string | null;
  onOpenAuthModal?: () => void;
  userEmail?: string;
  userName?: string;
}

const FALLBACK_DISPLAY_PLANS: PlanCatalogEntry[] = [
  {
    id: 'free',
    name: 'Free Starter',
    badge: 'Starter Tier',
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
      'Hindi, English & Hinglish multilingual interaction',
    ],
    isActive: true,
  },
  {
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
  {
    id: 'pro',
    name: 'Pro Performance',
    badge: 'Most Popular',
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
  {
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
];

const STATUS_BADGE: Record<string, string> = {
  paid: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30',
  succeeded: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30',
  pending: 'bg-amber-500/20 text-amber-300 border-amber-500/30',
  created: 'bg-sky-500/20 text-sky-300 border-sky-500/30',
  failed: 'bg-rose-500/20 text-rose-300 border-rose-500/30',
  cancelled: 'bg-slate-500/20 text-slate-300 border-slate-500/30',
  refunded: 'bg-purple-500/20 text-purple-300 border-purple-500/30',
};

export const SubscriptionModal: React.FC<SubscriptionModalProps> = ({
  isOpen,
  onClose,
  subscription,
  credits,
  onUpdateSubscription,
  onCreditsUpdated,
  getAuthHeaders,
  isFirebaseSignedIn = false,
  isSignedIn = false,
  authMethod = 'guest',
  isAdmin = false,
  unlockedPlans = [],
  onUnlockPlan,
  onActivateAdminPlan,
  isUnlockingKey = null,
  onOpenAuthModal,
  userEmail = '',
  userName = 'KYRON Customer',
}) => {
  const isAuthenticatedAccount = Boolean(
    isSignedIn || isFirebaseSignedIn || authMethod === 'email_otp'
  );
  const [interval, setInterval] = useState<BillingInterval>(subscription.interval || 'monthly');
  const [currencyMode, setCurrencyMode] = useState<'INR' | 'USD'>('INR');
  const [activeTab, setActiveTab] = useState<'plans' | 'billing'>('plans');
  const [catalogPlans, setCatalogPlans] = useState<PlanCatalogEntry[]>(FALLBACK_DISPLAY_PLANS);
  const [gateways, setGateways] = useState<PaymentGatewayStatus[]>([]);
  const [selectedPlanForCheckout, setSelectedPlanForCheckout] = useState<PlanTier | null>(null);
  const [pendingAdminPlan, setPendingAdminPlan] = useState<PlanTier | null>(null);
  const [selectedGateway, setSelectedGateway] = useState<PaymentGatewayId>('razorpay');
  const [isLoadingData, setIsLoadingData] = useState(false);
  const [isProcessingCheckout, setIsProcessingCheckout] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState<'idle' | 'creating_order' | 'awaiting_gateway' | 'verifying' | 'succeeded' | 'failed'>('idle');
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentSuccessNote, setPaymentSuccessNote] = useState<string | null>(null);
  const [selectedInvoice, setSelectedInvoice] = useState<PaymentTransaction | null>(null);
  const [transactions, setTransactions] = useState<PaymentTransaction[]>([]);
  const [confirmCancelRenewal, setConfirmCancelRenewal] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [localCredits, setLocalCredits] = useState<CreditWallet | undefined>(credits);
  const [gatewayLoadState, setGatewayLoadState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [gatewayLoadError, setGatewayLoadError] = useState<string | null>(null);
  const [verifyingMessage, setVerifyingMessage] = useState<string | null>(null);

  // Store callback props in refs so loadSubscriptionAndGateways never loops infinitely on parent re-renders
  const getAuthHeadersRef = useRef(getAuthHeaders);
  const onUpdateSubscriptionRef = useRef(onUpdateSubscription);
  const onCreditsUpdatedRef = useRef(onCreditsUpdated);
  useEffect(() => {
    getAuthHeadersRef.current = getAuthHeaders;
    onUpdateSubscriptionRef.current = onUpdateSubscription;
    onCreditsUpdatedRef.current = onCreditsUpdated;
  }, [getAuthHeaders, onUpdateSubscription, onCreditsUpdated]);

  useEffect(() => {
    setLocalCredits(credits);
  }, [credits]);

  const loadSubscriptionAndGateways = useCallback(async () => {
    setIsLoadingData(true);
    setGatewayLoadState('loading');
    setGatewayLoadError(null);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);

    try {
      const headers = getAuthHeadersRef.current ? await getAuthHeadersRef.current() : {};
      const statusRes = await fetch('/api/subscription/status', {
        headers,
        signal: controller.signal,
      });
      const contentType = (statusRes.headers.get('content-type') || '').toLowerCase();
      if (!statusRes.ok || !contentType.includes('application/json')) {
        throw new Error(`Unable to read gateway configuration (HTTP ${statusRes.status}).`);
      }
      const data = await statusRes.json();

      if (Array.isArray(data.gateways)) {
        setGateways(data.gateways);
        const firstConfigured = data.gateways.find((g: PaymentGatewayStatus) => g.configured);
        if (firstConfigured) setSelectedGateway(firstConfigured.id);
      } else {
        setGateways([]);
      }

      if (data.plans && typeof data.plans === 'object') {
        const orderedIds: PlanTier[] = ['free', 'basic', 'pro', 'premium', 'ultra', 'ultra-max', 'enterprise'];
        const list = orderedIds
          .map((id) => data.plans[id] as PlanCatalogEntry | undefined)
          .filter((p): p is PlanCatalogEntry => Boolean(p && p.isActive));
        if (list.length > 0) {
          setCatalogPlans(list);
        }
      }
      if (data.authenticated && data.subscription?.plan) {
        onUpdateSubscriptionRef.current(
          data.subscription.plan,
          data.subscription.interval || 'monthly',
          data.subscription.status || 'active'
        );
      }
      if (data.credits) {
        setLocalCredits(data.credits);
        onCreditsUpdatedRef.current?.(data.credits);
      }
      setGatewayLoadState('ready');

      if (isAuthenticatedAccount && getAuthHeadersRef.current) {
        const authHdrs = await getAuthHeadersRef.current();
        if (authHdrs.Authorization) {
          const txRes = await fetch('/api/transactions', { headers: authHdrs });
          const txCt = (txRes.headers.get('content-type') || '').toLowerCase();
          if (txRes.ok && txCt.includes('application/json')) {
            const txData = await txRes.json();
            if (Array.isArray(txData.transactions)) {
              const mapped: PaymentTransaction[] = txData.transactions.map((t: any) => ({
                id: t.transactionId || t.orderId,
                orderId: t.orderId,
                gatewayPaymentId: t.gatewayPaymentId,
                gateway: t.gateway,
                method: t.method,
                date: new Date(t.verifiedAt || t.createdAt || Date.now()).toISOString().split('T')[0],
                amount: t.amount ?? (t.amountMinor ? t.amountMinor / 100 : 0),
                currency: t.currency || 'INR',
                plan: t.planId || 'free',
                interval: t.interval || 'monthly',
                invoiceNumber: t.invoiceNumber || `INV-${t.orderId}`,
                status: t.status || 'paid',
              }));
              setTransactions(mapped);
            }
          }
        }
      }
    } catch (err: any) {
      const msg =
        err?.name === 'AbortError'
          ? 'Gateway check timed out. Please retry.'
          : err?.message || 'Unable to inspect server payment gateways.';
      console.warn('Subscription data load notice:', msg);
      setGatewayLoadError(msg);
      setGatewayLoadState('error');
    } finally {
      clearTimeout(timeoutId);
      setIsLoadingData(false);
    }
  }, [isAuthenticatedAccount]);

  useEffect(() => {
    if (!isOpen) return;

    if (typeof window !== 'undefined' && !document.getElementById('razorpay-sdk-script')) {
      const script = document.createElement('script');
      script.id = 'razorpay-sdk-script';
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.async = true;
      document.body.appendChild(script);
    }

    void loadSubscriptionAndGateways();
  }, [isOpen, loadSubscriptionAndGateways]);

  if (!isOpen) return null;

  const displayedMainPlans = catalogPlans.filter((p) =>
    ['free', 'basic', 'pro', 'premium'].includes(p.id)
  );
  const displayedStudioPlans = catalogPlans.filter((p) =>
    ['ultra', 'ultra-max', 'enterprise'].includes(p.id)
  );

  const selectedPlanEntry = selectedPlanForCheckout
    ? catalogPlans.find((p) => p.id === selectedPlanForCheckout) || null
    : null;

  const activeGatewayStatus = gateways.find((g) => g.id === selectedGateway);
  const hasConfiguredGateway = gateways.some((g) => g.configured);

  const isPlanIndividuallyUnlocked = (tier: PlanTier) =>
    tier === 'free' || (isAdmin && (subscription.plan === tier || unlockedPlans.includes(tier)));

  const handleSelectPlan = async (tier: PlanTier) => {
    setPaymentError(null);
    setPaymentSuccessNote(null);

    if (isAdmin) {
      if (tier === subscription.plan) return;
      setPendingAdminPlan(tier);
      return;
    }

    if (tier === subscription.plan) return;

    if (tier === 'free') {
      if (!isAuthenticatedAccount) {
        onOpenAuthModal?.();
        return;
      }
      setConfirmCancelRenewal(true);
      setActiveTab('billing');
      return;
    }

    if (!hasConfiguredGateway) {
      setPaymentError(
        'Payments coming soon. No payment gateway is configured on the server yet — Free Starter and Voice Mode remain active.'
      );
      return;
    }

    setPaymentStatus('idle');
    setVerifyingMessage(null);
    setSelectedPlanForCheckout(tier);
  };

  const verifyRazorpayCheckout = async (orderId: string, paymentId: string, signature: string) => {
    setPaymentStatus('verifying');
    setVerifyingMessage('Verifying cryptographic signature & gateway status on server...');
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(getAuthHeaders ? await getAuthHeaders() : {}),
      };
      const verifyRes = await fetch('/api/payment/verify', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          orderId,
          razorpay_order_id: orderId,
          razorpay_payment_id: paymentId,
          razorpay_signature: signature,
        }),
      });
      const verifyData = await verifyRes.json();
      if (!verifyRes.ok || !verifyData.success) {
        throw new Error(verifyData.error || 'Server verification rejected the payment.');
      }

      let finalActivationData = verifyData;

      if (verifyData.pendingWebhook || verifyData.status === 'pending_webhook') {
        setVerifyingMessage('Payment received. Waiting for signed gateway webhook confirmation...');
        let webhookConfirmed = false;
        for (let attempt = 0; attempt < 8; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          const latestHeaders = getAuthHeaders ? await getAuthHeaders() : {};
          const pollRes = await fetch(`/api/payment/status/${encodeURIComponent(orderId)}`, {
            headers: latestHeaders,
          });
          if (!pollRes.ok) continue;
          const pollData = await pollRes.json();
          if (pollData.status === 'paid') {
            finalActivationData = pollData;
            webhookConfirmed = true;
            break;
          }
          if (pollData.status === 'failed' || pollData.status === 'cancelled' || pollData.status === 'refunded') {
            throw new Error(pollData.reason || `Payment ${pollData.status} during webhook verification.`);
          }
        }

        if (!webhookConfirmed) {
          setPaymentStatus('idle');
          setVerifyingMessage(null);
          setIsProcessingCheckout(false);
          setSelectedPlanForCheckout(null);
          setPaymentSuccessNote(
            'Payment confirmed with Razorpay. Your subscription and credits will activate automatically as soon as the server webhook completes.'
          );
          await loadSubscriptionAndGateways();
          setActiveTab('billing');
          return;
        }
      }

      setPaymentStatus('succeeded');
      setVerifyingMessage(null);
      setPaymentSuccessNote(
        finalActivationData.message || 'Payment cryptographically verified and subscription activated.'
      );
      onUpdateSubscription(
        finalActivationData.subscription?.plan || selectedPlanForCheckout!,
        finalActivationData.subscription?.interval || interval,
        finalActivationData.subscription?.status || 'active'
      );
      if (finalActivationData.credits) {
        setLocalCredits(finalActivationData.credits);
        onCreditsUpdated?.(finalActivationData.credits);
      }

      await loadSubscriptionAndGateways();

      setTimeout(() => {
        setSelectedPlanForCheckout(null);
        setIsProcessingCheckout(false);
        setPaymentStatus('idle');
        setActiveTab('billing');
      }, 1500);
    } catch (err: any) {
      setPaymentStatus('failed');
      setVerifyingMessage(null);
      setPaymentError(err?.message || 'Verification failed on server.');
      setIsProcessingCheckout(false);
    }
  };

  const handleStartRealCheckout = async () => {
    if (!selectedPlanForCheckout || !selectedPlanEntry) return;
    if (!isAuthenticatedAccount || !getAuthHeaders) {
      setPaymentError('Please sign in with Email OTP or Google first so your subscription and credits are securely tied to your account.');
      return;
    }

    const authHeaders = await getAuthHeaders();
    if (!authHeaders.Authorization) {
      setPaymentError('Authentication session token unavailable. Please re-sign in.');
      return;
    }

    setIsProcessingCheckout(true);
    setPaymentStatus('creating_order');
    setPaymentError(null);
    setPaymentSuccessNote(null);

    try {
      const idempotencyKey = `ck_${selectedPlanForCheckout}_${interval}_${selectedGateway}_${Date.now()}`;
      const orderRes = await fetch('/api/payment/create-order', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({
          plan: selectedPlanForCheckout,
          interval,
          gateway: selectedGateway,
          currency: selectedGateway === 'stripe' ? currencyMode : 'INR',
          idempotencyKey,
        }),
      });

      const orderData = await orderRes.json();
      if (!orderRes.ok || !orderData.success) {
        throw new Error(orderData.error || `Order creation failed (${orderRes.status})`);
      }

      if (selectedGateway === 'razorpay') {
        const RazorpaySDK = (window as any).Razorpay;
        if (!RazorpaySDK || !orderData.checkoutPayload?.razorpayKeyId) {
          throw new Error(
            'Razorpay Checkout SDK could not initialize. Please ensure checkout.js loaded and server RAZORPAY_KEY_ID is configured.'
          );
        }

        setPaymentStatus('awaiting_gateway');
        const rzp = new RazorpaySDK({
          key: orderData.checkoutPayload.razorpayKeyId,
          amount: orderData.amountMinor,
          currency: orderData.currency || 'INR',
          name: 'KYRON AI',
          description: `${selectedPlanEntry.name} (${interval})`,
          order_id: orderData.checkoutPayload.razorpayOrderId || orderData.orderId,
          prefill: {
            name: userName || 'KYRON User',
            email: userEmail || '',
          },
          theme: { color: '#4f46e5' },
          handler: async (resp: {
            razorpay_payment_id: string;
            razorpay_order_id: string;
            razorpay_signature: string;
          }) => {
            await verifyRazorpayCheckout(
              resp.razorpay_order_id || orderData.orderId,
              resp.razorpay_payment_id,
              resp.razorpay_signature
            );
          },
          modal: {
            ondismiss: async () => {
              try {
                await fetch('/api/payment/cancel', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', ...authHeaders },
                  body: JSON.stringify({ orderId: orderData.orderId }),
                });
              } catch {}
              setIsProcessingCheckout(false);
              setPaymentStatus('idle');
              setPaymentError('Checkout was closed before completing payment.');
            },
          },
        });
        rzp.open();
        return;
      }

      // Cashfree: Use official hosted payment session or SDK
      if (selectedGateway === 'cashfree' && orderData.checkoutPayload?.cashfreePaymentSessionId) {
        setPaymentStatus('awaiting_gateway');
        const envMode =
          orderData.checkoutPayload.cashfreeEnvironment === 'production' ? 'production' : 'sandbox';
        // Load Cashfree v3 SDK dynamically if not present
        await new Promise<void>((resolve, reject) => {
          if ((window as any).Cashfree) return resolve();
          const existing = document.getElementById('cashfree-sdk-script');
          if (existing) {
            existing.addEventListener('load', () => resolve());
            existing.addEventListener('error', () => reject(new Error('Failed to load Cashfree Checkout SDK')));
            return;
          }
          const s = document.createElement('script');
          s.id = 'cashfree-sdk-script';
          s.src = 'https://sdk.cashfree.com/js/v3/cashfree.js';
          s.async = true;
          s.onload = () => resolve();
          s.onerror = () => reject(new Error('Failed to load Cashfree Checkout SDK'));
          document.body.appendChild(s);
        });
        const cf = (window as any).Cashfree({ mode: envMode });
        const result = await cf.checkout({
          paymentSessionId: orderData.checkoutPayload.cashfreePaymentSessionId,
          redirectTarget: '_self',
        });
        if (result?.error) {
          throw new Error(result.error.message || 'Cashfree checkout error');
        }
        return;
      }

      // PhonePe or Stripe: redirect directly in same tab to gateway-hosted page (redirect back verifies via /api/payment/status/:orderId)
      if (orderData.checkoutPayload?.redirectUrl) {
        setPaymentStatus('awaiting_gateway');
        window.location.assign(orderData.checkoutPayload.redirectUrl);
        return;
      }

      throw new Error('Gateway did not return a valid checkout session URL.');
    } catch (err: any) {
      setPaymentStatus('failed');
      setPaymentError(err?.message || 'Payment initiation failed.');
      setIsProcessingCheckout(false);
    }
  };

  const handleConfirmCancelSubscription = async () => {
    if (!isAuthenticatedAccount || !getAuthHeaders) {
      onOpenAuthModal?.();
      return;
    }
    setIsCancelling(true);
    try {
      const headers = {
        'Content-Type': 'application/json',
        ...(await getAuthHeaders()),
      };
      const res = await fetch('/api/payment/cancel', {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to cancel auto-renewal');
      }
      onUpdateSubscription(
        data.subscription?.plan || subscription.plan,
        data.subscription?.interval || subscription.interval,
        'cancelled'
      );
      setConfirmCancelRenewal(false);
      setPaymentSuccessNote(
        'Subscription auto-renewal cancelled. Existing credits and tier remain active until period end.'
      );
    } catch (err: any) {
      setPaymentError(err?.message || 'Failed to cancel subscription renewal.');
    } finally {
      setIsCancelling(false);
    }
  };

  const handleDownloadPdfInvoice = async (tx: PaymentTransaction) => {
    const sym = tx.currency === 'USD' ? '$' : 'INR ';
    const content = [
      `KYRON AI — Verified Tax Invoice & Payment Receipt`,
      ``,
      `Invoice Number: ${tx.invoiceNumber}`,
      `Issue Date: ${tx.date}`,
      `Payment Status: ${tx.status.toUpperCase()}`,
      `Order ID: ${tx.orderId || tx.id}`,
      `Gateway Reference: ${tx.gatewayPaymentId || tx.id}`,
      `Gateway / Method: ${(tx.gateway || 'Gateway').toUpperCase()} (${tx.method || 'Verified'})`,
      ``,
      `Billed To: ${userName || 'KYRON Subscriber'} (${userEmail || 'Verified Account'})`,
      ``,
      `Description: KYRON AI ${tx.plan.toUpperCase()} Membership`,
      `Billing Cycle: ${tx.interval}`,
      `Total Verified Paid: ${sym}${tx.amount}`,
    ].join('\n');

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(getAuthHeaders ? await getAuthHeaders().catch(() => ({})) : {}),
      };
      const res = await fetch('/api/pdf/generate?format=binary', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title: `Invoice ${tx.invoiceNumber}`,
          subtitle: 'KYRON AI Verified Tax Invoice & Payment Receipt',
          fileName: `${tx.invoiceNumber}.pdf`,
          content,
        }),
      });
      if (!res.ok) {
        throw new Error(`Invoice PDF generation failed (HTTP ${res.status})`);
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = `${tx.invoiceNumber}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(objUrl), 2500);
    } catch (err: any) {
      setPaymentError(err?.message || 'Unable to generate invoice PDF right now.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200">
      <div className="bg-slate-900 border-0 sm:border sm:border-slate-800 rounded-none sm:rounded-3xl max-w-6xl w-full h-[100dvh] sm:h-auto sm:max-h-[92vh] overflow-y-auto overflow-x-hidden shadow-2xl flex flex-col">
        {/* Header */}
        <div className="p-4 sm:p-6 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 sm:gap-4 sticky top-0 bg-slate-900/95 backdrop-blur z-20">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-indigo-600 to-purple-600 flex items-center justify-center text-white shadow-lg shadow-indigo-600/30">
              <Crown className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white tracking-tight">KYRON AI Plans, Credits & Verified Billing</h2>
              <p className="text-xs text-slate-400">
                Real payment gateway verification • Atomic credit activation • Cryptographic receipts
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {localCredits && (
              <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs">
                <Wallet className="w-3.5 h-3.5 text-emerald-400" />
                <span className="text-slate-400">Credits:</span>
                <span className="font-mono font-bold text-white">
                  {localCredits.balance.toLocaleString()}
                </span>
              </div>
            )}

            <div className="flex bg-slate-950 p-1 rounded-xl border border-slate-800">
              <button
                type="button"
                onClick={() => setActiveTab('plans')}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                  activeTab === 'plans' ? 'bg-indigo-600 text-white shadow' : 'text-slate-400 hover:text-white'
                }`}
              >
                Plans &amp; Pricing
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('billing')}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                  activeTab === 'billing' ? 'bg-indigo-600 text-white shadow' : 'text-slate-400 hover:text-white'
                }`}
              >
                Wallet &amp; Invoices
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close plans modal"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center p-2 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Auth Notice Banner shown only for genuinely unauthenticated Guest visitors */}
        {!isAuthenticatedAccount && (
          <div className="mx-6 mt-4 p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs text-amber-200">
              <Lock className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                You are currently exploring as Guest (Free tier, 100 credits). Sign in with Email OTP or Google to upgrade, verify payments, and sync credits across devices.
              </span>
            </div>
            {onOpenAuthModal && (
              <button
                type="button"
                onClick={onOpenAuthModal}
                className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition-colors cursor-pointer shrink-0"
              >
                Sign in / Verify Email
              </button>
            )}
          </div>
        )}

        {paymentSuccessNote && (
          <div className="mx-6 mt-4 p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-2 text-xs text-emerald-300">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{paymentSuccessNote}</span>
            </div>
            <button type="button" onClick={() => setPaymentSuccessNote(null)} className="text-emerald-400 hover:text-white cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {paymentError && !selectedPlanForCheckout && (
          <div className="mx-6 mt-4 p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-between gap-2 text-xs text-rose-300">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{paymentError}</span>
            </div>
            <button type="button" onClick={() => setPaymentError(null)} className="text-rose-400 hover:text-white cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {activeTab === 'plans' ? (
          <div className="p-4 sm:p-6 flex flex-col gap-5 sm:gap-6">
            {!isAdmin && gatewayLoadState === 'ready' && !hasConfiguredGateway && (
              <div className="p-4 rounded-2xl bg-slate-950/90 border border-indigo-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-300 shrink-0">
                    <CreditCard className="w-4 h-4" />
                  </div>
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-white">Payments Coming Soon</span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                        Gateway Setup Pending
                      </span>
                    </div>
                    <p className="text-[11.5px] text-slate-300 leading-relaxed">
                      Paid plan checkout will unlock as soon as server gateway keys are configured for Razorpay, Cashfree, PhonePe, or Stripe. Free Starter and Voice Mode (Aarav &amp; Kavya) remain active.
                    </p>
                  </div>
                </div>
                <div className="text-[10.5px] text-slate-400 font-mono bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 shrink-0 max-w-full overflow-x-auto">
                  Required env: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET (or STRIPE / CASHFREE / PHONEPE)
                </div>
              </div>
            )}

            {/* Controls Bar: Billing Cycle & Currency */}
            <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
              <div className="flex items-center gap-3">
                <div className="inline-flex items-center p-1 bg-slate-950 border border-slate-800 rounded-2xl">
                  <button
                    type="button"
                    onClick={() => setInterval('monthly')}
                    className={`px-4 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                      interval === 'monthly' ? 'bg-slate-800 text-white shadow' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Monthly
                  </button>
                  <button
                    type="button"
                    onClick={() => setInterval('yearly')}
                    className={`px-4 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
                      interval === 'yearly' ? 'bg-indigo-600 text-white shadow' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <span>Yearly</span>
                    <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold">
                      SAVE 17%
                    </span>
                  </button>
                </div>

                <div className="inline-flex items-center p-1 bg-slate-950 border border-slate-800 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setCurrencyMode('INR')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                      currencyMode === 'INR' ? 'bg-slate-800 text-emerald-300' : 'text-slate-400'
                    }`}
                  >
                    ₹ INR
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurrencyMode('USD')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                      currencyMode === 'USD' ? 'bg-slate-800 text-sky-300' : 'text-slate-400'
                    }`}
                  >
                    $ USD
                  </button>
                </div>
              </div>

              <div className="text-xs text-slate-400 flex flex-wrap items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>
                  {isAdmin
                    ? subscription.plan === 'free'
                      ? 'Admin Plan Control: All paid tiers start locked. Select one plan and confirm to activate its features.'
                      : `Admin Active Plan: ${subscription.plan.toUpperCase()} — only this plan's features are unlocked; other tiers remain locked.`
                    : hasConfiguredGateway
                    ? `Active Gateways: ${gateways
                        .filter((g) => g.configured)
                        .map((g) => g.name)
                        .join(', ')}`
                    : 'Voice Mode (Aarav & Kavya) included 100% Free'}
                </span>
                {gatewayLoadState === 'error' && (
                  <button
                    type="button"
                    onClick={() => void loadSubscriptionAndGateways()}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Retry</span>
                  </button>
                )}
              </div>
            </div>

            {isAdmin && pendingAdminPlan !== null && (
              <div className="p-4 rounded-2xl bg-indigo-950/60 border border-indigo-500/50 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-xs text-indigo-100">
                  <ShieldCheck className="w-4 h-4 text-indigo-400 shrink-0" />
                  <span>
                    {pendingAdminPlan === 'free'
                      ? 'Confirm deactivating your current paid Admin plan and returning to Free (all paid plans locked)?'
                      : subscription.plan !== 'free'
                      ? `Confirm switching Admin active plan from ${subscription.plan.toUpperCase()} to ${pendingAdminPlan.toUpperCase()} (${interval})? Only ${pendingAdminPlan.toUpperCase()} features will unlock.`
                      : `Confirm activating ${pendingAdminPlan.toUpperCase()} (${interval}) for Admin? Only ${pendingAdminPlan.toUpperCase()} features will unlock; all other paid plans stay locked.`}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingAdminPlan(null)}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isUnlockingKey !== null}
                    onClick={async () => {
                      const target = pendingAdminPlan;
                      await (onActivateAdminPlan ? onActivateAdminPlan(target, interval) : onUnlockPlan?.(target));
                      setPendingAdminPlan(null);
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                  >
                    {isUnlockingKey !== null ? 'Updating...' : 'Confirm Activation'}
                  </button>
                </div>
              </div>
            )}

            {/* 4 Primary Tier Cards: Free, Basic, Pro, Premium */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 sm:gap-5 items-stretch">
              {displayedMainPlans.map((plan) => {
                const isCurrent = subscription.plan === plan.id;
                const priceVal =
                  currencyMode === 'USD'
                    ? interval === 'yearly'
                      ? plan.yearlyPriceUSD
                      : plan.monthlyPriceUSD
                    : interval === 'yearly'
                    ? plan.yearlyPriceINR
                    : plan.monthlyPriceINR;
                const currSymbol = currencyMode === 'USD' ? '$' : '₹';

                return (
                  <div
                    key={plan.id}
                    className={`rounded-2xl p-5 flex flex-col justify-between transition-all border min-w-0 ${
                      plan.id === 'pro'
                        ? 'bg-gradient-to-b from-indigo-950/60 to-slate-950 border-indigo-500/60 shadow-xl shadow-indigo-950/30'
                        : plan.id === 'premium'
                        ? 'bg-gradient-to-b from-purple-950/40 to-slate-950 border-purple-500/50'
                        : 'bg-slate-950/80 border-slate-800'
                    }`}
                  >
                    <div className="min-w-0">
                      {/* Card Header Row: Badge + Active status kept cleanly inline with zero overlapping */}
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                        {plan.badge ? (
                          <span
                            className={`text-[10px] font-bold px-2.5 py-0.5 rounded-md uppercase tracking-wider ${
                              plan.id === 'pro'
                                ? 'bg-indigo-600 text-white'
                                : plan.id === 'premium'
                                ? 'bg-gradient-to-r from-purple-600 to-pink-600 text-white'
                                : 'bg-slate-800 text-slate-300 border border-slate-700'
                            }`}
                          >
                            {plan.badge}
                          </span>
                        ) : (
                          <span />
                        )}
                        {isCurrent && (
                          <span className="text-[10px] font-bold text-emerald-400 px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/30 shrink-0">
                            ACTIVE
                          </span>
                        )}
                      </div>

                      <h3 className="text-base font-bold text-white flex items-center gap-1.5 leading-snug">
                        {plan.id === 'premium' && <Sparkles className="w-4 h-4 text-purple-400 shrink-0" />}
                        {plan.id === 'pro' && <Zap className="w-4 h-4 text-indigo-400 shrink-0" />}
                        <span>{plan.name}</span>
                      </h3>

                      <p className="text-xs text-slate-400 mt-1.5 leading-relaxed min-h-[38px]">
                        {plan.description}
                      </p>

                      <div className="my-4 flex items-baseline gap-1.5 flex-wrap">
                        <span className="text-3xl font-black text-white tracking-tight">
                          {currSymbol}
                          {priceVal.toLocaleString()}
                        </span>
                        <span className="text-xs text-slate-400">
                          /{interval === 'yearly' ? 'year' : 'month'}
                        </span>
                      </div>

                      {/* Credit & Voice Allowance Box: cleanly stacked to eliminate narrow-column text collision */}
                      <div className="mb-4 p-3 rounded-xl bg-slate-900/90 border border-slate-800 flex flex-col gap-1.5 text-[11px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-400 font-medium">Monthly Credits</span>
                          <span className="font-bold text-slate-100 tabular-nums">
                            {plan.monthlyCredits.toLocaleString()}/mo
                          </span>
                        </div>
                        <div className="flex items-start gap-1.5 text-[10.5px] text-indigo-300 font-medium pt-1 border-t border-slate-800/70">
                          <Mic className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-0.5" />
                          <span className="leading-snug">{plan.voiceQuality}</span>
                        </div>
                      </div>

                      <ul className="space-y-2 border-t border-slate-800/80 pt-3">
                        {plan.features.map((feat, idx) => (
                          <li key={idx} className="flex items-start gap-2 text-[11.5px] text-slate-300 leading-snug">
                            <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                            <span>{feat}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="mt-6 pt-4 border-t border-slate-800/80">
                      {isAdmin ? (
                        plan.id === 'free' ? (
                          subscription.plan === 'free' ? (
                            <button
                              type="button"
                              disabled
                              className="w-full min-h-[42px] py-2.5 px-3 rounded-xl bg-slate-800 text-slate-400 text-xs font-semibold cursor-default"
                            >
                              Current Plan (Paid Tiers Locked)
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isUnlockingKey === 'plan:free'}
                              onClick={() => setPendingAdminPlan('free')}
                              className="w-full min-h-[42px] py-2.5 px-3 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-rose-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <Lock className="w-3.5 h-3.5 shrink-0" />
                              <span>Deactivate Paid Plan → Free</span>
                            </button>
                          )
                        ) : isPlanIndividuallyUnlocked(plan.id) ? (
                          <div className="flex flex-col gap-2">
                            <div className="w-full min-h-[38px] py-2 px-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-semibold flex items-center justify-center gap-1.5">
                              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                              <span>Active Plan (Admin)</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setPendingAdminPlan('free')}
                              className="w-full py-1.5 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-medium cursor-pointer"
                            >
                              Deactivate to Free
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isUnlockingKey === `plan:${plan.id}`}
                            onClick={() => void handleSelectPlan(plan.id)}
                            className="w-full min-h-[42px] py-2.5 px-3 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 text-white text-xs font-semibold shadow-md transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                          >
                            {isUnlockingKey === `plan:${plan.id}` ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            ) : (
                              <Lock className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>
                              {subscription.plan !== 'free'
                                ? `Switch to ${plan.name}`
                                : `Activate ${plan.name} (Locked)`}
                            </span>
                          </button>
                        )
                      ) : isCurrent ? (
                        <button
                          type="button"
                          disabled
                          className="w-full min-h-[42px] py-2.5 px-3 rounded-xl bg-slate-800 text-slate-400 text-xs font-semibold cursor-default"
                        >
                          Current Plan
                        </button>
                      ) : plan.id !== 'free' && !hasConfiguredGateway ? (
                        <button
                          type="button"
                          disabled
                          aria-label={`${plan.name} — Payments Coming Soon`}
                          className="w-full min-h-[44px] py-2.5 px-3 rounded-xl bg-slate-800/80 border border-slate-700 text-slate-300 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-not-allowed opacity-85"
                        >
                          <Lock className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                          <span>{isLoadingData ? 'Checking...' : 'Payments Coming Soon'}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleSelectPlan(plan.id)}
                          className={`w-full min-h-[44px] py-2.5 px-3 rounded-xl text-xs font-semibold shadow-md transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                            plan.id === 'premium'
                              ? 'bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-500 hover:to-pink-500 text-white'
                              : plan.id === 'pro'
                              ? 'bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 text-white'
                              : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                          }`}
                        >
                          <span>{plan.id === 'free' ? 'Manage / Cancel Paid Plan' : `Buy Now — Subscribe`}</span>
                          <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Optional Ultra / Enterprise High-Capacity Tiers */}
            {displayedStudioPlans.length > 0 && (
              <div className="pt-3 border-t border-slate-800/80">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-3">
                  Studio &amp; Sovereign Enterprise Tiers
                </p>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                  {displayedStudioPlans.map((plan) => {
                    const isCurrent = subscription.plan === plan.id;
                    const priceVal =
                      currencyMode === 'USD'
                        ? interval === 'yearly'
                          ? plan.yearlyPriceUSD
                          : plan.monthlyPriceUSD
                        : interval === 'yearly'
                        ? plan.yearlyPriceINR
                        : plan.monthlyPriceINR;
                    const currSymbol = currencyMode === 'USD' ? '$' : '₹';

                    return (
                      <div
                        key={plan.id}
                        className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-bold text-white">{plan.name}</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-medium">
                              {plan.monthlyCredits.toLocaleString()} credits
                            </span>
                          </div>
                          <div className="text-sm font-black text-emerald-400 mt-1">
                            {currSymbol}
                            {priceVal.toLocaleString()}{' '}
                            <span className="text-[10px] font-normal text-slate-500">
                              /{interval === 'yearly' ? 'yr' : 'mo'}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={
                            isAdmin
                              ? isPlanIndividuallyUnlocked(plan.id) || isUnlockingKey === `plan:${plan.id}`
                              : isCurrent || !hasConfiguredGateway
                          }
                          onClick={() => void handleSelectPlan(plan.id)}
                          className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors shrink-0 flex items-center gap-1.5 ${
                            isAdmin && isPlanIndividuallyUnlocked(plan.id)
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 cursor-default'
                              : isAdmin
                              ? 'bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer'
                              : isCurrent
                              ? 'bg-slate-800 text-slate-500 cursor-default'
                              : !hasConfiguredGateway
                              ? 'bg-slate-800/80 text-slate-400 border border-slate-700 cursor-not-allowed'
                              : 'bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer shadow-sm'
                          }`}
                        >
                          {isAdmin ? (
                            isUnlockingKey === `plan:${plan.id}` ? (
                              'Updating...'
                            ) : isPlanIndividuallyUnlocked(plan.id) ? (
                              <>
                                <Unlock className="w-3.5 h-3.5 shrink-0" />
                                <span>Active Plan</span>
                              </>
                            ) : (
                              <>
                                <Lock className="w-3.5 h-3.5 shrink-0" />
                                <span>{subscription.plan !== 'free' ? 'Switch Plan' : 'Select (Locked)'}</span>
                              </>
                            )
                          ) : isCurrent ? (
                            'Active'
                          ) : isLoadingData ? (
                            'Checking...'
                          ) : !hasConfiguredGateway ? (
                            'Payments Coming Soon'
                          ) : (
                            'Buy Now'
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        ) : (
          /* Wallet, Credits & Verified Transactions Tab */
          <div className="p-4 sm:p-6 flex flex-col gap-6">
            {/* Active Membership & Wallet Overview */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2 p-5 rounded-2xl bg-slate-950 border border-slate-800 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-xl bg-indigo-950/80 border border-indigo-800/60 flex items-center justify-center text-indigo-400">
                    <CreditCard className="w-6 h-6" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-white capitalize">
                        {`${subscription.plan} Tier Membership`}
                      </h3>
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 text-[10px] font-semibold uppercase">
                        {subscription.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {isAdmin
                        ? subscription.plan === 'free'
                          ? 'Admin Free State — All paid tiers & modules remain locked until you select and confirm one plan.'
                          : `Admin Single-Plan Mode: ${subscription.plan.toUpperCase()} active (${subscription.interval}). Other paid tiers remain locked.`
                        : subscription.plan === 'free'
                        ? 'Starter tier — Voice Mode (Aarav & Kavya) is free forever; upgrade for higher limits & studio credits'
                        : `Valid through ${subscription.renewalDate} • ${subscription.interval} billing`}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {isAdmin && subscription.plan !== 'free' && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('plans');
                        setPendingAdminPlan('free');
                      }}
                      className="px-3.5 py-2 rounded-xl border border-rose-700/50 text-xs text-rose-300 hover:bg-rose-950/40 transition-colors cursor-pointer"
                    >
                      Deactivate to Free
                    </button>
                  )}
                  {!isAdmin && subscription.plan !== 'free' && subscription.status === 'active' && (
                    <button
                      type="button"
                      onClick={() => setConfirmCancelRenewal(true)}
                      className="px-3.5 py-2 rounded-xl border border-slate-800 text-xs text-slate-300 hover:text-rose-300 hover:border-rose-700/50 transition-colors cursor-pointer"
                    >
                      Cancel Renewal
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveTab('plans')}
                    className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Change Plan
                  </button>
                </div>
              </div>

              {/* Credit Wallet Summary Card */}
              <div className="p-5 rounded-2xl bg-slate-950 border border-slate-800 flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-400 flex items-center gap-1.5">
                    <Wallet className="w-4 h-4 text-emerald-400" />
                    Credit Wallet Balance
                  </span>
                  <span className="text-[10px] font-mono text-slate-500">
                    Spent: {(localCredits?.totalSpent ?? 0).toLocaleString()}
                  </span>
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-2xl font-black text-white font-mono">
                    {(localCredits?.balance ?? 100).toLocaleString()}
                  </span>
                  <span className="text-xs text-slate-400">
                    / {(localCredits?.monthlyAllowance ?? 100).toLocaleString()} monthly
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden mt-3">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-500 to-cyan-500"
                    style={{
                      width: `${Math.min(
                        100,
                        ((localCredits?.balance ?? 100) / Math.max(1, localCredits?.monthlyAllowance ?? 100)) * 100
                      )}%`,
                    }}
                  />
                </div>
              </div>
            </div>

            {/* Inline Cancellation Confirmation Bar (No window.confirm!) */}
            {confirmCancelRenewal && (
              <div className="p-4 rounded-2xl bg-rose-950/30 border border-rose-500/40 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-xs text-rose-200">
                  <Ban className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>
                    Confirm cancelling auto-renewal? You keep current benefits and remaining credits until {subscription.renewalDate}.
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmCancelRenewal(false)}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 text-xs cursor-pointer"
                  >
                    Keep Active
                  </button>
                  <button
                    type="button"
                    disabled={isCancelling}
                    onClick={handleConfirmCancelSubscription}
                    className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {isCancelling ? 'Cancelling...' : 'Confirm Cancel'}
                  </button>
                </div>
              </div>
            )}

            {/* Verified Transactions Ledger */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                  Verified Payment Ledger & Tax Invoices
                </h3>
                <button
                  type="button"
                  onClick={() => void loadSubscriptionAndGateways()}
                  disabled={isLoadingData}
                  className="text-xs text-slate-400 hover:text-white flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingData ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>

              {transactions.length === 0 ? (
                <div className="border border-slate-800 rounded-2xl p-8 bg-slate-950 text-center">
                  <FileText className="w-8 h-8 text-slate-600 mx-auto mb-2" />
                  <p className="text-xs text-slate-400 font-medium">
                    {isAuthenticatedAccount
                      ? 'No verified payment transactions recorded for this account yet.'
                      : 'Sign in with Email OTP or Google to view your verified billing history and downloadable PDF invoices.'}
                  </p>
                </div>
              ) : (
                <div className="border border-slate-800 rounded-2xl overflow-hidden divide-y divide-slate-800 bg-slate-950">
                  {transactions.map((tx) => (
                    <div
                      key={tx.id}
                      className="p-4 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-900/60 transition-colors"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-center text-slate-400">
                          <FileText className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="text-xs font-semibold text-white uppercase">{tx.invoiceNumber}</div>
                          <div className="text-[11px] text-slate-500">
                            {tx.date} • {tx.plan.toUpperCase()} ({tx.interval}) •{' '}
                            {(tx.gateway || 'gateway').toUpperCase()}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <span className="text-xs font-mono font-bold text-white">
                          {tx.currency === 'USD' ? `$${tx.amount}` : `₹${tx.amount}`}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold uppercase ${
                            STATUS_BADGE[tx.status] || STATUS_BADGE.pending
                          }`}
                        >
                          {tx.status}
                        </span>
                        <button
                          type="button"
                          onClick={() => setSelectedInvoice(tx)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                          title="Inspect & Download PDF Invoice"
                        >
                          <Download className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Real Gateway Checkout Sub-Overlay */}
        {selectedPlanForCheckout && selectedPlanEntry && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-150">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full p-4 sm:p-6 shadow-2xl flex flex-col gap-4 max-h-[92dvh] overflow-y-auto">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-indigo-600/20 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-white">
                      Subscribe to {selectedPlanEntry.name}
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Cryptographic server signature & status verification required
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (!isProcessingCheckout) {
                      setSelectedPlanForCheckout(null);
                      setPaymentError(null);
                      setPaymentStatus('idle');
                    }
                  }}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Order Summary */}
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                <div className="flex justify-between text-xs text-slate-300">
                  <span>Plan & Studio Credits:</span>
                  <span className="font-semibold text-white">
                    {selectedPlanEntry.name} (+
                    {(
                      selectedPlanEntry.monthlyCredits * (interval === 'yearly' ? 12 : 1)
                    ).toLocaleString()}{' '}
                    credits)
                  </span>
                </div>
                <div className="flex justify-between text-xs text-slate-300">
                  <span>Billing Interval:</span>
                  <span className="capitalize text-slate-200">{interval}</span>
                </div>
                <div className="flex justify-between text-sm font-bold text-white pt-2 border-t border-slate-800">
                  <span>Server-Verified Total:</span>
                  <span className="text-emerald-400 font-mono text-base">
                    {selectedGateway === 'stripe' && currencyMode === 'USD'
                      ? `$${interval === 'yearly' ? selectedPlanEntry.yearlyPriceUSD : selectedPlanEntry.monthlyPriceUSD} USD`
                      : `₹${interval === 'yearly' ? selectedPlanEntry.yearlyPriceINR : selectedPlanEntry.monthlyPriceINR} INR`}
                  </span>
                </div>
              </div>

              {/* Payment Gateway Selector Cards (Only Genuine Gateways) */}
              <div>
                <span className="text-[11px] uppercase tracking-wider font-bold text-slate-400 block mb-2">
                  Select Verified Payment Gateway
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {gateways.map((gw) => {
                    const isSelected = selectedGateway === gw.id;
                    return (
                      <button
                        key={gw.id}
                        type="button"
                        onClick={() => {
                          setSelectedGateway(gw.id);
                          setPaymentError(null);
                        }}
                        className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-indigo-600/20 border-indigo-500 text-white'
                            : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold">{gw.name}</span>
                          <span
                            className={`text-[9px] px-1.5 py-0.5 rounded font-bold uppercase ${
                              gw.configured
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-slate-800 text-slate-400'
                            }`}
                          >
                            {gw.configured ? (gw.isLiveMode ? 'Live' : 'Test Ready') : 'Not Configured'}
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-400 mt-1 truncate">
                          {gw.methods.join(' • ')}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {activeGatewayStatus && !activeGatewayStatus.configured && (
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">{activeGatewayStatus.name} is not enabled on this server.</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Please select another active payment gateway to continue checkout.
                    </p>
                  </div>
                </div>
              )}

              {!isAuthenticatedAccount && (
                <div className="p-3 rounded-xl bg-indigo-950/40 border border-indigo-500/40 text-xs text-indigo-200 flex items-center justify-between gap-2">
                  <span>Sign in with Email OTP or Google first to create a verified order.</span>
                  {onOpenAuthModal && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPlanForCheckout(null);
                        onOpenAuthModal();
                      }}
                      className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold cursor-pointer"
                    >
                      Sign In
                    </button>
                  )}
                </div>
              )}

              {paymentStatus === 'creating_order' && (
                <div className="p-3 rounded-xl bg-indigo-950/40 border border-indigo-800/60 text-xs text-indigo-300 flex items-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin text-indigo-400" />
                  <span>Creating server-signed order via {activeGatewayStatus?.name || selectedGateway}...</span>
                </div>
              )}

              {paymentStatus === 'awaiting_gateway' && (
                <div className="p-3 rounded-xl bg-sky-950/40 border border-sky-800/60 text-xs text-sky-300 flex items-center gap-2">
                  <ExternalLink className="w-4 h-4 text-sky-400" />
                  <span>Complete payment inside the secure gateway window...</span>
                </div>
              )}

              {paymentStatus === 'verifying' && (
                <div className="p-3 rounded-xl bg-amber-950/40 border border-amber-800/60 text-xs text-amber-300 flex items-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin text-amber-400 shrink-0" />
                  <span>
                    {verifyingMessage || 'Verifying cryptographic signature & gateway status on server...'}
                  </span>
                </div>
              )}

              {paymentStatus === 'succeeded' && (
                <div className="p-3 rounded-xl bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-300 flex items-center gap-2">
                  <Check className="w-4 h-4 text-emerald-400" />
                  <span>Payment verified! Plan & credits activated atomically.</span>
                </div>
              )}

              {paymentError && (
                <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-800/60 text-xs text-rose-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <p className="font-semibold text-rose-200">Checkout Error</p>
                    <p className="text-rose-300/90 text-[11px] mt-0.5">{paymentError}</p>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={handleStartRealCheckout}
                disabled={
                  isProcessingCheckout ||
                  !isAuthenticatedAccount ||
                  !activeGatewayStatus?.configured
                }
                className="w-full min-h-[44px] py-3 px-4 rounded-xl bg-gradient-to-r from-indigo-600 via-purple-600 to-cyan-600 hover:from-indigo-500 hover:to-cyan-500 text-white font-semibold text-xs shadow-lg shadow-indigo-600/25 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {activeGatewayStatus?.configured
                    ? `Buy Now — Pay via ${activeGatewayStatus.name}`
                    : `${activeGatewayStatus?.name || selectedGateway} — Payments Coming Soon`}
                </span>
              </button>

              <p className="text-[10px] text-slate-500 text-center">
                No card numbers, CVV, or UPI PINs are ever collected or stored on KYRON servers.
              </p>
            </div>
          </div>
        )}

        {/* Invoice Viewer Modal Sub-Overlay */}
        {selectedInvoice && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl flex flex-col gap-4">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-emerald-400" />
                  <span className="text-sm font-bold text-white">Receipt: {selectedInvoice.invoiceNumber}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedInvoice(null)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="bg-slate-950 rounded-xl p-4 border border-slate-800 text-xs space-y-2">
                <div className="flex justify-between text-slate-400">
                  <span>Billed To:</span>
                  <span className="text-white font-medium">{userEmail || userName}</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Issued Date:</span>
                  <span className="text-white">{selectedInvoice.date}</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Order ID:</span>
                  <span className="text-slate-200 font-mono">{selectedInvoice.orderId || selectedInvoice.id}</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Gateway Reference:</span>
                  <span className="text-slate-200 font-mono">
                    {selectedInvoice.gatewayPaymentId || 'Verified'}
                  </span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Product:</span>
                  <span className="text-white capitalize">
                    KYRON AI {selectedInvoice.plan} ({selectedInvoice.interval})
                  </span>
                </div>
                <div className="flex justify-between text-slate-400 pt-2 border-t border-slate-800 font-bold text-sm">
                  <span className="text-white">Amount Paid:</span>
                  <span className="text-emerald-400 font-mono">
                    {selectedInvoice.currency === 'USD' ? `$${selectedInvoice.amount} USD` : `₹${selectedInvoice.amount} INR`}
                  </span>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    void handleDownloadPdfInvoice(selectedInvoice);
                    setSelectedInvoice(null);
                  }}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Verified PDF</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
