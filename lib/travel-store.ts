import crypto from 'node:crypto';
import { getDemoDates } from './prompt-context';
import { SCENARIO_KNOWLEDGE, getScenarioKnowledge } from './scenario-knowledge';
import {
  getSandboxDb,
  resolveSandboxDbPath,
  withImmediateTransaction,
} from './sandbox-db';
import type {
  AirportOption,
  ExternalHandoffBoundary,
  OfferQuote,
  SandboxReservation,
  SupplierOffer,
  SupplierSimulationState,
  TravelGuidanceItem,
  TravelGuidanceResult,
  TripBrief,
  WorkspaceSnapshot,
} from '@/types/travel';

export type {
  AirportOption,
  ExternalHandoffBoundary,
  OfferQuote,
  SandboxReservation,
  SupplierOffer,
  SupplierSimulationState,
  TravelGuidanceItem,
  TravelGuidanceResult,
  TripBrief,
  WorkspaceSnapshot,
} from '@/types/travel';

const PROVIDER_NAME = 'Sandbox Lodging Supplier';
const SANDBOX_LABEL = 'Sandbox — simulated record';
const TRANSPORT_LABEL = 'Unpriced — no live flight/transport offer connected';
const QUOTE_TTL_MS = 15 * 60 * 1000;

export type SearchOffersResult =
  | {
      ok: true;
      status: 'offers_found';
      offers: SupplierOffer[];
      airportOptions: AirportOption[];
      demoPolicies: typeof SCENARIO_KNOWLEDGE.demoPolicies;
      stayWindow: ReturnType<typeof getScenarioKnowledge>['demoStayWindow'];
      source: 'sandbox';
      sandboxLabel: string;
      updatedAt: string;
    }
  | {
      ok: false;
      status:
        | 'supplier_unavailable'
        | 'unsupported_destination'
        | 'invalid_request';
      message: string;
      offers: [];
      airportOptions: AirportOption[];
      source: 'sandbox';
      sandboxLabel: string;
      updatedAt: string;
    };

export type RefreshOfferResult =
  | ({
      ok: true;
      status: 'verified' | 'repriced';
      updatedAt: string;
    } & Omit<OfferQuote, 'status'>)
  | {
      ok: false;
      status:
        | 'offer_not_found'
        | 'forbidden'
        | 'supplier_unavailable'
        | 'sold_out';
      httpStatus?: number;
      message: string;
      offerId: string;
      source: 'sandbox';
      sandboxLabel: string;
      updatedAt: string;
    };

export type BookDemoStayResult =
  | {
      ok: true;
      status: 'confirmed';
      idempotentReplay: boolean;
      reservation: SandboxReservation;
      source: 'sandbox';
      sandboxLabel: string;
      updatedAt: string;
    }
  | {
      ok: false;
      status:
        | 'quote_not_found'
        | 'forbidden'
        | 'supplier_unavailable'
        | 'quote_expired'
        | 'reprice_approval_required'
        | 'sold_out'
        | 'invalid_request'
        | 'confirmation_conflict';
      httpStatus?: number;
      message: string;
      currentRevision?: number;
      approvedRevision?: number;
      previousTotalUsd?: number;
      currentTotalUsd?: number;
      deltaUsd?: number;
      requiresFreshApproval?: boolean;
      source: 'sandbox';
      sandboxLabel: string;
      updatedAt: string;
    };

