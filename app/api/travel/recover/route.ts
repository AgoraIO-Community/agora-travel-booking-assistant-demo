import { timingSafeEqual } from 'node:crypto';
import { DuffelProvider } from '@/lib/travel/provider';
import { travelStore } from '@/lib/travel/store';
import { dispatchSession } from '@/lib/travel/worker';

export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const header = Buffer.from(request.headers.get('authorization') ?? '');
  const expected = Buffer.from('Bearer ' + secret);
  if (!secret || header.length !== expected.length || !timingSafeEqual(header, expected)) {
    return new Response(null, { status: 401 });
  }

  // Bound concurrent Duffel requests and give every pending session a chance on each run.
  const ids = await travelStore.active(8);
  const provider = new DuffelProvider();
  const results = await Promise.allSettled(ids.map(id => dispatchSession(id, provider)));
  const failed = results.filter(result => result.status === 'rejected').length;
  const processed = results.filter(result => result.status === 'fulfilled' && result.value).length;
  return Response.json({ processed, failed }, {
    status: failed ? 503 : 200, headers: { 'Cache-Control': 'no-store' },
  });
}
