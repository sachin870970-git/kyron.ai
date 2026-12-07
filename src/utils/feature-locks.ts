import type { PlanTier } from '../types/index.ts';

export const PAID_PLAN_TIERS: Exclude<PlanTier, 'free'>[] = [
  'basic',
  'pro',
  'premium',
  'ultra',
  'ultra-max',
  'enterprise',
];

export type PremiumFeatureId =
  | 'image_studio'
  | 'image_4k'
  | 'video_studio'
  | 'video_editor'
  | 'multiverse'
  | 'scientific_engine'
  | 'research_mode'
  | 'deep_reasoning';

export type PlanLockKey = `plan:${Exclude<PlanTier, 'free'>}`;
export type FeatureLockKey = `feature:${PremiumFeatureId}`;
export type UnlockLockKey = PlanLockKey | FeatureLockKey;

export interface FeatureLockDefinition {
  id: PremiumFeatureId;
  key: FeatureLockKey;
  label: string;
  description: string;
  minimumNormalPlan: PlanTier;
}

export const PREMIUM_FEATURE_DEFINITIONS: Record<PremiumFeatureId, FeatureLockDefinition> = {
  image_studio: {
    id: 'image_studio',
    key: 'feature:image_studio',
    label: 'Image Studio',
    description: 'AI image generation, editing, and prompt enhancement.',
    minimumNormalPlan: 'basic',
  },
  image_4k: {
    id: 'image_4k',
    key: 'feature:image_4k',
    label: '2K / 4K Ultra HD Image Generation',
    description: 'High-resolution 2K and 4K visual rendering.',
    minimumNormalPlan: 'pro',
  },
  video_studio: {
    id: 'video_studio',
    key: 'feature:video_studio',
    label: 'Video Studio',
    description: 'AI storyboard and animated video generation.',
    minimumNormalPlan: 'pro',
  },
  video_editor: {
    id: 'video_editor',
    key: 'feature:video_editor',
    label: 'Video Editor & AI Assistant',
    description: 'Timeline video editing and AI editing guidance.',
    minimumNormalPlan: 'pro',
  },
  multiverse: {
    id: 'multiverse',
    key: 'feature:multiverse',
    label: 'Multiverse AI Council',
    description: 'Parallel multi-model debate, comparison, and consensus.',
    minimumNormalPlan: 'premium',
  },
  scientific_engine: {
    id: 'scientific_engine',
    key: 'feature:scientific_engine',
    label: 'Scientific Computation Engine',
    description: 'Symbolic math, physics, and engineering workbench.',
    minimumNormalPlan: 'pro',
  },
  research_mode: {
    id: 'research_mode',
    key: 'feature:research_mode',
    label: 'Deep Research Mode',
    description: 'Web-grounded structured research synthesis.',
    minimumNormalPlan: 'pro',
  },
  deep_reasoning: {
    id: 'deep_reasoning',
    key: 'feature:deep_reasoning',
    label: 'Deep Reasoning Mode',
    description: 'Extended analytical multi-step reasoning mode.',
    minimumNormalPlan: 'basic',
  },
};

export const ALL_VALID_LOCK_KEYS: ReadonlySet<string> = new Set([
  ...PAID_PLAN_TIERS.map((tier) => `plan:${tier}`),
  ...Object.values(PREMIUM_FEATURE_DEFINITIONS).map((def) => def.key),
]);

const PLAN_RANK: Record<PlanTier, number> = {
  free: 0,
  basic: 1,
  pro: 2,
  premium: 3,
  ultra: 4,
  'ultra-max': 5,
  enterprise: 6,
};

export function planLockKey(planId: Exclude<PlanTier, 'free'>): PlanLockKey {
  return `plan:${planId}`;
}

export function featureLockKey(featureId: PremiumFeatureId): FeatureLockKey {
  return `feature:${featureId}`;
}

export function isPaidPlanTier(tier: unknown): tier is Exclude<PlanTier, 'free'> {
  return typeof tier === 'string' && (PAID_PLAN_TIERS as readonly string[]).includes(tier);
}

export function isValidLockKey(key: unknown): key is UnlockLockKey {
  return typeof key === 'string' && ALL_VALID_LOCK_KEYS.has(key);
}

export function getUnlockedFeaturesForNormalPlan(plan: PlanTier): string[] {
  const userRank = PLAN_RANK[plan] ?? 0;
  return Object.values(PREMIUM_FEATURE_DEFINITIONS)
    .filter((def) => userRank >= (PLAN_RANK[def.minimumNormalPlan] ?? 99))
    .map((def) => def.key);
}

export function getHighestUnlockedPlan(unlockedPlans: PlanTier[]): PlanTier {
  let highest: PlanTier = 'free';
  let bestRank = 0;
  for (const tier of unlockedPlans) {
    const rank = PLAN_RANK[tier] ?? 0;
    if (rank > bestRank) {
      bestRank = rank;
      highest = tier;
    }
  }
  return highest;
}

export function isPlanUnlockedForCaller(params: {
  planId: PlanTier;
  isAdmin: boolean;
  currentPlan: PlanTier;
  unlockedPlans?: PlanTier[];
}): boolean {
  if (params.planId === 'free') return true;
  if (params.isAdmin) {
    if (params.currentPlan === params.planId) return true;
    return Array.isArray(params.unlockedPlans) && params.unlockedPlans.includes(params.planId);
  }
  return (PLAN_RANK[params.currentPlan] ?? 0) >= (PLAN_RANK[params.planId] ?? 99);
}

export function isFeatureUnlockedForCaller(params: {
  featureId: PremiumFeatureId;
  isAdmin: boolean;
  currentPlan: PlanTier;
  unlockedFeatures?: string[];
}): boolean {
  const key = featureLockKey(params.featureId);
  if (getUnlockedFeaturesForNormalPlan(params.currentPlan).includes(key)) {
    return true;
  }
  return Array.isArray(params.unlockedFeatures) && params.unlockedFeatures.includes(key);
}
