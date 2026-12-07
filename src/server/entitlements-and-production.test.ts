import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Server } from 'node:http';
import { app } from './app.ts';
import { FIREBASE_PROJECT_ID } from '../lib/firebase-admin.ts';
import {
  deductCreditsAtomically,
  getAdminPaymentAudit,
  getOrInitUserBillingState,
  incrementDailyChatUsage,
} from './db-repository.ts';
import {
  createStoredPdfDocument,
  isExplicitPdfGenerationRequest,
  isVaguePdfGenerationRequest,
} from './pdf-generator.ts';
import { isPlanUnlockedForCaller } from '../utils/feature-locks.ts';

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

const TEST_RSA_KEYPAIR = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const TEST_KID = 'kyron-test-kid-1';

test('Verified Admin starts locked on Free tier, activates ONE plan after confirmation, and enforces zero fake payments + least-privilege telemetry', async () => {
  const { publicKey, privateKey } = TEST_RSA_KEYPAIR;
  const testKid = TEST_KID;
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

  await getOrInitUserBillingState(ownerUid, 'kumarsachin870970@gmail.com', true);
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
        // 1) Verified Admin starts LOCKED on Free tier (no silent auto-unlock or unlimited bypass)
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
        assert.equal(ownerSub.credits.isUnlimited, false);
        assert.equal(ownerSub.entitlements.allPlansUnlocked, false);
        assert.equal(ownerSub.entitlements.bypassPayment, false);
        assert.equal(ownerSub.entitlements.allow4k, false);
        assert.equal(ownerSub.entitlements.allow8k, false);

        // Image studio / 4K must stay locked (403) before Admin activates a plan
        delete process.env.GEMINI_API_KEY;
        const lockedImgRes = await prevFetch(`${baseUrl}/api/generate-image`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerJwt}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ prompt: 'minimalist glowing crystal lotus', aspectRatio: '1:1', quality: '4K' }),
        });
        assert.equal(lockedImgRes.status, 403);
        const lockedImgJson = (await lockedImgRes.json()) as any;
        assert.equal(lockedImgJson.code, 'FEATURE_LOCKED');

        // 1b) Admin activation without confirm: true must fail with 400 CONFIRMATION_REQUIRED
        const unconfirmedActivate = await prevFetch(`${baseUrl}/api/admin/activate-plan`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerJwt}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ plan: 'pro', interval: 'monthly' }),
        });
        assert.equal(unconfirmedActivate.status, 400);
        const unconfirmedJson = (await unconfirmedActivate.json()) as any;
        assert.equal(unconfirmedJson.code, 'CONFIRMATION_REQUIRED');

        // 1c) Activating 'pro' with confirm: true unlocks ONLY 'pro' while keeping 'ultra' & 'enterprise' locked
        const proActivate = await prevFetch(`${baseUrl}/api/admin/activate-plan`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerJwt}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ plan: 'pro', interval: 'monthly', confirm: true }),
        });
        assert.equal(proActivate.status, 200);
        const proJson = (await proActivate.json()) as any;
        assert.equal(proJson.activePlan, 'pro');
        assert.deepEqual(proJson.unlockedPlans, ['pro']);
        assert.equal(
          isPlanUnlockedForCaller({
            planId: 'pro',
            isAdmin: true,
            currentPlan: proJson.activePlan,
            unlockedPlans: proJson.unlockedPlans,
          }),
          true
        );
        assert.equal(
          isPlanUnlockedForCaller({
            planId: 'enterprise',
            isAdmin: true,
            currentPlan: proJson.activePlan,
            unlockedPlans: proJson.unlockedPlans,
          }),
          false
        );

        // 1d) Switching to 'enterprise' with confirm: true unlocks enterprise entitlements & replaces prior tier
        const entActivate = await prevFetch(`${baseUrl}/api/admin/activate-plan`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerJwt}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ plan: 'enterprise', interval: 'monthly', confirm: true }),
        });
        assert.equal(entActivate.status, 200);
        const entJson = (await entActivate.json()) as any;
        assert.equal(entJson.activePlan, 'enterprise');
        assert.deepEqual(entJson.unlockedPlans, ['enterprise']);
        assert.equal(entJson.entitlements.allow4k, true);
        assert.equal(entJson.entitlements.allow8k, true);
        assert.equal(entJson.entitlements.unlimitedAiUsage, true);

        // 2) Owner 1K & 4K image generation succeed once Enterprise plan is explicitly activated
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

        const img4kRes = await prevFetch(`${baseUrl}/api/generate-image`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerJwt}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ prompt: 'minimalist glowing crystal lotus', aspectRatio: '1:1', quality: '4K' }),
        });
        assert.equal(img4kRes.status, 200);

        // 3) Admin credits deduction against Enterprise allowance & ZERO fake payment orders/transactions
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
        assert.equal(ownerOrderJson.bypassPayment, false);

        const ownerCancelRes = await prevFetch(`${baseUrl}/api/payment/cancel`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerJwt}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({}),
        });
        assert.equal(ownerCancelRes.status, 200);
        const ownerCancelJson = (await ownerCancelRes.json()) as any;
        assert.equal(ownerCancelJson.success, true);
        assert.equal(ownerCancelJson.subscription.plan, 'free');

        const ownerTxRes = await prevFetch(`${baseUrl}/api/transactions`, {
          headers: { Authorization: `Bearer ${ownerJwt}` },
        });
        assert.equal(ownerTxRes.status, 200);
        const ownerTxJson = (await ownerTxRes.json()) as any;
        assert.deepEqual(ownerTxJson.transactions, []);

        const audit = await getAdminPaymentAudit();
        assert.equal(audit.orders.some((o) => o.userId === ownerUid), false);
        assert.equal(audit.transactions.some((t) => t.userId === ownerUid), false);

        // 4) Ordinary & unverified users get 403 on admin & diagnostic endpoints (least privilege)
        const adminOverviewRes = await prevFetch(`${baseUrl}/api/admin/overview`, {
          headers: { Authorization: `Bearer ${ownerJwt}` },
        });
        assert.equal(adminOverviewRes.status, 200);

        const unauthQuotaStats = await prevFetch(`${baseUrl}/api/quota/stats`);
        assert.equal(unauthQuotaStats.status, 401);
        const unauthTestGemini = await prevFetch(`${baseUrl}/api/test-gemini`);
        assert.equal(unauthTestGemini.status, 401);

        const ownerQuotaStats = await prevFetch(`${baseUrl}/api/quota/stats`, {
          headers: { Authorization: `Bearer ${ownerJwt}` },
        });
        assert.equal(ownerQuotaStats.status, 200);

        for (const nonAdminJwt of [ordinaryJwt, unverifiedOwnerJwt]) {
          const ov = await prevFetch(`${baseUrl}/api/admin/overview`, {
            headers: { Authorization: `Bearer ${nonAdminJwt}` },
          });
          assert.equal(ov.status, 403);

          const qs = await prevFetch(`${baseUrl}/api/quota/stats`, {
            headers: { Authorization: `Bearer ${nonAdminJwt}` },
          });
          assert.equal(qs.status, 403);

          const tg = await prevFetch(`${baseUrl}/api/test-gemini`, {
            headers: { Authorization: `Bearer ${nonAdminJwt}` },
          });
          assert.equal(tg.status, 403);

          const ul = await prevFetch(`${baseUrl}/api/admin/activate-plan`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${nonAdminJwt}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ plan: 'enterprise', confirm: true }),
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

        // 6) Server-side daily chat quota enforcement: Free user blocked at 50/50 while Enterprise-activated Admin is unrestricted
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

        await prevFetch(`${baseUrl}/api/admin/activate-plan`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ownerJwt}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ plan: 'enterprise', interval: 'monthly', confirm: true }),
        });
        for (let i = 0; i < 55; i++) {
          await incrementDailyChatUsage(ownerUid, 'enterprise', false);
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

    // 4) Owner downloads valid %PDF-1. binary as attachment, and inline=1 serves inline preview
    const ownerDownload = await fetch(`${baseUrl}${created.pdf.downloadUrl}`, {
      headers: { 'X-Kyron-Session-Id': sessionA },
    });
    assert.equal(ownerDownload.status, 200);
    assert.match(ownerDownload.headers.get('content-type') || '', /application\/pdf/i);
    assert.match(ownerDownload.headers.get('content-disposition') || '', /^attachment;/i);
    const pdfBuf = Buffer.from(await ownerDownload.arrayBuffer());
    assert.equal(pdfBuf.subarray(0, 7).toString('ascii'), '%PDF-1.');

    const ownerInlinePreview = await fetch(`${baseUrl}${created.pdf.downloadUrl}?inline=1`, {
      headers: { 'X-Kyron-Session-Id': sessionA },
    });
    assert.equal(ownerInlinePreview.status, 200);
    assert.match(ownerInlinePreview.headers.get('content-disposition') || '', /^inline;/i);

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

    // 7) Explicit vs Vague PDF intent detection & /api/chat clarification guard
    assert.equal(isExplicitPdfGenerationRequest('Explain gravity briefly'), false);
    assert.equal(isVaguePdfGenerationRequest('PDF bana do'), true);
    assert.equal(isVaguePdfGenerationRequest('make a pdf'), true);
    assert.equal(isVaguePdfGenerationRequest('Create a PDF on Photosynthesis'), false);

    const vagueChatRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Kyron-Session-Id': sessionA,
      },
      body: JSON.stringify({
        messages: [{ role: 'user', content: 'PDF bana do' }],
      }),
    });
    assert.equal(vagueChatRes.status, 200);
    const vagueChatSse = await vagueChatRes.text();
    assert.equal(vagueChatSse.includes('"pdf_artifact"'), false, 'Vague PDF request must clarify first and NOT attach a PDF');
    assert.match(vagueChatSse, /PDF/i);

    // 8) Compact pagination prevents 2x page inflation or trailing blank footer pages
    const mediumMarkdown = [
      '# Study Guide: Clean Energy',
      '',
      '',
      '## 1. Solar Power Overview',
      '',
      'Solar photovoltaic cells convert sunlight directly into electricity with zero operational emissions.',
      '',
      '- **Monocrystalline:** High efficiency residential panels.',
      '- **Utility-scale PV:** Grid-connected solar farms.',
      '- **Battery Storage:** Smooths evening peak demand.',
      '',
      '## 2. Technology Comparison',
      '',
      '| Source | Capacity Factor | Carbon Footprint |',
      '|---|---|---|',
      '| Solar PV | 22% | Low |',
      '| Onshore Wind | 38% | Low |',
      '| Offshore Wind | 50% | Low |',
      '| Hydro | 45% | Low |',
      '',
      '',
      '## 3. Summary',
      'Clean energy adoption depends on storage, smart grids, and modern transmission.',
      '',
      '',
      '',
    ].join('\n');

    const { record: compactRecord, artifact: compactArtifact } = await createStoredPdfDocument({
      ownerId: sessionA,
      title: 'Clean Energy Study Guide',
      markdownContent: mediumMarkdown,
    });
    assert.equal(compactRecord.buffer.subarray(0, 7).toString('ascii'), '%PDF-1.');
    assert.ok(
      typeof compactArtifact.pageCount === 'number' && compactArtifact.pageCount <= 2,
      `Expected compact pagination (<= 2 pages), got ${compactArtifact.pageCount}`
    );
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

