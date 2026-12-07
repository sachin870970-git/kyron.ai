import crypto from 'crypto';
import type {
  BillingInterval,
  PaymentGatewayId,
  PaymentGatewayStatus,
  PlanTier,
} from '../types/index.ts';

export function readEnvConfig(key: string): string {
  const raw = (process.env[key] || '').trim();
  if (!raw) return '';
  if (
    /^(MY_|YOUR_|REPLACE_|ENTER_|CHANGEME|PLACEHOLDER|TEST_PLACEHOLDER|XXX)/i.test(raw) ||
    raw.toUpperCase().includes('PLACEHOLDER')
  ) {
    return '';
  }
  return raw;
}

export function isWebhookActivationRequired(gateway: PaymentGatewayId): boolean {
  if (gateway === 'razorpay') return Boolean(readEnvConfig('RAZORPAY_WEBHOOK_SECRET'));
  if (gateway === 'stripe') return Boolean(readEnvConfig('STRIPE_WEBHOOK_SECRET'));
  if (gateway === 'cashfree') return Boolean(readEnvConfig('CASHFREE_WEBHOOK_SECRET'));
  return false;
}

export function getPaymentGatewaysStatus(): PaymentGatewayStatus[] {
  const rzpKey = readEnvConfig('RAZORPAY_KEY_ID');
  const rzpSecret = readEnvConfig('RAZORPAY_KEY_SECRET');
  const rzpWebhook = readEnvConfig('RAZORPAY_WEBHOOK_SECRET');
  const cfApp = readEnvConfig('CASHFREE_APP_ID');
  const cfSecret = readEnvConfig('CASHFREE_SECRET_KEY');
  const cfWebhook = readEnvConfig('CASHFREE_WEBHOOK_SECRET');
  const ppMerchant = readEnvConfig('PHONEPE_MERCHANT_ID');
  const ppSalt = readEnvConfig('PHONEPE_SALT_KEY');
  const stripeKey = readEnvConfig('STRIPE_SECRET_KEY');
  const stripeWebhook = readEnvConfig('STRIPE_WEBHOOK_SECRET');

  return [
    {
      id: 'razorpay',
      name: 'Razorpay',
      region: 'India',
      methods: ['UPI QR', 'UPI Intent', 'Cards', 'NetBanking', 'Wallets'],
      configured: Boolean(rzpKey && rzpSecret),
      isLiveMode: Boolean(rzpKey && rzpSecret && !rzpKey.startsWith('rzp_test_')),
      missingEnvVars: [
        ...(!rzpKey ? ['RAZORPAY_KEY_ID'] : []),
        ...(!rzpSecret ? ['RAZORPAY_KEY_SECRET'] : []),
      ],
      webhookConfigured: Boolean(rzpWebhook),
      missingWebhookEnvVars: rzpWebhook ? [] : ['RAZORPAY_WEBHOOK_SECRET'],
      recommendedCurrency: 'INR',
    },
    {
      id: 'cashfree',
      name: 'Cashfree Payments',
      region: 'India',
      methods: ['UPI QR', 'UPI Collect', 'Cards', 'NetBanking'],
      configured: Boolean(cfApp && cfSecret),
      isLiveMode: readEnvConfig('CASHFREE_ENV') === 'production',
      missingEnvVars: [
        ...(!cfApp ? ['CASHFREE_APP_ID'] : []),
        ...(!cfSecret ? ['CASHFREE_SECRET_KEY'] : []),
      ],
      webhookConfigured: Boolean(cfWebhook || cfSecret),
      missingWebhookEnvVars: cfWebhook ? [] : ['CASHFREE_WEBHOOK_SECRET'],
      recommendedCurrency: 'INR',
    },
    {
      id: 'phonepe',
      name: 'PhonePe Payment Gateway',
      region: 'India',
      methods: ['UPI Intent', 'UPI QR', 'PhonePe Wallet', 'Cards'],
      configured: Boolean(ppMerchant && ppSalt),
      isLiveMode: readEnvConfig('PHONEPE_ENV') === 'production',
      missingEnvVars: [
        ...(!ppMerchant ? ['PHONEPE_MERCHANT_ID'] : []),
        ...(!ppSalt ? ['PHONEPE_SALT_KEY'] : []),
      ],
      webhookConfigured: Boolean(ppSalt),
      missingWebhookEnvVars: ppSalt ? [] : ['PHONEPE_SALT_KEY'],
      recommendedCurrency: 'INR',
    },
    {
      id: 'stripe',
      name: 'Stripe',
      region: 'International',
      methods: ['International Cards', 'Phone Pay', 'Google Pay'],
      configured: Boolean(stripeKey),
      isLiveMode: Boolean(stripeKey && stripeKey.startsWith('sk_live_')),
      missingEnvVars: [...(!stripeKey ? ['STRIPE_SECRET_KEY'] : [])],
      webhookConfigured: Boolean(stripeWebhook),
      missingWebhookEnvVars: stripeWebhook ? [] : ['STRIPE_WEBHOOK_SECRET'],
      recommendedCurrency: 'USD',
    },
  ];
}

