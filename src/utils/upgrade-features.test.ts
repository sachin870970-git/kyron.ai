import test from 'node:test';
import assert from 'node:assert/strict';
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
import { sanitizeRenderedHtml, sanitizeUrl } from '../components/MarkdownRenderer.tsx';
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

test('feature-locks enforce strict individual click-to-unlock for Admin without cascading auto-unlocks', () => {
  // All paid plans and premium features start locked for Admin
  for (const tier of PAID_PLAN_TIERS) {
    assert.equal(
      isPlanUnlockedForCaller({ planId: tier, isAdmin: true, currentPlan: 'free', unlockedPlans: [] }),
      false
    );
  }
  for (const feat of Object.keys(PREMIUM_FEATURE_DEFINITIONS) as Array<keyof typeof PREMIUM_FEATURE_DEFINITIONS>) {
    assert.equal(
      isFeatureUnlockedForCaller({ featureId: feat, isAdmin: true, currentPlan: 'free', unlockedFeatures: [] }),
      false
    );
  }

  // Unlocking plan:pro unlocks ONLY pro (does not unlock basic, premium, or image_studio)
  assert.equal(
    isPlanUnlockedForCaller({ planId: 'pro', isAdmin: true, currentPlan: 'pro', unlockedPlans: ['pro'] }),
    true
  );
  assert.equal(
    isPlanUnlockedForCaller({ planId: 'basic', isAdmin: true, currentPlan: 'pro', unlockedPlans: ['pro'] }),
    false
  );
  assert.equal(
    isPlanUnlockedForCaller({ planId: 'premium', isAdmin: true, currentPlan: 'pro', unlockedPlans: ['pro'] }),
    false
  );
  assert.equal(
    isFeatureUnlockedForCaller({ featureId: 'image_studio', isAdmin: true, currentPlan: 'pro', unlockedFeatures: [] }),
    false
  );

  // Unlocking feature:image_studio unlocks ONLY image_studio (not image_4k)
  assert.equal(
    isFeatureUnlockedForCaller({
      featureId: 'image_studio',
      isAdmin: true,
      currentPlan: 'free',
      unlockedFeatures: ['feature:image_studio'],
    }),
    true
  );
  assert.equal(
    isFeatureUnlockedForCaller({
      featureId: 'image_4k',
      isAdmin: true,
      currentPlan: 'free',
      unlockedFeatures: ['feature:image_studio'],
    }),
    false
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
