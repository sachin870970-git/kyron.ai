import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import { app } from './app.ts';
import {
  AUTHORIZED_OWNER_EMAIL,
  checkIsOwnerAdmin,
  getAuthorizedAdminUids,
  isUnverifiedOwnerSession,
  normalizeAuthEmail,
} from '../lib/firebase-admin.ts';
import {
  adminGrantOrRevokeSubscription,
  getPersistenceDiagnosticsAsync,
  verifyFirestoreReadWritePersistence,
} from './db-repository.ts';
import {
  OTP_EMAIL_MAX_SENDS,
  OTP_RESEND_COOLDOWN_MS,
  OTP_TTL_MS,
  buildSmtpTransportConfig,
  classifyEmailDeliveryError,
  getEmailProviderStatus,
  requestEmailOtp,
  verifyEmailOtp,
  resetOtpStoresForTests,
  setSmtpSendOverrideForTests,
} from './otp-auth.ts';
import { issueOtpSessionToken, verifyOtpSessionToken } from './otp-session.ts';

async function startTestServer(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral port for tests');
  }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

function withEnvBackup(
  overrides: Record<string, string | undefined>,
  fn: () => Promise<void> | void
): Promise<void> {
  const backup: Record<string, string | undefined> = {};
  for (const k of Object.keys(overrides)) {
    backup[k] = process.env[k];
    if (overrides[k] === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = overrides[k];
    }
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const k of Object.keys(overrides)) {
        if (backup[k] === undefined) delete process.env[k];
        else process.env[k] = backup[k];
      }
    });
}

test('Two-Account Owner-Only Admin RBAC: allows ONLY verified Firebase owner email (normalized) and blocks all other accounts', async () => {
  assert.equal(AUTHORIZED_OWNER_EMAIL, 'kumarsachin870970@gmail.com');
  assert.equal(normalizeAuthEmail('  KumarSachin870970@Gmail.COM  '), 'kumarsachin870970@gmail.com');

  await withEnvBackup(
    {
      ADMIN_UIDS: 'otp_spoofed_uid_456 , secondary_owner_789',
    },
    async () => {
      const uids = getAuthorizedAdminUids();
      assert.equal(uids.has('secondary_owner_789'), true);
      assert.equal(uids.has('otp_spoofed_uid_456'), false);

      // Account 1: Verified Firebase owner (with mixed case & whitespace) -> ALLOWED
      assert.equal(
        await checkIsOwnerAdmin({
          uid: 'firebase_owner_uid',
          email: '  KumarSachin870970@Gmail.COM  ',
          emailVerified: true,
          authMethod: 'firebase',
        }),
        true
      );
      assert.equal(
        isUnverifiedOwnerSession({
          email: 'kumarsachin870970@gmail.com',
          emailVerified: true,
          authMethod: 'firebase',
        }),
        false
      );

      // Unverified Firebase owner email -> DENIED + flags ownerVerificationRequired ONLY for owner
      assert.equal(
        await checkIsOwnerAdmin({
          uid: 'firebase_owner_uid',
          email: 'kumarsachin870970@gmail.com',
          emailVerified: false,
          authMethod: 'firebase',
        }),
        false
      );
      assert.equal(
        isUnverifiedOwnerSession({
          email: '  KUMARSACHIN870970@gmail.com ',
          emailVerified: false,
          authMethod: 'firebase',
        }),
        true
      );

      // Email OTP session (even with owner email) -> DENIED
      assert.equal(
        await checkIsOwnerAdmin({
          uid: 'otp_spoof_uid',
          email: 'kumarsachin870970@gmail.com',
          emailVerified: true,
          authMethod: 'email_otp',
        }),
        false
      );

      // Account 2: Other verified Gmail account -> DENIED
      assert.equal(
        await checkIsOwnerAdmin({
          uid: 'other_google_uid_999',
          email: 'other.user@gmail.com',
          emailVerified: true,
          authMethod: 'firebase',
        }),
        false
      );
      assert.equal(
        isUnverifiedOwnerSession({
          email: 'other.user@gmail.com',
          emailVerified: false,
          authMethod: 'firebase',
        }),
        false
      );
    }
  );
});

