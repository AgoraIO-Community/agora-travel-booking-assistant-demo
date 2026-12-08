import { NextRequest, NextResponse } from 'next/server';
import { getWorkspaceSession, readWorkspaceParticipant } from '@/lib/workspace-session';
import {
  bookDemoStay,
  getWorkspaceSnapshot,
  refreshOffer,
  resetSandboxForParticipant,
  saveTripBrief,
  searchHotelOffers,
  searchTravelGuidance,
  setSupplierSimulation,
} from '@/lib/travel-store';

export function HEAD(request: NextRequest) {
  return getWorkspaceSession(request).respond(new NextResponse(null, { status: 204 }));
}

export async function GET(request: NextRequest) {
  const session = getWorkspaceSession(request);
  const { participantId } = session;
  const snapshot = getWorkspaceSnapshot(participantId);
  return session.respond(NextResponse.json(snapshot, { status: 200 }));
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin');
  if (origin && origin !== request.nextUrl.origin) {
    return NextResponse.json({ ok: false, error: 'Invalid workspace origin.' }, { status: 403 });
  }
  const participantId = readWorkspaceParticipant(request);
  if (!participantId) {
    return NextResponse.json(
      { ok: false, error: 'Load the sandbox workspace before submitting.' },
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


  const action = typeof body.action === 'string' ? body.action.trim() : '';

  switch (action) {
    case 'save_brief': {
      const maxBudget =
        body.maxBudgetUsd === null || body.maxBudgetUsd === ''
          ? null
          : typeof body.maxBudgetUsd === 'number'
            ? body.maxBudgetUsd
            : typeof body.maxBudgetUsd === 'string' && body.maxBudgetUsd.trim()
              ? Number(body.maxBudgetUsd)
              : undefined;
      saveTripBrief({
        participantId,
        origin: typeof body.origin === 'string' ? body.origin : undefined,
        destination:
          typeof body.destination === 'string' ? body.destination : undefined,
        checkIn: typeof body.checkIn === 'string' ? body.checkIn : undefined,
        checkOut: typeof body.checkOut === 'string' ? body.checkOut : undefined,
        guests:
          typeof body.guests === 'number'
            ? body.guests
            : typeof body.guests === 'string' && body.guests.trim()
              ? Number(body.guests)
              : undefined,
        maxBudgetUsd:
          maxBudget !== undefined &&
          (maxBudget === null || Number.isFinite(maxBudget))
            ? maxBudget
            : undefined,
      });
      return NextResponse.json(
        { ok: true, snapshot: getWorkspaceSnapshot(participantId) },
        { status: 200 },
      );
    }

    case 'search_offers': {
      const guestsNum =
        typeof body.guests === 'number'
          ? body.guests
          : typeof body.guests === 'string'
            ? Number(body.guests)
            : 2;
      const maxBudgetNum =
        body.maxBudgetUsd === null || body.maxBudgetUsd === ''
          ? null
          : typeof body.maxBudgetUsd === 'number'
            ? body.maxBudgetUsd
            : typeof body.maxBudgetUsd === 'string' && body.maxBudgetUsd.trim()
              ? Number(body.maxBudgetUsd)
              : null;

      const result = searchHotelOffers({
        participantId,
        origin: typeof body.origin === 'string' ? body.origin : undefined,
        destination:
          typeof body.destination === 'string' ? body.destination : undefined,
        checkIn: typeof body.checkIn === 'string' ? body.checkIn : '',
        checkOut: typeof body.checkOut === 'string' ? body.checkOut : '',
        guests: Number.isFinite(guestsNum) ? guestsNum : 2,
        maxBudgetUsd:
          maxBudgetNum !== null && Number.isFinite(maxBudgetNum)
            ? maxBudgetNum
            : null,
      });

      return NextResponse.json(
        { ok: result.ok, result, snapshot: getWorkspaceSnapshot(participantId) },
        { status: 200 },
      );
    }

    case 'refresh_offer': {
      const offerId = typeof body.offerId === 'string' ? body.offerId : '';
      const result = refreshOffer({ participantId, offerId });
      const status =
        'httpStatus' in result && result.httpStatus ? result.httpStatus : 200;
      return NextResponse.json(
        { ok: result.ok, result, snapshot: getWorkspaceSnapshot(participantId) },
        { status },
      );
    }

    case 'book_stay': {
      const quoteId = typeof body.quoteId === 'string' ? body.quoteId : '';
      const approvedRevision =
        typeof body.approvedRevision === 'number'
          ? body.approvedRevision
          : typeof body.approvedRevision === 'string'
            ? Number(body.approvedRevision)
            : 0;
      const travelerName =
        typeof body.travelerName === 'string' && body.travelerName.trim()
          ? body.travelerName.trim()
          : 'Demo Traveler';
      const confirmationId =
        typeof body.confirmationId === 'string' && body.confirmationId.trim()
          ? body.confirmationId.trim()
          : '';
      const result = bookDemoStay({
        participantId,
        quoteId,
        approvedRevision,
        travelerName,
        confirmationId,
      });
      const status =
        'httpStatus' in result && result.httpStatus ? result.httpStatus : 200;
      return NextResponse.json(
        { ok: result.ok, result, snapshot: getWorkspaceSnapshot(participantId) },
        { status },
      );
    }

    case 'search_guidance': {
      const query =
        typeof body.query === 'string' && body.query.trim()
          ? body.query.trim()
          : 'Bar Harbor Acadia airport guidance';
      const result = await searchTravelGuidance({ query });
      return NextResponse.json(
        { ok: true, result, snapshot: getWorkspaceSnapshot(participantId) },
        { status: 200 },
      );
    }

    case 'set_simulation': {
      let priceDeltaUsdByOffer: Record<string, number> | undefined;
      if (
        body.priceDeltaUsdByOffer &&
        typeof body.priceDeltaUsdByOffer === 'object' &&
        !Array.isArray(body.priceDeltaUsdByOffer)
      ) {
        priceDeltaUsdByOffer = {};
        for (const [key, val] of Object.entries(
          body.priceDeltaUsdByOffer as Record<string, unknown>,
        )) {
          if (typeof val === 'number' && Number.isFinite(val)) {
            priceDeltaUsdByOffer[key] = val;
          }
        }
      }
      const simulation = setSupplierSimulation({
        unavailable:
          typeof body.unavailable === 'boolean' ? body.unavailable : undefined,
        priceDeltaUsdByOffer,
        clearOverrides: body.clearOverrides === true,
      });
      return NextResponse.json(
        { ok: true, simulation, snapshot: getWorkspaceSnapshot(participantId) },
        { status: 200 },
      );
    }

    case 'reset_sandbox': {
      const snapshot = resetSandboxForParticipant(participantId);
      return NextResponse.json({ ok: true, snapshot }, { status: 200 });
    }

    default:
      return NextResponse.json(
        { ok: false, error: `Unsupported workspace action: ${action}` },
        { status: 400 },
      );
  }
}
