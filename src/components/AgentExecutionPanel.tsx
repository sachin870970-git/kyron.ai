import React, { useState } from 'react';
import {
  Bot,
  Play,
  Pause,
  Square,
  CheckCircle2,
  XCircle,
  Clock,
  AlertTriangle,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Terminal,
  X,
  Check,
  SkipForward,
  Loader2,
  Wrench,
  PlugZap,
  ExternalLink,
  Activity,
} from 'lucide-react';
import {
  AgentPhase,
  AgentRunState,
  AgentStepStatus,
  ExternalConnectorSummary,
  ToolAuditLogEntry,
  ToolDescriptorSummary,
} from '../types';

interface AgentExecutionPanelProps {
  run: AgentRunState;
  isBusy?: boolean;
  onPause: (runId: string) => void;
  onResume: (runId: string) => void;
  onCancel: (runId: string) => void;
  onResolveApproval: (runId: string, approvalId: string, approved: boolean) => void;
  onDismiss?: () => void;
  getAgentHeaders?: () => Promise<Record<string, string>>;
}

const PHASES: AgentPhase[] = [
  'UNDERSTAND',
  'PLAN',
  'SELECT_TOOL',
  'EXECUTE',
  'OBSERVE',
  'VERIFY',
  'COMPLETE',
];

const STATUS_BADGE_STYLES: Record<AgentRunState['status'], string> = {
  planning: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
  running: 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30',
  paused: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  waiting_approval: 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/40',
  verifying: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30',
  completed: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  failed: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  cancelled: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
};

function StepStatusIcon({ status }: { status: AgentStepStatus }) {
  switch (status) {
    case 'completed':
      return <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />;
    case 'running':
      return <Loader2 className="w-4 h-4 text-violet-500 animate-spin shrink-0" />;
    case 'failed':
      return <XCircle className="w-4 h-4 text-rose-500 shrink-0" />;
    case 'waiting_approval':
      return <ShieldAlert className="w-4 h-4 text-orange-500 shrink-0" />;
    case 'skipped':
      return <SkipForward className="w-4 h-4 text-slate-400 shrink-0" />;
    case 'cancelled':
      return <Square className="w-3.5 h-3.5 text-slate-400 shrink-0" />;
    default:
      return <Clock className="w-4 h-4 text-slate-400 shrink-0" />;
  }
}

