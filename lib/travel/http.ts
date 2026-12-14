import { randomUUID } from 'node:crypto';
import { travelTrace } from './diagnostics';
import { travelFailure } from './errors';
import { after, NextRequest, NextResponse } from 'next/server';
import { verifyTravelToken } from '@/lib/travel/session';
import { travelStore } from '@/lib/travel/store';
import { dispatchSession } from '@/lib/travel/worker';
import { snapshot, TravelError } from '@/lib/travel/state';
import { DuffelProvider } from '@/lib/travel/provider';
import { TravelService } from '@/lib/travel/service';
import { notifyTravelChange } from '@/lib/travel/events';

export async function handle(request: NextRequest, role: 'browser' | 'tool') {
  const requestId = randomUUID();
  let sessionId: string | undefined;
  let action: string | undefined;
  travelTrace('request_received', { requestId, source: role });
  try {
    const auth = verifyTravelToken((request.headers.get('authorization') || '').replace(/^Bearer /, ''));
    if (!auth || auth.role !== role) {
      travelTrace('request_rejected', { requestId, source: role, code: 'unauthorized' });
      return NextResponse.json({ ok: false, code: 'unauthorized', message: 'Invalid travel session.', requestId }, { status: 401 });
    }
    sessionId = auth.id;
    const state = await travelStore.read(auth.id);
    if (state.closed) throw new TravelError('session_closed', 'Start a new test session.', 401);
    if (request.method === 'GET') {
      travelTrace('snapshot_read', { requestId, source: role, revision: state.revision, ok: true });
      return NextResponse.json({ ok: true, state: snapshot(state), requestId }, { headers: { 'Cache-Control': 'no-store' } });
    }
    let body: Record<string, unknown>;
    try { body = await request.json(); } catch { throw new TravelError('invalid_json', 'Invalid request body.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new TravelError('invalid_body', 'Expected an object.');
    action = ['search', 'select', 'prepare', 'book', 'status', 'cancel_prepare', 'cancel', 'reset'].includes(String(body.action)) ? String(body.action) : 'unknown';
    travelTrace('command_received', { requestId, source: role, action, revision: state.revision });
    if (role === 'tool' && body.action === 'reset') throw new TravelError('browser_only', 'Reset is available on screen only.');
    const provider = new DuffelProvider();
    const result = await new TravelService(travelStore, provider).execute(auth.id, body, role);
    if ((action === 'book' || action === 'cancel') &&
        result.state.operations.some(op => op.id === body.confirmationId && op.status === 'queued')) {
      after(async () => {
        try {
          const processed = await dispatchSession(auth.id, provider);
          travelTrace('after_dispatch', { requestId, action, ok: processed });
        } catch {
          console.error('Travel dispatch interrupted. Pending work is retained in Redis.', requestId);
        }
      });
    }
    const delivered = await notifyTravelChange(auth.id);
    travelTrace('command_result', { requestId, source: role, action, revision: result.state.revision, ok: true });
    travelTrace('rtm_notification', { requestId, ok: delivered, revision: result.state.revision });
    return NextResponse.json({ ...result, requestId }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const failure = travelFailure(error, action);
    let current;
    if (sessionId) {
      try { current = snapshot(await travelStore.read(sessionId)); await notifyTravelChange(sessionId); } catch { /* Preserve the original failure if state is unavailable. */ }
    }
    travelTrace('command_result', { requestId, source: role, action, ok: false, code: failure.code, revision: current?.revision });
    return NextResponse.json({ ok: false, code: failure.code, message: failure.message, state: current, requestId }, { status: failure.status, headers: { 'Cache-Control': 'no-store' } });
  }
}
