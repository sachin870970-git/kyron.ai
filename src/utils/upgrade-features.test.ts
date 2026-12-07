import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { classifyUserIntent } from './intent-classifier.ts';
import {
  validateAttachmentFile,
  decodeBase64Utf8,
  isTextDocumentAttachment,
} from './ai-helpers.ts';
import { createDefaultCompassState, deriveContextCompass } from './context-compass.ts';
import {
  PAID_PLAN_TIERS,
  PREMIUM_FEATURE_DEFINITIONS,
  getHighestUnlockedPlan,
  isFeatureUnlockedForCaller,
  isPlanUnlockedForCaller,
  isValidLockKey,
} from './feature-locks.ts';
import { sanitizeRenderedHtml, sanitizeUrl, splitCodeBlocks } from '../components/MarkdownRenderer.tsx';
import { parseOtpSendResponse, parseOtpVerifyResponse } from './otp-response.ts';
import type { Message } from '../types/index.ts';

test('intent-classifier detects meta-performance questions directly', () => {
  const res = classifyUserIntent('Why are you giving such late responses?');
  assert.equal(res.intent, 'META_PERFORMANCE');

  const resHinglish = classifyUserIntent('aap itna slow reply kyu de rahe ho?');
  assert.equal(resHinglish.intent, 'META_PERFORMANCE');
});

test('intent-classifier detects short follow-ups and multilingual turns', () => {
  assert.equal(classifyUserIntent('why?').intent, 'FOLLOW_UP');
  assert.equal(classifyUserIntent('explain more').intent, 'FOLLOW_UP');
  assert.equal(classifyUserIntent('continue').intent, 'FOLLOW_UP');
  assert.equal(classifyUserIntent('give an example').intent, 'FOLLOW_UP');
  assert.equal(classifyUserIntent('aur batao').intent, 'FOLLOW_UP');
  assert.equal(classifyUserIntent('Explain quantum computing in Hinglish').language, 'hinglish');
});

test('attachment validation enforces allowed MIME types, code extensions, and 15MB size limit', () => {
  const validPdf = validateAttachmentFile({
    name: 'paper.pdf',
    mimeType: 'application/pdf',
    size: 1024 * 500,
  });
  assert.equal(validPdf.valid, true);

  const validTs = validateAttachmentFile({
    name: 'server.ts',
    mimeType: 'application/octet-stream',
    size: 2048,
  });
  assert.equal(validTs.valid, true);
  assert.equal(isTextDocumentAttachment('server.ts', 'application/octet-stream'), true);

  const rejectedExe = validateAttachmentFile({
    name: 'malware.exe',
    mimeType: 'application/x-msdownload',
    size: 1024,
  });
  assert.equal(rejectedExe.valid, false);
  assert.ok(rejectedExe.reason);

  const rejectedLarge = validateAttachmentFile({
    name: 'huge.png',
    mimeType: 'image/png',
    size: 20 * 1024 * 1024,
  });
  assert.equal(rejectedLarge.valid, false);
});

test('decodeBase64Utf8 decodes UTF-8 code and Hinglish text accurately', () => {
  const sample = 'const greet = "Namaste 🌍";';
  const encoded = Buffer.from(sample, 'utf8').toString('base64');
  assert.equal(decodeBase64Utf8(`data:text/plain;base64,${encoded}`), sample);
});

test('deriveContextCompass tracks goal, steps, and respects disabled/user-corrected states', () => {
  const msgs: Message[] = [
    {
      id: '1',
      role: 'user',
      content: 'Help me build a scalable Express API with TypeScript and streaming',
      timestamp: Date.now(),
      mode: 'code',
    },
    {
      id: '2',
      role: 'model',
      content: 'Here is a structured plan for Express + TypeScript streaming.',
      timestamp: Date.now(),
      mode: 'code',
    },
  ];

  const compass = deriveContextCompass(msgs, 'code', createDefaultCompassState('code'));
  assert.equal(compass.enabled, true);
  assert.ok(compass.goal.includes('Express API'));
  assert.ok(compass.suggestedNextStep.length > 0);
  assert.ok(compass.trackedContext.length > 0);

  const paused = deriveContextCompass(msgs, 'code', {
    ...compass,
    enabled: false,
  });
  assert.equal(paused.enabled, false);

  const edited = deriveContextCompass(msgs, 'code', {
    ...compass,
    goal: 'Custom user objective',
    userCorrected: true,
  });
  assert.equal(edited.goal, 'Custom user objective');
});

