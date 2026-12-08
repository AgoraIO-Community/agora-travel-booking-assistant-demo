export interface AirportOption {
  code: string;
  name: string;
  location: string;
  timeZone: string;
  comparison: string;
  sourceUrl: string;
  transportStatus: 'unpriced';
  transportLabel: string;
}

export interface TripBrief {
  participantId: string;
  origin: string;
  destination: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  maxBudgetUsd: number | null;
  updatedAt: string;
}

export interface SupplierOffer {
  offerId: string;
  participantId: string;
  hotelId: string;
  hotelName: string;
  roomId: string;
  roomName: string;
  maxGuests: number;
  bedding: string;
  floor: number;
  elevatorPosition: string;
  smokingAllowed: false;
  checkIn: string;
  checkOut: string;
  nights: number;
  guests: number;
  nightlyRateUsd: number;
  taxPercent: number;
  subtotalUsd: number;
  taxUsd: number;
  totalUsd: number;
  currency: 'USD';
  revision: number;
  provider: string;
  refundTerms: string;
  checkedAt: string;
  availableRooms: number;
  latestQuoteId: string | null;
  source: 'sandbox';
  sandboxLabel: string;
}

export interface OfferQuote {
  quoteId: string;
  offerId: string;
  participantId: string;
  hotelName: string;
  roomName: string;
  revision: number;
  previousTotalUsd: number;
  currentTotalUsd: number;
  subtotalUsd: number;
  taxUsd: number;
  currency: 'USD';
  priceChanged: boolean;
  deltaUsd: number;
  requiresFreshApproval: boolean;
  status: 'active' | 'superseded' | 'booked';
  availableRooms: number;
  refundTerms: string;
  provider: string;
  checkedAt: string;
  expiresAt: string;
  source: 'sandbox';
  sandboxLabel: string;
}

export interface ExternalHandoffBoundary {
  status: 'not_connected';
  label: string;
  note: string;
  airportReferenceUrls: Array<{ code: string; url: string }>;
}

export interface SandboxReservation {
  reservationId: string;
  participantId: string;
  confirmationId: string;
  offerId: string;
  quoteId: string;
  approvedRevision: number;
  travelerName: string;
  hotelId: string;
  hotelName: string;
  roomId: string;
  roomName: string;
  origin: string;
  destination: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  guests: number;
  subtotalUsd: number;
  taxUsd: number;
  totalUsd: number;
  currency: 'USD';
  provider: string;
  refundTerms: string;
  source: 'sandbox';
  sandboxLabel: string;
  isExternalBooking: false;
  externalHandoff: ExternalHandoffBoundary;
  createdAt: string;
}

export interface SupplierSimulationState {
  unavailable: boolean;
  priceDeltaUsdByOffer: Record<string, number>;
  updatedAt: string;
}

export interface TravelGuidanceItem {
  title: string;
  url: string;
  snippet: string;
  source: 'brave_search' | 'bundled_reference';
}

export interface TravelGuidanceResult {
  ok: true;
  query: string;
  guidanceOnly: true;
  pricingDisclaimer: string;
  source: 'brave_web_search' | 'sandbox';
  sandboxLabel: string;
  retrievedAt: string;
  items: TravelGuidanceItem[];
}

export interface DemoStayWindowInfo {
  checkInFrom: string;
  checkOutThrough: string;
  minimumNights: number;
  maximumNights: number;
  description: string;
}

export interface WorkspaceSnapshot {
  source: 'sandbox';
  sandboxLabel: string;
  updatedAt: string;
  participantId: string;
  brief: TripBrief;
  demoStayWindow: DemoStayWindowInfo;
  simulation: SupplierSimulationState;
  airportOptions: AirportOption[];
  offers: SupplierOffer[];
  quotesByOffer: Record<string, OfferQuote>;
  reservations: SandboxReservation[];
}
