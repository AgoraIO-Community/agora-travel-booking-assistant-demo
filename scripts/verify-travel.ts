import assert from 'node:assert/strict';
import { getScenarioTools } from '../lib/agent-tools';
import { initialState, type TravelState, snapshot } from '../lib/travel/state';
import type { StateStore } from '../lib/travel/store';
import { TravelService } from '../lib/travel/service';
import { processSession } from '../lib/travel/worker';
import type { TravelProvider, TravelOption, TravelQuote, TravelBooking } from '../lib/travel/types';
import { createTravelToken, verifyTravelToken } from '../lib/travel/session';

// In-memory adapter is test injection only; application runtime requires Redis.
class TestStore implements StateStore {
  states = new Map<string, TravelState>();
  async create(s: TravelState) { this.states.set(s.id, structuredClone(s)); }
  async read(id: string) { const s = this.states.get(id); assert.ok(s); return structuredClone(s); }
  async update<T>(id: string, change: (s: TravelState) => T) { const s = await this.read(id); const result = change(s); s.revision++; this.states.set(id, s); return result; }
  async active() { return [...this.states.keys()]; }
}
const option: TravelOption = { id: 'off_test', category: 'flight', title: 'Test flight', subtitle: 'JFK to LAX', total: { amount: '100.00', currency: 'USD' }, details: ['Test only'], providerData: { secret: 'must-not-leak' } };
const quote: TravelQuote = { ...option, quoteId: 'off_test' };
const receipt: TravelBooking = { id: 'ord_test', category: 'flight', reference: 'TEST', status: 'confirmed', title: option.title, total: option.total, details: option.details, providerData: {} };
let writes = 0;
let uncertain = false;
const provider: TravelProvider = {
  search: async () => [option], quote: async () => quote,
  book: async () => { writes++; if (uncertain) throw { uncertain: true }; return receipt; },
  retrieve: async b => b, prepareCancellation: async b => ({ id: 'can_test', bookingId: b.id, details: [], providerData: {} }),
  cancel: async b => ({ ...b, status: 'cancelled' }), reconcile: async () => uncertain ? null : receipt,
};
async function setup() {
  const store = new TestStore(); const state = initialState('channel'); await store.create(state);
  const service = new TravelService(store, provider);
  await service.execute(state.id, { action: 'search', category: 'flight', criteria: { origin: 'JFK', destination: 'LAX', startDate: new Date(Date.now() + 86400000 * 14).toISOString().slice(0, 10) } });
  await service.execute(state.id, { action: 'select', offerId: option.id });
  const result = await service.execute(state.id, { action: 'prepare' });
  return { store, id: state.id, service, confirmationId: result.state.review!.confirmationId };
}
async function main() {
  process.env.TRAVEL_SESSION_SECRET = 'test-only-secret-of-at-least-thirty-two-characters';
  const token = createTravelToken('session', 'tool');
  const tools = getScenarioTools('https://tools.example.test', token);
  assert.equal(tools.length, 7);
  assert.ok(tools.every(tool => tool.server?.headers?.Authorization === 'Bearer ' + token));
  assert.deepEqual(verifyTravelToken(token), { id: 'session', role: 'tool' });
  assert.equal(verifyTravelToken(token.replace('.tool.', '.browser.')), null);
  const { store, id, service, confirmationId } = await setup();
  assert.ok(!JSON.stringify(snapshot(await store.read(id))).includes('must-not-leak'));
  await assert.rejects(service.execute(id, { action: 'book', confirmationId: 'wrong' }));
  await service.execute(id, { action: 'book', confirmationId });
  await service.execute(id, { action: 'book', confirmationId });
  assert.equal((await store.read(id)).operations.length, 1);
  assert.equal(writes, 0, 'HTTP command must not execute booking inline');
  await assert.rejects(service.execute(id, { action: 'reset' }));
  await processSession(store, provider, id);
  await processSession(store, provider, id);
  assert.equal(writes, 1);
  assert.equal((await store.read(id)).operations[0].status, 'completed');
  await service.execute(id, { action: 'cancel_prepare', bookingId: receipt.id });
  const cancel = (await store.read(id)).review!;
  await service.execute(id, { action: 'cancel', confirmationId: cancel.confirmationId });
  await processSession(store, provider, id);
  assert.equal((await store.read(id)).bookings[0].status, 'cancelled');
  await service.execute(id, { action: 'reset' });
  await assert.rejects(service.execute(id, { action: 'status' }));

  const second = await setup(); uncertain = true;
  await second.service.execute(second.id, { action: 'book', confirmationId: second.confirmationId });
  await processSession(second.store, provider, second.id);
  assert.equal((await second.store.read(second.id)).operations[0].status, 'reconciling');
  const count = writes;
  await second.store.update(second.id, s => { s.operations[0].nextCheck = 0; });
  await processSession(second.store, provider, second.id);
  assert.equal(writes, count, 'Uncertain operations must reconcile, never resubmit');
  uncertain = false;
  await second.store.update(second.id, s => { s.operations[0].nextCheck = 0; });
  await processSession(second.store, provider, second.id);
  assert.equal((await second.store.read(second.id)).operations[0].status, 'completed');

  const third = await setup();
  await third.store.update(third.id, s => { s.review!.expiresAt = new Date(0).toISOString(); });
  await assert.rejects(third.service.execute(third.id, { action: 'book', confirmationId: third.confirmationId }));
  await third.service.execute(third.id, { action: 'prepare' });
  await third.store.update(third.id, s => { s.review!.quote.privacyPolicies = ['Supplier policy']; });
  await assert.rejects(third.service.execute(third.id, { action: 'book', confirmationId: (await third.store.read(third.id)).review!.confirmationId }));
  console.log('Travel consent, scoped auth, async worker, uncertainty, reset and redaction tests passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
