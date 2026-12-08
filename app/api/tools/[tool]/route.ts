import { NextRequest, NextResponse } from 'next/server';
import { verifyDemoSessionToken } from '@/lib/session-auth';
import {
  bookDemoStay,
  refreshOffer,
  searchHotelOffers,
  searchTravelGuidance,
} from '@/lib/travel-store';

function cleanString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || (trimmed.startsWith('{{') && trimmed.endsWith('}}'))) {
    return undefined;
  }
  return trimmed;
}

function cleanNumber(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  const str = cleanString(value);
  if (!str) return undefined;
  const parsed = Number(str);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tool: string }> },
) {
  const session = verifyDemoSessionToken(
    request.headers.get('x-demo-session'),
  );
  if (!session.valid) {
    return NextResponse.json(
      { ok: false, error: session.error },
      { status: 401 },
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json(
        { ok: false, error: 'JSON object body is required' },
        { status: 400 },
      );
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Invalid JSON request body' },
      { status: 400 },
    );
  }

  const { tool } = await context.params;
  const participantId = session.requesterId;

  switch (tool) {
    case 'search_hotel_offers': {
      const checkIn = cleanString(body.checkIn) ?? '';
      const checkOut = cleanString(body.checkOut) ?? '';
      const guests = cleanNumber(body.guests) ?? 0;
      const result = searchHotelOffers({
        participantId,
        origin: cleanString(body.origin),
        destination: cleanString(body.destination),
        checkIn,
        checkOut,
        guests,
        maxBudgetUsd: cleanNumber(body.maxBudgetUsd) ?? null,
      });
      return NextResponse.json(result, { status: 200 });
    }

    case 'refresh_offer': {
      const offerId = cleanString(body.offerId) ?? '';
      if (!offerId) {
        return NextResponse.json(
          { ok: false, status: 'invalid_request', error: 'offerId is required' },
          { status: 400 },
        );
      }
      const result = refreshOffer({ participantId, offerId });
      const status =
        'httpStatus' in result && result.httpStatus ? result.httpStatus : 200;
      return NextResponse.json(result, { status });
    }

    case 'book_demo_stay': {
      const quoteId = cleanString(body.quoteId) ?? '';
      const approvedRevision = cleanNumber(body.approvedRevision) ?? 0;
      const travelerName = cleanString(body.travelerName) ?? 'Demo Traveler';
      const confirmationId = cleanString(body.confirmationId) ?? '';
      const result = bookDemoStay({
        participantId,
        quoteId,
        approvedRevision,
        travelerName,
        confirmationId,
      });
      const status =
        'httpStatus' in result && result.httpStatus ? result.httpStatus : 200;
      return NextResponse.json(result, { status });
    }

    case 'search_travel_guidance': {
      const query =
        cleanString(body.query) ?? 'Bar Harbor Acadia airport guidance';
      const result = await searchTravelGuidance({ query });
      return NextResponse.json(result, { status: 200 });
    }

    default:
      return NextResponse.json(
        { ok: false, error: `Unknown tool: ${tool}` },
        { status: 404 },
      );
  }
}