test('Checkout session creation, webhook signature/amount verification, failed payment isolation, and SubscriptionModal states work end-to-end', async () => {
  const { publicKey, privateKey } = TEST_RSA_KEYPAIR;
  const testKid = TEST_KID;
  const buyerUid = `buyer_uid_${Date.now()}`;
  const failedBuyerUid = `failed_buyer_uid_${Date.now()}`;

  const buyerJwt = signFirebaseTestJwt({
    privateKeyPem: privateKey,
    kid: testKid,
    sub: buyerUid,
    email: 'buyer.kyron@example.com',
    emailVerified: true,
    name: 'KYRON Buyer',
  });
  const failedBuyerJwt = signFirebaseTestJwt({
    privateKeyPem: privateKey,
    kid: testKid,
    sub: failedBuyerUid,
    email: 'failed.buyer@example.com',
    emailVerified: true,
    name: 'Failed Buyer',
  });

  let rzpOrderCounter = 0;
  const rzpOrderAmounts = new Map<string, { amount: number; currency: string }>();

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
    if (url === 'https://api.razorpay.com/v1/orders' && init?.method === 'POST') {
      rzpOrderCounter += 1;
      const body = JSON.parse(String(init.body || '{}'));
      const orderId = `order_rzp_test_00${rzpOrderCounter}`;
      rzpOrderAmounts.set(orderId, { amount: body.amount, currency: body.currency });
      return new Response(
        JSON.stringify({ id: orderId, amount: body.amount, currency: body.currency }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.startsWith('https://api.razorpay.com/v1/payments/')) {
      const paymentId = decodeURIComponent(url.split('/').pop() || '');
      const orderId = paymentId.includes('002') ? 'order_rzp_test_002' : 'order_rzp_test_001';
      const meta = rzpOrderAmounts.get(orderId) || { amount: 99900, currency: 'INR' };
      return new Response(
        JSON.stringify({
          id: paymentId,
          order_id: orderId,
          amount: meta.amount,
          currency: meta.currency,
          status: 'captured',
          method: 'upi',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url === 'https://api.stripe.com/v1/checkout/sessions' && init?.method === 'POST') {
      return new Response(
        JSON.stringify({
          id: 'cs_test_kyron_001',
          url: 'https://checkout.stripe.com/c/pay/cs_test_kyron_001',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.startsWith(baseUrl)) {
      return prevFetch(input, init);
    }
    return prevFetch(input, init);
  }) as typeof fetch;

  try {
    await withEnvBackup(
      {
        RAZORPAY_KEY_ID: 'rzp_test_checkout_key',
        RAZORPAY_KEY_SECRET: 'rzp_test_checkout_secret',
        RAZORPAY_WEBHOOK_SECRET: 'rzp_test_webhook_secret',
        STRIPE_SECRET_KEY: 'sk_test_checkout_key',
        STRIPE_WEBHOOK_SECRET: 'whsec_test_stripe_secret',
        CASHFREE_APP_ID: undefined,
        CASHFREE_SECRET_KEY: undefined,
        CASHFREE_WEBHOOK_SECRET: undefined,
        PHONEPE_MERCHANT_ID: undefined,
        PHONEPE_SALT_KEY: undefined,
      },
      async () => {
        // 1) Gateway readiness reflects configured + webhookConfigured accurately
        const gwRes = await prevFetch(`${baseUrl}/api/payment/gateways`);
        assert.equal(gwRes.status, 200);
        const gwBody = (await gwRes.json()) as any;
        const rzpGw = gwBody.gateways.find((g: any) => g.id === 'razorpay');
        const cfGw = gwBody.gateways.find((g: any) => g.id === 'cashfree');
        assert.equal(rzpGw.configured, true);
        assert.equal(rzpGw.webhookConfigured, true);
        assert.deepEqual(rzpGw.missingWebhookEnvVars, []);
        assert.equal(cfGw.configured, false);

        // 2) Server-side Razorpay checkout order computes canonical Pro monthly INR price (99900 minor)
        const order1Res = await prevFetch(`${baseUrl}/api/payment/create-order`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${buyerJwt}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            plan: 'pro',
            interval: 'monthly',
            gateway: 'razorpay',
            currency: 'INR',
            idempotencyKey: `idem_rzp_1_${Date.now()}`,
          }),
        });
        assert.equal(order1Res.status, 200);
        const order1 = (await order1Res.json()) as any;
        assert.equal(order1.success, true);
        assert.equal(order1.orderId, 'order_rzp_test_001');
        assert.equal(order1.amountMinor, 99900);
        assert.equal(order1.currency, 'INR');
        assert.equal(order1.checkoutPayload.razorpayKeyId, 'rzp_test_checkout_key');

        // 3) Forged Razorpay verification signature is rejected cleanly (no upgrade)
        const forgedRes = await prevFetch(`${baseUrl}/api/payment/verify`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${buyerJwt}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderId: 'order_rzp_test_001',
            razorpay_order_id: 'order_rzp_test_001',
            razorpay_payment_id: 'pay_rzp_test_001',
            razorpay_signature: 'forged_bad_signature',
          }),
        });
        assert.equal(forgedRes.status, 400);

        // 4) Valid /api/payment/verify waits for signed webhook when RAZORPAY_WEBHOOK_SECRET is configured
        const validSig1 = crypto
          .createHmac('sha256', 'rzp_test_checkout_secret')
          .update('order_rzp_test_001|pay_rzp_test_001')
          .digest('hex');
        const verifyPendingRes = await prevFetch(`${baseUrl}/api/payment/verify`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${buyerJwt}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderId: 'order_rzp_test_001',
            razorpay_order_id: 'order_rzp_test_001',
            razorpay_payment_id: 'pay_rzp_test_001',
            razorpay_signature: validSig1,
          }),
        });
        assert.equal(verifyPendingRes.status, 202);
        const verifyPendingJson = (await verifyPendingRes.json()) as any;
        assert.equal(verifyPendingJson.activated, false);
        assert.equal(verifyPendingJson.pendingWebhook, true);
        assert.equal(verifyPendingJson.status, 'pending_webhook');

        const preWebhookSubRes = await prevFetch(`${baseUrl}/api/subscription/status`, {
          headers: { Authorization: `Bearer ${buyerJwt}` },
        });
        const preWebhookSub = (await preWebhookSubRes.json()) as any;
        assert.equal(preWebhookSub.subscription.plan, 'free');
        assert.equal(preWebhookSub.credits.balance, 100);

        // 5) Invalid Razorpay webhook signature is rejected (400)
        const badWebhookPayload = JSON.stringify({
          event: 'payment.captured',
          payload: {
            payment: {
              entity: {
                id: 'pay_rzp_test_001',
                order_id: 'order_rzp_test_001',
                amount: 99900,
                currency: 'INR',
                method: 'upi',
              },
            },
          },
        });
        const badWebhookRes = await prevFetch(`${baseUrl}/api/payment/webhook/razorpay`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-razorpay-signature': 'tampered_sig',
          },
          body: badWebhookPayload,
        });
        assert.equal(badWebhookRes.status, 400);

        // 6) Valid signed Razorpay webhook activates Pro plan & grants 6000 credits atomically
        const goodWebhookSig = crypto
          .createHmac('sha256', 'rzp_test_webhook_secret')
          .update(badWebhookPayload)
          .digest('hex');
        const goodWebhookRes = await prevFetch(`${baseUrl}/api/payment/webhook/razorpay`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-razorpay-signature': goodWebhookSig,
            'x-razorpay-event-id': `evt_rzp_good_${Date.now()}`,
          },
          body: badWebhookPayload,
        });
        assert.equal(goodWebhookRes.status, 200);

        const orderStatusAfterWebhook = await prevFetch(
          `${baseUrl}/api/payment/status/order_rzp_test_001`,
          { headers: { Authorization: `Bearer ${buyerJwt}` } }
        );
        const orderStatusJson = (await orderStatusAfterWebhook.json()) as any;
        assert.equal(orderStatusJson.status, 'paid');
        assert.equal(orderStatusJson.activated, true);
        assert.equal(orderStatusJson.subscription.plan, 'pro');

        const postWebhookSubRes = await prevFetch(`${baseUrl}/api/subscription/status`, {
          headers: { Authorization: `Bearer ${buyerJwt}` },
        });
        const postWebhookSub = (await postWebhookSubRes.json()) as any;
        assert.equal(postWebhookSub.subscription.plan, 'pro');
        assert.equal(postWebhookSub.credits.balance, 6100);

        const txRes = await prevFetch(`${baseUrl}/api/transactions`, {
          headers: { Authorization: `Bearer ${buyerJwt}` },
        });
        const txBody = (await txRes.json()) as any;
        assert.ok(
          Array.isArray(txBody.transactions) &&
            txBody.transactions.some((t: any) => t.orderId === 'order_rzp_test_001' && t.status === 'paid')
        );

        // 7) Webhook amount mismatch & failed payment webhook never activate a plan
        const order2Res = await prevFetch(`${baseUrl}/api/payment/create-order`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${failedBuyerJwt}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            plan: 'basic',
            interval: 'monthly',
            gateway: 'razorpay',
            currency: 'INR',
            idempotencyKey: `idem_rzp_2_${Date.now()}`,
          }),
        });
        assert.equal(order2Res.status, 200);
        const order2 = (await order2Res.json()) as any;
        assert.equal(order2.orderId, 'order_rzp_test_002');

        const mismatchBody = JSON.stringify({
          event: 'payment.captured',
          payload: {
            payment: {
              entity: {
                id: 'pay_rzp_mismatch',
                order_id: 'order_rzp_test_002',
                amount: 100,
                currency: 'INR',
                method: 'upi',
              },
            },
          },
        });
        const mismatchSig = crypto
          .createHmac('sha256', 'rzp_test_webhook_secret')
          .update(mismatchBody)
          .digest('hex');
        const mismatchRes = await prevFetch(`${baseUrl}/api/payment/webhook/razorpay`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-razorpay-signature': mismatchSig,
            'x-razorpay-event-id': `evt_rzp_mismatch_${Date.now()}`,
          },
          body: mismatchBody,
        });
        assert.equal(mismatchRes.status, 400);

        // Also test Stripe checkout creation + signed payment_intent.payment_failed webhook on order3
        const stripeOrderRes = await prevFetch(`${baseUrl}/api/payment/create-order`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${failedBuyerJwt}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            plan: 'pro',
            interval: 'monthly',
            gateway: 'stripe',
            currency: 'USD',
            idempotencyKey: `idem_stripe_3_${Date.now()}`,
          }),
        });
        assert.equal(stripeOrderRes.status, 200);
        const stripeOrder = (await stripeOrderRes.json()) as any;
        assert.equal(stripeOrder.amountMinor, 1900);
        assert.equal(stripeOrder.currency, 'USD');
        assert.equal(stripeOrder.checkoutPayload.redirectUrl, 'https://checkout.stripe.com/c/pay/cs_test_kyron_001');

        const stripeFailedPayload = JSON.stringify({
          id: `evt_stripe_fail_${Date.now()}`,
          type: 'payment_intent.payment_failed',
          data: {
            object: {
              id: 'pi_test_failed',
              metadata: { orderId: stripeOrder.orderId },
              last_payment_error: { message: 'Card declined' },
            },
          },
        });
        const tsSec = Math.floor(Date.now() / 1000);
        const stripeSig = crypto
          .createHmac('sha256', 'whsec_test_stripe_secret')
          .update(`${tsSec}.${stripeFailedPayload}`)
          .digest('hex');
        const stripeFailRes = await prevFetch(`${baseUrl}/api/payment/webhook/stripe`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'stripe-signature': `t=${tsSec},v1=${stripeSig}`,
          },
          body: stripeFailedPayload,
        });
        assert.equal(stripeFailRes.status, 200);

        const failedBuyerStatusRes = await prevFetch(`${baseUrl}/api/subscription/status`, {
          headers: { Authorization: `Bearer ${failedBuyerJwt}` },
        });
        const failedBuyerStatus = (await failedBuyerStatusRes.json()) as any;
        assert.equal(failedBuyerStatus.subscription.plan, 'free');
        assert.equal(failedBuyerStatus.credits.balance, 100);

        // 8) SubscriptionModal UI displays 'Payments Coming Soon' when unconfigured and 'Buy Now' when configured
        const modalSource = await fs.readFile(
          path.resolve(process.cwd(), 'src/components/SubscriptionModal.tsx'),
          'utf8'
        );
        assert.equal(modalSource.includes('Payments Coming Soon'), true);
        assert.equal(modalSource.includes('Buy Now'), true);
        assert.equal(modalSource.includes("? 'Unavailable'"), false);
        assert.equal(modalSource.includes("<span>{isLoadingData ? 'Checking...' : 'Unavailable'}</span>"), false);
      }
    );
  } finally {
    globalThis.fetch = prevFetch;
    await close();
  }
});
