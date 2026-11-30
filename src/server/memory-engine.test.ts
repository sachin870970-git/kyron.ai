import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  clearUserMemories,
  deleteMemoryRecord,
  detectForbiddenSecret,
  detectSensitivePersonalInfo,
  exportUserMemoryBackup,
  extractDeterministicCandidates,
  importUserMemoryBackup,
  listUserMemoriesPaginated,
  processConversationMemoryTurn,
  retrieveRelevantMemories,
  saveOrResolveMemory,
  saveUserMemorySettings,
  summarizeUserMemories,
  upsertShortTermConversationSummary,
} from './memory-engine.ts';
import { executeRegisteredTool } from './tool-registry.ts';
import { getAgentRun, startAgentRun } from './agent-orchestrator.ts';
import type { AgentRunState } from './agent-types.ts';
import app from './app.ts';

async function waitForRunCondition(
  runId: string,
  userId: string,
  predicate: (run: AgentRunState) => boolean,
  timeoutMs: number = 4000
): Promise<AgentRunState> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const run = await getAgentRun(runId, userId);
    if (run && predicate(run)) return run;
    await new Promise((r) => setTimeout(r, 20));
  }
  const last = await getAgentRun(runId, userId);
  throw new Error(`Timed out waiting for agent run. Status=${last?.status}`);
}

test('Secret shield blocks passwords, API keys, JWTs, private keys, and card numbers', async () => {
  const uid = `test_secret_${Date.now()}`;
  await clearUserMemories(uid);

  const secretSamples = [
    'My password is superSecretPassword123',
    'Remember my Gemini API key is AIzaSyDummyKeyValue1234567890123456789',
    'Bearer token eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTYifQ.signaturevalue123',
    '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA',
    'My card number is 4111111111111111 and cvv is 999',
  ];

  for (const sample of secretSamples) {
    assert.equal(detectForbiddenSecret(sample).blocked, true, `Should detect secret: ${sample.slice(0, 30)}`);
    const outcome = await saveOrResolveMemory({ userId: uid, content: sample });
    assert.equal(outcome.status, 'blocked_secret');
  }

  const list = await listUserMemoriesPaginated({ userId: uid });
  assert.equal(list.total, 0);
});

test('Sensitive PII pauses for explicit user permission before storing', async () => {
  const uid = `test_consent_${Date.now()}`;
  await clearUserMemories(uid);

  const phoneText = 'My phone number is +91 9876543210';
  assert.equal(detectSensitivePersonalInfo(phoneText).sensitive, true);

  // Without explicit consent -> paused as pendingCandidate
  const pendingOutcome = await saveOrResolveMemory({ userId: uid, content: phoneText });
  assert.equal(pendingOutcome.status, 'requires_consent');
  assert.ok(pendingOutcome.pendingCandidate?.candidateId);

  const beforeApproval = await listUserMemoriesPaginated({ userId: uid });
  assert.equal(beforeApproval.total, 0);

  // With explicit consent -> stored cleanly
  const approvedOutcome = await saveOrResolveMemory({
    userId: uid,
    content: phoneText,
    confirmSensitive: true,
    candidateId: pendingOutcome.pendingCandidate!.candidateId,
  });
  assert.equal(approvedOutcome.status, 'saved');
  assert.equal((await listUserMemoriesPaginated({ userId: uid })).total, 1);

  await clearUserMemories(uid);
});

test('Automatic extraction, classification, deduplication, and conflict resolution work end-to-end', async () => {
  const uid = `test_extract_${Date.now()}`;
  await clearUserMemories(uid);

  // Pure trivia/question yields no candidates
  assert.equal(extractDeterministicCandidates('What is the capital of France?').length, 0);

  // Preference extraction
  const turn1 = await processConversationMemoryTurn({
    userId: uid,
    userMessage: 'My name is Rohan. I prefer Python for backend scripting and always keep answers concise.',
    assistantMessage: 'Got it, Rohan!',
    mode: 'code',
    sessionId: 'sess-alpha-1',
  });
  assert.ok(turn1.savedMemories.length >= 2);

  // Duplicate reinforcement -> merges rather than creating bloat
  const dup = await saveOrResolveMemory({
    userId: uid,
    content: 'My name is Rohan',
    category: 'profile',
  });
  assert.equal(dup.status, 'merged');
  assert.ok((dup.record?.reinforcementCount || 0) >= 2);

  // Conflict resolution -> switched from Python to TypeScript updates normalized pref:tech_stack
  const conflict = await saveOrResolveMemory({
    userId: uid,
    content: 'I switched from Python to TypeScript for backend APIs',
  });
  assert.equal(conflict.status, 'conflict_resolved');
  assert.match(conflict.record?.content || '', /TypeScript/);
  assert.ok((conflict.record?.conflictCount || 0) >= 1);

  await clearUserMemories(uid);
});

