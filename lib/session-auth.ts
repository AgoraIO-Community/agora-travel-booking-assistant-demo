import crypto from 'node:crypto';

const DEFAULT_TTL_SECONDS = 3600;
const DEV_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

export interface DemoSessionClaims {
  channelName: string;
  requesterId: string;
  iat: number;
  exp: number;
}

export type DemoSessionVerification =
  | {
      valid: true;
      channelName: string;
      requesterId: string;
      iat: number;
      exp: number;
    }
  | {
      valid: false;
      error: string;
    };

export function getSessionAuthSecret(explicitSecret?: string): string {
  const secret =
    explicitSecret?.trim() ||
    process.env.SCENARIO_SESSION_SECRET?.trim() ||
    process.env.NEXT_AGORA_APP_CERTIFICATE?.trim() ||
    DEV_FALLBACK_SECRET;
  return secret;
}

function signPayload(encodedPayload: string, secret: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(encodedPayload)
    .digest('base64url');
}

/**
 * Signs an HMAC-SHA256 session token bound to an Agora channel and requester UID
 * so HTTP tool calls cannot spoof participant identity.
 */
export function signDemoSessionToken(params: {
  channelName: string;
  requesterId: string;
  secret?: string;
  ttlSeconds?: number;
  nowSeconds?: number;
}): string {
  const now = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  const ttl = params.ttlSeconds ?? DEFAULT_TTL_SECONDS;
  const claims: DemoSessionClaims = {
    channelName: params.channelName,
    requesterId: params.requesterId,
    iat: now,
    exp: now + ttl,
  };
  const encodedPayload = Buffer.from(JSON.stringify(claims), 'utf8').toString(
    'base64url',
  );
  const sig = signPayload(encodedPayload, getSessionAuthSecret(params.secret));
  return `${encodedPayload}.${sig}`;
}

/**
 * Verifies an `X-Demo-Session` HMAC token and returns the authenticated scope.
 */
export function verifyDemoSessionToken(
  token: string | null | undefined,
  options?: { secret?: string; nowSeconds?: number },
): DemoSessionVerification {
  if (!token || typeof token !== 'string') {
    return { valid: false, error: 'Missing X-Demo-Session header' };
  }
  const parts = token.trim().split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, error: 'Malformed X-Demo-Session token' };
  }
  const [encodedPayload, providedSig] = parts;
  const expectedSig = signPayload(
    encodedPayload,
    getSessionAuthSecret(options?.secret),
  );
  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return { valid: false, error: 'Invalid X-Demo-Session signature' };
  }

  let claims: Partial<DemoSessionClaims>;
  try {
    claims = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8'),
    ) as Partial<DemoSessionClaims>;
  } catch {
    return { valid: false, error: 'Unreadable X-Demo-Session payload' };
  }

  if (
    typeof claims.channelName !== 'string' ||
    !claims.channelName.trim() ||
    typeof claims.requesterId !== 'string' ||
    !claims.requesterId.trim() ||
    typeof claims.iat !== 'number' ||
    typeof claims.exp !== 'number'
  ) {
    return { valid: false, error: 'Incomplete X-Demo-Session claims' };
  }

  const now = options?.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (claims.exp <= now) {
    return { valid: false, error: 'Expired X-Demo-Session token' };
  }

  return {
    valid: true,
    channelName: claims.channelName,
    requesterId: claims.requesterId,
    iat: claims.iat,
    exp: claims.exp,
  };
}