export function safeTimingEqualHexOrUtf8(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export interface GatewayOrderCreationResult {
  orderId: string;
  gateway: PaymentGatewayId;
  amountMinor: number;
  currency: 'INR' | 'USD';
  checkoutPayload: {
    // Razorpay
    razorpayKeyId?: string;
    razorpayOrderId?: string;
    // Cashfree
    cashfreePaymentSessionId?: string;
    cashfreeEnvironment?: 'sandbox' | 'production';
    // PhonePe / Stripe redirect URL
    redirectUrl?: string;
    stripeSessionId?: string;
  };
}

export async function createGatewayOrder(params: {
  gateway: PaymentGatewayId;
  orderId: string;
  userId: string;
  userEmail: string;
  planId: PlanTier;
  interval: BillingInterval;
  amountMinor: number;
  currency: 'INR' | 'USD';
  appOrigin: string;
}): Promise<GatewayOrderCreationResult> {
  const { gateway, orderId, userId, userEmail, planId, interval, amountMinor, currency, appOrigin } = params;

  if (gateway === 'razorpay') {
    const keyId = readEnvConfig('RAZORPAY_KEY_ID');
    const keySecret = readEnvConfig('RAZORPAY_KEY_SECRET');
    if (!keyId || !keySecret) {
      throw new Error('Razorpay credentials (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) are not configured on the server.');
    }

    const authHeader = 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: authHeader,
      },
      body: JSON.stringify({
        amount: amountMinor,
        currency,
        receipt: orderId,
        notes: {
          userId,
          planId,
          interval,
          email: userEmail,
        },
      }),
    });

    if (!rzpRes.ok) {
      const errBody = (await rzpRes.json().catch(() => ({}))) as any;
      throw new Error(errBody?.error?.description || `Razorpay order API returned HTTP ${rzpRes.status}`);
    }
    const rzpOrder = (await rzpRes.json()) as { id: string; amount: number; currency: string };
    return {
      orderId: rzpOrder.id,
      gateway: 'razorpay',
      amountMinor: rzpOrder.amount,
      currency: (rzpOrder.currency || currency) as 'INR' | 'USD',
      checkoutPayload: {
        razorpayKeyId: keyId,
        razorpayOrderId: rzpOrder.id,
      },
    };
  }

  if (gateway === 'cashfree') {
    const appId = readEnvConfig('CASHFREE_APP_ID');
    const secretKey = readEnvConfig('CASHFREE_SECRET_KEY');
    if (!appId || !secretKey) {
      throw new Error('Cashfree credentials (CASHFREE_APP_ID / CASHFREE_SECRET_KEY) are not configured on the server.');
    }
    const isProd = readEnvConfig('CASHFREE_ENV') === 'production';
    const baseUrl = isProd ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';
    const cfRes = await fetch(`${baseUrl}/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-client-id': appId,
        'x-client-secret': secretKey,
        'x-api-version': '2023-08-01',
      },
      body: JSON.stringify({
        order_id: orderId,
        order_amount: Number((amountMinor / 100).toFixed(2)),
        order_currency: currency,
        customer_details: {
          customer_id: userId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48),
          customer_email: userEmail || 'customer@kyron.ai',
          customer_phone: '9999999999',
        },
        order_meta: {
          return_url: `${appOrigin}/?payment_gateway=cashfree&order_id=${encodeURIComponent(orderId)}`,
        },
        order_note: `KYRON AI ${planId} (${interval})`,
      }),
    });

    if (!cfRes.ok) {
      const errBody = (await cfRes.json().catch(() => ({}))) as any;
      throw new Error(errBody?.message || `Cashfree order API returned HTTP ${cfRes.status}`);
    }
    const cfData = (await cfRes.json()) as { order_id: string; payment_session_id: string };
    return {
      orderId: cfData.order_id,
      gateway: 'cashfree',
      amountMinor,
      currency,
      checkoutPayload: {
        cashfreePaymentSessionId: cfData.payment_session_id,
        cashfreeEnvironment: isProd ? 'production' : 'sandbox',
      },
    };
  }

  if (gateway === 'phonepe') {
    const merchantId = readEnvConfig('PHONEPE_MERCHANT_ID');
    const saltKey = readEnvConfig('PHONEPE_SALT_KEY');
    const saltIndex = readEnvConfig('PHONEPE_SALT_INDEX') || '1';
    if (!merchantId || !saltKey) {
      throw new Error('PhonePe credentials (PHONEPE_MERCHANT_ID / PHONEPE_SALT_KEY) are not configured on the server.');
    }
    const isProd = readEnvConfig('PHONEPE_ENV') === 'production';
    const baseUrl = isProd
      ? 'https://api.phonepe.com/apis/hermes'
      : 'https://api-preprod.phonepe.com/apis/pg-sandbox';

    const payloadObj = {
      merchantId,
      merchantTransactionId: orderId,
      merchantUserId: userId.slice(0, 36),
      amount: amountMinor,
      redirectUrl: `${appOrigin}/?payment_gateway=phonepe&order_id=${encodeURIComponent(orderId)}`,
      redirectMode: 'REDIRECT',
      callbackUrl: `${appOrigin}/api/payment/webhook/phonepe`,
      paymentInstrument: { type: 'PAY_PAGE' },
    };
    const base64Payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64');
    const checksum =
      crypto.createHash('sha256').update(`${base64Payload}/pg/v1/pay${saltKey}`).digest('hex') + `###${saltIndex}`;

    const ppRes = await fetch(`${baseUrl}/pg/v1/pay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-VERIFY': checksum,
      },
      body: JSON.stringify({ request: base64Payload }),
    });
    if (!ppRes.ok) {
      const errText = await ppRes.text().catch(() => '');
      throw new Error(`PhonePe order API returned HTTP ${ppRes.status}: ${errText.slice(0, 120)}`);
    }
    const ppData = (await ppRes.json()) as any;
    const redirectUrl = ppData?.data?.instrumentResponse?.redirectInfo?.url;
    if (!ppData?.success || !redirectUrl) {
      throw new Error(ppData?.message || 'PhonePe did not return a valid checkout URL');
    }
    return {
      orderId,
      gateway: 'phonepe',
      amountMinor,
      currency: 'INR',
      checkoutPayload: { redirectUrl },
    };
  }

  if (gateway === 'stripe') {
    const stripeSecret = readEnvConfig('STRIPE_SECRET_KEY');
    if (!stripeSecret) {
      throw new Error('Stripe credentials (STRIPE_SECRET_KEY) are not configured on the server.');
    }
    const form = new URLSearchParams();
    form.set('mode', 'payment');
    form.set('success_url', `${appOrigin}/?payment_gateway=stripe&order_id=${encodeURIComponent(orderId)}&session_id={CHECKOUT_SESSION_ID}`);
    form.set('cancel_url', `${appOrigin}/?payment_gateway=stripe&cancelled=true&order_id=${encodeURIComponent(orderId)}`);
    if (userEmail) form.set('customer_email', userEmail);
    form.set('line_items[0][price_data][currency]', currency.toLowerCase());
    form.set('line_items[0][price_data][product_data][name]', `KYRON AI ${planId.toUpperCase()} (${interval})`);
    form.set('line_items[0][price_data][unit_amount]', String(amountMinor));
    form.set('line_items[0][quantity]', '1');
    form.set('metadata[orderId]', orderId);
    form.set('metadata[userId]', userId);
    form.set('metadata[planId]', planId);
    form.set('metadata[interval]', interval);

    const stripeRes = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${stripeSecret}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Idempotency-Key': orderId,
      },
      body: form.toString(),
    });
    if (!stripeRes.ok) {
      const errBody = (await stripeRes.json().catch(() => ({}))) as any;
      throw new Error(errBody?.error?.message || `Stripe Checkout API returned HTTP ${stripeRes.status}`);
    }
    const session = (await stripeRes.json()) as { id: string; url: string };
    return {
      orderId,
      gateway: 'stripe',
      amountMinor,
      currency,
      checkoutPayload: {
        redirectUrl: session.url,
        stripeSessionId: session.id,
      },
    };
  }

  throw new Error(`Unsupported payment gateway: ${gateway}`);
}

export interface GatewayVerificationResult {
  verified: boolean;
  status: 'paid' | 'pending' | 'failed';
  gatewayPaymentId: string;
  method: string;
  amountMinor: number;
  currency: 'INR' | 'USD';
  reason?: string;
}

/**
 * Performs BOTH cryptographic signature validation (when provided by Razorpay Checkout)
 * AND independent server-to-server gateway API status verification.
 * NEVER accepts client-only confirmation or test tokens without gateway confirmation.
 */
export async function verifyPaymentWithGatewayServer(params: {
  gateway: PaymentGatewayId;
  orderId: string;
  expectedAmountMinor: number;
  expectedCurrency: 'INR' | 'USD';
  razorpayPaymentId?: string;
  razorpaySignature?: string;
  stripeSessionId?: string;
}): Promise<GatewayVerificationResult> {
  const { gateway, orderId, expectedAmountMinor, expectedCurrency } = params;

  if (gateway === 'razorpay') {
    const keyId = readEnvConfig('RAZORPAY_KEY_ID');
    const keySecret = readEnvConfig('RAZORPAY_KEY_SECRET');
    if (!keyId || !keySecret) {
      return {
        verified: false,
        status: 'failed',
        gatewayPaymentId: '',
        method: 'razorpay',
        amountMinor: 0,
        currency: expectedCurrency,
        reason: 'Razorpay credentials not configured on server',
      };
    }

    const paymentId = params.razorpayPaymentId || '';
    const signature = params.razorpaySignature || '';
    if (!paymentId || !signature) {
      return {
        verified: false,
        status: 'failed',
        gatewayPaymentId: paymentId,
        method: 'razorpay',
        amountMinor: 0,
        currency: expectedCurrency,
        reason: 'Missing razorpay_payment_id or razorpay_signature',
      };
    }

    const expectedSig = crypto
      .createHmac('sha256', keySecret)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');

    if (!safeTimingEqualHexOrUtf8(signature, expectedSig)) {
      return {
        verified: false,
        status: 'failed',
        gatewayPaymentId: paymentId,
        method: 'razorpay',
        amountMinor: 0,
        currency: expectedCurrency,
        reason: 'Cryptographic Razorpay HMAC-SHA256 signature mismatch',
      };
    }

    // Independent server-to-server verification against Razorpay Payments API
    const authHeader = 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const rzpRes = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
      headers: { Authorization: authHeader },
    });
    if (!rzpRes.ok) {
      return {
        verified: false,
        status: 'failed',
        gatewayPaymentId: paymentId,
        method: 'razorpay',
        amountMinor: 0,
        currency: expectedCurrency,
        reason: `Razorpay payment status lookup failed (HTTP ${rzpRes.status})`,
      };
    }
    const paymentObj = (await rzpRes.json()) as any;
    const isPaid = paymentObj.status === 'captured' || paymentObj.status === 'authorized';
    const orderMatches = paymentObj.order_id === orderId;
    const amountMatches = Number(paymentObj.amount) === expectedAmountMinor;
    const currencyMatches = String(paymentObj.currency || '').toUpperCase() === expectedCurrency;

    if (!isPaid || !orderMatches || !amountMatches || !currencyMatches) {
      return {
        verified: false,
        status: paymentObj.status === 'failed' ? 'failed' : 'pending',
        gatewayPaymentId: paymentId,
        method: paymentObj.method || 'razorpay',
        amountMinor: Number(paymentObj.amount) || 0,
        currency: (paymentObj.currency || expectedCurrency) as 'INR' | 'USD',
        reason: 'Razorpay payment status, order ID, or amount did not match server order',
      };
    }

    return {
      verified: true,
      status: 'paid',
      gatewayPaymentId: paymentObj.id,
      method: `Razorpay (${paymentObj.method || 'UPI/Card'})`,
      amountMinor: Number(paymentObj.amount),
      currency: paymentObj.currency,
    };
  }

  if (gateway === 'cashfree') {
    const appId = readEnvConfig('CASHFREE_APP_ID');
    const secretKey = readEnvConfig('CASHFREE_SECRET_KEY');
    if (!appId || !secretKey) {
      return {
        verified: false,
        status: 'failed',
        gatewayPaymentId: '',
        method: 'cashfree',
        amountMinor: 0,
        currency: expectedCurrency,
        reason: 'Cashfree credentials not configured on server',
      };
    }
    const isProd = readEnvConfig('CASHFREE_ENV') === 'production';
    const baseUrl = isProd ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';
    const cfRes = await fetch(`${baseUrl}/orders/${encodeURIComponent(orderId)}/payments`, {
      headers: {
        'x-client-id': appId,
        'x-client-secret': secretKey,
        'x-api-version': '2023-08-01',
      },
    });
    if (!cfRes.ok) {
      return {
        verified: false,
        status: 'failed',
        gatewayPaymentId: '',
        method: 'cashfree',
        amountMinor: 0,
        currency: expectedCurrency,
        reason: `Cashfree verification HTTP ${cfRes.status}`,
      };
    }
    const payments = (await cfRes.json()) as any[];
    const paidTx = Array.isArray(payments)
      ? payments.find((p) => p.payment_status === 'SUCCESS')
      : null;
    if (!paidTx) {
      const failedTx = Array.isArray(payments) ? payments.find((p) => p.payment_status === 'FAILED') : null;
      return {
        verified: false,
        status: failedTx ? 'failed' : 'pending',
        gatewayPaymentId: failedTx?.cf_payment_id ? String(failedTx.cf_payment_id) : '',
        method: 'cashfree',
        amountMinor: 0,
        currency: expectedCurrency,
        reason: failedTx ? failedTx.payment_message || 'Cashfree payment failed' : 'Payment awaiting confirmation',
      };
    }
    const paidMinor = Math.round(Number(paidTx.payment_amount || 0) * 100);
    const paidCurrency = String(paidTx.payment_currency || expectedCurrency).toUpperCase();
    if (paidMinor !== expectedAmountMinor || paidCurrency !== expectedCurrency) {
      return {
        verified: false,
        status: 'failed',
        gatewayPaymentId: String(paidTx.cf_payment_id),
        method: 'cashfree',
        amountMinor: paidMinor,
        currency: (paidCurrency as 'INR' | 'USD') || expectedCurrency,
        reason: 'Paid amount or currency mismatch with Cashfree order',
      };
    }
    return {
      verified: true,
      status: 'paid',
      gatewayPaymentId: String(paidTx.cf_payment_id),
      method: `Cashfree (${paidTx.payment_group || 'UPI/Card'})`,
      amountMinor: paidMinor,
      currency: paidCurrency as 'INR' | 'USD',
    };
  }

  if (gateway === 'phonepe') {
    const merchantId = readEnvConfig('PHONEPE_MERCHANT_ID');
    const saltKey = readEnvConfig('PHONEPE_SALT_KEY');
    const saltIndex = readEnvConfig('PHONEPE_SALT_INDEX') || '1';
    if (!merchantId || !saltKey) {
      return {
        verified: false,
        status: 'failed',
        gatewayPaymentId: '',
        method: 'phonepe',
        amountMinor: 0,
        currency: 'INR',
        reason: 'PhonePe credentials not configured on server',
      };
    }
    const isProd = readEnvConfig('PHONEPE_ENV') === 'production';
    const baseUrl = isProd
      ? 'https://api.phonepe.com/apis/hermes'
      : 'https://api-preprod.phonepe.com/apis/pg-sandbox';
    const path = `/pg/v1/status/${merchantId}/${orderId}`;
    const checksum = crypto.createHash('sha256').update(`${path}${saltKey}`).digest('hex') + `###${saltIndex}`;
    const ppRes = await fetch(`${baseUrl}${path}`, {
      headers: {
        'Content-Type': 'application/json',
        'X-VERIFY': checksum,
        'X-MERCHANT-ID': merchantId,
      },
    });
    const ppData = (await ppRes.json().catch(() => ({}))) as any;
    const state = ppData?.code;
    const amount = Number(ppData?.data?.amount || 0);
    if (ppData?.success && state === 'PAYMENT_SUCCESS' && amount === expectedAmountMinor && expectedCurrency === 'INR') {
      return {
        verified: true,
        status: 'paid',
        gatewayPaymentId: ppData.data?.transactionId || orderId,
        method: `PhonePe (${ppData.data?.paymentInstrument?.type || 'UPI'})`,
        amountMinor: amount,
        currency: 'INR',
      };
    }
    return {
      verified: false,
      status: state === 'PAYMENT_PENDING' ? 'pending' : 'failed',
      gatewayPaymentId: ppData?.data?.transactionId || '',
      method: 'phonepe',
      amountMinor: amount,
      currency: 'INR',
      reason: ppData?.message || `PhonePe status: ${state || 'unknown'}`,
    };
  }

  if (gateway === 'stripe') {
    const stripeSecret = readEnvConfig('STRIPE_SECRET_KEY');
    const sessionId = params.stripeSessionId;
    if (!stripeSecret || !sessionId) {
      return {
        verified: false,
        status: 'failed',
        gatewayPaymentId: '',
        method: 'stripe',
        amountMinor: 0,
        currency: expectedCurrency,
        reason: 'Stripe secret key or session_id missing',
      };
    }
    const sRes = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, {
      headers: { Authorization: `Bearer ${stripeSecret}` },
    });
    if (!sRes.ok) {
      return {
        verified: false,
        status: 'failed',
        gatewayPaymentId: '',
        method: 'stripe',
        amountMinor: 0,
        currency: expectedCurrency,
        reason: `Stripe session lookup failed (HTTP ${sRes.status})`,
      };
    }
    const session = (await sRes.json()) as any;
    const paid = session.payment_status === 'paid';
    const amountMatches = Number(session.amount_total) === expectedAmountMinor;
    const orderMatches = session.metadata?.orderId === orderId;
    const sessionCurrency = String(session.currency || '').toUpperCase();
    const currencyMatches = sessionCurrency === expectedCurrency;
    if (!paid || !amountMatches || !orderMatches || !currencyMatches) {
      return {
        verified: false,
        status: session.payment_status === 'unpaid' ? 'pending' : 'failed',
        gatewayPaymentId: session.payment_intent || session.id,
        method: 'stripe',
        amountMinor: Number(session.amount_total) || 0,
        currency: ((sessionCurrency || expectedCurrency) as 'INR' | 'USD'),
        reason: 'Stripe payment status, currency, amount, or metadata mismatch',
      };
    }
    return {
      verified: true,
      status: 'paid',
      gatewayPaymentId: String(session.payment_intent || session.id),
      method: 'Stripe Card',
      amountMinor: Number(session.amount_total),
      currency: sessionCurrency as 'INR' | 'USD',
    };
  }

  return {
    verified: false,
    status: 'failed',
    gatewayPaymentId: '',
    method: gateway,
    amountMinor: 0,
    currency: expectedCurrency,
    reason: 'Unknown payment gateway',
  };
}

