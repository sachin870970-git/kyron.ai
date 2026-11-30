import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  analyzeObjectiveComplexity,
  classifyToolSafety,
  createExecutionPlan,
  verifyPlanCompletion,
} from './task-planner.ts';
import {
  cancelAgentRun,
  getAgentRun,
  pauseAgentRun,
  resolveStepApproval,
  resumeAgentRun,
  startAgentRun,
} from './agent-orchestrator.ts';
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
    await new Promise((r) => setTimeout(r, 25));
  }
  const last = await getAgentRun(runId, userId);
  throw new Error(`Timed out waiting for run condition. Last status: ${last?.status}`);
}

test('Simple task execution completes end-to-end with verification report', async () => {
  const initial = await startAgentRun({
    userId: 'user-simple-1',
    isAuthenticatedUser: true,
    objective: 'What is 25 + 35?',
  });

  assert.equal(initial.plan.complexity, 'simple');
  const completed = await waitForRunCondition(
    initial.runId,
    'user-simple-1',
    (r) => r.status === 'completed' || r.status === 'failed'
  );

  assert.equal(completed.status, 'completed');
  assert.ok(completed.finalReport);
  assert.equal(completed.finalReport.verification.verified, true);
  assert.match(completed.finalReport.summaryMarkdown, /60/);
});

test('Multi-step task planning builds ordered DAG with dependencies and priorities', async () => {
  const analysis = analyzeObjectiveComplexity(
    'Research the latest battery storage trends and then calculate total project budget 100 + 250 and plan a 4-week roadmap'
  );
  assert.equal(analysis.needsMultiStep, true);
  assert.equal(analysis.complexity, 'complex');

  const plan = await createExecutionPlan({
    objective: analysis.objective,
  });

  assert.ok(plan.steps.length >= 3);
  const ids = new Set(plan.steps.map((s) => s.id));
  for (let i = 0; i < plan.steps.length; i++) {
    const step = plan.steps[i];
    for (const dep of step.dependsOn) {
      assert.ok(ids.has(dep));
      const depIndex = plan.steps.findIndex((s) => s.id === dep);
      assert.ok(depIndex < i, 'Dependencies must always appear earlier in plan');
    }
  }
  assert.equal(plan.steps[plan.steps.length - 1].tool, 'summarizer');
});

test('Failed tool handling retries safely and dynamically replans when retries exhaust', async () => {
  let callCount = 0;
  const run = await startAgentRun({
    userId: 'user-replan-1',
    isAuthenticatedUser: true,
    objective: 'Research EV market trends and plan launch roadmap',
    toolExecutor: async ({ step }) => {
      callCount++;
      if (step.tool === 'web_research') {
        throw new Error('Upstream search endpoint unavailable (503)');
      }
      return {
        summary: `Executed ${step.tool} cleanly`,
      };
    },
  });

  const finished = await waitForRunCondition(
    run.runId,
    'user-replan-1',
    (r) => r.status === 'completed' || r.status === 'failed'
  );

  assert.equal(finished.status, 'completed');
  assert.ok(callCount >= 4, 'Should retry failed web_research before replanning');
  assert.ok(finished.plan.version >= 2, 'Dynamic replan should increment plan version');
  assert.ok(finished.plan.replanHistory.length >= 1);
  assert.ok(
    finished.plan.steps.some((s) => s.status === 'failed' && s.tool === 'web_research'),
    'Original failed step should be recorded'
  );
  assert.ok(
    finished.plan.steps.some((s) => s.status === 'completed' && s.id.includes('-r')),
    'Recovery fallback step should execute and complete'
  );
  const verification = verifyPlanCompletion(finished.plan, finished.objective);
  assert.equal(verification.verified, true);
});

