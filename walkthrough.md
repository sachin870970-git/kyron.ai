# Security Summary

## Scope & Files Audited
Full production-readiness and security audit of KYRON AI 3.0 covering backend routes, cryptographic payment verification, transactional database state, quota management, dependency supply chain, and client UI billing/voice surfaces:
- `src/server/payment-gateways.ts`
- `src/server/db-repository.ts`
- `src/server/app.ts`
- `src/server/voice-providers.ts`
- `src/utils/server-quota-manager.ts`
- `src/components/SubscriptionModal.tsx`
- `src/components/VoiceChatModal.tsx`
- `src/App.tsx`
- `firestore.rules` & `firestore.rules.test.ts`
- `package.json` / `package-lock.json` (`npm audit --omit=dev`)

## Vulnerabilities & Root Causes Fixed

1. **Order Replay / Alternative Payment-ID Double-Credit & Refund Reactivation (`src/server/db-repository.ts`, `src/server/app.ts`)**
   - **Finding**: `finalizeVerifiedPaymentAtomically` checked `existingTx.exists` keyed only by `gatewayPaymentId`, without inspecting `payment_orders/{orderId}.status`, `orderData.userId`, or whether the order was already `'paid'` or `'refunded'`. Concurrent/replayed verification with a different `gatewayPaymentId` on the same `orderId` or verification after refund could grant duplicate credits or reactivate a refunded subscription. Additionally, `processRefundAtomically` memory fallback did not update `memOrders[orderId].status = 'refunded'`, and `POST /api/payment/verify` / `GET /api/payment/status/:orderId` did not short-circuit on `'refunded'` or `'cancelled'` orders.
   - **Remediation**:
     - Added atomic order read inside the Firestore transaction and in-memory fallback (`orderSnap` / `memOrders`), enforcing strict `orderData.userId === params.userId` ownership check, rejecting `'refunded'` orders, and returning idempotent `alreadyProcessed: true` whenever `orderData.status === 'paid'` or any paid transaction already exists for `orderId`.
     - Synced `memOrders` status to `'refunded'` on refund and added server route guards rejecting `'refunded'` / `'cancelled'` orders with HTTP `409` on `/api/payment/verify`.

2. **Missing Currency Binding in Cashfree & Stripe Verification (`src/server/payment-gateways.ts`)**
   - **Finding**: `verifyPaymentWithGatewayServer` enforced strict currency equality (`INR`/`USD`) for Razorpay, while Cashfree and Stripe verification checked amount/status/orderId without verifying that the gateway-reported settlement currency matched `expectedCurrency`.
   - **Remediation**: Enforced strict uppercase currency matching (`paidCurrency === expectedCurrency` for Cashfree, `sessionCurrency === expectedCurrency` for Stripe, and `expectedCurrency === 'INR'` for PhonePe).

3. **Placeholder Env Acceptance & Cashfree Webhook Replay Window (`src/server/payment-gateways.ts`)**
   - **Finding**: Gateway credential checks accepted whitespace or template placeholder strings (e.g., `MY_*`, `YOUR_*`, `*PLACEHOLDER*`), and `verifyCashfreeWebhookSignature` verified HMAC without checking timestamp freshness.
   - **Remediation**: Added `readEnvConfig()` trimming and rejecting placeholder values across all credential reads and webhook secrets, and added a 300-second freshness window on numeric `x-webhook-timestamp` headers (supporting both seconds and milliseconds).

4. **Incomplete Checkout Gateways Presenting Active Purchase Buttons & Cancelled Redirect Handling (`src/components/SubscriptionModal.tsx`, `src/App.tsx`, `src/server/db-repository.ts`)**
   - **Finding**: `SubscriptionModal.tsx` displayed active `"Select Pro Performance"` / `"Upgrade"` buttons even when zero payment gateways were configured (`gateways.every(g => !g.configured)`), had mismatched fallback prices/limits vs. `DEFAULT_PLAN_CATALOG`, injected duplicate Cashfree `<script>` elements, and `adminGrantOrRevokeSubscription` failed to scale credits by `12` on `'yearly'` grants. On cancelled Stripe redirects (`?cancelled=true`), `App.tsx` treated cancellation as pending payment.
   - **Remediation**: Synchronized `FALLBACK_DISPLAY_PLANS` with `DEFAULT_PLAN_CATALOG`, disabled paid checkout buttons with clear server env setup guidance whenever `!hasConfiguredGateway`, deduplicated Cashfree SDK injection via DOM ID, aligned yearly credit calculations, and handled `?cancelled=true` redirects cleanly via `POST /api/payment/cancel`.

