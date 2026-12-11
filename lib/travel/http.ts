import { NextRequest, NextResponse } from 'next/server';
import { verifyTravelToken } from '@/lib/travel/session';
import { travelStore, redisConnection } from '@/lib/travel/store';
import { snapshot, TravelError } from '@/lib/travel/state';
import { DuffelProvider } from '@/lib/travel/provider';
import { TravelService } from '@/lib/travel/service';
import { notifyTravelChange } from '@/lib/travel/events';

export async function handle(request: NextRequest, role: 'browser' | 'tool') {
  try {
    const auth = verifyTravelToken((request.headers.get('authorization') || '').replace(/^Bearer /, ''));
    if (!auth || auth.role !== role) return NextResponse.json({ ok: false, code: 'unauthorized', message: 'Invalid travel session.' }, { status: 401 });
    const state = await travelStore.read(auth.id);
    if (state.closed) throw new TravelError('session_closed', 'Start a new test session.', 401);
    if (request.method === 'GET') return NextResponse.json({ ok: true, state: snapshot(state) }, { headers: { 'Cache-Control': 'no-store' } });
    let body: Record<string, unknown>;
    try { body = await request.json(); } catch { throw new TravelError('invalid_json', 'Invalid request body.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new TravelError('invalid_body', 'Expected an object.');
    if (role === 'tool' && body.action === 'reset') throw new TravelError('browser_only', 'Reset is available on screen only.');
    if (role === 'tool') body.acceptedPolicies = false;
    if (['book', 'cancel'].includes(String(body.action)) && !await redisConnection().exists('{travel-sandbox}:worker-ready')) throw new TravelError('worker_unavailable', 'The booking worker is offline. Your booking has not been queued.', 503);
    const result = await new TravelService(travelStore, new DuffelProvider()).execute(auth.id, body);
    await notifyTravelChange(auth.id);
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const e = error as { code?: string; status?: number };
    const known = error instanceof TravelError;
    return NextResponse.json({ ok: false, code: e.code || 'service_unavailable', message: known ? error.message : 'Travel service unavailable. Your submitted booking may still be processing; check its status before retrying.' }, { status: known ? error.status : 503 });
  }
}
