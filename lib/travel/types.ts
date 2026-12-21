export type TravelCategory = 'flight' | 'stay' | 'car';
export type Money = { amount: string; currency: string };
export type SearchInput = {
  category: TravelCategory;
  startDate: string;
  endDate?: string;
  origin?: string;
  destination?: string;
  adults?: 1 | 2;
  children?: number;
  pickupLocation?: string;
  dropoffLocation?: string;
  pickupTime?: string;
  dropoffTime?: string;
};
export type FlightLeg = {
  from: string; to: string; depart: string; arrive: string; duration: string;
  fromZone: string; toZone: string; stops: number; cabin: string; baggage: string;
};
export type TripSummary = {
  legs?: FlightLeg[];
  adults?: number;
  pickup?: string;
  dropoff?: string;
  payment?: string;
  mileage?: string;
  passengers?: number;
};
/** providerData is server-only. Never serialize it to the model or browser. */
export type TravelOption = {
  id: string;
  category: TravelCategory;
  title: string;
  subtitle: string;
  total: Money;
  details: string[];
  summary?: TripSummary;
  expiresAt?: string;
  providerData: Record<string, unknown>;
};
export type TravelQuote = TravelOption & { quoteId: string; privacyPolicies?: string[] };
export type TravelBooking = {
  id: string;
  category: TravelCategory;
  reference: string;
  summary?: TripSummary;
  status: 'confirmed' | 'cancelled' | 'pending' | 'failed';
  title: string;
  total: Money;
  details: string[];
  providerData: Record<string, unknown>;
};
export type TravelCancellation = {
  id: string;
  bookingId: string;
  refund?: Money;
  expiresAt?: string;
  details: string[];
  providerData: Record<string, unknown>;
};
export interface TravelProvider {
  search(input: SearchInput): Promise<TravelOption[]>;
  quote(option: TravelOption): Promise<TravelQuote>;
  book(quote: TravelQuote, operationId: string): Promise<TravelBooking>;
  retrieve(booking: TravelBooking): Promise<TravelBooking>;
  prepareCancellation(booking: TravelBooking): Promise<TravelCancellation>;
  cancel(booking: TravelBooking, cancellation: TravelCancellation): Promise<TravelBooking>;
  /** null is inconclusive, not authorization to retry booking. */
  reconcile(quote: TravelQuote, operationId: string): Promise<TravelBooking | null>;
}
