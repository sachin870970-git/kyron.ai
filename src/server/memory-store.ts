import crypto from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import {
  getAdminFirestore,
  isFirestoreConnectivityError,
  isFirestoreMarkedUnavailable,
  markFirestoreAvailability,
} from '../lib/firebase-admin.ts';
import type {
  MemoryActivityAction,
  MemoryActivityEntry,
  MemoryCategory,
  MemoryRecord,
  MemorySettings,
  MemoryStats,
  MemoryType,
} from './memory-types.ts';

const COLLECTION_RECORDS = 'memory_records';
const COLLECTION_SETTINGS = 'memory_settings';
const COLLECTION_ACTIVITY = 'memory_activity';

// Graceful in-memory persistence mirrors (used automatically when Firestore IAM/ADC is unavailable)
const memRecordsByUser = new Map<string, Map<string, MemoryRecord>>();
const memSettingsByUser = new Map<string, MemorySettings>();
const memActivityByUser = new Map<string, MemoryActivityEntry[]>();

const MAX_MEMORIES_PER_USER = 500;
const MAX_ACTIVITY_PER_USER = 60;

export function getDefaultMemorySettings(userId: string): MemorySettings {
  return {
    userId,
    memoryEnabled: true,
    autoExtract: true,
    askBeforeSensitive: true,
    allowVoiceMemory: true,
    allowAgentMemory: true,
    defaultRetentionDays: 0,
    updatedAt: Date.now(),
  };
}

function getUserMemMap(userId: string): Map<string, MemoryRecord> {
  let map = memRecordsByUser.get(userId);
  if (!map) {
    map = new Map<string, MemoryRecord>();
    memRecordsByUser.set(userId, map);
  }
  return map;
}

function toMillis(val: unknown, fallback: number = Date.now()): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val && typeof (val as any).toMillis === 'function') {
    return (val as any).toMillis();
  }
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function normalizeRecordFromDoc(data: Record<string, any>, docId: string): MemoryRecord {
  const now = Date.now();
  return {
    memoryId: String(data.memoryId || docId),
    userId: String(data.userId || ''),
    memoryType: (data.memoryType || 'long_term') as MemoryType,
    category: (data.category || 'profile') as MemoryCategory,
    content: String(data.content || ''),
    normalizedKey: String(data.normalizedKey || 'general:fact'),
    keywords: Array.isArray(data.keywords) ? data.keywords.slice(0, 10).map(String) : [],
    importance: Math.min(10, Math.max(1, Number(data.importance) || 5)),
    pinned: Boolean(data.pinned),
    sourceMode: String(data.sourceMode || 'chat'),
    sessionId: typeof data.sessionId === 'string' ? data.sessionId : undefined,
    reinforcementCount: Math.max(1, Number(data.reinforcementCount) || 1),
    conflictCount: typeof data.conflictCount === 'number' ? data.conflictCount : 0,
    supersededBy: typeof data.supersededBy === 'string' ? data.supersededBy : undefined,
    expiresAtMs:
      typeof data.expiresAtMs === 'number' && data.expiresAtMs > 0 ? data.expiresAtMs : null,
    createdAt: toMillis(data.createdAt, now),
    updatedAt: toMillis(data.updatedAt, now),
    lastAccessedAt: toMillis(data.lastAccessedAt, now),
  };
}

function serializeRecordForFirestore(record: MemoryRecord): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    memoryId: record.memoryId,
    userId: record.userId,
    memoryType: record.memoryType,
    category: record.category,
    content: record.content.slice(0, 2000),
    normalizedKey: record.normalizedKey.slice(0, 160),
    keywords: record.keywords.slice(0, 10).map((k) => k.slice(0, 64)),
    importance: Math.min(10, Math.max(1, record.importance)),
    pinned: Boolean(record.pinned),
    sourceMode: record.sourceMode.slice(0, 40),
    reinforcementCount: Math.max(1, record.reinforcementCount),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    lastAccessedAt: FieldValue.serverTimestamp(),
  };
  if (typeof record.expiresAtMs === 'number' && record.expiresAtMs > 0) {
    payload.expiresAtMs = record.expiresAtMs;
  }
  return payload;
}

export function isExpiredMemory(record: MemoryRecord, now: number = Date.now()): boolean {
  if (record.pinned) return false;
  if (typeof record.expiresAtMs === 'number' && record.expiresAtMs > 0 && record.expiresAtMs <= now) {
    return true;
  }
  return false;
}