function roundCents(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function computePricingBreakdown(
  baseTotalUsd: number,
  baseSubtotalUsd: number,
  baseTaxUsd: number,
  taxPercent: number,
  deltaUsd: number,
): { subtotalUsd: number; taxUsd: number; totalUsd: number } {
  if (deltaUsd === 0) {
    return {
      subtotalUsd: baseSubtotalUsd,
      taxUsd: baseTaxUsd,
      totalUsd: baseTotalUsd,
    };
  }
  const totalUsd = roundCents(Math.max(1, baseTotalUsd + deltaUsd));
  const subtotalUsd = roundCents(totalUsd / (1 + taxPercent / 100));
  const taxUsd = roundCents(totalUsd - subtotalUsd);
  return { subtotalUsd, taxUsd, totalUsd };
}

function buildOfferId(participantId: string, roomId: string): string {
  const hash = crypto
    .createHash('sha256')
    .update(participantId)
    .digest('hex')
    .slice(0, 6)
    .toUpperCase();
  return `OFR-${roomId.toUpperCase()}-${hash}`;
}

function buildExternalHandoff(): ExternalHandoffBoundary {
  return {
    status: 'not_connected',
    label: 'External Supplier Handoff (demo boundary)',
    note: 'No live hotel PMS, airline feed, email dispatch, or payment gateway is connected. This TRV-... confirmation is a local sandbox record only.',
    airportReferenceUrls: SCENARIO_KNOWLEDGE.airports.map((airport) => ({
      code: airport.code,
      url: airport.source,
    })),
  };
}

function parseIsoDateUtc(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  if (parsed.toISOString().slice(0, 10) !== value) return null;
  return parsed;
}

function diffNights(checkIn: string, checkOut: string): number {
  const start = parseIsoDateUtc(checkIn);
  const end = parseIsoDateUtc(checkOut);
  if (!start || !end) return 0;
  return Math.round((end.getTime() - start.getTime()) / 86_400_000);
}

function isSupportedDestination(destination: string | undefined): boolean {
  if (!destination || !destination.trim()) return true;
  return /bar harbor|acadia|maine|\bbhb\b|\bbgr\b|\bpwm\b/i.test(destination);
}

function buildRefundTerms(): string {
  return `${SCENARIO_KNOWLEDGE.demoPolicies.checkIn}; ${SCENARIO_KNOWLEDGE.demoPolicies.checkOut}. ${SCENARIO_KNOWLEDGE.demoPricing.cancellation}`;
}

function getOfferDelta(
  map: Record<string, number>,
  offerId: string,
  roomId: string,
): number {
  const raw = map[offerId] ?? map[roomId] ?? map['*'] ?? 0;
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
}

export function getBundledAirportOptions(): AirportOption[] {
  return SCENARIO_KNOWLEDGE.airports.map((airport) => ({
    code: airport.code,
    name: airport.name,
    location: airport.location,
    timeZone: airport.timeZone,
    comparison: airport.comparison,
    sourceUrl: airport.source,
    transportStatus: 'unpriced',
    transportLabel: TRANSPORT_LABEL,
  }));
}

export function getSupplierSimulation(): SupplierSimulationState {
  const db = getSandboxDb();
  const row = db
    .prepare(
      'SELECT unavailable, price_delta_by_offer_json, updated_at FROM supplier_overrides WHERE id = 1',
    )
    .get() as
    | {
        unavailable: number;
        price_delta_by_offer_json: string;
        updated_at: string;
      }
    | undefined;

  if (!row) {
    return {
      unavailable: false,
      priceDeltaUsdByOffer: {},
      updatedAt: new Date().toISOString(),
    };
  }

  let parsed: Record<string, number> = {};
  try {
    const raw = JSON.parse(row.price_delta_by_offer_json) as Record<
      string,
      unknown
    >;
    for (const [key, value] of Object.entries(raw)) {
      if (typeof value === 'number' && Number.isFinite(value)) {
        parsed[key] = value;
      }
    }
  } catch {
    parsed = {};
  }

  return {
    unavailable: row.unavailable === 1,
    priceDeltaUsdByOffer: parsed,
    updatedAt: row.updated_at,
  };
}

export function setSupplierSimulation(input: {
  unavailable?: boolean;
  priceDeltaUsdByOffer?: Record<string, number>;
  clearOverrides?: boolean;
}): SupplierSimulationState {
  const db = getSandboxDb();
  const nowIso = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const current = getSupplierSimulation();
    const unavailable = input.clearOverrides
      ? false
      : typeof input.unavailable === 'boolean'
        ? input.unavailable
        : current.unavailable;
    const priceDeltaUsdByOffer = input.clearOverrides
      ? {}
      : input.priceDeltaUsdByOffer !== undefined
        ? { ...input.priceDeltaUsdByOffer }
        : current.priceDeltaUsdByOffer;

    db.prepare(
      `UPDATE supplier_overrides
       SET unavailable = ?, price_delta_by_offer_json = ?, updated_at = ?
       WHERE id = 1`,
    ).run(unavailable ? 1 : 0, JSON.stringify(priceDeltaUsdByOffer), nowIso);

    return {
      unavailable,
      priceDeltaUsdByOffer,
      updatedAt: nowIso,
    };
  });
}

export function getDefaultTripBrief(participantId: string): TripBrief {
  const dates = getDemoDates(SCENARIO_KNOWLEDGE.timeZone);
  return {
    participantId,
    origin: 'Boston, MA (BOS)',
    destination: SCENARIO_KNOWLEDGE.destination,
    checkIn: dates[0],
    checkOut: dates[2],
    guests: 2,
    maxBudgetUsd: null,
    updatedAt: new Date().toISOString(),
  };
}

export function saveTripBrief(input: {
  participantId: string;
  origin?: string;
  destination?: string;
  checkIn?: string;
  checkOut?: string;
  guests?: number;
  maxBudgetUsd?: number | null;
}): TripBrief {
  const db = getSandboxDb();
  const existing = db
    .prepare('SELECT * FROM travel_briefs WHERE participant_id = ?')
    .get(input.participantId) as
    | {
        participant_id: string;
        origin: string;
        destination: string;
        check_in: string;
        check_out: string;
        guests: number;
        max_budget_usd: number | null;
        updated_at: string;
      }
    | undefined;

  const fallback = getDefaultTripBrief(input.participantId);
  const nowIso = new Date().toISOString();
  const next: TripBrief = {
    participantId: input.participantId,
    origin:
      input.origin?.trim() || existing?.origin || fallback.origin,
    destination:
      input.destination?.trim() || existing?.destination || fallback.destination,
    checkIn: input.checkIn?.trim() || existing?.check_in || fallback.checkIn,
    checkOut:
      input.checkOut?.trim() || existing?.check_out || fallback.checkOut,
    guests:
      typeof input.guests === 'number' && Number.isFinite(input.guests) && input.guests >= 1
        ? Math.floor(input.guests)
        : existing?.guests ?? fallback.guests,
    maxBudgetUsd:
      input.maxBudgetUsd === null
        ? null
        : typeof input.maxBudgetUsd === 'number' &&
            Number.isFinite(input.maxBudgetUsd) &&
            input.maxBudgetUsd > 0
          ? roundCents(input.maxBudgetUsd)
          : existing?.max_budget_usd ?? fallback.maxBudgetUsd,
    updatedAt: nowIso,
  };

  db.prepare(
    `INSERT INTO travel_briefs (
       participant_id, origin, destination, check_in, check_out, guests, max_budget_usd, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(participant_id) DO UPDATE SET
       origin = excluded.origin,
       destination = excluded.destination,
       check_in = excluded.check_in,
       check_out = excluded.check_out,
       guests = excluded.guests,
       max_budget_usd = excluded.max_budget_usd,
       updated_at = excluded.updated_at`,
  ).run(
    next.participantId,
    next.origin,
    next.destination,
    next.checkIn,
    next.checkOut,
    next.guests,
    next.maxBudgetUsd,
    next.updatedAt,
  );

  return next;
}

