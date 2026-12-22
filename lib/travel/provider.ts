import { createHash } from 'node:crypto';
import type { Money, SearchInput, TravelBooking, TravelCancellation, TravelCategory, TravelOption, TravelProvider, TravelQuote } from './types';

/** The adapter never accepts a caller-controlled API origin or a live token. */
const API = 'https://api.duffel.com';
const TEST_LOCATION = { radius: 2, geographic_coordinates: { latitude: -24.38, longitude: -128.32 } };
export const DUFFEL_CAR_TEST_LOCATION = '-24.38, -128.32';
export const DUFFEL_CAR_TEST_LOCATION_DESCRIPTION = `Duffel Test Drive's special sandbox location (${DUFFEL_CAR_TEST_LOCATION})`;
const TEST_LABEL = 'Duffel sandbox: no real ticket, room, rental or charge.';
const PEOPLE = [
  { given_name: 'Alex', family_name: 'Example', born_on: '1990-01-01', gender: 'm', title: 'mr', email: 'alex@example.com', phone_number: '+12025550101' },
  { given_name: 'Sam', family_name: 'Example', born_on: '1992-01-01', gender: 'f', title: 'ms', email: 'sam@example.com', phone_number: '+12025550102' },
];
type Obj = Record<string, unknown>;
const object = (v: unknown): Obj => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {};
const array = (v: unknown): Obj[] => Array.isArray(v) ? v.map(object) : [];
const text = (v: unknown): string => typeof v === 'string' ? v : '';
const safe = (v: unknown): string => text(v).replace(/<[^>]*>/g, '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 2000);
const required = (v: unknown, name: string): string => { const s = text(v); if (!s) throw new ProviderError('invalid_provider_response', `Provider response omitted ${name}.`); return s; };
const idPath = (id: string) => { if (!/^[a-z]+_[A-Za-z0-9]+$/.test(id)) throw new ProviderError('invalid_reference', 'Invalid provider reference.'); return encodeURIComponent(id); };
const money = (v: Obj, amount = 'total_amount', currency = 'total_currency'): Money => {
  const a = required(v[amount], amount); const c = required(v[currency], currency);
  if (!/^\d+(\.\d+)?$/.test(a) || !/^[A-Z]{3}$/.test(c)) throw new ProviderError('invalid_provider_response', 'Provider returned an invalid price.');
  return { amount: a, currency: c };
};
const terms = (v: unknown): string[] => array(v).map(x => [safe(x.title), safe(x.description || x.text)].filter(Boolean).join(': ')).filter(Boolean);
const expiry = (v: unknown): string | undefined => text(v) && Number.isFinite(Date.parse(text(v))) ? text(v) : undefined;
const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const bookingPath = (category: TravelCategory) => category === 'flight' ? '/air/orders' : category === 'stay' ? '/stays/bookings' : '/cars/bookings';

export class ProviderError extends Error {
  constructor(public readonly code: string, message: string, public readonly uncertain = false) { super(message); this.name = 'ProviderError'; }
}
export function assertTestToken(token = process.env.DUFFEL_ACCESS_TOKEN): string {
  if (!token || !/^duffel_test_[A-Za-z0-9_-]+$/.test(token)) throw new ProviderError('duffel_not_configured', 'Configure a Duffel test token. Live tokens are not supported.');
  return token;
}
function assertSandbox(v: Obj) {
  if (v.live_mode === true) throw new ProviderError('live_resource_rejected', 'Live provider resources are prohibited.');
}
function date(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ProviderError('invalid_dates', 'Use YYYY-MM-DD dates.');
  const ms = Date.parse(value + 'T00:00:00Z');
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value) throw new ProviderError('invalid_dates', 'Choose valid calendar dates.');
  return ms;
}
export function validateSearch(input: SearchInput): SearchInput {
  if (!['flight', 'stay', 'car'].includes(input.category)) throw new ProviderError('invalid_category', 'Choose Flights, Stay or Car.');
  const start = date(input.startDate); const now = Date.now();
  if (start < now - 86400000 || start > now + 329 * 86400000) throw new ProviderError('invalid_dates', 'Choose a date within the next 329 days.');
  if (input.endDate && (date(input.endDate) <= start || date(input.endDate) - start > 30 * 86400000)) throw new ProviderError('invalid_dates', 'Return/check-out must be after departure and within 30 days.');
  if (input.category !== 'flight' && !input.endDate) throw new ProviderError('invalid_dates', 'An end date is required.');
  if (input.adults !== undefined && ![1, 2].includes(input.adults)) throw new ProviderError('invalid_travelers', 'This demo supports one or two seeded adults.');
  if (input.children !== undefined && (!Number.isInteger(input.children) || input.children < 0)) throw new ProviderError('invalid_travelers', 'Children must be a non-negative whole number.');
  if (input.children) throw new ProviderError('children_unsupported', 'This demo supports one or two seeded adults and does not support children.');
  if (input.category === 'flight' && (!/^[A-Z]{3}$/.test(input.origin || '') || !/^[A-Z]{3}$/.test(input.destination || '') || input.origin === input.destination)) throw new ProviderError('invalid_airports', 'Choose two different three-letter airport codes.');
  for (const time of [input.pickupTime, input.dropoffTime]) if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new ProviderError('invalid_time', 'Use local time HH:mm.');
  return { ...input, adults: input.adults ?? 1 };
}
function stayDetails(rate: Obj): string[] {
  const cancellation = array(rate.cancellation_timeline).map(x => `Before ${safe(x.before)}: ${safe(x.currency)} ${safe(x.refund_amount)} test refund.`);
  return [safe(rate.name), safe(rate.description), `Board: ${safe(rate.board_type) || 'not supplied'}`, `Payment: ${safe(rate.payment_type) || 'not supplied'}`,
    rate.due_at_accommodation_amount == null ? 'Additional amount due at property: unknown.' : `Due at property: ${safe(rate.due_at_accommodation_currency)} ${safe(rate.due_at_accommodation_amount)}.`,
    ...terms(rate.conditions), ...(cancellation.length ? cancellation : ['Cancellation terms not supplied; no refund promise.'])].filter(Boolean);
}
function rentalSummary(data: Obj, input?: SearchInput) {
  const car = object(data.car);
  return {
    pickup: [safe(data.pickup_date) || input?.startDate, safe(data.pickup_time) || input?.pickupTime].filter(Boolean).join('T'),
    dropoff: [safe(data.dropoff_date) || input?.endDate, safe(data.dropoff_time) || input?.dropoffTime].filter(Boolean).join('T'),
    passengers: typeof car.max_passengers === 'number' ? car.max_passengers : undefined,
    mileage: safe(object(data.mileage).type),
    payment: safe(data.payment_type),
  };
}
function carDetails(data: Obj): string[] {
  const car = object(data.car); const mileage = object(data.mileage);
  const locationLines = ['pickup_location', 'dropoff_location'].flatMap(key => { const loc = object(data[key]); const addr = object(loc.address); return [
    `${key === 'pickup_location' ? 'Pickup' : 'Return'}: ${safe(loc.name)} ${[addr.line_one, addr.city_name, addr.region, addr.postal_code, addr.country_code].map(safe).filter(Boolean).join(', ')}`,
    ...(loc.phone_number ? [`Location phone: ${safe(loc.phone_number)}`] : []), ...terms(loc.additional_information),
    ...array(loc.opening_hours).map(x => `Location hours ${safe(x.from)} to ${safe(x.to)} (local).`),
  ]; });
  return [`${safe(car.category)} · ${safe(car.transmission)} · ${car.max_passengers ?? '?'} passengers`,
    `Payment: ${safe(data.payment_type)}`, `Mileage: ${safe(mileage.type)}${mileage.distance ? ` ${mileage.distance} ${safe(mileage.unit)}` : ''}`,
    `Pickup ${safe(data.pickup_date)} ${safe(data.pickup_time)}; return ${safe(data.dropoff_date)} ${safe(data.dropoff_time)} (supplier-local times).`,
    ...locationLines, ...terms(data.conditions), ...terms(data.charges), ...terms(data.privacy_policies), TEST_LABEL];
}
function flightOption(raw: Obj, input: SearchInput): TravelOption {
  assertSandbox(raw); const slices = array(raw.slices);
  const legs = slices.flatMap(slice => {
    const segments = array(slice.segments);
    const first = segments[0], last = segments.at(-1);
    if (!first || !last) return [];
    const origin = object(first.origin), destination = object(last.destination);
    const passenger = object(array(first.passengers)[0]);
    return [{
      from: safe(origin.iata_code), to: safe(destination.iata_code),
      fromZone: safe(origin.time_zone), toZone: safe(destination.time_zone),
      depart: safe(first.departing_at), arrive: safe(last.arriving_at),
      stops: segments.length - 1 + segments.reduce((sum, seg) => sum + array(seg.stops).length, 0),
      duration: safe(slice.duration) || (segments.length === 1 ? safe(first.duration) : ''),
      cabin: safe(passenger.cabin_class),
      baggage: segments.length === 1 ? array(passenger.baggages).map(b => [b.quantity, safe(b.type).replaceAll('_', '-')].join(' ')).join(' · ') : '',
    }];
  });
  const details = slices.flatMap(slice => array(slice.segments).map(seg => {
    const from = object(seg.origin); const to = object(seg.destination);
    const cabin = object(array(seg.passengers)[0]);
    return `${safe(from.iata_code)} ${safe(seg.departing_at)} (${safe(from.time_zone) || 'airport local'}) to ${safe(to.iata_code)} ${safe(seg.arriving_at)} (${safe(to.time_zone) || 'airport local'}); ${safe(seg.duration)}; ${safe(cabin.cabin_class)}; baggage ${array(cabin.baggages).map(b => `${b.quantity} ${safe(b.type)}`).join(', ') || 'not supplied'}`;
  }));
  const conditions = object(raw.conditions);
  for (const [name, value] of Object.entries(conditions)) { const c = object(value); details.push(`${name.replaceAll('_', ' ')}: ${typeof c.allowed === 'boolean' ? c.allowed ? 'allowed' : 'not allowed' : 'unknown'}${c.penalty_amount ? `; penalty ${safe(c.penalty_currency)} ${safe(c.penalty_amount)}` : ''}`); }
  return { id: required(raw.id, 'offer id'), category: 'flight', summary: { legs, adults: input.adults }, title: `${input.origin} to ${input.destination}`, subtitle: safe(object(raw.owner).name), total: money(raw), details: [...details, TEST_LABEL], expiresAt: expiry(raw.expires_at), providerData: { raw, input } };
}