test('Email OTP Lifecycle: unconfigured mail provider returns 503, cooldown/lockout/expiry/single-use enforced', async () => {
  resetOtpStoresForTests();

  // 1) Missing email provider returns 503 EMAIL_PROVIDER_NOT_CONFIGURED
  await withEnvBackup(
    {
      RESEND_API_KEY: undefined,
      BREVO_API_KEY: undefined,
      SMTP_HOST: undefined,
      SMTP_USER: undefined,
      SMTP_PASS: undefined,
      EMAIL_FROM: undefined,
    },
    async () => {
      const res = await requestEmailOtp({ email: 'user@example.com' });
      assert.equal(res.ok, false);
      if (!res.ok) {
        assert.equal(res.error.status, 503);
        assert.equal(res.error.code, 'EMAIL_PROVIDER_NOT_CONFIGURED');
      }
    }
  );

  // 2) Valid provider + cooldown + attempt lockout + expiry + single-use
  await withEnvBackup(
    {
      RESEND_API_KEY: 're_test_key_12345',
      EMAIL_FROM: 'noreply@kyron.ai',
      AUTH_SESSION_SECRET: 'test-session-secret-for-unit-tests-only',
    },
    async () => {
      resetOtpStoresForTests();
      const capturedCodes: string[] = [];
      const t0 = 1_700_000_000_000;

      const send1 = await requestEmailOtp({
        email: 'User@Example.COM',
        ip: '127.0.0.1',
        nowMs: t0,
        customSender: async (msg) => {
          const match = msg.text.match(/\b(\d{6})\b/);
          if (match) capturedCodes.push(match[1]);
        },
      });
      assert.equal(send1.ok, true);
      assert.equal(capturedCodes.length, 1);
      assert.equal('code' in send1, false);

      // Immediate resend hits 60s cooldown (429 OTP_COOLDOWN)
      const cooldownRes = await requestEmailOtp({
        email: 'user@example.com',
        ip: '127.0.0.1',
        nowMs: t0 + 10_000,
        customSender: async () => {},
      });
      assert.equal(cooldownRes.ok, false);
      if (!cooldownRes.ok) {
        assert.equal(cooldownRes.error.status, 429);
        assert.equal(cooldownRes.error.code, 'OTP_COOLDOWN');
      }

      // 5 wrong attempts lock out the challenge
      const wrongCode = capturedCodes[0] === '000000' ? '999999' : '000000';
      for (let i = 1; i <= 4; i++) {
        const bad = await verifyEmailOtp({
          email: 'user@example.com',
          code: wrongCode,
          nowMs: t0 + 15_000,
        });
        assert.equal(bad.ok, false);
        if (!bad.ok) {
          assert.equal(bad.error.code, 'OTP_INVALID');
          assert.equal(bad.error.attemptsRemaining, 5 - i);
        }
      }
      const locked = await verifyEmailOtp({
        email: 'user@example.com',
        code: wrongCode,
        nowMs: t0 + 16_000,
      });
      assert.equal(locked.ok, false);
      if (!locked.ok) {
        assert.equal(locked.error.status, 429);
        assert.equal(locked.error.code, 'OTP_LOCKED');
      }

      // Expired challenge rejects after TTL
      resetOtpStoresForTests();
      const captured2: string[] = [];
      await requestEmailOtp({
        email: 'expire@example.com',
        ip: '10.0.0.1',
        nowMs: t0,
        customSender: async (msg) => {
          const match = msg.text.match(/\b(\d{6})\b/);
          if (match) captured2.push(match[1]);
        },
      });
      const expired = await verifyEmailOtp({
        email: 'expire@example.com',
        code: captured2[0],
        nowMs: t0 + OTP_TTL_MS + 1000,
      });
      assert.equal(expired.ok, false);
      if (!expired.ok) {
        assert.equal(expired.error.status, 400);
        assert.equal(expired.error.code, 'OTP_EXPIRED');
      }

      // Per-email sliding window rate limit after exceeding OTP_EMAIL_MAX_SENDS
      resetOtpStoresForTests();
      for (let i = 0; i < OTP_EMAIL_MAX_SENDS; i++) {
        const okSend = await requestEmailOtp({
          email: 'ratelimit@example.com',
          ip: `10.0.1.${i}`,
          nowMs: t0 + i * (OTP_RESEND_COOLDOWN_MS + 1000),
          customSender: async () => {},
        });
        assert.equal(okSend.ok, true);
      }
      const rateLimited = await requestEmailOtp({
        email: 'ratelimit@example.com',
        ip: '10.0.1.99',
        nowMs: t0 + OTP_EMAIL_MAX_SENDS * (OTP_RESEND_COOLDOWN_MS + 1000),
        customSender: async () => {},
      });
      assert.equal(rateLimited.ok, false);
      if (!rateLimited.ok) {
        assert.equal(rateLimited.error.status, 429);
        assert.equal(rateLimited.error.code, 'OTP_RATE_LIMITED');
      }
    }
  );
});

