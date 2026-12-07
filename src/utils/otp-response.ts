export interface ParsedSendOtpResult {
  email: string;
  expiresInSeconds: number;
  resendCooldownSeconds: number;
  provider: string;
}

export interface ParsedVerifyOtpResult {
  user: {
    uid: string;
    email: string;
    name?: string;
    emailVerified?: boolean;
    isAdmin?: boolean;
    authMethod?: string;
  };
  sessionToken: string;
  needsDisplayName?: boolean;
}

export function parseOtpSendResponse(params: {
  ok: boolean;
  status: number;
  contentType?: string;
  redirected?: boolean;
  rawText: string;
  fallbackEmail: string;
}): ParsedSendOtpResult {
  const cleanedText = String(params.rawText || '').replace(/^\uFEFF/, '').trim();
  const ct = String(params.contentType || '').toLowerCase();
  const looksLikeHtml = ct.includes('text/html') || cleanedText.startsWith('<');

  let data: any = null;
  if (cleanedText && !looksLikeHtml) {
    try {
      const parsed = JSON.parse(cleanedText);
      if (parsed && typeof parsed === 'object') {
        data = parsed;
      }
    } catch {
      data = null;
    }
  }

  if (params.ok && data) {
    const explicitFailure =
      data.success === false || (typeof data.error === 'string' && data.error.trim().length > 0);
    if (!explicitFailure) {
      const confirmedSuccess =
        data.success === true ||
        data.ok === true ||
        data.sent === true ||
        data.accepted === true ||
        (typeof data.email === 'string' && data.email.trim().length > 0);
      if (confirmedSuccess) {
        return {
          email: String(data.email || params.fallbackEmail).trim().toLowerCase(),
          expiresInSeconds: Number(data.expiresInSeconds) || 300,
          resendCooldownSeconds: Number(data.resendCooldownSeconds) || 60,
          provider: String(data.provider || 'email'),
        };
      }
      const unconfirmedErr: any = new Error(
        'Verification server response did not confirm code delivery. Please try again or use Continue with Google.'
      );
      unconfirmedErr.code = 'OTP_UNCONFIRMED_RESPONSE';
      throw unconfirmedErr;
    }
  }

  if (params.ok && !data) {
    const err: any = new Error(
      looksLikeHtml || params.redirected
        ? 'The verification request received an HTML page instead of a JSON response (preview/proxy session may need a refresh). Reload the page and try again, or use Continue with Google.'
        : 'Verification server returned an unreadable response instead of JSON. Please try again or use Continue with Google.'
    );
    err.code =
      looksLikeHtml || params.redirected ? 'OTP_UNEXPECTED_HTML_RESPONSE' : 'OTP_INVALID_JSON_RESPONSE';
    throw err;
  }

  const serverMsg =
    (typeof data?.error === 'string' && data.error.trim()) ||
    (typeof data?.message === 'string' && data.message.trim()) ||
    `Unable to send verification code (HTTP ${params.status}). Please try again or use Continue with Google.`;
  const missingList =
    Array.isArray(data?.missingEnvVars) && data.missingEnvVars.length > 0
      ? ` Missing configuration: ${data.missingEnvVars.join(', ')}.`
      : '';
  const err: any = new Error(`${serverMsg}${missingList}`);
  err.code = data?.code || `HTTP_${params.status}`;
  err.retryAfterSeconds = data?.retryAfterSeconds;
  err.missingEnvVars = data?.missingEnvVars;
  err.deliveryCategory = data?.deliveryCategory;
  throw err;
}

export function parseOtpVerifyResponse(params: {
  ok: boolean;
  status: number;
  contentType?: string;
  redirected?: boolean;
  rawText: string;
}): ParsedVerifyOtpResult {
  const cleanedText = String(params.rawText || '').replace(/^\uFEFF/, '').trim();
  const ct = String(params.contentType || '').toLowerCase();
  const looksLikeHtml = ct.includes('text/html') || cleanedText.startsWith('<');

  let data: any = null;
  if (cleanedText && !looksLikeHtml) {
    try {
      const parsed = JSON.parse(cleanedText);
      if (parsed && typeof parsed === 'object') {
        data = parsed;
      }
    } catch {
      data = null;
    }
  }

  if (params.ok && data && data.success !== false && data.user && data.sessionToken) {
    return {
      user: data.user,
      sessionToken: data.sessionToken,
      needsDisplayName: data.needsDisplayName === true,
    };
  }

  if (params.ok && !data) {
    const err: any = new Error(
      looksLikeHtml || params.redirected
        ? 'The verification check received an HTML page instead of JSON. Reload the page and try again.'
        : 'Verification server returned an unreadable response.'
    );
    err.code = 'OTP_INVALID_JSON_RESPONSE';
    throw err;
  }

  if (params.ok && data && data.success !== false) {
    const err: any = new Error(
      (typeof data.error === 'string' && data.error.trim()) ||
        (typeof data.message === 'string' && data.message.trim()) ||
        'Verification response was incomplete. Please try verifying again.'
    );
    err.code = data.code || 'OTP_INCOMPLETE_RESPONSE';
    throw err;
  }

  const err: any = new Error(
    (typeof data?.error === 'string' && data.error.trim()) ||
      (typeof data?.message === 'string' && data.message.trim()) ||
      `Verification failed (HTTP ${params.status}).`
  );
  err.code = data?.code || `HTTP_${params.status}`;
  err.attemptsRemaining = data?.attemptsRemaining;
  err.retryAfterSeconds = data?.retryAfterSeconds;
  throw err;
}