test('Relevance scoring, expiration pruning, short-term summaries, and summarization', async () => {
  const uid = `test_rel_${Date.now()}`;
  await clearUserMemories(uid);

  await saveOrResolveMemory({
    userId: uid,
    content: 'I am building KYRON AI using React, TypeScript, Vite, and Cloud Run.',
    category: 'projects',
    memoryType: 'project_task',
    importance: 9,
    pinned: true,
  });

  await saveOrResolveMemory({
    userId: uid,
    content: 'I enjoy dark roasted espresso in the morning.',
    category: 'preferences',
    memoryType: 'preference',
    importance: 3,
  });

  // Expired short-term record should be automatically pruned
  await saveOrResolveMemory({
    userId: uid,
    content: 'Temporary expired debugging note from yesterday.',
    memoryType: 'short_term',
    category: 'conversation_summary',
    expiresAtMs: Date.now() - 5000,
  });

  const codeLookup = await retrieveRelevantMemories({
    userId: uid,
    query: 'Help optimize my Cloud Run TypeScript project',
    mode: 'code',
    limit: 5,
  });
  assert.ok(codeLookup.items.length >= 1);
  assert.match(codeLookup.items[0].record.content, /KYRON AI/i);
  assert.match(codeLookup.promptBlock, /PERSONAL MEMORY CONTEXT/);

  // Short-term rolling conversation memory
  const shortTerm = await upsertShortTermConversationSummary({
    userId: uid,
    sessionId: 'sess-rolling-1234',
    recentTurns: [
      { role: 'user', content: 'Let us design Firestore rules for memory records' },
      { role: 'model', content: 'Here is the Eight Pillars approach...' },
    ],
  });
  assert.equal(shortTerm?.memoryType, 'short_term');

  // Summarization
  const summary = await summarizeUserMemories(uid);
  assert.ok(summary.totalMemories >= 2);
  assert.ok(summary.summaryText.length > 10);

  await clearUserMemories(uid);
});

test('Memory disabled setting blocks extraction & retrieval, and backup export/import rejects injected secrets', async () => {
  const uid = `test_backup_${Date.now()}`;
  await clearUserMemories(uid);

  await saveOrResolveMemory({
    userId: uid,
    content: 'I prefer concise markdown tables for architecture reviews.',
    category: 'preferences',
  });

  // Disable memory
  await saveUserMemorySettings(uid, { memoryEnabled: false });
  const disabledRetrieve = await retrieveRelevantMemories({ userId: uid, query: 'architecture tables' });
  assert.equal(disabledRetrieve.memoryEnabled, false);
  assert.equal(disabledRetrieve.items.length, 0);

  // Re-enable and export
  await saveUserMemorySettings(uid, { memoryEnabled: true });
  const backup = await exportUserMemoryBackup(uid);
  assert.equal(backup.version, 'kyron-memory-v1');
  assert.equal(backup.memories.length, 1);

  await clearUserMemories(uid);
  assert.equal((await listUserMemoriesPaginated({ userId: uid })).total, 0);

  // Inject a secret inside import payload -> must be blocked during restore
  const restoreRes = await importUserMemoryBackup(uid, {
    ...backup,
    memories: [
      ...backup.memories,
      {
        memoryType: 'long_term',
        category: 'profile',
        content: 'My API key is AIzaSyInjectedSecretKey1234567890123456',
        normalizedKey: 'secret',
        keywords: [],
        importance: 5,
        pinned: false,
        sourceMode: 'manual',
        createdAt: Date.now(),
      },
    ],
  });
  assert.equal(restoreRes.importedCount, 1);
  assert.equal(restoreRes.blockedSecretsCount, 1);

  await clearUserMemories(uid);
});

test('Agent tool memory_read and orchestrator recall strictly isolate user memories', async () => {
  const userA = `test_agent_mem_a_${Date.now()}`;
  const userB = `test_agent_mem_b_${Date.now()}`;
  await clearUserMemories(userA);
  await clearUserMemories(userB);

  await saveOrResolveMemory({
    userId: userA,
    content: 'User A stack preference is Rust and PostgreSQL.',
    category: 'skills_stack',
    importance: 9,
    pinned: true,
  });

  // User A reads own memory via tool
  const readA = await executeRegisteredTool({
    toolId: 'memory_read',
    input: { query: 'stack preference' },
    context: { userId: userA, isAuthenticatedUser: false },
  });
  assert.equal(readA.ok, true);
  assert.match(readA.summary, /Rust and PostgreSQL/);

  // User B must NEVER see User A's memory
  const readB = await executeRegisteredTool({
    toolId: 'memory_read',
    input: { query: 'Rust PostgreSQL stack preference' },
    context: { userId: userB, isAuthenticatedUser: false },
  });
  assert.equal(readB.ok, true);
  assert.doesNotMatch(readB.summary, /Rust and PostgreSQL/);

  // Agent orchestrator recalls memory for User A during run startup
  const run = await startAgentRun({
    userId: userA,
    isAuthenticatedUser: false,
    objective: 'Calculate 15 * 4 for my Rust PostgreSQL capacity estimate',
    toolExecutor: async (ctx) => ({ summary: `Done ${ctx.step.title}` }),
  });
  const finished = await waitForRunCondition(run.runId, userA, (r) => r.status === 'completed');
  assert.ok(finished.logs.some((l) => /Recalled \d+ relevant personal memory/i.test(l.message)));

  await clearUserMemories(userA);
  await clearUserMemories(userB);
});

