export type MemoryType =
  | 'long_term'
  | 'short_term'
  | 'preference'
  | 'personal_context'
  | 'project_task'
  | 'decision';

export type MemoryCategory =
  | 'profile'
  | 'preferences'
  | 'projects'
  | 'decisions'
  | 'skills_stack'
  | 'schedule_goals'
  | 'conversation_summary';

export interface MemoryRecord {
  memoryId: string;
  userId: string;
  memoryType: MemoryType;
  category: MemoryCategory;
  content: string;
  normalizedKey: string;
  keywords: string[];
  importance: number; // 1-10
  pinned: boolean;
  sourceMode: string;
  sessionId?: string;
  reinforcementCount: number;
  conflictCount?: number;
  supersededBy?: string;
  expiresAtMs?: number | null;
  createdAt: number;
  updatedAt: number;
  lastAccessedAt: number;
}

export interface MemorySettings {
  userId: string;
  memoryEnabled: boolean;
  autoExtract: boolean;
  askBeforeSensitive: boolean;
  allowVoiceMemory: boolean;
  allowAgentMemory: boolean;
  defaultRetentionDays: number; // 0 = never expire long-term
  updatedAt: number;
}

export interface PendingMemoryCandidate {
  candidateId: string;
  content: string;
  memoryType: MemoryType;
  category: MemoryCategory;
  normalizedKey: string;
  keywords: string[];
  importance: number;
  sensitiveLabel: string;
  reason: string;
  sourceMode?: string;
  createdAt: number;
}

export interface MemoryRetrievalItem {
  record: MemoryRecord;
  relevanceScore: number;
  matchedKeywords: string[];
  reason: string;
}

export interface MemoryRetrievalResult {
  items: MemoryRetrievalItem[];
  promptBlock: string;
  totalConsidered: number;
  memoryEnabled: boolean;
}

export type MemoryActivityAction =
  | 'saved'
  | 'updated'
  | 'merged'
  | 'conflict_resolved'
  | 'deleted'
  | 'cleared'
  | 'exported'
  | 'imported'
  | 'blocked_secret'
  | 'consent_requested'
  | 'expired_pruned';

export interface MemoryActivityEntry {
  id: string;
  userId: string;
  action: MemoryActivityAction;
  summary: string;
  memoryId?: string;
  timestamp: number;
}

export interface MemoryStats {
  total: number;
  pinnedCount: number;
  longTermCount: number;
  shortTermCount: number;
  conflictsResolved: number;
  byCategory: Record<MemoryCategory, number>;
}

export interface MemoryBackupPayload {
  version: 'kyron-memory-v1';
  exportedAt: number;
  settings: MemorySettings;
  memories: Array<{
    memoryType: MemoryType;
    category: MemoryCategory;
    content: string;
    normalizedKey: string;
    keywords: string[];
    importance: number;
    pinned: boolean;
    sourceMode: string;
    expiresAtMs?: number | null;
    createdAt: number;
  }>;
}
