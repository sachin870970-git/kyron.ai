import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Server } from 'node:http';
import { app } from './app.ts';
import { FIREBASE_PROJECT_ID } from '../lib/firebase-admin.ts';
import {
  deductCreditsAtomically,
  getAdminPaymentAudit,
  getOrInitUserBillingState,
  incrementDailyChatUsage,
} from './db-repository.ts';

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

function encodeBase64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function signFirebaseTestJwt(params: {
  privateKeyPem: string;
  kid: string;
  sub: string;
  email: string;
  emailVerified: boolean;
  name?: string;
}): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const headerB64 = encodeBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: params.kid }));
  const payloadB64 = encodeBase64Url(
    JSON.stringify({
      iss: `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`,
      aud: FIREBASE_PROJECT_ID,
      sub: params.sub,
      user_id: params.sub,
      email: params.email,
      email_verified: params.emailVerified,
      name: params.name || 'Test User',
      iat: nowSec - 10,
      exp: nowSec + 3600,
    })
  );
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${headerB64}.${payloadB64}`);
  signer.end();
  const sigB64 = encodeBase64Url(signer.sign(params.privateKeyPem));
  return `${headerB64}.${payloadB64}.${sigB64}`;
}

function withEnvBackup(
  overrides: Record<string, string | undefined>,
  fn: () => Promise<void> | void
): Promise<void> {
  const backup: Record<string, string | undefined> = {};
  for (const k of Object.keys(overrides)) {
    backup[k] = process.env[k];
    if (overrides[k] === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = overrides[k];
    }
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const k of Object.keys(overrides)) {
        if (backup[k] === undefined) delete process.env[k];
        else process.env[k] = backup[k];
      }
    });
}

test('Verified Admin Individual Click-to-Unlock across billing, chat, image & payment routes (starts locked, no fake payments)', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const testKid = 'kyron-test-kid-1';
  const ownerUid = `owner_uid_${Date.now()}`;
  const ordinaryUid = `ordinary_uid_${Date.now()}`;
  const unverifiedOwnerUid = `unverified_owner_${Date.now()}`;

  const ownerJwt = signFirebaseTestJwt({
    privateKeyPem: privateKey,
    kid: testKid,
    sub: ownerUid,
    email: '  KumarSachin870970@Gmail.COM  ',
    emailVerified: true,
    name: 'Sachin Kumar',
  });
  const unverifiedOwnerJwt = signFirebaseTestJwt({
    privateKeyPem: privateKey,
    kid: testKid,
    sub: unverifiedOwnerUid,
    email: 'kumarsachin870970@gmail.com',
    emailVerified: false,
    name: 'Unverified Owner',
  });
  const ordinaryJwt = signFirebaseTestJwt({
    privateKeyPem: privateKey,
    kid: testKid,
    sub: ordinaryUid,
    email: 'ordinary.user@gmail.com',
    emailVerified: true,
    name: 'Ordinary User',
  });

  await getOrInitUserBillingState(ownerUid, 'kumarsachin870970@gmail.com', false);
  const drained = await deductCreditsAtomically({
    userId: ownerUid,
    cost: 100,
    feature: 'chat',
    units: 1,
    isAdminUser: false,
  });
  assert.equal(drained.ok, true);
  assert.equal(drained.balance, 0);

  const prevFetch = globalThis.fetch;
  const { baseUrl, close } = await startTestServer();

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ [testKid]: publicKey }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'cache-control': 'public, max-age=3600',
        },
      });
    }
    if (url.startsWith(baseUrl)) {
      return prevFetch(input, init);
    }
    if (url.includes('image.pollinations.ai')) {
      const pngBytes = Buffer.concat([
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
          'base64'
        ),
        Buffer.alloc(320, 0),
      ]);
      return new Response(pngBytes, {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      });
    }
    return prevFetch(input, init);
  }) as typeof fetch;

  await withEnvBackup(
    {
      GEMINI_API_KEY: 'test-gemini-key',
      GROQ_API_KEY: undefined,
      OPENAI_API_KEY: undefined,
      RAZORPAY_KEY_ID: undefined,
      RAZORPAY_KEY_SECRET: undefined,
    },
    async () => {
      try {
        // 1) Verified Admin starts with ALL paid plans & ALL premium features LOCKED
        const ownerSubRes = await prevFetch(`${baseUrl}/api/subscription/status`, {
          headers: { Authorization: `Bearer ${ownerJwt}` },
        });
        assert.equal(ownerSubRes.status, 200);
        const ownerSub = (await ownerSubRes.json()) as any;
        assert.equal(ownerSub.authenticated, true);
        assert.equal(ownerSub.isAdmin, true);
        assert.equal(ownerSub.isOwnerUnlimited, false);
        assert.equal(ownerSub.subscription.plan, 'free');
        assert.deepEqual(ownerSub.unlockedPlans, []);
        assert.deepEqual(ownerSub.unlockedFeatures, []);
        assert.equal(ownerSub.entitlements.allPlansUnlocked, false);
        assert.equal(ownerSub.entitlements.bypassPayment, true);
        assert.equal(ownerSub.entitlements.unlimitedVoice, true);
        assert.equal(ownerSub.entitlements.allow4k, false);

        // 2) Before unlock, /api/generate-image returns 403 FEATURE_LOCKED (feature:image_studio)
        delete process.env.GEMINI_API_KEY;
        const lockedImgRes = await prevFetch(`${baseUrl}/api/generate-image`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerJwt}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ prompt: 'glowing crystal lotus', quality: '1K' }),
        });
        assert.equal(lockedImgRes.status, 403);
        const lockedImgJson = (await lockedImgRes.json()) as any;
        assert.equal(lockedImgJson.code, 'FEATURE_LOCKED');
        assert.equal(lockedImgJson.lockedKey, 'feature:image_studio');

        // 3) Admin clicks unlock on feature:image_studio -> unlocks ONLY feature:image_studio
        const unlockStudioRes = await prevFetch(`${baseUrl}/api/admin/unlock-feature`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerJwt}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ key: 'feature:image_studio' }),
        });
        assert.equal(unlockStudioRes.status, 200);
        const unlockStudioJson = (await unlockStudioRes.json()) as any;
        assert.deepEqual(unlockStudioJson.unlockedFeatures, ['feature:image_studio']);
        assert.deepEqual(unlockStudioJson.unlockedPlans, []);

        // 1K generation now succeeds, while 4K still returns 403 feature:image_4k
        const img1kRes = await prevFetch(`${baseUrl}/api/generate-image`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerJwt}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ prompt: 'minimalist glowing crystal lotus', aspectRatio: '1:1', quality: '1K' }),
        });
        assert.equal(img1kRes.status, 200);
        const img1kJson = (await img1kRes.json()) as any;
        assert.match(img1kJson.imageUrl || '', /^data:image\/(png|jpeg|webp);base64,/);

        const img4kLockedRes = await prevFetch(`${baseUrl}/api/generate-image`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerJwt}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ prompt: 'minimalist glowing crystal lotus', aspectRatio: '1:1', quality: '4K' }),
        });
        assert.equal(img4kLockedRes.status, 403);
        const img4kLockedJson = (await img4kLockedRes.json()) as any;
        assert.equal(img4kLockedJson.code, 'FEATURE_LOCKED');
        assert.equal(img4kLockedJson.lockedKey, 'feature:image_4k');

        // Unlocking feature:image_4k unlocks 4K generation
        const unlock4kRes = await prevFetch(`${baseUrl}/api/admin/unlock-feature`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerJwt}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ key: 'feature:image_4k' }),
        });
        assert.equal(unlock4kRes.status, 200);

        const img4kRes = await prevFetch(`${baseUrl}/api/generate-image`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerJwt}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ prompt: 'minimalist glowing crystal lotus', aspectRatio: '1:1', quality: '4K' }),
        });
        assert.equal(img4kRes.status, 200);

        // 4) Unlocking plan:pro unlocks ONLY plan:pro (not basic, premium, enterprise, or other features)
        const unlockProRes = await prevFetch(`${baseUrl}/api/admin/unlock-feature`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerJwt}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ key: 'plan:pro' }),
        });
        assert.equal(unlockProRes.status, 200);
        const unlockProJson = (await unlockProRes.json()) as any;
        assert.deepEqual(unlockProJson.unlockedPlans, ['pro']);
        assert.equal(unlockProJson.subscription.plan, 'pro');
        assert.equal(unlockProJson.entitlements.allPlansUnlocked, false);

        // Admin credits bypass & ZERO fake payment orders/transactions
        const ownerPostDeduct = await deductCreditsAtomically({
          userId: ownerUid,
          cost: 5000,
          feature: 'image',
          units: 1,
          isAdminUser: true,
        });
        assert.equal(ownerPostDeduct.ok, true);

        const ownerOrderRes = await prevFetch(`${baseUrl}/api/payment/create-order`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerJwt}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ plan: 'pro', interval: 'monthly', gateway: 'razorpay' }),
        });
        assert.equal(ownerOrderRes.status, 400);
        const ownerOrderJson = (await ownerOrderRes.json()) as any;
        assert.equal(ownerOrderJson.code, 'ADMIN_USE_UNLOCK');
        assert.equal(ownerOrderJson.bypassPayment, true);

        const ownerCancelRes = await prevFetch(`${baseUrl}/api/payment/cancel`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerJwt}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({}),
        });
        assert.equal(ownerCancelRes.status, 400);
        const ownerCancelJson = (await ownerCancelRes.json()) as any;
        assert.equal(ownerCancelJson.code, 'ADMIN_USE_UNLOCK');

        const ownerTxRes = await prevFetch(`${baseUrl}/api/transactions`, {
          headers: { Authorization: `Bearer ${ownerJwt}` },
        });
        assert.equal(ownerTxRes.status, 200);
        const ownerTxJson = (await ownerTxRes.json()) as any;
        assert.deepEqual(ownerTxJson.transactions, []);

        const audit = await getAdminPaymentAudit();
        assert.equal(audit.orders.some((o) => o.userId === ownerUid), false);
        assert.equal(audit.transactions.some((t) => t.userId === ownerUid), false);

        // Reset unlocks restores clean all-locked state
        const resetRes = await prevFetch(`${baseUrl}/api/admin/reset-unlocks`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${ownerJwt}` },
        });
        assert.equal(resetRes.status, 200);
        const resetJson = (await resetRes.json()) as any;
        assert.deepEqual(resetJson.unlockedPlans, []);
        assert.deepEqual(resetJson.unlockedFeatures, []);

        // 5) Ordinary & unverified users get 403 on admin endpoints and unlock routes
        const adminOverviewRes = await prevFetch(`${baseUrl}/api/admin/overview`, {
          headers: { Authorization: `Bearer ${ownerJwt}` },
        });
        assert.equal(adminOverviewRes.status, 200);

        for (const nonAdminJwt of [ordinaryJwt, unverifiedOwnerJwt]) {
          const ov = await prevFetch(`${baseUrl}/api/admin/overview`, {
            headers: { Authorization: `Bearer ${nonAdminJwt}` },
          });
          assert.equal(ov.status, 403);

          const ul = await prevFetch(`${baseUrl}/api/admin/unlock-feature`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${nonAdminJwt}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ key: 'plan:enterprise' }),
          });
          assert.equal(ul.status, 403);
        }

        // Ordinary user stays strictly on Free tier with payment gateway restrictions
        for (const jwt of [ordinaryJwt, unverifiedOwnerJwt]) {
          const subRes = await prevFetch(`${baseUrl}/api/subscription/status`, {
            headers: { Authorization: `Bearer ${jwt}` },
          });
          assert.equal(subRes.status, 200);
          const sub = (await subRes.json()) as any;
          assert.equal(sub.isAdmin, false);
          assert.equal(sub.isOwnerUnlimited, false);
          assert.equal(sub.subscription.plan, 'free');
          assert.equal(sub.credits.balance, 100);
          assert.equal(sub.dailyUsage.limit, 50);
          assert.equal(sub.entitlements.allPlansUnlocked, false);
          assert.equal(sub.entitlements.bypassPayment, false);
        }

        const ordOrderRes = await prevFetch(`${baseUrl}/api/payment/create-order`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ordinaryJwt}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ plan: 'pro', interval: 'monthly', gateway: 'razorpay' }),
        });
        assert.equal(ordOrderRes.status, 503);
        const ordOrderJson = (await ordOrderRes.json()) as any;
        assert.equal(ordOrderJson.code, 'GATEWAY_NOT_CONFIGURED');

        // 6) Server-side daily chat quota enforcement: Free user blocked at 50/50 while admin stays unrestricted
        process.env.GEMINI_API_KEY = 'test-gemini-key';
        for (let i = 0; i < 50; i++) {
          await incrementDailyChatUsage(ordinaryUid, 'free', false);
        }
        const blockedChatRes = await prevFetch(`${baseUrl}/api/chat`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ordinaryJwt}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ messages: [{ role: 'user', content: 'Hello' }] }),
        });
        assert.equal(blockedChatRes.status, 429);
        const blockedChatJson = (await blockedChatRes.json()) as any;
        assert.equal(blockedChatJson.code, 'DAILY_LIMIT_EXCEEDED');
        assert.equal(blockedChatJson.dailyUsage.used, 50);

        for (let i = 0; i < 55; i++) {
          await incrementDailyChatUsage(ownerUid, 'free', true);
        }
        process.env.GEMINI_API_KEY = 'test-gemini-key';
        const ownerChatRes = await prevFetch(`${baseUrl}/api/chat`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerJwt}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ messages: [{ role: 'user', content: '2+2' }], mode: 'immediate' }),
        });
        assert.equal(ownerChatRes.status, 200);
        const ownerChatSse = await ownerChatRes.text();
        assert.match(ownerChatSse, /"isUnlimited":true/);
        assert.match(ownerChatSse, /"limit":-1/);
      } finally {
        globalThis.fetch = prevFetch;
        await close();
      }
    }
  );
});

