import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Security Rules Verification Suite (Phase 0 Red Team & Dirty Dozen Coverage)
 * Verifies static security rule invariants and adversarial defense gates in firestore.rules.
 */
const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const draftRulesPath = path.resolve(process.cwd(), 'DRAFT_firestore.rules');
const activeRules = fs.existsSync(rulesPath)
  ? fs.readFileSync(rulesPath, 'utf8')
  : fs.readFileSync(draftRulesPath, 'utf8');

describe('Firestore Security Rules — Dirty Dozen & Eight Pillars Audit', () => {
  it('enforces global default-deny safety net', () => {
    assert.match(activeRules, /match \/\{document=\*\*\}[\s\S]*?allow read, write: if false;/);
  });

  it('requires verified email and strict owner/admin PII isolation', () => {
    assert.match(activeRules, /request\.auth\.token\.email_verified == true/);
    assert.match(activeRules, /match \/private\/\{docId\}/);
    assert.match(activeRules, /exists\(\/databases\/\$\(database\)\/documents\/users\/\$\(userId\)\)/);
  });

  it('blocks privilege self-promotion on user signup and locks immutable role/uid/createdAt', () => {
    assert.match(activeRules, /incoming\(\)\.role == 'user'/);
    assert.match(activeRules, /incoming\(\)\.diff\(existing\(\)\)\.affectedKeys\(\)\.hasOnly\(\['displayName', 'avatarUrl', 'updatedAt'\]\)/);
  });

  it('blocks all client writes to financial, credit, and audit collections', () => {
    const serverOnlyCollections = [
      'voice_usage_history',
      'user_subscriptions',
      'payment_orders',
      'verified_transactions',
      'payment_webhook_events',
      'user_credits',
      'usage_logs',
      'daily_usage',
    ];
    for (const col of serverOnlyCollections) {
      const pattern = new RegExp(`match /${col}/\\{[^}]+\\}[\\s\\S]*?allow write: if false;`);
      assert.match(activeRules, pattern, `${col} must forbid all client SDK writes`);
    }
  });

  it('enforces path ID regex hardening on every single-document operation', () => {
    assert.match(activeRules, /function isValidId\(id\)[\s\S]*?id\.matches\('\^\[a-zA-Z0-9_\\\\-\]\+\$'\)/);
    assert.match(activeRules, /isValidId\(userId\)/);
    assert.match(activeRules, /isValidId\(orderId\)/);
    assert.match(activeRules, /isValidId\(transactionId\)/);
  });

  it('enforces strict request.time timestamps and zero blanket list queries', () => {
    assert.match(activeRules, /incoming\(\)\.updatedAt == request\.time/);
    assert.match(activeRules, /incoming\(\)\.createdAt == request\.time/);
    assert.doesNotMatch(activeRules, /allow list:\s*if isSignedIn\(\)\s*;/);
    assert.doesNotMatch(activeRules, /allow read:\s*if isSignedIn\(\)\s*;/);
  });

  it('restricts webhook event logs exclusively to verified admins', () => {
    assert.match(activeRules, /match \/payment_webhook_events\/\{eventId\}[\s\S]*?allow get, list: if isAdmin\(\);/);
  });

  it('enforces strict ownerUid isolation on user_conversations without blanket reads', () => {
    assert.match(
      activeRules,
      /match \/user_conversations\/\{conversationId\}[\s\S]*?allow get: if isValidId\(conversationId\) && isVerifiedUser\(\) && existing\(\)\.ownerUid == request\.auth\.uid;/
    );
    assert.match(
      activeRules,
      /match \/user_conversations\/\{conversationId\}[\s\S]*?allow list: if isVerifiedUser\(\) && existing\(\)\.ownerUid == request\.auth\.uid;/
    );
    assert.match(
      activeRules,
      /match \/user_conversations\/\{conversationId\}[\s\S]*?incoming\(\)\.ownerUid == request\.auth\.uid/
    );
    assert.match(
      activeRules,
      /match \/user_conversations\/\{conversationId\}[\s\S]*?incoming\(\)\.ownerUid == existing\(\)\.ownerUid/
    );
  });
});