test('feature-locks enforce Admin single-plan activation while restricting ordinary users by plan tier', () => {
  // Verified Admin starts locked when on Free with no explicitly unlocked plan/feature
  for (const tier of PAID_PLAN_TIERS) {
    assert.equal(
      isPlanUnlockedForCaller({ planId: tier, isAdmin: true, currentPlan: 'free', unlockedPlans: [] }),
      false
    );
    assert.equal(
      isPlanUnlockedForCaller({ planId: tier, isAdmin: true, currentPlan: tier, unlockedPlans: [tier] }),
      true
    );
  }
  for (const feat of Object.keys(PREMIUM_FEATURE_DEFINITIONS) as Array<keyof typeof PREMIUM_FEATURE_DEFINITIONS>) {
    assert.equal(
      isFeatureUnlockedForCaller({ featureId: feat, isAdmin: true, currentPlan: 'free', unlockedFeatures: [] }),
      false
    );
    assert.equal(
      isFeatureUnlockedForCaller({ featureId: feat, isAdmin: true, currentPlan: 'enterprise', unlockedFeatures: [] }),
      true
    );
  }

  // Ordinary users remain strictly bounded by their current paid plan rank
  assert.equal(
    isPlanUnlockedForCaller({ planId: 'pro', isAdmin: false, currentPlan: 'free', unlockedPlans: [] }),
    false
  );
  assert.equal(
    isPlanUnlockedForCaller({ planId: 'basic', isAdmin: false, currentPlan: 'pro', unlockedPlans: [] }),
    true
  );
  assert.equal(
    isPlanUnlockedForCaller({ planId: 'pro', isAdmin: false, currentPlan: 'pro', unlockedPlans: [] }),
    true
  );
  assert.equal(
    isPlanUnlockedForCaller({ planId: 'enterprise', isAdmin: false, currentPlan: 'pro', unlockedPlans: [] }),
    false
  );
  assert.equal(
    isFeatureUnlockedForCaller({ featureId: 'image_4k', isAdmin: false, currentPlan: 'free', unlockedFeatures: [] }),
    false
  );
  assert.equal(
    isFeatureUnlockedForCaller({ featureId: 'image_4k', isAdmin: false, currentPlan: 'pro', unlockedFeatures: [] }),
    true
  );

  assert.equal(getHighestUnlockedPlan(['pro', 'ultra']), 'ultra');
  assert.equal(isValidLockKey('plan:enterprise'), true);
  assert.equal(isValidLockKey('feature:scientific_engine'), true);
  assert.equal(isValidLockKey('plan:free'), false);
  assert.equal(isValidLockKey('feature:unknown'), false);
});

test('MarkdownRenderer sanitizes XSS payloads while preserving safe formatted HTML and links', () => {
  const malicious =
    '<p>Hello <strong>World</strong></p>' +
    '<script>alert(1)</script>' +
    '<img src=x onerror="alert(document.cookie)" alt="pic" />' +
    '<svg onload="alert(1)"><circle /></svg>' +
    '<a href="javascript:alert(1)">Bad</a> ' +
    '<a href="https://example.com/docs" onclick="evil()">Docs</a>';

  const safe = sanitizeRenderedHtml(malicious);
  assert.equal(/<script/i.test(safe), false);
  assert.equal(/onerror/i.test(safe), false);
  assert.equal(/onload/i.test(safe), false);
  assert.equal(/onclick/i.test(safe), false);
  assert.equal(/javascript:/i.test(safe), false);
  assert.equal(/<svg/i.test(safe), false);
  assert.ok(safe.includes('<strong>World</strong>'));
  assert.ok(safe.includes('https://example.com/docs'));
  assert.ok(safe.includes('rel="noopener noreferrer nofollow"'));

  assert.equal(sanitizeUrl('javascript:alert(1)', 'href'), null);
  assert.equal(sanitizeUrl('data:text/html,<script>alert(1)</script>', 'src'), null);
  assert.equal(sanitizeUrl('https://kyron.ai/help', 'href'), 'https://kyron.ai/help');
});