test('HTTP Auth, OTP Cookie/Bearer Session, Subscription Status, and Owner-Only Admin Endpoints', async () => {
  resetOtpStoresForTests();
  const { baseUrl, close } = await startTestServer();

  try {
    await withEnvBackup(
      {
        RESEND_API_KEY: 're_test_key_http',
        EMAIL_FROM: 'auth@kyron.ai',
        AUTH_SESSION_SECRET: 'http-unit-test-secret-key-min-32-chars',
        ADMIN_UIDS: 'firebase_owner_uid_only',
      },
      async () => {
        // 1) Unauthenticated /api/admin/overview -> 401
        const unauthAdmin = await fetch(`${baseUrl}/api/admin/overview`, {
          headers: {
            'x-admin-email': 'spoof@example.com',
            'x-user-role': 'admin',
          },
        });
        assert.equal(unauthAdmin.status, 401);

        // 2) Invalid email on /api/auth/otp/send -> 400
        const badEmailRes = await fetch(`${baseUrl}/api/auth/otp/send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'not-an-email' }),
        });
        assert.equal(badEmailRes.status, 400);

        // 3) Seed OTP challenge directly in server memory via requestEmailOtp customSender
        let issuedCode = '';
        const otpSend = await requestEmailOtp({
          email: 'member@example.com',
          customSender: async (msg) => {
            const m = msg.text.match(/\b(\d{6})\b/);
            if (m) issuedCode = m[1];
          },
        });
        assert.equal(otpSend.ok, true);
        assert.match(issuedCode, /^\d{6}$/);

        // 4) Verify via HTTP /api/auth/otp/verify -> sets HttpOnly cookie & returns sessionToken
        const verifyRes = await fetch(`${baseUrl}/api/auth/otp/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'member@example.com',
            code: issuedCode,
            name: 'Member User',
          }),
        });
        assert.equal(verifyRes.status, 200);
        const setCookieHeader = verifyRes.headers.get('set-cookie') || '';
        assert.ok(setCookieHeader.includes('kyron_auth_session='));
        assert.ok(setCookieHeader.toLowerCase().includes('httponly'));

        const verifyBody = await verifyRes.json();
        assert.equal(verifyBody.success, true);
        assert.equal(verifyBody.user.authMethod, 'email_otp');
        assert.equal(verifyBody.user.isAdmin, false);
        assert.ok(verifyBody.sessionToken.startsWith('kyron_otp_v1.'));
        assert.ok(verifyOtpSessionToken(verifyBody.sessionToken));

        // 5) Replay of same OTP code fails (single-use)
        const replayRes = await fetch(`${baseUrl}/api/auth/otp/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'member@example.com', code: issuedCode }),
        });
        assert.equal(replayRes.status, 400);

        // 6) Cookie-authenticated GET /api/auth/session -> authenticated user, isAdmin: false
        const cookiePair = setCookieHeader.split(';')[0];
        const sessionByCookie = await fetch(`${baseUrl}/api/auth/session`, {
          headers: { Cookie: cookiePair },
        });
        assert.equal(sessionByCookie.status, 200);
        const sessionCookieJson = await sessionByCookie.json();
        assert.equal(sessionCookieJson.authenticated, true);
        assert.equal(sessionCookieJson.user.isAdmin, false);
        assert.equal(sessionCookieJson.user.authMethod, 'email_otp');

        // 7) Signed-in Email OTP user accessing /api/admin/overview -> 403 Forbidden
        const adminAsOtp = await fetch(`${baseUrl}/api/admin/overview`, {
          headers: {
            Authorization: `Bearer ${verifyBody.sessionToken}`,
            'x-user-role': 'admin',
          },
        });
        assert.equal(adminAsOtp.status, 403);

        // 8) /api/subscription/status recognizes OTP user and returns isAdmin: false
        const subStatusRes = await fetch(`${baseUrl}/api/subscription/status`, {
          headers: { Cookie: cookiePair },
        });
        assert.equal(subStatusRes.status, 200);
        const subJson = await subStatusRes.json();
        assert.equal(subJson.authenticated, true);
        assert.equal(subJson.isAdmin, false);
        assert.equal(subJson.user.authMethod, 'email_otp');

        // 9) POST /api/auth/logout clears session cookie
        const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST' });
        assert.equal(logoutRes.status, 200);
        const clearedCookie = logoutRes.headers.get('set-cookie') || '';
        assert.ok(clearedCookie.includes('kyron_auth_session=;'));
      }
    );
  } finally {
    await close();
  }
});

test('Email OTP Provider Diagnostics, Error Classification, and HTTP Send-to-Session Flow (zero secret leaks)', async () => {
  resetOtpStoresForTests();
  const { baseUrl, close } = await startTestServer();
  const prevFetch = globalThis.fetch;

  try {
    // 1) Placeholder env values are ignored rather than causing broken sends
    await withEnvBackup(
      {
        RESEND_API_KEY: '"MY_RESEND_API_KEY"',
        EMAIL_FROM: '"KYRON AI <noreply@kyron.ai>"',
      },
      async () => {
        const status = getEmailProviderStatus();
        assert.equal(status.configured, false);
        assert.ok(status.missingEnvVars.includes('SMTP_HOST'));
        assert.ok(status.missingEnvVars.includes('SMTP_PASS'));
      }
    );

    // 2) Optional fallback: custom-domain Resend + EMAIL_FROM reports configured & surfaces safe domain/auth errors
    await withEnvBackup(
      {
        RESEND_API_KEY: '"re_secret_test_value_should_never_leak"',
        EMAIL_FROM: '"KYRON AI <noreply@kyron.ai>"',
        AUTH_SESSION_SECRET: 'otp-flow-integration-secret-32-chars!',
      },
      async () => {
        const statusRes = await prevFetch(`${baseUrl}/api/auth/otp/status`);
        assert.equal(statusRes.status, 200);
        const statusJson = (await statusRes.json()) as any;
        assert.equal(statusJson.configured, true);
        assert.equal(statusJson.provider, 'resend');
        assert.equal(statusJson.resendFallbackConfigured, true);
        assert.equal(statusJson.smtpConfigured, false);
        assert.equal(statusJson.fromDomain, 'kyron.ai');
        assert.equal(statusJson.senderPermittedForAllRecipients, true);
        assert.equal(statusJson.sessionSecretConfigured, true);

        // Unverified sender domain from Resend (HTTP 403) returns actionable 502 without leaking key
        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
          if (url === 'https://api.resend.com/emails') {
            return new Response(
              JSON.stringify({
                statusCode: 403,
                name: 'validation_error',
                message: 'The kyron.ai domain is not verified. Please verify your domain.',
              }),
              { status: 403, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return prevFetch(input, init);
        }) as typeof fetch;

        const unverifiedSend = await prevFetch(`${baseUrl}/api/auth/otp/send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'user@example.com' }),
        });
        assert.equal(unverifiedSend.status, 502);
        const unverifiedJson = (await unverifiedSend.json()) as any;
        assert.equal(unverifiedJson.code, 'OTP_DELIVERY_FAILED');
        assert.equal(unverifiedJson.deliveryCategory, 'unverified_sender');
        assert.match(unverifiedJson.error || '', /not verified/i);
        assert.equal(JSON.stringify(unverifiedJson).includes('re_secret_test_value_should_never_leak'), false);

        // Invalid API key from Resend (HTTP 401) returns invalid_credentials without leaking key
        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
          if (url === 'https://api.resend.com/emails') {
            return new Response(
              JSON.stringify({ statusCode: 401, name: 'validation_error', message: 'API key is invalid' }),
              { status: 401, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return prevFetch(input, init);
        }) as typeof fetch;

        const invalidKeySend = await prevFetch(`${baseUrl}/api/auth/otp/send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'user@example.com' }),
        });
        assert.equal(invalidKeySend.status, 502);
        const invalidKeyJson = (await invalidKeySend.json()) as any;
        assert.equal(invalidKeyJson.deliveryCategory, 'invalid_credentials');
        assert.equal(JSON.stringify(invalidKeyJson).includes('re_secret_test_value_should_never_leak'), false);

        // Resend testing mode (onboarding@resend.dev) NEVER reports configured=true or 200 success without SMTP
        await withEnvBackup({ EMAIL_FROM: 'KYRON AI <onboarding@resend.dev>' }, async () => {
          const sandboxStatusRes = await prevFetch(`${baseUrl}/api/auth/otp/status`);
          const sandboxStatusJson = (await sandboxStatusRes.json()) as any;
          assert.equal(sandboxStatusJson.configured, false);
          assert.equal(sandboxStatusJson.provider, null);
          assert.equal(sandboxStatusJson.testingMode, true);
          assert.equal(sandboxStatusJson.senderPermittedForAllRecipients, false);
          assert.equal(sandboxStatusJson.fromDomain, 'resend.dev');
          assert.ok(sandboxStatusJson.missingEnvVars.includes('SMTP_HOST'));
          assert.ok(sandboxStatusJson.missingEnvVars.some((m: string) => m.includes('EMAIL_FROM')));

          const sandboxSendRes = await prevFetch(`${baseUrl}/api/auth/otp/send`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'other-user@example.com' }),
          });
          assert.equal(sandboxSendRes.status, 503);
          const sandboxSendJson = (await sandboxSendRes.json()) as any;
          assert.equal(sandboxSendJson.code, 'EMAIL_PROVIDER_NOT_CONFIGURED');
          assert.match(sandboxSendJson.error || '', /testing mode/i);
          assert.equal(JSON.stringify(sandboxSendJson).includes('re_secret_test_value_should_never_leak'), false);

          // Gmail SMTP automatically activates as primary provider with TLS 1.2+ & sends to arbitrary users
          await withEnvBackup(
            {
              SMTP_HOST: 'smtp.gmail.com',
              SMTP_PORT: '587',
              SMTP_SECURE: 'false',
              SMTP_USER: 'sender.account@gmail.com',
              SMTP_PASS: 'abcd efgh ijkl mnop',
              EMAIL_FROM: 'KYRON AI <sender.account@gmail.com>',
            },
            async () => {
              const smtpStatusRes = await prevFetch(`${baseUrl}/api/auth/otp/status`);
              const smtpStatusJson = (await smtpStatusRes.json()) as any;
              assert.equal(smtpStatusJson.configured, true);
              assert.equal(smtpStatusJson.provider, 'smtp');
              assert.equal(smtpStatusJson.smtpConfigured, true);
              assert.equal(smtpStatusJson.tlsEnforced, true);
              assert.equal(smtpStatusJson.providerMode, 'gmail_smtp');
              assert.equal(smtpStatusJson.fromDomain, 'gmail.com');
              assert.equal(smtpStatusJson.testingMode, false);
              assert.equal(smtpStatusJson.senderPermittedForAllRecipients, true);
              assert.equal(JSON.stringify(smtpStatusJson).includes('sender.account@gmail.com'), false);
              assert.equal(JSON.stringify(smtpStatusJson).includes('abcd'), false);

              const tls587 = buildSmtpTransportConfig();
              assert.equal(tls587.host, 'smtp.gmail.com');
              assert.equal(tls587.port, 587);
              assert.equal(tls587.secure, false);
              assert.equal(tls587.requireTLS, true);
              assert.equal(tls587.tls.minVersion, 'TLSv1.2');
              assert.equal(tls587.tls.rejectUnauthorized, true);
              assert.equal(tls587.auth.pass, 'abcdefghijklmnop');

              await withEnvBackup({ SMTP_PORT: '465', SMTP_SECURE: 'true' }, async () => {
                const ssl465 = buildSmtpTransportConfig();
                assert.equal(ssl465.port, 465);
                assert.equal(ssl465.secure, true);
                assert.equal(ssl465.requireTLS, false);
                assert.equal(ssl465.tls.minVersion, 'TLSv1.2');
                assert.equal(ssl465.tls.rejectUnauthorized, true);
                const status465 = getEmailProviderStatus();
                assert.equal(status465.smtpPort, 465);
                assert.equal(status465.smtpSecureSsl, true);
              });

              // Full HTTP POST /api/auth/otp/send -> Gmail SMTP dispatch -> verify -> session -> failure cases (no secret leaks)
              resetOtpStoresForTests();
              let smtpDeliveredOtp = '';
              setSmtpSendOverrideForTests(async (mail) => {
                assert.match(mail.from, /sender\.account@gmail\.com/);
                assert.equal(mail.to, 'normal.user@example.com');
                const m = mail.text.match(/\b(\d{6})\b/);
                if (m) smtpDeliveredOtp = m[1];
                return { accepted: [mail.to], rejected: [] };
              });

              const smtpSendHttpRes = await prevFetch(`${baseUrl}/api/auth/otp/send`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify({ email: 'normal.user@example.com' }),
              });
              assert.equal(smtpSendHttpRes.status, 200);
              const smtpSendHttpJson = (await smtpSendHttpRes.json()) as any;
              assert.equal(smtpSendHttpJson.success, true);
              assert.equal(smtpSendHttpJson.provider, 'smtp');
              assert.match(smtpDeliveredOtp, /^\d{6}$/);

              // Invalid OTP over HTTP -> 401 OTP_INVALID
              const smtpWrongVerify = await prevFetch(`${baseUrl}/api/auth/otp/verify`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify({
                  email: 'normal.user@example.com',
                  code: smtpDeliveredOtp === '111111' ? '222222' : '111111',
                }),
              });
              assert.equal(smtpWrongVerify.status, 401);

              // Valid OTP over HTTP -> 200 + session persistence + Admin blocked (403)
              const nonAdminVerifyRes = await prevFetch(`${baseUrl}/api/auth/otp/verify`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: 'normal.user@example.com', code: smtpDeliveredOtp, name: 'Regular User' }),
              });
              assert.equal(nonAdminVerifyRes.status, 200);
              const nonAdminCookie = (nonAdminVerifyRes.headers.get('set-cookie') || '').split(';')[0];
              const nonAdminBody = (await nonAdminVerifyRes.json()) as any;
              assert.equal(nonAdminBody.user.email, 'normal.user@example.com');
              assert.equal(nonAdminBody.user.isAdmin, false);
              assert.equal(nonAdminBody.user.authMethod, 'email_otp');

              // Single-use code replay rejected -> 400 OTP_NOT_FOUND
              const replayVerify = await prevFetch(`${baseUrl}/api/auth/otp/verify`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: 'normal.user@example.com', code: smtpDeliveredOtp }),
              });
              assert.equal(replayVerify.status, 400);

              const nonAdminSession = await prevFetch(`${baseUrl}/api/auth/session`, {
                headers: { Cookie: nonAdminCookie },
              });
              const nonAdminSessionJson = (await nonAdminSession.json()) as any;
              assert.equal(nonAdminSessionJson.authenticated, true);
              assert.equal(nonAdminSessionJson.user.isAdmin, false);

              const nonAdminAdminBlock = await prevFetch(`${baseUrl}/api/admin/overview`, {
                headers: { Cookie: nonAdminCookie },
              });
              assert.equal(nonAdminAdminBlock.status, 403);

              // Provider failure via HTTP /api/auth/otp/send (e.g. invalid App Password) -> 502 OTP_DELIVERY_FAILED without leaking SMTP_PASS
              resetOtpStoresForTests();
              setSmtpSendOverrideForTests(async () => {
                const e: any = new Error(
                  'Invalid login: 535-5.7.8 Username and Password not accepted for abcd efgh ijkl mnop'
                );
                e.responseCode = 535;
                e.code = 'EAUTH';
                throw e;
              });
              const smtpFailRes = await prevFetch(`${baseUrl}/api/auth/otp/send`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: 'another.user@example.com' }),
              });
              assert.equal(smtpFailRes.status, 502);
              const smtpFailJson = (await smtpFailRes.json()) as any;
              assert.equal(smtpFailJson.code, 'OTP_DELIVERY_FAILED');
              assert.equal(smtpFailJson.deliveryCategory, 'invalid_credentials');
              assert.equal(JSON.stringify(smtpFailJson).includes('abcdefghijklmnop'), false);
              assert.equal(JSON.stringify(smtpFailJson).includes('abcd efgh ijkl mnop'), false);
              setSmtpSendOverrideForTests(null);
            }
          );
        });

        // Brevo with a consumer webmail domain is rejected as non-configured with DMARC warning
        await withEnvBackup(
          {
            RESEND_API_KEY: undefined,
            BREVO_API_KEY: 'xkeysib-test-brevo-key',
            EMAIL_FROM: 'sender@gmail.com',
          },
          async () => {
            const brevoConsumerStatus = getEmailProviderStatus();
            assert.equal(brevoConsumerStatus.configured, false);
            assert.equal(brevoConsumerStatus.provider, null);
            assert.equal(brevoConsumerStatus.senderPermittedForAllRecipients, false);
            assert.ok(brevoConsumerStatus.warnings.some((w) => /DKIM\/DMARC/i.test(w)));
          }
        );

        // Gmail SMTP error classification gives actionable App Password & daily quota diagnostics without leaks
        const smtpAuthErr = classifyEmailDeliveryError(
          {
            message: '535-5.7.8 Username and Password not accepted. Application-specific password required.',
            providerCode: 'EAUTH',
          },
          'smtp'
        );
        assert.equal(smtpAuthErr.category, 'invalid_credentials');
        assert.match(smtpAuthErr.publicMessage, /App Password/i);

        const smtpRateErr = classifyEmailDeliveryError(
          {
            message: '550-5.4.5 Daily user sending limit exceeded.',
            providerCode: '550',
          },
          'smtp'
        );
        assert.equal(smtpRateErr.category, 'rate_limited');

        const resendSandboxErr = classifyEmailDeliveryError(
          {
            message: 'You can only send testing emails to your own email address (owner@example.com).',
            httpStatus: 403,
          },
          'resend'
        );
        assert.equal(resendSandboxErr.category, 'sandbox_recipient_restricted');

        // 3) Full end-to-end HTTP OTP send -> cooldown -> wrong code -> verify -> refresh persistence -> expired OTP
        resetOtpStoresForTests();
        let capturedHttpOtp = '';
        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
          if (url === 'https://api.resend.com/emails') {
            const payload = JSON.parse(String(init?.body || '{}'));
            const m = String(payload.text || '').match(/\b(\d{6})\b/);
            if (m) capturedHttpOtp = m[1];
            return new Response(JSON.stringify({ id: 'email_test_ok_123' }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return prevFetch(input, init);
        }) as typeof fetch;

        // Invalid email via HTTP returns 400 INVALID_EMAIL
        const invalidEmailHttpRes = await prevFetch(`${baseUrl}/api/auth/otp/send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ email: 'not-valid' }),
        });
        assert.equal(invalidEmailHttpRes.status, 400);
        const invalidEmailHttpJson = (await invalidEmailHttpRes.json()) as any;
        assert.equal(invalidEmailHttpJson.code, 'INVALID_EMAIL');

        const sendOkRes = await prevFetch(`${baseUrl}/api/auth/otp/send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ email: 'kumarsachin870970@gmail.com' }),
        });
        assert.equal(sendOkRes.status, 200);
        assert.equal(sendOkRes.headers.get('cache-control'), 'no-store');
        const sendOkJson = (await sendOkRes.json()) as any;
        assert.equal(sendOkJson.success, true);
        assert.equal(sendOkJson.email, 'kumarsachin870970@gmail.com');
        assert.equal(sendOkJson.provider, 'resend');
        assert.match(capturedHttpOtp, /^\d{6}$/);

        // Immediate second HTTP send triggers 429 OTP_COOLDOWN with retryAfterSeconds
        const cooldownHttpRes = await prevFetch(`${baseUrl}/api/auth/otp/send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ email: 'kumarsachin870970@gmail.com' }),
        });
        assert.equal(cooldownHttpRes.status, 429);
        const cooldownHttpJson = (await cooldownHttpRes.json()) as any;
        assert.equal(cooldownHttpJson.code, 'OTP_COOLDOWN');
        assert.ok(Number(cooldownHttpJson.retryAfterSeconds) > 0);

        // Wrong code over HTTP returns 401 OTP_INVALID
        const wrongCode = capturedHttpOtp === '000000' ? '999999' : '000000';
        const wrongVerifyRes = await prevFetch(`${baseUrl}/api/auth/otp/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            email: 'kumarsachin870970@gmail.com',
            code: wrongCode,
          }),
        });
        assert.equal(wrongVerifyRes.status, 401);
        const wrongVerifyJson = (await wrongVerifyRes.json()) as any;
        assert.equal(wrongVerifyJson.code, 'OTP_INVALID');

        const verifyOkRes = await prevFetch(`${baseUrl}/api/auth/otp/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            email: 'kumarsachin870970@gmail.com',
            code: capturedHttpOtp,
            name: 'OTP Owner Test',
          }),
        });
        assert.equal(verifyOkRes.status, 200);
        assert.equal(verifyOkRes.headers.get('cache-control'), 'no-store');
        const cookieHeader = (verifyOkRes.headers.get('set-cookie') || '').split(';')[0];
        assert.ok(cookieHeader.startsWith('kyron_auth_session='));

        // Simulated browser page refresh checks /api/auth/session via HttpOnly cookie
        const refreshSessionRes = await prevFetch(`${baseUrl}/api/auth/session`, {
          headers: { Cookie: cookieHeader },
        });
        assert.equal(refreshSessionRes.status, 200);
        assert.equal(refreshSessionRes.headers.get('cache-control'), 'no-store');
        const refreshSession = (await refreshSessionRes.json()) as any;
        assert.equal(refreshSession.authenticated, true);
        assert.equal(refreshSession.user.authMethod, 'email_otp');
        assert.equal(refreshSession.user.isAdmin, false, 'OTP session must NEVER grant Owner Admin even for owner email');

        // Confirm Admin Dashboard API remains strictly 403 for Email OTP sessions
        const adminBlockedRes = await prevFetch(`${baseUrl}/api/admin/overview`, {
          headers: { Cookie: cookieHeader },
        });
        assert.equal(adminBlockedRes.status, 403);

        // Expired OTP over HTTP returns 400 OTP_EXPIRED
        let expiredOtp = '';
        await requestEmailOtp({
          email: 'expired-http@example.com',
          nowMs: Date.now() - OTP_TTL_MS - 10_000,
          customSender: async (msg) => {
            const m = msg.text.match(/\b(\d{6})\b/);
            if (m) expiredOtp = m[1];
          },
        });
        const expiredVerifyRes = await prevFetch(`${baseUrl}/api/auth/otp/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            email: 'expired-http@example.com',
            code: expiredOtp,
          }),
        });
        assert.equal(expiredVerifyRes.status, 400);
        const expiredVerifyJson = (await expiredVerifyRes.json()) as any;
        assert.equal(expiredVerifyJson.code, 'OTP_EXPIRED');
      }
    );
  } finally {
    globalThis.fetch = prevFetch;
    await close();
  }
});

test('Voice & Transcribe API: handles audio/webm;codecs=opus mime normalization without erroring on codec suffix', async () => {
  const { baseUrl, close } = await startTestServer();
  try {
    const emptyRes = await fetch(`${baseUrl}/api/transcribe-audio`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mimeType: 'audio/webm;codecs=opus' }),
    });
    assert.equal(emptyRes.status, 400);

    await withEnvBackup({ GEMINI_API_KEY: undefined }, async () => {
      const noKeyRes = await fetch(`${baseUrl}/api/transcribe-audio`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioData: 'data:audio/webm;codecs=opus;base64,AAAA',
          mimeType: 'audio/webm;codecs=opus',
        }),
      });
      assert.equal(noKeyRes.status, 503);
    });
  } finally {
    await close();
  }
});

test('Image API & Error Middleware: always returns valid JSON (never HTML) and rejects HTML/failed upstreams honestly', async () => {
  const { baseUrl, close } = await startTestServer();
  const prevFetch = globalThis.fetch;
  const prevGeminiKey = process.env.GEMINI_API_KEY;

  try {
    // 1) Malformed JSON body -> JSON 400 (never Express HTML error page)
    const badJsonRes = await fetch(`${baseUrl}/api/generate-image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"prompt": invalid',
    });
    assert.equal(badJsonRes.status, 400);
    assert.match(badJsonRes.headers.get('content-type') || '', /application\/json/i);
    const badJsonBody = (await badJsonRes.json()) as any;
    assert.equal(badJsonBody.code, 'INVALID_JSON');

    // 2) Missing prompt -> JSON 400
    const missingPromptRes = await fetch(`${baseUrl}/api/generate-image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ style: 'photorealistic' }),
    });
    assert.equal(missingPromptRes.status, 400);
    assert.match(missingPromptRes.headers.get('content-type') || '', /application\/json/i);
    const missingPromptBody = (await missingPromptRes.json()) as any;
    assert.equal(missingPromptBody.code, 'PROMPT_REQUIRED');

    // 3) Locked/unauthenticated caller returns structured JSON 403 (never HTML)
    const lockedImgRes = await prevFetch(`${baseUrl}/api/generate-image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'a mountain sunrise', aspectRatio: '1:1' }),
    });
    assert.equal(lockedImgRes.status, 403);
    assert.match(lockedImgRes.headers.get('content-type') || '', /application\/json/i);
    const lockedImgBody = (await lockedImgRes.json()) as any;
    assert.equal(lockedImgBody.code, 'FEATURE_LOCKED');

    // Grant Pro tier via server repository for an authenticated OTP user to verify upstream HTML rejection
    resetOtpStoresForTests();
    let imgOtpCode = '';
    await withEnvBackup(
      {
        RESEND_API_KEY: 're_test_key_img',
        EMAIL_FROM: 'auth@kyron.ai',
        AUTH_SESSION_SECRET: 'http-unit-test-secret-key-min-32-chars',
      },
      async () => {
        await requestEmailOtp({
          email: 'imagetest@example.com',
          customSender: async (msg) => {
            const m = msg.text.match(/\b(\d{6})\b/);
            if (m) imgOtpCode = m[1];
          },
        });
        const vRes = await prevFetch(`${baseUrl}/api/auth/otp/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'imagetest@example.com', code: imgOtpCode }),
        });
        const vJson = (await vRes.json()) as any;
        await adminGrantOrRevokeSubscription({
          targetUserId: vJson.user.uid,
          targetEmail: 'imagetest@example.com',
          plan: 'pro',
          interval: 'monthly',
          action: 'grant',
        });

        // 4) Pollinations returning HTML 200 -> rejected cleanly with JSON 502 (never data:text/html)
        delete process.env.GEMINI_API_KEY;
        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
          if (url.startsWith(baseUrl)) {
            return prevFetch(input, init);
          }
          return new Response('<!doctype html><html><body>Cloudflare error</body></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        }) as typeof fetch;

        const upstreamHtmlRes = await prevFetch(`${baseUrl}/api/generate-image`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${vJson.sessionToken}`,
          },
          body: JSON.stringify({ prompt: 'a mountain sunrise', aspectRatio: '1:1' }),
        });
        assert.equal(upstreamHtmlRes.status, 502);
        assert.match(upstreamHtmlRes.headers.get('content-type') || '', /application\/json/i);
        const upstreamHtmlBody = (await upstreamHtmlRes.json()) as any;
        assert.equal(upstreamHtmlBody.code, 'IMAGE_UPSTREAM_UNAVAILABLE');

        // 5) /api/edit-image invalid data URL -> JSON 400; valid image with failed upstream -> JSON 502 (never fake 200)
        const badEditRes = await prevFetch(`${baseUrl}/api/edit-image`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${vJson.sessionToken}`,
          },
          body: JSON.stringify({ image: 'not-a-data-url', instruction: 'make sky sunset' }),
        });
        assert.equal(badEditRes.status, 400);
        assert.match(badEditRes.headers.get('content-type') || '', /application\/json/i);

        const failedEditRes = await prevFetch(`${baseUrl}/api/edit-image`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${vJson.sessionToken}`,
          },
          body: JSON.stringify({
            image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
            instruction: 'add neon glow',
          }),
        });
        assert.equal(failedEditRes.status, 502);
        assert.match(failedEditRes.headers.get('content-type') || '', /application\/json/i);
        const failedEditBody = (await failedEditRes.json()) as any;
        assert.equal(failedEditBody.code, 'IMAGE_EDIT_UNAVAILABLE');
      }
    );

    // 6) Unmatched /api/* returns JSON 404
    const notFoundRes = await prevFetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(notFoundRes.status, 404);
    assert.match(notFoundRes.headers.get('content-type') || '', /application\/json/i);
    const notFoundBody = (await notFoundRes.json()) as any;
    assert.equal(notFoundBody.code, 'API_ROUTE_NOT_FOUND');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGeminiKey;
    await close();
  }
});