export const AgentExecutionPanel: React.FC<AgentExecutionPanelProps> = ({
  run,
  isBusy = false,
  onPause,
  onResume,
  onCancel,
  onResolveApproval,
  onDismiss,
  getAgentHeaders,
}) => {
  const [isPlanExpanded, setIsPlanExpanded] = useState(true);
  const [isLogsExpanded, setIsLogsExpanded] = useState(false);
  const [expandedStepOutputs, setExpandedStepOutputs] = useState<Record<string, boolean>>({});
  const [isCatalogOpen, setIsCatalogOpen] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [toolsList, setToolsList] = useState<ToolDescriptorSummary[]>([]);
  const [connectorsList, setConnectorsList] = useState<ExternalConnectorSummary[]>([]);
  const [auditsList, setAuditsList] = useState<ToolAuditLogEntry[]>([]);
  const [checkingConnectorId, setCheckingConnectorId] = useState<string | null>(null);

  const isTerminal =
    run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled';
  const canPause = run.status === 'running' || run.status === 'planning';
  const canResume = run.status === 'paused';
  const canCancel = !isTerminal;

  const currentPhaseIdx = PHASES.indexOf(run.currentPhase);

  const toggleStepOutput = (stepId: string) => {
    setExpandedStepOutputs((prev) => ({ ...prev, [stepId]: !prev[stepId] }));
  };

  const loadRegistryCatalog = async () => {
    if (!getAgentHeaders) return;
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const headers = await getAgentHeaders();
      const [toolsRes, connRes, auditRes] = await Promise.all([
        fetch('/api/agent/tools', { headers }),
        fetch('/api/agent/connectors', { headers }),
        fetch('/api/agent/audits', { headers }),
      ]);
      if (!toolsRes.ok || !connRes.ok) {
        throw new Error('Failed to load tool & connector registry.');
      }
      const toolsJson = await toolsRes.json();
      const connJson = await connRes.json();
      const auditJson = auditRes.ok ? await auditRes.json() : { audits: [] };
      setToolsList(toolsJson.tools || []);
      setConnectorsList(connJson.connectors || []);
      setAuditsList(auditJson.audits || []);
    } catch (err: any) {
      setCatalogError(err?.message || 'Unable to load registry.');
    } finally {
      setCatalogLoading(false);
    }
  };

  const handleToggleCatalog = () => {
    const next = !isCatalogOpen;
    setIsCatalogOpen(next);
    if (next && toolsList.length === 0) {
      void loadRegistryCatalog();
    }
  };

  const handleCheckConnectorHealth = async (connectorId: string) => {
    if (!getAgentHeaders) return;
    setCheckingConnectorId(connectorId);
    try {
      const headers = await getAgentHeaders();
      const res = await fetch(`/api/agent/connectors/${encodeURIComponent(connectorId)}/health`, {
        method: 'POST',
        headers,
      });
      if (res.ok) {
        const json = await res.json();
        if (json.connector) {
          setConnectorsList((prev) =>
            prev.map((c) => (c.connectorId === connectorId ? json.connector : c))
          );
        }
      }
    } finally {
      setCheckingConnectorId(null);
    }
  };

  return (
    <section
      aria-label="Autonomous Agent Execution Monitor"
      className="mx-3 sm:mx-4 mt-2.5 mb-1 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/95 shadow-sm overflow-hidden"
    >
      {/* Top Status & Control Strip */}
      <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/80 dark:bg-slate-950/60">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div className="p-1.5 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-indigo-600 dark:text-indigo-300 shrink-0">
            <Bot className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-bold text-slate-900 dark:text-white">
                KYRON Agent Orchestrator
              </span>
              <span
                className={`text-[10px] font-mono font-semibold uppercase px-2 py-0.5 rounded-md border ${
                  STATUS_BADGE_STYLES[run.status]
                }`}
              >
                {run.status.replace('_', ' ')}
              </span>
              <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                Plan v{run.plan.version} • Iter {run.iteration}/{run.maxIterations}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 truncate max-w-2xl mt-0.5">
              {run.objective}
            </p>
          </div>
        </div>

        {/* Execution Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          {getAgentHeaders && (
            <button
              type="button"
              onClick={handleToggleCatalog}
              className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                isCatalogOpen
                  ? 'bg-indigo-500/15 border-indigo-500/40 text-indigo-700 dark:text-indigo-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800'
              }`}
              title="Inspect registered agent tools, connectors & audit logs"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Tools</span>
            </button>
          )}

          {canPause && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onPause(run.runId)}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
              title="Pause execution"
            >
              <Pause className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Pause</span>
            </button>
          )}
          {canResume && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onResume(run.runId)}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
              title="Resume execution"
            >
              <Play className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Resume</span>
            </button>
          )}
          {canCancel && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onCancel(run.runId)}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 border border-rose-500/30 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
              title="Cancel execution"
            >
              <Square className="w-3 h-3 fill-current" />
              <span className="hidden sm:inline">Cancel</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsPlanExpanded((p) => !p)}
            aria-label={isPlanExpanded ? 'Collapse plan' : 'Expand plan'}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
          >
            {isPlanExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>

          {isTerminal && onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Close agent monitor"
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Progress Bar & Controlled Loop Phases */}
      <div className="px-3.5 py-2 border-b border-slate-200 dark:border-slate-800/80 space-y-2">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1 overflow-x-auto scrollbar-none py-0.5">
            {PHASES.map((phase, idx) => {
              const isCurrent = run.currentPhase === phase && !isTerminal;
              const isPast = run.status === 'completed' || idx < currentPhaseIdx;
              return (
                <React.Fragment key={phase}>
                  <span
                    className={`px-1.5 py-0.5 rounded font-mono text-[10px] whitespace-nowrap ${
                      isCurrent
                        ? 'bg-violet-600 text-white font-bold'
                        : isPast
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-medium'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {phase.replace('_', ' ')}
                  </span>
                  {idx < PHASES.length - 1 && (
                    <span className="text-slate-300 dark:text-slate-700 text-[10px]">→</span>
                  )}
                </React.Fragment>
              );
            })}
          </div>
          <span className="font-mono font-bold tabular-nums text-violet-600 dark:text-cyan-400 shrink-0">
            {run.progressPct}%
          </span>
        </div>

        <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
          <div
            className={`h-full transition-all duration-300 rounded-full ${
              run.status === 'failed'
                ? 'bg-rose-500'
                : run.status === 'cancelled'
                ? 'bg-slate-500'
                : run.status === 'waiting_approval'
                ? 'bg-orange-500'
                : run.status === 'completed'
                ? 'bg-emerald-500'
                : 'bg-gradient-to-r from-violet-600 to-cyan-500'
            }`}
            style={{ width: `${Math.max(4, run.progressPct)}%` }}
          />
        </div>
      </div>

      {/* Tools, Connectors & Audit Drawer */}
      {isCatalogOpen && (
        <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 space-y-2.5 max-h-64 overflow-y-auto text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
              <PlugZap className="w-3.5 h-3.5 text-indigo-500" />
              Tool Registry &amp; External Connectors
            </span>
            <button
              type="button"
              onClick={() => void loadRegistryCatalog()}
              disabled={catalogLoading}
              className="text-[11px] font-mono text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${catalogLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          {catalogError && (
            <p className="text-[11px] text-rose-600 dark:text-rose-400">{catalogError}</p>
          )}

          {toolsList.length > 0 && (
            <div>
              <p className="text-[10px] font-mono uppercase text-slate-500 mb-1">
                Registered Tools ({toolsList.length})
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {toolsList.map((tool) => (
                  <div
                    key={tool.id}
                    className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono font-semibold text-[11px] text-slate-800 dark:text-slate-100">
                        {tool.id}
                      </span>
                      <span
                        className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${
                          !tool.configured
                            ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                            : tool.safetyLevel === 'requires_approval'
                            ? 'bg-orange-500/15 text-orange-600 dark:text-orange-300'
                            : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                        }`}
                      >
                        {!tool.configured ? 'Unconfigured' : tool.readOnly ? 'Read-Only' : 'Guarded'}
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                      {tool.unavailableReason || tool.description}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {connectorsList.length > 0 && (
            <div>
              <p className="text-[10px] font-mono uppercase text-slate-500 mb-1">
                External Connectors ({connectorsList.length})
              </p>
              <div className="space-y-1.5">
                {connectorsList.map((conn) => (
                  <div
                    key={conn.connectorId}
                    className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-semibold text-[11px] text-slate-800 dark:text-slate-100">
                          {conn.name}
                        </span>
                        <span
                          className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${
                            conn.configured
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {conn.configured ? 'Configured' : 'Needs Env Config'}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        {conn.lastHealthCheck?.message || conn.unavailableReason || conn.baseUrl}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={checkingConnectorId === conn.connectorId}
                      onClick={() => void handleCheckConnectorHealth(conn.connectorId)}
                      className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[10px] font-mono hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 flex items-center gap-1 cursor-pointer"
                    >
                      <Activity className="w-3 h-3" />
                      {checkingConnectorId === conn.connectorId ? 'Checking...' : 'Health'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {auditsList.length > 0 && (
            <div>
              <p className="text-[10px] font-mono uppercase text-slate-500 mb-1">
                Recent Tool Audit Trail ({auditsList.length})
              </p>
              <div className="space-y-1 font-mono text-[10px] text-slate-600 dark:text-slate-400">
                {auditsList.slice(0, 6).map((a) => (
                  <div key={a.auditId} className="flex items-center justify-between gap-2">
                    <span className="truncate">
                      [{a.toolId}] {a.status} ({a.durationMs}ms)
                    </span>
                    <span className="shrink-0 text-slate-400">
                      {new Date(a.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Restricted Autonomy Pending Approval Gate */}
      {run.status === 'waiting_approval' && run.pendingApproval && (
        <div className="mx-3.5 my-2.5 p-3 rounded-xl bg-orange-500/10 border border-orange-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 text-orange-500 shrink-0 mt-0.5" />
            <div className="text-xs min-w-0">
              <p className="font-bold text-orange-800 dark:text-orange-200">
                Authorization Required: {run.pendingApproval.stepTitle}
              </p>
              <p className="text-orange-700/90 dark:text-orange-300/90 mt-0.5">
                {run.pendingApproval.riskReason}
              </p>
              <p className="text-[11px] font-mono text-slate-600 dark:text-slate-400 mt-1">
                Tool: {run.pendingApproval.tool} • {run.pendingApproval.actionSummary}
              </p>
              {run.pendingApproval.actionPreview && (
                <div className="mt-1.5 p-2 rounded-lg bg-white/70 dark:bg-slate-950/60 border border-orange-500/20 text-[10px] font-mono text-slate-700 dark:text-slate-300 space-y-0.5">
                  <div>
                    Impact: <span className="uppercase font-bold">{run.pendingApproval.actionPreview.impactLevel}</span>
                    {run.pendingApproval.actionPreview.method ? ` • Method: ${run.pendingApproval.actionPreview.method}` : ''}
                    {run.pendingApproval.actionPreview.target ? ` • Target: ${run.pendingApproval.actionPreview.target}` : ''}
                  </div>
                  {run.pendingApproval.actionPreview.payloadPreview && (
                    <div className="truncate text-slate-500 dark:text-slate-400">
                      Payload: {run.pendingApproval.actionPreview.payloadPreview}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isBusy}
              onClick={() =>
                onResolveApproval(run.runId, run.pendingApproval!.approvalId, false)
              }
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Decline &amp; Safe Draft</span>
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() =>
                onResolveApproval(run.runId, run.pendingApproval!.approvalId, true)
              }
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-500 text-white text-xs font-semibold shadow-sm cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Approve</span>
            </button>
          </div>
        </div>
      )}

      {/* Dynamic Task Plan & Steps */}
      {isPlanExpanded && (
        <div className="px-3.5 py-2.5 max-h-72 overflow-y-auto space-y-2">
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>{run.plan.strategySummary}</span>
            {run.plan.replanHistory.length > 0 && (
              <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400 font-semibold whitespace-nowrap ml-2">
                <RefreshCw className="w-3 h-3" />
                {run.plan.replanHistory.length} Replan(s)
              </span>
            )}
          </div>

          <div className="space-y-1.5">
            {run.plan.steps.map((step) => {
              const citations = Array.isArray((step.outputData as any)?.citations)
                ? ((step.outputData as any).citations as Array<{ title: string; url: string }>)
                : [];
              const hasOutputDetails = Boolean(step.outputSummary || citations.length > 0);
              const isOutputExpanded = Boolean(expandedStepOutputs[step.id]);

              return (
                <div
                  key={step.id}
                  className={`p-2 rounded-xl border text-xs transition-colors ${
                    step.status === 'running'
                      ? 'border-violet-500/40 bg-violet-500/5'
                      : step.status === 'waiting_approval'
                      ? 'border-orange-500/40 bg-orange-500/5'
                      : step.status === 'failed'
                      ? 'border-rose-500/30 bg-rose-500/5'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <StepStatusIcon status={step.status} />
                      <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {step.order}. {step.title}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {step.executionMode && (
                        <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-600 dark:text-indigo-300">
                          {step.executionMode}
                        </span>
                      )}
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                        {step.selectedTools && step.selectedTools.length > 1
                          ? step.selectedTools.join('+')
                          : step.tool}
                      </span>
                      <span
                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                          step.requiresApproval
                            ? 'bg-orange-500/15 text-orange-700 dark:text-orange-300'
                            : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        {step.requiresApproval ? 'Approval' : 'Auto'}
                      </span>
                    </div>
                  </div>

                  {(step.dependsOn.length > 0 || typeof step.durationMs === 'number' || step.attempts > 1) && (
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 ml-6">
                      {step.dependsOn.length > 0 ? `Depends on: ${step.dependsOn.join(', ')} • ` : ''}
                      Priority: {step.priority}
                      {step.attempts > 1 ? ` • Attempt ${step.attempts}/${step.maxRetries + 1}` : ''}
                      {typeof step.durationMs === 'number' ? ` • ${step.durationMs}ms` : ''}
                    </p>
                  )}

                  {step.error && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1 ml-6">
                      Error: {step.error}
                    </p>
                  )}

                  {hasOutputDetails && (
                    <div className="mt-1 ml-6">
                      <button
                        type="button"
                        onClick={() => toggleStepOutput(step.id)}
                        className="text-[10px] font-mono text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                      >
                        {isOutputExpanded ? 'Hide tool result' : 'View tool result'}
                        {citations.length > 0 ? ` (${citations.length} source${citations.length > 1 ? 's' : ''})` : ''}
                      </button>

                      {isOutputExpanded && (
                        <div className="mt-1.5 p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-700 dark:text-slate-300 space-y-1.5">
                          {step.outputSummary && (
                            <p className="whitespace-pre-wrap break-words max-h-28 overflow-y-auto">
                              {step.outputSummary.slice(0, 600)}
                            </p>
                          )}
                          {citations.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-200 dark:border-slate-800">
                              {citations.map((c, cIdx) => (
                                <a
                                  key={`${c.url}_${cIdx}`}
                                  href={c.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[10px] text-cyan-600 dark:text-cyan-400 hover:underline"
                                >
                                  <ExternalLink className="w-2.5 h-2.5" />
                                  <span className="truncate max-w-[180px]">{c.title}</span>
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Final Verification Summary */}
          {run.finalReport && (
            <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs">
              <div className="flex items-center justify-between font-semibold text-emerald-800 dark:text-emerald-200">
                <span>
                  Final Verification: {run.finalReport.verification.verified ? 'Passed' : 'Partial'} (
                  {run.finalReport.verification.score}%)
                </span>
                <span className="font-mono text-[11px]">
                  {run.finalReport.stepsCompleted}/{run.finalReport.stepsTotal} steps •{' '}
                  {run.finalReport.durationMs}ms
                </span>
              </div>
              <p className="text-[11px] text-emerald-700/90 dark:text-emerald-300/90 mt-0.5">
                {run.finalReport.verification.summary}
              </p>
            </div>
          )}

          {/* Execution Logs Toggle */}
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setIsLogsExpanded((p) => !p)}
              className="flex items-center gap-1.5 text-[11px] font-mono text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>
                {isLogsExpanded ? 'Hide' : 'Show'} Execution Logs ({run.logs.length})
              </span>
            </button>

            {isLogsExpanded && (
              <div className="mt-1.5 p-2 rounded-xl bg-slate-950 text-slate-200 font-mono text-[10px] max-h-36 overflow-y-auto space-y-1">
                {run.logs.map((entry) => (
                  <div key={entry.id} className="flex gap-2">
                    <span className="text-slate-500 shrink-0">
                      {new Date(entry.timestamp).toLocaleTimeString()}
                    </span>
                    <span className="text-cyan-400 shrink-0">[{entry.phase}]</span>
                    <span
                      className={
                        entry.level === 'error'
                          ? 'text-rose-400'
                          : entry.level === 'warn'
                          ? 'text-amber-300'
                          : entry.level === 'success'
                          ? 'text-emerald-400'
                          : 'text-slate-200'
                      }
                    >
                      {entry.message}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