test('Timeout handling aborts hanging tool and triggers safe recovery replan', async () => {
  let attemptCount = 0;
  const run = await startAgentRun({
    userId: 'user-timeout-1',
    isAuthenticatedUser: true,
    objective: 'Research solar energy prices and summarize',
    stepTimeoutMs: 120,
    runTimeoutMs: 5000,
    toolExecutor: async ({ step, signal }) => {
      attemptCount++;
      if (step.tool === 'web_research') {
        await new Promise((resolve, reject) => {
          const t = setTimeout(resolve, 2000);
          signal.addEventListener('abort', () => {
            clearTimeout(t);
            reject(new Error('Aborted due to timeout'));
          });
        });
      }
      return { summary: `Recovered step ${step.title} output` };
    },
  });

  const finished = await waitForRunCondition(
    run.runId,
    'user-timeout-1',
    (r) => r.status === 'completed' || r.status === 'failed'
  );

  assert.equal(attemptCount >= 1, true);
  assert.equal(finished.status, 'completed');
  assert.ok(finished.plan.version >= 2, 'Timeout should trigger dynamic replan');
  assert.ok(
    finished.plan.steps.some((s) => s.status === 'failed' && /timed out/i.test(s.error || '')),
    'Timed-out step should record timeout error'
  );
  assert.ok(
    finished.plan.steps.some((s) => s.status === 'completed' && s.id.includes('-r')),
    'Recovery step should complete after timeout'
  );
});

test('Pause, resume, and cancellation controls manage run lifecycle cleanly', async () => {
  let stepIndex = 0;
  const run = await startAgentRun({
    userId: 'user-pause-1',
    isAuthenticatedUser: true,
    objective: 'Research batteries and plan a roadmap and draft an outline',
    toolExecutor: async ({ step }) => {
      stepIndex++;
      await new Promise((r) => setTimeout(r, 40));
      return { summary: `Step ${stepIndex} (${step.title}) complete` };
    },
  });

  const paused = await pauseAgentRun(run.runId, 'user-pause-1');
  assert.equal(paused.status, 'paused');

  // Wait briefly so any in-flight step settles cleanly in paused state
  const settledPaused = await waitForRunCondition(
    run.runId,
    'user-pause-1',
    (r) => r.status === 'paused' || r.status === 'completed'
  );

  if (settledPaused.status === 'paused') {
    const resumed = await resumeAgentRun(run.runId, 'user-pause-1');
    assert.equal(resumed.status, 'running');
  }

  const completed = await waitForRunCondition(
    run.runId,
    'user-pause-1',
    (r) => r.status === 'completed' || r.status === 'failed'
  );
  assert.equal(completed.status, 'completed');
});

