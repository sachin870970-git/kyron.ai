import crypto from 'crypto';
import type { GoogleGenAI } from '@google/genai';
import { getAdminFirestore, isFirestoreMarkedUnavailable, markFirestoreAvailability } from '../lib/firebase-admin.ts';
import { quotaManager } from '../utils/server-quota-manager.ts';
import {
  DEFAULT_AGENT_MAX_ITERATIONS,
  DEFAULT_RUN_TIMEOUT_MS,
  MAX_AGENT_ITERATIONS_CAP,
  type AgentExecutionLogEntry,
  type AgentFinalReport,
  type AgentPhase,
  type AgentRunState,
  type AgentStreamEvent,
  type AgentTaskStep,
} from './agent-types.ts';
import { evaluateToolPermission } from './permission-guard.ts';
import {
  createExecutionPlan,
  replanAfterFailure,
  selectExecutableStepsBatch,
  verifyPlanCompletion,
  type LlmPlannerCaller,
} from './task-planner.ts';
import { retrieveRelevantMemories, saveOrResolveMemory } from './memory-engine.ts';
import { executeRegisteredTool, ToolApprovalRequiredError } from './tool-registry.ts';

export interface ToolExecutionContext {
  run: AgentRunState;
  step: AgentTaskStep;
  priorOutputs: Array<{ stepId: string; title: string; outputSummary: string }>;
  signal: AbortSignal;
}

export interface ToolExecutionOutput {
  summary: string;
  data?: Record<string, unknown>;
}

export type AgentToolExecutor = (ctx: ToolExecutionContext) => Promise<ToolExecutionOutput>;

export interface StartAgentRunOptions {
  userId: string;
  isAuthenticatedUser: boolean;
  objective: string;
  conversationContext?: Array<{ role: string; content: string }>;
  preferredModel?: string;
  maxIterations?: number;
  runTimeoutMs?: number;
  stepTimeoutMs?: number;
  aiClient?: GoogleGenAI | null;
  toolExecutor?: AgentToolExecutor;
  llmPlanner?: LlmPlannerCaller;
  autoExecute?: boolean;
}

type RunListener = (event: AgentStreamEvent) => void;

const memRuns = new Map<string, AgentRunState>();
const activeControllers = new Map<string, AbortController>();
const activeExecutors = new Map<string, AgentToolExecutor>();
const activePlanners = new Map<string, LlmPlannerCaller | undefined>();
const runSubscribers = new Map<string, Set<RunListener>>();

const MAX_LOGS_PER_RUN = 120;

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown error');
  return raw.replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_KEY]').slice(0, 400);
}

async function runWithAbortTimeout<T>(
  work: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  parentSignal?: AbortSignal,
  label: string = 'Step execution'
): Promise<T> {
  const controller = new AbortController();

  if (parentSignal?.aborted) {
    throw new Error('Cancelled by user');
  }

  const onParentAbort = () => controller.abort();
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });

  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(`${label} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

function appendLog(
  run: AgentRunState,
  phase: AgentPhase,
  level: AgentExecutionLogEntry['level'],
  message: string,
  stepId?: string,
  metadata?: Record<string, unknown>
) {
  const entry: AgentExecutionLogEntry = {
    id: `log_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    timestamp: Date.now(),
    phase,
    level,
    stepId,
    message: message.slice(0, 500),
    metadata,
  };
  run.logs.push(entry);
  if (run.logs.length > MAX_LOGS_PER_RUN) {
    run.logs = run.logs.slice(-MAX_LOGS_PER_RUN);
  }
  run.updatedAt = Date.now();
  emitRunEvent(run.runId, 'log', entry);
}

function computeProgressPct(run: AgentRunState): number {
  const steps = run.plan.steps;
  if (steps.length === 0) return run.status === 'completed' ? 100 : 0;
  const resolved = steps.filter(
    (s) => s.status === 'completed' || s.status === 'skipped' || s.status === 'failed'
  ).length;
  if (run.status === 'completed') return 100;
  return Math.min(95, Math.round((resolved / steps.length) * 90) + (run.currentPhase === 'VERIFY' ? 5 : 0));
}

function emitRunEvent(runId: string, type: AgentStreamEvent['type'], data: unknown) {
  const subs = runSubscribers.get(runId);
  if (!subs || subs.size === 0) return;
  const evt: AgentStreamEvent = {
    type,
    runId,
    timestamp: Date.now(),
    data,
  };
  for (const listener of subs) {
    try {
      listener(evt);
    } catch {
      // Isolate broken stream listener
    }
  }
}

