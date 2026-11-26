import React, { useState, useEffect } from 'react';
import {
  Zap,
  Activity,
  Gauge,
  Clock,
  Cpu,
  ChevronDown,
  ChevronUp,
  X,
  AlertTriangle,
  Wifi,
} from 'lucide-react';
import { AIMode, LatencyMetrics } from '../types';

export interface LiveStreamMetrics {
  isStreaming: boolean;
  elapsedMs: number;
  tokenCount: number;
  ttftMs: number | null;
  liveTokensPerSec: number;
  model: string;
}

interface PerformanceMonitorProps {
  isOpen: boolean;
  onClose: () => void;
  lastMetrics?: LatencyMetrics;
  lastModelUsed?: string;
  liveMetrics: LiveStreamMetrics;
  currentMode: AIMode;
  onModeChange: (mode: AIMode) => void;
  sessionStats: {
    totalResponses: number;
    avgTtftMs: number;
    avgTokensPerSec: number;
    fastestTtftMs: number;
    errorCount: number;
    errorRatePct: number;
  };
}

export const PerformanceMonitor: React.FC<PerformanceMonitorProps> = ({
  isOpen,
  onClose,
  lastMetrics,
  lastModelUsed,
  liveMetrics,
  currentMode,
  onModeChange,
  sessionStats,
}) => {
  const [isMinimized, setIsMinimized] = useState(false);
  const [apiStatus, setApiStatus] = useState<{
    healthy: boolean;
    hasKey: boolean;
    serverErrorRatePct: number;
    serverAvgLatencyMs: number;
    lastModel?: string | null;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const pollStatus = async () => {
      try {
        const res = await fetch('/api/status');
        if (!res.ok) {
          if (!cancelled) setApiStatus({ healthy: false, hasKey: false, serverErrorRatePct: 0, serverAvgLatencyMs: 0 });
          return;
        }
        const data = await res.json();
        if (!cancelled) {
          setApiStatus({
            healthy: data.status === 'ok',
            hasKey: Boolean(data.hasKey),
            serverErrorRatePct: Number(data.quota?.metrics?.errorRatePct ?? 0),
            serverAvgLatencyMs: Number(data.quota?.metrics?.avgLatencyMs ?? 0),
            lastModel: data.quota?.metrics?.lastModelUsed || null,
          });
        }
      } catch {
        if (!cancelled) setApiStatus({ healthy: false, hasKey: false, serverErrorRatePct: 0, serverAvgLatencyMs: 0 });
      }
    };
    pollStatus();
    const timer = setInterval(pollStatus, 15000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [isOpen, sessionStats.totalResponses]);

  if (!isOpen) return null;

  // Strictly real values: null when no response has streamed yet
  const activeTtft = liveMetrics.isStreaming
    ? liveMetrics.ttftMs
    : lastMetrics?.ttftMs ?? null;

  const activeTps = liveMetrics.isStreaming
    ? liveMetrics.liveTokensPerSec > 0
      ? liveMetrics.liveTokensPerSec
      : null
    : lastMetrics?.tokensPerSec ?? null;

  const activeTotalMs = liveMetrics.isStreaming
    ? liveMetrics.elapsedMs > 0
      ? liveMetrics.elapsedMs
      : null
    : lastMetrics?.totalMs ?? null;

  const resolvedModel = liveMetrics.isStreaming
    ? liveMetrics.model || 'Streaming...'
    : lastModelUsed || apiStatus?.lastModel || 'No query yet';

  const getTtftColor = (ms: number | null) => {
    if (ms === null) return 'text-slate-500 dark:text-slate-400';
    if (ms <= 900) return 'text-emerald-600 dark:text-emerald-400 font-bold';
    if (ms <= 2000) return 'text-cyan-600 dark:text-cyan-400';
    return 'text-amber-600 dark:text-amber-400';
  };

  const getTpsColor = (tps: number | null) => {
    if (tps === null) return 'text-slate-500 dark:text-slate-400';
    if (tps >= 40) return 'text-emerald-600 dark:text-emerald-400 font-bold';
    if (tps >= 15) return 'text-cyan-600 dark:text-cyan-400';
    return 'text-violet-600 dark:text-violet-400';
  };

  const displayErrorRate =
    sessionStats.totalResponses + sessionStats.errorCount > 0
      ? `${sessionStats.errorRatePct}% (${sessionStats.errorCount} err)`
      : apiStatus
      ? `${apiStatus.serverErrorRatePct}% (server)`
      : '0%';

  return (
    <div
      aria-label="Real-time Performance Monitor"
      className="fixed top-14 right-3 sm:right-4 z-40 w-80 sm:w-96 max-w-[calc(100vw-1.5rem)] rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border border-slate-200 dark:border-violet-500/30 shadow-xl transition-all select-none overflow-hidden"
    >
      {/* Top Header Bar */}
      <div className="flex items-center justify-between px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950/80 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <Zap className="w-4 h-4 text-violet-600 dark:text-cyan-400" />
          <span className="text-xs font-display font-bold text-slate-900 dark:text-white tracking-wide">
            REAL-TIME TELEMETRY
          </span>
        </div>

        <div className="flex items-center gap-1">
          {liveMetrics.isStreaming && (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
              LIVE
            </span>
          )}
          <button
            type="button"
            onClick={() => setIsMinimized(!isMinimized)}
            className="p-1 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            title={isMinimized ? 'Expand Monitor' : 'Minimize Monitor'}
          >
            {isMinimized ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            title="Close Performance Monitor"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Collapsed State Bar */}
      {isMinimized ? (
        <div className="px-3.5 py-2 flex items-center justify-between text-xs font-mono tabular-nums">
          <div className="flex items-center gap-3">
            <span className="text-slate-500 dark:text-slate-400">
              TTFT:{' '}
              <span className={getTtftColor(activeTtft)}>
                {activeTtft !== null ? `${activeTtft}ms` : '--'}
              </span>
            </span>
            <span className="text-slate-500 dark:text-slate-400">
              Speed:{' '}
              <span className={getTpsColor(activeTps)}>
                {activeTps !== null ? `${activeTps} t/s` : '--'}
              </span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => setIsMinimized(false)}
            className="text-[11px] text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
          >
            Details
          </button>
        </div>
      ) : (
        <div className="p-3.5 space-y-3">
          {/* Main Key Latency Gauges */}
          <div className="grid grid-cols-3 gap-2 tabular-nums">
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800/80 flex flex-col justify-between">
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-[10px] font-medium mb-1">
                <span>TTFT</span>
                <Clock className="w-3 h-3 text-cyan-600 dark:text-cyan-400" />
              </div>
              <div className={`text-base font-mono tracking-tight ${getTtftColor(activeTtft)}`}>
                {activeTtft !== null ? `${activeTtft}ms` : '--'}
              </div>
              <div className="text-[10px] text-slate-500 font-sans mt-0.5">
                First token
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800/80 flex flex-col justify-between">
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-[10px] font-medium mb-1">
                <span>SPEED</span>
                <Gauge className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className={`text-base font-mono tracking-tight ${getTpsColor(activeTps)}`}>
                {activeTps !== null ? `${activeTps}` : '--'}
                {activeTps !== null && (
                  <span className="text-[10px] font-sans text-slate-500 dark:text-slate-400 ml-0.5">t/s</span>
                )}
              </div>
              <div className="text-[10px] text-slate-500 font-sans mt-0.5">
                Tokens / sec
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800/80 flex flex-col justify-between">
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-[10px] font-medium mb-1">
                <span>TOTAL</span>
                <Activity className="w-3 h-3 text-violet-600 dark:text-violet-400" />
              </div>
              <div className="text-base font-mono tracking-tight text-slate-800 dark:text-slate-200">
                {activeTotalMs !== null ? `${activeTotalMs}ms` : '--'}
              </div>
              <div className="text-[10px] text-slate-500 font-sans mt-0.5">
                Full turn
              </div>
            </div>
          </div>

          {/* Instant Mode Quick Switch */}
          <div className="p-2.5 rounded-xl bg-violet-50/70 dark:bg-violet-950/25 border border-violet-200 dark:border-violet-500/25 flex items-center justify-between">
            <div className="flex items-center gap-2 min-w-0">
              <div className="p-1.5 rounded-lg bg-violet-600/15 text-violet-600 dark:text-cyan-400 shrink-0">
                <Zap className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  Instant Response Mode
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                  Low-overhead direct streaming
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onModeChange(currentMode === 'immediate' ? 'standard' : 'immediate')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
                currentMode === 'immediate'
                  ? 'bg-violet-600 text-white hover:bg-violet-500'
                  : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-700'
              }`}
            >
              {currentMode === 'immediate' ? 'ACTIVE' : 'ENABLE'}
            </button>
          </div>

          {/* Engine, API Status & Real Error Rate */}
          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800/80 text-xs space-y-1.5 font-mono tabular-nums">
            <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
              <span className="flex items-center gap-1.5 font-sans">
                <Cpu className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                Active Model:
              </span>
              <span className="text-violet-700 dark:text-cyan-300 font-semibold truncate max-w-[180px]">
                {resolvedModel}
              </span>
            </div>

            <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
              <span className="flex items-center gap-1.5 font-sans">
                <Wifi className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                API Status:
              </span>
              <span className={apiStatus?.healthy ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-amber-600 dark:text-amber-400 font-semibold'}>
                {apiStatus === null
                  ? 'Checking...'
                  : apiStatus.healthy && apiStatus.hasKey
                  ? 'Online (Key Active)'
                  : apiStatus.healthy
                  ? 'Online (No Key)'
                  : 'Offline / Error'}
              </span>
            </div>

            <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
              <span className="flex items-center gap-1.5 font-sans">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                Error Rate:
              </span>
              <span className={sessionStats.errorCount > 0 ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-slate-700 dark:text-slate-200'}>
                {displayErrorRate}
              </span>
            </div>

            <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
              <span className="font-sans">Session Avg / Fastest TTFT:</span>
              <span className="text-slate-800 dark:text-slate-200">
                {sessionStats.avgTtftMs > 0 ? `${sessionStats.avgTtftMs}ms` : '--'} /{' '}
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                  {sessionStats.fastestTtftMs > 0 ? `${sessionStats.fastestTtftMs}ms` : '--'}
                </span>
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
