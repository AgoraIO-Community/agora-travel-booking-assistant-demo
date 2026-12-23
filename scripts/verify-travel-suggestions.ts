import assert from 'node:assert/strict';
import { initialState, snapshot, type TravelSnapshot } from '../lib/travel/state';
import type { TravelOption, TravelQuote } from '../lib/travel/types';
import { getTravelSuggestions } from '../lib/travel/suggestions';

const option: TravelOption = {
  id: 'flight-1',
  category: 'flight',
  title: 'JFK to LAX',
  subtitle: 'Example Airways',
  total: { amount: '100.00', currency: 'USD' },
  details: ['Test option'],
  summary: {
    adults: 1,
    legs: [{
      from: 'JFK', to: 'LAX', depart: '2027-01-15T09:30:00', arrive: '2027-01-15T12:30:00',
      duration: 'PT6H', fromZone: 'America/New_York', toZone: 'America/Los_Angeles', stops: 0,
      cabin: 'economy', baggage: '1 checked',
    }],
  },
  providerData: {},
};

function makeSnapshot(change: (state: ReturnType<typeof initialState>) => void = () => {}) {
  const state = initialState('test-channel');
  change(state);
  return snapshot(state);
}

function ready(travel: TravelSnapshot, extra: Partial<Parameters<typeof getTravelSuggestions>[0]> = {}) {
  return getTravelSuggestions({
    snapshot: travel,
    agentTurnFinished: true,
    canSpeak: true,
    ...extra,
  });
}

function quote(change: Partial<TravelQuote> = {}): TravelQuote {
  return { ...option, quoteId: 'quote-1', ...change };
}

const search = ready(makeSnapshot((state) => { state.view = 'search'; }), {
  criteria: { category: 'flight', origin: 'JFK', destination: 'LAX', startDate: '2027-01-15' },
});
assert.equal(search[0], 'JFK to LAX on Friday');

const exampleSearch = ready(makeSnapshot((state) => { state.view = 'search'; }));
assert.ok(exampleSearch.includes('Boston to San Francisco on Friday'));

const results = ready(makeSnapshot((state) => {
  state.view = 'results';
  state.options = [option];
}), { agentQuestion: 'Which flight would you like?' });
assert.ok(results.includes('Show me the earliest flight'));
assert.ok(results.includes('I’ll review the 9:30 AM option'));

const review = ready(makeSnapshot((state) => {
  state.view = 'review';
  state.review = { id: 'review-1', confirmationId: 'confirm-1', kind: 'book', quote: quote(), expiresAt: new Date(Date.now() + 60_000).toISOString() };
}), { agentQuestion: 'Are you ready to confirm this test booking?' });
assert.ok(review.includes('I agree to this test booking'));

const policies = ready(makeSnapshot((state) => {
  state.view = 'review';
  state.review = { id: 'review-2', confirmationId: 'confirm-2', kind: 'book', quote: quote({ privacyPolicies: ['Supplier policy'] }), expiresAt: new Date(Date.now() + 60_000).toISOString() };
}));
assert.ok(policies.includes('Show me the fare rules'));
assert.ok(!policies.includes('I agree to this test booking'));

const cancellation = ready(makeSnapshot((state) => {
  state.view = 'cancellation_review';
  state.review = { id: 'review-3', confirmationId: 'confirm-3', kind: 'cancel', quote: quote({ title: 'Cancel JFK to LAX' }), expiresAt: new Date(Date.now() + 60_000).toISOString(), bookingId: 'booking-1' };
}));
assert.deepEqual(cancellation, ['Show me the cancellation terms']);

const pending = ready(makeSnapshot((state) => {
  state.view = 'itinerary';
  state.operations = [{ id: 'operation-1', category: 'flight', kind: 'book', status: 'queued', quote: quote() }];
}));
assert.deepEqual(pending, []);

const recovery = ready(makeSnapshot((state) => {
  state.view = 'itinerary';
  state.operations = [{ id: 'operation-2', category: 'flight', kind: 'book', status: 'failed', quote: quote(), message: 'Provider failed' }];
}));
assert.deepEqual(recovery, ['Check the result before trying again']);

const completed = ready(makeSnapshot((state) => {
  state.view = 'itinerary';
  state.operations = [{ id: 'operation-3', category: 'flight', kind: 'book', status: 'completed', quote: quote() }];
}));
assert.deepEqual(completed, []);

const status = ready(makeSnapshot((state) => { state.view = 'status'; }), { agentQuestion: 'What is the booking status?' });
assert.deepEqual(status, ['Check the booking status']);

assert.deepEqual(ready(makeSnapshot(), { visibleView: 'choose' }), []);
assert.deepEqual(ready(makeSnapshot(), { screenBusy: true }), []);

for (const blocked of [
  { canSpeak: false },
  { userSpeaking: true },
  { sessionEnding: true },
  { connectionError: true },
  { agentTurnFinished: false },
]) {
  assert.deepEqual(ready(makeSnapshot(), blocked), [], JSON.stringify(blocked));
}

console.log('Travel speech suggestion search, selection, consent, pending, status and cancellation checks passed.');
