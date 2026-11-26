# Security Specification & Red Team Adversarial Matrix (KYRON AI)

## 1. Core Data Invariants
1. **Strict PII Isolation**: Email and phone live exclusively inside `/users/{userId}/private/{docId}` and are readable/writable only by the verified owner (`request.auth.uid == userId && request.auth.token.email_verified == true`) or a verified Admin.
2. **Server-Authoritative Financial & Entitlement State**: Clients can NEVER write directly to `/user_subscriptions`, `/payment_orders`, `/verified_transactions`, `/payment_webhook_events`, `/user_credits`, `/usage_logs`, or `/voice_usage_history`. Only server Admin SDK (after cryptographic HMAC signature + independent gateway status verification) or verified Admin roles may mutate billing or credit documents.
3. **Self-Role Escalation Prevention**: Users creating `/users/{userId}` can only set `role == 'user'`. Updating `/users/{userId}` may only mutate `['displayName', 'avatarUrl', 'updatedAt']` while locking `uid`, `role`, and `createdAt`.
4. **Terminal Payment Immutability**: Once a `/verified_transactions/{transactionId}` document reaches terminal `paid`, `failed`, or `cancelled` states, only `paid -> refunded` (Admin/Server) is permitted; non-admins are denied all writes.
5. **Strict Server Timestamps & ID Guards**: Every single-document `get`/`create`/`update`/`delete` enforces `isValidId(id)` (`^[a-zA-Z0-9_\-]+$`, max 128 chars). All timestamps validate `request.time`.
6. **Zero Query Delegation**: Every `allow list` rule enforces ownership (`resource.data.userId == request.auth.uid`), active catalog flag (`resource.data.isActive == true`), or `isAdmin()`.

## 2. "Dirty Dozen" Adversarial Test Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Profile Read**: Anonymous client attempts `GET /users/uid_alice`.
2. **Cross-User PII Leak**: Authenticated Bob (`uid_bob`) attempts `GET /users/uid_alice/private/profile`.
3. **Privilege Self-Promotion on Signup**: User creates `/users/uid_bob` with `{ uid: "uid_bob", displayName: "Bob", role: "admin", createdAt: request.time, updatedAt: request.time }`.
4. **Ghost Field / Shadow Update**: User updates `/users/uid_bob` adding `{ isVerified: true, credits: 99999 }` alongside `displayName`.
5. **Fake Payment / Self-Subscription Forgery**: Client writes `/user_subscriptions/uid_bob` directly with `{ userId: "uid_bob", plan: "premium", status: "active" }`.
6. **Direct Credit Balance Tampering**: Client updates `/user_credits/uid_bob` setting `{ balance: 999999 }`.
7. **Fake Verified Transaction Injection**: Client creates `/verified_transactions/tx_fake` setting `{ status: "paid", amountMinor: 0 }`.
8. **Spoofed Unverified Admin Email**: User authenticates with `email: "kumarsachin870970@gmail.com"` where `token.email_verified == false` and attempts `PUT /subscription_plans/pro`.
9. **ID Poisoning Attack**: Client sends 300-char string or `/` traversal in `/voice_preferences/{200-char-invalid-id}`.
10. **Cross-User Voice Preference Overwrite**: Bob tries writing `/voice_preferences/uid_alice` with `userId: "uid_alice"`.
11. **Timestamp Backdating on Voice Preferences**: Alice creates `/voice_preferences/uid_alice` with `updatedAt: "2020-01-01T00:00:00Z"` instead of `request.time`.
12. **Webhook Event Snooping / Forgery**: Authenticated standard user attempts `LIST /payment_webhook_events` or `CREATE /payment_webhook_events/evt_1`.