export function searchHotelOffers(input: {
  participantId: string;
  origin?: string;
  destination?: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  maxBudgetUsd?: number | null;
}): SearchOffersResult {
  const db = getSandboxDb();
  const nowIso = new Date().toISOString();
  const airportOptions = getBundledAirportOptions();
  const knowledge = getScenarioKnowledge();

  saveTripBrief({
    participantId: input.participantId,
    origin: input.origin,
    destination: input.destination,
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    guests: input.guests,
    maxBudgetUsd: input.maxBudgetUsd ?? null,
  });

  const sim = getSupplierSimulation();
  if (sim.unavailable) {
    return {
      ok: false,
      status: 'supplier_unavailable',
      message:
        'Sandbox lodging supplier is currently unavailable. No offers could be retrieved and no rates were fabricated.',
      offers: [],
      airportOptions,
      source: 'sandbox',
      sandboxLabel: SANDBOX_LABEL,
      updatedAt: nowIso,
    };
  }

  if (!isSupportedDestination(input.destination)) {
    return {
      ok: false,
      status: 'unsupported_destination',
      message:
        'Demo lodging inventory only supports Bar Harbor and Acadia National Park, Maine. Use search_travel_guidance for general destination planning.',
      offers: [],
      airportOptions,
      source: 'sandbox',
      sandboxLabel: SANDBOX_LABEL,
      updatedAt: nowIso,
    };
  }

  const guests = Number.isInteger(input.guests)
    ? input.guests
    : Math.floor(Number(input.guests));
  if (!Number.isFinite(guests) || guests < 1) {
    return {
      ok: false,
      status: 'invalid_request',
      message: 'guests must be a positive integer.',
      offers: [],
      airportOptions,
      source: 'sandbox',
      sandboxLabel: SANDBOX_LABEL,
      updatedAt: nowIso,
    };
  }

  const nights = diffNights(input.checkIn, input.checkOut);
  const { checkInFrom, checkOutThrough, minimumNights, maximumNights } =
    knowledge.demoStayWindow;
  if (
    nights < minimumNights ||
    nights > maximumNights ||
    input.checkIn < checkInFrom ||
    input.checkOut > checkOutThrough
  ) {
    return {
      ok: false,
      status: 'invalid_request',
      message: `Stay must be 1–${maximumNights} nights inside demoStayWindow (${checkInFrom} through ${checkOutThrough}).`,
      offers: [],
      airportOptions,
      source: 'sandbox',
      sandboxLabel: SANDBOX_LABEL,
      updatedAt: nowIso,
    };
  }

  const maxBudget =
    typeof input.maxBudgetUsd === 'number' &&
    Number.isFinite(input.maxBudgetUsd) &&
    input.maxBudgetUsd > 0
      ? input.maxBudgetUsd
      : null;

  const refundTerms = buildRefundTerms();
  const taxPercent = knowledge.demoPricing.taxPercent;
  const expiresAt = new Date(Date.now() + QUOTE_TTL_MS).toISOString();

  const offers = withImmediateTransaction(db, () => {
    const results: SupplierOffer[] = [];
    const availabilityStmt = db.prepare(`
      SELECT stay_date, available_rooms
      FROM nightly_inventory
      WHERE room_id = ? AND stay_date >= ? AND stay_date < ?
      ORDER BY stay_date ASC
    `);
    const upsertOffer = db.prepare(`
      INSERT INTO supplier_offers (
        offer_id, participant_id, hotel_id, hotel_name, room_id, room_name,
        max_guests, bedding, floor, elevator_position,
        check_in, check_out, nights, guests,
        nightly_rate_usd, tax_percent,
        base_subtotal_usd, base_tax_usd, base_total_usd,
        current_subtotal_usd, current_tax_usd, current_total_usd,
        currency, revision, provider, refund_terms, checked_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
      ON CONFLICT(offer_id) DO UPDATE SET
        check_in = excluded.check_in,
        check_out = excluded.check_out,
        nights = excluded.nights,
        guests = excluded.guests,
        base_subtotal_usd = excluded.base_subtotal_usd,
        base_tax_usd = excluded.base_tax_usd,
        base_total_usd = excluded.base_total_usd,
        current_subtotal_usd = excluded.current_subtotal_usd,
        current_tax_usd = excluded.current_tax_usd,
        current_total_usd = excluded.current_total_usd,
        revision = 1,
        refund_terms = excluded.refund_terms,
        checked_at = excluded.checked_at
    `);
    const supersedeQuotes = db.prepare(
      `UPDATE offer_quotes SET status = 'superseded' WHERE offer_id = ? AND status = 'active'`,
    );
    const insertQuote = db.prepare(`
      INSERT INTO offer_quotes (
        quote_id, offer_id, participant_id, revision,
        previous_total_usd, current_total_usd, price_changed, delta_usd,
        requires_fresh_approval, status, checked_at, expires_at
      ) VALUES (?, ?, ?, 1, ?, ?, 0, 0, 0, 'active', ?, ?)
    `);

    for (const hotel of knowledge.demoHotels) {
      for (const room of hotel.rooms) {
        if (guests > room.maxGuests) continue;

        const nightsRows = availabilityStmt.all(
          room.id,
          input.checkIn,
          input.checkOut,
        ) as Array<{ stay_date: string; available_rooms: number }>;

        if (nightsRows.length !== nights) continue;
        const minAvailable = Math.min(
          ...nightsRows.map((row) => row.available_rooms),
        );
        if (minAvailable < 1) continue;

        const baseSubtotalUsd = roundCents(room.nightlyRateUsd * nights);
        const baseTaxUsd = roundCents(baseSubtotalUsd * (taxPercent / 100));
        const baseTotalUsd = roundCents(baseSubtotalUsd + baseTaxUsd);

        const offerId = buildOfferId(input.participantId, room.id);
        const delta = getOfferDelta(sim.priceDeltaUsdByOffer, offerId, room.id);
        const pricing = computePricingBreakdown(
          baseTotalUsd,
          baseSubtotalUsd,
          baseTaxUsd,
          taxPercent,
          delta,
        );

        if (maxBudget !== null && pricing.totalUsd > maxBudget) continue;

        upsertOffer.run(
          offerId,
          input.participantId,
          hotel.id,
          hotel.name,
          room.id,
          room.name,
          room.maxGuests,
          room.bedding,
          room.floor,
          room.elevatorPosition,
          input.checkIn,
          input.checkOut,
          nights,
          guests,
          room.nightlyRateUsd,
          taxPercent,
          baseSubtotalUsd,
          baseTaxUsd,
          baseTotalUsd,
          pricing.subtotalUsd,
          pricing.taxUsd,
          pricing.totalUsd,
          knowledge.demoPricing.currency,
          PROVIDER_NAME,
          refundTerms,
          nowIso,
        );

        supersedeQuotes.run(offerId);
        const quoteId = `QTE-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
        insertQuote.run(
          quoteId,
          offerId,
          input.participantId,
          pricing.totalUsd,
          pricing.totalUsd,
          nowIso,
          expiresAt,
        );

        results.push({
          offerId,
          participantId: input.participantId,
          hotelId: hotel.id,
          hotelName: hotel.name,
          roomId: room.id,
          roomName: room.name,
          maxGuests: room.maxGuests,
          bedding: room.bedding,
          floor: room.floor,
          elevatorPosition: room.elevatorPosition,
          smokingAllowed: false,
          checkIn: input.checkIn,
          checkOut: input.checkOut,
          nights,
          guests,
          nightlyRateUsd: room.nightlyRateUsd,
          taxPercent,
          subtotalUsd: pricing.subtotalUsd,
          taxUsd: pricing.taxUsd,
          totalUsd: pricing.totalUsd,
          currency: 'USD',
          revision: 1,
          provider: PROVIDER_NAME,
          refundTerms,
          checkedAt: nowIso,
          availableRooms: minAvailable,
          latestQuoteId: quoteId,
          source: 'sandbox',
          sandboxLabel: SANDBOX_LABEL,
        });
      }
    }

    return results.sort((a, b) => a.totalUsd - b.totalUsd);
  });

  return {
    ok: true,
    status: 'offers_found',
    offers,
    airportOptions,
    demoPolicies: knowledge.demoPolicies,
    stayWindow: knowledge.demoStayWindow,
    source: 'sandbox',
    sandboxLabel: SANDBOX_LABEL,
    updatedAt: nowIso,
  };
}

interface OfferRow {
  offer_id: string;
  participant_id: string;
  hotel_id: string;
  hotel_name: string;
  room_id: string;
  room_name: string;
  max_guests: number;
  bedding: string;
  floor: number;
  elevator_position: string;
  check_in: string;
  check_out: string;
  nights: number;
  guests: number;
  nightly_rate_usd: number;
  tax_percent: number;
  base_subtotal_usd: number;
  base_tax_usd: number;
  base_total_usd: number;
  current_subtotal_usd: number;
  current_tax_usd: number;
  current_total_usd: number;
  currency: string;
  revision: number;
  provider: string;
  refund_terms: string;
  checked_at: string;
}

export function refreshOffer(input: {
  participantId: string;
  offerId: string;
}): RefreshOfferResult {
  const db = getSandboxDb();
  const nowIso = new Date().toISOString();

  const existing = db
    .prepare('SELECT * FROM supplier_offers WHERE offer_id = ?')
    .get(input.offerId) as OfferRow | undefined;

  if (!existing) {
    return {
      ok: false,
      status: 'offer_not_found',
      message: `Offer ${input.offerId} was not found.`,
      offerId: input.offerId,
      source: 'sandbox',
      sandboxLabel: SANDBOX_LABEL,
      updatedAt: nowIso,
    };
  }

  if (existing.participant_id !== input.participantId) {
    return {
      ok: false,
      status: 'forbidden',
      httpStatus: 403,
      message: 'Offer does not belong to this participant.',
      offerId: input.offerId,
      source: 'sandbox',
      sandboxLabel: SANDBOX_LABEL,
      updatedAt: nowIso,
    };
  }

  const sim = getSupplierSimulation();
  if (sim.unavailable) {
    return {
      ok: false,
      status: 'supplier_unavailable',
      message:
        'Sandbox lodging supplier is currently unavailable; live quote verification could not complete.',
      offerId: input.offerId,
      source: 'sandbox',
      sandboxLabel: SANDBOX_LABEL,
      updatedAt: nowIso,
    };
  }

  return withImmediateTransaction(db, () => {
    const offer = db
      .prepare('SELECT * FROM supplier_offers WHERE offer_id = ?')
      .get(input.offerId) as unknown as OfferRow;

    const nightsRows = db
      .prepare(
        `SELECT available_rooms FROM nightly_inventory
         WHERE room_id = ? AND stay_date >= ? AND stay_date < ?`,
      )
      .all(offer.room_id, offer.check_in, offer.check_out) as Array<{
      available_rooms: number;
    }>;

    const minAvailable =
      nightsRows.length === offer.nights
        ? Math.min(...nightsRows.map((row) => row.available_rooms))
        : 0;

    if (minAvailable < 1) {
      return {
        ok: false,
        status: 'sold_out',
        message: 'Selected room is no longer available across all nights.',
        offerId: offer.offer_id,
        source: 'sandbox',
        sandboxLabel: SANDBOX_LABEL,
        updatedAt: nowIso,
      };
    }

    const activeSim = getSupplierSimulation();
    const activeDelta = getOfferDelta(
      activeSim.priceDeltaUsdByOffer,
      offer.offer_id,
      offer.room_id,
    );
    const pricing = computePricingBreakdown(
      offer.base_total_usd,
      offer.base_subtotal_usd,
      offer.base_tax_usd,
      offer.tax_percent,
      activeDelta,
    );

    const previousTotalUsd = offer.current_total_usd;
    const deltaUsd = roundCents(pricing.totalUsd - previousTotalUsd);
    const priceChanged = deltaUsd !== 0;
    const nextRevision = priceChanged ? offer.revision + 1 : offer.revision;
    const requiresFreshApproval = priceChanged;

    db.prepare(
      `UPDATE supplier_offers
       SET revision = ?, current_subtotal_usd = ?, current_tax_usd = ?, current_total_usd = ?, checked_at = ?
       WHERE offer_id = ?`,
    ).run(
      nextRevision,
      pricing.subtotalUsd,
      pricing.taxUsd,
      pricing.totalUsd,
      nowIso,
      offer.offer_id,
    );

    db.prepare(
      `UPDATE offer_quotes SET status = 'superseded' WHERE offer_id = ? AND status = 'active'`,
    ).run(offer.offer_id);

    const quoteId = `QTE-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const expiresAt = new Date(Date.now() + QUOTE_TTL_MS).toISOString();

    db.prepare(
      `INSERT INTO offer_quotes (
        quote_id, offer_id, participant_id, revision,
        previous_total_usd, current_total_usd, price_changed, delta_usd,
        requires_fresh_approval, status, checked_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
    ).run(
      quoteId,
      offer.offer_id,
      offer.participant_id,
      nextRevision,
      previousTotalUsd,
      pricing.totalUsd,
      priceChanged ? 1 : 0,
      deltaUsd,
      requiresFreshApproval ? 1 : 0,
      nowIso,
      expiresAt,
    );

    return {
      ok: true,
      status: priceChanged ? 'repriced' : 'verified',
      quoteId,
      offerId: offer.offer_id,
      participantId: offer.participant_id,
      hotelName: offer.hotel_name,
      roomName: offer.room_name,
      revision: nextRevision,
      previousTotalUsd,
      currentTotalUsd: pricing.totalUsd,
      subtotalUsd: pricing.subtotalUsd,
      taxUsd: pricing.taxUsd,
      currency: 'USD',
      priceChanged,
      deltaUsd,
      requiresFreshApproval,
      availableRooms: minAvailable,
      refundTerms: offer.refund_terms,
      provider: offer.provider,
      checkedAt: nowIso,
      expiresAt,
      source: 'sandbox',
      sandboxLabel: SANDBOX_LABEL,
      updatedAt: nowIso,
    };
  });
}

interface QuoteRow {
  quote_id: string;
  offer_id: string;
  participant_id: string;
  revision: number;
  previous_total_usd: number;
  current_total_usd: number;
  price_changed: number;
  delta_usd: number;
  requires_fresh_approval: number;
  status: 'active' | 'superseded' | 'booked';
  checked_at: string;
  expires_at: string;
}

interface ReservationRow {
  reservation_id: string;
  participant_id: string;
  confirmation_id: string;
  offer_id: string;
  quote_id: string;
  approved_revision: number;
  traveler_name: string;
  hotel_id: string;
  hotel_name: string;
  room_id: string;
  room_name: string;
  origin: string;
  destination: string;
  check_in: string;
  check_out: string;
  nights: number;
  guests: number;
  subtotal_usd: number;
  tax_usd: number;
  total_usd: number;
  currency: string;
  provider: string;
  refund_terms: string;
  source: string;
  sandbox_label: string;
  created_at: string;
}

function rowToReservation(row: ReservationRow): SandboxReservation {
  return {
    reservationId: row.reservation_id,
    participantId: row.participant_id,
    confirmationId: row.confirmation_id,
    offerId: row.offer_id,
    quoteId: row.quote_id,
    approvedRevision: row.approved_revision,
    travelerName: row.traveler_name,
    hotelId: row.hotel_id,
    hotelName: row.hotel_name,
    roomId: row.room_id,
    roomName: row.room_name,
    origin: row.origin,
    destination: row.destination,
    checkIn: row.check_in,
    checkOut: row.check_out,
    nights: row.nights,
    guests: row.guests,
    subtotalUsd: row.subtotal_usd,
    taxUsd: row.tax_usd,
    totalUsd: row.total_usd,
    currency: 'USD',
    provider: row.provider,
    refundTerms: row.refund_terms,
    source: 'sandbox',
    sandboxLabel: SANDBOX_LABEL,
    isExternalBooking: false,
    externalHandoff: buildExternalHandoff(),
    createdAt: row.created_at,
  };
}

export function bookDemoStay(input: {
  participantId: string;
  quoteId: string;
  approvedRevision: number;
  travelerName: string;
  confirmationId: string;
}): BookDemoStayResult {
  const db = getSandboxDb();
  const nowIso = new Date().toISOString();

  if (!input.quoteId?.trim()) {
    return {
      ok: false,
      status: 'invalid_request',
      message: 'quoteId is required.',
      source: 'sandbox',
      sandboxLabel: SANDBOX_LABEL,
      updatedAt: nowIso,
    };
  }

  const approvedRevision = Number(input.approvedRevision);
  if (!Number.isInteger(approvedRevision) || approvedRevision < 1) {
    return {
      ok: false,
      status: 'invalid_request',
      message: 'approvedRevision must be a positive integer.',
      source: 'sandbox',
      sandboxLabel: SANDBOX_LABEL,
      updatedAt: nowIso,
    };
  }

  const confirmationId = input.confirmationId?.trim();
  if (!confirmationId) {
    return {
      ok: false,
      status: 'invalid_request',
      message: 'A confirmation ID is required to book a sandbox stay.',
      source: 'sandbox',
      sandboxLabel: SANDBOX_LABEL,
      updatedAt: nowIso,
    };
  }
  const travelerName = input.travelerName?.trim() || 'Demo Traveler';

  return withImmediateTransaction(db, () => {
    const quote = db
      .prepare('SELECT * FROM offer_quotes WHERE quote_id = ?')
      .get(input.quoteId) as QuoteRow | undefined;

    if (!quote) {
      return {
        ok: false,
        status: 'quote_not_found',
        message: `Quote ${input.quoteId} was not found.`,
        source: 'sandbox',
        sandboxLabel: SANDBOX_LABEL,
        updatedAt: nowIso,
      };
    }

    if (quote.participant_id !== input.participantId) {
      return {
        ok: false,
        status: 'forbidden',
        httpStatus: 403,
        message: 'Quote does not belong to this participant.',
        source: 'sandbox',
        sandboxLabel: SANDBOX_LABEL,
        updatedAt: nowIso,
      };
    }

    const existingBooking = db
      .prepare(
        `SELECT * FROM demo_reservations
         WHERE participant_id = ? AND confirmation_id = ?`,
      )
      .get(input.participantId, confirmationId) as ReservationRow | undefined;

    if (existingBooking) {
      if (existingBooking.quote_id !== quote.quote_id ||
          existingBooking.approved_revision !== approvedRevision ||
          existingBooking.traveler_name !== travelerName) {
        return {
          ok: false,
          status: 'confirmation_conflict',
          httpStatus: 409,
          message: 'This confirmation belongs to a different sandbox booking request.',
          source: 'sandbox',
          sandboxLabel: SANDBOX_LABEL,
          updatedAt: nowIso,
        };
      }
      return {
        ok: true,
        status: 'confirmed',
        idempotentReplay: true,
        reservation: rowToReservation(existingBooking),
        source: 'sandbox',
        sandboxLabel: SANDBOX_LABEL,
        updatedAt: nowIso,
      };
    }

    const sim = getSupplierSimulation();
    if (sim.unavailable) {
      return {
        ok: false,
        status: 'supplier_unavailable',
        message:
          'Sandbox lodging supplier is currently unavailable; reservation could not be confirmed.',
        source: 'sandbox',
        sandboxLabel: SANDBOX_LABEL,
        updatedAt: nowIso,
      };
    }

    if (Date.parse(quote.expires_at) <= Date.now()) {
      return {
        ok: false,
        status: 'quote_expired',
        message: 'Quote has expired. Call refresh_offer to get a fresh quote.',
        source: 'sandbox',
        sandboxLabel: SANDBOX_LABEL,
        updatedAt: nowIso,
      };
    }

    const offer = db
      .prepare('SELECT * FROM supplier_offers WHERE offer_id = ?')
      .get(quote.offer_id) as unknown as OfferRow;

    // Detect if supplier pricing shifted between last refresh and confirmation.
    const liveDelta = getOfferDelta(
      sim.priceDeltaUsdByOffer,
      offer.offer_id,
      offer.room_id,
    );
    const livePricing = computePricingBreakdown(
      offer.base_total_usd,
      offer.base_subtotal_usd,
      offer.base_tax_usd,
      offer.tax_percent,
      liveDelta,
    );
    if (livePricing.totalUsd !== offer.current_total_usd) {
      const nextRevision = offer.revision + 1;
      const priceDelta = roundCents(
        livePricing.totalUsd - offer.current_total_usd,
      );
      db.prepare(
        `UPDATE supplier_offers
         SET revision = ?, current_subtotal_usd = ?, current_tax_usd = ?, current_total_usd = ?, checked_at = ?
         WHERE offer_id = ?`,
      ).run(
        nextRevision,
        livePricing.subtotalUsd,
        livePricing.taxUsd,
        livePricing.totalUsd,
        nowIso,
        offer.offer_id,
      );
      db.prepare(
        `UPDATE offer_quotes SET status = 'superseded' WHERE offer_id = ? AND status = 'active'`,
      ).run(offer.offer_id);

      return {
        ok: false,
        status: 'reprice_approval_required',
        message:
          'Offer price changed before booking. Call refresh_offer and obtain fresh approval of the updated total.',
        currentRevision: nextRevision,
        approvedRevision,
        previousTotalUsd: offer.current_total_usd,
        currentTotalUsd: livePricing.totalUsd,
        deltaUsd: priceDelta,
        requiresFreshApproval: true,
        source: 'sandbox',
        sandboxLabel: SANDBOX_LABEL,
        updatedAt: nowIso,
      };
    }

    if (
      quote.status !== 'active' ||
      offer.revision !== approvedRevision ||
      quote.revision !== approvedRevision
    ) {
      return {
        ok: false,
        status: 'reprice_approval_required',
        message: `Approval for revision ${approvedRevision} is stale. Fresh approval for current revision ${offer.revision} is required before booking.`,
        currentRevision: offer.revision,
        approvedRevision,
        previousTotalUsd: quote.previous_total_usd,
        currentTotalUsd: offer.current_total_usd,
        deltaUsd: roundCents(offer.current_total_usd - quote.previous_total_usd),
        requiresFreshApproval: true,
        source: 'sandbox',
        sandboxLabel: SANDBOX_LABEL,
        updatedAt: nowIso,
      };
    }

    const nightsRows = db
      .prepare(
        `SELECT stay_date, available_rooms FROM nightly_inventory
         WHERE room_id = ? AND stay_date >= ? AND stay_date < ?`,
      )
      .all(offer.room_id, offer.check_in, offer.check_out) as Array<{
      stay_date: string;
      available_rooms: number;
    }>;

    if (
      nightsRows.length !== offer.nights ||
      nightsRows.some((row) => row.available_rooms < 1)
    ) {
      return {
        ok: false,
        status: 'sold_out',
        message: 'Selected room is no longer available for all nights.',
        source: 'sandbox',
        sandboxLabel: SANDBOX_LABEL,
        updatedAt: nowIso,
      };
    }

    const decrement = db.prepare(
      `UPDATE nightly_inventory
       SET available_rooms = available_rooms - 1
       WHERE room_id = ? AND stay_date = ? AND available_rooms >= 1`,
    );
    for (const row of nightsRows) {
      const updated = decrement.run(offer.room_id, row.stay_date);
      if (updated.changes !== 1) {
        throw new Error(`Inventory decrement conflict on ${row.stay_date}`);
      }
    }

    db.prepare(`UPDATE offer_quotes SET status = 'booked' WHERE quote_id = ?`).run(
      quote.quote_id,
    );

    const briefRow = db
      .prepare('SELECT origin, destination FROM travel_briefs WHERE participant_id = ?')
      .get(input.participantId) as
      | { origin: string; destination: string }
      | undefined;

    const reservationId = `TRV-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const origin = briefRow?.origin || 'Not specified';
    const destination = briefRow?.destination || SCENARIO_KNOWLEDGE.destination;

    db.prepare(
      `INSERT INTO demo_reservations (
        reservation_id, participant_id, confirmation_id, offer_id, quote_id,
        approved_revision, traveler_name, hotel_id, hotel_name, room_id, room_name,
        origin, destination, check_in, check_out, nights, guests,
        subtotal_usd, tax_usd, total_usd, currency, provider, refund_terms,
        source, sandbox_label, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      reservationId,
      input.participantId,
      confirmationId,
      offer.offer_id,
      quote.quote_id,
      approvedRevision,
      travelerName,
      offer.hotel_id,
      offer.hotel_name,
      offer.room_id,
      offer.room_name,
      origin,
      destination,
      offer.check_in,
      offer.check_out,
      offer.nights,
      offer.guests,
      offer.current_subtotal_usd,
      offer.current_tax_usd,
      offer.current_total_usd,
      offer.currency,
      offer.provider,
      offer.refund_terms,
      'sandbox',
      SANDBOX_LABEL,
      nowIso,
    );

    const inserted = db
      .prepare('SELECT * FROM demo_reservations WHERE reservation_id = ?')
      .get(reservationId) as unknown as ReservationRow;

    return {
      ok: true,
      status: 'confirmed',
      idempotentReplay: false,
      reservation: rowToReservation(inserted),
      source: 'sandbox',
      sandboxLabel: SANDBOX_LABEL,
      updatedAt: nowIso,
    };
  });
}

function buildBundledGuidanceItems(query: string): TravelGuidanceItem[] {
  const q = query.toLowerCase();
  const airportItems: TravelGuidanceItem[] = SCENARIO_KNOWLEDGE.airports.map(
    (airport) => ({
      title: `${airport.code} — ${airport.name} (${airport.location})`,
      url: airport.source,
      snippet: `${airport.comparison} Local time zone: ${airport.timeZone}. Ground transport & flights remain unpriced in this demo.`,
      source: 'bundled_reference',
    }),
  );

  const acadiaItems: TravelGuidanceItem[] = [
    {
      title: 'Acadia National Park — Official Park Information (NPS)',
      url: 'https://www.nps.gov/acad/index.htm',
      snippet:
        'Check National Park Service alerts, seasonal road access (Park Loop Road / Cadillac Summit vehicle reservations), and visitor center hours before travel.',
      source: 'bundled_reference',
    },
    {
      title: 'Acadia National Park — Directions & Transportation (NPS)',
      url: 'https://www.nps.gov/acad/planyourvisit/directions.htm',
      snippet:
        'Covers highway approaches via Route 3 to Mount Desert Island, regional airport connections from BHB, BGR, and PWM, and seasonal shuttle notes.',
      source: 'bundled_reference',
    },
  ];

  const allItems = [...airportItems, ...acadiaItems];
  const tokens = q
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  if (tokens.length === 0) return allItems;

  const matched = allItems.filter((item) => {
    const haystack = `${item.title} ${item.snippet}`.toLowerCase();
    return tokens.some((token) => haystack.includes(token));
  });

  return matched.length > 0 ? matched : allItems;
}

/**
 * Read-only travel guidance helper. Never supplies hotel room rates or live availability.
 */
export async function searchTravelGuidance(input: {
  query: string;
}): Promise<TravelGuidanceResult> {
  const query = input.query?.trim() || 'Bar Harbor Acadia airport guidance';
  const retrievedAt = new Date().toISOString();
  const pricingDisclaimer =
    'Guidance only — never supplies live hotel room prices, flight fares, or room availability.';

  const braveApiKey = process.env.BRAVE_SEARCH_API_KEY?.trim();
  if (braveApiKey) {
    try {
      const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(
        query,
      )}&count=4`;
      const response = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'X-Subscription-Token': braveApiKey,
        },
        signal: AbortSignal.timeout(5000),
      });
      if (response.ok) {
        const data = (await response.json()) as {
          web?: {
            results?: Array<{
              title?: string;
              url?: string;
              description?: string;
            }>;
          };
        };
        const items: TravelGuidanceItem[] = (data.web?.results ?? [])
          .filter((r) => r.title && r.url)
          .slice(0, 4)
          .map((r) => ({
            title: String(r.title),
            url: String(r.url),
            snippet: String(r.description ?? ''),
            source: 'brave_search' as const,
          }));
        if (items.length > 0) {
          return {
            ok: true,
            query,
            guidanceOnly: true,
            pricingDisclaimer,
            source: 'brave_web_search',
            sandboxLabel: 'Guidance only — live web reference (no pricing)',
            retrievedAt,
            items,
          };
        }
      }
    } catch {
      // Fall back cleanly to static airport & Acadia NPS reference.
    }
  }

  return {
    ok: true,
    query,
    guidanceOnly: true,
    pricingDisclaimer,
    source: 'sandbox',
    sandboxLabel: 'Sandbox — static airport & Acadia NPS reference (guidance only)',
    retrievedAt,
    items: buildBundledGuidanceItems(query),
  };
}

export function getWorkspaceSnapshot(participantId: string): WorkspaceSnapshot {
  const db = getSandboxDb();
  const knowledge = getScenarioKnowledge();
  const nowIso = new Date().toISOString();
  const simulation = getSupplierSimulation();
  const airportOptions = getBundledAirportOptions();

  const briefRow = db
    .prepare('SELECT * FROM travel_briefs WHERE participant_id = ?')
    .get(participantId) as
    | {
        participant_id: string;
        origin: string;
        destination: string;
        check_in: string;
        check_out: string;
        guests: number;
        max_budget_usd: number | null;
        updated_at: string;
      }
    | undefined;

  const brief: TripBrief = briefRow
    ? {
        participantId: briefRow.participant_id,
        origin: briefRow.origin,
        destination: briefRow.destination,
        checkIn: briefRow.check_in,
        checkOut: briefRow.check_out,
        guests: briefRow.guests,
        maxBudgetUsd: briefRow.max_budget_usd,
        updatedAt: briefRow.updated_at,
      }
    : getDefaultTripBrief(participantId);

  const offerRows = simulation.unavailable
    ? []
    : (db
        .prepare(
          `SELECT * FROM supplier_offers
           WHERE participant_id = ?
           ORDER BY current_total_usd ASC`,
        )
        .all(participantId) as unknown as OfferRow[]);

  const quotesByOffer: Record<string, OfferQuote> = {};
  const offers: SupplierOffer[] = [];

  for (const row of offerRows) {
    const nightsRows = db
      .prepare(
        `SELECT available_rooms FROM nightly_inventory
         WHERE room_id = ? AND stay_date >= ? AND stay_date < ?`,
      )
      .all(row.room_id, row.check_in, row.check_out) as Array<{
      available_rooms: number;
    }>;
    const minAvailable =
      nightsRows.length === row.nights
        ? Math.min(...nightsRows.map((n) => n.available_rooms))
        : 0;

    const latestQuote = db
      .prepare(
        `SELECT * FROM offer_quotes
         WHERE offer_id = ?
         ORDER BY rowid DESC
         LIMIT 1`,
      )
      .get(row.offer_id) as QuoteRow | undefined;

    if (latestQuote) {
      quotesByOffer[row.offer_id] = {
        quoteId: latestQuote.quote_id,
        offerId: latestQuote.offer_id,
        participantId: latestQuote.participant_id,
        hotelName: row.hotel_name,
        roomName: row.room_name,
        revision: latestQuote.revision,
        previousTotalUsd: latestQuote.previous_total_usd,
        currentTotalUsd: latestQuote.current_total_usd,
        subtotalUsd: row.current_subtotal_usd,
        taxUsd: row.current_tax_usd,
        currency: 'USD',
        priceChanged: latestQuote.price_changed === 1,
        deltaUsd: latestQuote.delta_usd,
        requiresFreshApproval: latestQuote.requires_fresh_approval === 1,
        status: latestQuote.status,
        availableRooms: minAvailable,
        refundTerms: row.refund_terms,
        provider: row.provider,
        checkedAt: latestQuote.checked_at,
        expiresAt: latestQuote.expires_at,
        source: 'sandbox',
        sandboxLabel: SANDBOX_LABEL,
      };
    }

    offers.push({
      offerId: row.offer_id,
      participantId: row.participant_id,
      hotelId: row.hotel_id,
      hotelName: row.hotel_name,
      roomId: row.room_id,
      roomName: row.room_name,
      maxGuests: row.max_guests,
      bedding: row.bedding,
      floor: row.floor,
      elevatorPosition: row.elevator_position,
      smokingAllowed: false,
      checkIn: row.check_in,
      checkOut: row.check_out,
      nights: row.nights,
      guests: row.guests,
      nightlyRateUsd: row.nightly_rate_usd,
      taxPercent: row.tax_percent,
      subtotalUsd: row.current_subtotal_usd,
      taxUsd: row.current_tax_usd,
      totalUsd: row.current_total_usd,
      currency: 'USD',
      revision: row.revision,
      provider: row.provider,
      refundTerms: row.refund_terms,
      checkedAt: row.checked_at,
      availableRooms: minAvailable,
      latestQuoteId: latestQuote?.quote_id ?? null,
      source: 'sandbox',
      sandboxLabel: SANDBOX_LABEL,
    });
  }

  const reservationRows = db
    .prepare(
      `SELECT * FROM demo_reservations
       WHERE participant_id = ?
       ORDER BY created_at DESC`,
    )
    .all(participantId) as unknown as ReservationRow[];

  return {
    source: 'sandbox',
    sandboxLabel: SANDBOX_LABEL,
    updatedAt: nowIso,
    participantId,
    brief,
    demoStayWindow: knowledge.demoStayWindow,
    simulation,
    airportOptions,
    offers,
    quotesByOffer,
    reservations: reservationRows.map(rowToReservation),
  };
}

export function resetSandboxForParticipant(participantId: string): WorkspaceSnapshot {
  const db = getSandboxDb();
  withImmediateTransaction(db, () => {
    const reservations = db.prepare(
      'SELECT room_id, check_in, check_out FROM demo_reservations WHERE participant_id = ?',
    ).all(participantId) as Pick<ReservationRow, 'room_id' | 'check_in' | 'check_out'>[];
    const releaseNights = db.prepare(
      `UPDATE nightly_inventory SET available_rooms = available_rooms + 1
       WHERE room_id = ? AND stay_date >= ? AND stay_date < ?`,
    );
    for (const reservation of reservations) {
      releaseNights.run(reservation.room_id, reservation.check_in, reservation.check_out);
    }

    db.prepare('DELETE FROM demo_reservations WHERE participant_id = ?').run(participantId);
    db.prepare('DELETE FROM offer_quotes WHERE participant_id = ?').run(participantId);
    db.prepare('DELETE FROM supplier_offers WHERE participant_id = ?').run(participantId);
  });

  return getWorkspaceSnapshot(participantId);
}

export function getSandboxDbFilePath(): string {
  return resolveSandboxDbPath();
}