test('HTTP /api/memory CRUD, pagination, secret shield, consent, backup, and cross-user isolation', async () => {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  const headersA = {
    'Content-Type': 'application/json',
    'X-Kyron-Session-Id': 'mem_user_alpha_123456',
  };
  const headersB = {
    'Content-Type': 'application/json',
    'X-Kyron-Session-Id': 'mem_user_bravo_987654',
  };

  try {
    // Unauthenticated without session fails
    const unauth = await fetch(`${baseUrl}/api/memory`);
    assert.equal(unauth.status, 401);

    // Clear initial state cleanly
    await fetch(`${baseUrl}/api/memory`, { method: 'DELETE', headers: headersA });
    await fetch(`${baseUrl}/api/memory`, { method: 'DELETE', headers: headersB });

    // Create 3 memories for pagination check
    const save1 = await fetch(`${baseUrl}/api/memory`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        content: 'My preferred response style is concise bullet points.',
        category: 'preferences',
        importance: 9,
      }),
    });
    assert.equal(save1.status, 201);
    const saved1Data = (await save1.json()) as any;
    const memId1 = saved1Data.record.memoryId as string;

    await fetch(`${baseUrl}/api/memory`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ content: 'I am building a Cloud Run microservices platform.', category: 'projects' }),
    });
    await fetch(`${baseUrl}/api/memory`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ content: 'My timezone is Asia/Kolkata (IST).', category: 'profile' }),
    });

    // Pagination page=1 limit=2
    const page1Res = await fetch(`${baseUrl}/api/memory?page=1&limit=2`, { headers: headersA });
    assert.equal(page1Res.status, 200);
    const page1 = (await page1Res.json()) as any;
    assert.equal(page1.total, 3);
    assert.equal(page1.items.length, 2);
    assert.equal(page1.hasMore, true);

    // Secret rejection -> 422
    const secretRes = await fetch(`${baseUrl}/api/memory`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ content: 'My password is MySecretPass!99' }),
    });
    assert.equal(secretRes.status, 422);

    // Sensitive PII consent -> 202 then approve -> 201
    const sensRes = await fetch(`${baseUrl}/api/memory`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ content: 'My email address is alex.dev@example.com' }),
    });
    assert.equal(sensRes.status, 202);
    const sensData = (await sensRes.json()) as any;
    assert.equal(sensData.requiresConsent, true);

    const approveRes = await fetch(`${baseUrl}/api/memory`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        candidateId: sensData.pendingCandidate.candidateId,
        confirmSensitive: true,
      }),
    });
    assert.equal(approveRes.status, 201);

    // Cross-user isolation: User B cannot view, update, or delete User A's memory
    const bList = (await (await fetch(`${baseUrl}/api/memory`, { headers: headersB })).json()) as any;
    assert.equal(bList.total, 0);

    const bUpdate = await fetch(`${baseUrl}/api/memory/${encodeURIComponent(memId1)}`, {
      method: 'PUT',
      headers: headersB,
      body: JSON.stringify({ content: 'Tampered content' }),
    });
    assert.equal(bUpdate.status, 404);

    const bDelete = await fetch(`${baseUrl}/api/memory/${encodeURIComponent(memId1)}`, {
      method: 'DELETE',
      headers: headersB,
    });
    assert.equal(bDelete.status, 404);

    // User A updates & searches own memory
    const aUpdate = await fetch(`${baseUrl}/api/memory/${encodeURIComponent(memId1)}`, {
      method: 'PUT',
      headers: headersA,
      body: JSON.stringify({ pinned: true }),
    });
    assert.equal(aUpdate.status, 200);

    const searchRes = await fetch(`${baseUrl}/api/memory/search`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ query: 'bullet points microservices' }),
    });
    const searchData = (await searchRes.json()) as any;
    assert.ok(searchData.items.length >= 1);

    // Export -> Wipe -> Restore round-trip
    const exportData = (await (await fetch(`${baseUrl}/api/memory/export`, { headers: headersA })).json()) as any;
    assert.ok(exportData.backup.memories.length >= 3);

    await fetch(`${baseUrl}/api/memory`, { method: 'DELETE', headers: headersA });
    const afterWipe = (await (await fetch(`${baseUrl}/api/memory`, { headers: headersA })).json()) as any;
    assert.equal(afterWipe.total, 0);

    const importRes = await fetch(`${baseUrl}/api/memory/import`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify(exportData.backup),
    });
    assert.equal(importRes.status, 200);

    const afterRestore = (await (await fetch(`${baseUrl}/api/memory`, { headers: headersA })).json()) as any;
    assert.ok(afterRestore.total >= 3);

    // Clean up test session data
    await fetch(`${baseUrl}/api/memory`, { method: 'DELETE', headers: headersA });
  } finally {
    server.close();
  }
});