async function persistRunState(run: AgentRunState): Promise<void> {
  memRuns.set(run.runId, structuredClone(run));
  if (isFirestoreMarkedUnavailable()) return;
  const db = getAdminFirestore();
  if (!db) return;

  try {
    const cleanSnapshot = JSON.parse(JSON.stringify(run));
    await db.collection('agent_runs').doc(run.runId).set(cleanSnapshot, { merge: true });
    markFirestoreAvailability(true);
  } catch (err: any) {
    const msg = err?.message || String(err);
    if (
      msg.includes('Could not load the default credentials') ||
      msg.includes('UNAUTHENTICATED') ||
      msg.includes('PERMISSION_DENIED') ||
      msg.includes('Unable to detect a Project Id')
    ) {
      markFirestoreAvailability(false);
    }
  }
}

async function loadRunState(runId: string): Promise<AgentRunState | null> {
  const mem = memRuns.get(runId);
  if (mem) return mem;
  if (isFirestoreMarkedUnavailable()) return null;

  const db = getAdminFirestore();
  if (!db) return null;

  try {
    const snap = await db.collection('agent_runs').doc(runId).get();
    if (!snap.exists) return null;
    const data = snap.data() as AgentRunState;
    memRuns.set(runId, data);
    return data;
  } catch {
    return null;
  }
}

export function createGeminiLlmCaller(
  aiClient?: GoogleGenAI | null,
  preferredModel?: string
): LlmPlannerCaller | undefined {
  if (!aiClient || !process.env.GEMINI_API_KEY) return undefined;

  return async (prompt: string, systemInstruction: string): Promise<string> => {
    const candidates = quotaManager.getEligibleModels([
      preferredModel || 'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3-flash-preview',
    ]);

    let lastErr: unknown = null;
    for (const model of candidates) {
      try {
        const resp = await aiClient.models.generateContent({
          model,
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
          },
        });
        if (resp.text) return resp.text;
      } catch (err: any) {
        lastErr = err;
        const cls = quotaManager.classifyError(err);
        if (cls.is429) {
          quotaManager.markModelExhausted(model, cls.isDailyQuota, cls.retryDelayMs);
        }
      }
    }
    throw lastErr || new Error('LLM planner call returned empty output');
  };
}

/**
 * Default server-side safe tool executor powered by KYRON's Phase 3 Modular Tool Registry & Gemini Native Function Calling.
 */
export function createDefaultToolExecutor(
  aiClient?: GoogleGenAI | null,
  preferredModel?: string
): AgentToolExecutor {
  return async ({ run, step, priorOutputs, signal }): Promise<ToolExecutionOutput> => {
    if (signal.aborted) {
      throw new Error('Aborted before execution');
    }

    const result = await executeRegisteredTool({
      toolId: step.tool,
      input: step.toolInput || { query: run.objective },
      context: {
        userId: run.userId,
        isAuthenticatedUser: run.isAuthenticatedUser,
        runId: run.runId,
        objective: run.objective,
        language: run.language,
        priorOutputs,
        approvedByUser: step.approvedByUser,
        stepTitle: step.title,
        stepDescription: step.description,
        preferredModel,
        aiClient,
        signal,
      },
      maxRetries: 0, // Retries & dynamic replanning are coordinated cleanly by executeRunLoop
    });

    const selectedTools = Array.isArray((result.data as any)?.selectedTools)
      ? ((result.data as any).selectedTools as string[])
      : [step.tool];

    return {
      summary: result.summary,
      data: {
        ...(result.data || {}),
        citations: result.citations || [],
        toolSource: result.source,
        selectedTools,
      },
    };
  };
}

