import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import { app } from './app.ts';
import { FIREBASE_PROJECT_ID } from '../lib/firebase-admin.ts';
import { issueOtpSessionToken } from './otp-session.ts';
import { resetOtpStoresForTests, setSmtpSendOverrideForTests } from './otp-auth.ts';
import {
  DEFAULT_INACTIVITY_TIMEOUT_MS,
  resolveInactivitySessionTransition,
  shouldStartNewChatAfterInactivity,
} from '../utils/inactivity.ts';
import {
  isFeatureUnlockedForCaller,
  isPlanUnlockedForCaller,
} from '../utils/feature-locks.ts';
import {
  detectEmotionalTone,
  generateAutonomousResponse,
} from '../utils/autonomous-ai-engine.ts';
import type { ChatSession } from '../types/index.ts';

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

const SHARED_RSA = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const SHARED_KID = 'kyron-shared-privacy-test-kid';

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

test('Email OTP user receives unified authenticated account recognition across session, billing & credits (never Guest)', async () => {
  const { baseUrl, close } = await startTestServer();
  try {
    const otpUser = issueOtpSessionToken({
      email: 'verified.otp.user@example.com',
      name: 'Verified OTP User',
    });

    const usageRes = await fetch(`${baseUrl}/api/usage/daily`, {
      headers: { Authorization: `Bearer ${otpUser.token}` },
    });
    assert.equal(usageRes.status, 200);
    const usageJson = (await usageRes.json()) as any;
    assert.equal(usageJson.authenticated, true);
    assert.equal(usageJson.isAdmin, false);

    const subRes = await fetch(`${baseUrl}/api/subscription/status`, {
      headers: { Authorization: `Bearer ${otpUser.token}` },
    });
    assert.equal(subRes.status, 200);
    const subJson = (await subRes.json()) as any;
    assert.equal(subJson.authenticated, true);
    assert.equal(subJson.isAdmin, false);
    assert.equal(subJson.user.uid, otpUser.payload.sub);
    assert.equal(subJson.user.authMethod, 'email_otp');
    assert.equal(subJson.user.emailVerified, true);
    assert.notEqual(subJson.credits.userId, 'guest');

    const credRes = await fetch(`${baseUrl}/api/credits`, {
      headers: { Authorization: `Bearer ${otpUser.token}` },
    });
    assert.equal(credRes.status, 200);
    const credJson = (await credRes.json()) as any;
    assert.equal(credJson.authenticated, true);
    assert.notEqual(credJson.credits.userId, 'guest');
  } finally {
    await close();
  }
});

