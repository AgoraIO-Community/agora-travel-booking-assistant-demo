import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TravelQuote as QuoteCard } from '../components/TravelQuote';
import { latestExchange, travelConversation } from '../lib/travel/captions';
import assert from 'node:assert/strict';
import { DuffelProvider, ProviderError, validateSearch } from '../lib/travel/provider';
import type { TravelQuote } from '../lib/travel/types';

const future = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const input = { category: 'flight' as const, startDate: future(20), origin: 'JFK', destination: 'LAX', adults: 1 as const };
const expires = new Date(Date.now() + 3600000).toISOString();
const offer = { id: 'off_test1', live_mode: false, total_amount: '123.45', total_currency: 'USD', owner: { name: 'Duffel Airways' }, passengers: [{ id: 'pas_test1' }], expires_at: expires, slices: [], conditions: {} };
const calls: { url: string; method: string; data?: Record<string, unknown> }[] = [];
function sequence(responses: unknown[]): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), method: init?.method || 'GET', data: init?.body ? JSON.parse(String(init.body)).data : undefined });
    assert.equal(new Headers(init?.headers).get('Duffel-Version'), 'v2');
    assert.equal(init?.redirect, 'error');
    assert.ok(String(url).startsWith('https://api.duffel.com/'));
    assert.ok(responses.length > 0, 'Unexpected provider call');
    const result = responses.shift();
    if (result instanceof Error) throw result;
    if (result instanceof Response) return result;
    return Response.json({ data: result });
  }) as typeof fetch;
}
async function main() {
  assert.throws(() => new DuffelProvider('duffel_live_notallowed'), /test token/);
  assert.throws(() => validateSearch({ ...input, startDate: '2027-02-30' }), /valid calendar/);
  assert.throws(() => validateSearch({ ...input, origin: 'JFK/..' }), /airport/);
  assert.throws(() => validateSearch({ ...input, adults: 3 as 1 }), /seeded adults/);
  assert.throws(() => validateSearch({ ...input, children: 1 }), /does not support children/);

  const segment = {
    origin: { iata_code: 'JFK', time_zone: 'America/New_York' },
    destination: { iata_code: 'LAX', time_zone: 'America/Los_Angeles' },
    departing_at: '2027-01-15T10:50:00', arriving_at: '2027-01-15T13:42:00', duration: 'PT5H52M',
    passengers: [{ cabin_class: 'economy', baggages: [{ quantity: 1, type: 'checked' }] }],
  };
  const itinerary = new DuffelProvider('duffel_test_fixture', sequence([{ offers: [
    { ...offer, slices: [{ segments: [segment] }] },
    { ...offer, slices: [{ segments: [{ ...segment, departing_at: '2027-07-15T00:00:00', arriving_at: '2027-07-15T12:00:00' }] }] },
  ] }]));
  const [winter, summer] = await itinerary.search(input);
  const card = (quote: typeof winter) => renderToStaticMarkup(createElement(QuoteCard, { quote }));
  for (const text of ['10:50 AM', '1:42 PM', 'EST', 'PST', '1 checked', '5h 52m']) assert.ok(card(winter).includes(text), text);
  for (const text of ['12:00 AM', '12:00 PM', 'EDT', 'PDT']) assert.ok(card(summer).includes(text), text);
  const captions = latestExchange([
    { uid: '1', text: 'Which flight?' },
    { uid: '1', text: 'Trip revision 12. Read get_travel_status' },
    { uid: '2', turn_id: 2, text: 'Try' },
    { uid: '2', turn_id: 2, text: 'Try this' },
    { uid: '2', turn_id: 2, text: 'one.' },
    { uid: '1', text: 'Travel operation op-1 has updated. Call get_travel_status once.' },
  ], '2');
  assert.deepEqual(captions.map(c => c.text), ['Which flight?', 'Try this one.']);

  const agentText = (...parts: string[]) => latestExchange(
    parts.map(text => ({ uid: '2', turn_id: 1, text })), '2',
  )[0].text;
  assert.equal(agentText('Your flight is', 'flight is confirmed.'), 'Your flight is confirmed.');
  assert.equal(agentText('Your flight is', 'Your flight was booked.'), 'Your flight was booked.');
  assert.equal(agentText('**Flight:** JFK to LAX- **Total:** $306.75 USD'), 'Flight: JFK to LAX · Total: $306.75 USD');
  assert.equal(agentText('**Pickup:** 10:00- **Reference:** DTD-XFKIZM'), 'Pickup: 10:00 · Reference: DTD-XFKIZM');

  const display = travelConversation([
    { uid: '1', turn_id: 1, text: 'Check **MY** flight.' },
    { uid: '2', turn_id: 1, text: '**Total:** $306.75 USD' },
    { uid: '2', turn_id: 1, text: 'USD- **Reference:** J2SYK7Please check.' },
  ], '2');
  assert.deepEqual(display.transcript.map(t => t.text), ['Check **MY** flight.', 'Total: $306.75 USD · Reference: J2SYK7 Please check.']);
  assert.deepEqual(display.captions.map(t => t.text), display.transcript.map(t => t.text));
  assert.equal(agentText('**Bags:** 2. **Fare:** £101.34'), 'Bags: 2. Fare: £101.34');

  const provider = new DuffelProvider('duffel_test_fixture', sequence([{ offers: [offer, { ...offer, id: 'off_other', owner: { name: 'Other airline' } }] }, offer, offer, { ...offer, id: 'ord_test1', booking_reference: 'ABC123', metadata: { demo_operation: 'op1' }, offer_id: 'off_test1' }]));
  const options = await provider.search(input);
  assert.equal(options.length, 1);
  const quote = await provider.quote(options[0]);
  const booked = await provider.book(quote, 'op1');
  assert.equal(booked.status, 'confirmed');
  assert.equal(booked.reference, 'ABC123');
  const create = calls.find(x => x.url.endsWith('/air/orders'))!;
  assert.deepEqual(create.data?.payments, [{ type: 'balance', amount: '123.45', currency: 'USD' }]);
  assert.equal((create.data?.passengers as Record<string, unknown>[])[0].id, 'pas_test1');
  assert.equal((create.data?.metadata as Record<string, unknown>).demo_operation, 'op1');

  const changed = new DuffelProvider('duffel_test_fixture', sequence([{ ...offer, total_amount: '150.00' }]));
  await assert.rejects(() => changed.book(quote, 'op2'), (e: unknown) => e instanceof ProviderError && e.code === 'quote_changed' && !e.uncertain);
  const lost = new DuffelProvider('duffel_test_fixture', sequence([offer, new Error('network') ]));
  await assert.rejects(() => lost.book(quote, 'op3'), (e: unknown) => e instanceof ProviderError && e.uncertain);
  const rejected = new DuffelProvider('duffel_test_fixture', sequence([offer, Response.json({ errors: [{ code: 'offer_expired' }] }, { status: 422 })]));
  await assert.rejects(() => rejected.book(quote, 'op4'), (e: unknown) => e instanceof ProviderError && !e.uncertain);
  const invalidResponse = new DuffelProvider('duffel_test_fixture', sequence([offer, { id: 'ord_test1' }]));
  await assert.rejects(() => invalidResponse.book(quote, 'op5'), (e: unknown) => e instanceof ProviderError && e.uncertain);
  const recover = new DuffelProvider('duffel_test_fixture', sequence([[{ ...offer, id: 'ord_other', offer_id: 'off_test1', metadata: { demo_operation: 'someoneelse' } }], [{ ...offer, id: 'ord_test1', offer_id: 'off_test1', metadata: { demo_operation: 'op1' } }]]));
  assert.equal(await recover.reconcile(quote, 'op1'), null);
  assert.equal((await recover.reconcile(quote, 'op1'))?.id, 'ord_test1');

  const rate = { id: 'rat_test1', total_amount: '200.00', total_currency: 'USD', available_payment_methods: ['balance'], payment_type: 'pay_now', expires_at: expires, cancellation_timeline: [] };
  const accommodation = { name: 'Duffel Test Hotel', rooms: [{ name: 'Double', rates: [rate] }] };
  const stayQuote = { id: 'quo_test1', total_amount: '200.00', total_currency: 'USD', accommodation };
  const stays = new DuffelProvider('duffel_test_fixture', sequence([{ results: [{ id: 'srr_test1' }] }, { accommodation }, stayQuote, stayQuote, { id: 'bok_test1', status: 'confirmed', reference: 'HOTEL1', accommodation }]));
  const stayOptions = await stays.search({ category: 'stay', startDate: future(20), endDate: future(22), adults: 2 });
  const sq = await stays.quote(stayOptions[0]);
  assert.equal((await stays.book(sq, 'stay1')).status, 'confirmed');
  const stayCreate = calls.find(x => x.url.endsWith('/stays/bookings'))!;
  assert.equal(stayCreate.data?.payment, undefined, 'balance requires omitting payment');
  assert.equal((stayCreate.data?.guests as unknown[]).length, 2);
  assert.ok(calls.some(x => x.url.endsWith('/actions/fetch_all_rates')), 'must retrieve complete rates');

  const carRate = { id: 'rae_test1', payment_type: 'postpaid', total_amount: '85.00', total_currency: 'USD', expires_at: expires, supplier: { name: 'Duffel Test Drive' }, car: { name: 'Successful Postpaid Booking' } };
  const carQuote = { ...carRate, id: 'qut_test1', privacy_policies: [{ title: 'Privacy', text: 'Example disclosure' }] };
  const cars = new DuffelProvider('duffel_test_fixture', sequence([{ live_mode: false, rates: [carRate, { ...carRate, id: 'rae_card', payment_type: 'guarantee' }] }, carQuote, { ...carQuote, id: 'boo_test1', status: 'confirmed', reference: 'CAR1', live_mode: false }]));
  const carOptions = await cars.search({ category: 'car', startDate: future(20), endDate: future(22) });
  assert.equal(carOptions.length, 1);
  const carSearch = calls.find(x => x.url.endsWith('/cars/search'))!;
  assert.deepEqual(carSearch.data?.pickup_location, { radius: 2, geographic_coordinates: { latitude: -24.38, longitude: -128.32 } });
  assert.deepEqual(carSearch.data?.dropoff_location, { radius: 2, geographic_coordinates: { latitude: -24.38, longitude: -128.32 } });
  const cq = await cars.quote(carOptions[0]);
  assert.deepEqual(cq.privacyPolicies, ['Privacy: Example disclosure']);
  assert.equal((await cars.book(cq, 'car1')).reference, 'CAR1');
  const carCreate = calls.find(x => x.url.endsWith('/cars/bookings'))!;
  assert.equal(Array.isArray(carCreate.data?.driver), false, 'API reference defines driver object');
  assert.equal(carCreate.data?.payment, undefined);

  const flightRecord = { ...offer, id: 'ord_test1', booking_reference: 'ABC123', available_actions: ['cancel'] };
  const cancelFlights = new DuffelProvider('duffel_test_fixture', sequence([flightRecord, { id: 'ore_test1', order_id: 'ord_test1', refund_amount: null, refund_currency: null, expires_at: expires }, { id: 'ore_test1', confirmed_at: new Date().toISOString() }, { ...flightRecord, cancelled_at: new Date().toISOString() }]));
  const cancellation = await cancelFlights.prepareCancellation(booked);
  assert.equal(cancellation.refund, undefined, 'unknown refund must remain unknown');
  assert.equal((await cancelFlights.cancel(booked, cancellation)).status, 'cancelled');
  const carRecord = { ...carQuote, id: 'boo_test1', status: 'confirmed', reference: 'CAR1', live_mode: false };
  const cancellationCars = new DuffelProvider('duffel_test_fixture', sequence([carRecord, carRecord, { ...carRecord, status: 'cancelled' }]));
  const carBooking = { id: 'boo_test1', category: 'car' as const, reference: 'CAR1', status: 'confirmed' as const, title: cq.title, total: cq.total, details: cq.details, providerData: { raw: carRecord } };
  const carCancellation = await cancellationCars.prepareCancellation(carBooking);
  assert.equal(carCancellation.refund, undefined, 'car review is not a fabricated refund quote');
  assert.equal((await cancellationCars.cancel(carBooking, carCancellation)).status, 'cancelled');
  assert.ok(calls.some(x => x.url.endsWith('/cars/bookings/boo_test1/actions/cancel') && x.method === 'POST'));

  const expired: TravelQuote = { ...quote, expiresAt: new Date(0).toISOString() };
  await assert.rejects(() => provider.book(expired, 'expired'), /expired/);
  console.log('Travel provider contracts passed: sandbox guard, category payloads, no fallback, price change, uncertain results, scoped reconciliation. No real provider requests.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
