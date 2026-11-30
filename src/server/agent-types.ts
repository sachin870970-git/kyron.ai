export type AgentRunStatus =
  | 'planning'
  | 'running'
  | 'paused'
  | 'waiting_approval'
  | 'verifying'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type AgentStepStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'waiting_approval'
  | 'cancelled';

export type AgentPhase =
  | 'UNDERSTAND'
  | 'PLAN'
  | 'SELECT_TOOL'
  | 'EXECUTE'
  | 'OBSERVE'
  | 'VERIFY'
  | 'COMPLETE';

export type TaskComplexity = 'simple' | 'moderate' | 'complex';

export type TaskPriority = 'low' | 'medium' | 'high' | 'critical';

export type ToolSafetyLevel = 'safe_auto' | 'requires_approval' | 'blocked';

export type AgentToolId =
  | 'reasoning'
  | 'web_research'
  | 'web_browse'
  | 'calculator'
  | 'planner'
  | 'task_plan'
  | 'summarizer'
  | 'code_synthesis'
  | 'code_analyze'
  | 'file_analyze'
  | 'data_process'
  | 'api_connector'
  | 'draft_composer'
  | 'memory_read'
  | 'external_action'
  | 'payment_action'
  | 'destructive_action'
  | 'account_security';

export interface AgentActionPreview {
  summary: string;
  target?: string;
  method?: string;
  payloadPreview?: string;
  impactLevel: 'low' | 'medium' | 'high' | 'critical';
}

export interface AgentTaskStep {
  id: string;
  order: number;
  title: string;
  description: string;
  tool: AgentToolId;
  toolInput: Record<string, unknown>;
  dependsOn: string[];
  priority: TaskPriority;
  safetyLevel: ToolSafetyLevel;
  requiresApproval: boolean;
  approvalReason?: string;
  approvedByUser?: boolean;
  actionPreview?: AgentActionPreview;
  selectedTools?: string[];
  executionMode?: 'parallel' | 'sequential';
  status: AgentStepStatus;
  attempts: number;
  maxRetries: number;
  timeoutMs: number;
  startedAt?: number;
  completedAt?: number;
  durationMs?: number;
  outputSummary?: string;
  outputData?: unknown;
  error?: string;
  verificationNote?: string;
}

export interface AgentReplanRecord {
  version: number;
  reason: string;
  failedStepId?: string;
  timestamp: number;
}

export interface AgentExecutionPlan {
  planId: string;
  version: number;
  objective: string;
  language: 'english' | 'hindi' | 'hinglish';
  complexity: TaskComplexity;
  strategySummary: string;
  steps: AgentTaskStep[];
  replanHistory: AgentReplanRecord[];
  createdAt: number;
  updatedAt: number;
}

export interface AgentExecutionLogEntry {
  id: string;
  timestamp: number;
  phase: AgentPhase;
  level: 'info' | 'warn' | 'error' | 'success';
  stepId?: string;
  message: string;
  metadata?: Record<string, unknown>;
}

export interface AgentPendingApproval {
  approvalId: string;
  stepId: string;
  stepTitle: string;
  tool: AgentToolId;
  actionSummary: string;
  riskReason: string;
  actionPreview?: AgentActionPreview;
  requestedAt: number;
  status: 'pending' | 'approved' | 'rejected';
  resolvedAt?: number;
  resolvedByUid?: string;
}

export interface AgentVerificationCheck {
  label: string;
  passed: boolean;
  detail: string;
}

export interface AgentVerificationResult {
  verified: boolean;
  score: number;
  checks: AgentVerificationCheck[];
  summary: string;
}

export interface AgentFinalReport {
  objective: string;
  status: AgentRunStatus;
  summaryMarkdown: string;
  stepsCompleted: number;
  stepsTotal: number;
  stepsSkippedOrFailed: number;
  replansCount: number;
  durationMs: number;
  verification: AgentVerificationResult;
  generatedAt: number;
}

export interface AgentRunState {
  runId: string;
  userId: string;
  isAuthenticatedUser: boolean;
  objective: string;
  language: 'english' | 'hindi' | 'hinglish';
  status: AgentRunStatus;
  currentPhase: AgentPhase;
  currentStepId: string | null;
  iteration: number;
  maxIterations: number;
  runTimeoutMs: number;
  progressPct: number;
  plan: AgentExecutionPlan;
  pendingApproval: AgentPendingApproval | null;
  logs: AgentExecutionLogEntry[];
  finalReport?: AgentFinalReport;
  error?: string;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
}

export interface AgentStreamEvent {
  type:
    | 'snapshot'
    | 'phase'
    | 'plan'
    | 'step_update'
    | 'log'
    | 'approval_required'
    | 'status'
    | 'report'
    | 'error'
    | 'done';
  runId: string;
  timestamp: number;
  data: unknown;
}

export interface ToolDescriptorSummary {
  id: AgentToolId;
  name: string;
  description: string;
  category: 'research' | 'compute' | 'analysis' | 'planning' | 'connector' | 'restricted';
  safetyLevel: ToolSafetyLevel;
  readOnly: boolean;
  requiresSecret?: boolean;
  configured: boolean;
  unavailableReason?: string;
  parameters: Record<string, unknown>;
}

export interface ExternalConnectorSummary {
  connectorId: string;
  name: string;
  description: string;
  baseUrl: string;
  authType: 'none' | 'bearer_env' | 'header_env' | 'oauth_user_token';
  configured: boolean;
  unavailableReason?: string;
  allowedMethods: Array<'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'>;
  rateLimitPerMinute: number;
  timeoutMs: number;
  lastHealthCheck?: {
    ok: boolean;
    checkedAt: number;
    latencyMs?: number;
    message: string;
  };
}

export interface ToolAuditLogEntry {
  auditId: string;
  userId: string;
  runId?: string;
  toolId: AgentToolId;
  safetyLevel: ToolSafetyLevel;
  status: 'allowed' | 'approval_required' | 'blocked' | 'executed' | 'failed';
  durationMs: number;
  redactedInput: Record<string, unknown>;
  error?: string;
  timestamp: number;
}

export const ALLOWED_AUTO_TOOLS: readonly AgentToolId[] = [
  'reasoning',
  'web_research',
  'web_browse',
  'calculator',
  'planner',
  'task_plan',
  'summarizer',
  'code_synthesis',
  'code_analyze',
  'file_analyze',
  'data_process',
  'api_connector',
  'draft_composer',
  'memory_read',
] as const;

export const APPROVAL_REQUIRED_TOOLS: readonly AgentToolId[] = [
  'external_action',
  'payment_action',
  'destructive_action',
  'account_security',
] as const;

export const MAX_AGENT_ITERATIONS_CAP = 12;
export const DEFAULT_AGENT_MAX_ITERATIONS = 10;
export const DEFAULT_STEP_TIMEOUT_MS = 18000;
export const DEFAULT_RUN_TIMEOUT_MS = 90000;