test('splitCodeBlocks separates prompt containers cleanly from prose and code blocks with exact formatting', () => {
  const md = [
    'Use this prompt to generate a cinematic poster:',
    '',
    '```prompt',
    'Ultra-detailed architectural sketch of a glass pavilion,',
    '  warm morning sunlight, 8k editorial photography',
    '```',
    '',
    'You can also inspect this helper:',
    '```ts',
    'const ok = true;',
    '```',
    '',
    '```image-prompt',
    'Minimalist ceramic vase on linen table',
    '```',
  ].join('\n');

  const chunks = splitCodeBlocks(md);
  const promptChunks = chunks.filter((c) => c.type === 'prompt');
  const codeChunks = chunks.filter((c) => c.type === 'code');
  const textChunks = chunks.filter((c) => c.type === 'text');

  assert.equal(promptChunks.length, 2);
  assert.equal(
    promptChunks[0]?.prompt,
    'Ultra-detailed architectural sketch of a glass pavilion,\n  warm morning sunlight, 8k editorial photography'
  );
  assert.equal(promptChunks[1]?.prompt, 'Minimalist ceramic vase on linen table');
  assert.equal(codeChunks.length, 1);
  assert.equal(codeChunks[0]?.lang, 'ts');
  assert.equal(codeChunks[0]?.code, 'const ok = true;');
  assert.ok(textChunks.some((t) => t.text.includes('Use this prompt to generate')));
});

test('UI audit invariants: Regenerate removed, PerformanceMonitor owner-gated, Mobile Settings drill-down present', () => {
  const root = process.cwd();
  const chatArea = fs.readFileSync(path.join(root, 'src/components/ChatArea.tsx'), 'utf8');
  const appTsx = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const settingsModal = fs.readFileSync(path.join(root, 'src/components/SettingsModal.tsx'), 'utf8');

  assert.equal(/Regenerate/i.test(chatArea), false, 'Regenerate option must be removed from ChatArea');
  assert.equal(/onRegenerate|handleRegenerate/.test(chatArea), false);
  assert.equal(/onRegenerate|handleRegenerate/.test(appTsx), false);

  assert.ok(appTsx.includes('{isOwnerAdmin && (') && appTsx.includes('<PerformanceMonitor'));
  assert.ok(settingsModal.includes('mobileSection') && settingsModal.includes('ChevronLeft'));
  assert.ok(chatArea.includes('Preview') && chatArea.includes('Download PDF'));
});

