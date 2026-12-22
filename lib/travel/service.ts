import { DUFFEL_CAR_TEST_LOCATION_DESCRIPTION, ProviderError } from './provider';
import { randomUUID } from 'node:crypto';
import type { SearchInput, TravelProvider, TravelQuote } from './types';
import { pending, snapshot, TravelError, type Review, type TravelState } from './state';
import type { StateStore } from './store';
import type { SessionRole } from './session';
import { travelFailure } from './errors';

const categories = ['flight', 'car'];
function requireAvailable(category: string) {
  if (category === 'stay') throw new TravelError('category_disabled', 'Stays are currently unavailable. Try flights or rental cars. No booking was submitted.', 403);
}
function requireOpen(state: TravelState) { if (state.closed) throw new TravelError('session_closed', 'Start a new test session.', 409); }
function staleState(action: 'select' | 'prepare') {
  return new TravelError('stale_state', `The ${action} request came from an older trip state. Read get_travel_status and use only the current results. No quote or booking was created.`, 409);
}
function stateBinding(body: Record<string, unknown>, state: TravelState, role: SessionRole, action: 'select' | 'prepare') {
  const revision = body.revision;
  const searchGeneration = body.searchGeneration;
  if (role === 'tool' && (!Number.isInteger(revision) || !Number.isInteger(searchGeneration))) {
    throw new TravelError('state_required', `Read get_travel_status before ${action === 'select' ? 'selecting an option' : 'preparing a booking review'}, then send its revision and searchGeneration.`, 409);
  }
  if (revision !== undefined && revision !== state.revision || searchGeneration !== undefined && searchGeneration !== state.searchGeneration) throw staleState(action);
  return { revision: role === 'tool' ? revision as number : state.revision, searchGeneration: role === 'tool' ? searchGeneration as number : state.searchGeneration };
}
function currentReview(state: TravelState, confirmationId: unknown, kind: Review['kind']) {
  const review = state.review;
  if (!review || review.kind !== kind || review.confirmationId !== confirmationId || Date.parse(review.expiresAt) <= Date.now()) throw new TravelError('review_expired', 'Review the current quote again before confirming.', 409);
  return review;
}
function expiry(quote: { expiresAt?: string }) { return new Date(Math.min(Date.now() + 180000, quote.expiresAt ? Date.parse(quote.expiresAt) : Infinity)).toISOString(); }
function normalizeCarTimes(data: Record<string, unknown>) {
  // Duffel uses local calendar dates and wall times. Keep the supplied hour even with an offset.
  const timestamp = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/;
  for (const [timeKey, dateKey] of [['pickupTime', 'startDate'], ['dropoffTime', 'endDate']]) {
    const value = data[timeKey];
    if (typeof value !== 'string') continue;
    const match = timestamp.exec(value);
    if (!match) continue;
    const [, date, time] = match;
    if (data[dateKey] !== undefined && data[dateKey] !== date) {
      throw new TravelError('invalid_date', `Use the same date for ${dateKey} and ${timeKey}.`);
    }
    data[dateKey] = date;
    data[timeKey] = time;
  }
}

function criteriaInput(body: Record<string, unknown>): SearchInput {
  if (!categories.includes(String(body.category))) throw new TravelError('invalid_category', 'Choose Flights or Cars.');
  const c = body.criteria;
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw new TravelError('invalid_search', 'Provide dates and search criteria.');
  const data: Record<string, unknown> = { ...c };
  const allowed = ['startDate', 'endDate', 'origin', 'destination', 'adults', 'children', 'pickupLocation', 'dropoffLocation', 'pickupTime', 'dropoffTime'];
  if (Object.keys(data).some(k => !allowed.includes(k))) throw new TravelError('invalid_search', 'Unsupported search field.');
  if (body.category === 'car') normalizeCarTimes(data);
  const validDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
  if (!validDate(data.startDate) || (data.endDate && !validDate(data.endDate))) throw new TravelError('invalid_date', 'Use valid YYYY-MM-DD dates.');
  if (String(data.startDate) < new Date().toISOString().slice(0, 10) || (data.endDate && String(data.endDate) <= String(data.startDate))) throw new TravelError('invalid_dates', 'Choose future dates with the end after the start.');
  if (body.category !== 'flight' && !data.endDate) throw new TravelError('end_date_required', 'Choose an end date.');
  if (data.adults !== undefined && ![1, 2].includes(Number(data.adults))) throw new TravelError('invalid_travelers', 'This demo supports one or two fictional adults.');
  const children = data.children === undefined ? 0 : Number(data.children);
  if (!Number.isInteger(children) || children < 0) throw new TravelError('invalid_travelers', 'Children must be a non-negative whole number.');
  if (children > 0) {
    const label = body.category === 'car' ? 'car' : 'flight';
    throw new TravelError('children_unsupported', `This demo supports one or two seeded fictional adults and does not support children. No ${label} search was run. Search with one or two adults only.`);
  }
  if (body.category === 'car' && ['origin', 'destination', 'pickupLocation', 'dropoffLocation'].some(key => typeof data[key] === 'string' && String(data[key]).trim())) {
    throw new TravelError('car_test_location_only', `Rental cars are available only at ${DUFFEL_CAR_TEST_LOCATION_DESCRIPTION}, not a caller-selected airport, city or flight destination. No car search or booking was submitted.`);
  }
  if (body.category === 'flight' && (!/^[A-Z]{3}$/.test(String(data.origin)) || !/^[A-Z]{3}$/.test(String(data.destination)) || data.origin === data.destination)) throw new TravelError('invalid_airports', 'Use different three-letter airport codes.');
  for (const field of ['pickupTime', 'dropoffTime']) if (data[field] !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(data[field]))) throw new TravelError('invalid_time', 'Use local HH:mm times.');
  return { ...data, adults: Number(data.adults || 1), category: body.category } as SearchInput;
}

