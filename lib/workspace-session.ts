import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { NextRequest, NextResponse } from 'next/server';

const COOKIE_NAME = 'scenario-workspace-03';
const localSecret = randomBytes(32);

function signature(participantId: string) {
  const secret = process.env.SCENARIO_SESSION_SECRET || process.env.NEXT_AGORA_APP_CERTIFICATE || localSecret;
  return createHmac('sha256', secret)
    .update(`${COOKIE_NAME}:${participantId}`)
    .digest('base64url');
}

export function workspaceSessionCookie(participantId: string) {
  return `${COOKIE_NAME}=${participantId}.${signature(participantId)}`;
}

export function readWorkspaceParticipant(request: NextRequest) {
  const [participantId, supplied, extra] = request.cookies.get(COOKIE_NAME)?.value.split('.') ?? [];
  if (!participantId || !supplied || extra !== undefined) return null;

  const expected = signature(participantId);
  return Buffer.byteLength(supplied) === expected.length &&
    timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))
    ? participantId
    : null;
}

export function getWorkspaceSession(request: NextRequest) {
  const existing = readWorkspaceParticipant(request);
  const participantId = existing ?? randomUUID();

  return {
    participantId,
    respond(response: NextResponse) {
      response.headers.set('Cache-Control', 'private, no-store');
      if (!existing) {
        response.cookies.set(COOKIE_NAME, `${participantId}.${signature(participantId)}`, {
          httpOnly: true,
          sameSite: 'lax',
          secure: request.nextUrl.protocol === 'https:',
          path: '/',
        });
      }
      return response;
    },
  };
}