test('OTP response parsers accept HTTP 200 JSON delivery and reject HTML or error payloads cleanly', () => {
  // 1) Standard HTTP 200 success payload from /api/auth/otp/send
  const okResult = parseOtpSendResponse({
    ok: true,
    status: 200,
    contentType: 'application/json; charset=utf-8',
    rawText: JSON.stringify({
      success: true,
      email: 'USER@Example.com',
      expiresInSeconds: 300,
      resendCooldownSeconds: 60,
      provider: 'resend',
    }),
    fallbackEmail: 'user@example.com',
  });
  assert.deepEqual(okResult, {
    email: 'user@example.com',
    expiresInSeconds: 300,
    resendCooldownSeconds: 60,
    provider: 'resend',
  });

  // 2) HTTP 200 with alternative ok: true or BOM-prefixed JSON succeeds cleanly
  const bomOkResult = parseOtpSendResponse({
    ok: true,
    status: 200,
    contentType: 'application/json',
    rawText: '\uFEFF{"ok":true,"email":"member@example.com"}',
    fallbackEmail: 'member@example.com',
  });
  assert.equal(bomOkResult.email, 'member@example.com');
  assert.equal(bomOkResult.expiresInSeconds, 300);

  // 3) HTTP 200 HTML interstitial NEVER says "Verification server returned HTTP 200" and NEVER fakes OTP success
  assert.throws(
    () =>
      parseOtpSendResponse({
        ok: true,
        status: 200,
        contentType: 'text/html; charset=utf-8',
        rawText: '<!doctype html><html><body>Auth Proxy</body></html>',
        fallbackEmail: 'member@example.com',
      }),
    (err: any) => {
      assert.equal(err.code, 'OTP_UNEXPECTED_HTML_RESPONSE');
      assert.equal(/returned HTTP 200/i.test(err.message), false);
      assert.match(err.message, /HTML page instead of a JSON response/i);
      return true;
    }
  );

  // 4) Invalid email HTTP 400 surfaces server message cleanly
  assert.throws(
    () =>
      parseOtpSendResponse({
        ok: false,
        status: 400,
        contentType: 'application/json',
        rawText: JSON.stringify({
          success: false,
          code: 'INVALID_EMAIL',
          error: 'Please enter a valid email address.',
        }),
        fallbackEmail: 'bad-email',
      }),
    (err: any) => {
      assert.equal(err.code, 'INVALID_EMAIL');
      assert.equal(err.message, 'Please enter a valid email address.');
      return true;
    }
  );

  // 5) Resend provider rejection HTTP 502 preserves deliveryCategory & message
  assert.throws(
    () =>
      parseOtpSendResponse({
        ok: false,
        status: 502,
        contentType: 'application/json',
        rawText: JSON.stringify({
          success: false,
          code: 'OTP_DELIVERY_FAILED',
          deliveryCategory: 'unverified_sender',
          error: 'Resend rejected the sender address because the domain is not verified.',
        }),
        fallbackEmail: 'member@example.com',
      }),
    (err: any) => {
      assert.equal(err.code, 'OTP_DELIVERY_FAILED');
      assert.equal(err.deliveryCategory, 'unverified_sender');
      assert.match(err.message, /not verified/i);
      return true;
    }
  );

  // 6) Cooldown HTTP 429 preserves retryAfterSeconds
  assert.throws(
    () =>
      parseOtpSendResponse({
        ok: false,
        status: 429,
        contentType: 'application/json',
        rawText: JSON.stringify({
          success: false,
          code: 'OTP_COOLDOWN',
          error: 'Please wait 47s before requesting a new code.',
          retryAfterSeconds: 47,
        }),
        fallbackEmail: 'member@example.com',
      }),
    (err: any) => {
      assert.equal(err.code, 'OTP_COOLDOWN');
      assert.equal(err.retryAfterSeconds, 47);
      assert.match(err.message, /wait 47s/i);
      return true;
    }
  );

  // 7) Verify parser handles HTTP 200 verified session & HTTP 400 expired OTP
  const verifyOk = parseOtpVerifyResponse({
    ok: true,
    status: 200,
    contentType: 'application/json',
    rawText: JSON.stringify({
      success: true,
      sessionToken: 'kyron_otp_v1.token',
      user: { uid: 'otp_1', email: 'member@example.com', authMethod: 'email_otp', isAdmin: false },
    }),
  });
  assert.equal(verifyOk.user.email, 'member@example.com');
  assert.equal(verifyOk.sessionToken, 'kyron_otp_v1.token');

  assert.throws(
    () =>
      parseOtpVerifyResponse({
        ok: false,
        status: 400,
        contentType: 'application/json',
        rawText: JSON.stringify({
          success: false,
          code: 'OTP_EXPIRED',
          error: 'Verification code has expired. Please request a fresh code.',
        }),
      }),
    (err: any) => {
      assert.equal(err.code, 'OTP_EXPIRED');
      assert.match(err.message, /expired/i);
      return true;
    }
  );

  // 8) Unconfirmed/incomplete HTTP 200 JSON never prints "HTTP 200" error strings
  assert.throws(
    () =>
      parseOtpSendResponse({
        ok: true,
        status: 200,
        contentType: 'application/json',
        rawText: JSON.stringify({ status: 'unknown' }),
        fallbackEmail: 'member@example.com',
      }),
    (err: any) => {
      assert.equal(err.code, 'OTP_UNCONFIRMED_RESPONSE');
      assert.equal(/HTTP 200/i.test(err.message), false);
      return true;
    }
  );

  assert.throws(
    () =>
      parseOtpVerifyResponse({
        ok: true,
        status: 200,
        contentType: 'application/json',
        rawText: JSON.stringify({ success: true }),
      }),
    (err: any) => {
      assert.equal(err.code, 'OTP_INCOMPLETE_RESPONSE');
      assert.equal(/HTTP 200/i.test(err.message), false);
      return true;
    }
  );
});
