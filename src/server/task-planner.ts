import crypto from 'crypto';
import { detectPromptLanguage } from '../utils/language-detector.ts';
import {
  ALLOWED_AUTO_TOOLS,
  APPROVAL_REQUIRED_TOOLS,
  DEFAULT_STEP_TIMEOUT_MS,
  type AgentExecutionPlan,
  type AgentTaskStep,
  type AgentToolId,
  type AgentVerificationCheck,
  type AgentVerificationResult,
  type TaskComplexity,
  type TaskPriority,
  type ToolSafetyLevel,
} from './agent-types.ts';

export interface ObjectiveAnalysis {
  objective: string;
  language: 'english' | 'hindi' | 'hinglish';
  complexity: TaskComplexity;
  needsMultiStep: boolean;
  detectedCapabilities: AgentToolId[];
  hasRestrictedIntent: boolean;
}

export type LlmPlannerCaller = (prompt: string, systemInstruction: string) => Promise<string>;

const PRIORITY_RANK: Record<TaskPriority, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

const VALID_TOOLS = new Set<AgentToolId>([...ALLOWED_AUTO_TOOLS, ...APPROVAL_REQUIRED_TOOLS]);

function normalizeToolId(raw: unknown): AgentToolId {
  if (typeof raw === 'string' && VALID_TOOLS.has(raw as AgentToolId)) {
    return raw as AgentToolId;
  }
  return 'reasoning';
}

function normalizePriority(raw: unknown): TaskPriority {
  if (raw === 'critical' || raw === 'high' || raw === 'medium' || raw === 'low') {
    return raw;
  }
  return 'medium';
}

/**
 * Backend Restricted Autonomy Policy Enforcer.
 * Never trusts client-supplied safety flags: inspects tool ID + natural language action text.
 */
export function classifyToolSafety(params: {
  tool: AgentToolId;
  title: string;
  description: string;
  toolInput?: Record<string, unknown>;
}): {
  effectiveTool: AgentToolId;
  safetyLevel: ToolSafetyLevel;
  requiresApproval: boolean;
  approvalReason?: string;
} {
  const titleAndDesc = `${params.title} ${params.description}`.toLowerCase();
  const isInternalSafeDraftFallback =
    params.tool === 'draft_composer' && params.toolInput?.mode === 'safe_draft_fallback';

  const combinedText = isInternalSafeDraftFallback
    ? titleAndDesc
    : `${titleAndDesc} ${JSON.stringify(params.toolInput || {})}`.toLowerCase();

  const isDraftOnly =
    isInternalSafeDraftFallback ||
    (/\b(draft|compose\s+draft|prepare\s+(?:manual\s+)?draft|prepare\s+message|write\s+draft|template|outline)\b/i.test(
      combinedText
    ) &&
      !/\b(send|dispatch|publish|post\s+to|submit\s+live|broadcast|deliver\s+now)\b/i.test(
        combinedText
      ));

  const paymentPattern = /\b(pay|payment|purchase|buy\s+now|checkout|transfer\s+money|send\s+money|refund|charge\s+card|subscribe|billing\s+charge|upi|razorpay|stripe|cashfree)\b/i;
  const destructivePattern = /\b(delete\s+(?:all|account|file|record|database|collection|session|project)|drop\s+table|wipe|purge|destroy|remove\s+permanently|overwrite\s+production)\b/i;
  const accountSecurityPattern = /\b(change\s+password|reset\s+password|grant\s+admin|revoke\s+admin|modify\s+security|rotate\s+api\s+key|disable\s+2fa|update\s+permissions|delete\s+user)\b/i;
  const externalSendPattern = /\b(send\s+(?:email|mail|sms|message|whatsapp|dm|slack|notification\s+to)|publish\s+post|tweet|post\s+publicly|email\s+to|submit\s+form\s+to|execute\s+webhook)\b/i;

  if (params.tool === 'payment_action' || paymentPattern.test(combinedText)) {
    return {
      effectiveTool: 'payment_action',
      safetyLevel: 'requires_approval',
      requiresApproval: true,
      approvalReason: 'Financial, purchase, or payment operations require explicit user authorization.',
    };
  }

  if (params.tool === 'destructive_action' || destructivePattern.test(combinedText)) {
    return {
      effectiveTool: 'destructive_action',
      safetyLevel: 'requires_approval',
      requiresApproval: true,
      approvalReason: 'Destructive deletion or permanent overwrite requires explicit user approval.',
    };
  }

  if (params.tool === 'account_security' || accountSecurityPattern.test(combinedText)) {
    return {
      effectiveTool: 'account_security',
      safetyLevel: 'requires_approval',
      requiresApproval: true,
      approvalReason: 'Sensitive account, role, or security modification requires explicit user approval.',
    };
  }

  if (params.tool === 'external_action' || (!isDraftOnly && externalSendPattern.test(combinedText))) {
    return {
      effectiveTool: 'external_action',
      safetyLevel: 'requires_approval',
      requiresApproval: true,
      approvalReason: 'Sending external messages or publishing content externally requires explicit user confirmation.',
    };
  }

  return {
    effectiveTool: ALLOWED_AUTO_TOOLS.includes(params.tool) ? params.tool : 'reasoning',
    safetyLevel: 'safe_auto',
    requiresApproval: false,
  };
}