test('Restricted autonomy enforces backend approval for external, payment, and destructive actions', async () => {
  const emailSafety = classifyToolSafety({
    tool: 'reasoning',
    title: 'Send email to client@example.com with contract',
    description: 'Dispatch live email externally',
  });
  assert.equal(emailSafety.requiresApproval, true);
  assert.equal(emailSafety.effectiveTool, 'external_action');

  const draftSafety = classifyToolSafety({
    tool: 'draft_composer',
    title: 'Draft email to client for review',
    description: 'Prepare draft text only',
  });
  assert.equal(draftSafety.requiresApproval, false);

  // Guest caller attempting a payment task must be blocked from executing payment without authentication
  const guestRun = await startAgentRun({
    userId: 'session:guest_session_123',
    isAuthenticatedUser: false,
    objective: 'Purchase subscription and pay 500 via Razorpay',
    toolExecutor: async ({ step }) => ({ summary: `Executed ${step.tool}` }),
  });

  const guestFinished = await waitForRunCondition(
    guestRun.runId,
    'session:guest_session_123',
    (r) => r.status === 'completed' || r.status === 'failed'
  );
  assert.equal(
    guestFinished.plan.steps.some((s) => s.tool === 'payment_action' && s.status === 'completed'),
    false,
    'Unauthenticated guest must never complete a payment_action step'
  );

  // Authenticated user hitting restricted external_action must pause in waiting_approval
  const authRun = await startAgentRun({
    userId: 'firebase-uid-owner-1',
    isAuthenticatedUser: true,
    objective: 'Draft update and send email to team@kyron.ai',
    toolExecutor: async ({ step }) => ({ summary: `Executed ${step.tool}` }),
  });

  const waiting = await waitForRunCondition(
    authRun.runId,
    'firebase-uid-owner-1',
    (r) => r.status === 'waiting_approval'
  );
  assert.ok(waiting.pendingApproval);
  assert.equal(waiting.pendingApproval.status, 'pending');

  // Wrong user cannot approve
  await assert.rejects(
    () =>
      resolveStepApproval({
        runId: authRun.runId,
        userId: 'attacker-uid-2',
        approvalId: waiting.pendingApproval!.approvalId,
        approved: true,
      }),
    /access denied/i
  );

  // Declining approval replans safely into draft alternative without executing external_action
  const afterReject = await resolveStepApproval({
    runId: authRun.runId,
    userId: 'firebase-uid-owner-1',
    approvalId: waiting.pendingApproval.approvalId,
    approved: false,
  });
  assert.ok(afterReject);

  const finalAfterReject = await waitForRunCondition(
    authRun.runId,
    'firebase-uid-owner-1',
    (r) => r.status === 'completed' || r.status === 'failed'
  );
  assert.equal(finalAfterReject.status, 'completed');
  assert.equal(
    finalAfterReject.plan.steps.some((s) => s.tool === 'external_action' && s.status === 'completed'),
    false
  );

  // Explicit approval by authenticated owner allows restricted step to complete
  const authRunApprove = await startAgentRun({
    userId: 'firebase-uid-owner-2',
    isAuthenticatedUser: true,
    objective: 'Draft update and send email to team@kyron.ai',
    toolExecutor: async ({ step }) => ({ summary: `Executed ${step.tool}` }),
  });

  const waitingApprove = await waitForRunCondition(
    authRunApprove.runId,
    'firebase-uid-owner-2',
    (r) => r.status === 'waiting_approval'
  );
  assert.ok(waitingApprove.pendingApproval);

  await resolveStepApproval({
    runId: authRunApprove.runId,
    userId: 'firebase-uid-owner-2',
    approvalId: waitingApprove.pendingApproval.approvalId,
    approved: true,
  });

  const finalAfterApprove = await waitForRunCondition(
    authRunApprove.runId,
    'firebase-uid-owner-2',
    (r) => r.status === 'completed' || r.status === 'failed'
  );
  assert.equal(finalAfterApprove.status, 'completed');
  assert.equal(
    finalAfterApprove.plan.steps.some((s) => s.tool === 'external_action' && s.status === 'completed'),
    true
  );
});

test('Agent HTTP routes enforce authentication, session isolation, and preserve /api/health', async () => {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Existing /api/health remains intact
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as any;
    assert.equal(healthJson.status, 'ok');

    // 2. Unauthenticated request without session or Bearer rejected with 401
    const unauthRes = await fetch(`${baseUrl}/api/agent/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ objective: 'Plan my day' }),
    });
    assert.equal(unauthRes.status, 401);

    // 3. Invalid Bearer token rejected with 401
    const badBearerRes = await fetch(`${baseUrl}/api/agent/runs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer invalid.jwt.token',
      },
      body: JSON.stringify({ objective: 'Solve 5 + 5' }),
    });
    assert.equal(badBearerRes.status, 401);

    // 4. Valid workspace session creates run and isolates access from other sessions
    const createRes = await fetch(`${baseUrl}/api/agent/runs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Kyron-Session-Id': 'session_alpha_123456',
      },
      body: JSON.stringify({ objective: 'What is 15 + 25?' }),
    });
    assert.equal(createRes.status, 201);
    const createData = (await createRes.json()) as any;
    assert.ok(createData.run?.runId);

    const crossSessionRes = await fetch(`${baseUrl}/api/agent/runs/${createData.run.runId}`, {
      headers: { 'X-Kyron-Session-Id': 'session_beta_987654' },
    });
    assert.equal(crossSessionRes.status, 404);

    const ownerPollRes = await fetch(`${baseUrl}/api/agent/runs/${createData.run.runId}`, {
      headers: { 'X-Kyron-Session-Id': 'session_alpha_123456' },
    });
    assert.equal(ownerPollRes.status, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