test('Strict /api/chats account isolation across Google user, Email OTP user, and Owner Admin (zero cross-account leaks)', async () => {
  const { publicKey, privateKey } = SHARED_RSA;
  const testKid = SHARED_KID;
  const googleUid = `google_user_${Date.now()}`;
  const adminUid = `admin_user_${Date.now()}`;

  const googleJwt = signFirebaseTestJwt({
    privateKeyPem: privateKey,
    kid: testKid,
    sub: googleUid,
    email: 'google.private.user@gmail.com',
    emailVerified: true,
    name: 'Google User',
  });
  const adminJwt = signFirebaseTestJwt({
    privateKeyPem: privateKey,
    kid: testKid,
    sub: adminUid,
    email: 'kumarsachin870970@gmail.com',
    emailVerified: true,
    name: 'Owner Admin',
  });
  const otpSession = issueOtpSessionToken({
    email: 'otp.private.user@example.com',
    name: 'OTP User',
  });

  const prevFetch = globalThis.fetch;
  const { baseUrl, close } = await startTestServer();
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ [testKid]: publicKey }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'cache-control': 'public, max-age=3600' },
      });
    }
    return prevFetch(input, init);
  }) as typeof fetch;

  try {
    // 1) Unauthenticated calls fail with 401
    const unauthList = await prevFetch(`${baseUrl}/api/chats`);
    assert.equal(unauthList.status, 401);

    const chatAId = `chat_google_${Date.now()}`;
    const chatBId = `chat_otp_${Date.now()}`;

    // 2) Google user saves a chat while attempting to spoof ownerUid/userId -> server forces ownerUid = googleUid
    const saveA = await prevFetch(`${baseUrl}/api/chats/${chatAId}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${googleJwt}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ownerUid: otpSession.payload.sub,
        userId: adminUid,
        title: 'Google Confidential Chat',
        messages: [{ id: 'm1', role: 'user', content: 'My private Google notes', timestamp: Date.now() }],
      }),
    });
    assert.equal(saveA.status, 200);
    const savedAJson = (await saveA.json()) as any;
    assert.equal(savedAJson.ownerUid, googleUid);
    assert.equal(savedAJson.chat.ownerUid, googleUid);

    // 3) OTP user saves their own chat
    const saveB = await prevFetch(`${baseUrl}/api/chats/${chatBId}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${otpSession.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: 'OTP Confidential Chat',
        messages: [{ id: 'm2', role: 'user', content: 'My private OTP notes', timestamp: Date.now() }],
      }),
    });
    assert.equal(saveB.status, 200);

    // 4) List endpoints return strictly each caller's own chats
    const listA = (await (await prevFetch(`${baseUrl}/api/chats`, { headers: { Authorization: `Bearer ${googleJwt}` } })).json()) as any;
    const listB = (await (await prevFetch(`${baseUrl}/api/chats`, { headers: { Authorization: `Bearer ${otpSession.token}` } })).json()) as any;
    const listAdmin = (await (await prevFetch(`${baseUrl}/api/chats`, { headers: { Authorization: `Bearer ${adminJwt}` } })).json()) as any;

    assert.equal(listA.chats.some((c: any) => c.conversationId === chatAId), true);
    assert.equal(listA.chats.some((c: any) => c.conversationId === chatBId), false);
    assert.equal(listB.chats.some((c: any) => c.conversationId === chatBId), true);
    assert.equal(listB.chats.some((c: any) => c.conversationId === chatAId), false);
    assert.equal(listAdmin.chats.some((c: any) => c.conversationId === chatAId || c.conversationId === chatBId), false);

    // 5) Cross-account GET, PUT, and DELETE are blocked with 403 CHAT_FORBIDDEN (even for Owner Admin)
    for (const [label, attackerHeader] of [
      ['OTP->Google', `Bearer ${otpSession.token}`],
      ['Admin->Google', `Bearer ${adminJwt}`],
    ] as const) {
      const g = await prevFetch(`${baseUrl}/api/chats/${chatAId}`, { headers: { Authorization: attackerHeader } });
      assert.equal(g.status, 403, `${label} GET must be 403`);
      const p = await prevFetch(`${baseUrl}/api/chats/${chatAId}`, {
        method: 'PUT',
        headers: { Authorization: attackerHeader, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Overwritten', messages: [] }),
      });
      assert.equal(p.status, 403, `${label} PUT must be 403`);
      const d = await prevFetch(`${baseUrl}/api/chats/${chatAId}`, {
        method: 'DELETE',
        headers: { Authorization: attackerHeader },
      });
      assert.equal(d.status, 403, `${label} DELETE must be 403`);
    }

    // 6) Google user clearing all chats does NOT delete OTP user's chats
    const clearA = await prevFetch(`${baseUrl}/api/chats`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${googleJwt}` },
    });
    assert.equal(clearA.status, 200);

    const listBAfterClear = (await (await prevFetch(`${baseUrl}/api/chats`, { headers: { Authorization: `Bearer ${otpSession.token}` } })).json()) as any;
    assert.equal(listBAfterClear.chats.some((c: any) => c.conversationId === chatBId), true);
  } finally {
    globalThis.fetch = prevFetch;
    await close();
  }
});

test('Admin Single-Plan Control: starts locked, switches cleanly between tiers, and deactivates back to Free', async () => {
  const { publicKey, privateKey } = SHARED_RSA;
  const testKid = SHARED_KID;
  const adminUid = `admin_plan_${Date.now()}`;
  const adminJwt = signFirebaseTestJwt({
    privateKeyPem: privateKey,
    kid: testKid,
    sub: adminUid,
    email: 'kumarsachin870970@gmail.com',
    emailVerified: true,
    name: 'Sachin Admin',
  });
  const normalOtp = issueOtpSessionToken({
    email: 'regular.user@example.com',
    name: 'Regular User',
  });

  const prevFetch = globalThis.fetch;
  const { baseUrl, close } = await startTestServer();
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ [testKid]: publicKey }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'cache-control': 'public, max-age=3600' },
      });
    }
    return prevFetch(input, init);
  }) as typeof fetch;

  try {
    // Normal user gets 403 on admin activate-plan
    const normalAttempt = await prevFetch(`${baseUrl}/api/admin/activate-plan`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${normalOtp.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: 'pro', confirm: true }),
    });
    assert.equal(normalAttempt.status, 403);

    // Admin requires explicit confirmation
    const missingConfirm = await prevFetch(`${baseUrl}/api/admin/activate-plan`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: 'pro', confirm: false }),
    });
    assert.equal(missingConfirm.status, 400);

    // Activate 'pro' -> pro & video_studio unlocked, enterprise stays locked
    const actPro = await prevFetch(`${baseUrl}/api/admin/activate-plan`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: 'pro', interval: 'yearly', confirm: true }),
    });
    assert.equal(actPro.status, 200);
    const proData = (await actPro.json()) as any;
    assert.equal(proData.activePlan, 'pro');
    assert.deepEqual(proData.unlockedPlans, ['pro']);
    assert.equal(isFeatureUnlockedForCaller({ featureId: 'video_studio', isAdmin: true, currentPlan: proData.activePlan, unlockedFeatures: proData.unlockedFeatures }), true);
    assert.equal(isPlanUnlockedForCaller({ planId: 'enterprise', isAdmin: true, currentPlan: proData.activePlan, unlockedPlans: proData.unlockedPlans }), false);

    // Switch down to 'basic' -> 'pro' and 'video_studio' are re-locked immediately
    const actBasic = await prevFetch(`${baseUrl}/api/admin/activate-plan`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: 'basic', interval: 'monthly', confirm: true }),
    });
    assert.equal(actBasic.status, 200);
    const basicData = (await actBasic.json()) as any;
    assert.equal(basicData.activePlan, 'basic');
    assert.deepEqual(basicData.unlockedPlans, ['basic']);
    assert.equal(isPlanUnlockedForCaller({ planId: 'pro', isAdmin: true, currentPlan: basicData.activePlan, unlockedPlans: basicData.unlockedPlans }), false);
    assert.equal(isFeatureUnlockedForCaller({ featureId: 'video_studio', isAdmin: true, currentPlan: basicData.activePlan, unlockedFeatures: basicData.unlockedFeatures }), false);
    assert.equal(isFeatureUnlockedForCaller({ featureId: 'image_studio', isAdmin: true, currentPlan: basicData.activePlan, unlockedFeatures: basicData.unlockedFeatures }), true);

    // Deactivate to 'free' -> paid features locked again
    const actFree = await prevFetch(`${baseUrl}/api/admin/activate-plan`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: 'free', confirm: true }),
    });
    assert.equal(actFree.status, 200);
    const freeData = (await actFree.json()) as any;
    assert.equal(freeData.activePlan, 'free');
    assert.deepEqual(freeData.unlockedPlans, []);
    assert.equal(isFeatureUnlockedForCaller({ featureId: 'image_studio', isAdmin: true, currentPlan: freeData.activePlan, unlockedFeatures: freeData.unlockedFeatures }), false);
  } finally {
    globalThis.fetch = prevFetch;
    await close();
  }
});

test('Auto New Chat After 30-Minute Inactivity respects thresholds, typing/generation guards, and deduplication', () => {
  const baseTime = 1_700_000_000_000;
  assert.equal(DEFAULT_INACTIVITY_TIMEOUT_MS, 30 * 60 * 1000);

  // < 30 minutes -> false
  assert.equal(
    shouldStartNewChatAfterInactivity({
      lastActivityAt: baseTime,
      now: baseTime + 29 * 60 * 1000,
      isTyping: false,
      isGenerating: false,
    }),
    false
  );

  // >= 30 minutes -> true
  assert.equal(
    shouldStartNewChatAfterInactivity({
      lastActivityAt: baseTime,
      now: baseTime + 30 * 60 * 1000,
      isTyping: false,
      isGenerating: false,
    }),
    true
  );

  // Suppressed while typing or generating
  assert.equal(
    shouldStartNewChatAfterInactivity({
      lastActivityAt: baseTime,
      now: baseTime + 45 * 60 * 1000,
      isTyping: true,
      isGenerating: false,
    }),
    false
  );
  assert.equal(
    shouldStartNewChatAfterInactivity({
      lastActivityAt: baseTime,
      now: baseTime + 45 * 60 * 1000,
      isTyping: false,
      isGenerating: true,
    }),
    false
  );

  // Session transition deduplication
  const populatedSession: ChatSession = {
    id: 'chat_1',
    title: 'Old chat',
    messages: [{ id: 'm1', role: 'user', content: 'Hello', timestamp: baseTime }],
    createdAt: baseTime,
    updatedAt: baseTime,
    mode: 'standard',
  };
  const existingEmpty: ChatSession = {
    id: 'chat_empty',
    title: 'New Conversation',
    messages: [],
    createdAt: baseTime,
    updatedAt: baseTime,
    mode: 'standard',
  };

  let createdCounter = 0;
  const makeEmpty = (): ChatSession => ({
    id: `fresh_${++createdCounter}`,
    title: 'New Conversation',
    messages: [],
    createdAt: baseTime + 1,
    updatedAt: baseTime + 1,
    mode: 'standard',
  });

  // Reuses existing empty unpinned chat instead of creating duplicate empty chats
  const reused = resolveInactivitySessionTransition([populatedSession, existingEmpty], 'chat_1', makeEmpty);
  assert.equal(reused.activeSessionId, 'chat_empty');
  assert.equal(reused.createdNew, false);
  assert.equal(reused.sessions.length, 2);

  // Creates one fresh empty chat when no empty unpinned chat exists
  const created = resolveInactivitySessionTransition([populatedSession], 'chat_1', makeEmpty);
  assert.equal(created.activeSessionId, 'fresh_1');
  assert.equal(created.createdNew, true);
  assert.equal(created.sessions.length, 2);
});

test('Emotion-aware AI response tone & removal of shrug emoji across src/', () => {
  assert.equal(detectEmotionalTone('I am feeling very sad and lonely today'), 'sadness_distress');
  assert.equal(detectEmotionalTone('Yay! I got selected and passed my exam!'), 'joy_celebration');
  assert.equal(detectEmotionalTone('Fix this TypeScript async function error'), 'technical_neutral');

  const sadReply = generateAutonomousResponse([], 'I am feeling very sad and overwhelmed today', 'standard');
  assert.ok(sadReply);
  assert.equal(sadReply.content.includes('🎉'), false);
  assert.equal(sadReply.content.includes('😄'), false);
  assert.equal(sadReply.content.includes('🤷'), false);

  const joyReply = generateAutonomousResponse([], 'I got a job today! Good news!', 'standard');
  assert.ok(joyReply);
  assert.match(joyReply.content, /🎉|Congratulations/i);

  // Verify zero shrug emoji across src/
  const walk = (dir: string): string[] => {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walk(full));
      else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
    }
    return out;
  };
  for (const file of walk(path.join(process.cwd(), 'src'))) {
    if (file.endsWith('privacy-auth-admin-inactivity.test.ts')) continue;
    const text = fs.readFileSync(file, 'utf8');
    assert.equal(text.includes('🤷🏽'), false, `Unexpected shrug emoji in ${file}`);
  }
});

test('UI & Persistence Static Invariants: header cleanup, auth init gate, and scoped chat keys', () => {
  const root = process.cwd();
  const chatArea = fs.readFileSync(path.join(root, 'src/components/ChatArea.tsx'), 'utf8');
  assert.equal(chatArea.includes('isExportOpen'), false);
  assert.equal(chatArea.includes('hasArtifacts'), false);
  assert.equal(chatArea.includes('export-conversation'), false);
  assert.equal(chatArea.includes('>Artifact<'), false);
  assert.ok(chatArea.includes('handleDownloadMessagePdf'));

  const useAuth = fs.readFileSync(path.join(root, 'src/hooks/useAuth.ts'), 'utf8');
  assert.ok(useAuth.includes('isAuthInitializing'));
  assert.ok(useAuth.includes('isAccountAuthenticated'));

  const appTsx = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  assert.equal(appTsx.includes('ultimate_ai_sessions_v2'), false);
  assert.ok(appTsx.includes('kyron_chats_v3_'));
  assert.ok(appTsx.includes('isAuthInitializing'));

  const subModal = fs.readFileSync(path.join(root, 'src/components/SubscriptionModal.tsx'), 'utf8');
  assert.equal(subModal.includes('Owner Unlimited'), false);
  assert.equal(subModal.includes('Unlock Free (Admin)'), false);

  const authGate = fs.readFileSync(path.join(root, 'src/components/AuthGate.tsx'), 'utf8');
  assert.equal(authGate.includes('CosmicCometBackground'), false);
  assert.equal(appTsx.includes('CosmicCometBackground'), false);
  assert.ok(authGate.includes('onToggleTheme'));
  assert.ok(authGate.includes('needsDisplayNameSetup'));
  assert.ok(authGate.includes("step === 'display_name'"));

  const authModal = fs.readFileSync(path.join(root, 'src/components/AuthModal.tsx'), 'utf8');
  assert.ok(authModal.includes('needsDisplayNameSetup'));
  assert.ok(authModal.includes("otpStep === 'display_name'"));

  const settingsModal = fs.readFileSync(path.join(root, 'src/components/SettingsModal.tsx'), 'utf8');
  assert.ok(settingsModal.includes('mobileSection') && settingsModal.includes('ChevronLeft'));
  for (const sectionId of [
    "'account'",
    "'appearance'",
    "'language'",
    "'voice'",
    "'personalization'",
    "'chat'",
    "'notifications'",
    "'privacy'",
    "'data'",
    "'subscription'",
    "'about'",
  ]) {
    assert.ok(settingsModal.includes(sectionId), `SettingsModal missing section ${sectionId}`);
  }
  const ownerEmail = ['kumarsachin870970', 'gmail.com'].join('@');
  assert.equal(settingsModal.includes(ownerEmail), false, 'Owner email must not appear in SettingsModal');
});

test('First-time OTP profile name flow: prompts once on signup, saves via PATCH /api/auth/profile, and skips on returning login', async () => {
  const prevEnv = {
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_PORT: process.env.SMTP_PORT,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASS: process.env.SMTP_PASS,
    EMAIL_FROM: process.env.EMAIL_FROM,
    OTP_SESSION_SECRET: process.env.OTP_SESSION_SECRET,
  };
  process.env.SMTP_HOST = 'smtp.gmail.com';
  process.env.SMTP_PORT = '465';
  process.env.SMTP_USER = 'sender.test@gmail.com';
  process.env.SMTP_PASS = 'abcdefghijklmnop';
  process.env.EMAIL_FROM = 'KYRON AI <sender.test@gmail.com>';
  process.env.OTP_SESSION_SECRET = 'kyron-profile-flow-test-secret-0123456789';

  const testEmail = `firsttime.${Date.now()}@example.com`;
  let capturedOtp = '';
  resetOtpStoresForTests();
  setSmtpSendOverrideForTests(async (mail) => {
    const match = mail.text.match(/\b(\d{6})\b/);
    if (match) capturedOtp = match[1];
    return { accepted: [mail.to], rejected: [] };
  });

  const { baseUrl, close } = await startTestServer();
  try {
    // 1. Send first OTP -> Verify without providing a display name
    const send1 = await fetch(`${baseUrl}/api/auth/otp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: testEmail }),
    });
    assert.equal(send1.status, 200);
    assert.match(capturedOtp, /^\d{6}$/);

    const verify1 = await fetch(`${baseUrl}/api/auth/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: testEmail, code: capturedOtp }),
    });
    assert.equal(verify1.status, 200);
    const body1 = (await verify1.json()) as any;
    assert.equal(body1.success, true);
    assert.equal(body1.needsDisplayName, true, 'First-time user without saved name should be asked once');
    assert.ok(typeof body1.sessionToken === 'string' && body1.sessionToken.startsWith('kyron_otp_v1.'));

    // 2. User completes one-time Display Name setup via PATCH /api/auth/profile
    const patchRes = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${body1.sessionToken}`,
      },
      body: JSON.stringify({ displayName: 'Aarav Verma' }),
    });
    assert.equal(patchRes.status, 200);
    const patchBody = (await patchRes.json()) as any;
    assert.equal(patchBody.displayName, 'Aarav Verma');
    assert.ok(typeof patchBody.sessionToken === 'string' && patchBody.sessionToken.startsWith('kyron_otp_v1.'));

    // 3. GET /api/auth/session restores saved Display Name
    const sessionRes = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Authorization: `Bearer ${patchBody.sessionToken}` },
    });
    assert.equal(sessionRes.status, 200);
    const sessionBody = (await sessionRes.json()) as any;
    assert.equal(sessionBody.authenticated, true);
    assert.equal(sessionBody.user.name, 'Aarav Verma');

    // 4. Returning user signs in again via fresh OTP without typing a name -> needsDisplayName: false + restores saved name
    resetOtpStoresForTests();
    setSmtpSendOverrideForTests(async (mail) => {
      const match = mail.text.match(/\b(\d{6})\b/);
      if (match) capturedOtp = match[1];
      return { accepted: [mail.to], rejected: [] };
    });
    const send2 = await fetch(`${baseUrl}/api/auth/otp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: testEmail }),
    });
    assert.equal(send2.status, 200);

    const verify2 = await fetch(`${baseUrl}/api/auth/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: testEmail, code: capturedOtp }),
    });
    assert.equal(verify2.status, 200);
    const body2 = (await verify2.json()) as any;
    assert.equal(body2.needsDisplayName, false, 'Returning user must not be asked for Display Name again');
    assert.equal(body2.user.name, 'Aarav Verma');
  } finally {
    resetOtpStoresForTests();
    await close();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
