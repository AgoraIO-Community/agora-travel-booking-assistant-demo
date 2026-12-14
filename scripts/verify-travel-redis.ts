import assert from 'node:assert/strict';
import { RedisStateStore, redisConnection } from '../lib/travel/store';
import { initialState } from '../lib/travel/state';
import { TravelService } from '../lib/travel/service';
import { processSession } from '../lib/travel/worker';
import type { TravelProvider, TravelBooking, TravelQuote } from '../lib/travel/types';

// Explicit opt-in: this exercises Redis only, never Duffel/Agora or an application server.
async function main() {
  assert.ok(process.env.REDIS_URL, 'Set REDIS_URL to an isolated test database.');
  assert.equal(process.env.TRAVEL_REDIS_TEST, 'true', 'Set TRAVEL_REDIS_TEST=true to allow temporary test records.');
  const store = new RedisStateStore(); const redis = redisConnection();
  const ids: string[] = [];
  const quote: TravelQuote = { id: 'off_fixture', quoteId: 'off_fixture', category: 'flight', title: 'Test', subtitle: 'Test', total: { amount: '100', currency: 'USD' }, details: [], providerData: {} };
  const booking: TravelBooking = { id: 'ord_fixture', category: 'flight', reference: 'TEST', status: 'confirmed', title: 'Test', total: quote.total, details: [], providerData: {} };
  let writes = 0; let cancels = 0; let reconciles = 0;
  const provider: TravelProvider = {
    search: async () => [quote], quote: async () => quote,
    book: async () => { writes++; await new Promise(resolve => setTimeout(resolve, 40)); return booking; },
    retrieve: async () => booking,
    prepareCancellation: async () => ({ id: 'can_fixture', bookingId: booking.id, details: [], providerData: {} }),
    cancel: async () => { cancels++; return { ...booking, status: 'cancelled' }; },
    reconcile: async () => { reconciles++; return booking; },
  };
  async function prepared() {
    const state = initialState('redis-test'); ids.push(state.id); await store.create(state);
    const service = new TravelService(store, provider);
    const startDate = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
    await service.execute(state.id, { action: 'search', category: 'flight', criteria: { startDate, origin: 'JFK', destination: 'LAX' } });
    await service.execute(state.id, { action: 'select', offerId: quote.id });
    const review = await service.execute(state.id, { action: 'prepare' });
    return { id: state.id, service, confirmationId: review.state.review!.confirmationId };
  }
  try {
    const first = await prepared();
    await Promise.all(Array.from({ length: 5 }, () => first.service.execute(first.id, { action: 'book', confirmationId: first.confirmationId })));
    assert.equal((await store.read(first.id)).operations.length, 1);
    assert.ok((await store.active()).includes(first.id));
    assert.equal(await redis.ttl('{travel-sandbox}:session:' + first.id), -1, 'Unresolved records cannot expire');
    await Promise.all(Array.from({ length: 5 }, () => processSession(new RedisStateStore(), provider, first.id)));
    assert.equal(writes, 1, 'Concurrent workers must claim a booking once');
    assert.equal((await store.read(first.id)).operations[0].status, 'completed');
    assert.ok(!(await store.active()).includes(first.id));
    assert.ok(await redis.ttl('{travel-sandbox}:session:' + first.id) > 0);

    const review = await first.service.execute(first.id, { action: 'cancel_prepare', bookingId: booking.id });
    const consent = review.state.review!.confirmationId;
    await Promise.all([first.service.execute(first.id, { action: 'cancel', confirmationId: consent }), first.service.execute(first.id, { action: 'cancel', confirmationId: consent })]);
    await processSession(store, provider, first.id);
    await processSession(store, provider, first.id);
    assert.equal(cancels, 1);
    assert.equal((await store.read(first.id)).bookings[0].status, 'cancelled');

    const crashed = await prepared();
    await crashed.service.execute(crashed.id, { action: 'book', confirmationId: crashed.confirmationId });
    await store.update(crashed.id, s => { s.operations[0].status = 'running'; s.operations[0].lease = 'expired-worker'; s.operations[0].leaseUntil = 0; });
    const resumedStore = new RedisStateStore();
    await processSession(resumedStore, provider, crashed.id);
    assert.equal(writes, 1, 'Resumed worker must reconcile expired in-flight work instead of repeating a write');
    assert.equal(reconciles, 1);
    assert.equal((await resumedStore.read(crashed.id)).operations[0].status, 'completed');
    console.log('Real Redis concurrent confirmations/claims, cancellation, TTL/index and expired-worker recovery passed. Provider mocked; Redis process restart durability not tested.');
  } finally {
    for (const id of ids) { await redis.del('{travel-sandbox}:session:' + id); await redis.srem('{travel-sandbox}:pending', id); }
    await redis.quit();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; redisConnection().disconnect(); });