test('Unicode Hindi Devanagari + English PDF engine produces valid PDF bytes, enforces owner isolation, and quota config rejects unauthenticated calls', async () => {
  const { baseUrl, close } = await startTestServer();
  try {
    // 1) Unauthenticated /api/quota/config -> 401
    const unauthQuota = await fetch(`${baseUrl}/api/quota/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dailyLimit: 99999 }),
    });
    assert.equal(unauthQuota.status, 401);

    // 2) Unauthenticated /api/pdf/generate -> 401
    const unauthPdf = await fetch(`${baseUrl}/api/pdf/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Test', content: 'Hello' }),
    });
    assert.equal(unauthPdf.status, 401);

    // 3) Generate real Unicode PDF containing Hindi Devanagari + English + table + code block
    const sessionA = 'session_owner_a_123456';
    const sessionB = 'session_other_b_654321';
    const createRes = await fetch(`${baseUrl}/api/pdf/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Kyron-Session-Id': sessionA,
      },
      body: JSON.stringify({
        title: 'KYRON Report — नमस्ते भारत',
        subtitle: 'Hindi & English Unicode PDF',
        content: [
          '# नमस्ते भारत (Namaste India)',
          '',
          'यह **Unicode Devanagari** और English का वास्तविक PDF दस्तावेज़ है।',
          '',
          '| भाषा / Language | स्थिति / Status |',
          '|---|---|',
          '| हिंदी (Hindi) | सक्रिय / Active |',
          '| English | Ready |',
          '',
          '```ts',
          'export const greeting = "नमस्ते";',
          '```',
        ].join('\n'),
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as any;
    assert.equal(created.success, true);
    assert.ok(created.pdf.downloadUrl.startsWith('/api/pdf/'));
    assert.ok(created.pdf.sizeBytes > 4000, 'PDF with embedded Unicode fonts should be > 4KB');

    // 4) Owner downloads valid %PDF-1. binary
    const ownerDownload = await fetch(`${baseUrl}${created.pdf.downloadUrl}`, {
      headers: { 'X-Kyron-Session-Id': sessionA },
    });
    assert.equal(ownerDownload.status, 200);
    assert.match(ownerDownload.headers.get('content-type') || '', /application\/pdf/i);
    const pdfBuf = Buffer.from(await ownerDownload.arrayBuffer());
    assert.equal(pdfBuf.subarray(0, 7).toString('ascii'), '%PDF-1.');

    // 5) Cross-user download is strictly rejected with 403 PDF_FORBIDDEN
    const crossUserDownload = await fetch(`${baseUrl}${created.pdf.downloadUrl}`, {
      headers: { 'X-Kyron-Session-Id': sessionB },
    });
    assert.equal(crossUserDownload.status, 403);
    const crossJson = (await crossUserDownload.json()) as any;
    assert.equal(crossJson.code, 'PDF_FORBIDDEN');

    // 6) Unauthenticated download is strictly rejected with 401 AUTH_REQUIRED
    const unauthDownload = await fetch(`${baseUrl}${created.pdf.downloadUrl}`);
    assert.equal(unauthDownload.status, 401);
  } finally {
    await close();
  }
});

