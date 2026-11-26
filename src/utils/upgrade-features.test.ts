import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyUserIntent } from './intent-classifier';
import {
  validateAttachmentFile,
  decodeBase64Utf8,
  isTextDocumentAttachment,
} from './ai-helpers';
import { createDefaultCompassState, deriveContextCompass } from './context-compass';
import { buildAnswerTransparency } from './answer-transparency';
import { Message } from '../types';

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

  // Disabled compass must stay disabled and not overwrite state
  const paused = deriveContextCompass(msgs, 'code', {
    ...compass,
    enabled: false,
  });
  assert.equal(paused.enabled, false);

  // User-corrected goal must be preserved
  const edited = deriveContextCompass(msgs, 'code', {
    ...compass,
    goal: 'Custom user objective',
    userCorrected: true,
  });
  assert.equal(edited.goal, 'Custom user objective');
});

test('buildAnswerTransparency never fabricates citations or fake percentage confidence', () => {
  const longCodeReply =
    'Here is a structured TypeScript rate limiter implementation using a sliding window algorithm. '.repeat(3) +
    'You can configure windowMs and maxRequests cleanly.';

  const ungrounded = buildAnswerTransparency({
    content: longCodeReply,
    userPrompt: 'Write a rate limiter',
    mode: 'code',
  });
  assert.ok(ungrounded);
  assert.equal(ungrounded.sources.length, 0);
  assert.equal(ungrounded.confidenceLevel, 'reasoning-only');
  assert.ok(ungrounded.confidenceReason.length > 0);
  assert.ok(ungrounded.verifiedVsSuggestedNote.length > 0);

  const grounded = buildAnswerTransparency({
    content: 'Recent grid storage benchmarks show strong LFP adoption across utility deployments.',
    userPrompt: 'Latest grid storage stats',
    mode: 'research',
    citations: [
      { title: 'IEA Grid Report', url: 'https://www.iea.org/reports/storage', domain: 'iea.org' },
    ],
  });
  assert.ok(grounded);
  assert.equal(grounded.confidenceLevel, 'verified-search');
  assert.equal(grounded.sources.length, 1);
  assert.equal(grounded.sources[0].url, 'https://www.iea.org/reports/storage');
});