export class DuffelProvider implements TravelProvider {
  constructor(private readonly token = process.env.DUFFEL_ACCESS_TOKEN, private readonly fetcher: typeof fetch = fetch) { assertTestToken(token); }
  private async request(path: string, method = 'GET', data?: Obj, mutation = false): Promise<unknown> {
    assertTestToken(this.token);
    if (!path.startsWith('/') || path.includes('://')) throw new ProviderError('invalid_path', 'Invalid provider path.');
    let response: Response;
    try {
      response = await this.fetcher(API + path, { method, headers: { Authorization: `Bearer ${this.token}`, 'Duffel-Version': 'v2', Accept: 'application/json', 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify({ data }), signal: AbortSignal.timeout(mutation ? 135000 : 30000), redirect: 'error' });
    } catch { throw new ProviderError(mutation ? 'provider_outcome_unknown' : 'provider_unavailable', mutation ? 'The provider response was lost. Check the existing operation; do not book again.' : 'The travel provider is unavailable. Try searching again later.', mutation); }
    let result: Obj;
    try { result = object(await response.json()); } catch { throw new ProviderError('invalid_provider_response', 'The provider returned an unreadable response.', mutation); }
    if (!response.ok || response.status === 202) {
      const code = text(array(result.errors)[0]?.code);
      const uncertain = mutation && (response.status >= 500 || response.status === 202 || response.status === 408 || /uncertain|unknown|timeout/.test(code));
      throw new ProviderError(uncertain ? 'provider_outcome_unknown' : response.status === 401 || response.status === 403 ? 'provider_access_required' : 'provider_rejected', uncertain ? 'Booking outcome is uncertain; reconciliation is required.' : 'The provider rejected this request. Check access or refresh availability.', uncertain);
    }
    const payload = result.data;
    if (payload === undefined) throw new ProviderError('invalid_provider_response', 'Provider response omitted data.', mutation);
    try { assertSandbox(object(payload)); } catch { throw new ProviderError('live_resource_rejected', 'Unexpected live resource returned. Stop and reconcile this operation.', mutation); }
    return payload;
  }
  async search(value: SearchInput): Promise<TravelOption[]> {
    const input = validateSearch(value);
    if (input.category === 'flight') {
      const slices = [{ origin: input.origin, destination: input.destination, departure_date: input.startDate }];
      if (input.endDate) slices.push({ origin: input.destination, destination: input.origin, departure_date: input.endDate });
      const result = object(await this.request('/air/offer_requests', 'POST', { slices, passengers: Array.from({ length: input.adults! }, () => ({ type: 'adult' })), cabin_class: 'economy' }));
      return array(result.offers).filter(x => object(x.owner).name === 'Duffel Airways').slice(0, 12).map(x => flightOption(x, input));
    }
    if (input.category === 'car') {
      const result = object(await this.request('/cars/search', 'POST', { pickup_date: input.startDate, dropoff_date: input.endDate, pickup_time: input.pickupTime || '10:00', dropoff_time: input.dropoffTime || '10:00', pickup_location: TEST_LOCATION, dropoff_location: TEST_LOCATION, driver: { age: Number(input.startDate.slice(0, 4)) - 1990, residence_country_code: 'US' } }));
      return array(result.rates).filter(x => x.payment_type === 'postpaid' && object(x.supplier).name === 'Duffel Test Drive').slice(0, 12).map(x => ({ id: required(x.id, 'car rate'), category: 'car', summary: rentalSummary(x, input), title: safe(object(x.car).name), subtitle: 'Duffel Test Drive · special test location', total: money(x), details: carDetails({ ...result, ...x }), expiresAt: expiry(x.expires_at), providerData: { raw: x, input } }));
    }
    const result = object(await this.request('/stays/search', 'POST', { rooms: 1, guests: Array.from({ length: input.adults! }, () => ({ type: 'adult' })), check_in_date: input.startDate, check_out_date: input.endDate, location: TEST_LOCATION }));
    const options: TravelOption[] = [];
    // Fetch real room rates; the initial search's room/rate list is explicitly incomplete.
    for (const property of array(result.results).slice(0, 3)) {
      const full = object(await this.request(`/stays/search_results/${idPath(required(property.id, 'search result'))}/actions/fetch_all_rates`, 'POST'));
      const accommodation = object(full.accommodation);
      for (const room of array(accommodation.rooms)) for (const rate of array(room.rates)) {
        if (rate.loyalty_programme_required === true) continue;
        const paymentMethods = Array.isArray(rate.available_payment_methods) ? rate.available_payment_methods.flat() : [];
        if (!paymentMethods.includes('balance')) continue;
        options.push({ id: required(rate.id, 'stay rate'), category: 'stay', title: safe(accommodation.name), subtitle: `${safe(room.name)} · special test location`, total: money(rate), details: [`${input.startDate} to ${input.endDate}; ${input.adults} adult(s), one room.`, ...stayDetails(rate), TEST_LABEL], expiresAt: expiry(rate.expires_at || full.expires_at), providerData: { raw: rate, input, roomName: safe(room.name), accommodationName: safe(accommodation.name) } });
      }
    }
    return options.slice(0, 12);
  }
  async quote(option: TravelOption): Promise<TravelQuote> {
    const input = object(option.providerData.input) as SearchInput;
    if (option.category === 'flight') {
      const raw = object(await this.request(`/air/offers/${idPath(option.id)}`));
      return { ...flightOption(raw, input), quoteId: required(raw.id, 'offer id') };
    }
    const raw = object(await this.request(option.category === 'stay' ? '/stays/quotes' : '/cars/quotes', 'POST', { rate_id: option.id }));
    const rate = option.category === 'stay' ? array(object(raw.accommodation).rooms).flatMap(x => array(x.rates)).find(x => x.id === option.id) : raw;
    if (option.category === 'car' && raw.payment_type !== 'postpaid') throw new ProviderError('unsupported_payment', 'This demo only books postpaid car rates without card details.');
    if (option.category === 'stay' && !rate) throw new ProviderError('invalid_provider_response', 'The selected room rate is missing from the quote.');
    const expiresAt = expiry(raw.expires_at || rate?.expires_at || option.expiresAt) || new Date(Date.now() + 180000).toISOString();
    return { ...option, summary: option.category === 'car' ? rentalSummary(raw, input) : undefined, quoteId: required(raw.id, 'quote id'), total: money(raw), expiresAt, details: option.category === 'car' ? carDetails(raw) : [`${input.startDate} to ${input.endDate}; ${input.adults} adult(s), one room.`, ...stayDetails({ ...rate, due_at_accommodation_amount: raw.due_at_accommodation_amount, due_at_accommodation_currency: raw.due_at_accommodation_currency }), TEST_LABEL], privacyPolicies: option.category === 'car' ? terms(raw.privacy_policies) : [], providerData: { ...option.providerData, raw, reviewedFingerprint: fingerprint(raw) } };
  }
  async book(quote: TravelQuote, operationId: string): Promise<TravelBooking> {
    assertTestToken(this.token);
    if (quote.expiresAt && Date.parse(quote.expiresAt) <= Date.now()) throw new ProviderError('quote_expired', 'The quote expired. Review a new quote.');
    const input = object(quote.providerData.input) as SearchInput;
    const metadata = { demo_operation: operationId };
    let raw: Obj;
    if (quote.category === 'flight') {
      const current = object(await this.request(`/air/offers/${idPath(quote.quoteId)}`));
      const fresh = flightOption(current, input);
      if (JSON.stringify(fresh.total) !== JSON.stringify(quote.total) || JSON.stringify(fresh.details) !== JSON.stringify(quote.details)) throw new ProviderError('quote_changed', 'The fare or itinerary changed. Review and confirm the new quote.');
      const passengers = array(current.passengers);
      if (passengers.length !== (input.adults || 1) || passengers.length > PEOPLE.length) throw new ProviderError('invalid_provider_response', 'Traveler mapping changed. Search again.');
      raw = object(await this.request('/air/orders', 'POST', { type: 'instant', selected_offers: [quote.quoteId], passengers: passengers.map((p, index) => ({ ...PEOPLE[index], id: required(p.id, 'passenger id') })), payments: [{ type: 'balance', amount: quote.total.amount, currency: quote.total.currency }], metadata }, true));
    } else if (quote.category === 'stay') {
      const current = object(await this.request(`/stays/quotes/${idPath(quote.quoteId)}`));
      if (fingerprint(current) !== quote.providerData.reviewedFingerprint) throw new ProviderError('quote_changed', 'The hotel quote changed. Review and confirm a new quote.');
      raw = object(await this.request('/stays/bookings', 'POST', { quote_id: quote.quoteId, guests: PEOPLE.slice(0, input.adults || 1).map(({ given_name, family_name }) => ({ given_name, family_name })), phone_number: PEOPLE[0].phone_number, email: PEOPLE[0].email, metadata }, true));
    } else {
      if (object(quote.providerData.raw).payment_type !== 'postpaid') throw new ProviderError('unsupported_payment', 'Only postpaid car test bookings are supported.');
      raw = object(await this.request('/cars/bookings', 'POST', { quote_id: quote.quoteId, driver: { given_name: PEOPLE[0].given_name, family_name: PEOPLE[0].family_name, date_of_birth: PEOPLE[0].born_on, email: PEOPLE[0].email, phone_number: PEOPLE[0].phone_number }, metadata }, true));
    }
    try { return this.normalizeBooking(raw, quote.category, quote); }
    catch (error) { throw new ProviderError(error instanceof ProviderError ? error.code : 'invalid_provider_response', 'The booking response could not be verified. Reconciliation is required.', true); }
  }
  private normalizeBooking(raw: Obj, category: TravelCategory, original: Pick<TravelOption, 'title' | 'total' | 'details' | 'summary'>): TravelBooking {
    assertSandbox(raw);
    const status = raw.cancelled_at || raw.status === 'cancelled' ? 'cancelled' : category === 'flight' ? 'confirmed' : raw.status === 'confirmed' ? 'confirmed' : raw.status === 'failed' ? 'failed' : 'pending';
    if (category === 'flight' && raw.live_mode !== false) throw new ProviderError('invalid_provider_response', 'Flight order test mode was not confirmed.');
    const details = category === 'car' && raw.pickup_date && raw.dropoff_date && raw.car ? carDetails(raw) : original.details;
    return { id: required(raw.id, 'booking id'), category, reference: safe(raw.booking_reference || raw.reference) || 'Provider reference pending', status, title: original.title, summary: category === 'car' && raw.pickup_date && raw.dropoff_date ? rentalSummary(raw) : original.summary, total: raw.total_amount ? money(raw) : original.total, details, providerData: { raw, original } };
  }
  async retrieve(booking: TravelBooking): Promise<TravelBooking> {
    const raw = object(await this.request(`${bookingPath(booking.category)}/${idPath(booking.id)}`));
    return this.normalizeBooking(raw, booking.category, booking);
  }
  async prepareCancellation(booking: TravelBooking): Promise<TravelCancellation> {
    const fresh = await this.retrieve(booking);
    if (fresh.status !== 'confirmed') throw new ProviderError('not_cancellable', 'Only a confirmed booking can be cancelled.');
    if (booking.category === 'flight') {
      if (!Array.isArray(object(fresh.providerData.raw).available_actions) || !(object(fresh.providerData.raw).available_actions as unknown[]).includes('cancel')) throw new ProviderError('not_cancellable', 'The provider does not offer cancellation for this order.');
      const raw = object(await this.request('/air/order_cancellations', 'POST', { order_id: booking.id }));
      return { id: required(raw.id, 'cancellation id'), bookingId: booking.id, refund: raw.refund_amount == null || raw.refund_currency == null ? undefined : money(raw, 'refund_amount', 'refund_currency'), expiresAt: expiry(raw.expires_at), details: ['Refund shown is a sandbox refund; no real money is returned.'], providerData: { raw } };
    }
    // These product APIs cancel directly; there is no invented provider cancellation quote.
    return { id: `review_${fingerprint(fresh).slice(0, 24)}`, bookingId: booking.id, expiresAt: new Date(Date.now() + 120000).toISOString(), details: ['Cancel this test reservation? Refund amount is not quoted by this demo.', ...fresh.details], providerData: { fingerprint: fingerprint(object(fresh.providerData.raw)) } };
  }
  async cancel(booking: TravelBooking, cancellation: TravelCancellation): Promise<TravelBooking> {
    if (cancellation.bookingId !== booking.id || cancellation.expiresAt && Date.parse(cancellation.expiresAt) <= Date.now()) throw new ProviderError('cancellation_expired', 'Prepare a new cancellation review.');
    if (booking.category === 'flight') {
      await this.request(`/air/order_cancellations/${idPath(cancellation.id)}/actions/confirm`, 'POST', undefined, true);
      try { return await this.retrieve(booking); } catch { throw new ProviderError('provider_outcome_unknown', 'Cancellation submitted; status needs reconciliation.', true); }
    }
    const fresh = await this.retrieve(booking);
    if (fresh.status === 'cancelled') return fresh;
    if (fingerprint(object(fresh.providerData.raw)) !== cancellation.providerData.fingerprint) throw new ProviderError('cancellation_changed', 'The reservation changed. Review cancellation again.');
    const raw = object(await this.request(`${bookingPath(booking.category)}/${idPath(booking.id)}/actions/cancel`, 'POST', undefined, true));
    try { return this.normalizeBooking(raw, booking.category, booking); } catch { throw new ProviderError('provider_outcome_unknown', 'Cancellation outcome needs reconciliation.', true); }
  }
  async reconcile(quote: TravelQuote, operationId: string): Promise<TravelBooking | null> {
    const query = quote.category === 'flight' ? `?offer_id=${encodeURIComponent(quote.quoteId)}&limit=100` : '?limit=100';
    const results = array(await this.request(bookingPath(quote.category) + query));
    const matches = results.filter(x => object(x.metadata).demo_operation === operationId && (quote.category !== 'flight' || x.offer_id === quote.quoteId));
    if (matches.length > 1) throw new ProviderError('multiple_provider_results', 'Multiple provider records require operator review.', true);
    return matches.length === 1 ? this.normalizeBooking(matches[0], quote.category, quote) : null;
  }
}
