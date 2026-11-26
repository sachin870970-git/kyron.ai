import React, { useState } from 'react';
import { ShieldCheck, ChevronDown, ChevronRight, ExternalLink, Info, CheckCircle2, Sparkles } from 'lucide-react';
import { AnswerTransparencyMeta } from '../types';

interface AnswerTransparencyProps {
  transparency: AnswerTransparencyMeta;
}

export const AnswerTransparency: React.FC<AnswerTransparencyProps> = ({ transparency }) => {
  const [expanded, setExpanded] = useState(false);

  const badgeStyles =
    transparency.confidenceLevel === 'verified-search'
      ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
      : transparency.confidenceLevel === 'reasoning-only'
      ? 'bg-violet-500/12 text-violet-700 dark:text-violet-300 border-violet-500/30'
      : 'bg-cyan-500/12 text-cyan-700 dark:text-cyan-300 border-cyan-500/30';

  const confidenceTitle =
    transparency.confidenceLevel === 'verified-search'
      ? 'Grounded via Web Sources'
      : transparency.confidenceLevel === 'reasoning-only'
      ? 'Model Reasoning & Logic'
      : 'Contextual Synthesis';

  return (
    <div className="mt-3 pt-2.5 border-t border-slate-200 dark:border-slate-800/90">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full flex items-center justify-between gap-2 text-left text-[11px] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-colors cursor-pointer"
        aria-expanded={expanded}
      >
        <div className="flex items-center gap-2 min-w-0">
          <ShieldCheck className="w-3.5 h-3.5 text-violet-600 dark:text-cyan-400 shrink-0" />
          <span className="font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
            Answer Transparency
          </span>
          <span className={`px-2 py-0.5 rounded-md border text-[10px] font-medium whitespace-nowrap ${badgeStyles}`}>
            {confidenceTitle}
          </span>
        </div>
        <span className="flex items-center gap-1 text-[11px] shrink-0">
          <span>{expanded ? 'Hide details' : 'Inspect'}</span>
          {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </span>
      </button>

      {expanded && (
        <div className="mt-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-950/75 border border-slate-200 dark:border-slate-800 text-xs space-y-2.5">
          <div>
            <div className="font-semibold text-slate-800 dark:text-slate-200 mb-0.5 flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
              <span>Answer Summary</span>
            </div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{transparency.summary}</p>
          </div>

          <div>
            <div className="font-semibold text-slate-800 dark:text-slate-200 mb-0.5 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
              <span>Confidence Basis</span>
            </div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{transparency.confidenceReason}</p>
          </div>

          <div>
            <div className="font-semibold text-slate-800 dark:text-slate-200 mb-1">Key Assumptions</div>
            <ul className="list-disc pl-4 space-y-0.5 text-slate-600 dark:text-slate-300">
              {transparency.assumptions.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          </div>

          {transparency.sources.length > 0 && (
            <div>
              <div className="font-semibold text-slate-800 dark:text-slate-200 mb-1">Verified Sources Used</div>
              <div className="flex flex-wrap gap-1.5">
                {transparency.sources.map((src, idx) => (
                  <a
                    key={idx}
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] text-violet-700 dark:text-cyan-300 hover:underline"
                  >
                    <span className="truncate max-w-[180px]">{src.title || src.domain}</span>
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                ))}
              </div>
            </div>
          )}

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-start gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
            <Sparkles className="w-3.5 h-3.5 text-violet-500 shrink-0 mt-0.5" />
            <span>{transparency.verifiedVsSuggestedNote}</span>
          </div>
        </div>
      )}
    </div>
  );
};