export async function getUserMemorySettings(userId: string): Promise<MemorySettings> {
  const cached = memSettingsByUser.get(userId);
  if (cached) return structuredClone(cached);

  if (!isFirestoreMarkedUnavailable()) {
    const db = getAdminFirestore();
    if (db) {
      try {
        const snap = await db.collection(COLLECTION_SETTINGS).doc(userId).get();
        markFirestoreAvailability(true);
        if (snap.exists) {
          const data = snap.data() as Record<string, any>;
          const loaded: MemorySettings = {
            userId,
            memoryEnabled: data.memoryEnabled !== false,
            autoExtract: data.autoExtract !== false,
            askBeforeSensitive: data.askBeforeSensitive !== false,
            allowVoiceMemory: data.allowVoiceMemory !== false,
            allowAgentMemory: data.allowAgentMemory !== false,
            defaultRetentionDays: Math.max(0, Math.min(3650, Number(data.defaultRetentionDays) || 0)),
            updatedAt: toMillis(data.updatedAt),
          };
          memSettingsByUser.set(userId, loaded);
          return structuredClone(loaded);
        }
      } catch (err) {
        const info = isFirestoreConnectivityError(err);
        if (info.isUnavailable) {
          markFirestoreAvailability(false, info.message, info.code);
        }
      }
    }
  }

  const defaults = getDefaultMemorySettings(userId);
  memSettingsByUser.set(userId, defaults);
  return structuredClone(defaults);
}

