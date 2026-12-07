import React from 'react';
import { Lock, Unlock, Crown, RefreshCw, ShieldCheck } from 'lucide-react';
import { PREMIUM_FEATURE_DEFINITIONS, type PremiumFeatureId } from '../utils/feature-locks';

interface FeatureLockGateProps {
  featureId: PremiumFeatureId;
  isAdmin?: boolean;
  isUnlocking?: boolean;
  onUnlockFeature?: () => Promise<void> | void;
  onUpgradePrompt?: () => void;
}

export const FeatureLockGate: React.FC<FeatureLockGateProps> = ({
  featureId,
  isAdmin = false,
  isUnlocking = false,
  onUnlockFeature,
  onUpgradePrompt,
}) => {
  const def = PREMIUM_FEATURE_DEFINITIONS[featureId];

  return (
    <div className="flex-1 h-full overflow-y-auto bg-slate-950 text-slate-100 flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-3xl bg-slate-900/95 border border-slate-800 p-6 sm:p-8 shadow-2xl text-center space-y-5">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
          <Lock className="w-7 h-7" />
        </div>

        <div className="space-y-2">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-300">
            <span>{isAdmin ? 'Admin Locked Feature' : `${def.minimumNormalPlan.toUpperCase()} Tier Feature`}</span>
          </div>
          <h2 className="text-lg font-bold text-white tracking-tight">{def.label}</h2>
          <p className="text-xs text-slate-400 leading-relaxed">{def.description}</p>
        </div>

        {isAdmin ? (
          <div className="space-y-3 pt-1">
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 flex items-center gap-2 text-left">
              <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                Paid tiers and premium modules start locked by default. Select and confirm a{' '}
                <strong className="uppercase">{def.minimumNormalPlan}</strong> plan (or higher) to unlock{' '}
                {def.label}.
              </span>
            </div>
            <button
              type="button"
              disabled={isUnlocking}
              onClick={() => {
                if (onUpgradePrompt) {
                  onUpgradePrompt();
                } else {
                  void onUnlockFeature?.();
                }
              }}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 text-white text-xs font-bold shadow-lg flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60"
            >
              {isUnlocking ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Activating Plan...</span>
                </>
              ) : (
                <>
                  <Unlock className="w-4 h-4" />
                  <span>Select &amp; Confirm Plan (Admin)</span>
                </>
              )}
            </button>
          </div>
        ) : (
          <div className="space-y-3 pt-1">
            <p className="text-[11px] text-slate-400">
              Upgrade to the <strong className="text-amber-300 uppercase">{def.minimumNormalPlan}</strong> plan or higher to unlock {def.label}.
            </p>
            {onUpgradePrompt && (
              <button
                type="button"
                onClick={onUpgradePrompt}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 text-xs font-bold shadow-lg flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                <Crown className="w-4 h-4" />
                <span>View Plans &amp; Upgrade</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