test('Persistence Diagnostics: reports mode, project, database, and warning cleanly without leaking secrets', async () => {
  const diag = await getPersistenceDiagnosticsAsync(true);
  assert.ok(diag.mode === 'firestore' || diag.mode === 'memory_fallback');
  assert.equal(typeof diag.firestoreConnected, 'boolean');
  assert.equal(typeof diag.projectId, 'string');
  assert.equal(typeof diag.databaseId, 'string');
  assert.ok(diag.projectId.length > 0);
  assert.ok(diag.databaseId.length > 0);
  assert.equal(typeof diag.reason, 'string');
  assert.ok(diag.reason.length > 0);
  if (!diag.firestoreConnected) {
    assert.equal(diag.mode, 'memory_fallback');
    assert.ok(diag.warning && diag.warning.includes('FIREBASE_SERVICE_ACCOUNT_JSON'));
  }

  const probe = await verifyFirestoreReadWritePersistence();
  assert.equal(probe.projectId, diag.projectId);
  assert.equal(probe.databaseId, diag.databaseId);
  assert.equal(probe.mode, probe.ok ? 'firestore' : 'memory_fallback');
  assert.equal(typeof probe.writeOk, 'boolean');
  assert.equal(typeof probe.readOk, 'boolean');
  assert.equal(typeof probe.deleteOk, 'boolean');
  if (!probe.ok) {
    assert.ok(typeof probe.errorMessage === 'string' && probe.errorMessage.length > 0);
  }
});