export async function saveUserMemorySettings(
  userId: string,
  updates: Partial<Omit<MemorySettings, 'userId' | 'updatedAt'>>
): Promise<MemorySettings> {
  const current = await getUserMemorySettings(userId);
  const next: MemorySettings = {
    userId,
    memoryEnabled: typeof updates.memoryEnabled === 'boolean' ? updates.memoryEnabled : current.memoryEnabled,
    autoExtract: typeof updates.autoExtract === 'boolean' ? updates.autoExtract : current.autoExtract,
    askBeforeSensitive:
      typeof updates.askBeforeSensitive === 'boolean'
        ? updates.askBeforeSensitive
        : current.askBeforeSensitive,
    allowVoiceMemory:
      typeof updates.allowVoiceMemory === 'boolean' ? updates.allowVoiceMemory : current.allowVoiceMemory,
    allowAgentMemory:
      typeof updates.allowAgentMemory === 'boolean' ? updates.allowAgentMemory : current.allowAgentMemory,
    defaultRetentionDays:
      typeof updates.defaultRetentionDays === 'number' && Number.isFinite(updates.defaultRetentionDays)
        ? Math.max(0, Math.min(3650, Math.round(updates.defaultRetentionDays)))
        : current.defaultRetentionDays,
    updatedAt: Date.now(),
  };

  memSettingsByUser.set(userId, next);

  if (!isFirestoreMarkedUnavailable()) {
    const db = getAdminFirestore();
    if (db) {
      try {
        await db.collection(COLLECTION_SETTINGS).doc(userId).set(
          {
            userId: next.userId,
            memoryEnabled: next.memoryEnabled,
            autoExtract: next.autoExtract,
            askBeforeSensitive: next.askBeforeSensitive,
            allowVoiceMemory: next.allowVoiceMemory,
            allowAgentMemory: next.allowAgentMemory,
            defaultRetentionDays: next.defaultRetentionDays,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
        markFirestoreAvailability(true);
      } catch (err) {
        const info = isFirestoreConnectivityError(err);
        if (info.isUnavailable) {
          markFirestoreAvailability(false, info.message, info.code);
        }
      }
    }
  }

  return structuredClone(next);
}

export async function recordMemoryActivity(
  userId: string,
  action: MemoryActivityAction,
  summary: string,
  memoryId?: string
): Promise<void> {
  const entry: MemoryActivityEntry = {
    id: `mact_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    userId,
    action,
    summary: summary.slice(0, 260),
    memoryId,
    timestamp: Date.now(),
  };
  const existing = memActivityByUser.get(userId) || [];
  memActivityByUser.set(userId, [entry, ...existing].slice(0, MAX_ACTIVITY_PER_USER));

  if (!isFirestoreMarkedUnavailable()) {
    const db = getAdminFirestore();
    if (db) {
      try {
        await db.collection(COLLECTION_ACTIVITY).doc(entry.id).set(entry);
        markFirestoreAvailability(true);
      } catch (err) {
        const info = isFirestoreConnectivityError(err);
        if (info.isUnavailable) {
          markFirestoreAvailability(false, info.message, info.code);
        }
      }
    }
  }
}

export async function listMemoryActivity(userId: string, limit: number = 20): Promise<MemoryActivityEntry[]> {
  const memList = memActivityByUser.get(userId) || [];
  if (memList.length > 0 || isFirestoreMarkedUnavailable()) {
    return memList.slice(0, limit);
  }

  const db = getAdminFirestore();
  if (!db) return [];
  try {
    const snap = await db
      .collection(COLLECTION_ACTIVITY)
      .where('userId', '==', userId)
      .limit(Math.max(1, Math.min(50, limit)))
      .get();
    markFirestoreAvailability(true);
    const items = snap.docs
      .map((d) => d.data() as MemoryActivityEntry)
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    memActivityByUser.set(userId, items);
    return items.slice(0, limit);
  } catch (err) {
    const info = isFirestoreConnectivityError(err);
    if (info.isUnavailable) {
      markFirestoreAvailability(false, info.message, info.code);
    }
    return memList.slice(0, limit);
  }
}

async function hydrateUserMemoriesFromFirestore(userId: string): Promise<MemoryRecord[]> {
  const localMap = getUserMemMap(userId);
  if (isFirestoreMarkedUnavailable()) {
    return Array.from(localMap.values());
  }

  const db = getAdminFirestore();
  if (!db) {
    return Array.from(localMap.values());
  }

  try {
    const snap = await db
      .collection(COLLECTION_RECORDS)
      .where('userId', '==', userId)
      .limit(MAX_MEMORIES_PER_USER)
      .get();
    markFirestoreAvailability(true);

    for (const docSnap of snap.docs) {
      const rec = normalizeRecordFromDoc(docSnap.data() as Record<string, any>, docSnap.id);
      if (!localMap.has(rec.memoryId)) {
        localMap.set(rec.memoryId, rec);
      }
    }
  } catch (err) {
    const info = isFirestoreConnectivityError(err);
    if (info.isUnavailable) {
      markFirestoreAvailability(false, info.message, info.code);
    }
  }

  return Array.from(localMap.values());
}

export async function loadActiveUserMemories(userId: string): Promise<MemoryRecord[]> {
  const all = await hydrateUserMemoriesFromFirestore(userId);
  const now = Date.now();
  const active: MemoryRecord[] = [];
  const expiredIds: string[] = [];

  for (const rec of all) {
    if (rec.supersededBy) continue;
    if (isExpiredMemory(rec, now)) {
      expiredIds.push(rec.memoryId);
      continue;
    }
    active.push(rec);
  }

  if (expiredIds.length > 0) {
    const localMap = getUserMemMap(userId);
    for (const id of expiredIds) {
      localMap.delete(id);
    }
    void pruneExpiredFromFirestore(expiredIds);
    void recordMemoryActivity(
      userId,
      'expired_pruned',
      `Pruned ${expiredIds.length} expired short-term/TTL memories.`
    );
  }

  return active.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (b.importance !== a.importance) return b.importance - a.importance;
    return b.updatedAt - a.updatedAt;
  });
}

async function pruneExpiredFromFirestore(memoryIds: string[]): Promise<void> {
  if (isFirestoreMarkedUnavailable() || memoryIds.length === 0) return;
  const db = getAdminFirestore();
  if (!db) return;
  try {
    const batch = db.batch();
    for (const id of memoryIds.slice(0, 100)) {
      batch.delete(db.collection(COLLECTION_RECORDS).doc(id));
    }
    await batch.commit();
    markFirestoreAvailability(true);
  } catch (err) {
    const info = isFirestoreConnectivityError(err);
    if (info.isUnavailable) {
      markFirestoreAvailability(false, info.message, info.code);
    }
  }
}

export async function getMemoryRecordById(
  userId: string,
  memoryId: string
): Promise<MemoryRecord | null> {
  const local = getUserMemMap(userId).get(memoryId);
  if (local) {
    if (local.userId !== userId) return null;
    if (isExpiredMemory(local)) return null;
    return structuredClone(local);
  }

  if (!isFirestoreMarkedUnavailable()) {
    const db = getAdminFirestore();
    if (db) {
      try {
        const snap = await db.collection(COLLECTION_RECORDS).doc(memoryId).get();
        markFirestoreAvailability(true);
        if (!snap.exists) return null;
        const rec = normalizeRecordFromDoc(snap.data() as Record<string, any>, snap.id);
        if (rec.userId !== userId || isExpiredMemory(rec)) return null;
        getUserMemMap(userId).set(rec.memoryId, rec);
        return structuredClone(rec);
      } catch (err) {
        const info = isFirestoreConnectivityError(err);
        if (info.isUnavailable) {
          markFirestoreAvailability(false, info.message, info.code);
        }
      }
    }
  }

  return null;
}

export async function saveMemoryRecord(record: MemoryRecord): Promise<MemoryRecord> {
  const map = getUserMemMap(record.userId);
  // Enforce per-user cap by pruning lowest-value unpinned stale record if needed
  if (!map.has(record.memoryId) && map.size >= MAX_MEMORIES_PER_USER) {
    const candidates = Array.from(map.values())
      .filter((r) => !r.pinned)
      .sort((a, b) => a.importance - b.importance || a.lastAccessedAt - b.lastAccessedAt);
    if (candidates[0]) {
      map.delete(candidates[0].memoryId);
      void deleteMemoryRecord(record.userId, candidates[0].memoryId);
    }
  }

  const stored = structuredClone(record);
  map.set(stored.memoryId, stored);

  if (!isFirestoreMarkedUnavailable()) {
    const db = getAdminFirestore();
    if (db) {
      try {
        await db
          .collection(COLLECTION_RECORDS)
          .doc(stored.memoryId)
          .set(serializeRecordForFirestore(stored), { merge: true });
        markFirestoreAvailability(true);
      } catch (err) {
        const info = isFirestoreConnectivityError(err);
        if (info.isUnavailable) {
          markFirestoreAvailability(false, info.message, info.code);
        }
      }
    }
  }

  return structuredClone(stored);
}

export async function touchMemoryAccess(userId: string, memoryIds: string[]): Promise<void> {
  if (memoryIds.length === 0) return;
  const now = Date.now();
  const map = getUserMemMap(userId);
  for (const id of memoryIds) {
    const rec = map.get(id);
    if (rec) {
      rec.lastAccessedAt = now;
    }
  }

  if (!isFirestoreMarkedUnavailable()) {
    const db = getAdminFirestore();
    if (db) {
      try {
        const batch = db.batch();
        for (const id of memoryIds.slice(0, 12)) {
          batch.set(
            db.collection(COLLECTION_RECORDS).doc(id),
            { lastAccessedAt: FieldValue.serverTimestamp() },
            { merge: true }
          );
        }
        await batch.commit();
        markFirestoreAvailability(true);
      } catch (err) {
        const info = isFirestoreConnectivityError(err);
        if (info.isUnavailable) {
          markFirestoreAvailability(false, info.message, info.code);
        }
      }
    }
  }
}

export async function updateMemoryRecord(
  userId: string,
  memoryId: string,
  updates: Partial<
    Pick<
      MemoryRecord,
      'content' | 'category' | 'memoryType' | 'importance' | 'pinned' | 'keywords' | 'normalizedKey' | 'expiresAtMs' | 'reinforcementCount' | 'conflictCount' | 'supersededBy'
    >
  >
): Promise<MemoryRecord | null> {
  const existing = await getMemoryRecordById(userId, memoryId);
  if (!existing || existing.userId !== userId) return null;

  const updated: MemoryRecord = {
    ...existing,
    content: typeof updates.content === 'string' ? updates.content.trim().slice(0, 2000) : existing.content,
    category: updates.category || existing.category,
    memoryType: updates.memoryType || existing.memoryType,
    importance:
      typeof updates.importance === 'number'
        ? Math.min(10, Math.max(1, Math.round(updates.importance)))
        : existing.importance,
    pinned: typeof updates.pinned === 'boolean' ? updates.pinned : existing.pinned,
    keywords: Array.isArray(updates.keywords)
      ? updates.keywords.slice(0, 10)
      : existing.keywords,
    normalizedKey:
      typeof updates.normalizedKey === 'string'
        ? updates.normalizedKey.slice(0, 160)
        : existing.normalizedKey,
    expiresAtMs:
      updates.expiresAtMs === null
        ? null
        : typeof updates.expiresAtMs === 'number'
        ? updates.expiresAtMs
        : existing.expiresAtMs,
    reinforcementCount:
      typeof updates.reinforcementCount === 'number'
        ? Math.max(1, updates.reinforcementCount)
        : existing.reinforcementCount,
    conflictCount:
      typeof updates.conflictCount === 'number' ? updates.conflictCount : existing.conflictCount,
    supersededBy:
      typeof updates.supersededBy === 'string' ? updates.supersededBy : existing.supersededBy,
    updatedAt: Date.now(),
  };

  getUserMemMap(userId).set(memoryId, updated);

  if (!isFirestoreMarkedUnavailable()) {
    const db = getAdminFirestore();
    if (db) {
      try {
        await db
          .collection(COLLECTION_RECORDS)
          .doc(memoryId)
          .set(
            {
              content: updated.content,
              category: updated.category,
              memoryType: updated.memoryType,
              importance: updated.importance,
              pinned: updated.pinned,
              keywords: updated.keywords,
              normalizedKey: updated.normalizedKey,
              reinforcementCount: updated.reinforcementCount,
              expiresAtMs: updated.expiresAtMs ?? FieldValue.delete(),
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
        markFirestoreAvailability(true);
      } catch (err) {
        const info = isFirestoreConnectivityError(err);
        if (info.isUnavailable) {
          markFirestoreAvailability(false, info.message, info.code);
        }
      }
    }
  }

  return structuredClone(updated);
}

export async function deleteMemoryRecord(userId: string, memoryId: string): Promise<boolean> {
  const existing = await getMemoryRecordById(userId, memoryId);
  if (!existing || existing.userId !== userId) {
    return false;
  }

  getUserMemMap(userId).delete(memoryId);

  if (!isFirestoreMarkedUnavailable()) {
    const db = getAdminFirestore();
    if (db) {
      try {
        await db.collection(COLLECTION_RECORDS).doc(memoryId).delete();
        markFirestoreAvailability(true);
      } catch (err) {
        const info = isFirestoreConnectivityError(err);
        if (info.isUnavailable) {
          markFirestoreAvailability(false, info.message, info.code);
        }
      }
    }
  }

  return true;
}

export async function clearUserMemories(userId: string): Promise<number> {
  const active = await hydrateUserMemoriesFromFirestore(userId);
  const count = active.length;
  getUserMemMap(userId).clear();

  if (!isFirestoreMarkedUnavailable() && active.length > 0) {
    const db = getAdminFirestore();
    if (db) {
      try {
        const chunks: MemoryRecord[][] = [];
        for (let i = 0; i < active.length; i += 200) {
          chunks.push(active.slice(i, i + 200));
        }
        for (const chunk of chunks) {
          const batch = db.batch();
          for (const rec of chunk) {
            batch.delete(db.collection(COLLECTION_RECORDS).doc(rec.memoryId));
          }
          await batch.commit();
        }
        markFirestoreAvailability(true);
      } catch (err) {
        const info = isFirestoreConnectivityError(err);
        if (info.isUnavailable) {
          markFirestoreAvailability(false, info.message, info.code);
        }
      }
    }
  }

  return count;
}

export interface ListMemoriesQuery {
  userId: string;
  category?: MemoryCategory | 'all';
  memoryType?: MemoryType | 'all';
  search?: string;
  pinnedOnly?: boolean;
  page?: number;
  limit?: number;
}

export interface PaginatedMemoriesResult {
  items: MemoryRecord[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  hasMore: boolean;
  stats: MemoryStats;
}

export async function listUserMemoriesPaginated(
  query: ListMemoriesQuery
): Promise<PaginatedMemoriesResult> {
  const allActive = await loadActiveUserMemories(query.userId);
  const byCategory: Record<MemoryCategory, number> = {
    profile: 0,
    preferences: 0,
    projects: 0,
    decisions: 0,
    skills_stack: 0,
    schedule_goals: 0,
    conversation_summary: 0,
  };

  let pinnedCount = 0;
  let longTermCount = 0;
  let shortTermCount = 0;
  let conflictsResolved = 0;

  for (const r of allActive) {
    byCategory[r.category] = (byCategory[r.category] || 0) + 1;
    if (r.pinned) pinnedCount++;
    if (r.memoryType === 'short_term') shortTermCount++;
    else longTermCount++;
    if (r.conflictCount) conflictsResolved += r.conflictCount;
  }

  const searchLower = (query.search || '').trim().toLowerCase();
  const filtered = allActive.filter((r) => {
    if (query.category && query.category !== 'all' && r.category !== query.category) return false;
    if (query.memoryType && query.memoryType !== 'all' && r.memoryType !== query.memoryType) return false;
    if (query.pinnedOnly && !r.pinned) return false;
    if (searchLower) {
      const hay = `${r.content} ${r.category} ${r.memoryType} ${r.keywords.join(' ')}`.toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  });

  const limit = Math.max(1, Math.min(50, Number(query.limit) || 15));
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const page = Math.max(1, Math.min(totalPages, Number(query.page) || 1));
  const start = (page - 1) * limit;
  const items = filtered.slice(start, start + limit);

  return {
    items,
    total,
    page,
    limit,
    totalPages,
    hasMore: page < totalPages,
    stats: {
      total: allActive.length,
      pinnedCount,
      longTermCount,
      shortTermCount,
      conflictsResolved,
      byCategory,
    },
  };
}