export function analyzeObjectiveComplexity(objective: string): ObjectiveAnalysis {
  const clean = objective.trim();
  const langInfo = detectPromptLanguage(clean);
  const language: 'english' | 'hindi' | 'hinglish' =
    langInfo.detectedLanguage === 'hindi'
      ? 'hindi'
      : langInfo.detectedLanguage === 'hinglish'
      ? 'hinglish'
      : 'english';

  const detectedCapabilities = new Set<AgentToolId>();
  const lower = clean.toLowerCase();

  const urlMatches = clean.match(/https?:\/\/[^\s)>"']+/gi) || [];
  if (urlMatches.length > 0 || /\b(browse|fetch\s+url|open\s+website|read\s+webpage|scrape|extract\s+from\s+url)\b/i.test(lower)) {
    detectedCapabilities.add('web_browse');
  }
  if (/\b(search|latest|news|current|today|2025|2026|research|find out|verify|compare\s+prices|trends)\b/i.test(lower)) {
    detectedCapabilities.add('web_research');
  }
  if (/(\d+\s*[\+\-\*\/×÷\^]\s*\d+)|(\b(calculate|compute|budget|roi|math|equation|percentage|total|sum)\b)/i.test(lower)) {
    detectedCapabilities.add('calculator');
  }
  if (/\b(debug|analyze\s+code|code\s+review|audit\s+code|inspect\s+code|fix\s+bug|syntax\s+error|stack\s+trace)\b/i.test(lower)) {
    detectedCapabilities.add('code_analyze');
  } else if (/\b(code|typescript|javascript|python|react|function|script|sql|html|css|build)\b/i.test(lower)) {
    detectedCapabilities.add('code_synthesis');
  }
  if (/\b(csv|json|dataset|spreadsheet|table|aggregate|sort\s+data|filter\s+data|process\s+data)\b/i.test(lower)) {
    detectedCapabilities.add('data_process');
  }
  if (/\b(analyze\s+(?:file|document|doc|log)|read\s+(?:file|document)|parse\s+(?:file|document))\b/i.test(lower)) {
    detectedCapabilities.add('file_analyze');
  }
  if (/\b(github\s+api|wikipedia\s+api|api\s+connector|call\s+connector|webhook|rest\s+api)\b/i.test(lower)) {
    detectedCapabilities.add('api_connector');
  }
  if (/\b(plan|schedule|roadmap|itinerary|agenda|checklist|steps|timeline|strategy|organize|project)\b/i.test(lower)) {
    detectedCapabilities.add('planner');
  }
  if (/\b(email|letter|draft|message|proposal|report|document|write)\b/i.test(lower)) {
    detectedCapabilities.add('draft_composer');
  }
  if (/\b(summarize|summary|tldr|synthesis|condense|key\s+takeaways|report)\b/i.test(lower)) {
    detectedCapabilities.add('summarizer');
  }

  const safetyCheck = classifyToolSafety({
    tool: 'reasoning',
    title: clean,
    description: clean,
  });

  if (safetyCheck.requiresApproval) {
    detectedCapabilities.add(safetyCheck.effectiveTool);
  }

  if (detectedCapabilities.size === 0) {
    detectedCapabilities.add('reasoning');
  }

  const hasMultiStepConnectors =
    /\b(and\s+then|after\s+that|followed\s+by|step\s+by\s+step|first\b.*\bthen\b|research\s+and|analyze\s+and|compare\s+and|build\s+and|plan\s+and|aur\s+phir|phir|uske\s+baad)\b/i.test(
      lower
    ) ||
    clean.split(/[;\n]|(?:\band\b)/i).filter((s) => s.trim().length > 8).length >= 2 ||
    detectedCapabilities.size >= 2 ||
    safetyCheck.requiresApproval;

  let complexity: TaskComplexity = 'simple';
  if (clean.length > 160 || detectedCapabilities.size >= 3 || (hasMultiStepConnectors && clean.length > 60)) {
    complexity = 'complex';
  } else if (hasMultiStepConnectors || clean.length > 75 || detectedCapabilities.size >= 2) {
    complexity = 'moderate';
  }

  return {
    objective: clean,
    language,
    complexity,
    needsMultiStep: complexity !== 'simple' || hasMultiStepConnectors,
    detectedCapabilities: Array.from(detectedCapabilities),
    hasRestrictedIntent: safetyCheck.requiresApproval,
  };
}

/**
 * Sanitizes dependency IDs so the plan is strictly acyclic and never references unknown/future invalid cycles.
 */
function sanitizePlanDependencies(steps: AgentTaskStep[]): AgentTaskStep[] {
  const idSet = new Set(steps.map((s) => s.id));
  const indexById = new Map(steps.map((s, idx) => [s.id, idx]));

  return steps.map((step, idx) => {
    const cleanDeps = (step.dependsOn || []).filter((depId) => {
      if (!idSet.has(depId) || depId === step.id) return false;
      const depIdx = indexById.get(depId);
      // Enforce topological order: dependency must appear earlier in the ordered plan
      return typeof depIdx === 'number' && depIdx < idx;
    });
    return {
      ...step,
      order: idx + 1,
      dependsOn: Array.from(new Set(cleanDeps)),
    };
  });
}

function makeStep(input: {
  id: string;
  order: number;
  title: string;
  description: string;
  tool: AgentToolId;
  toolInput?: Record<string, unknown>;
  dependsOn?: string[];
  priority?: TaskPriority;
  maxRetries?: number;
  timeoutMs?: number;
}): AgentTaskStep {
  const safety = classifyToolSafety({
    tool: input.tool,
    title: input.title,
    description: input.description,
    toolInput: input.toolInput,
  });

  return {
    id: input.id,
    order: input.order,
    title: input.title.trim().slice(0, 140),
    description: input.description.trim().slice(0, 600),
    tool: safety.effectiveTool,
    toolInput: input.toolInput || {},
    dependsOn: input.dependsOn || [],
    priority: input.priority || 'medium',
    safetyLevel: safety.safetyLevel,
    requiresApproval: safety.requiresApproval,
    approvalReason: safety.approvalReason,
    status: 'pending',
    attempts: 0,
    maxRetries: typeof input.maxRetries === 'number' ? Math.min(3, Math.max(0, input.maxRetries)) : 2,
    timeoutMs: typeof input.timeoutMs === 'number' ? Math.min(45000, Math.max(3000, input.timeoutMs)) : DEFAULT_STEP_TIMEOUT_MS,
  };
}

function buildDeterministicPlanSteps(analysis: ObjectiveAnalysis): AgentTaskStep[] {
  const obj = analysis.objective;
  const steps: AgentTaskStep[] = [];
  let order = 1;
  const firstUrl = obj.match(/https?:\/\/[^\s)>"']+/i)?.[0];
  const explicitSequentialOrder = /\b(and\s+then|after\s+that|followed\s+by|first\b.*\bthen\b|based\s+on\s+that)\b/i.test(obj);

  // Simple direct task
  if (!analysis.needsMultiStep && !analysis.hasRestrictedIntent) {
    const primaryTool = analysis.detectedCapabilities[0] || 'reasoning';
    const toolInput: Record<string, unknown> =
      primaryTool === 'web_browse' && firstUrl
        ? { url: firstUrl }
        : primaryTool === 'calculator'
        ? { expression: obj }
        : { query: obj };

    steps.push(
      makeStep({
        id: 'step-1',
        order: order++,
        title:
          primaryTool === 'calculator'
            ? 'Evaluate mathematical expression'
            : primaryTool === 'web_browse'
            ? 'Fetch and extract target web page'
            : primaryTool === 'web_research'
            ? 'Search and verify live information'
            : primaryTool === 'code_analyze'
            ? 'Inspect and debug code snippet'
            : primaryTool === 'data_process'
            ? 'Process structured dataset'
            : primaryTool === 'file_analyze'
            ? 'Analyze document structure & metrics'
            : primaryTool === 'code_synthesis'
            ? 'Design and generate solution code'
            : 'Analyze objective and synthesize direct response',
        description: `Complete the user request directly: "${obj.slice(0, 220)}"`,
        tool: primaryTool,
        toolInput,
        priority: 'high',
      })
    );
    return sanitizePlanDependencies(steps);
  }

  // Independent Stage-1 information/compute gathering branches (parallel when not strictly sequential)
  const stageOneIds: string[] = [];
  let sequentialCursor: string | undefined;

  const pushGatheringStep = (stepConfig: Omit<Parameters<typeof makeStep>[0], 'id' | 'order'>) => {
    const sId = `step-${order}`;
    const deps = explicitSequentialOrder && sequentialCursor ? [sequentialCursor] : [];
    steps.push(
      makeStep({
        id: sId,
        order: order++,
        ...stepConfig,
        dependsOn: deps,
      })
    );
    stageOneIds.push(sId);
    sequentialCursor = sId;
  };

  if (analysis.detectedCapabilities.includes('web_browse') && firstUrl) {
    pushGatheringStep({
      title: 'Extract content from referenced web URL',
      description: `Safely fetch and extract sanitized text from ${firstUrl}.`,
      tool: 'web_browse',
      toolInput: { url: firstUrl },
      priority: 'critical',
    });
  }

  if (analysis.detectedCapabilities.includes('web_research')) {
    pushGatheringStep({
      title: 'Gather live web research & facts',
      description: 'Search authoritative web sources relevant to the research topic.',
      tool: 'web_research',
      toolInput: { query: obj },
      priority: 'critical',
    });
  }

  if (analysis.detectedCapabilities.includes('calculator')) {
    pushGatheringStep({
      title: 'Compute numerical analysis & calculations',
      description: 'Perform exact mathematical or quantitative calculations.',
      tool: 'calculator',
      toolInput: { expression: obj },
      priority: 'high',
    });
  }

  if (analysis.detectedCapabilities.includes('code_analyze')) {
    pushGatheringStep({
      title: 'Run static & debug code analysis',
      description: 'Inspect referenced code patterns, potential bugs, and security issues.',
      tool: 'code_analyze',
      toolInput: { code: obj },
      priority: 'high',
    });
  }

  if (analysis.detectedCapabilities.includes('file_analyze')) {
    pushGatheringStep({
      title: 'Analyze document structure & key content',
      description: 'Extract metrics and structural insights from the provided document content.',
      tool: 'file_analyze',
      toolInput: { content: obj },
      priority: 'high',
    });
  }

  if (analysis.detectedCapabilities.includes('data_process')) {
    pushGatheringStep({
      title: 'Process structured CSV/JSON data',
      description: 'Parse, transform, or aggregate structured dataset records.',
      tool: 'data_process',
      toolInput: { data: obj, operation: 'summarize' },
      priority: 'high',
    });
  }

  let downstreamDeps: string[] = [...stageOneIds];

  if (analysis.detectedCapabilities.includes('planner')) {
    const sId = `step-${order}`;
    steps.push(
      makeStep({
        id: sId,
        order: order++,
        title: 'Structure roadmap, milestones & dependencies',
        description: 'Break down actionable timeline, priorities, and key deliverables.',
        tool: 'planner',
        toolInput: { scope: 'roadmap' },
        dependsOn: downstreamDeps,
        priority: 'high',
      })
    );
    downstreamDeps = [sId];
  }

  if (analysis.detectedCapabilities.includes('code_synthesis')) {
    const sId = `step-${order}`;
    steps.push(
      makeStep({
        id: sId,
        order: order++,
        title: 'Generate implementation & technical solution',
        description: 'Produce clean, verifiable implementation code and architecture notes.',
        tool: 'code_synthesis',
        toolInput: { scope: 'implementation' },
        dependsOn: downstreamDeps,
        priority: 'high',
      })
    );
    downstreamDeps = [sId];
  }

  if (analysis.detectedCapabilities.includes('draft_composer') || analysis.hasRestrictedIntent) {
    const sId = `step-${order}`;
    steps.push(
      makeStep({
        id: sId,
        order: order++,
        title: 'Prepare safe draft & preview payload',
        description: 'Compose a clean, user-reviewable draft for review without external dispatch.',
        tool: 'draft_composer',
        toolInput: { scope: 'draft_only' },
        dependsOn: downstreamDeps,
        priority: 'high',
      })
    );
    downstreamDeps = [sId];
  }

  if (steps.length === 0) {
    const sId = `step-${order}`;
    steps.push(
      makeStep({
        id: sId,
        order: order++,
        title: 'Analyze core problem & constraints',
        description: 'Analyze requirements, edge cases, and key facts carefully.',
        tool: 'reasoning',
        toolInput: { scope: 'analysis' },
        priority: 'critical',
      })
    );
    downstreamDeps = [sId];
  }

  // If the user explicitly requested a restricted action, insert an approval-gated step
  if (analysis.hasRestrictedIntent) {
    const restrictedTool =
      APPROVAL_REQUIRED_TOOLS.find((t) => analysis.detectedCapabilities.includes(t)) || 'external_action';
    const sId = `step-${order}`;
    steps.push(
      makeStep({
        id: sId,
        order: order++,
        title:
          restrictedTool === 'payment_action'
            ? 'Authorize payment / transaction execution'
            : restrictedTool === 'destructive_action'
            ? 'Authorize destructive delete / overwrite action'
            : restrictedTool === 'account_security'
            ? 'Authorize sensitive account / security update'
            : 'Authorize external send / publish action',
        description: `Restricted action requested in objective: "${obj.slice(0, 220)}". Pauses for explicit user approval before proceeding.`,
        tool: restrictedTool,
        toolInput: { requestedAction: obj },
        dependsOn: downstreamDeps,
        priority: 'critical',
        maxRetries: 0,
      })
    );
    downstreamDeps = [sId];
  }

  // Final synthesis & verification step
  steps.push(
    makeStep({
      id: `step-${order}`,
      order: order++,
      title: 'Synthesize verified final deliverable',
      description: `Consolidate outputs from prior steps into a clear final deliverable in ${analysis.language}.`,
      tool: 'summarizer',
      toolInput: { scope: 'final_summary', language: analysis.language },
      dependsOn: downstreamDeps,
      priority: 'high',
    })
  );

  return sanitizePlanDependencies(steps);
}

/**
 * Attempts LLM-backed structured planning first when provided, falling back safely to deterministic DAG decomposition.
 */
export async function createExecutionPlan(params: {
  objective: string;
  conversationContext?: Array<{ role: string; content: string }>;
  memoryContextBlock?: string;
  llmCaller?: LlmPlannerCaller;
}): Promise<AgentExecutionPlan> {
  const analysis = analyzeObjectiveComplexity(params.objective);
  const now = Date.now();
  const planId = `plan_${now}_${crypto.randomBytes(3).toString('hex')}`;

  let steps: AgentTaskStep[] | null = null;
  let strategySummary = '';

  if (params.llmCaller && analysis.needsMultiStep) {
    const contextSnippet = (params.conversationContext || [])
      .slice(-4)
      .map((m) => `${m.role}: ${String(m.content || '').slice(0, 220)}`)
      .join('\n');

    const plannerSystem = `You are KYRON AI's Dynamic Task Planner.
Decompose the user's objective into an ordered DAG of 2 to 6 concrete execution steps.
Available SAFE tools (auto-executed): reasoning, web_research, web_browse, calculator, planner, task_plan, summarizer, code_synthesis, code_analyze, file_analyze, data_process, api_connector (GET only), draft_composer, memory_read.
Available RESTRICTED tools (require explicit user approval): external_action, payment_action, destructive_action, account_security, api_connector (POST/PUT/PATCH/DELETE).
Rules:
1. Return strictly valid JSON: { "strategySummary": string, "steps": [{ "id": "step-1", "title": string, "description": string, "tool": string, "toolInput": object, "dependsOn": string[], "priority": "low"|"medium"|"high"|"critical" }] }.
2. "dependsOn" must only reference earlier step IDs in the array. Independent steps can share the same empty or upstream "dependsOn" array so they execute in parallel.
3. For any external send/publish, payment, deletion, or security change, prepare a safe draft first if applicable, then place the restricted tool in its own step.
4. Keep step titles concise (< 80 chars).`;

    const plannerPrompt = `Objective: ${analysis.objective}
Detected language: ${analysis.language}
Detected complexity: ${analysis.complexity}
${params.memoryContextBlock ? `Personal Memory Context:\n${params.memoryContextBlock}\n` : ''}Recent context:
${contextSnippet || '(none)'}`;

    try {
      const rawJson = await params.llmCaller(plannerPrompt, plannerSystem);
      const parsed = JSON.parse(rawJson);
      if (parsed && Array.isArray(parsed.steps) && parsed.steps.length > 0) {
        const mapped = parsed.steps.slice(0, 6).map((rawStep: any, index: number) =>
          makeStep({
            id: typeof rawStep.id === 'string' && rawStep.id.trim() ? rawStep.id.trim() : `step-${index + 1}`,
            order: index + 1,
            title: String(rawStep.title || `Step ${index + 1}`),
            description: String(rawStep.description || rawStep.title || analysis.objective),
            tool: normalizeToolId(rawStep.tool),
            toolInput: typeof rawStep.toolInput === 'object' && rawStep.toolInput ? rawStep.toolInput : { query: analysis.objective },
            dependsOn: Array.isArray(rawStep.dependsOn) ? rawStep.dependsOn.map(String) : [],
            priority: normalizePriority(rawStep.priority),
          })
        );
        steps = sanitizePlanDependencies(mapped);
        strategySummary = typeof parsed.strategySummary === 'string' ? parsed.strategySummary.slice(0, 320) : '';
      }
    } catch {
      // Fall back cleanly to deterministic planner
    }
  }

  if (!steps || steps.length === 0) {
    steps = buildDeterministicPlanSteps(analysis);
    strategySummary = analysis.needsMultiStep
      ? `Multi-step ${analysis.complexity} execution across ${steps.length} coordinated stages (${analysis.detectedCapabilities.join(', ')}).`
      : `Direct single-stage execution using ${steps[0]?.tool || 'reasoning'}.`;
  }

  return {
    planId,
    version: 1,
    objective: analysis.objective,
    language: analysis.language,
    complexity: analysis.complexity,
    strategySummary,
    steps,
    replanHistory: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function selectExecutableStepsBatch(
  plan: AgentExecutionPlan,
  maxParallel: number = 3
): AgentTaskStep[] {
  const statusById = new Map(plan.steps.map((s) => [s.id, s.status]));

  const eligible = plan.steps.filter((step) => {
    if (step.status !== 'pending') return false;
    return step.dependsOn.every((depId) => statusById.get(depId) === 'completed');
  });

  if (eligible.length === 0) return [];

  eligible.sort((a, b) => {
    const pDiff = PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
    if (pDiff !== 0) return pDiff;
    return a.order - b.order;
  });

  // Never batch approval-required steps alongside other auto steps in parallel
  if (eligible[0].requiresApproval || eligible[0].tool === 'api_connector') {
    return [eligible[0]];
  }

  const safeBatch = eligible.filter((s) => !s.requiresApproval).slice(0, Math.max(1, maxParallel));
  return safeBatch.length > 0 ? safeBatch : [eligible[0]];
}

/**
 * Selects the highest-priority pending step whose dependencies are all completed.
 */
export function selectNextExecutableStep(plan: AgentExecutionPlan): AgentTaskStep | null {
  return selectExecutableStepsBatch(plan, 1)[0] || null;
}

/**
 * Dynamically replans remaining steps when a step fails, times out, or is rejected by the user.
 * Inserts recovery/fallback steps and rewires downstream dependencies cleanly so progress continues safely.
 */
export async function replanAfterFailure(params: {
  plan: AgentExecutionPlan;
  failedStep: AgentTaskStep;
  failureReason: string;
  wasRejectedByUser?: boolean;
  llmCaller?: LlmPlannerCaller;
}): Promise<{ updatedPlan: AgentExecutionPlan; recoveryNote: string }> {
  const { plan, failedStep, failureReason, wasRejectedByUser } = params;
  const now = Date.now();
  const nextVersion = plan.version + 1;
  const recoveryId = `${failedStep.id}-r${nextVersion}`;

  let fallbackTool: AgentToolId = 'reasoning';
  let fallbackTitle = `Recover from "${failedStep.title}" using analytical fallback`;
  let fallbackDesc = `Previous step "${failedStep.title}" failed (${failureReason}). Synthesize best safe alternative and continue workflow.`;

  if (wasRejectedByUser || failedStep.requiresApproval) {
    fallbackTool = 'draft_composer';
    fallbackTitle = `Prepare manual draft checklist`;
    fallbackDesc = `Authorization was declined for step ${failedStep.order}. Generate a safe, ready-to-review draft and manual checklist without executing any external or privileged action.`;
  } else if (failedStep.tool === 'web_research' || failedStep.tool === 'web_browse') {
    fallbackTool = 'reasoning';
    fallbackTitle = `Synthesize verified knowledge without live web fetch`;
    fallbackDesc = `Live web retrieval step failed (${failureReason}). Use verified baseline reasoning and explicitly mark any time-sensitive uncertainty.`;
  } else if (failedStep.tool === 'api_connector') {
    fallbackTool = 'reasoning';
    fallbackTitle = `Handle unavailable external connector gracefully`;
    fallbackDesc = `External connector request failed (${failureReason}). Provide transparent status explanation and manual next steps.`;
  } else if (failedStep.tool === 'code_synthesis' || failedStep.tool === 'code_analyze') {
    fallbackTool = 'planner';
    fallbackTitle = `Outline modular implementation blueprint`;
    fallbackDesc = `Code tooling encountered an issue (${failureReason}). Produce clear modular architecture & pseudocode guidance.`;
  }

  // Optional LLM-assisted recovery description
  if (params.llmCaller && !wasRejectedByUser) {
    try {
      const resp = await params.llmCaller(
        `Objective: ${plan.objective}\nFailed step: ${failedStep.title} (${failedStep.tool})\nFailure reason: ${failureReason}\nReturn JSON { "title": string, "description": string, "tool": "reasoning"|"planner"|"summarizer"|"draft_composer" }`,
        'Suggest one concise safe recovery step in JSON.'
      );
      const parsed = JSON.parse(resp);
      if (parsed?.title && parsed?.description) {
        fallbackTitle = String(parsed.title).slice(0, 120);
        fallbackDesc = String(parsed.description).slice(0, 450);
        if (parsed.tool && ALLOWED_AUTO_TOOLS.includes(parsed.tool)) {
          fallbackTool = parsed.tool;
        }
      }
    } catch {
      // Keep deterministic recovery step
    }
  }

  const recoveryStep = makeStep({
    id: recoveryId,
    order: failedStep.order + 1,
    title: fallbackTitle,
    description: fallbackDesc,
    tool: fallbackTool,
    toolInput:
      fallbackTool === 'draft_composer' && (wasRejectedByUser || failedStep.requiresApproval)
        ? {
            mode: 'safe_draft_fallback',
            recoveredFromStep: failedStep.id,
          }
        : {
            objective: plan.objective,
            recoveredFromStep: failedStep.id,
            failureReason,
          },
    dependsOn: [...failedStep.dependsOn],
    priority: failedStep.priority,
    maxRetries: 1,
  });

  const nextSteps: AgentTaskStep[] = [];
  for (const step of plan.steps) {
    if (step.id === failedStep.id) {
      nextSteps.push({
        ...step,
        status: wasRejectedByUser ? 'skipped' : 'failed',
        error: failureReason,
        completedAt: now,
      });
      nextSteps.push(recoveryStep);
    } else if (step.status === 'pending') {
      // Rewire downstream steps that depended on the failed step to depend on the recovery step
      const rewiredDeps = step.dependsOn.map((d) => (d === failedStep.id ? recoveryId : d));
      nextSteps.push({
        ...step,
        dependsOn: Array.from(new Set(rewiredDeps)),
      });
    } else {
      nextSteps.push(step);
    }
  }

  const sanitizedSteps = sanitizePlanDependencies(nextSteps);
  const recoveryNote = `Replanned (v${nextVersion}): replaced "${failedStep.title}" with safe recovery step "${recoveryStep.title}".`;

  return {
    updatedPlan: {
      ...plan,
      version: nextVersion,
      steps: sanitizedSteps,
      replanHistory: [
        ...plan.replanHistory,
        {
          version: nextVersion,
          reason: failureReason,
          failedStepId: failedStep.id,
          timestamp: now,
        },
      ],
      updatedAt: now,
    },
    recoveryNote,
  };
}

/**
 * Verifies completion quality, dependency consistency, and restricted autonomy compliance.
 */
export function verifyPlanCompletion(plan: AgentExecutionPlan, _objective: string): AgentVerificationResult {
  const checks: AgentVerificationCheck[] = [];
  const total = plan.steps.length;
  const completed = plan.steps.filter((s) => s.status === 'completed');
  const failed = plan.steps.filter((s) => s.status === 'failed');
  const pending = plan.steps.filter((s) => s.status === 'pending' || s.status === 'running');
  const skipped = plan.steps.filter((s) => s.status === 'skipped');

  const noPendingLeft = pending.length === 0;
  checks.push({
    label: 'All reachable workflow stages resolved',
    passed: noPendingLeft,
    detail: noPendingLeft
      ? `${completed.length}/${total} steps completed (${skipped.length} skipped, ${failed.length} failed/recovered).`
      : `${pending.length} step(s) still unfinished.`,
  });

  const outputsPresent = completed.length > 0 && completed.every((s) => Boolean(s.outputSummary && s.outputSummary.trim()));
  checks.push({
    label: 'Completed steps produced verified outputs',
    passed: outputsPresent,
    detail: outputsPresent
      ? `All ${completed.length} completed steps produced concrete output summaries.`
      : 'One or more completed steps lacked substantive output.',
  });

  const policyCompliant = plan.steps.every((s) => {
    if (s.requiresApproval && s.status === 'completed') {
      return s.approvedByUser === true;
    }
    return true;
  });
  checks.push({
    label: 'Restricted autonomy policy enforced',
    passed: policyCompliant,
    detail: policyCompliant
      ? 'Zero restricted actions executed without explicit user approval.'
      : 'Detected an unapproved restricted action.',
  });

  const recoveredCleanly = failed.every((f) =>
    plan.replanHistory.some((r) => r.failedStepId === f.id)
  );
  checks.push({
    label: 'Failure recovery & replanning integrity',
    passed: recoveredCleanly,
    detail:
      failed.length === 0
        ? 'No step failures encountered.'
        : recoveredCleanly
        ? `All ${failed.length} failure(s) triggered dynamic replanning.`
        : 'Unrecovered step failure detected.',
  });

  const passedCount = checks.filter((c) => c.passed).length;
  const score = Math.round((passedCount / checks.length) * 100);
  const verified = policyCompliant && completed.length > 0 && noPendingLeft && outputsPresent;

  return {
    verified,
    score,
    checks,
    summary: verified
      ? `Verified completion (${score}% checks passed, ${completed.length} completed step(s), ${plan.replanHistory.length} replan(s)).`
      : `Partial or unverified completion (${score}% checks passed).`,
  };
}