function buildFinalReportMarkdown(run: AgentRunState): string {
  const completedSteps = run.plan.steps.filter((s) => s.status === 'completed');
  const summarizerStep = [...completedSteps].reverse().find((s) => s.tool === 'summarizer');
  const primaryDeliverable =
    summarizerStep?.outputSummary ||
    completedSteps[completedSteps.length - 1]?.outputSummary ||
    'No completed step output generated.';

  const stepBulletLines = run.plan.steps
    .map((s) => {
      const icon =
        s.status === 'completed'
          ? '✅'
          : s.status === 'skipped'
          ? '⏭️'
          : s.status === 'failed'
          ? '❌'
          : s.status === 'cancelled'
          ? '🛑'
          : '⏳';
      const dur = typeof s.durationMs === 'number' ? ` (${s.durationMs}ms)` : '';
      return `- ${icon} **${s.title}** [${s.tool}] — \`${s.status}\`${dur}`;
    })
    .join('\n');

  const verificationLine = run.finalReport?.verification
    ? `${run.finalReport.verification.verified ? 'Verified' : 'Partial'} (${run.finalReport.verification.score}%)`
    : 'Checked';

  return `${primaryDeliverable}

---

### Agent Execution Summary
- **Status:** \`${run.status}\` | **Verification:** ${verificationLine} | **Plan Version:** v${run.plan.version}
${stepBulletLines}`;
}

