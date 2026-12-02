import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Server } from 'node:http';
import {
  DEFAULT_PLAN_CATALOG,
  adminGrantOrRevokeSubscription,
  finalizeVerifiedPaymentAtomically,
  getOrInitUserBillingState,
  processRefundAtomically,
  savePaymentOrder,
} from './db-repository.ts';
import {
  getPaymentGatewaysStatus,
  readEnvConfig,
  verifyCashfreeWebhookSignature,
  verifyPaymentWithGatewayServer,
  verifyPhonePeWebhookSignature,
  verifyRazorpayWebhookSignature,
  verifyStripeWebhookSignature,
} from './payment-gateways.ts';
import { app } from './app.ts';
import { quotaManager } from '../utils/server-quota-manager.ts';

async function startTestServer(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral port for tests');
  }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

test('Part 1 & 4: readEnvConfig rejects empty and placeholder values cleanly', () => {
  const keys = ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'STRIPE_SECRET_KEY'] as const;
  const backup = Object.fromEntries(keys.map((k) => [k, process.env[k]]));

  try {
    process.env.RAZORPAY_KEY_ID = 'MY_RAZORPAY_KEY_PLACEHOLDER';
    process.env.RAZORPAY_KEY_SECRET = '  ';
    process.env.STRIPE_SECRET_KEY = 'YOUR_STRIPE_KEY';

    assert.equal(readEnvConfig('RAZORPAY_KEY_ID'), '');
    assert.equal(readEnvConfig('RAZORPAY_KEY_SECRET'), '');
    assert.equal(readEnvConfig('STRIPE_SECRET_KEY'), '');

    const statuses = getPaymentGatewaysStatus();
    for (const gw of statuses) {
      if (gw.id === 'razorpay' || gw.id === 'stripe') {
        assert.equal(gw.configured, false);
        assert.ok(gw.missingEnvVars.length >= 1);
      }
    }

    process.env.RAZORPAY_KEY_ID = 'rzp_test_valid12345';
    process.env.RAZORPAY_KEY_SECRET = 'rzp_secret_valid12345';
    const updatedStatuses = getPaymentGatewaysStatus();
    const rzp = updatedStatuses.find((g) => g.id === 'razorpay');
    assert.equal(rzp?.configured, true);
    assert.equal(rzp?.isLiveMode, false);
    assert.deepEqual(rzp?.missingEnvVars, []);
  } finally {
    for (const k of keys) {
      if (backup[k] === undefined) delete process.env[k];
      else process.env[k] = backup[k];
    }
  }
});

