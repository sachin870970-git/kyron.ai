import React, { useState } from 'react';
import { Compass, ChevronDown, ChevronUp, Edit3, RotateCcw, ArrowRight, Check, X, EyeOff } from 'lucide-react';
import { ContextCompassState } from '../types';

interface ContextCompassProps {
  compass: ContextCompassState;
  onUpdateCompass: (next: ContextCompassState) => void;
  onApplyNextStep: (prompt: string) => void;
  onClearContext: () => void;
  isLoading?: boolean;
}

export const ContextCompass: React.FC<ContextCompassProps> = ({
  compass,
  onUpdateCompass,
  onApplyNextStep,
  onClearContext,
  isLoading = false,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [draftGoal, setDraftGoal] = useState(compass.goal);
  const [draftTask, setDraftTask] = useState(compass.currentTask);

  if (!compass.enabled) {
    return (
      <div className="max-w-4xl mx-auto px-4 pt-2">
        <div className="flex items-center justify-between px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
          <span className="flex items-center gap-1.5">
            <EyeOff className="w-3.5 h-3.5 text-slate-400" />
            <span>Context Compass paused for this session</span>
          </span>
          <button
            type="button"
            onClick={() => onUpdateCompass({ ...compass, enabled: true, updatedAt: Date.now() })}
            className="text-violet-600 dark:text-violet-400 font-semibold hover:underline cursor-pointer"
          >
            Re-enable
          </button>
        </div>
      </div>
    );
  }

  if (!compass.goal && compass.trackedContext.length === 0) {
    return null;
  }

  const progressPct = Math.round((Math.min(compass.stepIndex, compass.totalSteps) / Math.max(1, compass.totalSteps)) * 100);

  const handleSaveCorrection = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateCompass({
      ...compass,
      goal: draftGoal.trim() || compass.goal,
      currentTask: draftTask.trim() || compass.currentTask,
      userCorrected: true,
      updatedAt: Date.now(),
    });
    setIsEditing(false);
  };

  return (
    <div className="max-w-4xl mx-auto w-full px-4 pt-2.5">
      <div className="rounded-xl border border-violet-200/80 dark:border-violet-500/25 bg-white/90 dark:bg-slate-900/85 shadow-sm transition-colors">
        {/* Compact Summary Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
          <button
            type="button"
            onClick={() => setIsExpanded((prev) => !prev)}
            className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
            aria-expanded={isExpanded}
          >
            <Compass className="w-4 h-4 text-violet-600 dark:text-cyan-400 shrink-0" />
            <span className="font-display font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap">
              Context Compass
            </span>
            <span className="text-slate-400 hidden sm:inline">•</span>
            <span className="text-slate-600 dark:text-slate-300 truncate">
              {compass.goal || compass.currentTask}
            </span>
          </button>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Subtle visual task progress */}
            <div className="hidden sm:flex items-center gap-1.5" title={`Step ${compass.stepIndex} of ${compass.totalSteps}`}>
              <div className="w-16 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-violet-600 to-cyan-400 transition-all"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {compass.stepIndex}/{compass.totalSteps}
              </span>
            </div>

            {compass.suggestedNextStep && !isExpanded && (
              <button
                type="button"
                disabled={isLoading}
                onClick={() => onApplyNextStep(compass.suggestedNextStep)}
                className="hidden md:inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-50 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-500/30 hover:bg-violet-100 dark:hover:bg-violet-500/25 text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50"
                title={compass.suggestedNextStep}
              >
                <span>Next step</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsExpanded((prev) => !prev)}
              aria-label={isExpanded ? 'Collapse Context Compass' : 'Inspect Context Compass'}
              className="p-1 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Expanded Inspect / Edit / Control Drawer */}
        {isExpanded && (
          <div className="px-3.5 pb-3 pt-2 border-t border-slate-200/80 dark:border-slate-800 space-y-2.5 text-xs">
            {isEditing ? (
              <form onSubmit={handleSaveCorrection} className="space-y-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Ongoing Goal
                  </label>
                  <input
                    type="text"
                    value={draftGoal}
                    onChange={(e) => setDraftGoal(e.target.value)}
                    className="w-full rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-violet-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Current Focus
                  </label>
                  <input
                    type="text"
                    value={draftTask}
                    onChange={(e) => setDraftTask(e.target.value)}
                    className="w-full rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-violet-500"
                  />
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 text-white font-semibold cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Save Correction</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsEditing(false)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Cancel</span>
                  </button>
                </div>
              </form>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block">
                      Ongoing Goal
                    </span>
                    <span className="text-slate-800 dark:text-slate-100 font-medium">{compass.goal}</span>
                  </div>
                  <div>
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block">
                      Current Focus
                    </span>
                    <span className="text-slate-800 dark:text-slate-100">{compass.currentTask}</span>
                  </div>
                </div>

                {compass.trackedContext.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">Tracked context:</span>
                    {compass.trackedContext.map((item) => (
                      <span
                        key={item}
                        className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 text-[11px]"
                      >
                        {item}
                      </span>
                    ))}
                  </div>
                )}

                {compass.suggestedNextStep && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-800">
                    <span className="text-slate-600 dark:text-slate-300">
                      <strong className="text-violet-700 dark:text-cyan-400 font-semibold">Suggested next step:</strong>{' '}
                      {compass.suggestedNextStep}
                    </span>
                    <button
                      type="button"
                      disabled={isLoading}
                      onClick={() => onApplyNextStep(compass.suggestedNextStep)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 text-white font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50"
                    >
                      <span>Run Suggested Step</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setDraftGoal(compass.goal);
                        setDraftTask(compass.currentTask);
                        setIsEditing(true);
                      }}
                      className="inline-flex items-center gap-1 hover:text-violet-600 dark:hover:text-violet-300 cursor-pointer"
                    >
                      <Edit3 className="w-3 h-3" />
                      <span>Correct Understanding</span>
                    </button>
                    <button
                      type="button"
                      onClick={onClearContext}
                      className="inline-flex items-center gap-1 hover:text-amber-600 dark:hover:text-amber-300 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Clear Context</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => onUpdateCompass({ ...compass, enabled: false, updatedAt: Date.now() })}
                    className="inline-flex items-center gap-1 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                  >
                    <EyeOff className="w-3 h-3" />
                    <span>Disable Compass</span>
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
