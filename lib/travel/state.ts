import { randomUUID } from 'node:crypto';
import type { TravelBooking, TravelCancellation, TravelCategory, TravelOption, TravelQuote, Money } from './types';

export type OperationStatus = 'queued' | 'running' | 'completed' | 'failed' | 'reconciling';
export type Operation = {
  id: string; category: TravelCategory; kind: 'book' | 'cancel'; status: OperationStatus;
  quote: TravelQuote; cancellation?: TravelCancellation; booking?: TravelBooking;
  bookingId?: string; message?: string; lease?: string; leaseUntil?: number; nextCheck?: number;
};
export type Review = { id: string; confirmationId: string; kind: 'book' | 'cancel'; quote: TravelQuote; expiresAt: string; bookingId?: string; cancellation?: TravelCancellation };
export type TravelState = {
  id: string; revision: number; category: TravelCategory; channel: string; closed: boolean;
  options: TravelOption[]; selected?: TravelOption; review?: Review; bookings: TravelBooking[];
  operations: Operation[]; unavailableCategories?: Partial<Record<TravelCategory, string>>; searchError?: { code: string; message: string }; view: string; searchGeneration: number; createdAt: number;
};
export type PublicOption = Omit<TravelOption, 'providerData'>;
export type PublicBooking = Omit<TravelBooking, 'providerData'>;
export type TravelSnapshot = Omit<TravelState, 'channel' | 'options' | 'selected' | 'review' | 'bookings' | 'operations' | 'createdAt'> & {
  options: PublicOption[]; selected?: PublicOption; bookings: PublicBooking[];
  review?: { id: string; confirmationId: string; kind: 'book' | 'cancel'; quote: PublicOption & { privacyPolicies?: string[] }; expiresAt: string; bookingId?: string; refund?: Money };
  operations: Pick<Operation, 'id' | 'category' | 'status' | 'message' | 'bookingId'>[];
};
export function initialState(channel: string): TravelState {
  return { id: randomUUID(), revision: 0, channel, category: 'flight', closed: false, options: [], bookings: [], operations: [], view: 'search', searchGeneration: 0, createdAt: Date.now() };
}
export function pending(state: TravelState) { return state.operations.some(o => !['completed', 'failed'].includes(o.status)); }
function publicOption(option: TravelOption): PublicOption {
  const { providerData: _private, ...safe } = option;
  return safe;
}
export function snapshot(state: TravelState): TravelSnapshot {
  return {
    unavailableCategories: state.unavailableCategories, searchError: state.searchError,
    id: state.id, revision: state.revision, category: state.category, closed: state.closed, view: state.view, searchGeneration: state.searchGeneration,
    options: state.options.map(publicOption), selected: state.selected ? publicOption(state.selected) : undefined,
    review: state.review ? { id: state.review.id, confirmationId: state.review.confirmationId, kind: state.review.kind, quote: publicOption(state.review.quote), expiresAt: state.review.expiresAt, bookingId: state.review.bookingId, refund: state.review.cancellation?.refund } : undefined,
    bookings: state.bookings.map(({ providerData: _private, ...safe }) => safe),
    operations: state.operations.map(({ id, category, status, message, bookingId }) => ({ id, category, status, message, bookingId })),
  };
}
export class TravelError extends Error {
  constructor(public code: string, message: string, public status = 400) { super(message); }
}