export function verifyRazorpayWebhookSignature(rawBody: string, signatureHeader?: string): boolean {
  const secret = readEnvConfig('RAZORPAY_WEBHOOK_SECRET');
  if (!secret || !signatureHeader) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return safeTimingEqualHexOrUtf8(signatureHeader, expected);
}

export function verifyStripeWebhookSignature(rawBody: string, stripeSignatureHeader?: string): boolean {
  const secret = readEnvConfig('STRIPE_WEBHOOK_SECRET');
  if (!secret || !stripeSignatureHeader) return false;
  const parts = Object.fromEntries(
    stripeSignatureHeader.split(',').map((kv) => {
      const idx = kv.indexOf('=');
      return idx > -1 ? [kv.slice(0, idx).trim(), kv.slice(idx + 1).trim()] : [kv, ''];
    })
  );
  const timestamp = parts.t;
  const v1 = parts.v1;
  if (!timestamp || !v1) return false;
  const ageSec = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isFinite(ageSec) || ageSec > 300) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  return safeTimingEqualHexOrUtf8(v1, expected);
}

export function verifyCashfreeWebhookSignature(
  rawBody: string,
  signatureHeader?: string,
  timestampHeader?: string
): boolean {
  const secret = readEnvConfig('CASHFREE_WEBHOOK_SECRET') || readEnvConfig('CASHFREE_SECRET_KEY');
  if (!secret || !signatureHeader || !timestampHeader) return false;
  const parsedTs = Number(timestampHeader);
  if (Number.isFinite(parsedTs) && parsedTs > 0) {
    // Cashfree sends x-webhook-timestamp in milliseconds (13 digits) or seconds (10 digits)
    const tsSec = parsedTs > 1e12 ? parsedTs / 1000 : parsedTs;
    const ageSec = Math.abs(Math.floor(Date.now() / 1000) - tsSec);
    if (!Number.isFinite(ageSec) || ageSec > 300) return false;
  }
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${timestampHeader}${rawBody}`)
    .digest('base64');
  return safeTimingEqualHexOrUtf8(signatureHeader, expected);
}

export function verifyPhonePeWebhookSignature(base64Response: string, xVerifyHeader?: string): boolean {
  const saltKey = readEnvConfig('PHONEPE_SALT_KEY');
  const saltIndex = readEnvConfig('PHONEPE_SALT_INDEX') || '1';
  if (!saltKey || !xVerifyHeader || !base64Response) return false;
  const expected = `${crypto.createHash('sha256').update(`${base64Response}${saltKey}`).digest('hex')}###${saltIndex}`;
  return safeTimingEqualHexOrUtf8(xVerifyHeader, expected);
}