5. **Voice Mode Credit Paywall Removal (`src/server/app.ts`, `src/server/voice-providers.ts`, `src/components/VoiceChatModal.tsx`, `src/server/db-repository.ts`, `src/components/SubscriptionModal.tsx`)**
   - **Finding**: `POST /api/tts` and `POST /api/tts/stream` enforced `402 INSUFFICIENT_CREDITS` checks and deducted credits via `deductCreditsAtomically`, and `VoiceChatModal.tsx` displayed a credit-balance badge in Voice Studio.
   - **Remediation**: Removed all credit checks and deductions from `/api/tts` and `/api/tts/stream`, set `creditsCost = 0` in `synthesizeSpeechWithFailover`, and updated UI badges/plan descriptions so Male (`Aarav`) and Female (`Kavya`) Voice Mode remain 100% free across all tiers.

6. **Daily TTS Quota Misclassification on Failover (`src/utils/server-quota-manager.ts`, `src/server/voice-providers.ts`)**
   - **Finding**: When Gemini TTS models were in daily exhaustion cooldown without an upstream message string containing literal keywords, `classifyTtsError` reclassified `429` into transient `TTS_RATE_LIMITED` ("Retry in 10s").
   - **Remediation**: Propagated `isDailyQuota` boolean on `noProvErr` and respected `Boolean(err?.isDailyQuota)` in `classifyTtsError`, ensuring deterministic `429 TTS_QUOTA_EXHAUSTED` signaling without pointless retries.

## Production Dependency Audit (`npm audit --omit=dev`)
- Executed `npm audit --omit=dev` (read-only).
- Reported 4 high-severity advisories all originating in the transitive chain `firebase -> @firebase/firestore -> @grpc/grpc-js (<=1.13.5)`. Remediation listed by npm (`firebase@9.14.0`) is a major-version breaking downgrade; no application code introduces vulnerable HTTP/RPC handlers via client Firestore SDK, and server persistence uses `firebase-admin` / Express.

---

## PoC Verification

### PoC 1: Order Replay & Refund Reactivation Blocked (`src/server/production-readiness.test.ts`)
- **Step 1**: `savePaymentOrder` persists `orderId` owned by `uid` for `pro` (`yearly`, `999000` minor INR).
- **Step 2**: Attacker UID calling `finalizeVerifiedPaymentAtomically` with same `orderId` throws `Error: Order ownership mismatch during atomic finalization`.
- **Step 3**: Legitimate `uid` verifies `gatewayPaymentId: 'pay_legit_1'` -> `alreadyProcessed: false`, `credits.balance === 72000`, `credits.monthlyAllowance === 6000`.
- **Step 4**: Replay calling `finalizeVerifiedPaymentAtomically` on the SAME `orderId` with a *different* `gatewayPaymentId: 'pay_legit_duplicate_attempt'` returns `alreadyProcessed: true` and keeps `credits.balance === 72000` (no double credit).
- **Step 5**: `processRefundAtomically({ orderId })` marks transaction & order `'refunded'`, resets user to `'free'` (`100` credits). Subsequent `finalizeVerifiedPaymentAtomically({ orderId, gatewayPaymentId: 'pay_after_refund' })` throws `Error: Refunded order cannot be finalized or reactivated`.

### PoC 2: Currency Mismatch & Invalid Webhook HMAC Rejected (`src/server/production-readiness.test.ts`)
- **Razorpay**: Submitting altered signature `'0000...'` to `verifyPaymentWithGatewayServer` returns `{ verified: false, reason: 'Cryptographic Razorpay HMAC-SHA256 signature mismatch' }` prior to trusting status.
- **Cashfree & Stripe**: Gateway returning `payment_currency: 'USD'` for `expectedCurrency: 'INR'` (Cashfree) or `currency: 'inr'` for `expectedCurrency: 'USD'` (Stripe) returns `{ verified: false, status: 'failed' }`.
- **Webhooks**: Tampered Razorpay body, stale Stripe `t=` (>300s), stale Cashfree `x-webhook-timestamp` (>300s), and invalid PhonePe `X-VERIFY` checksum all return `false`.

### PoC 3: Voice Mode Permanently Free & Text Chat Isolated During TTS 429 (`src/server/production-readiness.test.ts` + Live `http://localhost:3000`)
- Automated test + live HTTP probe against `http://localhost:3000`:
  - `POST /api/chat` (`mode: 'standard'`) returned HTTP `200` SSE stream with valid chunks even while TTS models hit `429 RESOURCE_EXHAUSTED`.
  - `POST /api/tts` and `POST /api/tts/stream` never returned `402 INSUFFICIENT_CREDITS`; during daily TTS quota exhaustion, `/api/tts` returned HTTP `429` (`code: 'TTS_QUOTA_EXHAUSTED'`, `allProvidersUnavailable: true`, `resetEstimate` populated) and `/api/tts/stream` streamed SSE `type: "error"` cleanly.
  - Complete test run (`npx tsx --test --test-force-exit src/server/*.test.ts src/utils/*.test.ts src/hooks/*.test.ts firestore.rules.test.ts`): **73 / 73 passed, 0 failed**.
  - `compile_applet` and `lint_applet` (`tsc --noEmit`): both passed with zero errors.