test('Payment gateway status handling accurately reflects unconfigured, test mode, and live mode without leaking secrets', async () => {
  const { baseUrl, close } = await startTestServer();
  try {
    await withEnvBackup(
      {
        RAZORPAY_KEY_ID: undefined,
        RAZORPAY_KEY_SECRET: undefined,
        CASHFREE_APP_ID: undefined,
        CASHFREE_SECRET_KEY: undefined,
        PHONEPE_MERCHANT_ID: undefined,
        PHONEPE_SALT_KEY: undefined,
        STRIPE_SECRET_KEY: undefined,
      },
      async () => {
        const res = await fetch(`${baseUrl}/api/payment/gateways`);
        assert.equal(res.status, 200);
        const body = (await res.json()) as any;
        assert.equal(body.gateways.length, 4);
        for (const gw of body.gateways) {
          assert.equal(gw.configured, false);
          assert.ok(Array.isArray(gw.missingEnvVars) && gw.missingEnvVars.length > 0);
        }
      }
    );

    await withEnvBackup(
      {
        RAZORPAY_KEY_ID: 'rzp_test_kyron_12345',
        RAZORPAY_KEY_SECRET: 'rzp_super_secret_do_not_leak',
        CASHFREE_APP_ID: 'cf_test_app_id',
        CASHFREE_SECRET_KEY: 'cf_super_secret_do_not_leak',
        CASHFREE_ENV: 'sandbox',
        PHONEPE_MERCHANT_ID: 'M_TEST_MERCHANT',
        PHONEPE_SALT_KEY: 'pp_super_secret_do_not_leak',
        PHONEPE_ENV: 'sandbox',
        STRIPE_SECRET_KEY: 'sk_test_super_secret_do_not_leak',
      },
      async () => {
        const [gwRes, cfgRes, subRes] = await Promise.all([
          fetch(`${baseUrl}/api/payment/gateways`),
          fetch(`${baseUrl}/api/payment/config`),
          fetch(`${baseUrl}/api/subscription/status`),
        ]);
        assert.equal(gwRes.status, 200);
        assert.equal(cfgRes.status, 200);
        assert.equal(subRes.status, 200);

        const gwText = await gwRes.text();
        const cfgText = await cfgRes.text();
        const subText = await subRes.text();

        for (const secret of [
          'rzp_super_secret_do_not_leak',
          'cf_super_secret_do_not_leak',
          'pp_super_secret_do_not_leak',
          'sk_test_super_secret_do_not_leak',
        ]) {
          assert.equal(gwText.includes(secret), false);
          assert.equal(cfgText.includes(secret), false);
          assert.equal(subText.includes(secret), false);
        }

        const gwBody = JSON.parse(gwText);
        for (const gw of gwBody.gateways) {
          assert.equal(gw.configured, true, `${gw.id} should be configured`);
          assert.deepEqual(gw.missingEnvVars, []);
          assert.equal(gw.isLiveMode, false, `${gw.id} test/sandbox creds must report isLiveMode=false`);
        }

        const cfgBody = JSON.parse(cfgText);
        assert.equal(cfgBody.isLiveMode, false);
      }
    );

    await withEnvBackup(
      {
        RAZORPAY_KEY_ID: 'rzp_live_kyron_999',
        RAZORPAY_KEY_SECRET: 'rzp_live_secret',
        STRIPE_SECRET_KEY: 'sk_live_kyron_999',
        CASHFREE_ENV: 'production',
        CASHFREE_APP_ID: 'cf_live_app',
        CASHFREE_SECRET_KEY: 'cf_live_secret',
        PHONEPE_ENV: 'production',
        PHONEPE_MERCHANT_ID: 'M_LIVE',
        PHONEPE_SALT_KEY: 'pp_live_secret',
      },
      async () => {
        const res = await fetch(`${baseUrl}/api/payment/gateways`);
        assert.equal(res.status, 200);
        const body = (await res.json()) as any;
        for (const gw of body.gateways) {
          assert.equal(gw.configured, true);
          assert.equal(gw.isLiveMode, true, `${gw.id} live creds must report isLiveMode=true`);
        }
      }
    );
  } finally {
    await close();
  }
});