test('Part 1 & 4: Webhook cryptographic signature verification accepts valid HMACs and rejects tampered/stale payloads', () => {
  const backup = {
    RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET,
    STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
    CASHFREE_WEBHOOK_SECRET: process.env.CASHFREE_WEBHOOK_SECRET,
    PHONEPE_SALT_KEY: process.env.PHONEPE_SALT_KEY,
    PHONEPE_SALT_INDEX: process.env.PHONEPE_SALT_INDEX,
  };

  try {
    process.env.RAZORPAY_WEBHOOK_SECRET = 'rzp_wh_sec_test';
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_secret';
    process.env.CASHFREE_WEBHOOK_SECRET = 'cf_wh_sec_test';
    process.env.PHONEPE_SALT_KEY = 'pp_salt_test';
    process.env.PHONEPE_SALT_INDEX = '1';

    const body = JSON.stringify({ event: 'payment.captured', orderId: 'ord_test_1' });

    // Razorpay HMAC
    const rzpSig = crypto.createHmac('sha256', 'rzp_wh_sec_test').update(body).digest('hex');
    assert.equal(verifyRazorpayWebhookSignature(body, rzpSig), true);
    assert.equal(verifyRazorpayWebhookSignature(`${body}tamper`, rzpSig), false);
    assert.equal(verifyRazorpayWebhookSignature(body, 'deadbeef'), false);

    // Stripe HMAC + replay timestamp check
    const nowSec = Math.floor(Date.now() / 1000);
    const stripeSig = crypto
      .createHmac('sha256', 'whsec_test_secret')
      .update(`${nowSec}.${body}`)
      .digest('hex');
    assert.equal(verifyStripeWebhookSignature(body, `t=${nowSec},v1=${stripeSig}`), true);
    const staleSec = nowSec - 600;
    const staleStripeSig = crypto
      .createHmac('sha256', 'whsec_test_secret')
      .update(`${staleSec}.${body}`)
      .digest('hex');
    assert.equal(verifyStripeWebhookSignature(body, `t=${staleSec},v1=${staleStripeSig}`), false);

    // Cashfree HMAC + replay window check
    const nowMsStr = String(Date.now());
    const cfSig = crypto
      .createHmac('sha256', 'cf_wh_sec_test')
      .update(`${nowMsStr}${body}`)
      .digest('base64');
    assert.equal(verifyCashfreeWebhookSignature(body, cfSig, nowMsStr), true);
    const staleMsStr = String(Date.now() - 600_000);
    const staleCfSig = crypto
      .createHmac('sha256', 'cf_wh_sec_test')
      .update(`${staleMsStr}${body}`)
      .digest('base64');
    assert.equal(verifyCashfreeWebhookSignature(body, staleCfSig, staleMsStr), false);

    // PhonePe SHA256 ### saltIndex
    const b64 = Buffer.from(body).toString('base64');
    const ppSig = `${crypto.createHash('sha256').update(`${b64}pp_salt_test`).digest('hex')}###1`;
    assert.equal(verifyPhonePeWebhookSignature(b64, ppSig), true);
    assert.equal(verifyPhonePeWebhookSignature(b64, `${ppSig.slice(0, -1)}2`), false);
  } finally {
    for (const [k, v] of Object.entries(backup)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('Part 1 & 4: Server-to-server payment verifier checks signature, amount, and currency strictly', async () => {
  const prevFetch = globalThis.fetch;
  const backup = {
    RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID,
    RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET,
    CASHFREE_APP_ID: process.env.CASHFREE_APP_ID,
    CASHFREE_SECRET_KEY: process.env.CASHFREE_SECRET_KEY,
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
  };

  try {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_123';
    process.env.RAZORPAY_KEY_SECRET = 'rzp_sec_123';
    process.env.CASHFREE_APP_ID = 'cf_app_123';
    process.env.CASHFREE_SECRET_KEY = 'cf_sec_123';
    process.env.STRIPE_SECRET_KEY = 'sk_test_123';

    // 1. Razorpay signature mismatch is rejected immediately without accepting fake payment
    const badRzp = await verifyPaymentWithGatewayServer({
      gateway: 'razorpay',
      orderId: 'order_rzp_1',
      expectedAmountMinor: 99900,
      expectedCurrency: 'INR',
      razorpayPaymentId: 'pay_123',
      razorpaySignature: '0000000000000000000000000000000000000000000000000000000000000000',
    });
    assert.equal(badRzp.verified, false);
    assert.match(badRzp.reason || '', /signature mismatch/i);

    // 2. Valid Razorpay signature + matching server status succeeds
    const validRzpSig = crypto
      .createHmac('sha256', 'rzp_sec_123')
      .update('order_rzp_1|pay_123')
      .digest('hex');

    globalThis.fetch = (async (url: string | URL) => {
      const u = String(url);
      if (u.includes('api.razorpay.com')) {
        return new Response(
          JSON.stringify({
            id: 'pay_123',
            order_id: 'order_rzp_1',
            status: 'captured',
            amount: 99900,
            currency: 'INR',
            method: 'upi',
          }),
          { status: 200 }
        );
      }
      if (u.includes('cashfree.com')) {
        return new Response(
          JSON.stringify([
            {
              cf_payment_id: '987654',
              payment_status: 'SUCCESS',
              payment_amount: 999,
              payment_currency: 'USD', // currency mismatch!
              payment_group: 'upi',
            },
          ]),
          { status: 200 }
        );
      }
      if (u.includes('api.stripe.com')) {
        return new Response(
          JSON.stringify({
            id: 'cs_test_1',
            payment_intent: 'pi_test_1',
            payment_status: 'paid',
            amount_total: 1900,
            currency: 'inr', // currency mismatch when expecting USD!
            metadata: { orderId: 'ord_stripe_1' },
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const okRzp = await verifyPaymentWithGatewayServer({
      gateway: 'razorpay',
      orderId: 'order_rzp_1',
      expectedAmountMinor: 99900,
      expectedCurrency: 'INR',
      razorpayPaymentId: 'pay_123',
      razorpaySignature: validRzpSig,
    });
    assert.equal(okRzp.verified, true);
    assert.equal(okRzp.amountMinor, 99900);

    // 3. Cashfree currency mismatch rejected
    const badCfCurrency = await verifyPaymentWithGatewayServer({
      gateway: 'cashfree',
      orderId: 'ord_cf_1',
      expectedAmountMinor: 99900,
      expectedCurrency: 'INR',
    });
    assert.equal(badCfCurrency.verified, false);
    assert.match(badCfCurrency.reason || '', /currency/i);

    // 4. Stripe currency mismatch rejected
    const badStripeCurrency = await verifyPaymentWithGatewayServer({
      gateway: 'stripe',
      orderId: 'ord_stripe_1',
      expectedAmountMinor: 1900,
      expectedCurrency: 'USD',
      stripeSessionId: 'cs_test_1',
    });
    assert.equal(badStripeCurrency.verified, false);
    assert.match(badStripeCurrency.reason || '', /currency/i);
  } finally {
    globalThis.fetch = prevFetch;
    for (const [k, v] of Object.entries(backup)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('Part 4: Order replay, cross-user hijacking, refund reactivation, and yearly credit math are prevented', async () => {
  const uid = `test_user_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const orderId = `ord_replay_${Date.now()}`;

  await savePaymentOrder({
    orderId,
    userId: uid,
    userEmail: 'tester@example.com',
    gateway: 'razorpay',
    planId: 'pro',
    interval: 'yearly',
    amountMinor: 999000,
    currency: 'INR',
    status: 'created',
    idempotencyKey: `idem_${orderId}`,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });

  // Ownership mismatch rejected
  await assert.rejects(
    () =>
      finalizeVerifiedPaymentAtomically({
        orderId,
        userId: 'attacker_uid',
        gateway: 'razorpay',
        gatewayPaymentId: 'pay_hijack',
        planId: 'pro',
        interval: 'yearly',
        amountMinor: 999000,
        currency: 'INR',
        method: 'UPI',
      }),
    /ownership mismatch/i
  );

  // First finalization grants 6,000 * 12 = 72,000 credits
  const first = await finalizeVerifiedPaymentAtomically({
    orderId,
    userId: uid,
    userEmail: 'tester@example.com',
    gateway: 'razorpay',
    gatewayPaymentId: 'pay_legit_1',
    planId: 'pro',
    interval: 'yearly',
    amountMinor: 999000,
    currency: 'INR',
    method: 'UPI',
  });
  assert.equal(first.alreadyProcessed, false);
  assert.equal(first.subscription.plan, 'pro');
  assert.equal(first.subscription.interval, 'yearly');
  assert.equal(first.credits.balance, 72000);
  assert.equal(first.credits.monthlyAllowance, 6000);

  // Second replay with a DIFFERENT gatewayPaymentId on the SAME orderId must NOT double-credit
  const replay = await finalizeVerifiedPaymentAtomically({
    orderId,
    userId: uid,
    userEmail: 'tester@example.com',
    gateway: 'razorpay',
    gatewayPaymentId: 'pay_legit_duplicate_attempt',
    planId: 'pro',
    interval: 'yearly',
    amountMinor: 999000,
    currency: 'INR',
    method: 'UPI',
  });
  assert.equal(replay.alreadyProcessed, true);
  assert.equal(replay.credits.balance, 72000);

  // Refund downgrades user cleanly and marks order refunded
  const refunded = await processRefundAtomically({ orderId });
  assert.equal(refunded.ok, true);
  assert.equal(refunded.transaction?.status, 'refunded');

  const postRefundState = await getOrInitUserBillingState(uid);
  assert.equal(postRefundState.subscription.plan, 'free');
  assert.equal(postRefundState.credits.balance, DEFAULT_PLAN_CATALOG.free.monthlyCredits);

  // Reactivating a refunded order must throw
  await assert.rejects(
    () =>
      finalizeVerifiedPaymentAtomically({
        orderId,
        userId: uid,
        gateway: 'razorpay',
        gatewayPaymentId: 'pay_after_refund',
        planId: 'pro',
        interval: 'yearly',
        amountMinor: 999000,
        currency: 'INR',
        method: 'UPI',
      }),
    /refunded/i
  );

  // Admin grant for yearly Pro sets 72,000 balance with 6,000 monthlyAllowance
  const granted = await adminGrantOrRevokeSubscription({
    targetUserId: uid,
    plan: 'pro',
    interval: 'yearly',
    action: 'grant',
  });
  assert.equal(granted.plan, 'pro');
  const postAdmin = await getOrInitUserBillingState(uid);
  assert.equal(postAdmin.credits.balance, 72000);
  assert.equal(postAdmin.credits.monthlyAllowance, 6000);
});

test('Part 6 & Part 2 & 3: Live HTTP TTS routes are permanently free (never 402) and isolate chat during TTS 429', async () => {
  // Confirm Pro pricing & free Voice Mode catalog copy
  assert.equal(DEFAULT_PLAN_CATALOG.pro.monthlyPriceINR, 999);
  assert.equal(DEFAULT_PLAN_CATALOG.pro.yearlyPriceINR, 9990);
  assert.equal(DEFAULT_PLAN_CATALOG.pro.monthlyCredits, 6000);
  assert.match(DEFAULT_PLAN_CATALOG.free.features[0], /100% Free/i);

  const prevGeminiKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key-present';
  // Mark Gemini TTS daily quota exhausted to verify HTTP handling without 402 paywall
  quotaManager.markModelExhausted('gemini-3.8-flash-lite-tts', true);
  quotaManager.markModelExhausted('gemini-3.8-flash-tts', true);

  const srv = await startTestServer();
  try {
    // 1. /api/tts must NOT return 402 INSUFFICIENT_CREDITS (returns structured 429 during quota cooldown)
    const ttsRes = await fetch(`${srv.baseUrl}/api/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: 'Namaste! Voice mode free check.',
        gender: 'male',
        voiceId: 'gemini:Fenrir',
        lang: 'hi-IN',
      }),
    });
    assert.notEqual(ttsRes.status, 402);
    assert.equal(ttsRes.status, 429);
    const ttsData = (await ttsRes.json()) as any;
    assert.equal(ttsData.code, 'TTS_QUOTA_EXHAUSTED');
    assert.equal(ttsData.allProvidersUnavailable, true);
    assert.ok(ttsData.resetEstimate);

    // 2. /api/tts/stream must NOT return 402 INSUFFICIENT_CREDITS (streams error SSE cleanly)
    const streamRes = await fetch(`${srv.baseUrl}/api/tts/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: 'Namaste! Kavya female voice check.',
        gender: 'female',
        voiceId: 'gemini:Kore',
        lang: 'en-IN',
      }),
    });
    assert.notEqual(streamRes.status, 402);
    assert.equal(streamRes.status, 200);
    const sseText = await streamRes.text();
    assert.match(sseText, /"type":"error"/);
    assert.doesNotMatch(sseText, /INSUFFICIENT_CREDITS/);

    // 3. /api/subscription/status returns synchronized plan catalog & honest gateway status
    const subRes = await fetch(`${srv.baseUrl}/api/subscription/status`);
    assert.equal(subRes.status, 200);
    const subData = (await subRes.json()) as any;
    assert.equal(subData.plans.pro.monthlyPriceINR, 999);
    assert.equal(subData.plans.pro.yearlyPriceINR, 9990);
    assert.equal(subData.plans.pro.monthlyCredits, 6000);
    assert.equal(Array.isArray(subData.gateways), true);
  } finally {
    if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGeminiKey;
    await srv.close();
  }
});
