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
  const searchTool = tools.find(tool => tool.function.name === 'search_travel');
  assert.ok(searchTool);
  assert.match(String(searchTool.function.description), /children are unsupported/i);
  assert.match(String(searchTool.function.description), /-24\.38, -128\.32/);
  const searchCriteria = (searchTool.function.parameters as unknown as { properties: { criteria: { properties: Record<string, { description?: string }> } } }).properties.criteria;
  assert.match(searchCriteria.properties.children.description ?? '', /unsupported/i);
  assert.match(searchCriteria.properties.pickupLocation.description ?? '', /fixed Duffel sandbox/i);
  const selectTool = tools.find(tool => tool.function.name === 'select_travel_option');
  assert.ok(selectTool);
  assert.deepEqual(selectTool.function.parameters.required, ['offerId', 'revision', 'searchGeneration']);
  const prepareTool = tools.find(tool => tool.function.name === 'prepare_travel_booking');
  assert.ok(prepareTool);
  assert.deepEqual(prepareTool.function.parameters.required, ['revision', 'searchGeneration']);
  const bookTool = tools.find(tool => tool.function.name === 'confirm_travel_booking');
  assert.ok(bookTool);
  assert.deepEqual(bookTool.server?.body, { action: 'book', confirmationId: '{{args.confirmationId}}' });
  assert.doesNotMatch(JSON.stringify(bookTool.function.parameters), /acceptedPolicies/);
  assert.ok(tools.every(tool => tool.server?.headers?.Authorization === 'Bearer ' + token));
  assert.deepEqual(verifyTravelToken(token), { id: 'session', role: 'tool' });
  assert.equal(verifyTravelToken(token.replace('.tool.', '.browser.')), null);

  const date = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const childStore = new TestStore(); const childState = initialState('children'); await childStore.create(childState);
  let childSearches = 0;
  const childService = new TravelService(childStore, { ...provider, search: async () => { childSearches++; return [option]; } });
  await assert.rejects(childService.execute(childState.id, {
    action: 'search', category: 'flight', criteria: { startDate: date(14), origin: 'JFK', destination: 'LAX', adults: 2, children: 1 },
  }, 'tool'), { code: 'children_unsupported' });
  assert.equal(childSearches, 0, 'Children must be rejected before provider search');
  const childSnapshot = snapshot(await childStore.read(childState.id));
  assert.equal(childSnapshot.searchError?.code, 'children_unsupported');
  assert.match(childSnapshot.searchError?.message ?? '', /does not support children/i);

  const carStore = new TestStore(); const carState = initialState('car-location'); await carStore.create(carState);
  let carSearches = 0;
  const carLocationService = new TravelService(carStore, { ...provider, search: async () => { carSearches++; return []; } });
  await assert.rejects(carLocationService.execute(carState.id, {
    action: 'search', category: 'car', criteria: { startDate: date(14), endDate: date(18), pickupLocation: 'JFK' },
  }, 'tool'), { code: 'car_test_location_only' });
  assert.equal(carSearches, 0, 'Caller-selected car locations must never reach the provider');
  const carLocationSnapshot = snapshot(await carStore.read(carState.id));
  assert.equal(carLocationSnapshot.searchError?.code, 'car_test_location_only');
  assert.match(carLocationSnapshot.searchError?.message ?? '', /-24\.38, -128\.32/);

  const staleStore = new TestStore(); const staleState = initialState('stale'); await staleStore.create(staleState);
  const oldOption = { ...option, id: 'off_old', title: 'Old result' };
  const newOption = { ...option, id: 'off_new', title: 'Current result' };
  let searchNumber = 0;
  const staleService = new TravelService(staleStore, { ...provider, search: async () => [searchNumber++ === 0 ? oldOption : newOption] });
  await staleService.execute(staleState.id, { action: 'search', category: 'flight', criteria: { startDate: date(14), origin: 'JFK', destination: 'LAX' } });
  const oldSearch = await staleStore.read(staleState.id);
  await staleService.execute(staleState.id, { action: 'select', offerId: oldOption.id });
  const oldReview = await staleService.execute(staleState.id, { action: 'prepare' });
  const oldConfirmationId = oldReview.state.review!.confirmationId;
  await staleService.execute(staleState.id, { action: 'search', category: 'flight', criteria: { startDate: date(15), origin: 'JFK', destination: 'LAX' } });
  await assert.rejects(staleService.execute(staleState.id, {
    action: 'select', offerId: oldOption.id, revision: oldSearch.revision, searchGeneration: oldSearch.searchGeneration,
  }, 'tool'), { code: 'stale_state' });
  const currentSearch = await staleStore.read(staleState.id);
  await assert.rejects(staleService.execute(staleState.id, {
    action: 'select', offerId: oldOption.id, revision: currentSearch.revision, searchGeneration: currentSearch.searchGeneration,
  }, 'tool'), { code: 'option_missing' });
  await assert.rejects(staleService.execute(staleState.id, { action: 'book', confirmationId: oldConfirmationId }), { code: 'review_expired' });
  const staleSnapshot = snapshot(await staleStore.read(staleState.id));
  assert.equal(staleSnapshot.options[0].id, newOption.id);
  assert.equal(staleSnapshot.selected, undefined);
  assert.equal(staleSnapshot.searchGeneration, oldSearch.searchGeneration + 1);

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
  const car = new TravelService(third.store, {
    ...provider,
    quote: async () => ({ ...quote, category: 'car', privacyPolicies: ['Supplier policy'] }),
  });
  const carOption = { ...option, id: 'car_test', category: 'car' as const };
  await third.store.update(third.id, state => {
    state.category = 'car';
    state.options = [carOption];
  });
  const select = { action: 'select', offerId: carOption.id };
  const details = await car.execute(third.id, select, 'browser');
  assert.equal(details.state.view, 'details');
  const currentBinding = async () => {
    const current = await third.store.read(third.id);
    return { revision: current.revision, searchGeneration: current.searchGeneration };
  };
  const prepared = await car.execute(third.id, { ...select, ...await currentBinding() }, 'tool');
  assert.equal(prepared.state.view, 'review');
  const status = await car.execute(third.id, { action: 'status' });
  for (const result of [prepared, status]) {
    assert.match(result.agentMessage ?? '', /Confirm test booking/);
    assert.doesNotMatch(result.agentMessage ?? '', /ask for explicit test-booking confirmation/);
  }
  const book = { action: 'book', confirmationId: prepared.state.review!.confirmationId };
  await assert.rejects(car.execute(third.id, book), { code: 'policies_required' });
  await assert.rejects(car.execute(third.id, { ...book, acceptedPolicies: true }, 'tool'), { code: 'policies_required' });
  assert.equal((await third.store.read(third.id)).operations.length, 0);
  const queued = await car.execute(third.id, { ...book, acceptedPolicies: true });
  assert.equal(queued.state.operations.length, 1);
  // A delayed tool call must never re-open the supplier consent step.
  const completedCar = { ...receipt, id: 'car_receipt', category: 'car' as const };
  const rentalProvider = {
    ...provider,
    search: async () => [carOption],
    quote: async () => ({ ...carOption, quoteId: 'car_quote', privacyPolicies: ['Supplier policy'] }),
    book: async () => completedCar,
  };
  const rental = new TravelService(third.store, rentalProvider);
  const replayCommands = [select, { action: 'prepare' }];
  for (const view of ['operation_pending', 'receipt']) {
    if (view === 'receipt') await processSession(third.store, rentalProvider, third.id);
    for (const command of replayCommands) {
      const replay = await rental.execute(third.id, { ...command, ...await currentBinding() }, 'tool');
      assert.equal(replay.state.view, view);
      assert.equal(replay.state.review, undefined);
      assert.equal(replay.state.operations.length, 1);
      assert.equal(replay.state.bookings.length, view === 'receipt' ? 1 : 0);
    }
  }
  await rental.execute(third.id, {
    action: 'search', category: 'car', criteria: { startDate: date(14), endDate: date(18) },
  });
  const again = await rental.execute(third.id, { ...select, ...await currentBinding() }, 'tool');
  assert.equal(again.state.view, 'review');
  assert.notEqual(again.state.review!.confirmationId, book.confirmationId);
  for (const command of replayCommands) {
    const retry = await rental.execute(third.id, { ...command, ...await currentBinding() }, 'tool');
    assert.equal(retry.state.review?.confirmationId, again.state.review!.confirmationId);
  }

  const trip = await setup();
  const waiting = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const slow = new TravelService(trip.store, {
    ...provider, quote: async () => {
      started.resolve();
      await waiting.promise;
      return quote;
    },
  });
  const late = slow.execute(trip.id, { action: 'prepare' }, 'browser');
  await started.promise;
  await trip.service.execute(trip.id, { action: 'book', confirmationId: trip.confirmationId });
  await processSession(trip.store, provider, trip.id);
  waiting.resolve();
  await assert.rejects(late, { code: 'selection_changed' });
  assert.equal((await trip.store.read(trip.id)).view, 'receipt');

  console.log('Travel consent, scoped auth, async worker, uncertainty, reset and redaction tests passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