test('Persistence Test API & Health Status: /api/admin/persistence/test enforces owner-only RBAC and /api/health reports safe persistence status', async () => {
  const { baseUrl, close } = await startTestServer();
  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as any;
    assert.ok(health.persistence);
    assert.ok(health.persistence.mode === 'firestore' || health.persistence.mode === 'memory_fallback');
    assert.equal(typeof health.persistence.projectId, 'string');
    assert.equal(typeof health.persistence.databaseId, 'string');

    const unauthRes = await fetch(`${baseUrl}/api/admin/persistence/test`, { method: 'POST' });
    assert.equal(unauthRes.status, 401);

    const nonAdminSession = issueOtpSessionToken({
      email: 'nonadmin@example.com',
      name: 'Non Admin',
    });
    const nonAdminRes = await fetch(`${baseUrl}/api/admin/persistence/test`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${nonAdminSession.token}`,
      },
    });
    assert.equal(nonAdminRes.status, 403);
  } finally {
    await close();
  }
});

test('Security & UI Invariants: owner email is NEVER hardcoded in client code and Admin UI is strictly gated', () => {
  const root = process.cwd();
  const clientFiles = [
    'src/hooks/useAuth.ts',
    'src/lib/firebase.ts',
    'src/components/PrivacyCenter.tsx',
    'src/components/AuthGate.tsx',
    'src/components/AuthModal.tsx',
    'src/components/AdminDashboard.tsx',
    'src/components/SubscriptionModal.tsx',
    'src/App.tsx',
  ];

  const ownerEmail = ['kumarsachin870970', 'gmail.com'].join('@');

  for (const rel of clientFiles) {
    const content = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.equal(
      content.includes(ownerEmail),
      false,
      `Owner email must NEVER be exposed in client file ${rel}`
    );
  }

  // Server-side RBAC and Firestore rules must enforce the verified owner email
  const adminLib = fs.readFileSync(path.join(root, 'src/lib/firebase-admin.ts'), 'utf8');
  assert.ok(adminLib.includes(ownerEmail));
  assert.ok(adminLib.includes("params.authMethod !== 'firebase' || !params.emailVerified"));

  const rules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
  assert.ok(rules.includes(ownerEmail));

  const appTsx = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  assert.ok(appTsx.includes('isOwnerAdmin'));
  assert.ok(appTsx.includes('{isOwnerAdmin && isAdminOpen && ('));
  assert.ok(!appTsx.includes('Mobile Ergonomic Bottom Navigation Bar'));

  const voiceModal = fs.readFileSync(path.join(root, 'src/components/VoiceChatModal.tsx'), 'utf8');
  assert.equal(voiceModal.includes('initAudioAnalyser'), false);
});