async function executeRunLoop(runId: string): Promise<void> {
  const run = memRuns.get(runId);
  if (!run) return;

  const controller = new AbortController();
  activeControllers.set(runId, controller);

  const executor = activeExecutors.get(runId) || createDefaultToolExecutor();
  const plannerCaller = activePlanners.get(runId);

  const setPhase = (phase: AgentPhase) => {
    run.currentPhase = phase;
    run.progressPct = computeProgressPct(run);
    run.updatedAt = Date.now();
    emitRunEvent(runId, 'phase', { phase, progressPct: run.progressPct, iteration: run.iteration });
  };

  try {
    if (run.status === 'planning' || run.status === 'paused') {
      run.status = 'running';
      emitRunEvent(runId, 'status', { status: run.status });
    }

    const loopDeadline = Date.now() + run.runTimeoutMs;

    while (run.status === 'running') {
      if (controller.signal.aborted) {
        run.status = 'cancelled';
        break;
      }

      if (Date.now() > loopDeadline) {
        run.status = 'failed';
        run.error = `Agent run exceeded overall timeout of ${run.runTimeoutMs}ms.`;
        appendLog(run, 'OBSERVE', 'error', run.error);
        break;
      }

      if (run.iteration >= run.maxIterations) {
        run.status = 'failed';
        run.error = `Safety iteration limit reached (${run.maxIterations} iterations).`;
        appendLog(run, 'OBSERVE', 'error', run.error);
        break;
      }

      // SELECT_TOOL phase
      setPhase('SELECT_TOOL');
      const batch = selectExecutableStepsBatch(run.plan, 3);

      if (batch.length === 0) {
        // Check if any step is still waiting approval or paused
        const waitingStep = run.plan.steps.find((s) => s.status === 'waiting_approval');
        if (waitingStep) {
          run.status = 'waiting_approval';
          emitRunEvent(runId, 'status', { status: run.status });
          await persistRunState(run);
          return;
        }
        break; // No pending executable steps left -> proceed to VERIFY
      }

      run.iteration += 1;
      run.currentStepId = batch[0].id;

      // Backend Restricted Autonomy Gate (never bypassed)
      let approvalInterrupted = false;
      for (const candidateStep of batch) {
        const perm = evaluateToolPermission({
          toolId: candidateStep.tool,
          title: candidateStep.title,
          description: candidateStep.description,
          toolInput: candidateStep.toolInput,
          isAuthenticatedUser: run.isAuthenticatedUser,
          approvedByUser: candidateStep.approvedByUser,
        });

        if (perm.requiresApproval || candidateStep.requiresApproval) {
          candidateStep.requiresApproval = true;
          candidateStep.safetyLevel = 'requires_approval';
          candidateStep.actionPreview = perm.actionPreview;

          // Strict guest account protection: sensitive tools or API writes require authenticated user
          if (!run.isAuthenticatedUser && candidateStep.tool !== 'external_action') {
            const reason =
              perm.reason || 'Sign in required before authorizing financial, destructive, API write, or security actions.';
            appendLog(run, 'SELECT_TOOL', 'warn', reason, candidateStep.id);
            const { updatedPlan, recoveryNote } = await replanAfterFailure({
              plan: run.plan,
              failedStep: candidateStep,
              failureReason: reason,
              wasRejectedByUser: true,
              llmCaller: plannerCaller,
            });
            run.plan = updatedPlan;
            appendLog(run, 'PLAN', 'info', recoveryNote, candidateStep.id);
            emitRunEvent(runId, 'plan', run.plan);
            await persistRunState(run);
            approvalInterrupted = true;
            break;
          }

          if (candidateStep.approvedByUser !== true) {
            candidateStep.status = 'waiting_approval';
            run.status = 'waiting_approval';
            run.pendingApproval = {
              approvalId: `appr_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
              stepId: candidateStep.id,
              stepTitle: candidateStep.title,
              tool: candidateStep.tool,
              actionSummary: perm.actionPreview.summary || candidateStep.description,
              riskReason: perm.reason || candidateStep.approvalReason || 'Explicit approval required.',
              actionPreview: perm.actionPreview,
              requestedAt: Date.now(),
              status: 'pending',
            };
            appendLog(
              run,
              'SELECT_TOOL',
              'warn',
              `Paused for user approval before executing restricted step "${candidateStep.title}".`,
              candidateStep.id
            );
            emitRunEvent(runId, 'step_update', candidateStep);
            emitRunEvent(runId, 'approval_required', run.pendingApproval);
            emitRunEvent(runId, 'status', { status: run.status });
            await persistRunState(run);
            return;
          }
        }
      }

      if (approvalInterrupted) {
        continue;
      }

      // Snapshot prior completed step outputs before executing current parallel/sequential batch
      const priorOutputs = run.plan.steps
        .filter((s) => s.status === 'completed' && s.outputSummary)
        .map((s) => ({
          stepId: s.id,
          title: s.title,
          outputSummary: s.outputSummary || '',
        }));

      const executionMode: 'parallel' | 'sequential' = batch.length > 1 ? 'parallel' : 'sequential';

      // EXECUTE phase
      setPhase('EXECUTE');
      for (const step of batch) {
        step.status = 'running';
        step.executionMode = executionMode;
        step.startedAt = Date.now();
        step.attempts += 1;
        step.selectedTools = step.selectedTools?.length ? step.selectedTools : [step.tool];
        appendLog(
          run,
          'EXECUTE',
          'info',
          `Executing "${step.title}" [${executionMode}] with tool [${step.tool}] (attempt ${step.attempts}/${step.maxRetries + 1}).`,
          step.id
        );
        emitRunEvent(runId, 'step_update', step);
      }
      await persistRunState(run);

      const settledBatch = await Promise.allSettled(
        batch.map(async (step) => {
          const result = await runWithAbortTimeout(
            (stepSignal) =>
              executor({
                run,
                step,
                priorOutputs,
                signal: stepSignal,
              }),
            step.timeoutMs,
            controller.signal,
            `Step "${step.title}"`
          );
          return { step, result };
        })
      );

      // OBSERVE phase across settled steps
      setPhase('OBSERVE');
      let retryWaitMs = 0;
      let dynamicApprovalRequested = false;

      for (let i = 0; i < settledBatch.length; i++) {
        const outcome = settledBatch[i];
        const step = batch[i];

        if (outcome.status === 'fulfilled') {
          const { result } = outcome.value;
          if (controller.signal.aborted || (run.status as string) === 'cancelled') {
            step.status = 'cancelled';
            step.completedAt = Date.now();
            step.durationMs = step.completedAt - (step.startedAt || step.completedAt);
            run.status = 'cancelled';
            emitRunEvent(runId, 'step_update', step);
            continue;
          }

          step.status = 'completed';
          step.completedAt = Date.now();
          step.durationMs = step.completedAt - (step.startedAt || step.completedAt);
          step.outputSummary = result.summary;
          step.outputData = result.data;
          if (Array.isArray((result.data as any)?.selectedTools)) {
            step.selectedTools = (result.data as any).selectedTools;
          }
          step.error = undefined;
          step.verificationNote = 'Output captured & normalized cleanly.';
          run.progressPct = computeProgressPct(run);

          appendLog(
            run,
            'OBSERVE',
            'success',
            `Completed "${step.title}" [${executionMode}] in ${step.durationMs}ms.`,
            step.id
          );
          emitRunEvent(runId, 'step_update', step);
        } else {
          const rawReason = outcome.reason;

          // Handle dynamic tool-call escalation requesting a restricted action (Gemini Function Calling safety gate)
          if (rawReason instanceof ToolApprovalRequiredError) {
            step.tool = rawReason.toolId;
            step.toolInput = rawReason.toolInput;
            step.requiresApproval = true;
            step.safetyLevel = 'requires_approval';
            step.actionPreview = rawReason.actionPreview;
            step.status = 'waiting_approval';
            step.attempts = Math.max(0, step.attempts - 1);
            run.status = 'waiting_approval';
            run.pendingApproval = {
              approvalId: `appr_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
              stepId: step.id,
              stepTitle: step.title,
              tool: rawReason.toolId,
              actionSummary: rawReason.actionPreview.summary,
              riskReason: rawReason.message,
              actionPreview: rawReason.actionPreview,
              requestedAt: Date.now(),
              status: 'pending',
            };
            appendLog(
              run,
              'SELECT_TOOL',
              'warn',
              `Model requested restricted tool [${rawReason.toolId}]; paused for user approval.`,
              step.id
            );
            emitRunEvent(runId, 'step_update', step);
            emitRunEvent(runId, 'approval_required', run.pendingApproval);
            emitRunEvent(runId, 'status', { status: run.status });
            dynamicApprovalRequested = true;
            continue;
          }

          const errMsg = sanitizeErrorMessage(rawReason);
          const isCancelled = controller.signal.aborted || /cancel/i.test(errMsg);

          if (isCancelled) {
            step.status = 'cancelled';
            step.completedAt = Date.now();
            step.error = 'Cancelled by user';
            run.status = 'cancelled';
            emitRunEvent(runId, 'step_update', step);
            appendLog(run, 'OBSERVE', 'warn', `Step "${step.title}" cancelled.`, step.id);
            continue;
          }

          const isTimeout = /timed out/i.test(errMsg);
          const canRetry = !isTimeout && step.attempts <= step.maxRetries;

          if (canRetry) {
            step.status = 'pending';
            step.error = errMsg;
            retryWaitMs = Math.max(retryWaitMs, 180 * step.attempts);
            appendLog(
              run,
              'OBSERVE',
              'warn',
              `Step "${step.title}" failed (${errMsg}). Retrying safely (${step.attempts}/${step.maxRetries})...`,
              step.id
            );
            emitRunEvent(runId, 'step_update', step);
            continue;
          }

          // Retries exhausted or timed out -> Dynamic Replanning!
          appendLog(
            run,
            'OBSERVE',
            'error',
            `Step "${step.title}" failed after ${step.attempts} attempt(s): ${errMsg}. Initiating dynamic replan...`,
            step.id
          );

          const { updatedPlan, recoveryNote } = await replanAfterFailure({
            plan: run.plan,
            failedStep: step,
            failureReason: errMsg,
            llmCaller: plannerCaller,
          });
          run.plan = updatedPlan;
          appendLog(run, 'PLAN', 'info', recoveryNote, step.id);
          emitRunEvent(runId, 'plan', run.plan);
        }
      }

      await persistRunState(run);

      if ((run.status as string) === 'cancelled') {
        break;
      }

      if (dynamicApprovalRequested) {
        return;
      }

      // Cooperative yield check for Pause
      if ((run.status as string) === 'paused') {
        appendLog(run, 'OBSERVE', 'warn', 'Execution paused by user.', batch[0].id);
        emitRunEvent(runId, 'status', { status: 'paused' });
        await persistRunState(run);
        return;
      }

      if (retryWaitMs > 0) {
        await new Promise((r) => setTimeout(r, retryWaitMs));
      }
    }

    // Cancel check before verify
    if (run.status === 'cancelled') {
      for (const s of run.plan.steps) {
        if (s.status === 'pending' || s.status === 'running' || s.status === 'waiting_approval') {
          s.status = 'cancelled';
        }
      }
      run.currentStepId = null;
      run.completedAt = Date.now();
      run.progressPct = computeProgressPct(run);
      const verification = verifyPlanCompletion(run.plan, run.objective);
      run.finalReport = {
        objective: run.objective,
        status: 'cancelled',
        summaryMarkdown: buildFinalReportMarkdown(run),
        stepsCompleted: run.plan.steps.filter((s) => s.status === 'completed').length,
        stepsTotal: run.plan.steps.length,
        stepsSkippedOrFailed: run.plan.steps.filter((s) => s.status === 'failed' || s.status === 'skipped').length,
        replansCount: run.plan.replanHistory.length,
        durationMs: run.completedAt - run.createdAt,
        verification,
        generatedAt: run.completedAt,
      };
      appendLog(run, 'COMPLETE', 'warn', 'Agent run cancelled by user.');
      emitRunEvent(runId, 'report', run.finalReport);
      emitRunEvent(runId, 'status', { status: 'cancelled' });
      emitRunEvent(runId, 'done', run);
      await persistRunState(run);
      return;
    }

    // VERIFY phase
    run.status = 'verifying';
    setPhase('VERIFY');
    const verification = verifyPlanCompletion(run.plan, run.objective);
    appendLog(
      run,
      'VERIFY',
      verification.verified ? 'success' : 'warn',
      verification.summary
    );

    // COMPLETE phase
    const anyCompleted = run.plan.steps.some((s) => s.status === 'completed');
    const finalStatus = run.error && !anyCompleted ? 'failed' : anyCompleted ? 'completed' : 'failed';
    run.status = finalStatus;
    run.currentPhase = 'COMPLETE';
    run.currentStepId = null;
    run.completedAt = Date.now();
    run.progressPct = finalStatus === 'completed' ? 100 : computeProgressPct(run);

    const draftReport: AgentFinalReport = {
      objective: run.objective,
      status: finalStatus,
      summaryMarkdown: '',
      stepsCompleted: run.plan.steps.filter((s) => s.status === 'completed').length,
      stepsTotal: run.plan.steps.length,
      stepsSkippedOrFailed: run.plan.steps.filter((s) => s.status === 'failed' || s.status === 'skipped').length,
      replansCount: run.plan.replanHistory.length,
      durationMs: run.completedAt - run.createdAt,
      verification,
      generatedAt: run.completedAt,
    };
    run.finalReport = draftReport;
    draftReport.summaryMarkdown = buildFinalReportMarkdown(run);

    appendLog(
      run,
      'COMPLETE',
      finalStatus === 'completed' ? 'success' : 'error',
      `Execution finished with status "${finalStatus}" (${draftReport.stepsCompleted}/${draftReport.stepsTotal} steps completed).`
    );

    if (finalStatus === 'completed' && run.objective.length >= 12) {
      void saveOrResolveMemory({
        userId: run.userId,
        content: `Completed agent task: ${run.objective.slice(0, 180)}`,
        memoryType: 'project_task',
        category: 'projects',
        importance: 6,
        sourceMode: 'agent',
      }).catch(() => {});
    }

    emitRunEvent(runId, 'report', run.finalReport);
    emitRunEvent(runId, 'status', { status: run.status, progressPct: run.progressPct });
    emitRunEvent(runId, 'done', run);
    await persistRunState(run);
  } catch (err: unknown) {
    run.status = 'failed';
    run.error = sanitizeErrorMessage(err);
    run.completedAt = Date.now();
    appendLog(run, 'COMPLETE', 'error', `Orchestrator error: ${run.error}`);
    emitRunEvent(runId, 'error', { error: run.error });
    emitRunEvent(runId, 'done', run);
    await persistRunState(run);
  } finally {
    activeControllers.delete(runId);
  }
}