export class TravelService {
  constructor(private store: StateStore, private provider: TravelProvider) {}
  async execute(id: string, body: Record<string, unknown>, role: SessionRole = 'browser') {
    const state = await this.store.read(id);
    requireOpen(state);
    let agentMessage: string | undefined;
    switch (body.action) {
      case 'status': break;
      case 'search': {
        requireAvailable(String(body.category));
        let input: SearchInput;
        try { input = criteriaInput(body); }
        catch (error) {
          if (error instanceof TravelError && (error.code === 'children_unsupported' || error.code === 'car_test_location_only')) {
            await this.store.update(id, s => {
              requireOpen(s);
              if (s.revision !== state.revision || s.searchGeneration !== state.searchGeneration) return;
              s.category = body.category as TravelState['category']; s.searchGeneration++; s.options = []; s.selected = undefined; s.review = undefined; s.view = 'search';
              s.searchError = { code: error.code, message: error.message };
            });
          }
          throw error;
        }
        const unavailable = state.unavailableCategories?.[input.category];
        if (unavailable) throw new TravelError('provider_access_required', unavailable, 403);
        const generation = await this.store.update(id, s => {
          requireOpen(s); s.searchError = undefined; s.searchGeneration++; s.review = undefined; s.selected = undefined;
          s.category = input.category; s.options = []; s.view = 'searching'; return s.searchGeneration;
        });
        let options;
        try { options = await this.provider.search(input); }
        catch (error) {
          const denied = error instanceof ProviderError && error.code === 'provider_access_required';
          const failure = travelFailure(error, 'search');
          const label = input.category === 'car' ? 'Car' : 'Flight';
          const message = denied
            ? `${label} search is not available with this Duffel test account. Check ${input.category === 'car' ? 'Cars' : 'Flights'} access before starting a new session. No booking was submitted.`
            : failure.message;
          await this.store.update(id, s => {
            if (s.searchGeneration !== generation || s.closed) return;
            s.view = 'search';
            s.searchError = { code: failure.code, message };
            if (denied) s.unavailableCategories = { ...s.unavailableCategories, [input.category]: message };
          });
          if (denied) throw new TravelError('provider_access_required', message, 403);
          throw error;
        }
        await this.store.update(id, s => {
          requireOpen(s);
          if (s.searchGeneration !== generation) throw new TravelError('search_changed', 'A newer search replaced this result.', 409);
          s.options = options; s.view = 'results';
        });
        agentMessage = 'The traveler searched on screen. Read get_travel_status for the current results before advising.';
        break;
      }
      case 'select':
      case 'prepare': {
        const binding = stateBinding(body, state, role, body.action);
        // Delayed voice callbacks can arrive after the user has already
        // confirmed on screen. Only a new search can open another booking.
        if (pending(state) || state.view === 'receipt' || state.review?.kind === 'cancel') break;
        let selected = state.selected;
        const currentQuote = state.review;
        if (role === 'tool' && currentQuote && Date.parse(currentQuote.expiresAt) > Date.now() &&
            (body.action === 'prepare' || (body.action === 'select' && body.offerId === selected?.id))) break;
        if (body.action === 'select') {
          selected = await this.store.update(id, s => {
            requireOpen(s);
            if (s.revision !== binding.revision || s.searchGeneration !== binding.searchGeneration) throw staleState('select');
            if (s.review?.id !== state.review?.id) throw new TravelError('selection_changed', 'The current review changed. Read get_travel_status before selecting again.', 409);
            const option = s.options.find(o => o.id === body.offerId);
            if (!option) throw new TravelError('option_missing', 'Choose an option from the current results. Older search results cannot be selected.', 409);
            requireAvailable(option.category);
            s.selected = option; s.review = undefined; s.view = 'details';
            return option;
          });
          // Rental policies only arrive with the fresh quote. Voice needs them before asking for consent.
          if (role !== 'tool' || selected.category !== 'car') {
            agentMessage = 'Read get_travel_status. Only prepare a quote if this option is still selected and has no review or submitted booking.';
            break;
          }
        }
        if (!selected) throw new TravelError('selection_required', 'Select a result first.');
        requireAvailable(selected.category);
        const expectedReviewId = body.action === 'select' ? undefined : state.review?.id;
        const expectedRevisionAfterSelection = binding.revision + (body.action === 'select' ? 1 : 0);
        const quote = await this.provider.quote(selected);
        await this.store.update(id, s => {
          requireOpen(s);
          if (s.revision !== expectedRevisionAfterSelection || s.selected?.id !== selected.id || s.searchGeneration !== binding.searchGeneration ||
              s.review?.id !== expectedReviewId || pending(s)) {
            throw new TravelError('selection_changed', 'The selection changed. Read get_travel_status and use the current trip before continuing.', 409);
          }
          s.review = { id: randomUUID(), confirmationId: randomUUID(), kind: 'book', quote, expiresAt: expiry(quote) }; s.view = 'review';
        });
        break;
      }
      case 'book':
      case 'cancel': {
        const kind = body.action === 'book' ? 'book' : 'cancel';
        await this.store.update(id, s => {
          requireOpen(s);
          // The consumed confirmation is also the operation identity, making retries safe.
          if (s.operations.some(o => o.id === body.confirmationId)) return;
          const review = currentReview(s, body.confirmationId, kind);
          if (kind === 'book') requireAvailable(review.quote.category);
          if (kind === 'book' && review.quote.privacyPolicies?.length && (role !== 'browser' || body.acceptedPolicies !== true)) {
            throw new TravelError('policies_required', 'Review the supplier policies on screen. If you agree, check the box and click Confirm test booking.');
          }
          if (pending(s)) throw new TravelError('operation_pending', 'Wait for the current booking result before another change.', 409);
          s.operations.push({ id: review.confirmationId, category: review.quote.category, kind, status: 'queued', quote: review.quote, cancellation: review.cancellation, booking: s.bookings.find(b => b.id === review.bookingId), bookingId: review.bookingId });
          // Consume the search atomically with the confirmation. The queued
          // operation owns the quote, including all recovery data.
          s.searchGeneration++;
          s.options = [];
          s.selected = undefined;
          s.review = undefined;
          s.view = 'operation_pending';
        });
        agentMessage = 'Read get_travel_status once. Report the current outcome briefly. If pending, wait for the update.';
        break;
      }
      case 'cancel_prepare': {
        const booking = state.bookings.find(b => b.id === body.bookingId);
        if (!booking) throw new TravelError('booking_missing', 'This booking is not in your test session.', 404);
        const latest = await this.provider.retrieve(booking);
        const cancellation = await this.provider.prepareCancellation(latest);
        const quote: TravelQuote = { id: latest.id, quoteId: cancellation.id, category: latest.category, title: 'Cancel ' + latest.title, subtitle: 'Test cancellation review', total: cancellation.refund || latest.total, details: cancellation.details, providerData: {}, expiresAt: cancellation.expiresAt };
        await this.store.update(id, s => {
          requireOpen(s); if (pending(s)) throw new TravelError('operation_pending', 'Wait for the current operation.', 409);
          s.review = { id: randomUUID(), confirmationId: randomUUID(), kind: 'cancel', quote, bookingId: latest.id, cancellation, expiresAt: expiry(quote) }; s.view = 'cancellation_review';
        });
        agentMessage = 'A cancellation review is ready. Read get_travel_status and ask for separate explicit cancellation consent.';
        break;
      }
      case 'reset': {
        await this.store.update(id, s => { requireOpen(s); if (pending(s)) throw new TravelError('operation_pending', 'A booking is still being checked. Reset is available after it resolves.', 409); s.closed = true; s.options = []; s.selected = undefined; s.review = undefined; s.view = 'closed'; });
        break;
      }
      default: throw new TravelError('unknown_action', 'Unknown travel action.');
    }
    const current = snapshot(await this.store.read(id));
    if (current.review?.kind === 'book' && ['select', 'prepare', 'status'].includes(String(body.action))) {
      if (current.review.quote.privacyPolicies?.length) {
        agentMessage = 'Summarize the quote. Ask the traveler to review the supplier policies, check the box if they agree and click Confirm test booking on screen. Do not ask for voice consent or call confirm_travel_booking.';
      } else if (body.action !== 'status') {
        agentMessage = 'A fresh quote is ready on screen. Read get_travel_status, summarize its details and ask for explicit test-booking confirmation.';
      }
    }
    if (agentMessage) agentMessage = `Trip revision ${current.revision}. Search generation ${current.searchGeneration}. ${agentMessage}`;
    return { ok: true, state: current, agentMessage };
  }
}