export async function issueGatewayRefund(params: {
  gateway: PaymentGatewayId | 'admin_grant';
  gatewayPaymentId: string;
  orderId: string;
  amountMinor: number;
}): Promise<{ refundedAtGateway: boolean; refundId: string; message: string }> {
  const { gateway, gatewayPaymentId, orderId, amountMinor } = params;
  if (gateway === 'admin_grant') {
    return {
      refundedAtGateway: true,
      refundId: `adm_rev_${Date.now()}`,
      message: 'Admin grant revoked.',
    };
  }
  if (gateway === 'razorpay') {
    const keyId = readEnvConfig('RAZORPAY_KEY_ID');
    const keySecret = readEnvConfig('RAZORPAY_KEY_SECRET');
    if (!keyId || !keySecret) throw new Error('Razorpay credentials missing');
    const authHeader = 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const res = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(gatewayPaymentId)}/refund`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: authHeader },
        body: JSON.stringify({ amount: amountMinor }),
      }
    );
    const data = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) throw new Error(data?.error?.description || `Razorpay refund HTTP ${res.status}`);
    return {
      refundedAtGateway: true,
      refundId: data.id || `rfnd_${Date.now()}`,
      message: 'Razorpay refund initiated',
    };
  }
  if (gateway === 'stripe') {
    const stripeSecret = readEnvConfig('STRIPE_SECRET_KEY');
    if (!stripeSecret) throw new Error('STRIPE_SECRET_KEY missing');
    const form = new URLSearchParams();
    form.set('payment_intent', gatewayPaymentId);
    const res = await fetch('https://api.stripe.com/v1/refunds', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${stripeSecret}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });
    const data = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) throw new Error(data?.error?.message || `Stripe refund HTTP ${res.status}`);
    return {
      refundedAtGateway: true,
      refundId: data.id || `re_${Date.now()}`,
      message: 'Stripe refund processed',
    };
  }
  if (gateway === 'cashfree') {
    const appId = readEnvConfig('CASHFREE_APP_ID');
    const secretKey = readEnvConfig('CASHFREE_SECRET_KEY');
    if (!appId || !secretKey) throw new Error('Cashfree credentials missing');
    const isProd = readEnvConfig('CASHFREE_ENV') === 'production';
    const baseUrl = isProd ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';
    const res = await fetch(`${baseUrl}/orders/${encodeURIComponent(orderId)}/refunds`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-client-id': appId,
        'x-client-secret': secretKey,
        'x-api-version': '2023-08-01',
      },
      body: JSON.stringify({
        refund_amount: Number((amountMinor / 100).toFixed(2)),
        refund_id: `rfnd_${Date.now()}`,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) throw new Error(data?.message || `Cashfree refund HTTP ${res.status}`);
    return {
      refundedAtGateway: true,
      refundId: data.refund_id || `cf_rfnd_${Date.now()}`,
      message: 'Cashfree refund initiated',
    };
  }
  throw new Error(`Refund automation unavailable for gateway ${gateway}; process directly in gateway console.`);
}