export async function startAgentRun(options: StartAgentRunOptions): Promise<AgentRunState> {
  const cleanObjective = (options.objective || '').trim();
  if (!cleanObjective) {
    throw new Error('Objective is required to start an agent task.');
  }

  const runId = `run_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const llmPlanner = options.llmPlanner ?? createGeminiLlmCaller(options.aiClient, options.preferredModel);
  const toolExecutor = options.toolExecutor ?? createDefaultToolExecutor(options.aiClient, options.preferredModel);

  const memoryLookup = await retrieveRelevantMemories({
    userId: options.userId,
    query: cleanObjective,
    mode: 'agent',
    isAgent: true,
    limit: 5,
  }).catch(() => ({ items: [], promptBlock: '', totalConsidered: 0, memoryEnabled: false }));

  const enrichedContext = [
    ...(memoryLookup.promptBlock ? [{ role: 'system', content: memoryLookup.promptBlock }] : []),
    ...(options.conversationContext || []),
  ];

  const plan = await createExecutionPlan({
    objective: cleanObjective,
    conversationContext: enrichedContext,
    memoryContextBlock: memoryLookup.promptBlock || undefined,
    llmCaller: llmPlanner,
  });

  if (typeof options.stepTimeoutMs === 'number' && options.stepTimeoutMs >= 50) {
    for (const s of plan.steps) {
      s.timeoutMs = options.stepTimeoutMs;
    }
  }

  const maxIterations = Math.min(
    MAX_AGENT_ITERATIONS_CAP,
    Math.max(1, options.maxIterations ?? DEFAULT_AGENT_MAX_ITERATIONS)
  );
  const runTimeoutMs = Math.min(180000, Math.max(2000, options.runTimeoutMs ?? DEFAULT_RUN_TIMEOUT_MS));
  const now = Date.now();

  const run: AgentRunState = {
    runId,
    userId: options.userId,
    isAuthenticatedUser: options.isAuthenticatedUser,
    objective: cleanObjective,
    language: plan.language,
    status: 'planning',
    currentPhase: 'PLAN',
    currentStepId: null,
    iteration: 0,
    maxIterations,
    runTimeoutMs,
    progressPct: 10,
    plan,
    pendingApproval: null,
    logs: [],
    createdAt: now,
    updatedAt: now,
  };

  appendLog(run, 'UNDERSTAND', 'info', `Analyzed ${plan.complexity} objective in ${plan.language}.`);
  if (memoryLookup.items.length > 0) {
    appendLog(
      run,
      'UNDERSTAND',
      'info',
      `Recalled ${memoryLookup.items.length} relevant personal memory record(s) for user context.`
    );
  }
  appendLog(run, 'PLAN', 'info', `Created plan v${plan.version} with ${plan.steps.length} step(s).`);

  memRuns.set(runId, run);
  activeExecutors.set(runId, toolExecutor);
  activePlanners.set(runId, llmPlanner);
  await persistRunState(run);

  if (options.autoExecute !== false) {
    void executeRunLoop(runId);
  }

  return structuredClone(run);
}

export async function getAgentRun(runId: string, userId: string): Promise<AgentRunState | null> {
  const run = await loadRunState(runId);
  if (!run || run.userId !== userId) return null;
  return structuredClone(run);
}

export async function listAgentRuns(userId: string, limit: number = 20): Promise<AgentRunState[]> {
  const results = Array.from(memRuns.values())
    .filter((r) => r.userId === userId)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, limit)
    .map((r) => structuredClone(r));

  if (results.length > 0 || isFirestoreMarkedUnavailable()) {
    return results;
  }

  const db = getAdminFirestore();
  if (!db) return results;

  try {
    const snap = await db
      .collection('agent_runs')
      .where('userId', '==', userId)
      .orderBy('updatedAt', 'desc')
      .limit(limit)
      .get();
    return snap.docs.map((d) => {
      const data = d.data() as AgentRunState;
      memRuns.set(data.runId, data);
      return data;
    });
  } catch {
    return results;
  }
}

export async function pauseAgentRun(runId: string, userId: string): Promise<AgentRunState> {
  const run = await loadRunState(runId);
  if (!run || run.userId !== userId) {
    throw new Error('Agent run not found or access denied.');
  }
  if (run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled') {
    return structuredClone(run);
  }
  run.status = 'paused';
  appendLog(run, run.currentPhase, 'warn', 'Pause requested by user.');
  emitRunEvent(runId, 'status', { status: 'paused' });
  await persistRunState(run);
  return structuredClone(run);
}

export async function resumeAgentRun(runId: string, userId: string): Promise<AgentRunState> {
  const run = await loadRunState(runId);
  if (!run || run.userId !== userId) {
    throw new Error('Agent run not found or access denied.');
  }
  if (run.status === 'waiting_approval') {
    throw new Error('This task is waiting for explicit step approval before it can resume.');
  }
  if (run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled') {
    return structuredClone(run);
  }
  if (run.status === 'running' && activeControllers.has(runId)) {
    return structuredClone(run);
  }

  run.status = 'running';
  appendLog(run, run.currentPhase, 'info', 'Execution resumed by user.');
  emitRunEvent(runId, 'status', { status: 'running' });
  await persistRunState(run);

  if (!activeControllers.has(runId)) {
    void executeRunLoop(runId);
  }
  return structuredClone(run);
}

export async function cancelAgentRun(runId: string, userId: string): Promise<AgentRunState> {
  const run = await loadRunState(runId);
  if (!run || run.userId !== userId) {
    throw new Error('Agent run not found or access denied.');
  }
  if (run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled') {
    return structuredClone(run);
  }

  run.status = 'cancelled';
  const controller = activeControllers.get(runId);
  if (controller) {
    controller.abort();
  } else {
    // Run was idle (paused or waiting_approval): finalize cancellation immediately
    for (const s of run.plan.steps) {
      if (s.status === 'pending' || s.status === 'running' || s.status === 'waiting_approval') {
        s.status = 'cancelled';
      }
    }
    if (run.pendingApproval && run.pendingApproval.status === 'pending') {
      run.pendingApproval.status = 'rejected';
      run.pendingApproval.resolvedAt = Date.now();
    }
    run.completedAt = Date.now();
    run.progressPct = computeProgressPct(run);
    const verification = verifyPlanCompletion(run.plan, run.objective);
    run.finalReport = {
      objective: run.objective,
      status: 'cancelled',
      summaryMarkdown: buildFinalReportMarkdown(run),
      stepsCompleted: run.plan.steps.filter((s) => s.status === 'completed').length,
      stepsTotal: run.plan.steps.length,
      stepsSkippedOrFailed: run.plan.steps.filter((s) => s.status === 'failed' || s.status === 'skipped').length,
      replansCount: run.plan.replanHistory.length,
      durationMs: run.completedAt - run.createdAt,
      verification,
      generatedAt: run.completedAt,
    };
    appendLog(run, 'COMPLETE', 'warn', 'Agent run cancelled by user.');
    emitRunEvent(runId, 'report', run.finalReport);
    emitRunEvent(runId, 'status', { status: 'cancelled' });
    emitRunEvent(runId, 'done', run);
  }

  await persistRunState(run);
  return structuredClone(run);
}

export async function resolveStepApproval(params: {
  runId: string;
  userId: string;
  approvalId: string;
  approved: boolean;
}): Promise<AgentRunState> {
  const run = await loadRunState(params.runId);
  if (!run || run.userId !== params.userId) {
    throw new Error('Agent run not found or access denied.');
  }
  if (run.status !== 'waiting_approval' || !run.pendingApproval) {
    throw new Error('No pending approval found for this agent run.');
  }
  if (run.pendingApproval.approvalId !== params.approvalId) {
    throw new Error('Invalid or expired approval ID.');
  }

  const targetStep = run.plan.steps.find((s) => s.id === run.pendingApproval?.stepId);
  if (!targetStep) {
    throw new Error('Target step for approval no longer exists.');
  }

  run.pendingApproval.status = params.approved ? 'approved' : 'rejected';
  run.pendingApproval.resolvedAt = Date.now();
  run.pendingApproval.resolvedByUid = params.userId;

  if (params.approved) {
    if (!run.isAuthenticatedUser && targetStep.tool !== 'external_action') {
      throw new Error('Authentication required to approve sensitive or financial actions.');
    }
    targetStep.approvedByUser = true;
    targetStep.status = 'pending';
    run.pendingApproval = null;
    run.status = 'running';
    appendLog(
      run,
      'SELECT_TOOL',
      'success',
      `User explicitly approved restricted step "${targetStep.title}". Resuming execution.`,
      targetStep.id
    );
  } else {
    const plannerCaller = activePlanners.get(run.runId);
    const { updatedPlan, recoveryNote } = await replanAfterFailure({
      plan: run.plan,
      failedStep: targetStep,
      failureReason: 'Restricted action rejected by user authorization policy.',
      wasRejectedByUser: true,
      llmCaller: plannerCaller,
    });
    run.plan = updatedPlan;
    run.pendingApproval = null;
    run.status = 'running';
    appendLog(
      run,
      'PLAN',
      'warn',
      `User declined restricted step "${targetStep.title}". ${recoveryNote}`,
      targetStep.id
    );
    emitRunEvent(run.runId, 'plan', run.plan);
  }

  emitRunEvent(run.runId, 'status', { status: run.status });
  await persistRunState(run);

  if (!activeControllers.has(run.runId)) {
    void executeRunLoop(run.runId);
  }

  return structuredClone(run);
}

export function subscribeToAgentRun(
  runId: string,
  userId: string,
  listener: RunListener
): (() => void) | null {
  const run = memRuns.get(runId);
  if (!run || run.userId !== userId) return null;

  let subs = runSubscribers.get(runId);
  if (!subs) {
    subs = new Set<RunListener>();
    runSubscribers.set(runId, subs);
  }
  subs.add(listener);

  // Send immediate snapshot
  listener({
    type: 'snapshot',
    runId,
    timestamp: Date.now(),
    data: structuredClone(run),
  });

  if (run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled') {
    listener({
      type: 'done',
      runId,
      timestamp: Date.now(),
      data: structuredClone(run),
    });
  }

  return () => {
    subs?.delete(listener);
    if (subs && subs.size === 0) {
      runSubscribers.delete(runId);
    }
  };
}
