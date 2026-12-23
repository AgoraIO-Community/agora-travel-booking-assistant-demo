import type { TravelSnapshot } from './state';

export type TravelSearchCriteria = {
  category: 'flight' | 'car';
  startDate?: string;
  endDate?: string;
  origin?: string;
  destination?: string;
  pickupTime?: string;
  dropoffTime?: string;
};

export type TravelPromptContext = {
  snapshot?: TravelSnapshot;
  criteria?: TravelSearchCriteria;
  visibleView?: 'choose' | 'search' | 'results' | 'detail' | 'review' | 'itinerary';
  screenBusy?: boolean;
  screenError?: boolean;
};

export type TravelSuggestionInput = TravelPromptContext & {
  agentQuestion?: string;
  agentTurnFinished: boolean;
  canSpeak: boolean;
  userSpeaking?: boolean;
  sessionEnding?: boolean;
  connectionError?: boolean;
};

const PENDING_STATUSES = new Set(['queued', 'running', 'reconciling']);

function hasPendingOperation(snapshot: TravelSnapshot) {
  return snapshot.operations.some((operation) => PENDING_STATUSES.has(operation.status));
}

function formatWeekday(value?: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return undefined;
  return new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(date);
}

function formatTime(value?: string) {
  const match = /(?:T|^(?:\d{4}-\d{2}-\d{2}T)?)(\d{2}):(\d{2})/.exec(value || '');
  if (!match) return undefined;
  const hour = Number(match[1]);
  return `${hour % 12 || 12}:${match[2]} ${hour < 12 ? 'AM' : 'PM'}`;
}

function includesAny(question: string, words: string[]) {
  const normalized = question.toLowerCase();
  return words.some((word) => normalized.includes(word));
}

function searchSuggestions(criteria: TravelSearchCriteria | undefined, category: 'flight' | 'car') {
  if (category === 'car') {
    const pickup = formatTime(criteria?.pickupTime);
    const date = formatWeekday(criteria?.startDate);
    const first = pickup ? `Pick up a car at ${pickup}` : 'Tell me your pickup date and time';
    const second = date ? `Find a rental starting on ${date}` : 'Tell me when you need the rental';
    return [first, second];
  }

  const origin = criteria?.origin?.trim().toUpperCase();
  const destination = criteria?.destination?.trim().toUpperCase();
  const weekday = formatWeekday(criteria?.startDate);
  if (origin && destination && weekday) {
    return [`${origin} to ${destination} on ${weekday}`, `Find a flight from ${origin} to ${destination}`];
  }
  if (origin && destination) return [`Find a flight from ${origin} to ${destination}`, 'Tell me your travel date'];
  return ['Boston to San Francisco on Friday', 'Tell me your origin, destination, and travel date'];
}

function optionDeparture(option: TravelSnapshot['options'][number]) {
  return option.summary?.legs?.[0]?.depart;
}

function selectionSuggestions(snapshot: TravelSnapshot, category: 'flight' | 'car') {
  const options = snapshot.options.filter((option) => option.category === category);
  if (!options.length) return [];
  const first = options.reduce((earliest, option) => {
    const time = optionDeparture(option);
    const earliestTime = optionDeparture(earliest);
    if (time && (!earliestTime || time < earliestTime)) return option;
    return earliest;
  }, options[0]);
  const time = formatTime(optionDeparture(first));
  const actual = time ? `I’ll review the ${time} option` : `I’ll review ${first.title}`;
  return [category === 'flight' ? 'Show me the earliest flight' : 'Show me the first rental option', actual];
}

function reviewSuggestions(snapshot: TravelSnapshot, agentQuestion: string) {
  if (snapshot.review?.kind === 'cancel') return ['Show me the cancellation terms'];
  if (!snapshot.review) return [];

  const hasPolicies = (snapshot.review.quote.privacyPolicies?.length || 0) > 0;
  if (hasPolicies) {
    return [snapshot.review.quote.category === 'car' ? 'Show me the rental terms' : 'Show me the fare rules'];
  }

  const consent = 'I agree to this test booking';
  const terms = snapshot.review.quote.category === 'car' ? 'Show me the rental terms' : 'Show me the fare rules';
  return includesAny(agentQuestion, ['agree', 'confirm', 'consent', 'book']) ? [consent, terms] : [terms, consent];
}

function isNextActionVisible(snapshot: TravelSnapshot) {
  const hasCompletedOperation = snapshot.operations.some((operation) => operation.status === 'completed');
  return ['itinerary', 'receipt'].includes(snapshot.view) && (hasCompletedOperation || snapshot.bookings.length > 0);
}

export function getTravelSuggestions(input: TravelSuggestionInput): string[] {
  const {
    snapshot,
    criteria,
    agentQuestion = '',
    agentTurnFinished,
    canSpeak,
    userSpeaking = false,
    sessionEnding = false,
    connectionError = false,
    visibleView,
    screenBusy = false,
    screenError = false,
  } = input;

  if (!snapshot || !agentTurnFinished || !canSpeak || userSpeaking || sessionEnding || connectionError || screenBusy || screenError || visibleView === 'choose') return [];
  if (hasPendingOperation(snapshot)) return [];

  const failedOperation = snapshot.operations.some((operation) => operation.status === 'failed');
  if (failedOperation || snapshot.searchError) return ['Check the result before trying again'];
  if (isNextActionVisible(snapshot)) return [];

  if (snapshot.review) return reviewSuggestions(snapshot, agentQuestion);

  const category: 'flight' | 'car' = criteria?.category || (snapshot.category === 'car' ? 'car' : 'flight');
  if (snapshot.view === 'results') return selectionSuggestions(snapshot, category);
  if (snapshot.view === 'details' && snapshot.selected) {
    return ['Review this option', category === 'car' ? 'Show me the rental terms' : 'Show me the fare rules'];
  }
  if (snapshot.view === 'search') return searchSuggestions(criteria, category);
  if (snapshot.view === 'status' || includesAny(agentQuestion, ['booking status', 'trip status'])) return ['Check the booking status'];
  return [];
}
